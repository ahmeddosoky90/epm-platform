/** Milestones, versions, workflows, teams, workspaces, CSV import, custom fields and comments, against the seeded database. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/db";
import type { Ctx } from "@/lib/auth";
import { createProject } from "@/lib/services/projects";
import { createIssue } from "@/lib/services/issues";
import { importIssues, toIsoDate } from "@/lib/services/issue-import";
import { addTeamToProject, assignWorkflow, createMilestone, createVersion, createWorkflow, createWorkspace, deleteVersion, deleteWorkflow, updateMilestone, updateVersion } from "@/lib/services/setup";
import { changeWorkflow } from "@/lib/services/admin";
import { parseCsv, decodeText } from "@/lib/csv";
import { wants, prefsSchema } from "@/lib/notification-prefs";
import { placeStatus } from "@/lib/calc/board-columns";

async function ctxFor(email: string): Promise<Ctx> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: u.id }, include: { role: true, workspace: true }, orderBy: { createdAt: "asc" } });
  return {
    user: { id: u.id, name: u.name, email: u.email, isPlatformAdmin: u.isPlatformAdmin, avatarUrl: u.avatarUrl, locale: u.locale }, sessionId: "test",
    workspaceId: m.workspaceId, workspace: { id: m.workspace.id, name: m.workspace.name, currency: m.workspace.currency, timezone: m.workspace.timezone, locale: m.workspace.locale },
    roleKey: m.role.key, roleName: m.role.name, permissions: u.isPlatformAdmin ? ["*"] : m.role.permissions, ip: "127.0.0.1", userAgent: "vitest",
  };
}
const code = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as { status?: number }).status ?? 500; } };
const csv = (s: string) => new TextEncoder().encode(s);
let head: Ctx, pm: Ctx, member: Ctx, auditor: Ctx, projectId: string, taskType: string, workflowId = "", workspaceId = "", teamId = "";
const KEY = "SETUPT";

beforeAll(async () => {
  [head, pm, member, auditor] = await Promise.all(["layla.hassan", "sarah.ahmed", "ziad.fathy", "hossam.gamal"].map((e) => ctxFor(`${e}@epm.local`)));
  projectId = (await createProject(head, { name: "Setup features test", key: KEY, methodology: "HYBRID", priority: "Medium", startDate: null, plannedEndDate: null })).id;
  taskType = (await prisma.issueType.findFirstOrThrow({ where: { workspaceId: head.workspaceId, name: "Task" } })).id;
});
afterAll(async () => {
  await prisma.issue.deleteMany({ where: { projectId } });
  await prisma.project.deleteMany({ where: { id: projectId } });
  if (workflowId) await prisma.workflow.deleteMany({ where: { id: workflowId } });
  if (teamId) await prisma.team.deleteMany({ where: { id: teamId } });
  // The audit log is append-only, so a workspace cannot be deleted. Leaving it hides it from everyone.
  if (workspaceId) await prisma.workspaceMember.deleteMany({ where: { workspaceId } });
  await prisma.$disconnect();
});

describe("milestones and versions", () => {
  it("creates, completes and reopens a milestone", async () => {
    const m = await createMilestone(head, projectId, { name: "Go-live", dueDate: new Date("2027-05-02") });
    expect((await updateMilestone(head, m.id, { completed: true })).completedAt).not.toBeNull();
    const again = await updateMilestone(head, m.id, { completed: false });
    expect([again.completedAt, again.status]).toEqual([null, "PLANNED"]);
    expect(await code(createMilestone(member, projectId, { name: "x", dueDate: new Date() }))).not.toBe(200);
    expect(await code(updateMilestone(auditor, m.id, { completed: true }))).toBe(403);
  });
  it("refuses a duplicate version name and keeps a version that issues use", async () => {
    const v = await createVersion(head, projectId, { name: "R1.0", releaseDate: null });
    expect(await code(createVersion(head, projectId, { name: "r1.0" }))).toBe(409);
    const released = await updateVersion(head, v.id, { released: true });
    expect(released.released && released.releaseDate).toBeTruthy();
    const i = await createIssue(head, projectId, { summary: "In R1", typeId: taskType, priority: "Low", dueDate: null, startDate: null });
    await prisma.issue.update({ where: { id: i.id }, data: { fixVersionId: v.id } });
    expect(await code(deleteVersion(head, v.id))).toBe(400);
    await prisma.issue.update({ where: { id: i.id }, data: { fixVersionId: null } });
    expect(await code(deleteVersion(head, v.id))).toBe(200);
  });
});

describe("workflows", () => {
  it("copies a workflow, moves a project to it and keeps every issue on its boards", async () => {
    const src = await prisma.workflow.findFirstOrThrow({ where: { workspaceId: head.workspaceId, isDefault: true } });
    expect(await code(createWorkflow(pm, { name: "Not allowed" }))).toBe(403);
    const wf = await createWorkflow(head, { name: `Copy ${Date.now()}`, copyFrom: src.id }); workflowId = wf.id;
    expect(await code(createWorkflow(head, { name: wf.name.toUpperCase() }))).toBe(409);
    await assignWorkflow(head, wf.id, projectId);
    const issues = await prisma.issue.findMany({ where: { projectId }, include: { status: true } });
    expect(issues.length).toBeGreaterThan(0); expect(issues.every((i) => i.status.workflowId === wf.id)).toBe(true);
    const shown = (await prisma.boardColumn.findMany({ where: { board: { projectId } } })).flatMap((c) => c.statusIds);
    expect(issues.every((i) => shown.includes(i.statusId))).toBe(true);
    expect(await code(deleteWorkflow(head, wf.id))).toBe(400);
    expect(await code(deleteWorkflow(head, src.id))).toBe(400);
    await assignWorkflow(head, src.id, projectId);
    expect(await code(deleteWorkflow(head, wf.id))).toBe(200); workflowId = "";
  });
  it("takes a deleted status off the boards", async () => {
    const src = await prisma.workflow.findFirstOrThrow({ where: { workspaceId: head.workspaceId, isDefault: true } });
    await changeWorkflow(head, src.id, { op: "addStatus", name: "Temporary", category: "IN_PROGRESS", color: "#123456" });
    const s = await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: src.id, name: "Temporary" } });
    const on = () => prisma.boardColumn.count({ where: { statusIds: { has: s.id } } });
    expect(await on()).toBeGreaterThan(0);
    await changeWorkflow(head, src.id, { op: "deleteStatus", id: s.id });
    expect(await on()).toBe(0);
  });
  it("puts a new status in the column of its category", () => {
    const st = [{ id: "a", category: "TODO" }, { id: "b", category: "DONE" }];
    expect(placeStatus([{ statusIds: ["a"] }, { statusIds: ["b"] }], { id: "c", category: "DONE" }, st)[1].statusIds).toEqual(["b", "c"]);
  });
});

describe("teams and workspaces", () => {
  it("adds a whole team once", async () => {
    const t = await prisma.team.create({ data: { workspaceId: head.workspaceId, name: `Team ${Date.now()}`, members: { create: [{ userId: pm.user.id }, { userId: member.user.id }] } } }); teamId = t.id;
    expect(await addTeamToProject(head, projectId, t.id, "Member")).toEqual({ added: 2, already: 0 });
    expect(await addTeamToProject(head, projectId, t.id, "Viewer")).toEqual({ added: 0, already: 2 });
  });
  it("only a super user creates a workspace, and it is ready to use", async () => {
    expect(await code(createWorkspace(pm, { name: "Nope", currency: "EGP", timezone: "Africa/Cairo" }))).toBe(403);
    const w = await createWorkspace(head, { name: `WS ${Date.now()}`, currency: "USD", timezone: "Africa/Cairo" }); workspaceId = w.id;
    const [roles, wf, members] = await Promise.all([prisma.role.count({ where: { workspaceId: w.id } }), prisma.workflow.count({ where: { workspaceId: w.id, isDefault: true } }), prisma.workspaceMember.findMany({ where: { workspaceId: w.id }, include: { role: true } })]);
    expect(roles).toBeGreaterThan(10); expect(wf).toBe(1); expect(members.map((m) => m.role.key)).toEqual(["HEAD_OF_PMO"]);
  });
});

describe("CSV import", () => {
  it("reads quotes, line breaks, semicolons, a BOM and Windows-1256 Arabic", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n', 10)).toEqual([["a", "b"], ['x, "y"', "1\n2"]]);
    expect(parseCsv("a;b\n1;2,5", 10)).toEqual([["a", "b"], ["1", "2,5"]]);
    expect(() => parseCsv('a\n"open', 10)).toThrow();
    expect(decodeText(new Uint8Array([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]))).toBe("مرحبا");
    expect(toIsoDate("5/3/2027")).toBe("2027-03-05");
  });
  it("creates nothing when one row is wrong, and names the row", async () => {
    const before = await prisma.issue.count({ where: { projectId } });
    const r = await importIssues(head, projectId, csv("Summary,Type,Priority\nGood,Task,High\nBad,Nope,High"), "a.csv", true);
    expect(r.errors.map((e) => e.line)).toEqual([3]); expect(r.created).toEqual([]);
    expect(await prisma.issue.count({ where: { projectId } })).toBe(before);
  });
  it("checks first, then creates every row with its values", async () => {
    const file = csv("Title,Priority,Assignee,Due date,Labels,Status\nتجربة استيراد,critical,sarah.ahmed@epm.local,31/03/2027,a;b,Done");
    const check = await importIssues(head, projectId, file, "a.csv", false);
    expect([check.valid, check.created.length, check.warnings.length]).toEqual([1, 0, 1]);
    const done = await importIssues(head, projectId, file, "a.csv", true);
    const i = await prisma.issue.findFirstOrThrow({ where: { projectId, key: done.created[0] } });
    expect([i.summary, i.priority, i.assigneeId, i.dueDate?.toISOString().slice(0, 10), i.labels]).toEqual(["تجربة استيراد", "Critical", pm.user.id, "2027-03-31", ["a", "b"]]);
    expect(await code(importIssues(auditor, projectId, file, "a.csv", true))).toBe(403);
  });
});

describe("notification preferences", () => {
  it("is on until turned off, and approvals always stay in the app", () => {
    expect(wants(null, "comment", "email")).toBe(true);
    expect(wants({ comment: { email: false } }, "comment", "email")).toBe(false);
    expect(wants({ comment: { email: false } }, "comment", "app")).toBe(true);
    expect(wants({ approval: { app: false, email: false } }, "approval.waiting", "app")).toBe(true);
    expect(wants({ approval: { email: false } }, "approval", "email")).toBe(false);
    expect(prefsSchema.safeParse({ nonsense: { app: true } }).success).toBe(false);
  });
});
