/** What people can learn about, or approve in, projects through issues, stages and notifications. */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { addComment, createIssue, getIssueDetail, recordReview, updateIssue } from "@/lib/services/issues";
import { createProject, updateProject } from "@/lib/services/projects";

async function ctxFor(email: string): Promise<Ctx> {
  const u = await prisma.user.findUniqueOrThrow({ where: { email } });
  const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: u.id }, include: { role: true, workspace: true }, orderBy: { createdAt: "asc" } });
  return { user: { id: u.id, name: u.name, email: u.email, isPlatformAdmin: u.isPlatformAdmin, avatarUrl: u.avatarUrl, locale: u.locale }, sessionId: "test", workspaceId: m.workspaceId, workspace: m.workspace, roleKey: m.role.key, roleName: m.role.name, permissions: m.role.permissions, ip: null, userAgent: "vitest" } as Ctx;
}
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as { status?: number }).status ?? 500; } };

let head: Ctx, member: Ctx, retail: Ctx, open: string, hidden: string; const made: string[] = [];
const project = async (ctx: Ctx, key: string) => { const p = await createProject(ctx, { name: `Privacy ${key}`, key, methodology: "HYBRID", priority: "Medium" } as never); made.push(p.id); return p.id; };
const issue = async (ctx: Ctx, projectId: string) => createIssue(ctx, projectId, { typeId: (await prisma.issueType.findFirstOrThrow({ where: { workspaceId: ctx.workspaceId, name: "Task" } })).id, summary: "Privacy test", priority: "Medium" } as never);
beforeAll(async () => {
  [head, member, retail] = await Promise.all(["layla.hassan@epm.local", "ziad.fathy@epm.local", "retail.pm@epm.local"].map(ctxFor));
  open = await project(head, "PRIVA"); hidden = await project(head, "PRIVB");
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: open, userId: member.user.id } }, create: { projectId: open, userId: member.user.id }, update: {} });
});
afterAll(async () => { await prisma.notification.deleteMany({ where: { link: { contains: "PRIV" } } }); await prisma.issue.deleteMany({ where: { projectId: { in: made } } }); await prisma.project.deleteMany({ where: { id: { in: made } } }); await prisma.$disconnect(); });

it("hides links to issues in projects the reader cannot open", async () => {
  const a = await issue(head, open), b = await issue(head, hidden);
  await prisma.issueLink.create({ data: { sourceId: a.id, targetId: b.id, type: "BLOCKS" } });
  expect((await getIssueDetail(head, a.key)).issue.linksOut).toHaveLength(1);
  expect((await getIssueDetail(member, a.key)).issue.linksOut).toHaveLength(0);
});

it("sends nothing to watchers who can no longer open the project", async () => {
  const a = await issue(head, open), b = await issue(head, hidden);
  for (const i of [a, b]) { await prisma.issueWatcher.create({ data: { issueId: i.id, userId: member.user.id } }); await addComment(head, i.key, "Secret plan"); }
  const got = await prisma.notification.findMany({ where: { userId: member.user.id, kind: "comment", link: { in: [`/issues/${a.key}`, `/issues/${b.key}`] } } });
  expect(got.map((n) => n.link)).toEqual([`/issues/${a.key}`]);
});

it("nobody approves work that was ever assigned to them", async () => {
  const i = await issue(head, open);
  expect(await status(recordReview(member, i.key, "APPROVED"))).toBe(200);
  await updateIssue(head, i.key, { assigneeId: member.user.id } as never);
  await updateIssue(member, i.key, { assigneeId: null } as never);
  expect(await status(recordReview(member, i.key, "APPROVED"))).toBe(403);
});

it("does not jump over a stage that needs approval", async () => {
  const stages = await prisma.lifecycleStage.findMany({ where: { workspaceId: head.workspaceId }, orderBy: { sortOrder: "asc" } });
  const pm = { ...head, permissions: ["project:create", "plan:edit"] }, gate = stages.findIndex((s) => s.requiresApproval);
  await prisma.project.update({ where: { id: open }, data: { managerId: head.user.id, lifecycleStageId: stages[0].id } });
  const after = stages.slice(gate + 1).find((s) => !s.requiresApproval)!;
  expect(await status(updateProject(pm, open, { lifecycleStageId: after.id } as never))).toBe(403);
  expect(await status(updateProject(pm, open, { lifecycleStageId: stages[gate - 1].id } as never))).toBe(200);
});

it("two workspaces can use the same project key", async () => {
  const other = await project({ ...retail, permissions: ["*"] }, "PRIVA");
  expect((await issue({ ...retail, permissions: ["*"] }, other)).key).toBe("PRIVA-1");
});
