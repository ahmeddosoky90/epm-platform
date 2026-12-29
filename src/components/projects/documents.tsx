"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, Download, Trash2, Plus, Pencil, History } from "lucide-react";
import { Modal, Confirm } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch, tooLarge } from "@/lib/client";
import { useT } from "@/components/i18n";

type Version = { id: string; version: number; fileName: string; sizeBytes: number; uploadedById: string; createdAt: string };
type Doc = { id: string; title: string; category: string; status: string; issueKey: string | null; gateStageId: string | null; versions: Version[] };
const STATUS: Record<string, string> = { DRAFT: "#8e8e93", IN_REVIEW: "#ff9f0a", APPROVED: "#34c759" };
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export function DocumentLibrary({ projectKey, docs, gates, users, categories, canUpload, canApprove, canDelete, me, maxMb }: { projectKey: string; docs: Doc[]; gates: { id: string; name: string }[]; users: Record<string, string>; categories: readonly string[]; canUpload: boolean; canApprove: boolean; canDelete: boolean; me: string; maxMb: number }) {
  const tr = useT();
  const [upload, setUpload] = useState<null | { documentId?: string; title?: string }>(null);
  const [hist, setHist] = useState<Doc | null>(null); const [del, setDel] = useState<Doc | null>(null);
  const [filter, setFilter] = useState("");
  const toast = useToast(); const router = useRouter();
  const act = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); toast.ok(msg); router.refresh(); } catch (e) { toast.err(e); } };
  const shown = docs.filter((d) => !filter || d.category === filter);
  const gate = (id: string | null) => gates.find((g) => g.id === id)?.name;
  return (<>
    <div className="flex items-center gap-2 mb-3">
      <select className="input !w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={tr("Category")}><option value="">{tr("All categories")}</option>{categories.map((c) => <option value={c} key={c}>{tr(c)}</option>)}</select>
      <div className="flex-1" />
      {canUpload && <button className="btn-primary" onClick={() => setUpload({})}><Upload className="h-4 w-4" />{tr("Upload document")}</button>}
    </div>
    {!shown.length ? <div className="card p-10 text-center"><div className="font-medium">{tr("No documents yet")}</div><div className="text-sm muted mt-1">{tr("Upload the business case, charter, plans and other controlled documents. Each upload is versioned and every download is audited.")}</div></div> : (
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>{tr("Document")}</th><th>{tr("Category")}</th><th>{tr("Status")}</th><th>{tr("Version")}</th><th>{tr("Evidence for gate")}</th><th>{tr("Updated")}</th><th /></tr></thead>
        <tbody>{shown.map((d) => { const v = d.versions[0]; return (
          <tr key={d.id}>
            <td><div className="font-medium">{d.title}</div><div className="text-[11px] muted">{v?.fileName} · {v ? kb(v.sizeBytes) : ""}{d.issueKey ? ` · ${d.issueKey}` : ""}</div></td>
            <td className="text-xs">{tr(d.category)}</td>
            <td><span className="chip" style={{ color: STATUS[d.status], background: STATUS[d.status] + "1f" }}>{tr(d.status.replace("_", " ").toLowerCase())}</span></td>
            <td className="text-xs">v{v?.version ?? 0}</td>
            <td className="text-xs">{gate(d.gateStageId) ?? "—"}</td>
            <td className="text-xs">{v ? `${new Date(v.createdAt).toLocaleDateString("en-GB")} · ${users[v.uploadedById] ?? ""}` : ""}</td>
            <td><div className="flex gap-1 justify-end flex-wrap">
              <a className="btn-secondary btn-sm !px-2" href={`/api/documents/${d.id}`} aria-label={tr("Download {0}", d.title)} title={tr("Download latest")}><Download className="h-3.5 w-3.5" /></a>
              <button className="btn-secondary btn-sm !px-2" onClick={() => setHist(d)} aria-label={tr("Version history")} title={tr("Version history")}><History className="h-3.5 w-3.5" /></button>
              {canUpload && <button className="btn-secondary btn-sm" onClick={() => setUpload({ documentId: d.id, title: d.title })}>{tr("New version")}</button>}
              {canUpload && d.status === "DRAFT" && <button className="btn-secondary btn-sm" onClick={() => act(() => apiFetch(`/api/documents/${d.id}`, { method: "PATCH", json: { status: "IN_REVIEW" } }), tr("Submitted for review"))}>{tr("Submit")}</button>}
              {canApprove && d.status === "IN_REVIEW" && (v?.uploadedById === me ? <span className="text-[11px] muted self-center" title={tr("Segregation of duties")}>{tr("another approver needed")}</span> : <button className="btn-primary btn-sm" onClick={() => act(() => apiFetch(`/api/documents/${d.id}`, { method: "PATCH", json: { status: "APPROVED" } }), tr("Document approved"))}>{tr("Approve")}</button>)}
              {canApprove && d.status !== "DRAFT" && <button className="btn-ghost btn-sm" onClick={() => act(() => apiFetch(`/api/documents/${d.id}`, { method: "PATCH", json: { status: "DRAFT" } }), tr("Returned to draft"))}>{tr("Return")}</button>}
              {canDelete && d.status !== "APPROVED" && <button className="btn-ghost btn-sm !px-2" onClick={() => setDel(d)} aria-label={tr("Delete")}><Trash2 className="h-3.5 w-3.5" /></button>}
            </div></td>
          </tr>); })}</tbody></table></div>)}

    <UploadModal open={!!upload} target={upload} onClose={() => setUpload(null)} projectKey={projectKey} gates={gates} categories={categories} maxMb={maxMb} onDone={() => { setUpload(null); router.refresh(); }} />
    <Modal open={!!hist} onClose={() => setHist(null)} title={tr("Versions · {0}", hist?.title ?? "")}>
      <ul className="divide-y divide-line text-sm">{hist?.versions.map((v) => <li key={v.id} className="flex items-center justify-between py-2"><span><b>v{v.version}</b> · {v.fileName} · {kb(v.sizeBytes)}<br /><span className="text-xs muted">{new Date(v.createdAt).toLocaleString("en-GB")} · {users[v.uploadedById]}</span></span><a className="btn-secondary btn-sm" href={`/api/documents/${hist.id}?version=${v.version}`}>{tr("Download")}</a></li>)}</ul>
    </Modal>
    <Confirm open={!!del} title={tr("Delete document?")} body={tr("“{0}” and all its versions ({1}) will be removed. This is recorded in the audit log.", del?.title, del?.versions.length)} danger onCancel={() => setDel(null)} onConfirm={() => { const d = del!; setDel(null); act(() => apiFetch(`/api/documents/${d.id}`, { method: "DELETE" }), tr("Document deleted")); }} />
  </>);
}

function UploadModal({ open, target, onClose, projectKey, gates, categories, maxMb, onDone }: { open: boolean; target: { documentId?: string; title?: string } | null; onClose: () => void; projectKey: string; gates: { id: string; name: string }[]; categories: readonly string[]; maxMb: number; onDone: () => void }) {
  const tr = useT();
  const [f, setF] = useState<Record<string, string>>({ category: categories[0] }); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Modal open={open} onClose={onClose} title={target?.documentId ? tr("New version · {0}", target.title) : tr("Upload document")}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); if (!file) return; setBusy(true);
        const fd = new FormData(); fd.set("file", file);
        if (target?.documentId) fd.set("documentId", target.documentId); else for (const [k, v] of Object.entries(f)) if (v) fd.set(k, v);
        try { await apiFetch(`/api/projects/${projectKey}/documents`, { method: "POST", body: fd }); toast.ok(tr("Uploaded")); setFile(null); setF({ category: categories[0] }); onDone(); } catch (x) { toast.err(x); } finally { setBusy(false); }
      }}>
        {!target?.documentId && <>
          <div><label className="block"><span className="label">{tr("Title *")}</span><input className="input" required minLength={2} value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} /></label></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="block"><span className="label">{tr("Category *")}</span><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{categories.map((c) => <option value={c} key={c}>{tr(c)}</option>)}</select></label></div>
            <div><label className="block"><span className="label">{tr("Evidence for gate")}</span><select className="input" value={f.gateStageId ?? ""} onChange={(e) => setF({ ...f, gateStageId: e.target.value })}><option value="">—</option>{gates.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label></div>
          </div>
          <div><label className="block"><span className="label">{tr("Related issue key")}</span><input className="input" placeholder={`${projectKey}-12`} value={f.issueKey ?? ""} onChange={(e) => setF({ ...f, issueKey: e.target.value.toUpperCase() })} /></label></div>
        </>}
        {target?.documentId && <p className="text-sm muted">{tr("An approved document returns to draft when a new version is uploaded, so it is reviewed again.")}</p>}
        <input type="file" className="input" required onChange={(e) => { const x = e.target.files?.[0] ?? null; const big = x && tooLarge(x, maxMb); if (big) { toast.err(big); e.target.value = ""; setFile(null); } else setFile(x); }} aria-label={tr("File")} />
        <p className="text-xs muted">{tr("Max {0} MB. Office, PDF, images, text, CSV, ZIP and MS Project files. Executables are rejected.", maxMb)}</p>
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button><button className="btn-primary" disabled={!file || busy}>{busy ? tr("Uploading…") : tr("Upload")}</button></div>
      </form>
    </Modal>
  );
}

type Req = { id: string; code: string; title: string; description: string | null; objectiveCode: string | null; issueKeys: string[]; testRef: string | null; status: string; linked: { key: string; summary: string; status: { name: string; category: string }; type: { name: string } }[]; coverage: number; gaps: string[] };

export function Traceability({ projectKey, reqs, canEdit, objectives }: { projectKey: string; reqs: Req[]; canEdit: boolean; objectives: string[] }) {
  const tr = useT();
  const [edit, setEdit] = useState<Partial<Req> | null>(null);
  const toast = useToast(); const router = useRouter();
  return (<>
    <div className="flex items-center justify-between mb-3"><h2 className="font-semibold">{tr("Requirements traceability")}</h2>{canEdit && <button className="btn-secondary btn-sm" onClick={() => setEdit({ status: "DRAFT", issueKeys: [] })}><Plus className="h-3.5 w-3.5" />{tr("Requirement")}</button>}</div>
    {!reqs.length ? <div className="card p-8 text-center text-sm muted">{tr("No requirements recorded. Link each requirement to an objective, delivery items and a test to see coverage gaps.")}</div> : (
      <div className="card overflow-x-auto"><table className="table">
        <thead><tr><th>{tr("Req")}</th><th>{tr("Objective")}</th><th>{tr("Delivery items")}</th><th>{tr("Test")}</th><th>{tr("Status")}</th><th>{tr("Done")}</th><th>{tr("Gaps")}</th><th /></tr></thead>
        <tbody>{reqs.map((r) => <tr key={r.id}>
          <td><b>{r.code}</b> <span className="text-sm">{r.title}</span></td>
          <td className="text-xs">{r.objectiveCode ?? "—"}</td>
          <td className="text-xs"><div className="flex flex-wrap gap-1">{r.linked.map((i) => <a key={i.key} href={`/issues/${i.key}`} className="chip !text-[10px]" title={`${i.type.name}: ${i.summary} · ${i.status.name}`} style={i.status.category === "DONE" ? { color: "#34c759" } : undefined}>{i.key}</a>)}</div></td>
          <td className="text-xs">{r.testRef ?? "—"}</td><td className="text-xs">{tr(r.status)}</td>
          <td className="text-xs">{r.coverage}%</td>
          <td className="text-xs" style={{ color: r.gaps.length ? "#ff9f0a" : "#34c759" }}>{r.gaps.join(", ") || tr("Covered")}</td>
          <td>{canEdit && <button className="btn-ghost btn-sm !px-1.5" aria-label={tr("Edit {0}", r.code)} onClick={() => setEdit(r)}><Pencil className="h-3.5 w-3.5" /></button>}</td>
        </tr>)}</tbody></table></div>)}
    <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? tr("Edit {0}", edit.code) : tr("New requirement")}>
      {edit && <form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => {
        e.preventDefault();
        const json = { code: edit.code, title: edit.title, description: edit.description ?? undefined, objectiveCode: edit.objectiveCode || null, issueKeys: edit.issueKeys ?? [], testRef: edit.testRef || null, status: edit.status };
        try { await apiFetch(`/api/projects/${projectKey}/requirements${edit.id ? `?id=${edit.id}` : ""}`, { method: edit.id ? "PATCH" : "POST", json }); toast.ok(tr("Saved")); setEdit(null); router.refresh(); } catch (x) { toast.err(x); }
      }}>
        <div><label className="block"><span className="label">{tr("Code *")}</span><input className="input" required value={edit.code ?? ""} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} placeholder="REQ-01" /></label></div>
        <div><label className="block"><span className="label">{tr("Status")}</span><select className="input" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>{["DRAFT", "APPROVED", "IMPLEMENTED", "VERIFIED", "REJECTED"].map((s) => <option value={s} key={s}>{tr(s)}</option>)}</select></label></div>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Title *")}</span><input className="input" required value={edit.title ?? ""} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Objective")}</span><select className="input" value={edit.objectiveCode ?? ""} onChange={(e) => setEdit({ ...edit, objectiveCode: e.target.value })}><option value="">—</option>{objectives.map((o) => <option value={o} key={o}>{tr(o)}</option>)}</select></label></div>
        <div><label className="block"><span className="label">{tr("Test reference")}</span><input className="input" value={edit.testRef ?? ""} onChange={(e) => setEdit({ ...edit, testRef: e.target.value })} /></label></div>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Linked issue keys (comma separated)")}</span><input className="input" value={(edit.issueKeys ?? []).join(", ")} onChange={(e) => setEdit({ ...edit, issueKeys: e.target.value.toUpperCase().split(",").map((s) => s.trim()).filter(Boolean) })} placeholder={`${projectKey}-1, ${projectKey}-2`} /></label></div>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setEdit(null)}>{tr("Cancel")}</button><button className="btn-primary">{tr("Save")}</button></div>
      </form>}
    </Modal>
  </>);
}
