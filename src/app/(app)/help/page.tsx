import Link from "next/link";
import { requireCtx } from "@/lib/auth";
import { PageHeader, Card } from "@/components/ui/bits";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Help");
const EQL = [
  ["project = DOB AND status = \"In Progress\"", "Work in progress in one project"],
  ["assignee = currentUser() AND statusCategory != Done ORDER BY dueDate", "My open work by due date"],
  ["type = Bug AND severity IN (S1, S2) AND resolution IS EMPTY", "Serious unresolved bugs"],
  ["showStopper = true", "All show-stoppers"],
  ["sprint IN openSprints() AND storyPoints IS EMPTY", "Unestimated items in active sprints"],
  ["created >= -7d", "Created in the last 7 days"],
  ["summary ~ \"login\" OR text ~ \"timeout\"", "Text search"],
];
export default async function Help() {
  const tr = await getT();
  await requireCtx();
  return (<>
    <PageHeader title={tr("Help")} subtitle={tr("How Lumen PMO works and where to find things")} />
    <div className="grid lg:grid-cols-2 gap-4">
      <Card title={tr("Keyboard shortcuts")}><table className="table"><tbody>
        <tr><td><kbd className="chip">/</kbd></td><td>{tr("Focus search")}</td></tr><tr><td><kbd className="chip">c</kbd></td><td>{tr("Create an issue")}</td></tr><tr><td><kbd className="chip">{tr("Esc")}</kbd></td><td>{tr("Close a dialog")}</td></tr>
      </tbody></table></Card>
      <Card title={tr("Search language (EQL)")}><p className="text-sm muted mb-2">{tr("Use it in ")}<Link className="text-accent" href="/search">{tr("Issues & filters")}</Link>{tr(". Fields: project, status, statusCategory, assignee, reporter, priority, type, labels, sprint, dueDate, created, updated, resolved, summary, text, storyPoints, showStopper, severity, parent, component, resolution.")}</p>
        <table className="table"><tbody>{EQL.map(([q, d]) => <tr key={q}><td><code className="text-xs"><Link href={`/search?jql=${encodeURIComponent(q)}`} className="text-accent">{q}</Link></code></td><td className="text-xs">{tr(d)}</td></tr>)}</tbody></table></Card>
      <Card title={tr("Workflow and boards")}><ul className="list-disc ps-5 text-sm space-y-1">
        <li>{tr("Moving a card on a board performs a workflow transition. If the transition needs fields (for example an assignee) or has conditions (no open blockers), the move is refused with the reason.")}</li>
        <li>{tr("Done requires no open “blocked by” links and sets a resolution.")}</li>
        <li>{tr("Sprint scope changes after start are recorded and shown in the sprint report and burndown.")}</li>
      </ul></Card>
      <Card title={tr("Governance")}><ul className="list-disc ps-5 text-sm space-y-1">
        <li>{tr("Stage gates need their checklist complete before they can be submitted. Approvers decide in order; you cannot approve your own submission.")}</li>
        <li>{tr("Moving a project into a stage that requires approval needs governance approval rights.")}</li>
        <li>{tr("Approved change requests update the project end date, budget and milestone baselines when implemented.")}</li>
      </ul></Card>
      <Card title={tr("Microsoft Project")}><ul className="list-disc ps-5 text-sm space-y-1">
        <li>{tr("Open a project → Schedule → Import MS Project. Upload the plan saved as ")}<b>{tr("XML")}</b>{tr(" (File → Save As → XML Format).")}</li>
        <li>{tr("Native ")}<code>.mpp</code>{tr(" files are a closed binary format and are not read directly. Save as XML first.")}</li>
        <li>{tr("Export MS Project XML gives a file MS Project opens directly, including dependencies and baseline.")}</li>
      </ul></Card>
      <Card title={tr("Security")}><ul className="list-disc ps-5 text-sm space-y-1">
        <li>{tr("Turn on two-step verification in ")}<Link className="text-accent" href="/profile">{tr("Profile & security")}</Link>.</li>
        <li>{tr("Every important change is written to an append-only audit log that administrators and auditors can review.")}</li>
        <li>{tr("Sessions expire after inactivity. Passwords lock after five failed attempts for 15 minutes.")}</li>
      </ul></Card>
    </div>
  </>);
}
