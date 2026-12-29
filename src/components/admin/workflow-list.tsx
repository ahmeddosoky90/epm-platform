"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Confirm, Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";

export function NewWorkflow({ workflows }: { workflows: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false); const [f, setF] = useState({ name: "", copyFrom: workflows[0]?.id ?? "" }); const toast = useToast(); const router = useRouter();
  return <><button className="btn-primary btn-sm" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />New workflow</button>
    <Modal open={open} onClose={() => setOpen(false)} title="New workflow"><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { const w = await apiFetch<{ id: string }>("/api/admin/workflows", { method: "POST", json: { name: f.name, copyFrom: f.copyFrom || null } }); toast.ok("Workflow created"); router.push(`/admin/workflows/${w.id}`); } catch (x) { toast.err(x); } }}>
      <div><label className="label" htmlFor="nw-n">Name *</label><input id="nw-n" className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div><label className="label" htmlFor="nw-c">Start from</label><select id="nw-c" className="input" value={f.copyFrom} onChange={(e) => setF({ ...f, copyFrom: e.target.value })}><option value="">A simple workflow: To Do, In Progress, Done</option>{workflows.map((w) => <option key={w.id} value={w.id}>{`Copy of ${w.name}`}</option>)}</select></div>
      <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary">Create</button></div>
    </form></Modal></>;
}

export function WorkflowActions({ id, isDefault, projects, others }: { id: string; isDefault: boolean; projects: number; others: { id: string; key: string; name: string }[] }) {
  const [assign, setAssign] = useState(false); const [del, setDel] = useState(false); const [p, setP] = useState(""); const [busy, setBusy] = useState(false); const toast = useToast(); const router = useRouter();
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); router.refresh(); } catch (e) { toast.err(e); } finally { setBusy(false); } };
  return <div className="flex gap-2 flex-wrap">
    <button className="btn-secondary btn-sm" disabled={!others.length} onClick={() => setAssign(true)}>Assign to a project</button>
    {!isDefault && <button className="btn-secondary btn-sm" disabled={busy} onClick={() => run(async () => { await apiFetch(`/api/admin/workflows/${id}`, { method: "PATCH", json: { op: "setDefault" } }); toast.ok("New projects will use this workflow"); })}>Make default</button>}
    {!isDefault && !projects && <button className="btn-ghost btn-sm" onClick={() => setDel(true)}>Delete workflow</button>}
    <Modal open={assign} onClose={() => setAssign(false)} title="Assign to a project"><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await apiFetch<{ moved: number }>(`/api/admin/workflows/${id}/assign`, { method: "POST", json: { projectId: p } }); toast.ok(`Workflow assigned. ${r.moved} issues updated.`); setAssign(false); setP(""); }); }}>
      <div><label className="label" htmlFor="aw-p">Project</label><select id="aw-p" className="input" required value={p} onChange={(e) => setP(e.target.value)}><option value="">Choose…</option>{others.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.key})</option>)}</select></div>
      <p className="text-xs muted">Issues keep their status when the new workflow has one with the same name. Other issues move to the first status of the same category, and the project boards are updated.</p>
      <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setAssign(false)}>Cancel</button><button className="btn-primary" disabled={busy || !p}>Assign</button></div>
    </form></Modal>
    <Confirm open={del} danger title="Delete workflow?" body="The workflow, its statuses and its transitions are removed. This cannot be undone." onCancel={() => setDel(false)} onConfirm={() => run(async () => { await apiFetch(`/api/admin/workflows/${id}`, { method: "DELETE" }); toast.ok("Workflow deleted"); router.push("/admin/workflows"); })} />
  </div>;
}
