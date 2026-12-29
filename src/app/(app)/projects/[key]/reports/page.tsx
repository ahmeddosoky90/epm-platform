import Link from "next/link";
import { requireCtx } from "@/lib/auth";
import { agileReports } from "@/lib/services/agile-reports";
import { PrintButton } from "@/components/ui/print-button";
import { Card, Stat, Chip, Empty } from "@/components/ui/bits";
import { Lines, Bars, Combo } from "@/components/charts/charts";
import { getT } from "@/lib/i18n-server";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function ProjectReports({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ sprint?: string }> }) {
  const tr = await getT();
  const ctx = await requireCtx(); const { key } = await params; const sp = await searchParams;
  const r = await agileReports(ctx, key, sp.sprint);
  const burnup = r.burn.map((b) => ({ date: b.date.slice(5), scope: b.scope, completed: b.completed }));
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap"><span className="text-sm muted">{tr("Sprint:")}</span>{r.sprints.length === 0 ? <span className="text-sm muted">{tr("No started sprints yet")}</span> : r.sprints.map((s) => <Link key={s.id} href={`?sprint=${s.id}`} className={`btn-sm ${s.id === r.sprint?.id ? "btn-primary" : "btn-secondary"}`}>{s.name}</Link>)}<span className="flex-1" /><PrintButton /></div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label={tr("Average velocity")} value={tr("{0} pts", r.velocity.average)} sub={tr("{0} closed sprints", r.velocity.sprints.length)} />
        <Stat label={tr("Avg cycle time")} value={r.avgCycle != null ? `${r.avgCycle} d` : "—"} sub={tr("In progress → done, 90 days")} />
        <Stat label={tr("Avg lead time")} value={r.avgLead != null ? `${r.avgLead} d` : "—"} sub={tr("Created → done")} />
        <Stat label={tr("Throughput (12 wks)")} value={r.throughput.reduce((a, w) => a + w.throughput, 0)} sub={tr("issues completed")} />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title={tr("Sprint burndown{0}", r.sprint ? ` · ${r.sprint.name}` : "")}><Lines data={r.burn.map((b) => ({ ...b, date: b.date.slice(5) }))} lines={[{ key: "remaining", label: tr("Remaining"), color: "#0a84ff" }, { key: "ideal", label: tr("Ideal"), color: "#8e8e93", dashed: true }]} /></Card>
        <Card title={tr("Sprint burnup")}><Lines data={burnup} lines={[{ key: "scope", label: tr("Scope"), color: "#ff9f0a" }, { key: "completed", label: tr("Completed"), color: "#34c759" }]} /></Card>
        <Card title={tr("Velocity")}><Combo data={r.velocity.sprints} bars={[{ key: "committed", label: tr("Committed"), color: "#c7c7cc" }, { key: "completed", label: tr("Completed"), color: "#0a84ff" }]} lines={[]} /></Card>
        <Card title={tr("Cumulative flow (30 days)")}><Lines area data={r.cfd as any} lines={[{ key: "Done", color: "#34c759" }, { key: "In Progress", color: "#0a84ff" }, { key: "To Do", color: "#c7c7cc" }]} /></Card>
        <Card title={tr("Control chart (cycle time per issue, days)")}><Lines data={r.control.map((c) => ({ date: c.date.slice(5), cycle: c.cycle, avg: r.avgCycle }))} lines={[{ key: "cycle", label: tr("Cycle time"), color: "#5856d6" }, { key: "avg", label: tr("Average"), color: "#ff9f0a", dashed: true }]} /></Card>
        <Card title={tr("Weekly throughput")}><Bars data={r.throughput} x="week" bars={[{ key: "throughput", label: tr("Issues done"), color: "#34c759" }]} /></Card>
        <Card title={tr("Epic burndown (story points)")}><Bars data={r.epicBurn} bars={[{ key: "done", label: tr("Done"), color: "#34c759" }, { key: "remaining", label: tr("Remaining"), color: "#c7c7cc" }]} stacked /></Card>
        <Card title={tr("Release burndown")} className="[&>div:last-child]:overflow-x-auto">{r.release.length === 0 ? <Empty title={tr("No versions defined")} /> : <table className="table"><thead><tr><th>{tr("Version")}</th><th>{tr("Release")}</th><th>{tr("Done / total")}</th><th>{tr("Remaining")}</th><th>{tr("Sprints needed*")}</th></tr></thead><tbody>{r.release.map((v) => <tr key={v.name}><td>{v.name}</td><td>{v.releaseDate?.toISOString().slice(0, 10) ?? "—"}</td><td>{v.done} / {v.total}</td><td>{v.remaining}</td><td>{v.sprintsNeeded ?? "—"}</td></tr>)}</tbody></table>}<p className="text-xs muted mt-2">{tr("*At average velocity.")}</p></Card>
      </div>
      {r.sprintReport && <Card title={tr("Sprint report · {0}", r.sprint?.name)}>
        <p className="text-sm mb-3">{tr("{0} · committed {1} pts · added after start: {2} · removed: {3}", r.sprint?.goal, r.sprint?.committed, r.sprintReport.added.join(", ") || tr("none"), r.sprintReport.removed.join(", ") || tr("none"))}</p>
        <div className="grid md:grid-cols-2 gap-4">
          {(["completed", "notCompleted"] as const).map((k) => <div key={k}><h4 className="text-xs font-semibold mb-2">{k === "completed" ? tr("Completed") : tr("Not completed")} ({r.sprintReport![k].length})</h4>
            {(r.sprintReport![k] as any[]).map((i) => <div key={i.key} className="text-sm flex gap-2 py-0.5"><Link className="text-accent" href={`/issues/${i.key}`}>{i.key}</Link><span className="truncate flex-1">{i.summary}</span><Chip color="#8e8e93">{tr(i.status)}</Chip><span className="muted text-xs w-6">{i.points ? Number(i.points) : ""}</span></div>)}</div>)}
        </div>
      </Card>}
    </div>
  );
}
