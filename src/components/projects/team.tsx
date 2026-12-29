"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, Users } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { Avatar } from "@/components/ui/bits";
import { apiFetch } from "@/lib/client";
import { useT } from "@/components/i18n";

export function TeamEditor({ projectKey, members, candidates, teams, managerId, canEdit }: { projectKey: string; members: { userId: string; name: string; email: string; projectRole: string; workspaceRole: string; avatarUrl: string | null }[]; teams: { id: string; name: string }[]; candidates: { id: string; name: string }[]; managerId: string | null; canEdit: boolean }) {
  const tr = useT();
  const [add, setAdd] = useState({ userId: "", projectRole: "Member" });
  const [team, setTeam] = useState({ teamId: "", projectRole: "Member" });
  const toast = useToast(); const router = useRouter();
  const put = async (userId: string, projectRole: string | null, msg: string) => { try { await apiFetch(`/api/projects/${projectKey}/members`, { method: "PUT", json: { userId, projectRole } }); toast.ok(msg); router.refresh(); } catch (e) { toast.err(e); } };
  return (<>
    {canEdit && <form className="flex flex-wrap gap-2 mb-3" onSubmit={(e) => { e.preventDefault(); if (add.userId) put(add.userId, add.projectRole, tr("Member added")).then(() => setAdd({ userId: "", projectRole: "Member" })); }}>
      <select className="input !w-64" value={add.userId} onChange={(e) => setAdd({ ...add, userId: e.target.value })} aria-label={tr("Person")}><option value="">{tr("Add a workspace member…")}</option>{candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select className="input !w-auto" value={add.projectRole} onChange={(e) => setAdd({ ...add, projectRole: e.target.value })} aria-label={tr("Project role")}>{["Member", "Manager", "Viewer"].map((r) => <option value={r} key={r}>{tr(r)}</option>)}</select>
      <button className="btn-primary" disabled={!add.userId}><UserPlus className="h-4 w-4" />{tr("Add")}</button>
    </form>}
    {canEdit && teams.length > 0 && <form className="flex flex-wrap gap-2 mb-3" onSubmit={async (e) => { e.preventDefault(); try { await apiFetch(`/api/projects/${projectKey}/team`, { method: "POST", json: team }); toast.ok(tr("Team added")); setTeam({ teamId: "", projectRole: "Member" }); router.refresh(); } catch (x) { toast.err(x); } }}>
      <select className="input !w-64" value={team.teamId} onChange={(e) => setTeam({ ...team, teamId: e.target.value })} aria-label={tr("Team")}><option value="">{tr("Add a whole team…")}</option>{teams.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select className="input !w-auto" value={team.projectRole} onChange={(e) => setTeam({ ...team, projectRole: e.target.value })} aria-label={tr("Project role for the team")}>{["Member", "Manager", "Viewer"].map((r) => <option value={r} key={r}>{tr(r)}</option>)}</select>
      <button className="btn-secondary" disabled={!team.teamId}><Users className="h-4 w-4" />{tr("Add team")}</button>
    </form>}
    <div className="card overflow-x-auto"><table className="table">
      <thead><tr><th>{tr("Name")}</th><th>{tr("Email")}</th><th>{tr("Workspace role")}</th><th>{tr("Project role")}</th><th /></tr></thead>
      <tbody>{members.map((m) => <tr key={m.userId}>
        <td className="font-medium"><Avatar name={m.name} src={m.avatarUrl} size={22} /> {m.name}{m.userId === managerId && <span className="chip ms-2">{tr("Project manager")}</span>}</td><td className="text-xs">{m.email}</td><td className="text-xs">{tr(m.workspaceRole)}</td>
        <td>{canEdit && m.userId !== managerId ? <select className="input !w-auto !h-8 text-xs" value={m.projectRole} onChange={(e) => put(m.userId, e.target.value, tr("Role updated"))} aria-label={tr("Project role for {0}", m.name)}>{["Member", "Manager", "Viewer"].map((r) => <option value={r} key={r}>{tr(r)}</option>)}</select> : <span className="text-xs">{tr(m.projectRole)}</span>}</td>
        <td className="text-end">{canEdit && m.userId !== managerId && <button className="btn-ghost btn-sm" onClick={() => put(m.userId, null, tr("Member removed"))}>{tr("Remove")}</button>}</td>
      </tr>)}</tbody></table></div>
    <p className="text-xs muted mt-2">{tr("Viewers can read the project but cannot change work items. Workspace roles still apply: a project role never grants more than the person's workspace permissions.")}</p>
  </>);
}
