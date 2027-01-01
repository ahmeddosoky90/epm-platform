import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { pageCtx } from "@/lib/auth";
import { getT } from "@/lib/i18n-server";
import { healthReport, type CheckStatus } from "@/lib/services/health";
import { LOG_PAGE, searchSystemLog } from "@/lib/services/system-log";
import { Card, Chip, Empty } from "@/components/ui/bits";

const LOOK: Record<CheckStatus, [string, string]> = { ok: ["Working", "#34c759"], warn: ["Needs attention", "#ff9f0a"], fail: ["Not working", "#ff3b30"], off: ["Not set up", "#8e8e93"], unknown: ["Not checked", "#8e8e93"] };
const LEVEL: Record<string, [string, string]> = { error: ["Error", "#ff3b30"], warn: ["Warning", "#ff9f0a"], info: ["Information", "#0a84ff"] };

async function Checks() {
  const tr = await getT();
  const r = await healthReport();
  return <table className="table"><tbody>{r.checks.map((c) => <tr key={c.name}>
    <td className="font-medium whitespace-nowrap">{tr(c.name)}</td><td><Chip color={LOOK[c.status][1]}>{tr(LOOK[c.status][0])}</Chip></td>
    <td className="text-xs w-full" dir="ltr">{c.detail}</td><td className="text-xs muted whitespace-nowrap" dir="ltr">{c.ms} ms</td>
  </tr>)}</tbody></table>;
}

type SP = Record<string, string | undefined>;
/** Covers every workspace, so it is for platform administrators only. Check details and log messages are technical and stay in English. */
export default async function SystemPage({ searchParams }: { searchParams: Promise<SP> }) {
  const [tr, ctx, sp] = await Promise.all([getT(), pageCtx(), searchParams]);
  if (!ctx.user.isPlatformAdmin) redirect("/denied");
  const r = await searchSystemLog({ level: sp.level, q: sp.q, page: Number(sp.page) });
  const pages = Math.ceil(r.total / LOG_PAGE);
  const qs = (page: number) => "?" + new URLSearchParams(Object.entries({ level: sp.level, q: sp.q, page: String(page) }).filter(([, v]) => v) as [string, string][]);
  return (<div className="space-y-4">
    <Card title={tr("System health")} pad={false}><Suspense fallback={<p className="text-sm muted px-4 pb-4">{tr("Checking every part of the system…")}</p>}><Checks /></Suspense></Card>
    <Card title={tr("System log")} pad={false}>
      <form method="get" className="flex flex-wrap gap-2 px-4 pb-3">
        <select name="level" defaultValue={sp.level ?? ""} className="input !w-auto" aria-label={tr("Level")}><option value="">{tr("All levels")}</option>{Object.entries(LEVEL).map(([k, [label]]) => <option key={k} value={k}>{tr(label)}</option>)}</select>
        <input name="q" defaultValue={sp.q} className="input !w-72" placeholder={tr("Error reference, event or text")} aria-label={tr("Search")} />
        <button className="btn-primary">{tr("Filter")}</button>
      </form>
      <p className="text-xs muted px-4 mb-2">{tr("Warnings and errors of the last 30 days. Open an entry to see where it happened.")}</p>
      {!r.items.length ? <Empty title={tr("No entries")} /> : <table className="table">
        <thead><tr><th>{tr("Time")}</th><th>{tr("Level")}</th><th>{tr("What happened")}</th><th>{tr("User")}</th><th>{tr("Reference")}</th></tr></thead>
        <tbody>{r.items.map((i) => <tr key={i.id} className="align-top">
          <td className="text-xs whitespace-nowrap">{tr.dateTime(i.createdAt, ctx.workspace.timezone)}</td>
          <td><Chip color={LEVEL[i.level]?.[1] ?? "#8e8e93"}>{tr(LEVEL[i.level]?.[0] ?? i.level)}</Chip></td>
          <td className="text-xs max-w-[560px]" dir="ltr"><details><summary className="cursor-pointer break-words"><span className="font-mono">{i.event}</span>{i.path && <span className="muted"> {i.method} {i.path}</span>}{i.message && <span className="block">{i.message}</span>}</summary>
            {i.data != null && <pre className="whitespace-pre-wrap break-all text-[11px] mt-2">{JSON.stringify(i.data, null, 2)}</pre>}{i.stack && <pre className="overflow-x-auto text-[11px] muted mt-2">{i.stack}</pre>}</details></td>
          <td className="text-xs">{i.userId ? r.users[i.userId] ?? "—" : ""}</td>
          <td className="text-[11px] font-mono">{i.requestId && <Link className="text-accent" href={`?q=${i.requestId}`}>{i.requestId}</Link>}</td>
        </tr>)}</tbody></table>}
      {pages > 1 && <div className="flex justify-center gap-2 py-3">{r.page > 1 && <Link className="btn-secondary btn-sm" href={qs(r.page - 1)}>{tr("Previous")}</Link>}<span className="text-sm self-center">{tr("Page {0} of {1}", r.page, pages)}</span>{r.page < pages && <Link className="btn-secondary btn-sm" href={qs(r.page + 1)}>{tr("Next")}</Link>}</div>}
    </Card>
  </div>);
}
