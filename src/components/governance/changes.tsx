"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { apiFetch } from "@/lib/client";
import { useToast } from "@/components/ui/toast";
import { Modal } from "@/components/ui/modal";
import { Chip, Empty } from "@/components/ui/bits";
import { ApprovalActions } from "./approval-actions";
import { useT } from "@/components/i18n";

/* eslint-disable @typescript-eslint/no-explicit-any */
const C: Record<string, string> = { SUBMITTED: "#0a84ff", APPROVED: "#34c759", REJECTED: "#ff3b30", IMPLEMENTED: "#5856d6", CLOSED: "#8e8e93", DRAFT: "#8e8e93" };
export function ChangeList({ data, canCreate, canManage, canApprove }: { data: any; canCreate: boolean; canManage: boolean; canApprove: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(false); const [f, setF] = useState<Record<string, string>>({ category: "Scope", scheduleImpactDays: "0", financialImpact: "0" });
  const toast = useToast(); const router = useRouter();
  const act = async (id: string, action: string) => { try { await apiFetch(`/api/changes/${id}`, { method: "POST", json: { action } }); toast.ok(action === "implement" ? tr("Change implemented — baseline, end date and budget updated") : tr("Closed")); router.refresh(); } catch (e) { toast.err(e); } };
  return (<div>
    <div className="flex justify-between items-center mb-4"><p className="text-sm muted">{tr("Approved changes update baselines, end date and budget only when implemented by the project manager.")}</p>{canCreate && <button className="btn-primary btn-sm" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{tr("Raise change request")}</button>}</div>
    {data.crs.length === 0 ? <div className="card"><Empty title={tr("No change requests")} /></div> : <div className="space-y-3">{data.crs.map((c: any) => {
      const current = c.approvals.find((a: any) => a.decision === "PENDING" && c.approvals.filter((x: any) => x.step < a.step).every((x: any) => x.decision === "APPROVED"));
      return <div key={c.id} className="card p-4">
        <div className="flex items-center gap-2 flex-wrap"><span className="text-xs muted font-medium">{tr("{0}-CR-{1}", data.project.key, c.number)}</span><h3 className="font-semibold">{c.title}</h3><Chip color={C[c.status]}>{tr(c.status)}</Chip><Chip color="#8e8e93">{tr(c.category)}</Chip>
          <span className="ms-auto text-xs muted">{tr("by {0} · {1}", data.users[c.requesterId], tr.date(c.createdAt))}</span></div>
        {c.description && <p className="text-sm mt-2">{c.description}</p>}
        <div className="grid md:grid-cols-4 gap-3 mt-3 text-sm">
          <div><div className="text-xs muted">{tr("Schedule impact")}</div>{tr("{0} days", c.scheduleImpactDays)}</div><div><div className="text-xs muted">{tr("Financial impact")}</div>{c.financialImpact === null ? "—" : tr.money(c.financialImpact, data.project.currency)}</div>
          <div><div className="text-xs muted">{tr("Resource impact")}</div>{c.resourceImpact || "—"}</div><div><div className="text-xs muted">{tr("Risk impact")}</div>{c.riskImpact || "—"}</div>
        </div>
        {c.justification && <p className="text-xs muted mt-2">{tr("Justification: {0}", c.justification)}</p>}
        <div className="flex items-center gap-3 mt-3 flex-wrap">{c.approvals.map((a: any) => <span key={a.id} className="text-xs flex items-center gap-1"><span className="chip bg-black/5">{a.step}</span><span className="capitalize">{tr(a.approverRole.replace(/_/g, " ").toLowerCase())}</span><Chip color={a.decision === "APPROVED" ? "#34c759" : a.decision === "REJECTED" ? "#ff3b30" : "#8e8e93"}>{tr(a.decision)}</Chip>{a.approver && <span className="muted">{a.approver.name}</span>}</span>)}
          <span className="flex-1" />
          {current && c.status === "SUBMITTED" && canApprove && current.mine && <ApprovalActions approvalId={current.id} />}
          {canManage && c.status === "APPROVED" && <button className="btn-primary btn-sm" onClick={() => act(c.id, tr("implement"))}>{tr("Implement change")}</button>}
          {canManage && ["IMPLEMENTED", "REJECTED"].includes(c.status) && <button className="btn-secondary btn-sm" onClick={() => act(c.id, tr("close"))}>{tr("Close")}</button>}
        </div>
      </div>; })}</div>}
    <Modal open={open} onClose={() => setOpen(false)} title={tr("Raise change request")} wide>
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch(`/api/projects/${data.project.id}/changes`, { method: "POST", json: { ...f, scheduleImpactDays: Number(f.scheduleImpactDays || 0), financialImpact: f.financialImpact || "0" } }); toast.ok(tr("Change request submitted")); setOpen(false); router.refresh(); } catch (x) { toast.err(x); } }}>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Title *")}</span><input className="input" required minLength={3} value={f.title ?? ""} onChange={(e) => setF({ ...f, title: e.target.value })} /></label></div>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Description")}</span><textarea className="input" rows={3} value={f.description ?? ""} onChange={(e) => setF({ ...f, description: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Category")}</span><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{["Scope", "Schedule", "Budget", "Resource", "Quality", "Other"].map((x) => <option value={x} key={x}>{tr(x)}</option>)}</select></label></div>
        <div><label className="block"><span className="label">{tr("Business justification")}</span><input className="input" value={f.justification ?? ""} onChange={(e) => setF({ ...f, justification: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Schedule impact (days)")}</span><input type="number" className="input" value={f.scheduleImpactDays} onChange={(e) => setF({ ...f, scheduleImpactDays: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Financial impact ({0})", data.project.currency)}</span><input className="input" pattern="-?\d+(\.\d{1,2})?" value={f.financialImpact} onChange={(e) => setF({ ...f, financialImpact: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Scope impact")}</span><input className="input" value={f.scopeImpact ?? ""} onChange={(e) => setF({ ...f, scopeImpact: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Resource impact")}</span><input className="input" value={f.resourceImpact ?? ""} onChange={(e) => setF({ ...f, resourceImpact: e.target.value })} /></label></div>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Risk impact")}</span><input className="input" value={f.riskImpact ?? ""} onChange={(e) => setF({ ...f, riskImpact: e.target.value })} /></label></div>
        <p className="sm:col-span-2 text-xs muted">{tr("Approval chain is set automatically: project manager, then finance if there is a cost, then Head of PMO for changes over 500,000 or more than 14 days.")}</p>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancel")}</button><button className="btn-primary">{tr("Submit")}</button></div>
      </form>
    </Modal>
  </div>);
}
