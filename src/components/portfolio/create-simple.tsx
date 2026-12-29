"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";
import { useT } from "@/components/i18n";
export function CreateSimple({ kind }: { kind: "portfolio" | "program" }) {
  const tr = useT();
  const [open, setOpen] = useState(false); const [f, setF] = useState<Record<string, string>>({}); const [pfs, setPfs] = useState<{ id: string; name: string }[]>([]);
  const toast = useToast(); const router = useRouter();
  useEffect(() => { if (open && kind === "program") apiFetch<{ id: string; name: string }[]>("/api/portfolios").then(setPfs).catch(toast.err); }, [open, kind, toast]);
  return (<>
    <button className="btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{tr(kind === "portfolio" ? "New portfolio" : "New program")}</button>
    <Modal open={open} onClose={() => setOpen(false)} title={tr(kind === "portfolio" ? "New portfolio" : "New program")}>
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch(`/api/${kind}s`, { method: "POST", json: { ...f, portfolioId: f.portfolioId || null } }); toast.ok(tr(kind === "portfolio" ? "Portfolio created" : "Program created")); setOpen(false); setF({}); router.refresh(); } catch (x) { toast.err(x); } }}>
        <div><label className="block"><span className="label">{tr("Name *")}</span><input className="input" required minLength={2} value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Description")}</span><textarea className="input" rows={3} value={f.description ?? ""} onChange={(e) => setF({ ...f, description: e.target.value })} /></label></div>
        {kind === "program" && <div><label className="block"><span className="label">{tr("Portfolio")}</span><select className="input" value={f.portfolioId ?? ""} onChange={(e) => setF({ ...f, portfolioId: e.target.value })}><option value="">{tr("None")}</option>{pfs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancel")}</button><button className="btn-primary">{tr("Create")}</button></div>
      </form>
    </Modal>
  </>);
}
