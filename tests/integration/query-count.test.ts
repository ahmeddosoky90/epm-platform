/**
 * Guards against N+1 queries: each bulk operation must send the same number of SQL statements for a few rows as for many.
 * Runs against the seeded database with a Prisma client that counts what it sends.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Ctx } from "@/lib/auth";

const state = vi.hoisted(() => ({ statements: [] as string[], ctx: null as unknown }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  prisma.$on("query", (e) => { if (!/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/.test(e.query)) state.statements.push(e.query); });
  return { prisma };
});
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), requireCtx: async () => state.ctx }));

import { prisma } from "@/lib/db";
import { createProject } from "@/lib/services/projects";
import { createIssue, linkIssues, moveIssue, transitionIssue, updateIssue } from "@/lib/services/issues";
import { importIssues } from "@/lib/services/issue-import";
import { completeSprint, createSprint } from "@/lib/services/sprints";
import { importMspdi, saveBaseline, updateTask } from "@/lib/services/plan";
import { implementChange } from "@/lib/services/governance";
import { assignWorkflow, createWorkflow } from "@/lib/services/setup";
import { changeConfig, changeWorkflow } from "@/lib/services/admin";
import { runReminders } from "@/lib/services/reminders";
import { POST as bulk } from "@/app/api/issues/bulk/route";
import { POST as rank } from "@/app/api/projects/[id]/rank/route";
import { PUT as scores } from "@/app/api/projects/[id]/scores/route";
import { GET as auditExport } from "@/app/api/admin/audit/route";

const FEW = 3, MANY = 15;
const started = new Date();
let head: Ctx, type: Record<string, string>, members: string[] = [], seq = 0;
const projectIds: string[] = [], workflowIds: string[] = [], teamIds: string[] = [], criterionIds: string[] = [];
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const keyOf = (i: number) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));

async function newProject(extra: object = {}) {
  const key = `QC${keyOf(seq++)}`;
  const p = await createProject(head, { name: `Query count ${key}`, key, methodology: "HYBRID", priority: "Medium", startDate: null, plannedEndDate: null, ...extra });
  projectIds.push(p.id);
  // Only people who can open the project are notified about it
  await prisma.projectMember.createMany({ data: members.map((userId) => ({ projectId: p.id, userId })), skipDuplicates: true });
  return p;
}
/** Rows inserted directly, so preparing a case does not depend on the code under test. */
async function seedIssues(p: { id: string; key: string; workflowId: string | null }, n: number, extra: (i: number) => object = () => ({}), from = 1) {
  const status = await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: p.workflowId!, name: "In Progress" } });
  await prisma.issue.createMany({ data: range(n).map((i) => ({ projectId: p.id, number: from + i, key: `${p.key}-${from + i}`, summary: `Issue ${i}`, typeId: type.Task, statusId: status.id, reporterId: head.user.id, rank: (from + i) * 1000, storyPoints: i + 1, ...extra(i) })) });
  await prisma.project.update({ where: { id: p.id }, data: { issueCounter: from + n - 1 } });
  return prisma.issue.findMany({ where: { projectId: p.id, number: { gte: from } }, orderBy: { number: "asc" } });
}
async function count(run: () => Promise<unknown>) {
  state.statements.length = 0;
  await run();
  await new Promise((r) => setTimeout(r, 20)); // query events arrive just after the call returns
  return state.statements.length;
}
/** `prepare(n)` sets up n rows and returns the operation to measure. */
async function constant(prepare: (n: number) => Promise<() => Promise<unknown>>) {
  const few = await count(await prepare(FEW)), many = await count(await prepare(MANY));
  expect(many, `${FEW} rows took ${few} statements, ${MANY} rows took ${many}`).toBeLessThanOrEqual(few);
}
const call = async (handler: typeof bulk, method: string, body: unknown, params: Record<string, string> = {}, url = "http://localhost/api/test") => {
  const r = await handler(new NextRequest(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve(params) });
  expect(r.status).toBeLessThan(300);
  return r;
};

beforeAll(async () => {
  const u = await prisma.user.findUniqueOrThrow({ where: { email: "layla.hassan@epm.local" } });
  const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: u.id }, include: { role: true, workspace: true }, orderBy: { createdAt: "asc" } });
  head = { user: { id: u.id, name: u.name, email: u.email, isPlatformAdmin: false, avatarUrl: null, locale: "en" }, sessionId: "test", workspaceId: m.workspaceId, workspace: m.workspace, roleKey: m.role.key, roleName: m.role.name, permissions: m.role.permissions, ip: "127.0.0.1", userAgent: "vitest" };
  state.ctx = head;
  type = Object.fromEntries((await prisma.issueType.findMany({ where: { workspaceId: head.workspaceId } })).map((t) => [t.name, t.id]));
  members = (await prisma.workspaceMember.findMany({ where: { workspaceId: head.workspaceId, isActive: true }, take: MANY })).map((x) => x.userId);
});
afterAll(async () => {
  await prisma.issueLink.deleteMany({ where: { source: { projectId: { in: projectIds } } } });
  await prisma.issue.deleteMany({ where: { projectId: { in: projectIds } } });
  await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
  await prisma.workflow.deleteMany({ where: { id: { in: workflowIds } } });
  await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
  await prisma.priorityCriterion.deleteMany({ where: { id: { in: criterionIds } } });
  await prisma.notification.deleteMany({ where: { createdAt: { gte: started } } });
  await prisma.$disconnect();
});

describe("issues", () => {
  it("bulk update", () => constant(async (n) => {
    const p = await newProject(), sprint = await createSprint(head, p.id, {}), issues = await seedIssues(p, n);
    return async () => {
      await call(bulk, "POST", { keys: issues.map((i) => i.key), patch: { priority: "High", assigneeId: members[1], sprintId: sprint.id } });
      expect(await prisma.issue.count({ where: { projectId: p.id, priority: "High", assigneeId: members[1], sprintId: sprint.id } })).toBe(n);
      expect(await prisma.issueHistory.count({ where: { issue: { projectId: p.id } } })).toBe(3 * n);
      expect(await prisma.sprintIssueEvent.count({ where: { sprintId: sprint.id, kind: "ADDED" } })).toBe(n);
    };
  }));
  it("bulk status change", () => constant(async (n) => {
    const p = await newProject(), issues = await seedIssues(p, n);
    const done = await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: p.workflowId!, name: "Done" } });
    return async () => {
      await call(bulk, "POST", { keys: issues.map((i) => i.key), toStatusId: done.id });
      expect(await prisma.issue.count({ where: { projectId: p.id, statusId: done.id, resolution: "Done", resolvedAt: { not: null } } })).toBe(n);
    };
  }));
  it("CSV import", () => constant(async (n) => {
    const p = await newProject();
    return async () => {
      const r = await importIssues(head, p.id, new TextEncoder().encode(`Summary,Type,Priority\n${range(n).map((i) => `Row ${i},Task,Low`).join("\n")}`), "x.csv", true);
      expect(r.created).toEqual(range(n).map((i) => `${p.key}-${i + 1}`));
    };
  }));
  it("move with its subtasks", () => constant(async (n) => {
    const p = await newProject(), dest = await newProject();
    const [parent] = await seedIssues(p, 1); await seedIssues(p, n, () => ({ parentId: parent.id, typeId: type.Subtask }), 2);
    return async () => {
      expect(await moveIssue(head, parent.key, dest.id)).toMatchObject({ key: `${dest.key}-1`, movedCount: n + 1 });
      expect((await prisma.issue.findMany({ where: { projectId: dest.id }, orderBy: { number: "asc" } })).map((i) => [i.key, i.summary])).toEqual([[`${dest.key}-1`, "Issue 0"], ...range(n).map((i) => [`${dest.key}-${i + 2}`, `Issue ${i}`])]);
    };
  }));
  it("blocking an issue that others depend on", () => constant(async (n) => {
    const p = await newProject(), [first, ...rest] = await seedIssues(p, n + 1, (i) => ({ assigneeId: members[i % members.length] }));
    await prisma.issueLink.createMany({ data: rest.map((r) => ({ sourceId: first.id, targetId: r.id, type: "BLOCKS" })) });
    const blocked = await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: p.workflowId!, name: "Blocked" } });
    return async () => {
      await transitionIssue(head, first.key, { toStatusId: blocked.id });
      expect(await prisma.notification.count({ where: { kind: "dependency_blocked", link: `/issues/${first.key}` } })).toBe(n);
    };
  }));
  it("changing the parent of an issue deep in a hierarchy", () => constant(async (n) => {
    const p = await newProject(), issues = await seedIssues(p, n + 1);
    await prisma.$transaction(issues.slice(1, n).map((x, i) => prisma.issue.update({ where: { id: x.id }, data: { parentId: issues[i].id } })));
    return async () => {
      await updateIssue(head, issues[n].key, { parentId: issues[n - 1].id });
      await expect(updateIssue(head, issues[0].key, { parentId: issues[n].id })).rejects.toThrow("hierarchy cycle");
    };
  }));
  it("backlog order", () => constant(async (n) => {
    const p = await newProject(), keys = (await seedIssues(p, n)).map((i) => i.key).reverse();
    return async () => {
      await call(rank, "POST", { keys }, { id: p.id });
      expect((await prisma.issue.findMany({ where: { projectId: p.id }, orderBy: { rank: "asc" } })).map((i) => i.key)).toEqual(keys);
    };
  }));
  it("completing a sprint", () => constant(async (n) => {
    const p = await newProject(), a = await createSprint(head, p.id, {}), b = await createSprint(head, p.id, {});
    await prisma.sprint.update({ where: { id: a.id }, data: { state: "ACTIVE" } }); await seedIssues(p, n, () => ({ sprintId: a.id }));
    return async () => {
      expect((await completeSprint(head, a.id, b.id)).carriedOver).toBe(n);
      expect(await prisma.issue.count({ where: { sprintId: b.id } })).toBe(n);
      expect((await prisma.sprintIssueEvent.groupBy({ by: ["kind"], where: { issue: { projectId: p.id } }, _count: true, orderBy: { kind: "asc" } })).map((x) => [x.kind, x._count])).toEqual([["ADDED", n], ["REMOVED", n]]);
    };
  }));
});

describe("plans, milestones and scores", () => {
  const xml = (n: number, finish: string) => `<Project><Name>P</Name><Tasks>${range(n).map((i) => `<Task><UID>${i + 1}</UID><ID>${i + 1}</ID><Name>T${i}</Name><OutlineLevel>${i ? 2 : 1}</OutlineLevel><Start>2027-01-04T08:00:00</Start><Finish>${finish}</Finish><Milestone>${i ? 1 : 0}</Milestone>${i > 1 ? `<PredecessorLink><PredecessorUID>${i}</PredecessorUID></PredecessorLink>` : ""}</Task>`).join("")}</Tasks></Project>`;
  it("importing a plan, then merging a newer version, then saving a baseline", async () => {
    await constant(async (n) => {
      const p = await newProject();
      return async () => {
        expect(await importMspdi(head, p.id, xml(n, "2027-01-08T17:00:00"), "p.xml")).toMatchObject({ created: n, updated: 0, links: n - 2 });
        expect(await importMspdi(head, p.id, xml(n + 1, "2027-01-15T17:00:00"), "p.xml", "merge")).toMatchObject({ created: 1, updated: n });
        await saveBaseline(head, p.id, "B1");
        const tasks = await prisma.planTask.findMany({ where: { projectId: p.id }, orderBy: { sortOrder: "asc" } });
        const end = new Date("2027-01-15T17:00:00Z");
        expect(tasks.map((t) => [t.name, t.parentId, t.finish.getTime(), t.baselineFinish?.getTime()])).toEqual(range(n + 1).map((i) => [`T${i}`, i ? tasks[0].id : null, tasks[0].finish.getTime(), tasks[0].finish.getTime()]));
        expect(tasks[0].finish.getTime()).toBe(end.getTime());
        const ms = await prisma.milestone.findMany({ where: { projectId: p.id } });
        expect(ms.map((m) => m.dueDate.getTime())).toEqual(range(n).map(() => end.getTime()));
      };
    });
  });
  it("moving a task under a deep parent", () => constant(async (n) => {
    const p = await newProject(), ids = range(n).map(() => crypto.randomUUID()), d = new Date("2027-02-01");
    await prisma.planTask.createMany({ data: ids.map((id, i) => ({ id, projectId: p.id, name: `T${i}`, start: d, finish: d, parentId: i ? ids[i - 1] : null })) });
    return () => expect(updateTask(head, ids[0], { parentId: ids[n - 1] })).rejects.toThrow("its own ancestor");
  }));
  it("implementing a change that moves every milestone", () => constant(async (n) => {
    const p = await newProject();
    await prisma.milestone.createMany({ data: range(n).map((i) => ({ projectId: p.id, name: `M${i}`, dueDate: new Date("2027-03-01") })) });
    const cr = await prisma.changeRequest.create({ data: { projectId: p.id, number: 1, title: "Later", category: "Schedule", requesterId: head.user.id, scheduleImpactDays: 10, financialImpact: 0, status: "APPROVED" } });
    return async () => {
      await implementChange(head, cr.id);
      const at = new Date("2027-03-11").getTime();
      expect((await prisma.milestone.findMany({ where: { projectId: p.id } })).every((m) => m.dueDate.getTime() === at && m.baselineDate?.getTime() === at)).toBe(true);
    };
  }));
  it("prioritisation scores", () => constant(async (n) => {
    const p = await newProject(), ids = range(n).map(() => crypto.randomUUID()); criterionIds.push(...ids);
    await prisma.priorityCriterion.createMany({ data: ids.map((id, i) => ({ id, workspaceId: head.workspaceId, name: `QC ${id}`, weight: 1, sortOrder: 100 + i })) });
    await prisma.projectScore.create({ data: { projectId: p.id, criterionId: ids[0], score: 1 } });
    return async () => {
      await call(scores as typeof bulk, "PUT", { scores: Object.fromEntries(ids.map((id) => [id, 7])) }, { id: p.id });
      expect(await prisma.projectScore.count({ where: { projectId: p.id, score: 7 } })).toBe(n);
    };
  }));
});

describe("administration and jobs", () => {
  it("switching a project to a workflow with many statuses", () => constant(async (n) => {
    const from = await createWorkflow(head, { name: `QC from ${seq}` }), to = await createWorkflow(head, { name: `QC to ${seq}` }); workflowIds.push(from.id, to.id);
    const extra = range(n).map((i) => ({ name: `S${i}`, category: "IN_PROGRESS", sortOrder: 10 + i }));
    await prisma.workflowStatus.createMany({ data: [from, to].flatMap((w) => extra.map((s) => ({ ...s, workflowId: w.id }))) });
    const p = await newProject(), old = await prisma.workflowStatus.findMany({ where: { workflowId: from.id, name: { startsWith: "S" } }, orderBy: { sortOrder: "asc" } });
    await seedIssues(p, n, (i) => ({ statusId: old[i].id })); await prisma.project.update({ where: { id: p.id }, data: { workflowId: from.id } });
    await prisma.board.create({ data: { projectId: p.id, name: "Wide", kind: "KANBAN", columns: { createMany: { data: old.map((s, i) => ({ name: s.name, sortOrder: i, statusIds: [s.id] })) } } } });
    return async () => {
      expect(await assignWorkflow(head, to.id, p.id)).toEqual({ moved: n });
      expect((await prisma.issue.findMany({ where: { projectId: p.id }, include: { status: true }, orderBy: { number: "asc" } })).map((i) => [i.status.workflowId, i.status.name])).toEqual(extra.map((s) => [to.id, s.name]));
    };
  }));
  it("copying a workflow with many statuses", () => constant(async (n) => {
    const src = await createWorkflow(head, { name: `QC source ${seq++}` }); workflowIds.push(src.id);
    await prisma.workflowStatus.createMany({ data: range(n).map((i) => ({ workflowId: src.id, name: `S${i}`, category: "TODO", sortOrder: 10 + i })) });
    return async () => { const w = await createWorkflow(head, { name: `QC copy ${seq++}`, copyFrom: src.id }); workflowIds.push(w.id); expect(await prisma.workflowStatus.count({ where: { workflowId: w.id } })).toBe(n + 3); };
  }));
  it("adding a status to a workflow that many boards use", () => constant(async (n) => {
    const wf = await createWorkflow(head, { name: `QC boards ${seq}` }); workflowIds.push(wf.id);
    const st = await prisma.workflowStatus.findMany({ where: { workflowId: wf.id }, orderBy: { sortOrder: "asc" } });
    const p = await newProject(); await prisma.board.deleteMany({ where: { projectId: p.id } }); await prisma.project.update({ where: { id: p.id }, data: { workflowId: wf.id } });
    await prisma.$transaction(range(n).map((i) => prisma.board.create({ data: { projectId: p.id, name: `B${i}`, kind: "KANBAN", columns: { create: st.map((s, c) => ({ name: s.name, sortOrder: c, statusIds: [s.id] })) } } })));
    return async () => {
      await changeWorkflow(head, wf.id, { op: "addStatus", name: "Waiting", category: "TODO", color: "#000000" });
      const s = await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: wf.id, name: "Waiting" } });
      expect(await prisma.boardColumn.count({ where: { board: { projectId: p.id }, statusIds: { has: s.id } } })).toBe(n);
    };
  }));
  it("finding a free project key", () => constant(async (n) => {
    const word = `Zq${keyOf(seq)}`; await prisma.project.createMany({ data: range(n).map((i) => ({ workspaceId: head.workspaceId, name: word, key: word.toUpperCase() + (i ? i + 1 : "") })) });
    projectIds.push(...(await prisma.project.findMany({ where: { name: word } })).map((p) => p.id)); seq++;
    return async () => expect((await newProject({ name: word, key: undefined })).key).toBe(`${word.toUpperCase()}${n + 1}`);
  }));
  it("saving the members of a team", () => constant(async (n) => {
    const ids = members.slice(0, n);
    return async () => { const t = await changeConfig(head, { entity: "team", action: "create", name: `QC team ${seq++}`, memberIds: ids }) as { id: string }; teamIds.push(t.id); expect(await prisma.teamMember.count({ where: { teamId: t.id } })).toBe(ids.length); };
  }));
  it("reminders", () => constant(async (n) => {
    const p = await newProject({ managerId: members[1] }); await prisma.project.update({ where: { id: p.id }, data: { status: "ACTIVE" } });
    await seedIssues(p, n, (i) => ({ assigneeId: members[i % members.length], dueDate: new Date("2026-01-01") }));
    await prisma.milestone.createMany({ data: range(n).map((i) => ({ projectId: p.id, name: `M${i}`, dueDate: new Date("2026-01-01") })) });
    await prisma.risk.createMany({ data: range(n).map((i) => ({ projectId: p.id, number: i + 1, title: `R${i}`, probability: 1, impact: 1, score: 1, ownerId: members[0], targetDate: new Date("2026-01-01") })) });
    await prisma.changeRequest.createMany({ data: range(n).map((i) => ({ projectId: p.id, number: i + 1, title: `C${i}`, category: "Scope", requesterId: head.user.id, status: "SUBMITTED" })) });
    const crs = await prisma.changeRequest.findMany({ where: { projectId: p.id } });
    await prisma.approval.createMany({ data: crs.map((c) => ({ changeRequestId: c.id, step: 1, approverRole: "HEAD_OF_PMO" })) });
    return async () => {
      await runReminders();
      const mine = { createdAt: { gte: started } };
      expect(await prisma.notification.count({ where: { ...mine, kind: "issue.overdue", title: { startsWith: `${p.key}-` } } })).toBe(n);
      for (const kind of ["milestone.missed", "risk.overdue"]) expect(await prisma.notification.count({ where: { ...mine, kind, title: { startsWith: `${p.key}:` } } })).toBe(n);
      expect(await prisma.notification.count({ where: { ...mine, kind: "approval.waiting", userId: head.user.id, title: { startsWith: `${p.key}:` } } })).toBe(n);
    };
  }));
  it("audit log export", async () => {
    await prisma.auditLog.createMany({ data: range(120).map((i) => ({ workspaceId: head.workspaceId, userId: head.user.id, eventType: i < 20 ? "qc.few" : "qc.many", entityType: "Test" })) });
    const run = (t: string) => count(async () => expect((await (await call(auditExport as typeof bulk, "GET", null, {}, `http://localhost/api/admin/audit?format=csv&eventType=${t}`)).text()).trim().split("\n").length).toBeGreaterThan(20));
    expect(await run("qc.many")).toBeLessThanOrEqual(await run("qc.few"));
  });
});

describe("behaviour that batching must keep", () => {
  it("closes a blocker and the issue it blocks in one bulk action, but not in the wrong order", async () => {
    const done = async (p: { workflowId: string | null }) => (await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: p.workflowId!, name: "Done" } })).id;
    for (const order of [[0, 1], [1, 0]]) {
      const p = await newProject(), issues = await seedIssues(p, 2); await linkIssues(head, issues[0].key, issues[1].key, "BLOCKS");
      const r = await (await call(bulk, "POST", { keys: order.map((i) => issues[i].key), toStatusId: await done(p) })).json() as { data: { results: { ok: boolean; error?: string }[] } };
      expect(r.data.results.map((x) => x.ok)).toEqual(order[0] === 0 ? [true, true] : [false, true]);
    }
  });
  it("reports each failed issue and still updates the others", async () => {
    const p = await newProject(), [a] = await seedIssues(p, 1), archived = await newProject(), [b] = await seedIssues(archived, 1);
    await prisma.project.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const r = await (await call(bulk, "POST", { keys: ["NOPE-1", a.key, b.key], patch: { priority: "Low" } })).json() as { data: { updated: number; failed: number; results: { key: string; ok: boolean; error?: string }[] } };
    expect(r.data).toMatchObject({ updated: 1, failed: 2, results: [{ key: "NOPE-1", ok: false, error: "Issue not found" }, { key: a.key, ok: true }, { key: b.key, ok: false, error: "Project is archived and read-only" }] });
  });
  it("numbers issues without gaps when two people create at once", async () => {
    const p = await newProject(), make = () => createIssue(head, p.id, { summary: "x", typeId: type.Task, priority: "Low", dueDate: null, startDate: null });
    expect((await Promise.all([make(), make(), make()])).map((i) => i.number).sort()).toEqual([1, 2, 3]);
  });
});
