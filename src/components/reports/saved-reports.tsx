"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Card, Chip, Empty } from "@/components/ui/bits";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";
import { REPORTS, reportHref, type ReportConfig } from "@/lib/reports";

type R = { id: string; name: string; shared: boolean; ownerId: string; config: ReportConfig };
export function SavedReports({ reports, me, projects, canExport, canFinance }: { reports: R[]; me: string; projects: { key: string; name: string }[]; canExport: boolean; canFinance: boolean }) {
  const [f, setF] = useState<Record<string, string> | null>(null); const [shared, setShared] = useState(false); const toast = useToast(); const router = useRouter();
  const kinds = Object.entries(REPORTS).filter(([k]) => (k !== "projects" || canExport) && (k !== "budget" || canFinance));
  const kind = f?.report ?? "issues"; const set = (k: string, v: string) => setF({ ...f, [k]: v });
  const formats = [...(kind === "projects" ? [] : [["open", "Open on screen"]]), ...(canExport ? [["xlsx", "Excel file"], ["csv", "CSV file"]] : [])];
  return <Card title="Saved reports" className="mb-4" pad={false} action={<button className="btn-secondary btn-sm" onClick={() => { setShared(false); setF({ report: "issues", jql: "statusCategory != Done ORDER BY dueDate ASC" }); }}><Plus className="h-3.5 w-3.5" />Save a report</button>}>
    {!reports.length ? <Empty title="No saved reports">Save the reports you use often. They always show current data.</Empty> : <ul className="divide-y divide-line">{reports.map((r) => { const href = reportHref(r.config); return <li key={r.id} className="px-4 py-2.5 flex items-center gap-2 text-sm">
      <span className="font-medium">{r.name}</span><span className="text-xs muted flex-1">{REPORTS[r.config.report]}{"project" in r.config ? ` · ${r.config.project}` : ""}</span>{r.shared && <Chip color="#0a84ff">Shared</Chip>}
      {href.startsWith("/api/") ? <a className="btn-secondary btn-sm" href={href}>Download</a> : <Link className="btn-secondary btn-sm" href={href}>Open</Link>}
      {r.ownerId === me && <button aria-label={`Delete ${r.name}`} onClick={async () => { try { await apiFetch(`/api/reports/saved?id=${r.id}`, { method: "DELETE" }); toast.ok("Report deleted"); router.refresh(); } catch (e) { toast.err(e); } }}><Trash2 className="h-3.5 w-3.5 muted" /></button>}
    </li>; })}</ul>}
    <Modal open={!!f} onClose={() => setF(null)} title="Save a report">{f && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); const { name, ...c } = f; try { await apiFetch("/api/reports/saved", { method: "POST", json: { name, shared, config: { ...c, report: kind, view: f.view ?? "executive", format: f.format || undefined } } }); toast.ok("Report saved"); setF(null); router.refresh(); } catch (x) { toast.err(x); } }}>
      <div><label className="label" htmlFor="sr-n">Name *</label><input id="sr-n" className="input" required maxLength={80} value={f.name ?? ""} onChange={(e) => set("name", e.target.value)} /></div>
      <div><label className="label" htmlFor="sr-k">Report</label><select id="sr-k" className="input" value={kind} onChange={(e) => setF({ ...f, report: e.target.value, format: "" })}>{kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      {kind === "issues" && <div><label className="label" htmlFor="sr-q">Query</label><textarea id="sr-q" className="input font-mono text-xs" rows={3} required value={f.jql ?? ""} onChange={(e) => set("jql", e.target.value)} /></div>}
      {kind === "dashboard" && <div><label className="label" htmlFor="sr-v">View</label><select id="sr-v" className="input" value={f.view ?? "executive"} onChange={(e) => set("view", e.target.value)}><option value="executive">Executive</option><option value="pmo">PMO</option><option value="pm">Project manager</option></select></div>}
      {(kind === "budget" || kind === "agile") && <div><label className="label" htmlFor="sr-p">Project</label><select id="sr-p" className="input" required value={f.project ?? ""} onChange={(e) => set("project", e.target.value)}><option value="">Choose…</option>{projects.map((p) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}</select></div>}
      {["issues", "projects", "budget"].includes(kind) && <div><label className="label" htmlFor="sr-f">Format</label><select id="sr-f" className="input" value={f.format ?? ""} onChange={(e) => set("format", e.target.value)}>{formats.map(([v, l]) => <option key={v} value={v === formats[0][0] ? "" : v}>{l}</option>)}</select></div>}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />Share with the workspace</label>
      <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setF(null)}>Cancel</button><button className="btn-primary">Save</button></div>
    </form>}</Modal>
  </Card>;
}
