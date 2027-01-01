/**
 * The full health report: every part the product depends on, checked for real, plus the errors of the last day.
 * Served by GET /api/health/details and shown in Administration → System.
 *
 * A new dependency gets a check here: throw when it is broken, return `warn(...)` when it works but needs attention.
 */
import { createConnection } from "net";
import { readFile, readdir } from "fs/promises";
import { totalmem } from "os";
import path from "path";
import { monitorEventLoopDelay } from "perf_hooks";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { decryptSecret, encryptSecret } from "../crypto";
import { checkMail, mailConfigured } from "../integrations/mail";
import { cleanText, release } from "../log";
import { checkStorage } from "../storage";

export type CheckStatus = "ok" | "warn" | "fail" | "off" | "unknown";
export interface Check { name: string; status: CheckStatus; ms: number; detail: string }
export interface RecentError { event: string; message: string | null; count: number; lastAt: Date; requestId: string | null; path: string | null }
export interface HealthReport { status: "ok" | "warn" | "fail"; checkedAt: string; release: string | null; checks: Check[]; recentErrors: RecentError[] }

type Answer = string | { status: CheckStatus; detail: string };
const warn = (detail: string): Answer => ({ status: "warn", detail });
const off = (detail: string): Answer => ({ status: "off", detail });
const HOUR = 3_600_000, TIMEOUT_MS = 15_000;
const ago = (ms: number) => new Date(Date.now() - ms);

// How long JavaScript kept the server busy, which every user feels as a slow page
const g = globalThis as unknown as { epmLoop?: ReturnType<typeof monitorEventLoopDelay> };
const loop = (g.epmLoop ??= (() => { const h = monitorEventLoopDelay({ resolution: 50 }); h.enable(); return h; })());

async function run(name: string, fn: () => Promise<Answer>): Promise<Check> {
  const started = Date.now(); let timer: NodeJS.Timeout | undefined;
  const done = (status: CheckStatus, detail: string): Check => ({ name, status, ms: Date.now() - started, detail });
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`No answer within ${TIMEOUT_MS / 1000} seconds`)), TIMEOUT_MS); });
    const a = await Promise.race([fn(), late]);
    return typeof a === "string" ? done("ok", a) : done(a.status, a.detail);
  } catch (e) { return done("fail", cleanText(((e as Error).message || String(e)).trim().split("\n").filter(Boolean).at(-1) ?? "", 300)); }
  finally { clearTimeout(timer); }
}

// ─── Checks ───────────────────────────────────────────────────────────────

async function database(): Promise<Answer> {
  const started = Date.now();
  const [{ size }] = await prisma.$queryRaw<{ size: bigint }[]>`SELECT pg_database_size(current_database()) AS size`;
  const ms = Date.now() - started, mb = Math.round(Number(size) / 1048576), max = Number(process.env.DATABASE_MAX_MB) || 0;
  if (max && mb > max * 0.8) return warn(`${mb} MB of ${max} MB used; the host stops accepting changes when it is full`);
  return ms > 1000 ? warn(`A simple query took ${ms} ms`) : `${mb} MB used${max ? ` of ${max} MB` : ""}`;
}

async function migrations(): Promise<Answer> {
  const wanted = (await readdir(path.join(process.cwd(), "prisma/migrations"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  const rows = await prisma.$queryRaw<{ name: string; done: boolean }[]>`SELECT migration_name AS name, finished_at IS NOT NULL AS done FROM _prisma_migrations WHERE rolled_back_at IS NULL`;
  const failed = rows.filter((r) => !r.done).map((r) => r.name), missing = wanted.filter((w) => !rows.some((r) => r.name === w));
  if (failed.length) throw new Error(`Failed halfway: ${failed.join(", ")}`);
  if (missing.length) throw new Error(`Not applied: ${missing.join(", ")}`);
  return `all ${wanted.length} applied`;
}

/** Every table and column the code expects. Catches a database that was changed by hand or restored from an older backup. */
async function tables(): Promise<Answer> {
  const rows = await prisma.$queryRaw<{ c: string }[]>`SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = current_schema()`;
  const have = new Set(rows.map((r) => r.c)), models = Prisma.dmmf.datamodel.models;
  const missing = models.flatMap((m) => m.fields.filter((f) => f.kind !== "object").map((f) => `${m.dbName ?? m.name}.${f.dbName ?? f.name}`)).filter((c) => !have.has(c));
  if (missing.length) throw new Error(`Missing from the database: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? ` and ${missing.length - 10} more` : ""}`);
  return `all ${models.length} tables match the code`;
}

async function encryption(): Promise<Answer> {
  if (decryptSecret(encryptSecret("probe")) !== "probe") throw new Error("Encrypting and decrypting does not give the same text");
  const [tech, mail, mfa] = await Promise.all([
    prisma.techConnection.findFirst({ where: { secretEnc: { not: null } }, select: { secretEnc: true } }),
    prisma.integrationAccount.findFirst({ where: { secretEnc: { not: null } }, select: { secretEnc: true } }),
    prisma.user.findFirst({ where: { mfaSecret: { not: null } }, select: { mfaSecret: true } }),
  ]);
  const stored = [tech?.secretEnc, mail?.secretEnc, mfa?.mfaSecret].filter((x): x is string => !!x);
  try { stored.forEach(decryptSecret); } catch { throw new Error("Stored passwords cannot be read: APP_ENCRYPTION_KEY is not the key they were saved with"); }
  return stored.length ? "stored passwords can be read" : "the key works; nothing is stored with it yet";
}

async function email(): Promise<Answer> {
  if (!mailConfigured()) return off("not set up; notifications appear in the app only");
  const detail = await checkMail();
  const failed = await prisma.systemLog.count({ where: { event: "mail.failed", createdAt: { gte: ago(24 * HOUR) } } });
  return failed ? warn(`${detail}, but messages that failed in the last 24 hours: ${failed}`) : detail;
}

/** Goes out to the address people use and back in, so it covers the domain, the Cloudflare Worker and HTTPS. */
async function publicAddress(): Promise<Answer> {
  const url = process.env.APP_URL?.replace(/\/$/, "");
  if (!url) throw new Error("APP_URL is not set, so links in emails do not work");
  const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(TIMEOUT_MS - 1000) }).catch((e: Error) => { throw new Error(`${url} cannot be reached: ${(e.cause as Error | undefined)?.message ?? e.message}`); });
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return `${url} answers`;
}

async function scheduledJobs(): Promise<Answer> {
  const last = await prisma.systemLog.findFirst({ where: { event: "job.reminders" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (!last) return warn("The reminders job has not run since logging started");
  const hours = Math.round((Date.now() - last.createdAt.getTime()) / HOUR);
  return hours >= 24 ? warn(`The reminders job last ran ${hours} hours ago`) : `the reminders job last ran ${hours ? `${hours} hours` : "less than an hour"} ago`;
}

async function remoteDesktop(): Promise<Answer> {
  const host = process.env.GUACD_HOST;
  if (!host) return off("remote desktop in the browser is not set up");
  await new Promise<void>((yes, no) => { const s = createConnection({ host, port: Number(process.env.GUACD_PORT ?? 4822), timeout: 5000 }, () => { s.destroy(); yes(); }); s.once("error", no); s.once("timeout", () => { s.destroy(); no(new Error("guacd does not answer")); }); });
  return "guacd answers";
}

async function settings(): Promise<Answer> {
  const missing = ["CRON_SECRET", "HEALTH_TOKEN", ...(process.env.STORAGE_DRIVER === "s3" ? ["STORAGE_S3_BUCKET", "STORAGE_S3_ACCESS_KEY", "STORAGE_S3_SECRET_KEY"] : [])].filter((k) => !process.env[k]);
  return missing.length ? warn(`Not set: ${missing.join(", ")}`) : "all needed settings are present";
}

async function memoryLimit() {
  const v = Number(await readFile("/sys/fs/cgroup/memory.max", "utf8").catch(() => NaN));
  return v > 0 ? Math.min(v, totalmem()) : totalmem();
}
async function server(): Promise<Answer> {
  const used = process.memoryUsage.rss(), limit = await memoryLimit(), mb = (n: number) => Math.round(n / 1048576);
  const delay = Math.round(loop.percentile(99) / 1e6) || 0; loop.reset();
  const detail = `memory ${mb(used)} of ${mb(limit)} MB, up ${(process.uptime() / 3600).toFixed(1)} hours, busy delay ${delay} ms`;
  return used > limit * 0.85 ? warn(`Almost out of memory: ${detail}`) : delay > 500 ? warn(`Overloaded: ${detail}`) : detail;
}

async function restarts(): Promise<Answer> {
  const rows = await prisma.systemLog.findMany({ where: { event: { in: ["server.started", "server.stopping", "server.crashed"] }, createdAt: { gte: ago(24 * HOUR) } }, select: { event: true } });
  const n = (e: string) => rows.filter((r) => r.event === `server.${e}`).length;
  // The running server has not stopped, so one start more than stops is normal. So is a second one, whose stop was before the window.
  const killed = n("started") - n("stopping") - n("crashed") - 1;
  const detail = `starts in the last 24 hours: ${n("started")}`;
  if (n("crashed")) return warn(`${detail}, crashes: ${n("crashed")}`);
  return killed > 0 ? warn(`${detail}, and ${killed} of the earlier ones ended without a normal stop (out of memory, or killed by the host)`) : detail;
}

async function errors(): Promise<Answer> {
  const since = (ms: number, level: string) => prisma.systemLog.count({ where: { level, createdAt: { gte: ago(ms) } } });
  const [hour, day] = await Promise.all([since(HOUR, "error"), since(24 * HOUR, "error")]);
  const detail = `errors in the last hour: ${hour}, in the last 24 hours: ${day}`;
  return hour ? warn(detail) : detail;
}

async function speed(): Promise<Answer> {
  const n = await prisma.systemLog.count({ where: { event: { in: ["http.slow", "db.slow_query"] }, createdAt: { gte: ago(HOUR) } } });
  return n >= 10 ? warn(`slow requests and queries in the last hour: ${n}`) : `slow requests and queries in the last hour: ${n}`;
}

const recentErrors = () => prisma.$queryRaw<RecentError[]>`
  SELECT event, message, count(*)::int AS count, max("createdAt") AS "lastAt",
         (array_agg("requestId" ORDER BY "createdAt" DESC))[1] AS "requestId", (array_agg(path ORDER BY "createdAt" DESC))[1] AS path
  FROM "SystemLog" WHERE level = 'error' AND "createdAt" >= ${ago(24 * HOUR)}
  GROUP BY event, message ORDER BY max("createdAt") DESC LIMIT 15`;

// ─── Report ───────────────────────────────────────────────────────────────

const NEEDS_DATABASE: [string, () => Promise<Answer>][] = [
  ["Database migrations", migrations], ["Database tables", tables], ["Encryption", encryption], ["Scheduled jobs", scheduledJobs],
  ["Restarts", restarts], ["Errors", errors], ["Speed", speed],
];
const STANDALONE: [string, () => Promise<Answer>][] = [
  ["File storage", checkStorage], ["Email", email], ["Public address", publicAddress], ["Remote desktop", remoteDesktop], ["Settings", settings], ["Server", server],
];

export async function healthReport(): Promise<HealthReport> {
  const db = await run("Database", database), up = db.status !== "fail";
  const [dependent, standalone, recent] = await Promise.all([
    Promise.all(NEEDS_DATABASE.map(([name, fn]) => (up ? run(name, fn) : { name, status: "unknown" as const, ms: 0, detail: "Not checked, because the database does not answer" }))),
    Promise.all(STANDALONE.map(([name, fn]) => run(name, fn))),
    up ? recentErrors().catch(() => []) : [],
  ]);
  const checks = [db, ...dependent, ...standalone];
  const status = checks.some((c) => c.status === "fail") ? "fail" : checks.some((c) => c.status === "warn") ? "warn" : "ok";
  return { status, checkedAt: new Date().toISOString(), release: release() ?? null, checks, recentErrors: recent };
}
