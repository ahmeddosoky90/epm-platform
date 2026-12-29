import Link from "next/link";
import { requireCtx, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { NewWorkflow } from "@/components/admin/workflow-list";
import { Chip } from "@/components/ui/bits";
import { getT } from "@/lib/i18n-server";

export default async function WorkflowsPage() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "admin:workflows");
  const wfs = await prisma.workflow.findMany({ where: { workspaceId: ctx.workspaceId }, include: { statuses: { orderBy: { sortOrder: "asc" } }, _count: { select: { transitions: true, projects: true } } } });
  return <><div className="flex justify-end mb-3"><NewWorkflow workflows={wfs.map((w) => ({ id: w.id, name: w.name }))} /></div><div className="grid md:grid-cols-2 gap-4">{wfs.map((w) => <Link key={w.id} href={`/admin/workflows/${w.id}`} className="card p-4 hover:border-accent transition">
    <div className="flex items-center gap-2"><span className="font-medium">{w.name}</span>{w.isDefault && <Chip color="#0a84ff">{tr("default")}</Chip>}<span className="text-xs muted ms-auto">v{w.version}</span></div>
    <div className="text-sm muted mb-2">{tr("{0} project(s) · {1} transitions", w._count.projects, w._count.transitions)}</div>
    <div className="flex flex-wrap gap-1">{w.statuses.map((s) => <Chip key={s.id} color={s.color}>{s.name}</Chip>)}</div></Link>)}</div></>;
}
