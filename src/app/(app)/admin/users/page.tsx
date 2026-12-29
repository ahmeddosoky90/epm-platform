import { requireCtx, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ConfigTable } from "@/components/admin/config-table";
import { UsersAdmin } from "@/components/admin/users";
import { getT } from "@/lib/i18n-server";

export default async function UsersPage() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "admin:users");
  const [members, roles, departments, teams] = await Promise.all([
    prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId }, include: { role: { select: { id: true, name: true } }, user: { select: { id: true, email: true, name: true, jobTitle: true, isActive: true, lockedUntil: true, lastLoginAt: true, mfaEnabled: true } } }, orderBy: { user: { name: "asc" } } }),
    prisma.role.findMany({ where: { workspaceId: ctx.workspaceId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { workspaceId: ctx.workspaceId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.team.findMany({ where: { workspaceId: ctx.workspaceId }, include: { members: { select: { userId: true } } }, orderBy: { name: "asc" } }),
  ]);
  return <><UsersAdmin members={JSON.parse(JSON.stringify(members))} roles={roles} departments={departments} me={ctx.user.id} />
    <div className="mt-6"><ConfigTable entity="team" title={tr("Teams")} note={tr("A team can be added to a project in one step from the project's Team tab.")} rows={teams.map((t) => ({ id: t.id, name: t.name, memberIds: t.members.map((m) => m.userId) }))} fields={[{ key: "name", label: tr("Name"), required: true }, { key: "memberIds", label: tr("Members"), type: "multiselect", options: members.filter((m) => m.user.isActive).map((m) => ({ value: m.userId, label: m.user.name })) }]} /></div></>;
}
