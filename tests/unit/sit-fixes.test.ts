import { describe, it, expect } from "vitest";
import { z } from "zod";
import { amount, isRealDate, patchOf, signedAmount } from "@/lib/validation";
import { contentDisposition } from "@/lib/http";
import { resolveClientIp } from "@/lib/client-ip";
import { createGate } from "@/lib/password-hash";
import { criticalPath, workingDayIndex } from "@/lib/calc/schedule";
import { rankProjects } from "@/lib/calc/prioritization";

const d = (s: string) => new Date(s + "T00:00:00Z");
const fs = (p: string, s: string) => ({ predecessorId: p, successorId: s, type: "FS", lagDays: 0 });

describe("partial updates (DEF-01)", () => {
  const schema = z.object({ priority: z.string().default("Medium"), labels: z.array(z.string()).default([]), dueDate: z.string().nullable().optional() });
  it("does not fill in defaults for fields that were not sent", () => { expect(patchOf(schema).parse({ dueDate: "2027-01-01" })).toEqual({ dueDate: "2027-01-01" }); });
  it("still validates and keeps what was sent", () => { expect(patchOf(schema).parse({ priority: "High" })).toEqual({ priority: "High" }); expect(patchOf(schema).safeParse({ priority: 3 }).success).toBe(false); });
});
describe("dates and amounts", () => {
  it("rejects dates that do not exist", () => { expect(isRealDate("2027-02-31")).toBe(false); expect(isRealDate("2027-13-01")).toBe(false); expect(isRealDate("2028-02-29")).toBe(true); });
  it("rejects negative and oversized amounts", () => { expect(amount.safeParse("-1").success).toBe(false); expect(amount.safeParse("9999999999999999").success).toBe(false); expect(amount.parse(12.5)).toBe("12.5"); expect(signedAmount.parse("-12.50")).toBe("-12.50"); });
});
describe("critical path on the working calendar (DEF-08)", () => {
  const tasks = [{ id: "A", start: d("2027-01-04"), finish: d("2027-01-08") }, { id: "B", start: d("2027-01-09"), finish: d("2027-01-12") }];
  it("a task that starts the day after its predecessor leaves no float", () => { const r = criticalPath(tasks, [fs("A", "B")]); expect(r.get("A")!.critical && r.get("B")!.critical).toBe(true); });
  it("weekends and holidays between tasks are not float", () => {
    const cal = { workingDays: [0, 1, 2, 3, 4], holidays: [d("2027-01-10")] }; // Sunday to Thursday
    const r = criticalPath([{ id: "A", start: d("2027-01-04"), finish: d("2027-01-07") }, { id: "B", start: d("2027-01-11"), finish: d("2027-01-12") }], [fs("A", "B")], cal);
    expect(r.get("A")!.totalFloat).toBe(0); expect(r.get("B")!.es).toBe(4);
  });
  it("a milestone on its predecessor's finish day is critical", () => {
    const r = criticalPath([tasks[0], { id: "M", start: d("2027-01-08"), finish: d("2027-01-08"), isMilestone: true }], [fs("A", "M")]);
    expect(r.get("A")!.critical && r.get("M")!.critical).toBe(true);
  });
  it("counts working days the same way over long and short ranges", () => { const at = workingDayIndex(d("2027-01-03"), { workingDays: [0, 1, 2, 3, 4], holidays: [] }); expect(at(d("2027-01-10"))).toBe(5); expect(at(d("2027-01-15"))).toBe(10); expect(at(d("2026-12-27"))).toBe(-5); });
});
describe("downloads, addresses and sign-in load", () => {
  it("file names with Arabic letters give a valid header", () => { const h = contentDisposition("attachment", "ميثاق المشروع.pdf"); expect(/^[\x20-\x7e]+$/.test(h)).toBe(true); expect(h).toContain("filename*=UTF-8''"); });
  it("a forged X-Forwarded-For is ignored", () => {
    const h = { "x-forwarded-for": "1.2.3.4, 9.9.9.9" };
    expect(resolveClientIp(h, "10.0.0.1", {})).toBe("10.0.0.1");
    expect(resolveClientIp(h, "10.0.0.1", { TRUST_PROXY_HOPS: "1" })).toBe("9.9.9.9");
  });
  it("only a limited number of password checks wait at once", async () => {
    const gate = createGate(1, 1); let release!: () => void; const hold = new Promise<void>((r) => { release = r; });
    const a = gate(() => hold), b = gate(async () => 2);
    await expect(gate(async () => 3)).rejects.toMatchObject({ status: 503 });
    release(); await a; expect(await b).toBe(2);
  });
});
describe("ranking overrides", () => {
  it("gives every project its own rank when overrides clash or are out of range", () => {
    const p = (id: string, score: number, override: number | null) => ({ id, name: id, score, override });
    expect(rankProjects([p("a", 90, null), p("b", 80, 1), p("c", 70, 1), p("d", 60, 99)] as never).map((x) => (x as { rank: number }).rank)).toEqual([1, 2, 3, 4]);
  });
});
