import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { can, type Ctx } from "../auth";
import { forbidden, notFound, type AppError } from "../errors";

export const ARCHIVED = "Project is archived and read-only";

/** Where-clause restricting projects to what the caller may see (object-level authorization). */
export function projectScope(ctx: Ctx): Prisma.ProjectWhereInput {
  const base: Prisma.ProjectWhereInput = { workspaceId: ctx.workspaceId };
  if (can(ctx, "project:view_all")) return base;
  return { ...base, OR: [{ managerId: ctx.user.id }, { members: { some: { userId: ctx.user.id } } }] };
}

/** The same, without archived projects. Home, dashboards and reports count only these. */
export const liveProjectScope = (ctx: Ctx): Prisma.ProjectWhereInput => ({ ...projectScope(ctx), archivedAt: null });

/** Load a project the caller may see by id or key. `write` additionally requires manage rights; `active` refuses archived projects. */
export async function loadProject(ctx: Ctx, idOrKey: string, opts: { write?: boolean; active?: boolean; allowArchived?: boolean } = {}) {
  const isUuid = /^[0-9a-f-]{36}$/i.test(idOrKey);
  const p = await prisma.project.findFirst({ where: { AND: [projectScope(ctx), isUuid ? { id: idOrKey } : { key: idOrKey.toUpperCase() }] } });
  if (!p) throw notFound("Project"); // 404 (not 403) so IDs from other workspaces are not disclosed
  if (opts.active && p.archivedAt) throw forbidden(ARCHIVED);
  if (opts.write) {
    if (p.archivedAt && !opts.allowArchived) throw forbidden(ARCHIVED);
    if (!canManageProject(ctx, p)) throw forbidden("Only the project manager or PMO can change this project");
  }
  return p;
}

/** Being named as the manager is not enough: someone whose role became read-only keeps the title but no longer changes the project. */
export function canManageProject(ctx: Ctx, p: { managerId: string | null }) {
  return can(ctx, "project:edit_all") || (p.managerId === ctx.user.id && (["project:create", "plan:edit", "issue:edit"] as const).some((r) => can(ctx, r)));
}

/** The project as it may leave the server: without its budget, unless the caller may see finances or runs the project. */
export function visibleProject<T extends { managerId: string | null; approvedBudget: unknown; capexBudget: unknown; opexBudget: unknown }>(ctx: Ctx, p: T) {
  if (canSeeBudget(ctx, p)) return p;
  const { approvedBudget: _a, capexBudget: _c, opexBudget: _o, ...rest } = p; void _a; void _c; void _o;
  return rest;
}
export const canSeeBudget = (ctx: Ctx, p: { managerId: string | null }) => can(ctx, "finance:view") || canManageProject(ctx, p);

/** What a change request costs is a financial figure too. The person who asked and whoever has to decide see it. */
export const visibleChange = <T extends { requesterId: string; financialImpact: unknown; approvals: { approverId: string | null }[] }>(ctx: Ctx, p: { managerId: string | null }, c: T) =>
  (canSeeBudget(ctx, p) || c.requesterId === ctx.user.id || c.approvals.some((a) => a.approverId === ctx.user.id) ? c : { ...c, financialImpact: null });

/** Can the caller do delivery work (issues, documents, requirements) in this project? Never in an archived one. */
export async function assertProjectContributor(ctx: Ctx, projectId: string) {
  const refusal = (await contributorRefusals(ctx, [projectId])).get(projectId);
  if (refusal) throw refusal;
}

/** The same check for several projects at once. Projects that are missing from the result may be changed. */
export async function contributorRefusals(ctx: Ctx, projectIds: string[]): Promise<Map<string, AppError>> {
  const ids = [...new Set(projectIds)], all = can(ctx, "project:edit_all");
  const projects = new Map((await prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, managerId: true, archivedAt: true } })).map((p) => [p.id, p]));
  const roles = all ? null : new Map((await prisma.projectMember.findMany({ where: { projectId: { in: ids }, userId: ctx.user.id } })).map((m) => [m.projectId, m.projectRole]));
  const out = new Map<string, AppError>();
  for (const id of ids) {
    const p = projects.get(id);
    if (p?.archivedAt) out.set(id, forbidden(ARCHIVED));
    else if (!roles) continue;
    else if (!roles.has(id) && p?.managerId !== ctx.user.id) out.set(id, forbidden("You are not a member of this project"));
    else if (roles.get(id) === "Viewer") out.set(id, forbidden("Project viewers cannot change work items"));
  }
  return out;
}

export async function loadIssue(ctx: Ctx, idOrKey: string) {
  const [issue] = await loadIssues(ctx, [idOrKey]);
  if (!issue) throw notFound("Issue");
  return issue;
}

/** The issues the caller may see, in the order asked for. An unknown id or key gives null in its place. */
export async function loadIssues(ctx: Ctx, idsOrKeys: string[]) {
  const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
  const found = await prisma.issue.findMany({ where: { OR: [{ id: { in: idsOrKeys.filter(isUuid) } }, { key: { in: idsOrKeys.filter((v) => !isUuid(v)).map((v) => v.toUpperCase()) } }], project: projectScope(ctx) } });
  const by = new Map(found.flatMap((i) => [[i.id, i], [i.key, i]] as const));
  return idsOrKeys.map((v) => by.get(isUuid(v) ? v : v.toUpperCase()) ?? null);
}
