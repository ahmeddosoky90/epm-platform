"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, Copy } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiFetch } from "@/lib/client";
import { useT } from "@/components/i18n";

type M = { id: string; roleId: string; isActive: boolean; managed: boolean; user: { id: string; email: string; name: string; jobTitle: string | null; lockedUntil: string | null; lastLoginAt: string | null; mfaEnabled: boolean | null }; role: { id: string; name: string } };
type Invite = { link: string | null; emailed: boolean };

export function UsersAdmin({ members, roles, departments, me }: { members: M[]; roles: { id: string; name: string }[]; departments: { id: string; name: string }[]; me: string }) {
  const tr = useT();
  const [open, setOpen] = useState(false); const [f, setF] = useState<Record<string, string>>({});
  const [link, setLink] = useState<string | null>(null); const [q, setQ] = useState("");
  const toast = useToast(); const router = useRouter();
  const showInvite = (inv?: Invite) => { if (inv?.link) setLink(inv.link); else if (inv?.emailed) toast.ok(tr("A password link was emailed")); };
  const patch = async (id: string, json: Record<string, unknown>, msg: string) => { try { const r = await apiFetch<{ invite?: Invite }>(`/api/admin/users/${id}`, { method: "PATCH", json }); toast.ok(msg); showInvite(r.invite); router.refresh(); } catch (e) { toast.err(e); } };
  const shown = members.filter((m) => !q || `${m.user.name} ${m.user.email} ${m.role.name}`.toLowerCase().includes(q.toLowerCase()));
  return (<>
    <div className="flex flex-wrap items-center gap-2 mb-3"><input className="input !w-72" placeholder={tr("Filter by name, email or role")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Filter users")} /><span className="text-sm muted">{tr("{0} active of {1}", members.filter((m) => m.isActive).length, members.length)}</span><div className="flex-1" /><button className="btn-primary" onClick={() => setOpen(true)}><UserPlus className="h-4 w-4" />{tr("Add user")}</button></div>
    <div className="card overflow-x-auto"><table className="table">
      <thead><tr><th>{tr("Name")}</th><th>{tr("Role")}</th><th>{tr("Status")}</th><th>{tr("Last sign-in")}</th><th>{tr("MFA")}</th><th /></tr></thead>
      <tbody>{shown.map((m) => { const locked = m.user.lockedUntil && new Date(m.user.lockedUntil) > new Date(); const self = m.user.id === me; return (
        <tr key={m.id} className={m.isActive ? "" : "opacity-60"}>
          <td><div className="font-medium">{m.user.name}</div><div className="text-[11px] muted">{m.user.email}{m.user.jobTitle ? ` · ${m.user.jobTitle}` : ""}</div></td>
          <td>{self ? <span className="text-sm">{tr(m.role.name)}</span> : <select className="input !h-8 !w-auto text-xs" value={m.roleId} onChange={(e) => patch(m.user.id, { roleId: e.target.value }, tr("Role changed. The user's sessions were signed out."))} aria-label={tr("Role for {0}", m.user.name)}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}</td>
          <td className="text-xs">{!m.isActive ? tr("Deactivated") : locked ? <span style={{ color: "#ff3b30" }}>{tr("Locked")}</span> : tr("Active")}</td>
          <td className="text-xs">{!m.managed ? "—" : m.user.lastLoginAt ? new Date(m.user.lastLoginAt).toLocaleString("en-GB") : tr("Never")}</td>
          <td className="text-xs">{!m.managed ? "—" : m.user.mfaEnabled ? tr("On") : tr("Off")}</td>
          <td><div className="flex gap-1 justify-end">
            {locked && m.managed && <button className="btn-secondary btn-sm" onClick={() => patch(m.user.id, { unlock: true }, tr("Unlocked"))}>{tr("Unlock")}</button>}
            {m.isActive && m.managed && <button className="btn-secondary btn-sm" onClick={() => patch(m.user.id, { resetLink: true }, tr("Password link issued"))}>{tr("Reset password")}</button>}
            {!self && (m.isActive ? <button className="btn-ghost btn-sm" onClick={() => patch(m.user.id, { isActive: false }, tr("User deactivated and signed out"))}>{tr("Deactivate")}</button> : <button className="btn-secondary btn-sm" onClick={() => patch(m.user.id, { isActive: true }, tr("User reactivated"))}>{tr("Reactivate")}</button>)}
          </div></td>
        </tr>); })}</tbody></table></div>
    <Modal open={open} onClose={() => setOpen(false)} title={tr("Add user")}>
      <form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => {
        e.preventDefault();
        try { const r = await apiFetch<{ invite: Invite }>("/api/admin/users", { method: "POST", json: { email: f.email, name: f.name, jobTitle: f.jobTitle || undefined, roleId: f.roleId, departmentId: f.departmentId || null } }); toast.ok(tr("User added")); setOpen(false); setF({}); showInvite(r.invite); router.refresh(); } catch (x) { toast.err(x); }
      }}>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Email *")}</span><input className="input" type="email" required value={f.email ?? ""} onChange={(e) => setF({ ...f, email: e.target.value })} /></label></div>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Full name *")}</span><input className="input" required minLength={2} value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} /></label></div>
        <div><label className="block"><span className="label">{tr("Role *")}</span><select className="input" required value={f.roleId ?? ""} onChange={(e) => setF({ ...f, roleId: e.target.value })}><option value="">{tr("Choose…")}</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label></div>
        <div><label className="block"><span className="label">{tr("Department")}</span><select className="input" value={f.departmentId ?? ""} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">—</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div>
        <div className="sm:col-span-2"><label className="block"><span className="label">{tr("Job title")}</span><input className="input" value={f.jobTitle ?? ""} onChange={(e) => setF({ ...f, jobTitle: e.target.value })} /></label></div>
        <p className="sm:col-span-2 text-xs muted">{tr("The person sets their own password from a one-time link. It is emailed when outgoing email is configured; otherwise you will see the link to pass on securely.")}</p>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancel")}</button><button className="btn-primary">{tr("Add user")}</button></div>
      </form>
    </Modal>
    <Modal open={!!link} onClose={() => setLink(null)} title={tr("One-time password link")}>
      <p className="text-sm mb-2">{tr("Email is not configured, so send this link to the person through a secure channel. It works once and expires. It will not be shown again.")}</p>
      <div className="flex gap-2"><input className="input font-mono text-xs" readOnly value={link ?? ""} onFocus={(e) => e.target.select()} /><button className="btn-secondary" onClick={() => { navigator.clipboard.writeText(link ?? ""); toast.ok(tr("Copied")); }}><Copy className="h-4 w-4" /></button></div>
    </Modal>
  </>);
}
