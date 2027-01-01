import { z } from "zod";
import { currencyCode, isoDate, isRealDate } from "../validation";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { can, hashPassword, requirePermission, type Ctx } from "../auth";
import { audit } from "../audit";
import { nextFree } from "../unique";
import { addStatusToBoards } from "./setup";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { randomToken, sha256 } from "../crypto";
import { mailConfigured, sendMail } from "../integrations/mail";
import { PERMISSIONS } from "../rbac/permissions";

const isSuper = (ctx: Ctx) => ctx.permissions.includes("*");
const PERM_KEYS = ["*", ...Object.keys(PERMISSIONS)] as [string, ...string[]];

/**
 * Rights that control the platform itself. A user administrator may hand out everyday roles (project, finance, approvals)
 * without holding those rights, but never administration rights beyond their own.
 */
const isAdminRight = (p: string) => p === "*" || /^(admin|tech|integration|audit):/.test(p);
const beyond = (ctx: Ctx, perms: string[]) => (isSuper(ctx) ? [] : perms.filter((p) => isAdminRight(p) && !ctx.permissions.includes(p)));

// ───────── Users ─────────
export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email(), name: z.string().trim().min(2).max(120), jobTitle: z.string().max(80).optional(),
  roleId: z.string().uuid(), departmentId: z.string().uuid().nullable().optional()
});

async function assertRoleAssignable(ctx: Ctx, roleId: string) {
  const role = await prisma.role.findFirst({ where: { id: roleId, OR: [{ workspaceId: ctx.workspaceId }, { workspaceId: null }] } });
  if (!role) throw badRequest("Unknown role");
  // Nobody can hand out more power than they hold
  if (role.permissions.includes("*") && !isSuper(ctx)) throw forbidden("Only a super user can assign a super-user role");
  const above = beyond(ctx, role.permissions);
  if (above.length) throw forbidden(`You cannot assign a role with administration rights you do not have (${above.join(", ")})`);
  return role;
}

/**
 * A person can belong to several workspaces but has one sign-in. Only the workspace that created the account may hand out
 * password links, unlock or rename it; otherwise the administrator of any other workspace could take the account over.
 */
const managesSignIn = (ctx: Ctx, u: { homeWorkspaceId: string | null; isPlatformAdmin: boolean }) => ctx.user.isPlatformAdmin || (u.homeWorkspaceId === ctx.workspaceId && !u.isPlatformAdmin);

/** Members with what the users screen shows. `managed`: this workspace manages the person's sign-in. */
export async function listMembers(ctx: Ctx) {
  requirePermission(ctx, "admin:users");
  const rows = await prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId }, include: { role: { select: { id: true, name: true, key: true } }, user: { select: { id: true, email: true, name: true, jobTitle: true, lockedUntil: true, lastLoginAt: true, mfaEnabled: true, homeWorkspaceId: true, isPlatformAdmin: true } } }, orderBy: { user: { name: "asc" } } });
  return rows.map(({ user: { homeWorkspaceId, isPlatformAdmin, ...user }, ...m }) => {
    const managed = managesSignIn(ctx, { homeWorkspaceId, isPlatformAdmin });
    return { ...m, managed, user: managed ? user : { ...user, lockedUntil: null, lastLoginAt: null, mfaEnabled: null } }; // how someone signs in elsewhere is not this workspace's business
  });
}

/** `show`: may the administrator get the link if it cannot be emailed? Whoever has the link can sign in as the person. */
async function issueResetLink(userId: string, email: string, hours: number, show: boolean) {
  const token = randomToken();
  await prisma.passwordResetToken.create({ data: { id: sha256(token), userId, expiresAt: new Date(Date.now() + hours * 3600_000) } });
  const link = `${process.env.APP_URL ?? ""}/reset?token=${token}`;
  let emailed = false;
  if (mailConfigured()) { try { await sendMail({ to: email, subject: "Set your Lumen PMO password", text: `An administrator created or reset your account. Set your password within ${hours} hours: ${link}` }); emailed = true; } catch { emailed = false; } }
  if (emailed) return { link: null, emailed };
  if (!show) { await prisma.passwordResetToken.deleteMany({ where: { id: sha256(token) } }); throw badRequest("The email could not be sent. This person also belongs to another workspace, so the link cannot be shown here."); }
  await prisma.passwordResetToken.update({ where: { id: sha256(token) }, data: { shown: true } });
  return { link, emailed };
}

export async function createUser(ctx: Ctx, b: z.infer<typeof userCreateSchema>) {
  requirePermission(ctx, "admin:users");
  await assertRoleAssignable(ctx, b.roleId);
  const existing = await prisma.user.findUnique({ where: { email: b.email } });
  if (existing && (await prisma.workspaceMember.findFirst({ where: { userId: existing.id, workspaceId: ctx.workspaceId } }))) throw conflict("That person is already a member of this workspace");
  // The workspace that created the account may have set its password. Until the owner of the address has taken it over, joining here would let that workspace in
  if (existing && !existing.emailVerifiedAt && existing.homeWorkspaceId !== ctx.workspaceId) throw conflict("This person has an account that they have not confirmed by email yet. Ask them to use \"Forgot password\" on the sign-in page, then add them again.");
  const user = existing ?? await prisma.user.create({ data: { email: b.email, name: b.name, jobTitle: b.jobTitle, departmentId: b.departmentId ?? null, homeWorkspaceId: ctx.workspaceId, passwordHash: await hashPassword(randomToken()) } });
  await prisma.workspaceMember.create({ data: { workspaceId: ctx.workspaceId, userId: user.id, roleId: b.roleId } });
  const invite = existing ? { link: null, emailed: false } : await issueResetLink(user.id, user.email, 72, true);
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: existing ? "user.added_to_workspace" : "user.created", entityType: "User", entityId: user.id, after: { email: b.email, roleId: b.roleId }, ip: ctx.ip });
  return { user: { id: user.id, email: user.email, name: user.name }, invite };
}

export const userPatchSchema = z.object({ roleId: z.string().uuid().optional(), isActive: z.boolean().optional(), unlock: z.boolean().optional(), name: z.string().trim().min(2).max(120).optional(), jobTitle: z.string().max(80).nullable().optional(), departmentId: z.string().uuid().nullable().optional(), resetLink: z.boolean().optional(), revokeSessions: z.boolean().optional() });

export async function updateUser(ctx: Ctx, userId: string, b: z.infer<typeof userPatchSchema>) {
  requirePermission(ctx, "admin:users");
  const m = await prisma.workspaceMember.findFirst({ where: { userId, workspaceId: ctx.workspaceId }, include: { role: true, user: true } });
  if (!m) throw notFound("User");
  if (m.role.permissions.includes("*") && !isSuper(ctx)) throw forbidden("Only a super user can change a super user");
  if (beyond(ctx, m.role.permissions).length) throw forbidden("You cannot change a user with administration rights you do not have");
  const signIn = b.unlock || b.resetLink || b.revokeSessions || b.name !== undefined || b.jobTitle !== undefined || b.departmentId !== undefined;
  if (signIn && !managesSignIn(ctx, m.user)) throw forbidden("Another workspace manages this person's sign-in. You can change their role here or deactivate them in this workspace.");
  if (b.departmentId && !(await prisma.department.findFirst({ where: { id: b.departmentId, workspaceId: ctx.workspaceId } }))) throw badRequest("Unknown department");
  if (userId === ctx.user.id && (b.isActive === false || b.roleId)) throw badRequest("You cannot deactivate yourself or change your own role");
  const data: Prisma.UserUpdateInput = {};
  let superRole = false;
  if (m.user.isPlatformAdmin && !ctx.user.isPlatformAdmin && (b.roleId || b.isActive !== undefined)) throw forbidden("Only a platform administrator can change a platform administrator");
  if (b.roleId) {
    const role = await assertRoleAssignable(ctx, b.roleId);
    superRole = role.permissions.includes("*");
    if (!superRole) data.isPlatformAdmin = false; // otherwise they would keep full access whatever the role says
  }
  if ((b.roleId || b.isActive === false) && m.isActive && m.role.permissions.includes("*")) {
    const supers = await prisma.workspaceMember.count({ where: { workspaceId: ctx.workspaceId, role: { permissions: { has: "*" } }, isActive: true } });
    if (supers <= 1) throw badRequest("This is the last super user in the workspace");
  }
  if (b.roleId || b.isActive !== undefined) await prisma.workspaceMember.update({ where: { id: m.id }, data: { roleId: b.roleId, isActive: b.isActive } });
  if (b.unlock) { data.failedLogins = 0; data.lockedUntil = null; }
  if (b.name) data.name = b.name;
  if (b.jobTitle !== undefined) data.jobTitle = b.jobTitle;
  if (b.departmentId !== undefined) data.department = b.departmentId ? { connect: { id: b.departmentId } } : { disconnect: true };
  if (Object.keys(data).length) await prisma.user.update({ where: { id: userId }, data });
  if (b.revokeSessions) await prisma.session.deleteMany({ where: { userId } });
  else if (b.isActive === false || b.roleId) await prisma.session.deleteMany({ where: { userId, workspaceId: ctx.workspaceId } });
  // Links sent before stop working when the person is locked out or becomes a super user
  if (b.revokeSessions || b.isActive === false || superRole) await prisma.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });
  const invite = b.resetLink ? await issueResetLink(userId, m.user.email, 24, ctx.user.isPlatformAdmin || !(await prisma.workspaceMember.count({ where: { userId, workspaceId: { not: ctx.workspaceId } } }))) : undefined;
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: b.roleId ? "user.role_changed" : b.isActive === false ? "user.deactivated" : b.isActive ? "user.reactivated" : b.resetLink ? "user.reset_link_issued" : "user.updated", entityType: "User", entityId: userId, before: { roleId: m.roleId, isActive: m.isActive }, after: { ...b, resetLink: undefined }, ip: ctx.ip });
  return { ok: true, invite };
}

// ───────── Roles ─────────
export const roleSchema = z.object({ name: z.string().trim().min(2).max(60), description: z.string().max(300).optional(), permissions: z.array(z.enum(PERM_KEYS)).max(60) });

export async function createRole(ctx: Ctx, b: z.infer<typeof roleSchema>) {
  requirePermission(ctx, "admin:roles");
  if (b.permissions.includes("*") && !isSuper(ctx)) throw forbidden("Only a super user can create a super-user role");
  if (beyond(ctx, b.permissions).length) throw forbidden("You cannot give a role administration rights you do not have");
  const key = b.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  if (await prisma.role.findFirst({ where: { workspaceId: ctx.workspaceId, key } })) throw conflict("A role with that name exists");
  const r = await prisma.role.create({ data: { ...b, key, workspaceId: ctx.workspaceId, isSystem: false } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "role.created", entityType: "Role", entityId: r.id, after: b, ip: ctx.ip });
  return r;
}

export async function updateRole(ctx: Ctx, id: string, b: Partial<z.infer<typeof roleSchema>>) {
  requirePermission(ctx, "admin:roles");
  const r = await prisma.role.findFirst({ where: { id, workspaceId: ctx.workspaceId } });
  if (!r) throw notFound("Role");
  if (r.permissions.includes("*") || b.permissions?.includes("*")) { if (!isSuper(ctx)) throw forbidden("Only a super user can change super-user roles"); if (r.isSystem && b.permissions && !b.permissions.includes("*")) throw badRequest("The super-user role must keep full access"); }
  if (!isSuper(ctx)) {
    if (r.key === ctx.roleKey) throw forbidden("You cannot change your own role. Ask a super user.");
    if (beyond(ctx, [...r.permissions, ...(b.permissions ?? [])]).length) throw forbidden("You cannot change a role with administration rights you do not have");
  }
  const u = await prisma.role.update({ where: { id }, data: b });
  if (b.permissions) await prisma.session.deleteMany({ where: { workspaceId: ctx.workspaceId, user: { memberships: { some: { roleId: id, workspaceId: ctx.workspaceId } } }, NOT: { id: ctx.sessionId } } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "role.updated", entityType: "Role", entityId: id, before: { name: r.name, permissions: r.permissions }, after: b, ip: ctx.ip });
  return u;
}

export async function deleteRole(ctx: Ctx, id: string) {
  requirePermission(ctx, "admin:roles");
  const r = await prisma.role.findFirst({ where: { id, workspaceId: ctx.workspaceId }, include: { _count: { select: { members: true } } } });
  if (!r) throw notFound("Role");
  if (r.isSystem) throw badRequest("System roles cannot be deleted");
  if (r._count.members) throw badRequest(`Users who still have this role: ${r._count.members}`);
  await prisma.role.delete({ where: { id } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "role.deleted", entityType: "Role", entityId: id, before: { name: r.name, permissions: r.permissions }, ip: ctx.ip });
}

// ───────── Workflows (each change bumps the version and is audited with a snapshot) ─────────
export const workflowOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("addStatus"), name: z.string().trim().min(1).max(40), category: z.enum(["TODO", "IN_PROGRESS", "DONE"]), color: z.string().regex(/^#[0-9a-f]{6}$/i) }),
  z.object({ op: z.literal("updateStatus"), id: z.string().uuid(), name: z.string().trim().min(1).max(40).optional(), category: z.enum(["TODO", "IN_PROGRESS", "DONE"]).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), isInitial: z.boolean().optional() }),
  z.object({ op: z.literal("deleteStatus"), id: z.string().uuid() }),
  z.object({ op: z.literal("addTransition"), name: z.string().trim().min(1).max(60), fromStatusId: z.string().uuid().nullable(), toStatusId: z.string().uuid() }),
  z.object({ op: z.literal("updateTransition"), id: z.string().uuid(), name: z.string().trim().min(1).max(60).optional(), allowedRoles: z.array(z.string()).optional(), requiredFields: z.array(z.enum(["assigneeId", "resolution", "storyPoints", "dueDate", "fixVersionId", "originalEstimateMin"])).optional(),
    conditions: z.object({ noOpenBlockers: z.boolean().optional(), assigneeOnly: z.boolean().optional(), requireApproval: z.boolean().optional() }).optional(), postFunctions: z.object({ setResolution: z.string().max(40).nullable().optional(), clearResolution: z.boolean().optional(), assignToReporter: z.boolean().optional() }).optional() }),
  z.object({ op: z.literal("deleteTransition"), id: z.string().uuid() }),
  z.object({ op: z.literal("setDefault") }), z.object({ op: z.literal("rename"), name: z.string().trim().min(2).max(80), description: z.string().max(300).optional() }),
]);

export async function workflowDetail(ctx: Ctx, id: string) {
  requirePermission(ctx, "admin:workflows");
  const wf = await prisma.workflow.findFirst({ where: { id, workspaceId: ctx.workspaceId }, include: { statuses: { orderBy: { sortOrder: "asc" } }, transitions: true, projects: { select: { key: true } } } });
  if (!wf) throw notFound("Workflow");
  return wf;
}

export async function changeWorkflow(ctx: Ctx, id: string, op: z.infer<typeof workflowOpSchema>) {
  const wf = await workflowDetail(ctx, id);
  const own = (sid: string | null) => { if (sid && !wf.statuses.some((s) => s.id === sid)) throw badRequest("Status does not belong to this workflow"); };
  await prisma.$transaction(async (tx) => {
    switch (op.op) {
      case "addStatus": { const s = await tx.workflowStatus.create({ data: { workflowId: id, name: op.name, category: op.category, color: op.color, sortOrder: wf.statuses.length } }); await addStatusToBoards(tx, id, s); break; }
      case "setDefault": await tx.workflow.updateMany({ where: { workspaceId: ctx.workspaceId }, data: { isDefault: false } }); await tx.workflow.update({ where: { id }, data: { isDefault: true } }); break;
      case "updateStatus": {
        own(op.id);
        if (op.isInitial) await tx.workflowStatus.updateMany({ where: { workflowId: id }, data: { isInitial: false } });
        const { op: _o, id: sid, ...d } = op; void _o; await tx.workflowStatus.update({ where: { id: sid }, data: d }); break;
      }
      case "deleteStatus": {
        own(op.id);
        const used = await tx.issue.count({ where: { statusId: op.id } });
        if (used) throw badRequest(`Issues in this status: ${used}. Move them first.`);
        if (wf.statuses.find((s) => s.id === op.id)?.isInitial) throw badRequest("Choose another initial status first");
        await tx.$executeRaw`UPDATE "BoardColumn" SET "statusIds" = array_remove("statusIds", ${op.id}) WHERE ${op.id} = ANY("statusIds")`;
        await tx.workflowStatus.delete({ where: { id: op.id } }); break;
      }
      case "addTransition": own(op.fromStatusId); own(op.toStatusId); await tx.workflowTransition.create({ data: { workflowId: id, name: op.name, fromStatusId: op.fromStatusId, toStatusId: op.toStatusId, allowedRoles: [], requiredFields: [] } }); break;
      case "updateTransition": {
        if (!wf.transitions.some((t) => t.id === op.id)) throw badRequest("Transition does not belong to this workflow");
        const { op: _o, id: tid, ...d } = op; void _o; await tx.workflowTransition.update({ where: { id: tid }, data: d as Prisma.WorkflowTransitionUpdateInput }); break;
      }
      case "deleteTransition": if (!wf.transitions.some((t) => t.id === op.id)) throw badRequest("Transition does not belong to this workflow"); await tx.workflowTransition.delete({ where: { id: op.id } }); break;
      case "rename": await tx.workflow.update({ where: { id }, data: { name: op.name, description: op.description } }); break;
    }
    if (!(await tx.workflowStatus.count({ where: { workflowId: id, isInitial: true } }))) throw badRequest("A workflow needs an initial status");
    await tx.workflow.update({ where: { id }, data: { version: { increment: 1 } } });
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "workflow.changed", entityType: "Workflow", entityId: id, before: { version: wf.version, statuses: wf.statuses.map((s) => s.name), transitions: wf.transitions.length }, after: op, ip: ctx.ip }, tx);
  });
  return workflowDetail(ctx, id);
}

// ───────── Workspace configuration ─────────
export const settingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(), description: z.string().max(500).nullable().optional(), timezone: z.string().max(60).optional(), currency: currencyCode.optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(), workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(), hoursPerDay: z.number().min(1).max(24).optional(),
});
export async function updateSettings(ctx: Ctx, b: z.infer<typeof settingsSchema>) {
  requirePermission(ctx, "admin:workspace");
  if (b.timezone) { try { new Intl.DateTimeFormat("en", { timeZone: b.timezone }); } catch { throw badRequest("Unknown time zone"); } }
  const before = await prisma.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId } });
  const w = await prisma.workspace.update({ where: { id: ctx.workspaceId }, data: { ...b, ...(b.hoursPerDay !== undefined ? { hoursPerDay: new Prisma.Decimal(b.hoursPerDay) } : {}) } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "workspace.settings_changed", entityType: "Workspace", entityId: ctx.workspaceId, before: Object.fromEntries(Object.keys(b).map((k) => [k, (before as Record<string, unknown>)[k]])), after: b, ip: ctx.ip });
  return w;
}

/** One endpoint for the small configuration lists, each with its own validation and permission. */
const milestoneLine = z.string().regex(/^.{1,120}\|\s*\d{1,4}\s*$/, 'Write each milestone as "Name | days after the start", for example "Go-live | 90"');
const taskLine = z.string().regex(/^[^|]{1,40}\|\s*\S.{0,254}$/, 'Write each item as "Type | Summary", for example "Task | Draft the charter"');
export const configSchema = z.discriminatedUnion("entity", [
  z.object({ entity: z.literal("objective"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), code: z.string().trim().min(1).max(20).toUpperCase().optional(), title: z.string().trim().min(2).max(160).optional(), description: z.string().max(2000).nullable().optional(), targetDate: z.union([isoDate, z.literal("")]).nullable().optional() }),
  z.object({ entity: z.literal("template"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().trim().min(2).max(80).optional(), description: z.string().max(500).nullable().optional(), methodology: z.enum(["AGILE", "WATERFALL", "HYBRID"]).optional(), milestones: z.array(milestoneLine).max(30).optional(), tasks: z.array(taskLine).max(50).optional() }),
  z.object({ entity: z.literal("team"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().trim().min(2).max(60).optional(), memberIds: z.array(z.string().uuid()).max(200).optional() }),
  z.object({ entity: z.literal("holiday"), action: z.enum(["create", "delete"]), id: z.string().uuid().optional(), date: isoDate.optional(), name: z.string().max(80).optional() }),
  z.object({ entity: z.literal("exchangeRate"), action: z.enum(["create", "delete"]), id: z.string().uuid().optional(), currency: currencyCode.optional(), rateToBase: z.string().regex(/^\d+(\.\d{1,6})?$/).optional(), effectiveDate: isoDate.optional() }),
  z.object({ entity: z.literal("lifecycleStage"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().max(60).optional(), requiresApproval: z.boolean().optional(), sortOrder: z.number().int().optional() }),
  z.object({ entity: z.literal("gate"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().max(80).optional(), checklist: z.array(z.string().max(120)).max(30).optional(), approverRoles: z.array(z.string().max(40)).max(8).optional(), validityDays: z.number().int().min(1).max(3650).nullable().optional() }),
  z.object({ entity: z.literal("criterion"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().max(60).optional(), weight: z.number().min(0).max(100).optional() }),
  z.object({ entity: z.literal("issueType"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().max(40).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), level: z.coerce.number().int().min(1).max(3).optional(), icon: z.string().max(30).optional() }),
  z.object({ entity: z.literal("customField"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().max(60).optional(), fieldType: z.enum(["TEXT", "NUMBER", "DATE", "SELECT", "MULTISELECT", "CHECKBOX", "USER", "URL", "CURRENCY", "PERCENT"]).optional(), required: z.boolean().optional(), issueTypeIds: z.array(z.string().uuid()).optional(), options: z.array(z.string().max(60)).max(50).optional() }),
  z.object({ entity: z.literal("department"), action: z.enum(["create", "update", "delete"]), id: z.string().uuid().optional(), name: z.string().max(80).optional(), costCenter: z.string().max(40).nullable().optional() }),
]);

export async function changeConfig(ctx: Ctx, c: z.infer<typeof configSchema>) {
  const ws = ctx.workspaceId;
  const need = (...k: string[]) => { for (const x of k) if ((c as Record<string, unknown>)[x] === undefined) throw badRequest(`${x} is required`); };
  const mine = async (model: { findFirst: (a: { where: { id: string; workspaceId: string } }) => Promise<unknown> }) => { need("id"); if (!(await model.findFirst({ where: { id: c.id!, workspaceId: ws } }))) throw notFound("Item"); };
  let result: unknown;
  if (["issueType", "customField"].includes(c.entity)) requirePermission(ctx, "admin:workflows"); else if (c.entity === "objective") requirePermission(ctx, "portfolio:manage"); else if (c.entity === "team") { if (!can(ctx, "admin:users")) requirePermission(ctx, "admin:workspace"); } else requirePermission(ctx, "admin:workspace");
  switch (c.entity) {
    case "objective": {
      const data = { code: c.code, title: c.title, description: c.description, targetDate: c.targetDate === undefined ? undefined : c.targetDate ? new Date(c.targetDate + "T00:00:00Z") : null };
      if (c.action === "create") { need("code", "title"); result = await prisma.strategicObjective.create({ data: { ...data, code: c.code!, title: c.title!, workspaceId: ws } }); }
      else if (c.action === "update") { await mine(prisma.strategicObjective); result = await prisma.strategicObjective.update({ where: { id: c.id }, data }); }
      else { await mine(prisma.strategicObjective); const n = await prisma.projectObjective.count({ where: { objectiveId: c.id } }); if (n) throw badRequest(`Projects linked to this objective: ${n}`); await prisma.strategicObjective.delete({ where: { id: c.id } }); }
      break;
    }
    case "template": {
      const cur = c.id ? await prisma.projectTemplate.findFirst({ where: { id: c.id, workspaceId: ws } }) : null;
      if (c.action !== "create" && !cur) throw notFound("Template");
      if (c.action === "delete") { await prisma.projectTemplate.delete({ where: { id: c.id } }); break; }
      const types = new Map((await prisma.issueType.findMany({ where: { workspaceId: ws } })).map((t) => [t.name.toLowerCase(), t.name]));
      const split = (l: string) => { const at = l.lastIndexOf("|"); return [l.slice(0, at).trim(), l.slice(at + 1).trim()]; };
      const def = { ...((cur?.definition as object | undefined) ?? { milestones: [], tasks: [] }),
        ...(c.milestones ? { milestones: c.milestones.map(split).map(([name, d]) => ({ name, offsetDays: Number(d) })) } : {}),
        ...(c.tasks ? { tasks: c.tasks.map((l) => { const at = l.indexOf("|"); const type = types.get(l.slice(0, at).trim().toLowerCase()); if (!type) throw badRequest(`Unknown issue type "${l.slice(0, at).trim()}"`); return { type, summary: l.slice(at + 1).trim() }; }) } : {}) };
      if (c.action === "create") { need("name"); result = await prisma.projectTemplate.create({ data: { workspaceId: ws, name: c.name!, description: c.description, methodology: c.methodology ?? "HYBRID", definition: def } }); }
      else result = await prisma.projectTemplate.update({ where: { id: c.id }, data: { name: c.name, description: c.description, methodology: c.methodology, definition: def } });
      break;
    }
    case "team": {
      if (c.action === "delete") { await mine(prisma.team); await prisma.team.delete({ where: { id: c.id } }); break; }
      if (c.memberIds?.length && (await prisma.workspaceMember.count({ where: { workspaceId: ws, userId: { in: c.memberIds } } })) !== new Set(c.memberIds).size) throw badRequest("Team members must belong to this workspace");
      const members = c.memberIds ? { create: [...new Set(c.memberIds)].map((userId) => ({ userId })) } : undefined;
      if (c.action === "create") { need("name"); result = await prisma.team.create({ data: { workspaceId: ws, name: c.name!, members } }); }
      else { await mine(prisma.team); result = await prisma.team.update({ where: { id: c.id }, data: { name: c.name, ...(members ? { members: { deleteMany: {}, ...members } } : {}) } }); }
      break;
    }
    case "holiday": if (c.action === "create") { need("date", "name"); result = await prisma.holiday.create({ data: { workspaceId: ws, date: new Date(c.date + "T00:00:00Z"), name: c.name! } }); } else { await mine(prisma.holiday); await prisma.holiday.delete({ where: { id: c.id } }); } break;
    case "exchangeRate": if (c.action === "create") { need("currency", "rateToBase", "effectiveDate"); result = await prisma.exchangeRate.upsert({ where: { workspaceId_currency_effectiveDate: { workspaceId: ws, currency: c.currency!, effectiveDate: new Date(c.effectiveDate + "T00:00:00Z") } }, create: { workspaceId: ws, currency: c.currency!, rateToBase: new Prisma.Decimal(c.rateToBase!), effectiveDate: new Date(c.effectiveDate + "T00:00:00Z") }, update: { rateToBase: new Prisma.Decimal(c.rateToBase!) } }); } else { await mine(prisma.exchangeRate); await prisma.exchangeRate.delete({ where: { id: c.id } }); } break;
    case "lifecycleStage":
      if (c.action === "create") { need("name"); result = await prisma.lifecycleStage.create({ data: { workspaceId: ws, name: c.name!, requiresApproval: !!c.requiresApproval, sortOrder: c.sortOrder ?? (await prisma.lifecycleStage.count({ where: { workspaceId: ws } })) } }); }
      else if (c.action === "update") { await mine(prisma.lifecycleStage); result = await prisma.lifecycleStage.update({ where: { id: c.id }, data: { name: c.name, requiresApproval: c.requiresApproval, sortOrder: c.sortOrder } }); }
      else { await mine(prisma.lifecycleStage); const n = await prisma.project.count({ where: { lifecycleStageId: c.id } }); if (n) throw badRequest(`Projects in this stage: ${n}`); await prisma.lifecycleStage.delete({ where: { id: c.id } }); }
      break;
    case "gate":
      if (c.action === "create") { need("name"); const g = await prisma.governanceStageDef.create({ data: { workspaceId: ws, name: c.name!, checklist: c.checklist ?? [], approverRoles: c.approverRoles ?? [], validityDays: c.validityDays ?? null, sortOrder: ((await prisma.governanceStageDef.aggregate({ where: { workspaceId: ws }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1 } });
        const projects = await prisma.project.findMany({ where: { workspaceId: ws }, select: { id: true } }); // archived ones too: they can be restored
        await prisma.projectGate.createMany({ data: projects.map((p) => ({ projectId: p.id, stageId: g.id })), skipDuplicates: true }); result = g; }
      else if (c.action === "update") { await mine(prisma.governanceStageDef); result = await prisma.governanceStageDef.update({ where: { id: c.id }, data: { name: c.name, checklist: c.checklist, approverRoles: c.approverRoles, validityDays: c.validityDays } }); }
      else { await mine(prisma.governanceStageDef); const n = await prisma.projectGate.count({ where: { stageId: c.id, status: { not: "NOT_STARTED" } } }); if (n) throw badRequest(`Project gates that already use this definition: ${n}`); await prisma.projectGate.deleteMany({ where: { stageId: c.id } }); await prisma.governanceStageDef.delete({ where: { id: c.id } }); }
      break;
    case "criterion":
      if (c.action === "create") { need("name", "weight"); result = await prisma.priorityCriterion.create({ data: { workspaceId: ws, name: c.name!, weight: c.weight!, sortOrder: await prisma.priorityCriterion.count({ where: { workspaceId: ws } }) } }); }
      else if (c.action === "update") { await mine(prisma.priorityCriterion); result = await prisma.priorityCriterion.update({ where: { id: c.id }, data: { name: c.name, weight: c.weight } }); }
      else { await mine(prisma.priorityCriterion); await prisma.priorityCriterion.delete({ where: { id: c.id } }); }
      break;
    case "issueType":
      if (c.action === "create") { need("name"); result = await prisma.issueType.create({ data: { workspaceId: ws, name: c.name!, color: c.color, level: c.level ?? 2, icon: c.icon } }); }
      else if (c.action === "update") { await mine(prisma.issueType); result = await prisma.issueType.update({ where: { id: c.id }, data: { name: c.name, color: c.color, level: c.level, icon: c.icon } }); }
      else { await mine(prisma.issueType); const t = await prisma.issueType.findUniqueOrThrow({ where: { id: c.id } }); if (t.isSystem) throw badRequest("Built-in issue types cannot be deleted"); const n = await prisma.issue.count({ where: { typeId: c.id } }); if (n) throw badRequest(`Issues of this type: ${n}`); await prisma.issueType.delete({ where: { id: c.id } }); }
      break;
    case "customField":
      if (c.action === "create") { need("name", "fieldType"); const base = "cf_" + (c.name!.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "field");
        // Arabic names have no Latin letters, so they share the base key and need a number
        const key = nextFree((await prisma.customField.findMany({ where: { workspaceId: ws, key: { startsWith: base } }, select: { key: true } })).map((f) => f.key), (n) => (n === 1 ? base : `${base}_${n}`));
        if (await prisma.customField.findFirst({ where: { workspaceId: ws, name: { equals: c.name!, mode: "insensitive" } } })) throw conflict("A custom field with that name already exists");
        result = await prisma.customField.create({ data: { workspaceId: ws, key, name: c.name!, fieldType: c.fieldType!, required: !!c.required, issueTypeIds: c.issueTypeIds ?? [], options: c.options ?? [] } }); }
      else if (c.action === "update") { await mine(prisma.customField); result = await prisma.customField.update({ where: { id: c.id }, data: { name: c.name, required: c.required, issueTypeIds: c.issueTypeIds, options: c.options } }); }
      else { await mine(prisma.customField); await prisma.customField.delete({ where: { id: c.id } }); }
      break;
    case "department":
      if (c.action === "create") { need("name"); result = await prisma.department.create({ data: { workspaceId: ws, name: c.name!, costCenter: c.costCenter ?? null } }); }
      else if (c.action === "update") { await mine(prisma.department); result = await prisma.department.update({ where: { id: c.id }, data: { name: c.name, costCenter: c.costCenter } }); }
      else { await mine(prisma.department); await prisma.department.delete({ where: { id: c.id } }); }
      break;
  }
  await audit({ workspaceId: ws, userId: ctx.user.id, eventType: `config.${c.entity}.${c.action}`, entityType: c.entity, entityId: c.id ?? (result as { id?: string } | undefined)?.id, after: c, ip: ctx.ip });
  return result ?? { ok: true };
}

interface AuditFilter { q?: string; eventType?: string; userId?: string; entityType?: string; from?: string; to?: string }
async function auditItems(ctx: Ctx, f: AuditFilter, take: number, skip: number) {
  requirePermission(ctx, "audit:view");
  for (const [k, v] of [["from", f.from], ["to", f.to]] as const) if (v && !isRealDate(v)) throw badRequest(`Enter a real date for "${k}" (YYYY-MM-DD)`);
  if (f.from && f.to && f.from > f.to) throw badRequest("The start date is after the end date");
  const where: Prisma.AuditLogWhereInput = {
    workspaceId: ctx.workspaceId,
    ...(f.eventType ? { eventType: { startsWith: f.eventType } } : {}), ...(f.userId ? { userId: f.userId } : {}), ...(f.entityType ? { entityType: f.entityType } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: new Date(f.from) } : {}), ...(f.to ? { lte: new Date(f.to + "T23:59:59Z") } : {}) } } : {}),
    ...(f.q ? { OR: [{ entityId: f.q }, { eventType: { contains: f.q, mode: "insensitive" } }] } : {}),
  };
  const [items, total] = await Promise.all([prisma.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }), prisma.auditLog.count({ where })]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(items.map((i) => i.userId).filter(Boolean) as string[])] } }, select: { id: true, name: true } });
  return { items, total, users: Object.fromEntries(users.map((u) => [u.id, u.name])) };
}
export async function auditQuery(ctx: Ctx, f: AuditFilter & { page?: number }) {
  const page = Number.isFinite(f.page) ? Math.min(100000, Math.max(1, Math.floor(f.page!))) : 1;
  return { ...(await auditItems(ctx, f, 50, (page - 1) * 50)), page, canExport: can(ctx, "report:export") };
}

const AUDIT_EXPORT_MAX = 10_000;
/** The newest matching entries, for a file. */
export async function auditExport(ctx: Ctx, f: AuditFilter) {
  requirePermission(ctx, "report:export");
  return auditItems(ctx, f, AUDIT_EXPORT_MAX, 0);
}
