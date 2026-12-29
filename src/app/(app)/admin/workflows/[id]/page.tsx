import { requireCtx, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { workflowDetail } from "@/lib/services/admin";
import { WorkflowActions } from "@/components/admin/workflow-list";
import { WorkflowEditor } from "@/components/admin/workflow-editor";

export default async function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx(); pagePermission(ctx, "admin:workflows");
  const wf = await workflowDetail(ctx, (await params).id);
  const [roles, history, others] = await Promise.all([
    prisma.role.findMany({ where: { workspaceId: ctx.workspaceId }, select: { key: true, name: true }, orderBy: { name: "asc" } }),
    prisma.auditLog.findMany({ where: { entityType: "Workflow", entityId: wf.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.project.findMany({ where: { workspaceId: ctx.workspaceId, archivedAt: null, OR: [{ workflowId: { not: wf.id } }, { workflowId: null }] }, select: { id: true, key: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return <><div className="flex justify-end mb-3"><WorkflowActions id={wf.id} isDefault={wf.isDefault} projects={wf.projects.length} others={others} /></div><WorkflowEditor wf={JSON.parse(JSON.stringify(wf))} roles={roles} history={JSON.parse(JSON.stringify(history))} /></>;
}
