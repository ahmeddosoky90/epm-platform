"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client";
import { useToast } from "@/components/ui/toast";
import { Card, Chip } from "@/components/ui/bits";
import { useT } from "@/components/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
type A = { projectId: string; included: boolean; budgetOverride?: string | null };
/** What-if planning on a copy of assumptions — never writes to live projects. */
export function Scenarios({ portfolioId, projects, saved, canEdit, currency }: { portfolioId: string; projects: any[]; saved: any[]; canEdit: boolean; currency: string }) {
  const tr = useT();
  const base: A[] = projects.map((p) => ({ projectId: p.id, included: true, budgetOverride: null }));
  const [cur, setCur] = useState<{ id?: string; name: string; assumptions: A[] }>({ name: "New scenario", assumptions: base });
  const [compare, setCompare] = useState<string>(""); const toast = useToast(); const router = useRouter();
  const total = (as: A[]) => as.filter((a) => a.included).reduce((s, a) => s + Number(a.budgetOverride ?? projects.find((p) => p.id === a.projectId)?.approved ?? 0), 0);
  const cmp = saved.find((s) => s.id === compare);
  const baseline = useMemo(() => total(base), [projects]); // eslint-disable-line react-hooks/exhaustive-deps
  return (<Card title={tr("Scenario planning")} action={<span className="text-xs muted">{tr("Scenarios never change live project data.")}</span>}>
    <div className="flex gap-2 mb-3 flex-wrap items-center">
      <input className="input !w-56" value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} aria-label={tr("Scenario name")} />
      <select aria-label={tr("Open a saved scenario")} className="input !w-56" value={cur.id ?? ""} onChange={(e) => { const s = saved.find((x) => x.id === e.target.value); setCur(s ? { id: s.id, name: s.name, assumptions: base.map((b) => s.assumptions.find((a: A) => a.projectId === b.projectId) ?? b) } : { name: "New scenario", assumptions: base }); }}><option value="">{tr("New scenario")}</option>{saved.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      {canEdit && <button className="btn-primary btn-sm" onClick={async () => { try { const r: any = await apiFetch(`/api/portfolios/${portfolioId}/scenarios`, { method: "POST", json: cur }); setCur({ ...cur, id: r.id }); toast.ok(tr("Scenario saved")); router.refresh(); } catch (e) { toast.err(e); } }}>{tr("Save scenario")}</button>}
      <span className="text-xs muted ms-4">{tr("Compare with")}</span><select aria-label={tr("Compare with")} className="input !w-48" value={compare} onChange={(e) => setCompare(e.target.value)}><option value="">{tr("Live baseline")}</option>{saved.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
    </div>
    <div className="grid md:grid-cols-3 gap-3 mb-3 text-sm">
      <div className="card p-3"><div className="text-xs muted">{tr("This scenario")}</div><div className="text-xl font-semibold">{tr.money(total(cur.assumptions), currency, "en", true)}</div><div className="text-xs muted">{tr("{0} projects", cur.assumptions.filter((a) => a.included).length)}</div></div>
      <div className="card p-3"><div className="text-xs muted">{cmp ? cmp.name : tr("Live baseline")}</div><div className="text-xl font-semibold">{tr.money(cmp ? total(base.map((b) => cmp.assumptions.find((a: A) => a.projectId === b.projectId) ?? b)) : baseline, currency, "en", true)}</div></div>
      <div className="card p-3"><div className="text-xs muted">{tr("Difference")}</div>{(() => { const d = total(cur.assumptions) - (cmp ? total(base.map((b) => cmp.assumptions.find((a: A) => a.projectId === b.projectId) ?? b)) : baseline); return <div className="text-xl font-semibold" style={{ color: d > 0 ? "#ff3b30" : "#34c759" }}>{d > 0 ? "+" : ""}{tr.money(d, currency, "en", true)}</div>; })()}</div>
    </div>
    <div className="overflow-x-auto"><table className="table"><thead><tr><th>{tr("Include")}</th><th>{tr("Rank")}</th><th>{tr("Project")}</th><th className="text-end">{tr("Live budget")}</th><th>{tr("Scenario budget")}</th></tr></thead><tbody>{projects.map((p) => { const a = cur.assumptions.find((x) => x.projectId === p.id)!;
      return <tr key={p.id} className={a.included ? "" : "opacity-50"}><td><input type="checkbox" checked={a.included} onChange={(e) => setCur({ ...cur, assumptions: cur.assumptions.map((x) => x.projectId === p.id ? { ...x, included: e.target.checked } : x) })} aria-label={tr("Include {0}", p.name)} /></td><td>#{p.rank}</td><td>{p.name}{p.status === "PROPOSED" && <Chip color="#5856d6">{tr("proposed")}</Chip>}</td><td className="text-end text-xs">{tr.money(p.approved, currency, "en", true)}</td>
        <td><input className="input !h-8 !w-40" inputMode="decimal" placeholder={tr("same as live")} aria-label={tr("Scenario budget for {0}", p.name)} value={a.budgetOverride ?? ""} onChange={(e) => setCur({ ...cur, assumptions: cur.assumptions.map((x) => x.projectId === p.id ? { ...x, budgetOverride: e.target.value || null } : x) })} /></td></tr>; })}</tbody></table></div>
  </Card>);
}
