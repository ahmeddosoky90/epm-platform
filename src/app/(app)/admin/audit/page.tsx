import Link from "next/link";
import { requireCtx, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { auditQuery } from "@/lib/services/admin";
import { AppError } from "@/lib/errors";
import { getT } from "@/lib/i18n-server";

type SP = Record<string, string | undefined>;
export default async function AuditPage({ searchParams }: { searchParams: Promise<SP> }) {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "audit:view");
  const sp = await searchParams;
  let error: string | null = null;
  const query = (f: SP) => auditQuery(ctx, { q: f.q, eventType: f.eventType, userId: f.userId, entityType: f.entityType, from: f.from, to: f.to, page: Number(f.page ?? 1) });
  const r = await query(sp).catch((e) => { if (!(e instanceof AppError)) throw e; error = e.message; return query({}); });
  const [users, types] = await Promise.all([
    prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId }, include: { user: { select: { id: true, name: true } } } }),
    prisma.auditLog.groupBy({ by: ["entityType"], where: { workspaceId: ctx.workspaceId }, _count: true }),
  ]);
  const qs = (o: SP) => "?" + new URLSearchParams(Object.entries({ ...sp, ...o }).filter(([, v]) => v) as [string, string][]).toString();
  const pages = Math.ceil(r.total / 50);
  return (<>
    <form method="get" className="flex flex-wrap gap-2 mb-3">
      <input name="eventType" defaultValue={sp.eventType} className="input !w-44" placeholder={tr("Event (e.g. auth., issue.)")} aria-label={tr("Event type prefix")} />
      <select name="userId" defaultValue={sp.userId ?? ""} className="input !w-auto" aria-label={tr("User")}><option value="">{tr("Any user")}</option>{users.map((u) => <option key={u.userId} value={u.userId}>{u.user.name}</option>)}</select>
      <select name="entityType" defaultValue={sp.entityType ?? ""} className="input !w-auto" aria-label={tr("Entity")}><option value="">{tr("Any entity")}</option>{types.map((t) => <option value={t.entityType} key={t.entityType}>{tr(t.entityType)}</option>)}</select>
      <input type="date" name="from" defaultValue={sp.from} className="input !w-auto" aria-label={tr("From")} /><input type="date" name="to" defaultValue={sp.to} className="input !w-auto" aria-label={tr("To")} />
      <input name="q" defaultValue={sp.q} className="input !w-56" placeholder={tr("Entity ID or text")} aria-label={tr("Search")} />
      <button className="btn-primary">{tr("Filter")}</button>
      {r.canExport && <a className="btn-secondary" href={`/api/admin/audit${qs({ format: "xlsx", page: undefined })}`}>{tr("Export Excel")}</a>}
    </form>
    {error && <p role="alert" className="card p-3 mb-3 text-sm text-[#ff3b30]">{tr("{0}. Showing all events instead.", error)}</p>}
    <p className="text-xs muted mb-2">{tr("{0} events. The log is append-only: the database rejects updates and deletes.", r.total.toLocaleString())}</p>
    <div className="card overflow-x-auto"><table className="table">
      <thead><tr><th>{tr("Time")}</th><th>{tr("User")}</th><th>{tr("Event")}</th><th>{tr("Entity")}</th><th>{tr("IP")}</th><th>{tr("Change")}</th></tr></thead>
      <tbody>{r.items.map((i) => <tr key={i.id}>
        <td className="text-xs whitespace-nowrap">{tr.dateTime(i.createdAt, ctx.workspace.timezone)}</td>
        <td className="text-xs">{i.userId ? r.users[i.userId] ?? "—" : tr("system")}</td>
        <td className="text-xs font-mono">{i.eventType}</td>
        <td className="text-xs">{i.entityType}{i.entityId && <span className="muted block font-mono text-[10px]">{i.entityId.slice(0, 8)}</span>}</td>
        <td className="text-xs">{i.ip ?? ""}</td>
        <td className="text-[11px] max-w-[460px]">{i.before != null && <div className="muted truncate" title={JSON.stringify(i.before)}>{tr("before: {0}", JSON.stringify(i.before))}</div>}{i.after != null && <div className="truncate" title={JSON.stringify(i.after)}>{tr("after: {0}", JSON.stringify(i.after))}</div>}</td>
      </tr>)}</tbody></table></div>
    {pages > 1 && <div className="flex justify-center gap-2 mt-3">{r.page > 1 && <Link className="btn-secondary btn-sm" href={qs({ page: String(r.page - 1) })}>{tr("Previous")}</Link>}<span className="text-sm self-center">{tr("Page {0} of {1}", r.page, pages)}</span>{r.page < pages && <Link className="btn-secondary btn-sm" href={qs({ page: String(r.page + 1) })}>{tr("Next")}</Link>}</div>}
  </>);
}
