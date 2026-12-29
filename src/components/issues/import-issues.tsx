"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileUp } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch, issuesChanged } from "@/lib/client";
import { useT } from "@/components/i18n";

type Result = { total: number; valid: number; errors: { line: number; summary: string; errors: string[] }[]; warnings: string[]; created: string[] };
const SAMPLE = "Summary,Type,Priority,Description,Assignee,Due date,Story points,Labels,Parent\r\n\"Example: prepare the kick-off meeting\",Task,High,\"Agenda, room and invitations\",,2027-01-31,3,planning;kick-off,\r\n";

export function ImportIssues({ projectId }: { projectId: string }) {
  const tr = useT();
  const [open, setOpen] = useState(false); const [file, setFile] = useState<File | null>(null); const [r, setR] = useState<Result | null>(null); const [busy, setBusy] = useState(false);
  const toast = useToast(); const router = useRouter();
  const send = async (f: File, commit: boolean) => {
    setBusy(true); const fd = new FormData(); fd.set("file", f); if (commit) fd.set("commit", "1");
    try { const x = await apiFetch<Result>(`/api/projects/${projectId}/issues/import`, { method: "POST", body: fd }); setR(x); if (commit && x.created.length) { toast.ok(tr("{0} issues imported", x.created.length)); issuesChanged(); router.refresh(); if (!x.errors.length) close(); } }
    catch (e) { toast.err(e); setR(null); } finally { setBusy(false); }
  };
  const close = () => { setOpen(false); setFile(null); setR(null); };
  return (<>
    <button className="btn-secondary btn-sm" onClick={() => setOpen(true)}><FileUp className="h-4 w-4" />{tr("Import CSV")}</button>
    <Modal open={open} onClose={close} title={tr("Import issues from CSV")} wide>
      <div className="space-y-4">
        <p className="text-sm">{tr("The file needs a Summary column. It can also have Type, Priority, Description, Assignee (email), Due date, Start date, Story points, Estimate (hours), Labels, Components, Severity, Parent and any custom field.")}</p>
        <a className="btn-secondary btn-sm" download="issues-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + SAMPLE)}`}><Download className="h-3.5 w-3.5" />{tr("Download an example file")}</a>
        <div><label className="label" htmlFor="imp-file">{tr("CSV file")}</label><input id="imp-file" type="file" accept=".csv,text/csv" className="input" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setR(null); if (f) send(f, false); }} /></div>
        {busy && <p className="text-sm muted">{tr("Checking the file…")}</p>}
        {r && <div className="space-y-2" role="status">
          <p className="text-sm font-medium">{tr("{0} of {1} rows are ready to import.", r.valid, r.total)}</p>
          {r.warnings.map((w) => <p key={w} className="text-xs text-[#ff9f0a]">{tr.msg(w)}</p>)}
          {r.errors.length > 0 && <><p className="text-sm text-[#ff3b30]">{tr("Correct these rows in the file and choose it again. Nothing has been imported.")}</p>
            <div className="max-h-60 overflow-auto card"><table className="table"><thead><tr><th>{tr("Row")}</th><th>{tr("Summary")}</th><th>{tr("Problem")}</th></tr></thead><tbody>{r.errors.map((e) => <tr key={e.line}><td>{e.line}</td><td className="text-xs">{e.summary}</td><td className="text-xs">{e.errors.map((x) => tr.msg(x)).join("; ")}</td></tr>)}</tbody></table></div></>}
        </div>}
        <div className="flex justify-end gap-2"><button className="btn-secondary" onClick={close}>{tr("Cancel")}</button><button className="btn-primary" disabled={busy || !file || !r?.valid || r.errors.length > 0} onClick={() => file && send(file, true)}>{tr("Import")}</button></div>
      </div>
    </Modal>
  </>);
}
