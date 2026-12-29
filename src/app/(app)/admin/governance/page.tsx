import { requireCtx, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ConfigTable } from "@/components/admin/config-table";
import { getT } from "@/lib/i18n-server";

export default async function GovernanceAdmin() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "admin:workspace");
  const [stages, gates, criteria, roles, templates] = await Promise.all([
    prisma.lifecycleStage.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { sortOrder: "asc" } }),
    prisma.governanceStageDef.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { sortOrder: "asc" } }),
    prisma.priorityCriterion.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { sortOrder: "asc" } }),
    prisma.role.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { name: "asc" } }),
    prisma.projectTemplate.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { name: "asc" } }),
  ]);
  const J = <T,>(x: T) => JSON.parse(JSON.stringify(x));
  const lines = templates.map((t) => { const d = t.definition as { milestones?: { name: string; offsetDays: number }[]; tasks?: { type: string; summary: string }[] };
    return { id: t.id, name: t.name, description: t.description, methodology: t.methodology, milestones: (d.milestones ?? []).map((m) => `${m.name} | ${m.offsetDays}`), tasks: (d.tasks ?? []).map((x) => `${x.type} | ${x.summary}`) }; });
  const total = criteria.reduce((a, c) => a + Number(c.weight), 0);
  return (<>
    <ConfigTable entity="lifecycleStage" title={tr("Lifecycle stages")} note={tr("Entering a stage marked “requires approval” needs governance approval rights")} rows={J(stages)} fields={[{ key: "name", label: tr("Stage"), required: true }, { key: "sortOrder", label: tr("Order"), type: "number" }, { key: "requiresApproval", label: tr("Requires approval"), type: "checkbox" }]} />
    <ConfigTable entity="gate" title={tr("Stage gates")} note={tr("Approvers act in the listed order. New gates are added to every open project.")} rows={J(gates)} fields={[{ key: "name", label: tr("Gate"), required: true }, { key: "checklist", label: tr("Checklist (one per line)"), type: "list" }, { key: "approverRoles", label: tr("Approver roles (in order)"), type: "multiselect", options: roles.map((r) => ({ value: r.key, label: r.name })) }, { key: "validityDays", label: tr("Valid for (days)"), type: "number" }]} />
    <ConfigTable entity="criterion" title={tr("Prioritisation criteria")} note={tr("Weights total {0}%{1}", total, total !== 100 ? tr(" — scores are normalised, but 100% is easier to read") : "")} rows={J(criteria.map((c) => ({ ...c, weight: Number(c.weight) })))} fields={[{ key: "name", label: tr("Criterion"), required: true }, { key: "weight", label: tr("Weight %"), type: "number", required: true }]} />
    <ConfigTable entity="template" title={tr("Project templates")} note={tr("Offered when someone creates a project. The template adds its milestones and first tasks.")} rows={J(lines)} fields={[{ key: "name", label: tr("Name"), required: true }, { key: "description", label: tr("Description") }, { key: "methodology", label: tr("Methodology"), type: "select", required: true, options: [{ value: "AGILE", label: tr("Agile") }, { value: "WATERFALL", label: tr("Waterfall") }, { value: "HYBRID", label: tr("Hybrid") }] }, { key: "milestones", label: tr("Milestones"), type: "list", hint: tr("One per line: name | days after the start, for example: Go-live | 90") }, { key: "tasks", label: tr("Tasks"), type: "list", hint: tr("One per line: issue type | summary, for example: Task | Prepare the charter") }]} />
  </>);
}
