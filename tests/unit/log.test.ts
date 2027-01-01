import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanText, flushLog, log, newScope, requestId, runInScope, setLogStore, tagRequest, type StoredEntry } from "@/lib/log";

let saved: StoredEntry[] = [];
const out = vi.spyOn(process.stdout, "write").mockReturnValue(true), err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
beforeEach(() => { saved = []; out.mockClear(); err.mockClear(); setLogStore(async (e) => saved.push(e)); });
afterAll(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("system log", () => {
  it("saves warnings and errors, and info only when asked", () => {
    log.info("a"); log.info("b", {}, { store: true }); log.warn("c"); log.error("d"); log.warn("e", {}, undefined, { store: false });
    expect(saved.map((e) => e.event)).toEqual(["b", "c", "d"]);
    expect(out.mock.calls.length + err.mock.calls.length).toBe(5);
  });
  it("gives every entry of a request its id and user, across awaits, and keeps requests apart", async () => {
    const one = async (user: string) => { const s = newScope("GET", `/${user}`); await runInScope(s, async () => { await new Promise((r) => setTimeout(r, 5)); tagRequest({ userId: user, workspaceId: "w" }); await Promise.resolve(); log.error("x"); }); return s.requestId; };
    const ids = await Promise.all([one("u1"), one("u2")]);
    expect(saved.map((e) => [e.requestId, e.userId, e.path])).toEqual([[ids[0], "u1", "/u1"], [ids[1], "u2", "/u2"]]);
    expect(requestId()).toBeUndefined();
  });
  it("removes secrets and personal data", () => {
    expect(cleanText("postgresql://u:pw1@db/x for a.b@c.com, Bearer abc.def, token=zzz passwordHash: \"$2b$\"")).not.toMatch(/pw1|a\.b@|abc\.def|zzz|\$2b/);
    log.error("x", { password: "p1", nested: { apiKey: "p2", ok: "fine" }, note: "me@x.org" });
    const text = JSON.stringify(saved[0]) + String(err.mock.calls[0][0]);
    expect(text).not.toMatch(/p1|p2|me@x/); expect(text).toContain("fine");
  });
  it("leaves out the data Prisma quotes, and keeps the reason, the place and the cause", () => {
    const e = new Error("\nInvalid `prisma.user.create()` invocation:\n\n{\n  data: { name: \"Mona\" }\n}\n\nUnknown argument `nam`.", { cause: new Error("socket closed") }); e.name = "PrismaClientValidationError";
    log.error("x", {}, e);
    expect(saved[0].message).toMatch(/prisma\.user\.create.*Unknown argument/); expect(saved[0].message).not.toContain("Mona"); expect(saved[0].stack).not.toContain("Mona");
    expect(saved[0].stack).toMatch(/log\.test\.ts[\s\S]*Caused by: Error: socket closed/);
  });
  it("only prints when saving fails", async () => {
    setLogStore(async () => { throw new Error("db down"); });
    log.error("x"); await flushLog();
    expect(err.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toEqual(["x", "log.save_failed"]);
  });
  it("stops saving after 60 entries in a minute and says how many it left out", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    for (let i = 0; i < 70; i++) log.error("flood");
    expect(saved).toHaveLength(60);
    vi.setSystemTime(new Date("2030-01-01T00:01:00Z")); log.error("next");
    expect(saved.slice(60).map((e) => [e.event, e.data?.entries])).toEqual([["log.dropped", 10], ["next", undefined]]);
  });
});
