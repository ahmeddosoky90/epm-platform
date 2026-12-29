import { Suspense } from "react";
import { requireCtx, can } from "@/lib/auth";
import { PageHeader } from "@/components/ui/bits";
import { IssueSearch } from "@/components/issues/issue-search";
import { getT, pageTitle } from "@/lib/i18n-server";
export const generateMetadata = pageTitle("My work");
export default async function MyWork() {
  const tr = await getT();
  const ctx = await requireCtx();
  return (<><PageHeader title={tr("My work")} subtitle={tr("Everything assigned to you that is not done, soonest due first.")} />
    <Suspense><IssueSearch initialJql="assignee = currentUser() AND statusCategory != Done ORDER BY dueDate ASC, priority DESC" canExport={can(ctx, "report:export")} /></Suspense></>);
}
