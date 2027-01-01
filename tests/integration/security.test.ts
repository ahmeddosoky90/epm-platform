/** Regression tests for the security audit of January 2027, against the real database (seeded with `npm run db:seed`). */
import { spawn } from "child_process";
import { once } from "events";
import net from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canManageProject, visibleProject } from "@/lib/services/access";
import { createUser, listMembers, updateUser } from "@/lib/services/admin";
import { laborCosts } from "@/lib/services/finance";
import { runReminders } from "@/lib/services/reminders";
import { capacityGrid } from "@/lib/services/resources";
import { createSprint } from "@/lib/services/sprints";
import { saveConnection } from "@/lib/services/tech";

async function ctxFor(email: string): Promise<Ctx> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: u.id }, include: { role: true, workspace: true }, orderBy: { createdAt: "asc" } });
  return { user: { id: u.id, name: u.name, email: u.email, isPlatformAdmin: u.isPlatformAdmin, avatarUrl: u.avatarUrl, locale: u.locale }, sessionId: "test", workspaceId: m.workspaceId, workspace: m.workspace, roleKey: m.role.key, roleName: m.role.name, permissions: m.role.permissions, ip: null, userAgent: "vitest" } as Ctx;
}
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as { status?: number }).status ?? 500; } };

let head: Ctx, retail: Ctx, admin: Ctx, member: Ctx; const users: string[] = [];
beforeAll(async () => { [head, retail, admin, member] = await Promise.all(["layla.hassan@epm.local", "retail.pm@epm.local", "admin@epm.local", "ziad.fathy@epm.local"].map(ctxFor)); });
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.workspaceMember.deleteMany({ where: { workspaceId: retail.workspaceId, userId: member.user.id } });
  await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: null } });
  await prisma.techConnection.deleteMany({ where: { name: "SEC test" } });
  await prisma.$disconnect();
});
const roleIn = async (workspaceId: string, key: string) => (await prisma.role.findFirstOrThrow({ where: { workspaceId, key } })).id;

describe("accounts that several workspaces share", () => {
  it("cannot be taken over by an administrator of another workspace", async () => {
    const add = async () => createUser(retail, { email: member.user.email, name: "x x", roleId: await roleIn(retail.workspaceId, "TEAM_MEMBER") });
    expect(await status(add())).toBe(409); // whoever created the account may still know its password
    await prisma.user.update({ where: { id: member.user.id }, data: { emailVerifiedAt: new Date() } });
    await add();
    const before = await prisma.user.findUniqueOrThrow({ where: { id: member.user.id } });
    for (const change of [{ resetLink: true }, { unlock: true }, { name: "Renamed" }, { revokeSessions: true }]) expect(await status(updateUser(retail, member.user.id, change))).toBe(403);
    expect(await prisma.passwordResetToken.count({ where: { userId: member.user.id, usedAt: null } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.user.id } })).name).toBe(before.name);
    expect((await listMembers(retail)).find((m) => m.userId === member.user.id)).toMatchObject({ managed: false, user: { mfaEnabled: null, lastLoginAt: null } });
    expect((await listMembers(head)).find((m) => m.userId === member.user.id)?.managed).toBe(true);
  });
  it("are deactivated in one workspace only, and the home workspace keeps control", async () => {
    await updateUser(retail, member.user.id, { isActive: false });
    const active = async (workspaceId: string) => (await prisma.workspaceMember.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId, userId: member.user.id } } })).isActive;
    expect([await active(retail.workspaceId), await active(head.workspaceId)]).toEqual([false, true]);
    expect(await status(updateUser(head, member.user.id, { unlock: true }))).toBe(200);
  });
  it("gives a new account to the workspace that created it, and protects platform administrators", async () => {
    const { user } = await createUser(head, { email: "sec-test@epm.local", name: "Sec Test", roleId: await roleIn(head.workspaceId, "TEAM_MEMBER") }); users.push(user.id);
    expect(await status(updateUser(head, user.id, { name: "Sec Tested" }))).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true } });
    expect(await status(updateUser(head, user.id, { resetLink: true }))).toBe(403);
    // A new role replaces the platform-wide rights as well
    await updateUser({ ...head, user: { ...head.user, isPlatformAdmin: true } }, user.id, { roleId: await roleIn(head.workspaceId, "AUDITOR") });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).isPlatformAdmin).toBe(false);
  });
  it("a user administrator cannot change someone with more administration rights", async () => {
    const limited = { ...admin, permissions: ["admin:users"] };
    expect(await status(updateUser(limited, (await ctxFor("pmo.admin@epm.local")).user.id, { resetLink: true }))).toBe(403);
  });
  it("the last super user cannot be deactivated", async () => {
    const supers = await prisma.workspaceMember.findMany({ where: { workspaceId: retail.workspaceId, isActive: true, role: { permissions: { has: "*" } } } });
    expect(supers).toHaveLength(1);
    expect(await status(updateUser({ ...retail, user: { ...retail.user, id: head.user.id } }, supers[0].userId, { isActive: false }))).toBe(400);
  });
});

it("a stored connection secret is never sent to a changed server", async () => {
  const base = { name: "SEC test", protocol: "SSH" as const, host: "a.example", port: 22, username: "root", authType: "PASSWORD" as const };
  const c = await saveConnection(head, { ...base, secret: "s3cret" });
  expect(await status(saveConnection(head, { ...base, name: "SEC test", notes: "x" }, c.id))).toBe(200);
  for (const change of [{ host: "b.example" }, { port: 2222 }, { username: "other" }]) expect(await status(saveConnection(head, { ...base, ...change }, c.id))).toBe(400);
  expect(await status(saveConnection(head, { ...base, host: "b.example", secret: "new" }, c.id))).toBe(200);
});

it("a project manager whose role becomes read-only no longer changes the project", async () => {
  const p = { managerId: member.user.id };
  expect(canManageProject({ ...member, permissions: ["plan:edit"] }, p)).toBe(true);
  expect(canManageProject({ ...member, permissions: ["project:view_all", "audit:view"] }, p)).toBe(false);
});

describe("project data", () => {
  it("hides budgets and pay rates from people without the finance right", async () => {
    const p = await prisma.project.findFirstOrThrow({ where: { key: "MBM" } });
    expect(visibleProject(member, p)).not.toHaveProperty("approvedBudget");
    expect(visibleProject(head, p)).toHaveProperty("approvedBudget");
    const grid = await capacityGrid({ ...member, permissions: ["resource:view"] }, 1);
    expect(grid.rows.length && grid.rows.every((r) => r.hourlyRate === null && r.dailyRate === null)).toBe(true);
    expect(await laborCosts(retail.workspaceId, p.id).then((r) => r.rows.every((x) => x.rate === null))).toBe(true);
  });
  it("viewers cannot plan sprints, and a sprint cannot last for centuries", async () => {
    const p = await prisma.project.findFirstOrThrow({ where: { key: "MBM" } });
    const viewer = { ...(await ctxFor("hossam.gamal@epm.local")), permissions: ["agile:manage", "project:view_all"] };
    await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: p.id, userId: viewer.user.id } }, create: { projectId: p.id, userId: viewer.user.id, projectRole: "Viewer" }, update: { projectRole: "Viewer" } });
    expect(await status(createSprint(viewer, "MBM", { name: "no" }))).toBe(403);
    await prisma.projectMember.delete({ where: { projectId_userId: { projectId: p.id, userId: viewer.user.id } } });
    expect(await status(createSprint(head, "MBM", { startDate: new Date("2000-01-01"), endDate: new Date("2090-01-01") }))).toBe(400);
  });
  it("an administrator's reminder run stays in their workspace", async () => {
    expect((await runReminders(new Date(), retail.workspaceId)).checked).toBeLessThan((await runReminders()).checked);
  });
});

it("database tables are closed to every role but the owner", async () => {
  const open = await prisma.$queryRaw<{ relname: string }[]>`SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity`;
  expect(open).toEqual([]);
});

it("crafted connections do not stop the server", async () => {
  const port = 3987, server = spawn(process.execPath, ["--import", "tsx", "server.ts"], { env: { ...process.env, PORT: String(port), NODE_ENV: "development" } as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"] });
  let exited = false; server.once("exit", () => { exited = true; });
  try {
    await new Promise<void>((ok, no) => { server.stdout.on("data", (d) => { if (String(d).includes("server.started")) ok(); }); server.once("exit", () => no(new Error("did not start"))); });
    const send = async (...data: (string | Buffer)[]) => { const s = net.connect(port, "127.0.0.1"); let got = ""; s.on("data", (d) => { got += d.toString("latin1"); }); s.on("error", () => {}); await once(s, "connect"); s.write(Buffer.concat(data.map((d) => Buffer.from(d as Buffer)))); await new Promise((r) => setTimeout(r, 700)); s.destroy(); return got.split("\r\n")[0]; };
    const upgrade = (path: string) => `GET ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nOrigin: http://localhost:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`;
    expect(await send("GET http://[ HTTP/1.1\r\nHost: x\r\n\r\n")).toContain("400");
    expect(await send(upgrade("http://["))).toContain("400");
    expect(await send(upgrade("/ws/ssh?ticket=none"), Buffer.from([0xff, 0xff, 0xff, 0xff]))).toContain("101");
    expect(await send(upgrade("/ws/rdp?ticket=none"), Buffer.from([0xff, 0xff, 0xff, 0xff]))).toContain("101");
    expect(exited).toBe(false);
  } finally { if (!exited) { server.kill("SIGKILL"); await once(server, "exit"); } }
}, 60_000);
