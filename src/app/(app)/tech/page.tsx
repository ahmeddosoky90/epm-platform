import { requireCtx, pagePermission, can } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listConnections, rdpEnabled } from "@/lib/services/tech";
import { PageHeader, Card } from "@/components/ui/bits";
import { TechPortal } from "@/components/tech/portal";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Technical portal");
export default async function TechPage() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "tech:access");
  const [connections, sessions] = await Promise.all([
    listConnections(ctx),
    prisma.techSession.findMany({ where: { connection: { workspaceId: ctx.workspaceId }, ...(can(ctx, "tech:manage") ? {} : { userId: ctx.user.id }) }, include: { connection: { select: { name: true, protocol: true } } }, orderBy: { startedAt: "desc" }, take: 25 }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(sessions.map((s) => s.userId))] } }, select: { id: true, name: true } });
  return (<>
    <PageHeader title={tr("Technical portal")} subtitle={tr("SSH terminal and SFTP in the browser, RDP through your own client. Restricted to authorised roles; every session is audited.")} />
    <TechPortal connections={JSON.parse(JSON.stringify(connections))} canManage={can(ctx, "tech:manage")} rdpGateway={rdpEnabled()} />
    <Card title={tr("Recent sessions")} className="mt-6" pad={false}>
      {sessions.length ? <table className="table"><thead><tr><th>{tr("Started")}</th><th>{tr("Connection")}</th><th>{tr("User")}</th><th>{tr("Duration")}</th><th>{tr("Data")}</th><th>{tr("Outcome")}</th></tr></thead>
        <tbody>{sessions.map((s) => <tr key={s.id}><td className="text-xs">{tr.dateTime(s.startedAt, ctx.workspace.timezone)}</td><td className="text-sm">{s.connection.name}</td><td className="text-xs">{users.find((u) => u.id === s.userId)?.name}</td>
          <td className="text-xs">{s.endedAt ? tr("{0} min", Math.max(1, Math.round((s.endedAt.getTime() - s.startedAt.getTime()) / 60000))) : tr("open")}</td><td className="text-xs">{tr("{0} KB", Math.round((s.bytesIn + s.bytesOut) / 1024))}</td><td className="text-xs">{s.outcome ?? "—"}</td></tr>)}</tbody></table>
        : <p className="p-4 text-sm muted">{tr("No sessions yet.")}</p>}
    </Card>
  </>);
}
