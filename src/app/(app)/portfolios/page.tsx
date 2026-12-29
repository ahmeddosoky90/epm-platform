import Link from "next/link";
import { requireCtx, can, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { portfolioSummary } from "@/lib/services/metrics";
import { projectScope } from "@/lib/services/access";
import { ConfigTable } from "@/components/admin/config-table";
import { PageHeader, Stat, Card, Progress, Empty } from "@/components/ui/bits";
import { Donut, Bars } from "@/components/charts/charts";
import { CreateSimple } from "@/components/portfolio/create-simple";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Portfolios");
export default async function Portfolios() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "portfolio:view");
  const [s, portfolios, objectives] = await Promise.all([portfolioSummary(ctx), prisma.portfolio.findMany({ where: { workspaceId: ctx.workspaceId }, include: { programs: true } }), prisma.strategicObjective.findMany({ where: { workspaceId: ctx.workspaceId }, include: { projects: { where: { project: projectScope(ctx) }, select: { project: { select: { key: true } } } } }, orderBy: { code: "asc" } })]);
  const goals = objectives.map((o) => ({ id: o.id, code: o.code, title: o.title, description: o.description, targetDate: o.targetDate?.toISOString() ?? null, projects: o.projects.map((p) => p.project.key).join(", ") }));
  const c = ctx.workspace.currency; const fin = can(ctx, "finance:view");
  return (<>
    <PageHeader title={tr("Portfolios")} subtitle={tr("Enterprise portfolio overview from live project data")} actions={can(ctx, "portfolio:manage") && <CreateSimple kind="portfolio" />} />
    <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3 mb-6">
      <Stat label={tr("Projects")} value={s.totals.total} /><Stat label={tr("Active")} value={s.totals.active} /><Stat label={tr("Completed")} value={s.totals.completed} /><Stat label={tr("On track")} value={s.totals.onTrack} tone="#34c759" />
      <Stat label={tr("At risk")} value={s.totals.atRisk} tone="#ff9f0a" /><Stat label={tr("Off track")} value={s.totals.offTrack} tone="#ff3b30" /><Stat label={tr("Delayed")} value={s.totals.delayed} tone={s.totals.delayed ? "#ff3b30" : undefined} /><Stat label={tr("On hold")} value={s.totals.onHold} />
    </div>
    <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
      {portfolios.map((pf) => { const ps = s.projects.filter((p) => p.portfolioId === pf.id); const approved = ps.reduce((a, p) => a + Number(p.fin.approved), 0); const actual = ps.reduce((a, p) => a + Number(p.fin.actual), 0);
        return <Link key={pf.id} href={`/portfolios/${pf.id}`} className="card p-5 hover:border-accent transition block">
          <h3 className="font-semibold mb-1">{pf.name}</h3><p className="text-xs muted mb-4 line-clamp-2">{pf.description}</p>
          <div className="grid grid-cols-3 gap-2 text-center mb-4"><div><div className="text-xl font-semibold">{ps.length}</div><div className="text-[11px] muted">{tr("projects")}</div></div><div><div className="text-xl font-semibold">{pf.programs.length}</div><div className="text-[11px] muted">{tr("programs")}</div></div><div><div className="text-xl font-semibold" style={{ color: ps.some((p) => p.health === "RED" && p.status === "ACTIVE") ? "#ff3b30" : undefined }}>{ps.filter((p) => p.status === "ACTIVE" && p.health !== "GREEN").length}</div><div className="text-[11px] muted">{tr("at risk")}</div></div></div>
          {fin && <><div className="flex justify-between text-xs mb-1"><span>{tr("{0} spent", tr.money(actual, c, "en", true))}</span><span className="muted">{tr("of {0}", tr.money(approved, c, "en", true))}</span></div><Progress value={approved ? (actual / approved) * 100 : 0} /></>}
        </Link>; })}
    </div>
    <div className="grid lg:grid-cols-3 gap-4 mt-6">
      <Card title={tr("Project health")}><Donut data={s.byHealth.map((h) => ({ ...h, color: { GREEN: "#34c759", AMBER: "#ff9f0a", RED: "#ff3b30" }[h.name] }))} /></Card>
      <Card title={tr("Projects by business unit")}><Bars data={s.byBU} bars={[{ key: "value", label: tr("Projects") }]} horizontal /></Card>
      <Card title={tr("Projects by methodology")}><Donut data={s.byMethodology} /></Card>
    </div>
    <div className="mt-6">{can(ctx, "portfolio:manage")
      ? <ConfigTable entity="objective" title={tr("Strategic objectives")} note={tr("Link projects to objectives with Edit project on the project page.")} rows={goals} fields={[{ key: "code", label: tr("Code"), required: true }, { key: "title", label: tr("Title"), required: true }, { key: "description", label: tr("Description") }, { key: "targetDate", label: tr("Target date"), type: "date" }, { key: "projects", label: tr("Projects"), readOnly: true }]} />
      : <Card title={tr("Strategic objectives")} pad={false}>{goals.length ? <table className="table"><thead><tr><th>{tr("Code")}</th><th>{tr("Title")}</th><th>{tr("Target date")}</th><th>{tr("Projects")}</th></tr></thead><tbody>{goals.map((o) => <tr key={o.id}><td>{o.code}</td><td>{o.title}</td><td className="text-xs">{o.targetDate?.slice(0, 10) ?? "—"}</td><td className="text-xs">{o.projects || "—"}</td></tr>)}</tbody></table> : <Empty title={tr("No strategic objectives yet")} />}</Card>}</div>
  </>);
}
