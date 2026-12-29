import { describe, it, expect } from "vitest";
import { makeT, arCount, translateMessage } from "@/lib/i18n";
import { AR, AR_PLURALS } from "@/lib/i18n-ar";

describe("interface language", () => {
  const en = makeT("en"), ar = makeT("ar");
  it("uses the singular for one in English", () => {
    expect(en("{0} issues", 1)).toBe("1 issue");
    expect(en("{0} issues", 21)).toBe("21 issues");
    expect(en("{0} bugs · {1} overdue", 1, 0)).toBe("1 bug · 0 overdue");
  });
  it("uses the Arabic plural forms", () => {
    const w = Object.keys(AR_PLURALS)[0]; const [one, two, few, many] = AR_PLURALS[w];
    expect(arCount(1, w)).toContain(one); expect(arCount(2, w)).toBe(two);
    expect(arCount(5, w)).toBe(`5 ${few}`); expect(arCount(11, w)).toBe(`11 ${many}`); expect(arCount(100, w)).toBe(`100 ${one}`);
  });
  it("matches codes and falls back to the English text", () => {
    expect(ar("IN_REVIEW")).toBe(AR["In Review"]);
    expect(ar("Quarterly synergy")).toBe("Quarterly synergy");
    expect(ar("Issue not found")).toContain("غير موجود");
  });
  it("translates sentences the server composed, and keeps keys", () => {
    expect(translateMessage("ar", "MBM-4 was assigned to you")).toBe("أُسند إليك MBM-4");
    expect(translateMessage("ar", "Approval needed: MBM · Planning Approval")).toBe(`مطلوب موافقتك: MBM · ${AR["Planning Approval"]}`);
    expect(translateMessage("ar", "Last report 15 days ago")).toMatch(/15/);
    expect(translateMessage("en", "MBM-4 is overdue")).toBe("MBM-4 is overdue");
  });
  it("never puts a value in twice when the value itself looks like a place", () => {
    expect(en("{0} of {1}", "{1}", "x")).toBe("{1} of x");
  });
  it("keeps every {n} place in the Arabic text", () => {
    const places = (s: string) => [...new Set([...s.matchAll(/\{(\d)/g)].map((m) => m[1]))].sort().join();
    expect(Object.entries(AR).filter(([k, v]) => places(k) !== places(v)).map(([k]) => k)).toEqual([]);
  });
});
