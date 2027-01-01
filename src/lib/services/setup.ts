import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { requirePermission, type Ctx } from "../auth";
import { audit, auditMany } from "../audit";
import { nextFree } from "../unique";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { isoDate } from "../validation";
import { assertProjectContributor, loadProject } from "./access";
import { bootstrapWorkspace } from "./bootstrap";
import { placeStatus } from "../calc/board-columns";

type Tx = Prisma.TransactionClient;
const day = isoDate.transform((v) => new Date(v + "T00:00:00Z"));

// ─── Workspaces ───────────────────────────────────────────────────────────

export const workspaceSchema = z.object({
  name: z.string().trim().min(2).max(80), description: z.string().max(500).optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code such as EGP").default("EGP"),
  timezone: z.string().max(60).default("Africa/Cairo").refine((v) => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }, "Unknown time zone"),
});
/** Super users can open a new, empty workspace. They become its Head of PMO; nobody else is a member yet. */
export async function createWorkspace(ctx: Ctx, b: z.infer<typeof workspaceSchema>) {
  if (!ctx.permissions.includes("*")) throw forbidden("Only a super user can create workspaces");
  const base = b.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "workspace";
  return prisma.$transaction(async (tx) => {
    if (await tx.workspace.findFirst({ where: { name: { equals: b.name, mode: "insensitive" }, members: { some: { userId: ctx.user.id } } } })) throw conflict("You already have a workspace with that name");
    const slug = nextFree((await tx.workspace.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((w) => w.slug), (n) => (n === 1 ? base : `${base}-${n}`));
    const ws = await tx.workspace.create({ data: { ...b, slug } });
    await bootstrapWorkspace(tx, ws.id);
    const role = await tx.role.findFirstOrThrow({ where: { workspaceId: ws.id, key: "HEAD_OF_PMO" } });
    await tx.workspaceMember.create({ data: { workspaceId: ws.id, userId: ctx.user.id, roleId: role.id } });
    await auditMany([ws.id, ctx.workspaceId].map((workspaceId) => ({ workspaceId, userId: ctx.user.id, eventType: "workspace.created", entityType: "Workspace", entityId: ws.id, after: { name: ws.name, currency: ws.currency, timezone: ws.timezone }, ip: ctx.ip })), tx);
    return { id: ws.id, name: ws.name };
  }, { timeout: 30000 });
}

// ─── Workflows ────────────────────────────────────────────────────────────

export const workflowCreateSchema = z.object({ name: z.string().trim().min(2).max(80), description: z.string().max(300).optional(), copyFrom: z.string().uuid().nullable().optional() });
export async function createWorkflow(ctx: Ctx, b: z.infer<typeof workflowCreateSchema>) {
  requirePermission(ctx, "admin:workflows");
  if (await prisma.workflow.findFirst({ where: { workspaceId: ctx.workspaceId, name: { equals: b.name, mode: "insensitive" } } })) throw conflict("A workflow with that name already exists");
  const src = b.copyFrom ? await prisma.workflow.findFirst({ where: { id: b.copyFrom, workspaceId: ctx.workspaceId }, include: { statuses: { orderBy: { sortOrder: "asc" } }, transitions: true } }) : null;
  if (b.copyFrom && !src) throw notFound("Workflow");
  return prisma.$transaction(async (tx) => {
    const wf = await tx.workflow.create({ data: { workspaceId: ctx.workspaceId, name: b.name, description: b.description ?? src?.description } });
    const statuses = src?.statuses ?? [
      { id: "todo", name: "To Do", category: "TODO", color: "#8e8e93", isInitial: true }, { id: "doing", name: "In Progress", category: "IN_PROGRESS", color: "#0a84ff", isInitial: false }, { id: "done", name: "Done", category: "DONE", color: "#34c759", isInitial: false },
    ];
    const ids = new Map(statuses.map((s) => [s.id, randomUUID() as string]));
    await tx.workflowStatus.createMany({ data: statuses.map((s, i) => ({ id: ids.get(s.id)!, workflowId: wf.id, name: s.name, category: s.category, color: s.color, isInitial: s.isInitial, sortOrder: i })) });
    const transitions = src
      ? src.transitions.map((t) => ({ name: t.name, fromStatusId: t.fromStatusId ? ids.get(t.fromStatusId)! : null, toStatusId: ids.get(t.toStatusId)!, allowedRoles: t.allowedRoles, requiredFields: t.requiredFields, conditions: t.conditions ?? {}, postFunctions: t.postFunctions ?? {} }))
      : [["Start", "todo", "doing"], ["Back to To Do", "doing", "todo"], ["Done", "doing", "done"], ["Reopen", "done", "todo"]].map(([name, f, t]) => ({ name, fromStatusId: ids.get(f)!, toStatusId: ids.get(t)!, allowedRoles: [], requiredFields: [], conditions: {}, postFunctions: name === "Done" ? { setResolution: "Done" } : name === "Reopen" ? { clearResolution: true } : {} }));
    await tx.workflowTransition.createMany({ data: transitions.map((t) => ({ ...t, workflowId: wf.id })) as Prisma.WorkflowTransitionCreateManyInput[] });
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "workflow.created", entityType: "Workflow", entityId: wf.id, after: { name: wf.name, copiedFrom: src?.name }, ip: ctx.ip }, tx);
    return wf;
  });
}

export async function deleteWorkflow(ctx: Ctx, id: string) {
  requirePermission(ctx, "admin:workflows");
  const wf = await prisma.workflow.findFirst({ where: { id, workspaceId: ctx.workspaceId }, include: { _count: { select: { projects: true } } } });
  if (!wf) throw notFound("Workflow");
  if (wf.isDefault) throw badRequest("This is the default workflow for new projects. Make another one the default first.");
  if (wf._count.projects) throw badRequest(`Projects that use this workflow: ${wf._count.projects}. Assign them another one first.`);
  if (await prisma.issue.count({ where: { status: { workflowId: id } } })) throw badRequest("Some issues still have a status from this workflow");
  await prisma.workflow.delete({ where: { id } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "workflow.deleted", entityType: "Workflow", entityId: id, before: { name: wf.name }, ip: ctx.ip });
}

/** Moves a project to another workflow. Every issue keeps its status name, or takes the first status of the same category. */
export async function assignWorkflow(ctx: Ctx, workflowId: string, projectId: string) {
  requirePermission(ctx, "admin:workflows");
  const wf = await prisma.workflow.findFirst({ where: { id: workflowId, workspaceId: ctx.workspaceId }, include: { statuses: { orderBy: { sortOrder: "asc" } } } });
  if (!wf) throw notFound("Workflow");
  const project = await loadProject(ctx, projectId, { active: true });
  if (project.workflowId === wf.id) throw badRequest("The project already uses this workflow");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Project" WHERE id = ${project.id} FOR UPDATE`;
    const boards = await tx.board.findMany({ where: { projectId: project.id }, include: { columns: { orderBy: { sortOrder: "asc" } } } });
    const used = (await tx.issue.groupBy({ by: ["statusId"], where: { projectId: project.id }, _count: true }));
    const old = await tx.workflowStatus.findMany({ where: { OR: [{ id: { in: used.map((u) => u.statusId) } }, { workflowId: project.workflowId ?? "" }] } });
    const map = new Map<string, string>();
    for (const s of old) {
      const to = wf.statuses.find((x) => x.name.toLowerCase() === s.name.toLowerCase() && x.category === s.category) ?? wf.statuses.find((x) => x.category === s.category);
      if (to) map.set(s.id, to.id);
      else if (used.some((u) => u.statusId === s.id)) throw badRequest(`"${wf.name}" has no status that matches "${s.name}". Add a status of the same category first.`);
    }
    const steps = used.map((u) => ({ from: u.statusId, to: map.get(u.statusId)! })).filter((s) => s.from !== s.to);
    const moved = steps.length ? await tx.$executeRaw`UPDATE "Issue" i SET "statusId" = s."to", "updatedAt" = ${new Date()} FROM unnest(${steps.map((s) => s.from)}::text[], ${steps.map((s) => s.to)}::text[]) AS s("from", "to") WHERE i."projectId" = ${project.id} AND i."statusId" = s."from"` : 0;
    await setColumnStatuses(tx, boards.flatMap((b) => {
      const seen = new Set<string>();
      let cols = b.columns.map((c) => ({ id: c.id, statusIds: [...new Set(c.statusIds.map((s) => map.get(s)).filter((s): s is string => !!s))].filter((s) => !seen.has(s) && !!seen.add(s)) }));
      for (const s of wf.statuses) if (!seen.has(s.id)) cols = placeStatus(cols, s, wf.statuses);
      return cols;
    }));
    await tx.project.update({ where: { id: project.id }, data: { workflowId: wf.id } });
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "workflow.assigned", entityType: "Project", entityId: project.id, before: { workflowId: project.workflowId }, after: { workflowId: wf.id, workflow: wf.name, issuesMoved: moved }, ip: ctx.ip }, tx);
    return { moved };
  }, { timeout: 30000 });
}

/** A new status joins every board of the projects that use the workflow, so its cards stay visible. */
export async function addStatusToBoards(tx: Tx, workflowId: string, status: { id: string; category: string }) {
  const statuses = await tx.workflowStatus.findMany({ where: { workflowId } });
  const boards = await tx.board.findMany({ where: { project: { workflowId } }, include: { columns: { orderBy: { sortOrder: "asc" } } } });
  await setColumnStatuses(tx, boards.flatMap((b) => placeStatus(b.columns, status, statuses).filter((c, i) => c.statusIds.length !== b.columns[i].statusIds.length)));
}

const setColumnStatuses = (tx: Tx, cols: { id: string; statusIds: string[] }[]) =>
  tx.$executeRaw`UPDATE "BoardColumn" c SET "statusIds" = r."statusIds" FROM jsonb_to_recordset(${JSON.stringify(cols.map((c) => ({ id: c.id, statusIds: c.statusIds })))}::jsonb) AS r("id" text, "statusIds" text[]) WHERE c."id" = r."id"`;

// ─── Milestones ───────────────────────────────────────────────────────────

export const milestoneSchema = z.object({ name: z.string().trim().min(1).max(120), dueDate: day });
export const milestonePatchSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), dueDate: day.optional(), completed: z.boolean().optional() });
export async function createMilestone(ctx: Ctx, project: string, b: z.infer<typeof milestoneSchema>) {
  requirePermission(ctx, "plan:edit");
  const p = await loadProject(ctx, project, { write: true });
  const m = await prisma.milestone.create({ data: { projectId: p.id, name: b.name, dueDate: b.dueDate, baselineDate: b.dueDate } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "milestone.created", entityType: "Project", entityId: p.id, after: b, ip: ctx.ip });
  return m;
}
async function loadMilestone(ctx: Ctx, id: string) {
  requirePermission(ctx, "plan:edit");
  const m = await prisma.milestone.findUnique({ where: { id } });
  if (!m) throw notFound("Milestone");
  await loadProject(ctx, m.projectId, { write: true });
  return m;
}
export async function updateMilestone(ctx: Ctx, id: string, b: z.infer<typeof milestonePatchSchema>) {
  const m = await loadMilestone(ctx, id); const { completed, ...rest } = b;
  const u = await prisma.milestone.update({ where: { id }, data: { ...rest, ...(completed === undefined ? {} : completed ? { completedAt: m.completedAt ?? new Date(), status: "DONE" } : { completedAt: null, status: "PLANNED" }) } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: completed ? "milestone.completed" : "milestone.updated", entityType: "Project", entityId: m.projectId, before: { name: m.name, dueDate: m.dueDate, completedAt: m.completedAt }, after: b, ip: ctx.ip });
  return u;
}
export async function deleteMilestone(ctx: Ctx, id: string) {
  const m = await loadMilestone(ctx, id);
  await prisma.milestone.delete({ where: { id } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "milestone.deleted", entityType: "Project", entityId: m.projectId, before: { name: m.name, dueDate: m.dueDate }, ip: ctx.ip });
}

// ─── Versions and releases ────────────────────────────────────────────────

export const versionSchema = z.object({ name: z.string().trim().min(1).max(60), releaseDate: day.nullable().optional() });
export const versionPatchSchema = versionSchema.partial().extend({ released: z.boolean().optional() });
async function versionProject(ctx: Ctx, project: string) {
  requirePermission(ctx, "agile:manage");
  const p = await loadProject(ctx, project, { active: true }); await assertProjectContributor(ctx, p.id);
  return p;
}
const nameFree = async (projectId: string, name: string, id?: string) => { if (await prisma.version.findFirst({ where: { projectId, name: { equals: name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) } })) throw conflict(`Version ${name} already exists in this project`); };
export async function createVersion(ctx: Ctx, project: string, b: z.infer<typeof versionSchema>) {
  const p = await versionProject(ctx, project); await nameFree(p.id, b.name);
  const v = await prisma.version.create({ data: { projectId: p.id, name: b.name, releaseDate: b.releaseDate ?? null } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "version.created", entityType: "Project", entityId: p.id, after: b, ip: ctx.ip });
  return v;
}
async function loadVersion(ctx: Ctx, id: string) {
  const v = await prisma.version.findUnique({ where: { id } });
  if (!v) throw notFound("Version");
  await versionProject(ctx, v.projectId); return v;
}
export async function updateVersion(ctx: Ctx, id: string, b: z.infer<typeof versionPatchSchema>) {
  const v = await loadVersion(ctx, id); if (b.name) await nameFree(v.projectId, b.name, id);
  const u = await prisma.version.update({ where: { id }, data: { ...b, ...(b.released && !v.releaseDate && !b.releaseDate ? { releaseDate: new Date(new Date().toISOString().slice(0, 10)) } : {}) } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: b.released ? "version.released" : "version.updated", entityType: "Project", entityId: v.projectId, before: { name: v.name, releaseDate: v.releaseDate, released: v.released }, after: b, ip: ctx.ip });
  return u;
}
export async function deleteVersion(ctx: Ctx, id: string) {
  const v = await loadVersion(ctx, id);
  const n = await prisma.issue.count({ where: { fixVersionId: id } });
  if (n) throw badRequest(`Issues planned for this version: ${n}. Move them to another version first.`);
  await prisma.version.delete({ where: { id } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "version.deleted", entityType: "Project", entityId: v.projectId, before: { name: v.name }, ip: ctx.ip });
}

// ─── Teams ────────────────────────────────────────────────────────────────

/** Adds everyone in a team to a project. People who already have a project role keep it. */
export async function addTeamToProject(ctx: Ctx, project: string, teamId: string, projectRole: string) {
  const p = await loadProject(ctx, project, { write: true });
  const team = await prisma.team.findFirst({ where: { id: teamId, workspaceId: ctx.workspaceId }, include: { members: { where: { user: { memberships: { some: { workspaceId: ctx.workspaceId, isActive: true } } } } } } });
  if (!team) throw notFound("Team");
  const r = await prisma.projectMember.createMany({ data: team.members.map((m) => ({ projectId: p.id, userId: m.userId, projectRole })), skipDuplicates: true });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "project.team_added", entityType: "Project", entityId: p.id, after: { team: team.name, projectRole, added: r.count }, ip: ctx.ip });
  return { added: r.count, already: team.members.length - r.count };
}
