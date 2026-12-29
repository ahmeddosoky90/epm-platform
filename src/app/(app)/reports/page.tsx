import Link from "next/link";
import { requireCtx, pagePermission, can } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { projectScope } from "@/lib/services/access";
import { reportConfig } from "@/lib/reports";
import { SavedReports } from "@/components/reports/saved-reports";
import { PageHeader, Card } from "@/components/ui/bits";
import { getT } from "@/lib/i18n-server";

/** Report catalogue: every entry opens a live report or downloads an export built from current data. */
export default async function Reports() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "report:view");
  const [projects, saved] = await Promise.all([
    prisma.project.findMany({ where: { AND: [projectScope(ctx), { archivedAt: null }] }, select: { key: true, name: true, methodology: true }, orderBy: { key: "asc" } }),
    prisma.savedReport.findMany({ where: { workspaceId: ctx.workspaceId, OR: [{ ownerId: ctx.user.id }, { shared: true }] }, orderBy: { name: "asc" } }),
  ]);
  const reports = saved.flatMap((r) => { const c = reportConfig.safeParse(r.config); return c.success ? [{ id: r.id, name: r.name, shared: r.shared, ownerId: r.ownerId, config: c.data }] : []; });
  const exp = can(ctx, "report:export"); const fin = can(ctx, "finance:view");
  const Row = ({ title, desc, links }: { title: string; desc: string; links: { label: string; href: string; dl?: boolean }[] }) => (
    <li className="flex items-start justify-between gap-4 py-3"><div><div className="font-medium text-sm">{title}</div><div className="text-xs muted">{desc}</div></div>
      <div className="flex gap-2 shrink-0">{links.map((l) => l.dl ? <a key={l.label} className="btn-secondary btn-sm" href={l.href}>{tr(l.label)}</a> : <Link key={l.label} className="btn-secondary btn-sm" href={l.href}>{tr(l.label)}</Link>)}</div></li>);
  return (<>
    <PageHeader title={tr("Reports")} subtitle={tr("Live reports and exports. CSV and Excel files are generated from current data at download time. Dashboards and project reports can be printed or saved as PDF.")} />
    <SavedReports reports={reports} me={ctx.user.id} projects={projects} canExport={exp} canFinance={fin} />
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title={tr("Portfolio & PMO")}><ul className="divide-y divide-line">
        <Row title={tr("Executive dashboard")} desc={tr("Health, investment, delayed projects and top risks")} links={[{ label: tr("Open"), href: "/dashboards?view=executive" }]} />
        <Row title={tr("PMO governance")} desc={tr("Compliance, exceptions, approvals and lifecycle distribution")} links={[{ label: tr("Open"), href: "/dashboards?view=pmo" }, { label: tr("Governance"), href: "/governance" }]} />
        <Row title={tr("Roadmap")} desc={tr("Timeline of projects and milestones")} links={[{ label: tr("Open"), href: "/roadmap" }]} />
        {exp && <Row title={tr("Project register")} desc={tr("All projects with status, health, dates and budget")} links={[{ label: tr("Excel"), href: "/api/export/projects?format=xlsx", dl: true }, { label: tr("CSV"), href: "/api/export/projects?format=csv", dl: true }]} />}
        {can(ctx, "resource:view") && <Row title={tr("Resource capacity")} desc={tr("Utilisation heatmap and over-allocation")} links={[{ label: tr("Open"), href: "/resources" }]} />}
      </ul></Card>
      <Card title={tr("Delivery")}><ul className="divide-y divide-line">
        <Row title={tr("Issue search")} desc={tr("Any EQL query, saved filters and bulk export")} links={[{ label: tr("Open"), href: "/search" }]} />
        {exp && <Row title={tr("Open bugs")} desc={tr("All unresolved bugs by severity")} links={[{ label: tr("Excel"), href: `/api/export/issues?format=xlsx&jql=${encodeURIComponent('type = Bug AND statusCategory != Done ORDER BY severity ASC')}`, dl: true }]} />}
        {exp && <Row title={tr("Show-stoppers")} desc={tr("Every issue flagged as a show-stopper")} links={[{ label: tr("Excel"), href: `/api/export/issues?format=xlsx&jql=${encodeURIComponent("showStopper = true ORDER BY created DESC")}`, dl: true }]} />}
        {exp && <Row title={tr("Overdue work")} desc={tr("Open issues past their due date")} links={[{ label: tr("CSV"), href: `/api/export/issues?format=csv&jql=${encodeURIComponent("dueDate < today() AND statusCategory != Done ORDER BY dueDate ASC")}`, dl: true }]} />}
      </ul></Card>
    </div>
    <Card title={tr("Per project")} className="mt-4" pad={false}><table className="table"><thead><tr><th>{tr("Project")}</th><th>{tr("Agile reports")}</th><th>{tr("Schedule")}</th>{fin && <th>{tr("Budget")}</th>}{exp && <th>{tr("Exports")}</th>}</tr></thead>
      <tbody>{projects.map((p) => <tr key={p.key}><td><b>{p.key}</b> <span className="text-sm">{p.name}</span></td>
        <td>{p.methodology !== "WATERFALL" ? <Link className="text-accent text-sm" href={`/projects/${p.key}/reports`}>{tr("Burndown, velocity, CFD…")}</Link> : <span className="text-xs muted">—</span>}</td>
        <td><Link className="text-accent text-sm" href={`/projects/${p.key}/plan`}>{tr("Gantt")}</Link> · <a className="text-accent text-sm" href={`/api/projects/${p.key}/plan/export`}>{tr("MS Project XML")}</a></td>
        {fin && <td><Link className="text-accent text-sm" href={`/projects/${p.key}/finance`}>{tr("Budget")}</Link>{exp && <> · <a className="text-accent text-sm" href={`/api/export/budget?projectId=${p.key}&format=xlsx`}>{tr("Excel")}</a></>}</td>}
        {exp && <td><a className="text-accent text-sm" href={`/api/export/issues?format=xlsx&jql=${encodeURIComponent(`project = ${p.key} ORDER BY created DESC`)}`}>{tr("Issues (Excel)")}</a></td>}</tr>)}</tbody></table></Card>
  </>);
}
