/** The health report and the system log against the real database. */
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, hasBearer } from "@/lib/api";
import { prisma } from "@/lib/db";
import { flushLog, newScope, runInScope } from "@/lib/log";
import { healthReport } from "@/lib/services/health";
import { pruneSystemLog, searchSystemLog } from "@/lib/services/system-log";

const mark = "test.health"; let server: Server; let mail = { status: 404, body: { error: "Message not found or expired" } };
const check = async (name: string) => (await healthReport()).checks.find((c) => c.name === name)!;

beforeAll(async () => {
  server = createServer((req, res) => { const a = req.method === "POST" ? mail : { status: 200, body: {} }; res.writeHead(a.status, { "content-type": "application/json" }).end(JSON.stringify(a.body)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv("APP_URL", url); vi.stubEnv("MAIL_RELAY_URL", url); vi.stubEnv("BREVO_API_KEY", "");
});
afterAll(async () => { vi.unstubAllEnvs(); server.close(); await prisma.systemLog.deleteMany({ where: { OR: [{ event: mark }, { path: "/test-health" }] } }); await prisma.$disconnect(); });

describe("health report", () => {
  it("passes every check of a working system", async () => {
    const r = await healthReport();
    expect(r.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(r.checks.find((c) => c.name === "Database tables")!.status).toBe("ok");
    expect(r.checks.find((c) => c.name === "File storage")!.status).toBe("ok");
  });
  it("names the missing column when the database does not match the code", async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE "SavedFilter" RENAME COLUMN "jql" TO "jql_old"');
    try { expect(await check("Database tables")).toMatchObject({ status: "fail", detail: expect.stringContaining("SavedFilter.jql") }); }
    finally { await prisma.$executeRawUnsafe('ALTER TABLE "SavedFilter" RENAME COLUMN "jql_old" TO "jql"'); }
  });
  it("says why email does not work", async () => {
    mail = { status: 503, body: { error: "GMAIL_USER and GMAIL_APP_PASSWORD are not set in Supabase" } };
    expect(await check("Email")).toMatchObject({ status: "fail", detail: expect.stringContaining("GMAIL_USER") });
  });
  it("accepts only the exact token, and none when it is not set", () => {
    const req = (h?: string) => new NextRequest("http://x/", { headers: h ? { authorization: h } : {} });
    expect(hasBearer(req("Bearer abc"), "abc")).toBe(true);
    expect([hasBearer(req("Bearer abd"), "abc"), hasBearer(req(), "abc"), hasBearer(req("Bearer "), ""), hasBearer(req(), undefined)]).toEqual([false, false, false, false]);
  });
});

describe("system log", () => {
  it("an unexpected API error can be found by the reference the user gets", async () => {
    const res = await runInScope(newScope("GET", "/test-health"), async () => errorResponse(new Error("kaboom")));
    const { error } = await res.json(); await flushLog();
    expect(res.status).toBe(500); expect(error.message).not.toContain("kaboom");
    const found = await searchSystemLog({ q: error.requestId });
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ event: "api.unhandled", message: "Error: kaboom", path: "/test-health" });
    expect((await healthReport()).recentErrors.some((e) => e.requestId === error.requestId)).toBe(true);
  });
  it("forgets entries after 30 days", async () => {
    await prisma.systemLog.createMany({ data: [31, 29].map((d) => ({ level: "warn", event: mark, createdAt: new Date(Date.now() - d * 86_400_000) })) });
    await pruneSystemLog();
    expect(await prisma.systemLog.count({ where: { event: mark } })).toBe(1);
  });
});
