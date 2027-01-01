import { Prisma, type Issue } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import { can, requirePermission, type Ctx } from "../auth";
import { audit, auditMany } from "../audit";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors";
import { evaluateTransition, wouldCreateCycle, type TransitionRule } from "../calc/workflow";
import { assertProjectContributor, contributorRefusals, loadIssue, loadIssues, loadProject, projectScope } from "./access";
import { notify, notifyMany, resolveMentions } from "./notify";
import { isoDate, patchOf } from "../validation";
import { checkCustomFields, loadFieldRules } from "./custom-fields";

export const PRIORITIES = ["Blocker", "Critical", "High", "Medium", "Low"] as const;
export const LINK_TYPES = ["BLOCKS", "RELATES", "DUPLICATES", "DEPENDS_ON"] as const;
const dateish = z.union([z.string().datetime({ offset: true }), isoDate]).nullable().optional()
  .transform((v) => (v ? new Date(v) : v === null ? null : undefined));

export const issueCreateSchema = z.object({
  summary: z.string().trim().min(1).max(255),
  description: z.string().max(50_000).optional(),
  typeId: z.string().uuid(),
  priority: z.enum(PRIORITIES).default("Medium"),
  assigneeId: z.string().uuid().nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  sprintId: z.string().uuid().nullable().optional(),
  storyPoints: z.number().min(0).max(1000).nullable().optional(),
  originalEstimateMin: z.number().int().min(0).nullable().optional(),
  dueDate: dateish,
  startDate: dateish,
  labels: z.array(z.string().max(50)).max(30).optional(),
  components: z.array(z.string().max(50)).max(30).optional(),
  severity: z.enum(["S1", "S2", "S3", "S4"]).nullable().optional(),
  isShowStopper: z.boolean().optional(),
  customFields: z.record(z.string(), z.unknown()).optional(),
});
export const issueUpdateSchema = patchOf(issueCreateSchema).extend({
  remainingEstimateMin: z.number().int().min(0).nullable().optional(),
  fixVersionId: z.string().uuid().nullable().optional(),
  resolution: z.string().max(50).nullable().optional(),
});

const TRACKED = ["summary", "description", "typeId", "priority", "assigneeId", "parentId", "sprintId", "storyPoints", "originalEstimateMin",
  "remainingEstimateMin", "dueDate", "startDate", "labels", "components", "severity", "isShowStopper", "fixVersionId", "resolution", "statusId"] as const;

const fmt = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (Array.isArray(v)) return v.join(", ");
  if (v instanceof Prisma.Decimal) return v.toString();
  return String(v);
};

type IssuePatch = z.infer<typeof issueUpdateSchema>;
type IssueInput = z.infer<typeof issueCreateSchema>;

/** Loads everything that checkRefs looks at, once for any number of issues. `selves` are the issues that change; leave it out for new ones. */
async function loadRefs(tx: Prisma.TransactionClient, workspaceId: string, inputs: Partial<IssuePatch>[], selves: Issue[] = []) {
  const ids = (k: "assigneeId" | "sprintId" | "fixVersionId" | "parentId") => [...new Set(inputs.flatMap((d) => d[k] ?? []))];
  const people = ids("assigneeId"), sprintIds = ids("sprintId"), versionIds = ids("fixVersionId"), newParents = ids("parentId");
  const levels = inputs.some((d) => d.typeId || d.parentId), retyped = inputs.some((d) => d.typeId);
  const parentIds = levels ? [...new Set([...newParents, ...selves.flatMap((s) => s.parentId ?? [])])] : [];
  const types = levels ? await tx.issueType.findMany({ where: { workspaceId } }) : [];
  const members = people.length ? await tx.workspaceMember.findMany({ where: { workspaceId, userId: { in: people }, isActive: true }, select: { userId: true } }) : [];
  const parents = parentIds.length ? await tx.issue.findMany({ where: { id: { in: parentIds } }, include: { type: true } }) : [];
  const children = retyped && selves.length ? await tx.issue.findMany({ where: { parentId: { in: selves.map((s) => s.id) }, deletedAt: null }, select: { key: true, parentId: true, type: { select: { level: true } } } }) : [];
  const above = newParents.length && selves.length ? await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE up AS (SELECT "id", "parentId" FROM "Issue" WHERE "id" = ANY(${newParents}) UNION SELECT i."id", i."parentId" FROM "Issue" i JOIN up ON i."id" = up."parentId") SELECT "id" FROM up` : [];
  const sprints = sprintIds.length ? await tx.sprint.findMany({ where: { id: { in: sprintIds } } }) : [];
  const versions = versionIds.length ? await tx.version.findMany({ where: { id: { in: versionIds } } }) : [];
  return {
    types: new Map(types.map((t) => [t.id, t])), members: new Set(members.map((m) => m.userId)), parents: new Map(parents.map((p) => [p.id, p])), children,
    /** The new parent and everything above it. */
    above: new Set(above.map((a) => a.id)), sprints: new Map(sprints.map((x) => [x.id, x])), versions: new Map(versions.map((v) => [v.id, v])),
  };
}

function checkRefs(refs: Awaited<ReturnType<typeof loadRefs>>, projectId: string, d: Partial<IssuePatch>, self?: Issue) {
  if (d.startDate !== undefined || d.dueDate !== undefined) {
    const start = d.startDate !== undefined ? d.startDate : self?.startDate, due = d.dueDate !== undefined ? d.dueDate : self?.dueDate;
    if (start && due && due < start) throw badRequest("The due date is before the start date");
  }
  if (d.typeId && !refs.types.has(d.typeId)) throw badRequest("Unknown issue type");
  if (d.parentId) {
    if (d.parentId === self?.id) throw badRequest("An issue cannot be its own parent");
    const p = refs.parents.get(d.parentId);
    if (!p || p.projectId !== projectId || p.deletedAt) throw badRequest("Parent issue must be in the same project");
    if (self && refs.above.has(self.id)) throw badRequest("Parent change would create a hierarchy cycle");
  }
  if (d.typeId || d.parentId) {
    // Epic (3) > story, task, bug (2) > subtask (1): a parent must be on the same level or above, and subtasks have no children
    const type = refs.types.get(d.typeId ?? self?.typeId ?? ""), parentId = d.parentId !== undefined ? d.parentId : self?.parentId;
    const parent = parentId ? refs.parents.get(parentId) : undefined;
    if (type && parent && (parent.type.level === 1 || parent.type.level < type.level)) throw badRequest(`A ${type.name} cannot be placed under a ${parent.type.name}`);
    if (type && self && d.typeId) {
      const child = refs.children.find((c) => c.parentId === self.id && (type.level === 1 || c.type.level > type.level));
      if (child) throw badRequest(`This issue has child issues (${child.key}), so it cannot become a ${type.name}`);
    }
  }
  if (d.assigneeId && !refs.members.has(d.assigneeId)) throw badRequest("Assignee is not an active member of this workspace");
  if (d.sprintId) {
    const s = refs.sprints.get(d.sprintId);
    if (s?.projectId !== projectId) throw badRequest("Sprint not found in this project");
    if (s.state === "CLOSED" || s.state === "CANCELLED") throw badRequest("Cannot add issues to a closed sprint");
  }
  if (d.fixVersionId && refs.versions.get(d.fixVersionId)?.projectId !== projectId) throw badRequest("Version not found in this project");
}

/** One entry per issue asked for, in the same order: the changed issue, or why it was refused. */
export type IssueResult = { issue: Issue } | { error: AppError };
const attempt = <T>(run: () => T): T | AppError => { try { return run(); } catch (e) { if (e instanceof AppError) return e; throw e; } };
const single = ([r]: IssueResult[]) => { if ("error" in r) throw r.error; return r.issue; };

/** Loads issues that are about to change. Those that are missing, deleted, archived or not the caller's to change come back as an error. */
async function loadEditable(ctx: Ctx, idsOrKeys: string[], deleted: string): Promise<(Issue | AppError)[]> {
  const issues = await loadIssues(ctx, idsOrKeys);
  const refusals = await contributorRefusals(ctx, issues.flatMap((i) => i?.projectId ?? []));
  return issues.map((i) => (!i ? notFound("Issue") : i.deletedAt ? forbidden(deleted) : refusals.get(i.projectId) ?? i));
}

async function ensureWorkflow(projectId: string) {
  const p = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { workflowId: true, workspaceId: true } });
  if (p.workflowId) return p.workflowId;
  const wf = await prisma.workflow.findFirst({ where: { workspaceId: p.workspaceId, isDefault: true } });
  if (!wf) throw badRequest("No workflow configured for this project");
  await prisma.project.update({ where: { id: projectId }, data: { workflowId: wf.id } });
  return wf.id;
}

/** Create an issue. Key = PROJECTKEY-n where n comes from an atomic, never-decremented counter. */
export const createIssue = async (ctx: Ctx, projectIdOrKey: string, input: IssueInput) => (await createIssues(ctx, projectIdOrKey, [input]))[0];

/** Create several issues in one project. Either all of them are created or none. */
export async function createIssues(ctx: Ctx, projectIdOrKey: string, inputs: IssueInput[]) {
  requirePermission(ctx, "issue:create");
  const project = await loadProject(ctx, projectIdOrKey);
  await assertProjectContributor(ctx, project.id);
  const workflowId = await ensureWorkflow(project.id);
  const initial = await prisma.workflowStatus.findFirst({ where: { workflowId, isInitial: true } })
    ?? await prisma.workflowStatus.findFirst({ where: { workflowId }, orderBy: { sortOrder: "asc" } });
  if (!initial) throw badRequest("Workflow has no statuses");

  return prisma.$transaction(async (tx) => {
    const refs = await loadRefs(tx, ctx.workspaceId, inputs), rules = await loadFieldRules(tx, ctx.workspaceId, inputs.map((i) => i.customFields ?? {}));
    const checked = inputs.map((input) => { checkRefs(refs, project.id, input); return { input, customFields: checkCustomFields(rules, input.typeId, input.customFields ?? {}, "create") }; });
    const { issueCounter } = await tx.project.update({ where: { id: project.id }, data: { issueCounter: { increment: inputs.length } }, select: { issueCounter: true } });
    const maxRank = (await tx.issue.aggregate({ where: { projectId: project.id }, _max: { rank: true } }))._max.rank ?? 0;
    const created = await tx.issue.createManyAndReturn({
      data: checked.map(({ input, customFields }, i) => {
        const number = issueCounter - inputs.length + 1 + i;
        return {
          projectId: project.id, number, key: `${project.key}-${number}`,
          summary: input.summary, description: input.description, typeId: input.typeId, statusId: initial.id,
          priority: input.priority, assigneeId: input.assigneeId ?? null, reporterId: ctx.user.id,
          parentId: input.parentId ?? null, sprintId: input.sprintId ?? null,
          storyPoints: input.storyPoints ?? null, originalEstimateMin: input.originalEstimateMin ?? null,
          remainingEstimateMin: input.originalEstimateMin ?? null,
          dueDate: input.dueDate ?? null, startDate: input.startDate ?? null,
          labels: input.labels ?? [], components: input.components ?? [],
          severity: input.severity ?? null, isShowStopper: input.isShowStopper ?? false,
          customFields,
          rank: maxRank + 1000 * (i + 1),
        };
      }),
    });
    created.sort((a, b) => a.number - b.number);
    await tx.issueWatcher.createMany({ data: created.map((c) => ({ issueId: c.id, userId: ctx.user.id })) });
    await tx.issueHistory.createMany({ data: created.map((c) => ({ issueId: c.id, userId: ctx.user.id, field: "created", toValue: c.key })) });
    const planned = created.flatMap((c) => (c.sprintId ? [{ sprintId: c.sprintId, issueId: c.id, kind: "ADDED", points: c.storyPoints }] : []));
    if (planned.length) await tx.sprintIssueEvent.createMany({ data: planned });
    await auditMany(created.map((c) => ({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "issue.created", entityType: "Issue", entityId: c.id, after: { key: c.key, summary: c.summary }, ip: ctx.ip })), tx);
    await notifyMany(created.map((c) => ({ userIds: [c.assigneeId], projectId: c.projectId, excludeUserId: ctx.user.id, kind: "assigned", title: `${c.key} was assigned to you`, body: c.summary, link: `/issues/${c.key}`, dedupeKey: `assign:${c.id}:${c.assigneeId}:0` })), tx);
    return created;
  }, { timeout: 30000 });
}

export const updateIssue = async (ctx: Ctx, idOrKey: string, patch: IssuePatch) => single(await updateIssues(ctx, [idOrKey], patch));

/** Applies one patch to several issues. Each issue is checked on its own, so one refusal does not stop the others. */
export async function updateIssues(ctx: Ctx, idsOrKeys: string[], patch: IssuePatch): Promise<IssueResult[]> {
  requirePermission(ctx, "issue:edit");
  const targets = await loadEditable(ctx, idsOrKeys, "Issue is deleted; restore it first");
  const selves = [...new Map(targets.flatMap((t) => (t instanceof AppError ? [] : [[t.id, t] as const]))).values()];
  if (!selves.length) return targets.map((t) => ({ error: t as AppError }));

  return prisma.$transaction(async (tx) => {
    const refs = await loadRefs(tx, ctx.workspaceId, [patch], selves), rules = patch.customFields ? await loadFieldRules(tx, ctx.workspaceId, [patch.customFields]) : null;
    const plans = new Map(selves.map((issue) => [issue.id, attempt(() => {
      checkRefs(refs, issue.projectId, patch, issue);
      const changes = TRACKED.flatMap((f) => {
        const next = (patch as Record<string, unknown>)[f], from = fmt((issue as Record<string, unknown>)[f]);
        return next === undefined || from === fmt(next) ? [] : [{ field: f as string, from, to: fmt(next) }];
      });
      let customFields: Prisma.InputJsonObject | null = null;
      if (patch.customFields && rules) {
        const before = issue.customFields as Record<string, unknown>;
        const next: Record<string, unknown> = customFields = checkCustomFields(rules, patch.typeId ?? issue.typeId, patch.customFields, "update", before);
        for (const k of Object.keys(patch.customFields)) if (JSON.stringify(before[k] ?? null) !== JSON.stringify(next[k] ?? null)) changes.push({ field: k, from: fmt(before[k]), to: fmt(next[k]) });
      }
      return { issue, changes, customFields };
    })]));
    const todo = [...plans.values()].flatMap((p) => (p instanceof AppError || !p.changes.length ? [] : [p]));
    const updated = new Map<string, Issue>(selves.map((i) => [i.id, i]));
    if (todo.length) {
      const own = todo.filter((t) => t.customFields).map((t) => ({ id: t.issue.id, customFields: t.customFields }));
      if (own.length) await tx.$executeRaw`UPDATE "Issue" i SET "customFields" = r."customFields" FROM jsonb_to_recordset(${JSON.stringify(own)}::jsonb) AS r("id" text, "customFields" jsonb) WHERE i."id" = r."id"`;
      // Only what really changes somewhere; for issues that already have a value, setting it again changes nothing
      const changed = new Set(todo.flatMap((t) => t.changes.map((c) => c.field)));
      const data = Object.fromEntries(TRACKED.filter((f) => changed.has(f)).map((f) => [f, (patch as Record<string, unknown>)[f]])) as Prisma.IssueUncheckedUpdateManyInput;
      for (const u of await tx.issue.updateManyAndReturn({ where: { id: { in: todo.map((t) => t.issue.id) } }, data: { ...data, updatedAt: new Date() } })) updated.set(u.id, u);
      await tx.issueHistory.createMany({ data: todo.flatMap((t) => t.changes.map((c) => ({ issueId: t.issue.id, userId: ctx.user.id, field: c.field, fromValue: c.from, toValue: c.to }))) });
      // sprint scope change tracking
      const scope = todo.flatMap(({ issue, changes }): Prisma.SprintIssueEventCreateManyInput[] => {
        const u = updated.get(issue.id)!, has = (f: string) => changes.some((c) => c.field === f);
        if (has("sprintId")) return [...(issue.sprintId ? [{ sprintId: issue.sprintId, issueId: issue.id, kind: "REMOVED", points: issue.storyPoints }] : []), ...(u.sprintId ? [{ sprintId: u.sprintId, issueId: issue.id, kind: "ADDED", points: u.storyPoints }] : [])];
        const diff = has("storyPoints") ? Number(u.storyPoints ?? 0) - Number(issue.storyPoints ?? 0) : 0;
        return u.sprintId && diff ? [{ sprintId: u.sprintId, issueId: issue.id, kind: diff > 0 ? "ADDED" : "REMOVED", points: Math.abs(diff) }] : [];
      });
      if (scope.length) await tx.sprintIssueEvent.createMany({ data: scope });
      await auditMany(todo.map(({ issue, changes }) => ({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "issue.updated", entityType: "Issue", entityId: issue.id, before: Object.fromEntries(changes.map((c) => [c.field, c.from])), after: Object.fromEntries(changes.map((c) => [c.field, c.to])), ip: ctx.ip })), tx);
      const assigned = todo.filter((t) => patch.assigneeId && t.changes.some((c) => c.field === "assigneeId"));
      if (assigned.length) {
        // The count makes the key new each time, so someone who gets an issue back is told again
        const times = new Map((await tx.issueHistory.groupBy({ by: ["issueId"], where: { issueId: { in: assigned.map((t) => t.issue.id) }, field: "assigneeId" }, _count: true })).map((h) => [h.issueId, h._count]));
        await notifyMany(assigned.map(({ issue: { id } }) => { const u = updated.get(id)!; return { userIds: [u.assigneeId], projectId: u.projectId, excludeUserId: ctx.user.id, kind: "assigned", title: `${u.key} was assigned to you`, body: u.summary, link: `/issues/${u.key}`, dedupeKey: `assign:${id}:${u.assigneeId}:${times.get(id) ?? 0}` }; }), tx);
      }
    }
    return targets.map((t): IssueResult => { const p = t instanceof AppError ? t : plans.get(t.id)!; return p instanceof AppError ? { error: p } : { issue: updated.get(p.issue.id)! }; });
  }, { timeout: 30000 });
}

/** Transitions that start from the given status, or from any status, and lead somewhere else. */
const leadsOn = (t: { fromStatusId: string | null; toStatusId: string }, statusId: string) => (t.fromStatusId === statusId || t.fromStatusId === null) && t.toStatusId !== statusId;

export async function availableTransitions(issueId: string) {
  const issue = await prisma.issue.findUniqueOrThrow({ where: { id: issueId }, include: { status: true } });
  const all = await prisma.workflowTransition.findMany({ where: { workflowId: issue.status.workflowId }, include: { toStatus: true } });
  return all.filter((t) => leadsOn(t, issue.statusId));
}

interface TransitionInput { transitionId?: string; toStatusId?: string; fields?: Record<string, unknown>; comment?: string }
/**
 * Execute a workflow transition. Used by the issue page AND board drag-and-drop, so the
 * board can never bypass workflow rules.
 */
export const transitionIssue = async (ctx: Ctx, idOrKey: string, input: TransitionInput) => single(await transitionIssues(ctx, [idOrKey], input));

/** The same transition for several issues, in the order given: an issue may wait for a blocker that an earlier one in the list closes. */
export async function transitionIssues(ctx: Ctx, idsOrKeys: string[], input: TransitionInput): Promise<IssueResult[]> {
  requirePermission(ctx, "issue:transition");
  if (input.comment) requirePermission(ctx, "issue:comment");
  const targets = await loadEditable(ctx, idsOrKeys, "Issue is deleted");
  const issues = [...new Map(targets.flatMap((t) => (t instanceof AppError ? [] : [[t.id, t] as const]))).values()];
  if (!issues.length) return targets.map((t) => ({ error: t as AppError }));
  const ids = issues.map((i) => i.id), inList = { in: ids };
  const [statuses, links, approvals] = await Promise.all([
    prisma.workflowStatus.findMany({ where: { id: { in: [...new Set(issues.map((i) => i.statusId))] } } }),
    // "X blocks this" and "this depends on X" mean the same: X has to be finished first
    prisma.issueLink.findMany({ where: { OR: [{ targetId: inList, type: "BLOCKS", source: { deletedAt: null } }, { sourceId: inList, type: "DEPENDS_ON", target: { deletedAt: null } }] },
      select: { type: true, sourceId: true, targetId: true, source: { select: { status: { select: { category: true } } } }, target: { select: { status: { select: { category: true } } } } } }),
    prisma.issueHistory.findMany({ where: { issueId: inList, field: "review" }, select: { issueId: true, toValue: true }, distinct: ["issueId"], orderBy: [{ issueId: "asc" }, { createdAt: "desc" }] }),
  ]);
  const statusOf = new Map(statuses.map((s) => [s.id, s])), approved = new Set(approvals.filter((a) => a.toValue === "APPROVED").map((a) => a.issueId)); // the latest review counts
  const transitions = await prisma.workflowTransition.findMany({ where: { workflowId: { in: [...new Set(statuses.map((s) => s.workflowId))] } }, include: { toStatus: true } });
  const blockers = new Map<string, { id: string; done: boolean }[]>();
  for (const l of links) {
    const [waits, first, category] = l.type === "BLOCKS" ? [l.targetId, l.sourceId, l.source.status.category] : [l.sourceId, l.targetId, l.target.status.category];
    blockers.set(waits, [...(blockers.get(waits) ?? []), { id: first, done: category === "DONE" }]);
  }
  const movedTo = new Map<string, string>(); // categories after the moves planned so far
  const now = new Date(), fieldPatch = pickAllowed((input.fields ?? {}) as Prisma.IssueUncheckedUpdateManyInput);
  const plans = new Map(issues.map((issue) => [issue.id, attempt(() => {
    const from = statusOf.get(issue.statusId)!;
    const options = transitions.filter((o) => o.workflowId === from.workflowId && leadsOn(o, issue.statusId));
    const t = input.transitionId ? options.find((o) => o.id === input.transitionId) : options.find((o) => o.toStatusId === input.toStatusId);
    if (!t) throw badRequest("No workflow transition leads to that status from the current status");
    const openBlockers = (blockers.get(issue.id) ?? []).filter((b) => (movedTo.has(b.id) ? movedTo.get(b.id) !== "DONE" : !b.done)).length;
    const rule: TransitionRule = { ...t, conditions: (t.conditions ?? {}) as TransitionRule["conditions"] };
    const errs = evaluateTransition(issue as unknown as Record<string, unknown> & { statusId: string; assigneeId: string | null }, rule,
      { userId: ctx.user.id, roleKey: ctx.roleKey, isSuper: ctx.permissions.includes("*") }, { openBlockers, approved: approved.has(issue.id), patch: input.fields });
    if (errs.length) throw badRequest("Transition blocked by workflow rules", { reasons: errs });
    const post = (t.postFunctions ?? {}) as { setResolution?: string; clearResolution?: boolean; assignToReporter?: boolean; notifyWatchers?: boolean };
    const data: Prisma.IssueUncheckedUpdateManyInput = { ...fieldPatch, statusId: t.toStatusId };
    if (t.toStatus.category === "DONE") { data.resolvedAt = now; data.resolution = (fieldPatch.resolution as string) ?? post.setResolution ?? issue.resolution ?? "Done"; data.remainingEstimateMin = 0; }
    if (from.category === "DONE" && t.toStatus.category !== "DONE") { data.resolvedAt = null; if (post.clearResolution !== false) data.resolution = null; }
    if (post.assignToReporter) data.assigneeId = issue.reporterId;
    movedTo.set(issue.id, t.toStatus.category);
    return { issue, from, t, post, data };
  })]));
  const moves = [...plans.values()].flatMap((p) => (p instanceof AppError ? [] : [p]));
  const updated = new Map<string, Issue>();
  if (moves.length) await prisma.$transaction(async (tx) => {
    // One statement per distinct outcome (status, resolution, reporter), not per issue
    const groups = new Map<string, { data: Prisma.IssueUncheckedUpdateManyInput; ids: string[] }>();
    for (const m of moves) { const k = JSON.stringify(m.data), g = groups.get(k) ?? { data: m.data, ids: [] }; g.ids.push(m.issue.id); groups.set(k, g); }
    for (const g of groups.values()) for (const u of await tx.issue.updateManyAndReturn({ where: { id: { in: g.ids } }, data: g.data })) updated.set(u.id, u);
    await tx.issueHistory.createMany({ data: moves.map((m) => ({ issueId: m.issue.id, userId: ctx.user.id, field: "status", fromValue: m.from.name, toValue: m.t.toStatus.name })) });
    // Work that starts again needs a new review
    const reopened = moves.filter((m) => m.from.category === "DONE" && m.t.toStatus.category !== "DONE" && approved.has(m.issue.id));
    if (reopened.length) await tx.issueHistory.createMany({ data: reopened.map((m) => ({ issueId: m.issue.id, userId: ctx.user.id, field: "review", fromValue: "APPROVED", toValue: "REOPENED" })) });
    if (input.comment) await tx.issueComment.createMany({ data: moves.map((m) => ({ issueId: m.issue.id, authorId: ctx.user.id, body: input.comment! })) });
    const scope = moves.flatMap(({ issue, from, t }) => {
      const was = from.category === "DONE", is = t.toStatus.category === "DONE";
      return issue.sprintId && was !== is ? [{ sprintId: issue.sprintId, issueId: issue.id, kind: is ? "COMPLETED" : "REOPENED", points: issue.storyPoints }] : [];
    });
    if (scope.length) await tx.sprintIssueEvent.createMany({ data: scope });
    await auditMany(moves.map((m) => ({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "issue.transitioned", entityType: "Issue", entityId: m.issue.id, before: { status: m.from.name }, after: { status: m.t.toStatus.name, transition: m.t.name }, ip: ctx.ip })), tx);
    const loud = moves.filter((m) => m.post.notifyWatchers !== false);
    const watchers = loud.length ? await tx.issueWatcher.findMany({ where: { issueId: { in: loud.map((m) => m.issue.id) } }, select: { issueId: true, userId: true } }) : [];
    await notifyMany(loud.map(({ issue, t }) => ({ userIds: [...watchers.filter((w) => w.issueId === issue.id).map((w) => w.userId), issue.assigneeId, issue.reporterId], projectId: issue.projectId, excludeUserId: ctx.user.id, kind: "status", title: `${issue.key} moved to ${t.toStatus.name}`, body: issue.summary, link: `/issues/${issue.key}` })), tx);
    const blocked = new Map(moves.filter((m) => m.t.toStatus.name === "Blocked").map((m) => [m.issue.id, m.issue]));
    if (blocked.size) {
      // dependent issues get notified their dependency is blocked
      const first = { in: [...blocked.keys()] }, who = { select: { id: true, assigneeId: true, key: true, projectId: true } };
      const waiting = await tx.issueLink.findMany({ where: { OR: [{ sourceId: first, type: "BLOCKS" }, { targetId: first, type: "DEPENDS_ON" }] }, include: { source: who, target: who } });
      await notifyMany(waiting.map((l) => {
        const [by, d] = l.type === "BLOCKS" ? [blocked.get(l.sourceId)!, l.target] : [blocked.get(l.targetId)!, l.source];
        return { userIds: [d.assigneeId], projectId: by.projectId, kind: "dependency_blocked", title: `Dependency ${by.key} is blocked`, body: `${d.key} depends on it`, link: `/issues/${by.key}`, dedupeKey: `blocked:${by.id}:${d.id}:${Date.now() / 86400000 | 0}` };
      }), tx);
    }
  }, { timeout: 30000 });
  return targets.map((t): IssueResult => { const p = t instanceof AppError ? t : plans.get(t.id)!; return p instanceof AppError ? { error: p } : { issue: updated.get(p.issue.id)! }; });
}

function pickAllowed(p: Prisma.IssueUncheckedUpdateManyInput): Prisma.IssueUncheckedUpdateManyInput {
  const allowed = ["resolution", "assigneeId", "remainingEstimateMin", "fixVersionId"] as const;
  return Object.fromEntries(Object.entries(p).filter(([k]) => (allowed as readonly string[]).includes(k)));
}

export async function addComment(ctx: Ctx, idOrKey: string, text: string) {
  requirePermission(ctx, "issue:comment");
  const issue = await loadIssue(ctx, idOrKey);
  if (issue.deletedAt) throw forbidden("Issue is deleted; restore it first");
  await assertProjectContributor(ctx, issue.projectId);
  const mentioned = await resolveMentions(ctx.workspaceId, text);
  return prisma.$transaction(async (tx) => {
    const c = await tx.issueComment.create({ data: { issueId: issue.id, authorId: ctx.user.id, body: text } });
    await tx.issueHistory.create({ data: { issueId: issue.id, userId: ctx.user.id, field: "comment", toValue: text.slice(0, 120) } });
    await notify({ userIds: mentioned, projectId: issue.projectId, excludeUserId: ctx.user.id, kind: "mention", title: `${ctx.user.name} mentioned you on ${issue.key}`, body: text.slice(0, 200), link: `/issues/${issue.key}`, dedupeKey: `mention:${c.id}` }, tx);
    const watchers = await tx.issueWatcher.findMany({ where: { issueId: issue.id } });
    await notify({ userIds: [...watchers.map((w) => w.userId), issue.assigneeId].filter((u) => u && !mentioned.includes(u)), projectId: issue.projectId, excludeUserId: ctx.user.id, kind: "comment", title: `New comment on ${issue.key}`, body: text.slice(0, 200), link: `/issues/${issue.key}`, dedupeKey: `comment:${c.id}` }, tx);
    return c;
  });
}

export async function logWork(ctx: Ctx, idOrKey: string, input: { minutes: number; workDate: Date; note?: string; remainingEstimateMin?: number }) {
  requirePermission(ctx, "issue:comment");
  const issue = await loadIssue(ctx, idOrKey);
  if (issue.deletedAt) throw forbidden("Issue is deleted; restore it first");
  await assertProjectContributor(ctx, issue.projectId);
  return prisma.$transaction(async (tx) => {
    const w = await tx.workLog.create({ data: { issueId: issue.id, userId: ctx.user.id, minutes: input.minutes, workDate: input.workDate, note: input.note } });
    const remaining = input.remainingEstimateMin ?? Math.max(0, (issue.remainingEstimateMin ?? 0) - input.minutes);
    await tx.issue.update({ where: { id: issue.id }, data: { timeSpentMin: { increment: input.minutes }, remainingEstimateMin: remaining } });
    await tx.issueHistory.create({ data: { issueId: issue.id, userId: ctx.user.id, field: "worklog", toValue: `${input.minutes}m` } });
    return w;
  });
}

export async function linkIssues(ctx: Ctx, sourceKey: string, targetKey: string, type: (typeof LINK_TYPES)[number]) {
  requirePermission(ctx, "issue:edit");
  const source = await loadIssue(ctx, sourceKey);
  const target = await loadIssue(ctx, targetKey);
  if (source.deletedAt || target.deletedAt) throw forbidden("Issue is deleted; restore it first");
  await assertProjectContributor(ctx, source.projectId);
  if (type === "BLOCKS" || type === "DEPENDS_ON") {
    // Edges point from the issue that must finish first to the one that waits, whichever way the link was worded
    const edge = (l: { type: string; sourceId: string; targetId: string }) => (l.type === "BLOCKS" ? { from: l.sourceId, to: l.targetId } : { from: l.targetId, to: l.sourceId });
    const links = await prisma.issueLink.findMany({ where: { type: { in: ["BLOCKS", "DEPENDS_ON"] }, source: { project: { workspaceId: ctx.workspaceId } } }, select: { sourceId: true, targetId: true, type: true } });
    const add = edge({ type, sourceId: source.id, targetId: target.id });
    if (wouldCreateCycle(links.map(edge), add.from, add.to)) throw conflict("This link would create a circular dependency");
  } else if (source.id === target.id) throw badRequest("Cannot link an issue to itself");
  return prisma.$transaction(async (tx) => {
    const l = await tx.issueLink.create({ data: { sourceId: source.id, targetId: target.id, type } });
    await tx.issueHistory.createMany({ data: [
      { issueId: source.id, userId: ctx.user.id, field: "link", toValue: `${type} ${target.key}` },
      { issueId: target.id, userId: ctx.user.id, field: "link", toValue: `${type} (inward) ${source.key}` },
    ] });
    return l;
  });
}

export async function softDeleteIssue(ctx: Ctx, idOrKey: string, restore = false) {
  requirePermission(ctx, "issue:delete");
  const issue = await loadIssue(ctx, idOrKey);
  await assertProjectContributor(ctx, issue.projectId);
  return prisma.$transaction(async (tx) => {
    const u = await tx.issue.update({ where: { id: issue.id }, data: { deletedAt: restore ? null : new Date() } });
    await tx.issueHistory.create({ data: { issueId: issue.id, userId: ctx.user.id, field: restore ? "restored" : "deleted" } });
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: restore ? "issue.restored" : "issue.deleted", entityType: "Issue", entityId: issue.id, ip: ctx.ip }, tx);
    return u;
  });
}

export async function cloneIssue(ctx: Ctx, idOrKey: string) {
  const src = await loadIssue(ctx, idOrKey);
  return createIssue(ctx, src.projectId, {
    summary: `CLONE - ${src.summary}`.slice(0, 255), description: src.description ?? undefined, typeId: src.typeId,
    priority: src.priority as (typeof PRIORITIES)[number], assigneeId: src.assigneeId, parentId: src.parentId,
    storyPoints: src.storyPoints ? Number(src.storyPoints) : null, labels: src.labels, components: src.components,
    dueDate: src.dueDate, startDate: src.startDate, customFields: src.customFields as Record<string, unknown>,
  } as z.infer<typeof issueCreateSchema>);
}

/** Move to another project with everything below it: new key in the target project; old key recorded in history (old keys never reused). */
export async function moveIssue(ctx: Ctx, idOrKey: string, targetProject: string) {
  requirePermission(ctx, "issue:edit");
  const issue = await loadIssue(ctx, idOrKey);
  await assertProjectContributor(ctx, issue.projectId);
  const dest = await loadProject(ctx, targetProject);
  await assertProjectContributor(ctx, dest.id);
  if (dest.id === issue.projectId) throw badRequest("Issue is already in that project");
  const destWf = await ensureWorkflow(dest.id);
  const curStatus = await prisma.workflowStatus.findUniqueOrThrow({ where: { id: issue.statusId } });
  // With another workflow, a status that its rules protect (approval, roles) cannot be entered by moving; the issue starts over there
  const destRules = destWf === curStatus.workflowId ? [] : await prisma.workflowTransition.findMany({ where: { workflowId: destWf } });
  const guarded = new Set(destRules.filter((t) => t.allowedRoles.length || (t.conditions as { requireApproval?: boolean } | null)?.requireApproval).map((t) => t.toStatusId));
  const initial = await prisma.workflowStatus.findFirstOrThrow({ where: { workflowId: destWf, isInitial: true } });
  const destStatuses = (await prisma.workflowStatus.findMany({ where: { workflowId: destWf }, orderBy: { sortOrder: "asc" } })).filter((s) => !guarded.has(s.id));
  const mapped = destStatuses.find((s) => s.name === curStatus.name) ?? initial;
  return prisma.$transaction(async (tx) => {
    // Subtasks (and an epic's stories) move with their parent and stay under it. Top down, in number order, so the new numbers follow the old ones
    const tree = await tx.$queryRaw<{ id: string; key: string; name: string; category: string }[]>`
      WITH RECURSIVE down AS (
        SELECT "id", 0 AS depth FROM "Issue" WHERE "id" = ${issue.id}
        UNION ALL SELECT c."id", d.depth + 1 FROM "Issue" c JOIN down d ON c."parentId" = d."id" WHERE c."projectId" = ${issue.projectId}
      ) CYCLE "id" SET looped USING path
      SELECT i."id", i."key", s."name", s."category" FROM down d JOIN "Issue" i ON i."id" = d."id" JOIN "WorkflowStatus" s ON s."id" = i."statusId" WHERE NOT d.looped ORDER BY d.depth, i."number"`;
    const { issueCounter } = await tx.project.update({ where: { id: dest.id }, data: { issueCounter: { increment: tree.length } }, select: { issueCounter: true } });
    const moves = tree.map((cur, i) => {
      const status = cur.id === issue.id ? mapped : destStatuses.find((s) => s.name === cur.name) ?? destStatuses.find((s) => s.category === cur.category) ?? mapped;
      const number = issueCounter - tree.length + 1 + i;
      return { id: cur.id, from: cur.key, number, key: `${dest.key}-${number}`, statusId: status.id };
    });
    // The old key would be lost from the unique index; keep a tombstone record via history + audit.
    await tx.$executeRaw`UPDATE "Issue" i SET "projectId" = ${dest.id}, "number" = m."number", "key" = m."key", "statusId" = m."statusId", "sprintId" = NULL, "fixVersionId" = NULL,
      "parentId" = CASE WHEN i."id" = ${issue.id} THEN NULL ELSE i."parentId" END, "updatedAt" = ${new Date()}
      FROM jsonb_to_recordset(${JSON.stringify(moves)}::jsonb) AS m("id" text, "number" int, "key" text, "statusId" text) WHERE i."id" = m."id"`;
    await tx.issueHistory.createMany({ data: moves.map((m) => ({ issueId: m.id, userId: ctx.user.id, field: "moved", fromValue: m.from, toValue: m.key })) });
    await auditMany(moves.map((m) => ({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "issue.moved", entityType: "Issue", entityId: m.id, before: { key: m.from }, after: { key: m.key }, ip: ctx.ip })), tx);
    return { ...(await tx.issue.findUniqueOrThrow({ where: { id: issue.id } })), movedCount: tree.length };
  }, { timeout: 30000 });
}

/** People may correct or remove what they wrote; issue:delete holders may remove any comment. */
async function loadComment(ctx: Ctx, idOrKey: string, commentId: string) {
  const issue = await loadIssue(ctx, idOrKey);
  if (issue.deletedAt) throw forbidden("Issue is deleted; restore it first");
  await assertProjectContributor(ctx, issue.projectId);
  const c = await prisma.issueComment.findFirst({ where: { id: commentId, issueId: issue.id, deletedAt: null } });
  if (!c) throw notFound("Comment");
  return { issue, c };
}
export async function editComment(ctx: Ctx, idOrKey: string, commentId: string, text: string) {
  requirePermission(ctx, "issue:comment");
  const { issue, c } = await loadComment(ctx, idOrKey, commentId);
  if (c.authorId !== ctx.user.id) throw forbidden("You can only edit your own comments");
  const u = await prisma.issueComment.update({ where: { id: c.id }, data: { body: text } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "comment.edited", entityType: "Issue", entityId: issue.id, before: { body: c.body }, after: { body: text }, ip: ctx.ip });
  return u;
}
export async function deleteComment(ctx: Ctx, idOrKey: string, commentId: string) {
  requirePermission(ctx, "issue:comment");
  const { issue, c } = await loadComment(ctx, idOrKey, commentId);
  if (c.authorId !== ctx.user.id && !can(ctx, "issue:delete")) throw forbidden("You can only delete your own comments");
  await prisma.issueComment.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "comment.deleted", entityType: "Issue", entityId: issue.id, before: { body: c.body, authorId: c.authorId }, ip: ctx.ip });
  return { ok: true };
}

export async function getIssueDetail(ctx: Ctx, idOrKey: string) {
  const base = await loadIssue(ctx, idOrKey);
  const visible = { deletedAt: null, project: projectScope(ctx) };
  const issue = await prisma.issue.findUniqueOrThrow({
    where: { id: base.id },
    include: {
      project: { select: { id: true, key: true, name: true, archivedAt: true } }, type: true, status: true,
      assignee: { select: { id: true, name: true, email: true } }, reporter: { select: { id: true, name: true } },
      parent: { select: { id: true, key: true, summary: true } },
      children: { where: { deletedAt: null }, include: { status: true, type: true, assignee: { select: { name: true } } }, orderBy: { number: "asc" } },
      sprint: { select: { id: true, name: true, state: true } }, fixVersion: true,
      comments: { where: { deletedAt: null }, include: { author: { select: { id: true, name: true, avatarUrl: true } } }, orderBy: { createdAt: "asc" } },
      history: { orderBy: { createdAt: "desc" }, take: 200 },
      workLogs: { include: { user: { select: { name: true } } }, orderBy: { workDate: "desc" } },
      attachments: { orderBy: { createdAt: "desc" } },
      watchers: { include: { user: { select: { id: true, name: true } } } },
      linksOut: { where: { target: visible }, include: { target: { select: { id: true, key: true, summary: true, status: true } } } },
      linksIn: { where: { source: visible }, include: { source: { select: { id: true, key: true, summary: true, status: true } } } },
    },
  });
  const userIds = [...new Set(issue.history.map((h) => h.userId))];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
  const transitions = await availableTransitions(issue.id);
  return { issue, historyUsers: Object.fromEntries(users.map((u) => [u.id, u.name])), transitions, canDelete: can(ctx, "issue:delete") };
}

export async function toggleWatch(ctx: Ctx, idOrKey: string) {
  const issue = await loadIssue(ctx, idOrKey);
  const existing = await prisma.issueWatcher.findUnique({ where: { issueId_userId: { issueId: issue.id, userId: ctx.user.id } } });
  if (existing) { await prisma.issueWatcher.delete({ where: { issueId_userId: { issueId: issue.id, userId: ctx.user.id } } }); return { watching: false }; }
  await prisma.issueWatcher.create({ data: { issueId: issue.id, userId: ctx.user.id } });
  return { watching: true };
}

export async function recordReview(ctx: Ctx, idOrKey: string, decision: "APPROVED" | "CHANGES_REQUESTED") {
  const issue = await loadIssue(ctx, idOrKey);
  // Anyone the work was ever assigned to counts, or they could hand it over, approve and take it back
  const own = issue.assigneeId === ctx.user.id || (await prisma.issueHistory.count({ where: { issueId: issue.id, field: "assigneeId", OR: [{ fromValue: ctx.user.id }, { toValue: ctx.user.id }] } })) > 0;
  if (own && !ctx.permissions.includes("*")) throw forbidden("The assignee cannot review their own work");
  if (!can(ctx, "issue:transition")) throw forbidden();
  await assertProjectContributor(ctx, issue.projectId);
  await prisma.issueHistory.create({ data: { issueId: issue.id, userId: ctx.user.id, field: "review", toValue: decision } });
  return { ok: true };
}
