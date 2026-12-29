"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";
import { useT } from "@/components/i18n";
export function NewWorkspace({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useT();
  const [f, setF] = useState({ name: "", currency: "EGP", timezone: "Africa/Cairo" }); const [busy, setBusy] = useState(false); const toast = useToast(); const router = useRouter();
  return <Modal open={open} onClose={onClose} title={tr("New workspace")}><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { const w = await apiFetch<{ id: string }>("/api/workspaces", { method: "POST", json: f }); await apiFetch("/api/auth/workspace", { method: "POST", json: { workspaceId: w.id } }); toast.ok(tr("Workspace created")); setF({ ...f, name: "" }); onClose(); router.push("/"); router.refresh(); } catch (x) { toast.err(x); } finally { setBusy(false); } }}>
    <p className="text-sm muted">{tr("A workspace has its own projects, people, roles and settings. You become its Head of PMO and can then add people under Administration.")}</p>
    <div><label className="label" htmlFor="ws-n">{tr("Name *")}</label><input id="ws-n" className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
    <div className="grid sm:grid-cols-2 gap-3"><div><label className="label" htmlFor="ws-c">{tr("Currency")}</label><input id="ws-c" className="input uppercase" required pattern="[A-Za-z]{3}" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></div>
      <div><label className="label" htmlFor="ws-t">{tr("Time zone")}</label><input id="ws-t" className="input" required value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></div></div>
    <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button><button className="btn-primary" disabled={busy}>{tr("Create")}</button></div>
  </form></Modal>;
}
