import { requireCtx } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadProject, canManageProject } from "@/lib/services/access";
import { Card } from "@/components/ui/bits";
import { TeamEditor } from "@/components/projects/team";
import { getT } from "@/lib/i18n-server";

export default async function TeamPage({ params }: { params: Promise<{ key: string }> }) {
  const tr = await getT();
  const ctx = await requireCtx();
  const p = await loadProject(ctx, (await params).key, { allowArchived: true });
  const [members, wsMembers, allocations, teams] = await Promise.all([
    prisma.projectMember.findMany({ where: { projectId: p.id }, include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } } }),
    prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId, user: { isActive: true } }, include: { user: { select: { id: true, name: true } }, role: { select: { name: true } } } }),
    prisma.resourceAllocation.findMany({ where: { projectId: p.id }, include: { resource: { select: { name: true, jobTitle: true } } }, orderBy: { startDate: "asc" } }),
    prisma.team.findMany({ where: { workspaceId: ctx.workspaceId, members: { some: {} } }, select: { id: true, name: true, _count: { select: { members: true } } }, orderBy: { name: "asc" } }),
  ]);
  const roleOf = new Map(wsMembers.map((m) => [m.userId, m.role.name]));
  const memberIds = new Set(members.map((m) => m.userId));
  return (<>
    <TeamEditor projectKey={p.key} managerId={p.managerId} teams={teams.map((t) => ({ id: t.id, name: `${t.name} (${t._count.members})` }))} canEdit={canManageProject(ctx, p) && !p.archivedAt}
      members={members.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email, avatarUrl: m.user.avatarUrl, projectRole: m.projectRole, workspaceRole: roleOf.get(m.userId) ?? "—" })).sort((a, b) => a.name.localeCompare(b.name))}
      candidates={wsMembers.filter((m) => !memberIds.has(m.userId)).map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name))} />
    <Card title={tr("Resource allocations")} className="mt-6" pad={false}>
      {allocations.length ? <table className="table"><thead><tr><th>{tr("Resource")}</th><th>{tr("Role")}</th><th>{tr("Allocation")}</th><th>{tr("From")}</th><th>{tr("To")}</th><th className="text-end">{tr("Planned h")}</th><th className="text-end">{tr("Actual h")}</th></tr></thead>
        <tbody>{allocations.map((a) => <tr key={a.id}><td>{a.resource.name} <span className="text-xs muted">{a.resource.jobTitle}</span></td><td className="text-xs">{a.role ?? "—"}</td><td>{a.percent}%</td><td className="text-xs">{a.startDate.toISOString().slice(0, 10)}</td><td className="text-xs">{a.endDate.toISOString().slice(0, 10)}</td><td className="text-end text-xs">{Number(a.plannedHours)}</td><td className="text-end text-xs">{Number(a.actualHours)}</td></tr>)}</tbody></table>
        : <p className="p-4 text-sm muted">{tr("No resources are allocated. Allocate people from the Resources page.")}</p>}
    </Card>
  </>);
}
