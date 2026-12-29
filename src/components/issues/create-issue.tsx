"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch, issuesChanged } from "@/lib/client";
import { CustomFieldInput, fieldsFor, type FieldDef } from "./custom-fields";
import { useT } from "@/components/i18n";

type Meta = { issueTypes: { id: string; name: string; level: number }[]; members: { id: string; name: string }[]; projects: { id: string; key: string; name: string }[]; sprints: { id: string; name: string }[]; epics: { id: string; key: string; summary: string }[]; customFields: FieldDef[] };

export function CreateIssueModal({ open, onClose, projectId, defaults, onCreated }: { open: boolean; onClose: () => void; projectId?: string; defaults?: Record<string, unknown>; onCreated?: () => void }) {
  const tr = useT();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [f, setF] = useState<Record<string, unknown>>({ priority: "Medium" });
  const [cf, setCf] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const toast = useToast(); const router = useRouter();
  const pid = (f.projectId as string) || projectId || "";
  useEffect(() => {
    if (!open) return;
    apiFetch<Meta>(`/api/meta${pid ? `?projectId=${pid}` : ""}`).then((m) => {
      setMeta(m);
      setF((x) => ({ priority: "Medium", projectId: projectId ?? x.projectId ?? m.projects[0]?.id, typeId: x.typeId ?? m.issueTypes.find((t) => t.name === "Task")?.id, ...defaults, ...x }));
    }).catch(toast.err);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pid]);
  const set = (k: string, v: unknown) => { setF((x) => ({ ...x, [k]: v })); setDirty(true); };
  const typeName = meta?.issueTypes.find((t) => t.id === f.typeId)?.name;
  const extra = fieldsFor(meta?.customFields ?? [], f.typeId as string);
  const submit = async () => {
    setBusy(true);
    try {
      const payload = {
        summary: f.summary, description: f.description || undefined, typeId: f.typeId, priority: f.priority,
        assigneeId: f.assigneeId || null, parentId: f.parentId || null, sprintId: f.sprintId || null,
        storyPoints: f.storyPoints ? Number(f.storyPoints) : null, dueDate: f.dueDate || null,
        labels: f.labels ? String(f.labels).split(",").map((s) => s.trim()).filter(Boolean) : [],
        severity: typeName === "Bug" ? (f.severity || null) : null, isShowStopper: !!f.isShowStopper,
        originalEstimateMin: f.estimateH ? Math.round(Number(f.estimateH) * 60) : null,
        customFields: Object.fromEntries(extra.filter((x) => cf[x.key] != null).map((x) => [x.key, cf[x.key]])),
      };
      const issue = await apiFetch<{ key: string }>(`/api/projects/${pid}/issues`, { method: "POST", json: payload });
      toast.ok(tr("{0} created", issue.key)); setDirty(false); setF({ priority: "Medium", projectId: pid, typeId: f.typeId }); setCf({}); onClose();
      onCreated?.(); issuesChanged(); router.refresh();
    } catch (e) { toast.err(e); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={() => { setDirty(false); onClose(); }} title={tr("Create issue")} wide dirty={dirty}>
      {!meta ? <p className="muted text-sm">{tr("Loading…")}</p> : (
        <form className="grid sm:grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <div><label className="label" htmlFor="ci-p">{tr("Project")}</label>
            <select id="ci-p" className="input" value={pid} onChange={(e) => set("projectId", e.target.value)} disabled={!!projectId} required>
              {meta.projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.key})</option>)}
            </select></div>
          <div><label className="label" htmlFor="ci-t">{tr("Type")}</label>
            <select id="ci-t" className="input" value={(f.typeId as string) ?? ""} onChange={(e) => set("typeId", e.target.value)} required>
              {meta.issueTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="ci-s">{tr("Summary *")}</label><input id="ci-s" className="input" value={(f.summary as string) ?? ""} onChange={(e) => set("summary", e.target.value)} required maxLength={255} /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="ci-d">{tr("Description")}</label><textarea id="ci-d" rows={4} className="input" value={(f.description as string) ?? ""} onChange={(e) => set("description", e.target.value)} /></div>
          <div><label className="label" htmlFor="ci-a">{tr("Assignee")}</label>
            <select id="ci-a" className="input" value={(f.assigneeId as string) ?? ""} onChange={(e) => set("assigneeId", e.target.value)}><option value="">{tr("Unassigned")}</option>{meta.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
          <div><label className="label" htmlFor="ci-pr">{tr("Priority")}</label>
            <select id="ci-pr" className="input" value={f.priority as string} onChange={(e) => set("priority", e.target.value)}>{["Blocker", "Critical", "High", "Medium", "Low"].map((p) => <option value={p} key={p}>{tr(p)}</option>)}</select></div>
          <div><label className="label" htmlFor="ci-e">{tr("Parent (epic)")}</label>
            <select id="ci-e" className="input" value={(f.parentId as string) ?? ""} onChange={(e) => set("parentId", e.target.value)}><option value="">{tr("None")}</option>{meta.epics.map((m) => <option key={m.id} value={m.id}>{m.key} {m.summary}</option>)}</select></div>
          <div><label className="label" htmlFor="ci-sp">{tr("Sprint")}</label>
            <select id="ci-sp" className="input" value={(f.sprintId as string) ?? ""} onChange={(e) => set("sprintId", e.target.value)}><option value="">{tr("Backlog")}</option>{meta.sprints.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
          <div><label className="label" htmlFor="ci-pts">{tr("Story points")}</label><input id="ci-pts" type="number" min={0} step={0.5} className="input" value={(f.storyPoints as string) ?? ""} onChange={(e) => set("storyPoints", e.target.value)} /></div>
          <div><label className="label" htmlFor="ci-est">{tr("Estimate (hours)")}</label><input id="ci-est" type="number" min={0} step={0.5} className="input" value={(f.estimateH as string) ?? ""} onChange={(e) => set("estimateH", e.target.value)} /></div>
          <div><label className="label" htmlFor="ci-due">{tr("Due date")}</label><input id="ci-due" type="date" className="input" value={(f.dueDate as string) ?? ""} onChange={(e) => set("dueDate", e.target.value)} /></div>
          <div><label className="label" htmlFor="ci-l">{tr("Labels (comma separated)")}</label><input id="ci-l" className="input" value={(f.labels as string) ?? ""} onChange={(e) => set("labels", e.target.value)} /></div>
          {typeName === "Bug" && <div><label className="label" htmlFor="ci-sev">{tr("Severity")}</label><select id="ci-sev" className="input" value={(f.severity as string) ?? ""} onChange={(e) => set("severity", e.target.value)}><option value="">—</option>{["S1", "S2", "S3", "S4"].map((s) => <option value={s} key={s}>{tr(s)}</option>)}</select></div>}
          {extra.map((x) => <div key={x.key}><label className="label" htmlFor={`ci-cf-${x.key}`}>{x.name}{x.required && " *"}</label><CustomFieldInput id={`ci-cf-${x.key}`} f={x} value={cf[x.key]} members={meta.members} required live onChange={(v) => { setCf((y) => ({ ...y, [x.key]: v })); setDirty(true); }} /></div>)}
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={!!f.isShowStopper} onChange={(e) => set("isShowStopper", e.target.checked)} />{tr("Show-stopper (blocks release / go-live)")}</label>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2"><button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button><button className="btn-primary" disabled={busy || !f.summary}>{busy ? tr("Creating…") : tr("Create")}</button></div>
        </form>
      )}
    </Modal>
  );
}
