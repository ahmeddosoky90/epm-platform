import { Prisma, type Project } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { requirePermission, type Ctx } from "../auth";
import { audit } from "../audit";
import { nextFree } from "../unique";
import { badRequest, conflict, forbidden } from "../errors";
import { amount, currencyCode, isRealDate, patchOf } from "../validation";
import { suggestProjectKey } from "../calc/workflow";
import { loadProject } from "./access";
import { createDefaultBoards } from "./bootstrap";
import { lockProject } from "./governance";

type Tx = Prisma.TransactionClient;
const optDate = z.string().refine((v) => isRealDate(v.slice(0, 10)) && !Number.isNaN(Date.parse(v)), "Enter a real date (YYYY-MM-DD)").nullable().optional().transform((v) => (v ? new Date(v) : v === null ? null : undefined));
const money = amount.transform((v) => new Prisma.Decimal(v));

export const projectCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,9}$/, "Key must be 2-10 letters/digits starting with a letter").optional(),
  description: z.string().max(10_000).optional(),
  type: z.string().max(60).optional(),
  category: z.string().max(60).optional(),
  methodology: z.enum(["AGILE", "WATERFALL", "HYBRID"]).default("HYBRID"),
  priority: z.enum(["Critical", "High", "Medium", "Low"]).default("Medium"),
  businessUnit: z.string().max(80).optional(),
  sponsor: z.string().max(120).optional(),
  businessOwner: z.string().max(120).optional(),
  classification: z.string().max(60).optional(),
  complexity: z.enum(["Low", "Medium", "High", "Very High"]).optional(),
  managerId: z.string().uuid().optional(),
  portfolioId: z.string().uuid().nullable().optional(),
  programId: z.string().uuid().nullable().optional(),
  templateId: z.string().uuid().optional(),
  startDate: optDate,
  plannedEndDate: optDate,
  currency: currencyCode.optional(),
  approvedBudget: money.optional(),
  capexBudget: money.optional(),
  opexBudget: money.optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
});
export const projectUpdateSchema = patchOf(projectCreateSchema.omit({ key: true, templateId: true })).extend({
  status: z.enum(["PROPOSED", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"]).optional(),
  health: z.enum(["GREEN", "AMBER", "RED"]).optional(),
  progress: z.number().int().min(0).max(100).optional(),
  actualStartDate: optDate,
  actualEndDate: optDate,
  lifecycleStageId: z.string().uuid().optional(),
  objectiveIds: z.array(z.string().uuid()).max(20).optional(),
});

async function uniqueKey(tx: Tx, workspaceId: string, base: string) {
  const stem = base.slice(0, 8);
  const taken = await tx.project.findMany({ where: { workspaceId, key: { startsWith: stem } }, select: { key: true } });
  return nextFree(taken.map((p) => p.key), (n) => (n === 1 ? base : `${stem}${n}`));
}

/** CAPEX and OPEX are parts of the approved budget, so together they cannot be more than it. */
function checkBudget(b: { approvedBudget?: Prisma.Decimal | null; capexBudget?: Prisma.Decimal | null; opexBudget?: Prisma.Decimal | null }) {
  const split = new Prisma.Decimal(b.capexBudget ?? 0).plus(b.opexBudget ?? 0);
  if (split.greaterThan(b.approvedBudget ?? 0)) throw badRequest(`CAPEX plus OPEX (${split.toFixed(2)}) is more than the approved budget (${new Prisma.Decimal(b.approvedBudget ?? 0).toFixed(2)})`);
}

/**
 * Once a project has started, its approved budget and end date change only when an approved change request is implemented.
 * A project that started without them can still get its first ones. Returns the patch without the values that stay the same.
 */
function protectApproved(now: Project, patch: z.infer<typeof projectUpdateSchema>) {
  if (now.status === "PROPOSED") return patch;
  if (patch.status === "PROPOSED") throw badRequest("A project that has started cannot go back to proposed");
  const { approvedBudget, currency, plannedEndDate, ...rest } = patch;
  const day = (d: Date | null) => d?.toISOString().slice(0, 10), hasBudget = !now.approvedBudget.isZero();
  if (hasBudget && ((approvedBudget && !approvedBudget.equals(now.approvedBudget)) || (currency && currency !== now.currency))) throw badRequest("The budget of this project is approved. Raise a change request to change it.");
  if (now.plannedEndDate && plannedEndDate !== undefined && day(plannedEndDate) !== day(now.plannedEndDate)) throw badRequest("The end date of this project is approved. Raise a change request to change it.");
  return { ...rest, ...(hasBudget ? {} : { approvedBudget, currency }), ...(now.plannedEndDate ? {} : { plannedEndDate }) };
}

/** Checks the references and returns the portfolio to store: a project in a program is always in the program's portfolio. */
async function checkRefs(tx: Tx, ws: string, d: { portfolioId?: string | null; programId?: string | null; managerId?: string }) {
  let portfolioId = d.portfolioId ?? null;
  if (d.portfolioId && !(await tx.portfolio.findFirst({ where: { id: d.portfolioId, workspaceId: ws } }))) throw badRequest("Unknown portfolio");
  if (d.programId) {
    const pg = await tx.program.findFirst({ where: { id: d.programId, workspaceId: ws } });
    if (!pg) throw badRequest("Unknown program");
    if (d.portfolioId && pg.portfolioId !== d.portfolioId) throw badRequest(pg.portfolioId ? "The program belongs to a different portfolio" : "The program is not in the selected portfolio");
    portfolioId = pg.portfolioId;
  }
  if (d.managerId && !(await tx.workspaceMember.findFirst({ where: { workspaceId: ws, userId: d.managerId, isActive: true } }))) throw badRequest("Project manager must be a workspace member");
  return portfolioId;
}

export async function createProject(ctx: Ctx, input: z.infer<typeof projectCreateSchema>) {
  requirePermission(ctx, "project:create");
  if (input.startDate && input.plannedEndDate && input.plannedEndDate < input.startDate) throw badRequest("Planned end date is before start date");
  checkBudget(input);
  if ([input.approvedBudget, input.capexBudget, input.opexBudget].some((v) => v && !v.isZero())) requirePermission(ctx, "finance:edit");
  return prisma.$transaction(async (tx) => {
    const portfolioId = await checkRefs(tx, ctx.workspaceId, input);
    let key = input.key;
    if (key) { if (await tx.project.findUnique({ where: { workspaceId_key: { workspaceId: ctx.workspaceId, key } } })) throw conflict(`Project key ${key} is already used`); }
    else key = await uniqueKey(tx, ctx.workspaceId, suggestProjectKey(input.name));
    const workflow = await tx.workflow.findFirst({ where: { workspaceId: ctx.workspaceId, isDefault: true } });
    const firstStage = await tx.lifecycleStage.findFirst({ where: { workspaceId: ctx.workspaceId }, orderBy: { sortOrder: "asc" } });
    const managerId = input.managerId ?? ctx.user.id;
    const { templateId, ...rest } = input;
    const project = await tx.project.create({
      data: {
        ...rest, portfolioId, key, workspaceId: ctx.workspaceId, managerId, ownerId: ctx.user.id,
        currency: input.currency ?? ctx.workspace.currency, tags: input.tags ?? [],
        workflowId: workflow?.id, lifecycleStageId: firstStage?.id, status: "PROPOSED",
        members: { create: [{ userId: managerId, projectRole: "Manager" }, ...(managerId !== ctx.user.id ? [{ userId: ctx.user.id, projectRole: "Manager" }] : [])] },
      },
    });
    // Default boards; columns map onto the workflow's statuses
    await createDefaultBoards(tx, project.id, workflow?.id ?? null, input.methodology);
    const stages = await tx.governanceStageDef.findMany({ where: { workspaceId: ctx.workspaceId } });
    await tx.projectGate.createMany({ data: stages.map((s) => ({ projectId: project.id, stageId: s.id })) });
    if (templateId) await applyTemplate(tx, ctx, project.id, templateId, input.startDate ?? new Date(), input.plannedEndDate ?? null);
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "project.created", entityType: "Project", entityId: project.id, after: { key, name: project.name, templateId }, ip: ctx.ip }, tx);
    return project;
  });
}

async function applyTemplate(tx: Tx, ctx: Ctx, projectId: string, templateId: string, start: Date, end: Date | null) {
  const t = await tx.projectTemplate.findFirst({ where: { id: templateId, workspaceId: ctx.workspaceId } });
  if (!t) throw badRequest("Unknown template");
  const def = t.definition as { milestones?: { name: string; offsetDays: number }[]; tasks?: { summary: string; type: string }[] };
  // Template offsets describe a typical project; a shorter one gets the same milestones at the same proportions
  const longest = Math.max(0, ...(def.milestones ?? []).map((m) => m.offsetDays));
  const days = end ? Math.floor((end.getTime() - start.getTime()) / 86400000) : null;
  const scale = days !== null && longest > days ? days / longest : 1;
  await tx.milestone.createMany({ data: (def.milestones ?? []).map((m) => {
    const due = new Date(start.getTime() + Math.floor(m.offsetDays * scale) * 86400000);
    return { projectId, name: m.name, dueDate: due, baselineDate: due };
  }) });
  const p = await tx.project.findUniqueOrThrow({ where: { id: projectId } });
  const initial = await tx.workflowStatus.findFirst({ where: { workflowId: p.workflowId!, isInitial: true } });
  const types = new Map((await tx.issueType.findMany({ where: { workspaceId: ctx.workspaceId } })).map((x) => [x.name, x.id]));
  const tasks = initial ? (def.tasks ?? []).filter((x) => types.has(x.type)) : [];
  await tx.issue.createMany({ data: tasks.map((task, i) => { const number = p.issueCounter + i + 1; return { projectId, number, key: `${p.key}-${number}`, summary: task.summary, typeId: types.get(task.type)!, statusId: initial!.id, reporterId: ctx.user.id, rank: number * 1000 }; }) });
  await tx.project.update({ where: { id: projectId }, data: { issueCounter: p.issueCounter + tasks.length, methodology: p.methodology ?? t.methodology } });
}

export async function updateProject(ctx: Ctx, idOrKey: string, patch: z.infer<typeof projectUpdateSchema>) {
  const p = await loadProject(ctx, idOrKey, { write: true });
  const touchesMoney = ["approvedBudget", "capexBudget", "opexBudget", "currency"].some((k) => k in patch);
  if (touchesMoney) { requirePermission(ctx, "finance:edit"); checkBudget({ approvedBudget: patch.approvedBudget ?? p.approvedBudget, capexBudget: patch.capexBudget ?? p.capexBudget, opexBudget: patch.opexBudget ?? p.opexBudget }); }
  const after = <K extends "startDate" | "plannedEndDate" | "actualStartDate" | "actualEndDate">(k: K) => (patch[k] !== undefined ? patch[k] : p[k]);
  if ((patch.startDate !== undefined || patch.plannedEndDate !== undefined) && after("startDate") && after("plannedEndDate") && after("plannedEndDate")! < after("startDate")!) throw badRequest("Planned end date is before start date");
  if ((patch.actualStartDate !== undefined || patch.actualEndDate !== undefined) && after("actualStartDate") && after("actualEndDate") && after("actualEndDate")! < after("actualStartDate")!) throw badRequest("Actual end date is before actual start date");
  if (patch.lifecycleStageId) {
    const st = await prisma.lifecycleStage.findFirst({ where: { id: patch.lifecycleStageId, workspaceId: ctx.workspaceId } });
    if (!st) throw badRequest("Unknown lifecycle stage");
    if (!ctx.permissions.includes("*") && !ctx.permissions.includes("governance:approve")) {
      // Stages that need approval cannot be jumped over either
      const cur = p.lifecycleStageId ? await prisma.lifecycleStage.findUnique({ where: { id: p.lifecycleStageId } }) : null;
      const gated = st.id === p.lifecycleStageId ? null : st.requiresApproval ? st : await prisma.lifecycleStage.findFirst({ where: { workspaceId: ctx.workspaceId, requiresApproval: true, sortOrder: { gt: cur?.sortOrder ?? -1, lt: st.sortOrder } }, orderBy: { sortOrder: "asc" } });
      if (gated) throw forbidden(`Moving to "${gated.name}" requires governance approval rights`);
    }
  }
  return prisma.$transaction(async (tx) => {
    await lockProject(tx, p.id); // a change request implemented at the same moment is not overwritten with older values
    patch = protectApproved(await tx.project.findUniqueOrThrow({ where: { id: p.id } }), patch);
    if (patch.portfolioId !== undefined || patch.programId !== undefined || patch.managerId) {
      // Choosing only a program moves the project into that program's portfolio; choosing only a portfolio must fit the current program
      const programId = patch.programId !== undefined ? patch.programId : p.programId;
      const portfolioId = await checkRefs(tx, ctx.workspaceId, { portfolioId: patch.portfolioId ?? (patch.programId ? undefined : p.portfolioId), programId, managerId: patch.managerId });
      if (patch.portfolioId !== undefined || patch.programId !== undefined) patch = { ...patch, portfolioId: patch.portfolioId === null && !programId ? null : portfolioId };
    }
    const { objectiveIds, ...fields } = patch;
    if (objectiveIds) {
      if ((await tx.strategicObjective.count({ where: { id: { in: objectiveIds }, workspaceId: ctx.workspaceId } })) !== new Set(objectiveIds).size) throw badRequest("Unknown strategic objective");
      await tx.projectObjective.deleteMany({ where: { projectId: p.id } });
      await tx.projectObjective.createMany({ data: [...new Set(objectiveIds)].map((objectiveId) => ({ projectId: p.id, objectiveId })) });
    }
    const before: Record<string, unknown> = {};
    for (const k of Object.keys(fields)) before[k] = (p as Record<string, unknown>)[k];
    const u = await tx.project.update({ where: { id: p.id }, data: fields });
    if (patch.managerId) await tx.projectMember.upsert({ where: { projectId_userId: { projectId: p.id, userId: patch.managerId } }, create: { projectId: p.id, userId: patch.managerId, projectRole: "Manager" }, update: { projectRole: "Manager" } });
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: touchesMoney ? "project.financials_updated" : "project.updated", entityType: "Project", entityId: p.id, before, after: patch, ip: ctx.ip }, tx);
    return u;
  });
}

export async function setArchived(ctx: Ctx, idOrKey: string, archived: boolean) {
  requirePermission(ctx, "project:archive");
  const p = await loadProject(ctx, idOrKey, { allowArchived: true });
  const u = await prisma.project.update({ where: { id: p.id }, data: { archivedAt: archived ? new Date() : null } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: archived ? "project.archived" : "project.restored", entityType: "Project", entityId: p.id, ip: ctx.ip });
  return u;
}
