/**
 * System log: what the server did and what went wrong.
 *   log.info("job.reminders", { sent: 3 })      log.error("api.unhandled", {}, error)
 * Every entry is one JSON line on stdout. Warnings, errors and entries marked `store` are also saved in the SystemLog
 * table, so they survive restarts. Entries written while a request is handled carry its id, which the response returns
 * as X-Request-Id and users see as the error reference.
 *
 * Secrets never belong in a log call. As a second line of defence, values under sensitive names, tokens, email
 * addresses and the data inside Prisma's error messages are removed here.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

export type Level = "debug" | "info" | "warn" | "error";
export interface RequestScope { requestId: string; method?: string; path?: string; userId?: string; workspaceId?: string; startedAt: number }
export interface StoredEntry { createdAt: Date; level: Level; event: string; message?: string; requestId?: string; method?: string; path?: string; userId?: string; workspaceId?: string; data?: Record<string, unknown>; stack?: string; release?: string }

const RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const STORED_PER_MINUTE = 60; // one failing loop must not fill the database

// server.ts and the Next.js bundle each load this module, so what they share lives on globalThis.
interface Shared { scope: AsyncLocalStorage<RequestScope>; save?: (e: StoredEntry) => Promise<unknown>; pending: Set<Promise<unknown>>; minute: number; stored: number; dropped: number }
const g = globalThis as unknown as { epmLog?: Shared };
const shared: Shared = (g.epmLog ??= { scope: new AsyncLocalStorage(), pending: new Set(), minute: 0, stored: 0, dropped: 0 });

export const release = () => process.env.RENDER_GIT_COMMIT?.slice(0, 7);
/** db.ts says how entries are saved; log.ts itself must not depend on the database. */
export const setLogStore = (save: Shared["save"]) => { shared.save = save; };

// ─── Requests ─────────────────────────────────────────────────────────────

export const newScope = (method?: string, path?: string): RequestScope => ({ requestId: randomBytes(8).toString("hex"), method, path, startedAt: Date.now() });
export const runInScope = <T>(scope: RequestScope, fn: () => T): T => shared.scope.run(scope, fn);
export const requestId = () => shared.scope.getStore()?.requestId;
/** Called once the session is known, so later entries of this request name the user. */
export function tagRequest(t: { userId: string; workspaceId: string }) { const s = shared.scope.getStore(); if (s) Object.assign(s, t); }

// ─── Cleaning ─────────────────────────────────────────────────────────────

const SECRET_NAME = /pass(word|phrase)?|secret|token|ticket|authorization|cookie|api_?-?key|hash|credential|private/i;
const TEXT_RULES: [RegExp, string][] = [
  [/\b(postgres(?:ql)?|https?|smtps?|imaps?):\/\/[^\s/@]+@/gi, "$1://<redacted>@"],
  [/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>"],
  [/\bBearer\s+[\w.~+/=-]+/gi, "Bearer <redacted>"],
  [/((?:\w*(?:password|passphrase|secret|token|ticket|hash|api_?key))["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&,}]+)/gi, "$1<redacted>"],
];
export const cleanText = (s: string, max = 2000) => TEXT_RULES.reduce((t, [re, to]) => t.replace(re, to), s.slice(0, max * 4)).slice(0, max);

function cleanValue(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return cleanText(v, 1000);
  if (typeof v === "bigint") return String(v);
  if (v === null || typeof v !== "object") return typeof v === "function" ? undefined : v;
  if (v instanceof Date) return v;
  if (depth >= 4) return "…";
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => cleanValue(x, depth + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 40).map(([k, x]) => [k, SECRET_NAME.test(k) && typeof x === "string" ? "<redacted>" : cleanValue(x, depth + 1)]));
}

function describe(err: unknown, depth = 0): { message: string; stack?: string } {
  if (!(err instanceof Error)) return { message: cleanText(typeof err === "string" ? err : JSON.stringify(cleanValue(err)) ?? String(err)) };
  // Prisma quotes the whole call, including the data being written. The first and last paragraphs say what is wrong.
  const parts = err.name.startsWith("PrismaClient") ? err.message.trim().split(/\n\s*\n/) : [err.message];
  const code = (err as { code?: unknown }).code;
  const message = cleanText(`${err.name}${code ? ` ${code}` : ""}: ${parts.length > 2 ? `${parts[0]} … ${parts.at(-1)}` : parts.join(" ")}`.replace(/\s*\n\s*/g, " "));
  const frames = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 25).join("\n");
  const cause = err.cause !== undefined && depth < 3 ? describe(err.cause, depth + 1) : null;
  return { message, stack: cause ? `${frames}\nCaused by: ${cause.message}\n${cause.stack ?? ""}` : frames || undefined };
}

// ─── Writing ──────────────────────────────────────────────────────────────

const threshold = () => RANK[process.env.LOG_LEVEL as Level] ?? RANK.info;
const print = (level: Level, line: object) => { (level === "error" ? process.stderr : process.stdout).write(JSON.stringify(line) + "\n"); };

function store(e: StoredEntry) {
  if (!shared.save) return;
  const minute = Math.floor(Date.now() / 60_000);
  if (minute !== shared.minute) {
    const dropped = shared.dropped;
    Object.assign(shared, { minute, stored: 0, dropped: 0 });
    if (dropped) write("warn", "log.dropped", { entries: dropped, limitPerMinute: STORED_PER_MINUTE });
  }
  if (shared.stored >= STORED_PER_MINUTE) { shared.dropped++; return; }
  shared.stored++;
  // Failing to save is printed only: saving that too would repeat forever while the database is down.
  const p: Promise<unknown> = shared.save(e).catch((err) => print("error", { time: new Date(), level: "error", event: "log.save_failed", message: describe(err).message })).finally(() => shared.pending.delete(p));
  shared.pending.add(p);
}

interface Options { /** true also saves an info entry; false only prints a warning or error */ store?: boolean }
function write(level: Level, event: string, data?: Record<string, unknown>, err?: unknown, opts: Options = {}) {
  const keep = opts.store ?? RANK[level] >= RANK.warn;
  if (RANK[level] < threshold() && !keep) return;
  const s = shared.scope.getStore();
  const e: StoredEntry = {
    createdAt: new Date(), level, event, ...(err !== undefined ? describe(err) : {}),
    requestId: s?.requestId, method: s?.method, path: s?.path, userId: s?.userId, workspaceId: s?.workspaceId,
    data: data && Object.keys(data).length ? (cleanValue(data) as Record<string, unknown>) : undefined, release: release(),
  };
  const { createdAt, ...rest } = e;
  print(level, { time: createdAt, ...rest });
  if (keep) store(e);
}

export const log = {
  debug: (event: string, data?: Record<string, unknown>) => write("debug", event, data),
  info: (event: string, data?: Record<string, unknown>, opts?: Options) => write("info", event, data, undefined, opts),
  warn: (event: string, data?: Record<string, unknown>, err?: unknown, opts?: Options) => write("warn", event, data, err, opts),
  error: (event: string, data?: Record<string, unknown>, err?: unknown, opts?: Options) => write("error", event, data, err, opts),
};

/** Waits for entries still being saved. Call before the process exits. */
export const flushLog = (ms = 3000) => Promise.race([Promise.allSettled([...shared.pending]), new Promise((r) => setTimeout(r, ms))]);
