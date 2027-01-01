import { byName } from "@/lib/by-name";
import Link from "next/link";
import { pageCtx, can } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canDecide } from "@/lib/services/governance";
import { governanceCompliance } from "@/lib/services/metrics";
import { PageHeader, Card, Stat, Chip, Empty } from "@/components/ui/bits";
import { Bars } from "@/components/charts/charts";
import { ApprovalActions } from "@/components/governance/approval-actions";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Governance");
export default async function GovernancePage() {
  const tr = await getT();
  const ctx = await pageCtx();
  const g = await governanceCompliance(ctx);
  const members = (await prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId }, include: { user: { select: { id: true, name: true } } } })).map((m) => m.user);
  const mine = g.actionable.filter((a) => canDecide(ctx, a, (a.gate?.project ?? a.changeRequest?.project)!));
  const stageCounts = Object.values(g.projects.reduce<Record<string, { name: string; value: number }>>((acc, p) => { const n = p.lifecycleStage?.name ?? "—"; acc[n] ??= { name: n, value: 0 }; acc[n].value++; return acc; }, byName()));
  const kinds = Object.entries(g.exceptions.reduce<Record<string, number>>((a, e) => { a[e.kind] = (a[e.kind] ?? 0) + 1; return a; }, {})).map(([name, value]) => ({ name, value }));
  return (
    <>
      <PageHeader title={tr("Governance")} subtitle={tr("Stage gates, approvals and compliance across the portfolio")} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <Stat label={tr("Governance compliance")} value={`${g.compliancePct}%`} tone={g.compliancePct < 80 ? "#ff9f0a" : "#34c759"} sub={tr("projects without high-severity exceptions")} />
        <Stat label={tr("Exceptions")} value={g.exceptions.length} tone={g.exceptions.length ? "#ff3b30" : undefined} />
        <Stat label={tr("Pending approvals (all)")} value={g.actionable.length} />
        <Stat label={tr("Waiting on you")} value={mine.length} tone={mine.length ? "#0a84ff" : undefined} />
      </div>
      {(can(ctx, "governance:approve") || mine.length > 0) && <Card title={tr("Approvals waiting on you")} pad={false} className="mb-4">
        {mine.length === 0 ? <Empty title={tr("Nothing waiting on you")} /> : <table className="table"><thead><tr><th>{tr("Item")}</th><th>{tr("Project")}</th><th>{tr("Step")}</th><th>{tr("Submitted")}</th><th /></tr></thead><tbody>{mine.map((a) => {
          const proj = a.gate?.project ?? a.changeRequest?.project; const link = a.gate ? `/projects/${proj!.key}/governance` : `/projects/${proj!.key}/changes`;
          return <tr key={a.id}><td><Link className="text-accent" href={link}>{a.gate ? tr("Gate · {0}", tr(a.gate.stage.name)) : tr("Change · {0}", a.changeRequest!.title)}</Link></td><td>{proj!.name}</td><td className="text-xs">{a.step} · {tr(a.approverRole.replace(/_/g, " ").toLowerCase())}</td><td className="text-xs">{tr.date(a.gate?.submittedAt ?? a.changeRequest?.createdAt, ctx.workspace.timezone)}</td><td><ApprovalActions approvalId={a.id} members={members} /></td></tr>; })}</tbody></table>}
      </Card>}
      <div className="grid lg:grid-cols-2 gap-4 mb-4">
        <Card title={tr("Projects by lifecycle stage")}><Bars data={stageCounts} bars={[{ key: "value", label: tr("Projects"), color: "#5856d6" }]} horizontal height={260} /></Card>
        <Card title={tr("Exceptions by type")}><Bars data={kinds} bars={[{ key: "value", label: tr("Exceptions"), color: "#ff9f0a" }]} horizontal height={260} /></Card>
      </div>
      <Card title={tr("Governance exceptions")} pad={false}>
        {g.exceptions.length === 0 ? <Empty title={tr("No exceptions — all projects are compliant")} /> : <table className="table"><thead><tr><th>{tr("Project")}</th><th>{tr("Exception")}</th><th>{tr("Detail")}</th><th>{tr("Severity")}</th></tr></thead><tbody>{g.exceptions.map((e, i) => <tr key={i}><td><Link className="text-accent" href={`/projects/${e.projectKey}/governance`}>{e.projectKey}</Link> <span className="muted text-xs">{e.projectName}</span></td><td>{tr(e.kind)}</td><td className="text-xs">{tr.msg(e.detail)}</td><td><Chip color={e.severity === "high" ? "#ff3b30" : "#ff9f0a"}>{tr(e.severity)}</Chip></td></tr>)}</tbody></table>}
      </Card>
    </>
  );
}
