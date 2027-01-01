import { once } from "events";
import { createServer, type IncomingMessage } from "http";
import net from "net";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JavaScript: Cloudflare runs the file as it is
import worker from "../../edge/worker.js";
import { limitBody } from "@/lib/body-limit";
import { burndown, MAX_SPRINT_DAYS } from "@/lib/calc/agile";
import { criticalPath } from "@/lib/calc/schedule";
import { parseCsv } from "@/lib/csv";
import { exportResponse } from "@/lib/export";
import { MSPDI_LIMITS, parseMspdi } from "@/lib/msproject/mspdi";
import { createGate } from "@/lib/password-hash";
import { byName } from "@/lib/by-name";
import { readForm } from "@/lib/http";
import { connectSsh } from "@/lib/tech/ssh";
import { isPublicAddress } from "@/lib/services/mail";
import { currencyCode, isRealDate } from "@/lib/validation";

afterEach(() => vi.unstubAllGlobals());

describe("Cloudflare Worker", () => {
  it.each(["/projects?a=1", "//evil.example/x", "/\\evil.example/x", "///evil.example", "//user@evil.example/", "/%2f/evil.example"])("sends %s to the app and nowhere else", async (path) => {
    const sent = vi.fn(async (_url: URL, _init: RequestInit) => new Response("ok")); vi.stubGlobal("fetch", sent);
    await worker.fetch(new Request("https://pmo.example" + path, { headers: { cookie: "epm_session=x" } }), { ORIGIN: "https://origin.example", EDGE_PROXY_KEY: "k" });
    expect(new URL(sent.mock.calls[0][0]).origin).toBe("https://origin.example");
  });
});

describe("limits", () => {
  it("accepts only years people plan for", () => {
    expect(["1970-01-01", "2027-02-28", "2100-12-31"].every(isRealDate)).toBe(true);
    expect(["0001-01-01", "1969-12-31", "2101-01-01", "9999-12-31", "2027-02-29"].some(isRealDate)).toBe(false);
  });
  it("draws at most a year of burndown, also for a sprint saved earlier", () => {
    expect(burndown(new Date("0001-01-01"), new Date("9999-12-31"), [])).toHaveLength(MAX_SPRINT_DAYS + 1);
  });
  it("reads a CSV of line breaks without keeping them, and stops at the limits", () => {
    expect(parseCsv("a\n" + "\n".repeat(5_000_000) + "1", 10)).toEqual([["a"], ["1"]]);
    expect(() => parseCsv("a\n".repeat(20), 10)).toThrow("more than 10 rows");
    expect(() => parseCsv(",".repeat(5_000_000), 10)).toThrow("more than 200 columns");
  });
  const task = (uid: string, level = 1) => `<Task><UID>${uid}</UID><Name>t</Name><OutlineLevel>${level}</OutlineLevel><Start>2027-01-01T08:00:00</Start><Finish>2027-01-02T17:00:00</Finish></Task>`;
  const file = (tasks: string) => `<Project><Tasks>${tasks}</Tasks></Project>`;
  it("refuses plans with repeated or missing UIDs and oversized plans", () => {
    expect(parseMspdi(file(task("1") + task("2", 2))).tasks).toHaveLength(2);
    expect(() => parseMspdi(file(task("1") + task("1", 2)))).toThrow("used twice");
    expect(() => parseMspdi(file(task("")))).toThrow("missing");
    expect(() => parseMspdi(file(Array.from({ length: MSPDI_LIMITS.tasks + 1 }, (_, i) => task(String(i + 1))).join("")))).toThrow("more than 5000 tasks");
  });
  it("works out the largest allowed plan quickly", () => {
    const day = new Date("2027-01-01");
    const tasks = Array.from({ length: MSPDI_LIMITS.tasks }, (_, i) => ({ id: String(i), start: day, finish: day }));
    const links = Array.from({ length: MSPDI_LIMITS.links }, (_, i) => ({ predecessorId: String(i % 4999), successorId: String(Math.min(4999, (i % 4999) + 1 + Math.floor(i / 4999))), type: "FS", lagDays: 0 }));
    const from = Date.now(); expect(criticalPath(tasks, links).size).toBe(MSPDI_LIMITS.tasks);
    expect(Date.now() - from).toBeLessThan(1000);
  });
  it("lets one address hold only part of the sign-in queue", async () => {
    const gate = createGate(1, 10, 2); let release = () => {}; const hold = new Promise<void>((r) => { release = r; });
    const held = [gate(() => hold, "1.1.1.1"), gate(() => hold, "1.1.1.1")];
    await expect(gate(async () => 1, "1.1.1.1")).rejects.toMatchObject({ status: 503 });
    const other = gate(async () => 2, "2.2.2.2"); release();
    expect(await other).toBe(2); await Promise.all(held);
    expect(await gate(async () => 3, "1.1.1.1")).toBe(3);
  });
});

describe("mail server addresses", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "2002:7f00:1::", "2001:0:1::"])("%s is internal", (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(["142.250.1.109", "2a00:1450:400c::6d"])("%s is public", (ip) => expect(isPublicAddress(ip)).toBe(true));
});

it("never exports a cell that a spreadsheet would run", async () => {
  const res = await exportResponse("csv", "x", [{ header: "A", key: "a" }], [" =1+1", "a;=1+1", "a\r=1+1", "-2", "plain"].map((a) => ({ a })));
  expect((await res.text()).replace(/^\uFEFF/, "")).toBe(['"A"', '"\' =1+1"', '"a;=1+1"', '"a\r=1+1"', '"\'-2"', '"plain"'].join("\r\n"));
});

it("stops large request bodies before they are collected", async () => {
  const server = createServer(async (req: IncomingMessage, res) => { if (!limitBody(req, res)) return; try { let n = 0; for await (const c of req) n += c.length; res.end(String(n)); } catch { /* cut off */ } }).listen(0, "127.0.0.1");
  await once(server, "listening"); const url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  const post = (bytes: number, headers: Record<string, string> = {}, chunked = false) => fetch(url, { method: "POST", headers, ...(chunked ? { body: new Blob([new Uint8Array(bytes)]).stream(), duplex: "half" } : { body: new Uint8Array(bytes) }) } as RequestInit).then((r) => r.status, () => "cut off");
  const form = { "content-type": "multipart/form-data; boundary=x" };
  expect(await post(1000)).toBe(200);
  expect(await post(1000, {}, true)).toBe(200);
  expect(await post(2_000_000)).toBe(413);
  expect(await post(3_000_000, {}, true)).toBe("cut off");
  expect(await post(2_000_000, form)).toBe(413);
  expect(await post(2_000_000, { ...form, cookie: "epm_session=x" })).toBe(200);
  server.close();
});

it("totals under a typed name never touch other objects", () => {
  const totals = byName<{ value: number }>();
  for (const name of ["__proto__", "constructor", "Software"]) { totals[name] ??= { value: 0 }; totals[name].value += 5; }
  expect(Object.values(totals)).toHaveLength(3);
  expect(({} as { value?: number }).value).toBeUndefined();
});

it("accepts only currency codes that can be formatted", () => {
  expect(currencyCode.parse("egp")).toBe("EGP");
  for (const bad of ["12$", "E P", "EURO", ""]) expect(currencyCode.safeParse(bad).success).toBe(false);
});

describe("upload bodies", () => {
  const post = (type: string, body: string) => readForm(new Request("http://x/", { method: "POST", headers: { "content-type": type }, body }));
  const part = '--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n';
  it("reads a normal form", async () => { expect((await post("multipart/form-data; boundary=b", part + "--b--\r\n")).get("a")).toBe("1"); });
  it("refuses thousands of parts, other content types and a second boundary", async () => {
    await expect(post("multipart/form-data; boundary=b", part.repeat(1000) + "--b--\r\n")).rejects.toThrow();
    await expect(post("application/x-www-form-urlencoded", "a&a&a")).rejects.toThrow();
    await expect(post("multipart/form-data; boundary=zzz; boundary=b", part + "--b--\r\n")).rejects.toThrow();
  });
  it("counts the elements of a project file before parsing it", () => { expect(() => parseMspdi("<Project>" + "<a/>".repeat(MSPDI_LIMITS.tags) + "</Project>")).toThrow(/too much detail/); });
});

it("an SSH server that breaks the protocol and the connection only fails that connection", async () => {
  const server = net.createServer((s) => { s.on("error", () => {}); s.write("SSH-2.0-x\r\n"); s.write(Buffer.alloc(64, 0xff)); setTimeout(() => s.resetAndDestroy(), 50); }).listen(0);
  await once(server, "listening");
  const unhandled = vi.fn(); process.on("uncaughtException", unhandled);
  await expect(connectSsh({ id: "x", host: "127.0.0.1", port: (server.address() as net.AddressInfo).port, username: "u", authType: "PASSWORD", secretEnc: null, hostKeySha256: null }, 2000)).rejects.toThrow();
  await new Promise((r) => setTimeout(r, 150));
  process.off("uncaughtException", unhandled); server.close();
  expect(unhandled).not.toHaveBeenCalled();
});
