import Link from "next/link";
import { requireCtx, can, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { portfolioSummary } from "@/lib/services/metrics";
import { PageHeader, Card, Health, Progress } from "@/components/ui/bits";
import { CreateSimple } from "@/components/portfolio/create-simple";
import { getT, pageTitle } from "@/lib/i18n-server";
export const generateMetadata = pageTitle("Programs");
export default async function Programs() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "portfolio:view");
  const [programs, s] = await Promise.all([prisma.program.findMany({ where: { workspaceId: ctx.workspaceId }, include: { portfolio: true }, orderBy: { name: "asc" } }), portfolioSummary(ctx)]);
  return (<><PageHeader title={tr("Programs")} subtitle={tr("Groups of related projects delivering a shared outcome")} actions={can(ctx, "portfolio:manage") && <CreateSimple kind="program" />} />
    <div className="space-y-4">{programs.map((pg) => { const ps = s.projects.filter((p) => p.programId === pg.id); const prog = ps.length ? Math.round(ps.reduce((a, p) => a + p.progress, 0) / ps.length) : 0;
      return <Card key={pg.id} title={<span>{pg.name} <span className="muted font-normal text-xs">· {pg.portfolio?.name ?? tr("No portfolio")}</span></span>} action={<span className="text-xs muted">{tr("{0} projects · {1}% avg progress", ps.length, prog)}</span>} pad={false}>
        <table className="table"><tbody>{ps.map((p) => <tr key={p.id}><td><Link href={`/projects/${p.key}`} className="text-accent">{p.name}</Link></td><td><Health h={p.health} /></td><td className="w-40"><Progress value={p.progress} /></td><td className="text-xs">{tr(p.status)}</td>{can(ctx, "finance:view") && <td className="text-xs text-end">{tr.money(p.fin.actual, p.currency, "en", true)} / {tr.money(p.fin.approved, p.currency, "en", true)}</td>}</tr>)}</tbody></table>
      </Card>; })}</div></>);
}
