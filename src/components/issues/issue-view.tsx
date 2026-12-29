"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Copy, Trash2, ArrowRightLeft, Paperclip, Link2, Clock, Plus, RotateCcw, Check, X } from "lucide-react";
import { apiFetch } from "@/lib/client";
import { useToast } from "@/components/ui/toast";
import { Modal, Confirm } from "@/components/ui/modal";
import { Avatar, Chip, Priority, Empty } from "@/components/ui/bits";
import { CreateIssueModal } from "./create-issue";
import { CustomFieldInput, fieldsFor } from "./custom-fields";
import { tooLarge } from "@/lib/client";
import { useT } from "@/components/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function IssueView({ data }: { data: any }) {
  const tr = useT();
  const { issue, transitions, historyUsers, members, types, sprints, versions, projects, customFields, maxMb, me, perms, tz } = data;
  const toast = useToast(); const router = useRouter();
  const [tab, setTab] = useState<"comments" | "history" | "worklog">("comments");
  const [comment, setComment] = useState(""); const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<null | "link" | "log" | "move" | "delete" | "sub">(null);
  const [editC, setEditC] = useState<{ id: string; body: string } | null>(null); const [delC, setDelC] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null); const [draft, setDraft] = useState<string>("");
  const watching = issue.watchers.some((w: any) => w.userId === me);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); try { const r = await fn(); if (ok) toast.ok(ok); router.refresh(); return r; } catch (e) { toast.err(e); } finally { setBusy(false); } };
  const patch = (json: Record<string, unknown>) => run(() => apiFetch(`/api/issues/${issue.key}`, { method: "PATCH", json }), tr("Saved"));
  const deleted = !!issue.deletedAt;
  const ro = !perms.edit || deleted;

  const Field = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="grid grid-cols-[110px_1fr] items-center gap-2 py-1.5"><span className="text-xs muted">{tr(label)}</span><span className="block text-sm min-w-0">{children}</span></label>;
  const Sel = ({ value, onChange, options, empty }: { value: string | null; onChange: (v: string | null) => void; options: { v: string; l: string }[]; empty?: string }) =>
    <select disabled={ro} className="input !h-8" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>{empty !== undefined && <option value="">{tr(empty)}</option>}{options.map((o) => <option key={o.v} value={o.v}>{tr(o.l)}</option>)}</select>;

  return (
    <div>
      <nav className="text-xs muted mb-2 flex gap-1.5"><Link href="/projects" className="hover:text-ink-1">{tr("Projects")}</Link>/<Link href={`/projects/${issue.project.key}`} className="hover:text-ink-1">{issue.project.name}</Link>/{issue.parent && <><Link href={`/issues/${issue.parent.key}`} className="hover:text-ink-1">{issue.parent.key}</Link>/</>}<span>{issue.key}</span></nav>
      {deleted && <div className="card p-3 mb-4 flex items-center gap-3 border-[#ff9f0a]/50 bg-[#ff9f0a]/10 text-sm">{tr("This issue was deleted. Its key is kept and will never be reused.")}{perms.del && <button className="btn-secondary btn-sm ms-auto" onClick={() => run(() => apiFetch(`/api/issues/${issue.key}/restore`, { method: "POST" }), tr("Restored"))}><RotateCcw className="h-3.5 w-3.5" />{tr("Restore")}</button>}</div>}
      <div className="grid lg:grid-cols-[1fr_340px] gap-6">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-2"><Chip color={issue.type.color}>{tr(issue.type.name)}</Chip><span className="text-sm muted font-medium">{issue.key}</span>{issue.isShowStopper && <Chip color="#ff3b30" solid>{tr("SHOW-STOPPER")}</Chip>}</div>
          {editing === "summary" ? (
            <form onSubmit={(e) => { e.preventDefault(); patch({ summary: draft }); setEditing(null); }} className="flex gap-2 mb-4"><input autoFocus className="input !h-11 text-xl font-semibold" value={draft} onChange={(e) => setDraft(e.target.value)} /><button className="btn-primary !px-3"><Check className="h-4 w-4" /></button><button type="button" className="btn-secondary !px-3" onClick={() => setEditing(null)}><X className="h-4 w-4" /></button></form>
          ) : <h1 className={`h1 mb-4 ${ro ? "" : "cursor-text hover:bg-black/5 rounded-lg -mx-2 px-2"}`} onClick={() => { if (!ro) { setEditing("summary"); setDraft(issue.summary); } }}>{issue.summary}</h1>}
          <div className="flex flex-wrap gap-2 mb-6">
            {perms.transition && !deleted && transitions.map((t: any) => <button key={t.id} disabled={busy} className="btn-secondary btn-sm" onClick={() => run(() => apiFetch(`/api/issues/${issue.key}/transitions`, { method: "POST", json: { transitionId: t.id } }), tr("Moved to {0}", tr(t.toStatus.name)))}>{tr(t.name)} {tr.lang === "ar" ? "←" : "→"} {tr(t.toStatus.name)}</button>)}
            <span className="flex-1" />
            {perms.comment && <button className="btn-secondary btn-sm" onClick={() => setModal("log")}><Clock className="h-3.5 w-3.5" />{tr("Log work")}</button>}
            {!ro && <button className="btn-secondary btn-sm" onClick={() => setModal("link")}><Link2 className="h-3.5 w-3.5" />{tr("Link")}</button>}
            {!ro && <label className="btn-secondary btn-sm cursor-pointer"><Paperclip className="h-3.5 w-3.5" />{tr("Attach")}<input type="file" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const big = tooLarge(f, maxMb); if (big) { toast.err(big); e.target.value = ""; return; } const fd = new FormData(); fd.append("file", f); await run(() => apiFetch(`/api/issues/${issue.key}/attachments`, { method: "POST", body: fd }), tr("Attached")); e.target.value = ""; }} /></label>}
            <button className="btn-secondary btn-sm" onClick={() => run(() => apiFetch(`/api/issues/${issue.key}/watch`, { method: "POST" }))}>{watching ? <><EyeOff className="h-3.5 w-3.5" />{tr("Unwatch")}</> : <><Eye className="h-3.5 w-3.5" />{tr("Watch")}</>}</button>
            {!ro && <button className="btn-secondary btn-sm" onClick={async () => { const c: any = await run(() => apiFetch(`/api/issues/${issue.key}/clone`, { method: "POST" }), tr("Cloned")); if (c?.key) router.push(`/issues/${c.key}`); }}><Copy className="h-3.5 w-3.5" />{tr("Clone")}</button>}
            {!ro && <button className="btn-secondary btn-sm" onClick={() => setModal("move")}><ArrowRightLeft className="h-3.5 w-3.5" />{tr("Move")}</button>}
            {perms.del && !deleted && <button className="btn-secondary btn-sm text-[#ff3b30]" onClick={() => setModal("delete")}><Trash2 className="h-3.5 w-3.5" />{tr("Delete")}</button>}
          </div>

          <section className="mb-6"><h2 className="text-sm font-semibold mb-2">{tr("Description")}</h2>
            {editing === "description" ? <div><textarea autoFocus rows={8} className="input" value={draft} onChange={(e) => setDraft(e.target.value)} /><div className="flex gap-2 mt-2"><button className="btn-primary btn-sm" onClick={() => { patch({ description: draft }); setEditing(null); }}>{tr("Save")}</button><button className="btn-secondary btn-sm" onClick={() => setEditing(null)}>{tr("Cancel")}</button></div></div>
              : <div className={`text-sm whitespace-pre-wrap rounded-lg p-3 -mx-3 ${ro ? "" : "cursor-text hover:bg-black/5"}`} onClick={() => { if (!ro) { setEditing("description"); setDraft(issue.description ?? ""); } }}>{issue.description || <span className="muted">{tr("Add a description…")}</span>}</div>}
          </section>

          <section className="mb-6"><div className="flex items-center justify-between mb-2"><h2 className="text-sm font-semibold">{tr("Child issues (")}{issue.children.length})</h2>{!ro && <button className="btn-ghost btn-sm" onClick={() => setModal("sub")}><Plus className="h-3.5 w-3.5" />{tr("Add child")}</button>}</div>
            {issue.children.length > 0 && <div className="card">{issue.children.map((c: any) => <div key={c.id} className="flex items-center gap-2 px-3 py-2 border-b border-line last:border-0 text-sm"><Chip color={c.type.color}>{tr(c.type.name)}</Chip><Link href={`/issues/${c.key}`} className="text-accent">{c.key}</Link><span className="flex-1 truncate">{c.summary}</span><span className="text-xs muted">{c.assignee?.name}</span><Chip color={c.status.color}>{tr(c.status.name)}</Chip></div>)}</div>}
          </section>

          {(issue.linksOut.length > 0 || issue.linksIn.length > 0) && <section className="mb-6"><h2 className="text-sm font-semibold mb-2">{tr("Linked issues")}</h2><div className="card">
            {[...issue.linksOut.map((l: any) => ({ id: l.id, label: { BLOCKS: "blocks", RELATES: "relates to", DUPLICATES: "duplicates", DEPENDS_ON: "depends on" }[l.type as string], other: l.target })),
              ...issue.linksIn.map((l: any) => ({ id: l.id, label: { BLOCKS: "is blocked by", RELATES: "relates to", DUPLICATES: "is duplicated by", DEPENDS_ON: "is required by" }[l.type as string], other: l.source }))].map((l) =>
              <div key={l.id} className="flex items-center gap-2 px-3 py-2 border-b border-line last:border-0 text-sm"><span className="muted text-xs w-28">{tr(l.label)}</span><Link href={`/issues/${l.other.key}`} className="text-accent">{l.other.key}</Link><span className="flex-1 truncate">{l.other.summary}</span><Chip color={l.other.status.color}>{tr(l.other.status.name)}</Chip>{!ro && <button aria-label={tr("Remove link")} onClick={() => run(() => apiFetch(`/api/issues/${issue.key}/links?linkId=${l.id}`, { method: "DELETE" }), tr("Link removed"))}><X className="h-3.5 w-3.5 muted" /></button>}</div>)}
          </div></section>}

          {issue.attachments.length > 0 && <section className="mb-6"><h2 className="text-sm font-semibold mb-2">{tr("Attachments")}</h2><div className="flex flex-wrap gap-2">{issue.attachments.map((a: any) => <a key={a.id} className="card px-3 py-2 text-sm hover:border-accent" href={`/api/issues/${issue.key}/attachments?attachmentId=${a.id}`}><Paperclip className="inline h-3.5 w-3.5 me-1" />{a.fileName} <span className="muted text-xs">{tr("{0} KB", Math.ceil(a.sizeBytes / 1024))}</span></a>)}</div></section>}

          <div className="inline-flex gap-1 p-1 rounded-full bg-black/[0.05] mb-3">{(["comments", "history", "worklog"] as const).map((t) => <button key={t} className={`tab ${tab === t ? "tab-active" : ""}`} onClick={() => setTab(t)}>{t === "comments" ? tr("Comments ({0})", issue.comments.length) : t === "history" ? tr("History") : tr("Work log ({0})", issue.workLogs.length)}</button>)}</div>
          {tab === "comments" && <div className="space-y-3">
            {issue.comments.map((c: any) => <div key={c.id} className="flex gap-3"><Avatar name={c.author.name} src={c.author.avatarUrl} size={28} /><div className="flex-1 min-w-0"><div className="text-xs flex items-center gap-2"><span className="font-medium">{c.author.name}</span> <span className="muted">{tr.dateTime(c.createdAt, tz)}</span>
              {perms.comment && !deleted && c.author.id === me && editC?.id !== c.id && <button className="text-accent" onClick={() => setEditC({ id: c.id, body: c.body })}>{tr("Edit")}</button>}
              {perms.comment && !deleted && (c.author.id === me || perms.del) && <button className="text-[#ff3b30]" onClick={() => setDelC(c.id)}>{tr("Delete")}</button>}</div>
              {editC?.id === c.id ? <form className="mt-1 space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => apiFetch(`/api/issues/${issue.key}/comments/${c.id}`, { method: "PATCH", json: { body: editC!.body } }), tr("Comment updated"))) setEditC(null); }}><textarea className="input" rows={3} required aria-label={tr("Edit comment")} value={editC!.body} onChange={(e) => setEditC({ id: c.id, body: e.target.value })} /><div className="flex gap-2"><button className="btn-primary btn-sm" disabled={busy}>{tr("Save")}</button><button type="button" className="btn-secondary btn-sm" onClick={() => setEditC(null)}>{tr("Cancel")}</button></div></form>
                : <div className="text-sm whitespace-pre-wrap break-words mt-0.5">{c.body}</div>}</div></div>)}
            {perms.comment && !deleted && <form className="flex gap-3" onSubmit={async (e) => { e.preventDefault(); if (!comment.trim()) return; await run(() => apiFetch(`/api/issues/${issue.key}/comments`, { method: "POST", json: { body: comment } }), tr("Comment added")); setComment(""); }}>
              <textarea className="input" rows={2} placeholder={tr("Add a comment… use @firstname.lastname to mention")} aria-label={tr("Add a comment")} value={comment} onChange={(e) => setComment(e.target.value)} /><button className="btn-primary self-end" disabled={busy || !comment.trim()}>{tr("Comment")}</button></form>}
          </div>}
          {tab === "history" && <ul className="space-y-2">{issue.history.map((h: any) => <li key={h.id} className="text-xs flex gap-2"><span className="muted w-32 shrink-0">{tr.dateTime(h.createdAt, tz)}</span><span><span className="font-medium">{historyUsers[h.userId] ?? tr("System")}</span> {h.field === "created" ? tr("created the issue") : <>{tr("changed ")}<b>{tr(h.field)}</b>{h.fromValue != null && <>{tr(" from ")}<span className="line-through muted">{h.field === "status" ? tr(h.fromValue) : h.fromValue}</span></>}{h.toValue != null && <>{tr(" to ")}<span>{h.field === "status" ? tr(h.toValue) : h.toValue}</span></>}</>}</span></li>)}</ul>}
          {tab === "worklog" && (issue.workLogs.length === 0 ? <Empty title={tr("No work logged")} /> : <table className="table card"><thead><tr><th>{tr("Date")}</th><th>{tr("Who")}</th><th>{tr("Time")}</th><th>{tr("Note")}</th></tr></thead><tbody>{issue.workLogs.map((w: any) => <tr key={w.id}><td>{tr.date(w.workDate, tz)}</td><td>{w.user.name}</td><td>{tr.minutes(w.minutes)}</td><td className="muted">{w.note}</td></tr>)}</tbody></table>)}
        </div>

        <aside className="space-y-4">
          <div className="card p-4">
            <div className="flex items-center justify-between mb-3"><Chip color={issue.status.color}>{tr(issue.status.name)}</Chip>{issue.resolution && <span className="text-xs muted">{tr("Resolution: {0}", tr(issue.resolution))}</span>}</div>
            <Field label={tr("Assignee")}><span className="flex gap-2 items-center"><Sel value={issue.assigneeId} empty="Unassigned" options={members.map((m: any) => ({ v: m.id, l: m.name }))} onChange={(v) => patch({ assigneeId: v })} />{!ro && issue.assigneeId !== me && <button className="text-xs text-accent whitespace-nowrap" onClick={() => patch({ assigneeId: me })}>{tr("Me")}</button>}</span></Field>
            <Field label={tr("Reporter")}>{issue.reporter.name}</Field>
            <Field label={tr("Priority")}><Sel value={issue.priority} options={["Blocker", "Critical", "High", "Medium", "Low"].map((p) => ({ v: p, l: p }))} onChange={(v) => patch({ priority: v })} /></Field>
            <Field label={tr("Type")}><Sel value={issue.typeId} options={types.map((t: any) => ({ v: t.id, l: t.name }))} onChange={(v) => patch({ typeId: v })} /></Field>
            {issue.type.name === "Bug" && <Field label={tr("Severity")}><Sel value={issue.severity} empty="—" options={["S1", "S2", "S3", "S4"].map((p) => ({ v: p, l: p }))} onChange={(v) => patch({ severity: v })} /></Field>}
            <Field label={tr("Show-stopper")}><input type="checkbox" disabled={ro} checked={issue.isShowStopper} onChange={(e) => patch({ isShowStopper: e.target.checked })} /></Field>
            <Field label={tr("Sprint")}><Sel value={issue.sprintId} empty="Backlog" options={[...sprints.map((s: any) => ({ v: s.id, l: s.name })), ...(issue.sprint && !sprints.find((s: any) => s.id === issue.sprintId) ? [{ v: issue.sprintId, l: issue.sprint.name }] : [])]} onChange={(v) => patch({ sprintId: v })} /></Field>
            <Field label={tr("Fix version")}><Sel value={issue.fixVersionId} empty="None" options={versions.map((s: any) => ({ v: s.id, l: s.name }))} onChange={(v) => patch({ fixVersionId: v })} /></Field>
            <Field label={tr("Story points")}><input disabled={ro} type="number" min={0} step={0.5} className="input !h-8" defaultValue={issue.storyPoints ?? ""} onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (String(v) !== String(issue.storyPoints)) patch({ storyPoints: v }); }} /></Field>
            <Field label={tr("Due date")}><input disabled={ro} type="date" className="input !h-8" defaultValue={issue.dueDate?.slice(0, 10) ?? ""} onChange={(e) => patch({ dueDate: e.target.value || null })} /></Field>
            <Field label={tr("Start date")}><input disabled={ro} type="date" className="input !h-8" defaultValue={issue.startDate?.slice(0, 10) ?? ""} onChange={(e) => patch({ startDate: e.target.value || null })} /></Field>
            <Field label={tr("Labels")}><input disabled={ro} className="input !h-8" defaultValue={issue.labels.join(", ")} onBlur={(e) => { const v = e.target.value.split(",").map((s) => s.trim()).filter(Boolean); if (v.join() !== issue.labels.join()) patch({ labels: v }); }} /></Field>
            <Field label={tr("Components")}><input disabled={ro} className="input !h-8" defaultValue={issue.components.join(", ")} onBlur={(e) => { const v = e.target.value.split(",").map((s) => s.trim()).filter(Boolean); if (v.join() !== issue.components.join()) patch({ components: v }); }} /></Field>
            {fieldsFor(customFields, issue.typeId).map((f) => <Field key={f.key} label={`${f.name}${f.required ? " *" : ""}`}><CustomFieldInput id={`cf-${f.key}`} f={f} value={issue.customFields?.[f.key]} members={members} disabled={ro} onChange={(v) => patch({ customFields: { [f.key]: v } })} /></Field>)}
          </div>
          <div className="card p-4 text-sm space-y-2">
            <div className="flex justify-between"><span className="muted text-xs">{tr("Original estimate")}</span>{tr.minutes(issue.originalEstimateMin)}</div>
            <div className="flex justify-between"><span className="muted text-xs">{tr("Remaining")}</span>{tr.minutes(issue.remainingEstimateMin)}</div>
            <div className="flex justify-between"><span className="muted text-xs">{tr("Logged")}</span>{tr.minutes(issue.timeSpentMin)}</div>
            {issue.originalEstimateMin > 0 && <div className="h-1.5 rounded-full bg-black/5 overflow-hidden"><div className="h-full bg-accent" style={{ width: `${Math.min(100, (issue.timeSpentMin / issue.originalEstimateMin) * 100)}%` }} /></div>}
          </div>
          <div className="card p-4 text-xs space-y-1.5 muted">
            <div>{tr("Created {0} ({1})", tr.dateTime(issue.createdAt, tz), tr.ago(issue.createdAt))}</div><div>{tr("Updated {0}", tr.dateTime(issue.updatedAt, tz))}</div>
            {issue.resolvedAt && <div>{tr("Resolved {0}", tr.dateTime(issue.resolvedAt, tz))}</div>}
            <div>{tr("Watchers: ")}{issue.watchers.map((w: any) => w.user.name).join(", ") || "none"}</div>
            {perms.transition && issue.assigneeId !== me && <div className="pt-2 flex gap-2"><button className="btn-secondary btn-sm" onClick={() => run(() => apiFetch(`/api/issues/${issue.key}/review`, { method: "POST", json: { decision: "APPROVED" } }), tr("Review approved"))}>{tr("Approve review")}</button><button className="btn-secondary btn-sm" onClick={() => run(() => apiFetch(`/api/issues/${issue.key}/review`, { method: "POST", json: { decision: "CHANGES_REQUESTED" } }), tr("Changes requested"))}>{tr("Request changes")}</button></div>}
          </div>
        </aside>
      </div>

      <LinkModal open={modal === "link"} onClose={() => setModal(null)} issueKey={issue.key} onDone={() => router.refresh()} />
      <LogModal open={modal === "log"} onClose={() => setModal(null)} issueKey={issue.key} onDone={() => router.refresh()} />
      <Modal open={modal === "move"} onClose={() => setModal(null)} title={tr("Move {0}", issue.key)}>
        <form onSubmit={async (e) => { e.preventDefault(); const k = new FormData(e.currentTarget).get("p") as string; const r: any = await run(() => apiFetch(`/api/issues/${issue.key}/move`, { method: "POST", json: { projectKey: k } }), tr("Moved")); if (r?.key) router.push(`/issues/${r.key}`); setModal(null); }}>
          <p className="text-sm muted mb-3">{tr("The issue gets a new key in the target project. The old key stays in its history and is never reused.")}</p>
          <select name="p" aria-label={tr("Target project")} className="input mb-4">{projects.filter((p: any) => p.key !== issue.project.key).map((p: any) => <option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}</select>
          <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setModal(null)}>{tr("Cancel")}</button><button className="btn-primary">{tr("Move")}</button></div>
        </form>
      </Modal>
      <Confirm open={!!delC} danger title={tr("Delete comment?")} body={tr("The comment is removed from the issue. This is recorded in the audit log.")} busy={busy} onCancel={() => setDelC(null)} onConfirm={async () => { await run(() => apiFetch(`/api/issues/${issue.key}/comments/${delC}`, { method: "DELETE" }), tr("Comment deleted")); setDelC(null); }} />
      <Confirm open={modal === "delete"} danger title={tr("Delete {0}?", issue.key)} body={tr("The issue is soft-deleted: it disappears from boards and searches but can be restored by authorised users. Its key is never reused.")} onCancel={() => setModal(null)} busy={busy}
        onConfirm={async () => { await run(() => apiFetch(`/api/issues/${issue.key}`, { method: "DELETE" }), tr("Deleted")); setModal(null); }} />
      <CreateIssueModal open={modal === "sub"} onClose={() => setModal(null)} projectId={issue.projectId} defaults={{ parentId: issue.id, typeId: types.find((t: any) => t.name === (issue.type.level >= 3 ? "Story" : "Subtask"))?.id }} />
    </div>
  );
}

function LinkModal({ open, onClose, issueKey, onDone }: { open: boolean; onClose: () => void; issueKey: string; onDone: () => void }) {
  const tr = useT();
  const [type, setType] = useState("BLOCKS|outward"); const [target, setTarget] = useState(""); const toast = useToast();
  return <Modal open={open} onClose={onClose} title={tr("Link issue")}><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); const [t, d] = type.split("|"); try { await apiFetch(`/api/issues/${issueKey}/links`, { method: "POST", json: { targetKey: target.trim(), type: t, direction: d } }); toast.ok(tr("Linked")); onClose(); onDone(); } catch (x) { toast.err(x); } }}>
    <select aria-label={tr("Link type")} className="input" value={type} onChange={(e) => setType(e.target.value)}>
      <option value="BLOCKS|outward">{tr("blocks")}</option><option value="BLOCKS|inward">{tr("is blocked by")}</option><option value="RELATES|outward">{tr("relates to")}</option>
      <option value="DUPLICATES|outward">{tr("duplicates")}</option><option value="DUPLICATES|inward">{tr("is duplicated by")}</option><option value="DEPENDS_ON|outward">{tr("depends on")}</option><option value="DEPENDS_ON|inward">{tr("is required by")}</option>
    </select>
    <input className="input" placeholder={tr("Issue key, e.g. MBM-12")} aria-label={tr("Issue key")} value={target} onChange={(e) => setTarget(e.target.value)} required />
    <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button><button className="btn-primary">{tr("Link")}</button></div>
  </form></Modal>;
}

function LogModal({ open, onClose, issueKey, onDone }: { open: boolean; onClose: () => void; issueKey: string; onDone: () => void }) {
  const tr = useT();
  const [h, setH] = useState("1"); const [d, setD] = useState(new Date().toISOString().slice(0, 10)); const [note, setNote] = useState(""); const toast = useToast();
  return <Modal open={open} onClose={onClose} title={tr("Log work")}><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch(`/api/issues/${issueKey}/worklogs`, { method: "POST", json: { minutes: Math.round(Number(h) * 60), workDate: d, note: note || undefined } }); toast.ok(tr("Work logged")); onClose(); onDone(); } catch (x) { toast.err(x); } }}>
    <div className="grid sm:grid-cols-2 gap-3"><div><label className="block"><span className="label">{tr("Hours")}</span><input className="input" type="number" min={0.25} step={0.25} value={h} onChange={(e) => setH(e.target.value)} /></label></div><div><label className="block"><span className="label">{tr("Date")}</span><input className="input" type="date" value={d} onChange={(e) => setD(e.target.value)} /></label></div></div>
    <div><label className="block"><span className="label">{tr("Note")}</span><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label></div>
    <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button><button className="btn-primary">{tr("Log")}</button></div>
  </form></Modal>;
}
