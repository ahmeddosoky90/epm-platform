"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Card, Chip, Empty } from "@/components/ui/bits";
import { Confirm, Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";
import { date } from "@/lib/format";

type Item = { id?: string; name: string; date: string };
/** Runs a change, shows the result and reloads the page data. */
function useAct() {
  const toast = useToast(); const router = useRouter();
  return async (url: string, method: string, json: unknown, msg: string) => { try { await apiFetch(url, { method, json }); toast.ok(msg); router.refresh(); return true; } catch (e) { toast.err(e); return false; } };
}
function ItemForm({ item, title, dateLabel, dateRequired, onClose, onSave }: { item: Item | null; title: string; dateLabel: string; dateRequired: boolean; onClose: () => void; onSave: (i: Item) => Promise<boolean> }) {
  const [f, setF] = useState<Item | null>(null); const v = f ?? item;
  const close = () => { setF(null); onClose(); };
  return <Modal open={!!item} onClose={close} title={title}>{v && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await onSave(v)) close(); }}>
    <div><label className="label" htmlFor="mi-n">Name *</label><input id="mi-n" className="input" required maxLength={60} value={v.name} onChange={(e) => setF({ ...v, name: e.target.value })} /></div>
    <div><label className="label" htmlFor="mi-d">{dateLabel}{dateRequired && " *"}</label><input id="mi-d" type="date" className="input" required={dateRequired} value={v.date} onChange={(e) => setF({ ...v, date: e.target.value })} /></div>
    <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={close}>Cancel</button><button className="btn-primary">Save</button></div>
  </form>}</Modal>;
}

type M = { id: string; name: string; dueDate: string; baselineDate: string | null; completedAt: string | null };
export function MilestonesCard({ projectId, milestones, canEdit }: { projectId: string; milestones: M[]; canEdit: boolean }) {
  const [edit, setEdit] = useState<Item | null>(null); const [del, setDel] = useState<M | null>(null); const [all, setAll] = useState(false); const act = useAct();
  const today = new Date().toISOString().slice(0, 10);
  const open = milestones.filter((m) => !m.completedAt); const shown = all ? milestones : open.slice(0, 7);
  const overdue = open.filter((m) => m.dueDate.slice(0, 10) < today).length;
  return <Card title="Milestones" pad={false} action={<div className="flex gap-2">{milestones.length > shown.length || all ? <button className="text-xs text-accent" onClick={() => setAll(!all)}>{all ? "Show open" : "Show all"}</button> : null}{canEdit && <button className="btn-secondary btn-sm" onClick={() => setEdit({ name: "", date: "" })}><Plus className="h-3.5 w-3.5" />Add</button>}</div>}>
    {overdue > 0 && <div className="px-4 pb-2 text-xs text-[#ff3b30]">{overdue} overdue</div>}
    {!shown.length ? <Empty title={milestones.length ? "All milestones are complete" : "No milestones"} /> : <ul>{shown.map((m) => {
      const slip = m.baselineDate ? Math.round((Date.parse(m.dueDate) - Date.parse(m.baselineDate)) / 86400000) : 0;
      return <li key={m.id} className="px-4 py-2 border-t border-line text-sm flex items-center gap-2">
        {canEdit && <input type="checkbox" aria-label={`Complete ${m.name}`} checked={!!m.completedAt} onChange={(e) => act(`/api/milestones/${m.id}`, "PATCH", { completed: e.target.checked }, e.target.checked ? "Milestone completed" : "Milestone reopened")} />}
        <span className={`flex-1 truncate ${m.completedAt ? "line-through muted" : ""}`}>{m.name}</span>{slip > 0 && <Chip color="#ff9f0a">+{slip}d slip</Chip>}
        <span className={`whitespace-nowrap text-xs ${!m.completedAt && m.dueDate.slice(0, 10) < today ? "text-[#ff3b30]" : "muted"}`}>{date(m.dueDate, "UTC")}</span>
        {canEdit && <><button aria-label={`Edit ${m.name}`} onClick={() => setEdit({ id: m.id, name: m.name, date: m.dueDate.slice(0, 10) })}><Pencil className="h-3.5 w-3.5 muted" /></button><button aria-label={`Delete ${m.name}`} onClick={() => setDel(m)}><Trash2 className="h-3.5 w-3.5 muted" /></button></>}
      </li>; })}</ul>}
    <ItemForm item={edit} title={edit?.id ? "Edit milestone" : "Add milestone"} dateLabel="Due date" dateRequired onClose={() => setEdit(null)} onSave={(i) => act(i.id ? `/api/milestones/${i.id}` : `/api/projects/${projectId}/milestones`, i.id ? "PATCH" : "POST", { name: i.name, dueDate: i.date }, "Milestone saved")} />
    <Confirm open={!!del} danger title="Delete milestone?" body="It is removed from the roadmap and the project. This is recorded in the audit log." onCancel={() => setDel(null)} onConfirm={async () => { const m = del!; setDel(null); await act(`/api/milestones/${m.id}`, "DELETE", undefined, "Milestone deleted"); }} />
  </Card>;
}

type V = { id: string; name: string; releaseDate: string | null; released: boolean; total: number; done: number };
export function VersionsCard({ projectId, versions, canEdit }: { projectId: string; versions: V[]; canEdit: boolean }) {
  const [edit, setEdit] = useState<Item | null>(null); const [del, setDel] = useState<V | null>(null); const act = useAct();
  return <Card title="Versions and releases" pad={false} action={canEdit && <button className="btn-secondary btn-sm" onClick={() => setEdit({ name: "", date: "" })}><Plus className="h-3.5 w-3.5" />Add</button>}>
    {!versions.length ? <Empty title="No versions">Add a version, then set it as the fix version on issues.</Empty> : <ul>{versions.map((v) => <li key={v.id} className="px-4 py-2 border-t border-line text-sm flex items-center gap-2 flex-wrap">
      <span className="font-medium">{v.name}</span><Chip color={v.released ? "#34c759" : "#0a84ff"}>{v.released ? "Released" : "Planned"}</Chip>
      <span className="text-xs muted flex-1">{v.releaseDate ? date(v.releaseDate, "UTC") : "No date"} · {v.done} / {v.total}</span>
      {canEdit && <><button className="btn-secondary btn-sm" onClick={() => act(`/api/versions/${v.id}`, "PATCH", { released: !v.released }, v.released ? "Version reopened" : "Version released")}>{v.released ? "Reopen" : "Release"}</button>
        <button aria-label={`Edit ${v.name}`} onClick={() => setEdit({ id: v.id, name: v.name, date: v.releaseDate?.slice(0, 10) ?? "" })}><Pencil className="h-3.5 w-3.5 muted" /></button><button aria-label={`Delete ${v.name}`} onClick={() => setDel(v)}><Trash2 className="h-3.5 w-3.5 muted" /></button></>}
    </li>)}</ul>}
    <ItemForm item={edit} title={edit?.id ? "Edit version" : "Add version"} dateLabel="Release date" dateRequired={false} onClose={() => setEdit(null)} onSave={(i) => act(i.id ? `/api/versions/${i.id}` : `/api/projects/${projectId}/versions`, i.id ? "PATCH" : "POST", { name: i.name, releaseDate: i.date || null }, "Version saved")} />
    <Confirm open={!!del} danger title="Delete version?" body="Versions that still have issues cannot be deleted." onCancel={() => setDel(null)} onConfirm={async () => { const v = del!; setDel(null); await act(`/api/versions/${v.id}`, "DELETE", undefined, "Version deleted"); }} />
  </Card>;
}
