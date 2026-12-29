"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";
import { useT } from "@/components/i18n";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type WS = { name: string; description: string | null; timezone: string; currency: string; fiscalYearStartMonth: number; workingDays: number[]; hoursPerDay: number };
export function WorkspaceSettings({ ws }: { ws: WS }) {
  const tr = useT();
  const [f, setF] = useState(ws); const toast = useToast(); const router = useRouter();
  return (
    <form className="card p-4 grid md:grid-cols-3 gap-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch("/api/admin/settings", { method: "PATCH", json: { ...f, hoursPerDay: Number(f.hoursPerDay) } }); toast.ok(tr("Settings saved")); router.refresh(); } catch (x) { toast.err(x); } }}>
      <div><label className="block"><span className="label">{tr("Workspace name")}</span><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label></div>
      <div><label className="block"><span className="label">{tr("Time zone")}</span><input className="input" required value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} placeholder={tr("Africa/Cairo")} /></label></div>
      <div><label className="block"><span className="label">{tr("Base currency")}</span><input className="input" required maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></label><p className="text-[11px] muted mt-0.5">{tr("Changing this does not convert existing amounts.")}</p></div>
      <div><label className="block"><span className="label">{tr("Fiscal year starts")}</span><select className="input" value={f.fiscalYearStartMonth} onChange={(e) => setF({ ...f, fiscalYearStartMonth: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label></div>
      <div><label className="block"><span className="label">{tr("Hours per working day")}</span><input className="input" type="number" min={1} max={24} step={0.5} value={f.hoursPerDay} onChange={(e) => setF({ ...f, hoursPerDay: Number(e.target.value) })} /></label></div>
      <div><span className="label">{tr("Working days")}</span><div className="flex flex-wrap gap-1">{DAYS.map((d, i) => <label key={d} className={`chip cursor-pointer ${f.workingDays.includes(i) ? "!bg-accent !text-white" : ""}`}><input type="checkbox" className="sr-only" checked={f.workingDays.includes(i)} onChange={(e) => setF({ ...f, workingDays: e.target.checked ? [...f.workingDays, i].sort() : f.workingDays.filter((x) => x !== i) })} />{tr(d)}</label>)}</div></div>
      <div className="md:col-span-3"><label className="block"><span className="label">{tr("Description")}</span><input className="input" value={f.description ?? ""} onChange={(e) => setF({ ...f, description: e.target.value })} /></label></div>
      <div className="md:col-span-3 flex justify-end"><button className="btn-primary">{tr("Save settings")}</button></div>
    </form>
  );
}
