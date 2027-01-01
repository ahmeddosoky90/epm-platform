import { liveProjectScope } from "@/lib/services/access";
import { notFound } from "next/navigation";
import { pageCtx, can } from "@/lib/auth";
import { getIssueDetail } from "@/lib/services/issues";
import { UPLOAD_MAX_MB } from "@/lib/http";
import { AppError } from "@/lib/errors";
import { prisma } from "@/lib/db";
import { IssueView } from "@/components/issues/issue-view";

export default async function IssuePage({ params }: { params: Promise<{ key: string }> }) {
  const ctx = await pageCtx();
  let d;
  try { d = await getIssueDetail(ctx, (await params).key); } catch (e) { if (e instanceof AppError && e.status === 404) notFound(); throw e; }
  const [members, types, sprints, versions, projects, customFields] = await Promise.all([
    prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId, isActive: true }, include: { user: { select: { id: true, name: true } } } }),
    prisma.issueType.findMany({ where: { workspaceId: ctx.workspaceId } }),
    prisma.sprint.findMany({ where: { projectId: d.issue.projectId, state: { in: ["FUTURE", "ACTIVE"] } } }),
    prisma.version.findMany({ where: { projectId: d.issue.projectId } }),
    prisma.project.findMany({ where: liveProjectScope(ctx), select: { key: true, name: true } }),
    prisma.customField.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { name: "asc" } }),
  ]);
  const data = JSON.parse(JSON.stringify({ ...d, members: members.map((m) => m.user), types, sprints, versions, projects, customFields, maxMb: UPLOAD_MAX_MB, me: ctx.user.id, tz: ctx.workspace.timezone,
    perms: { edit: can(ctx, "issue:edit") && !d.issue.project.archivedAt, del: can(ctx, "issue:delete"), comment: can(ctx, "issue:comment"), transition: can(ctx, "issue:transition") } }));
  return <IssueView data={data} />;
}
