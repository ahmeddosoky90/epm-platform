import Link from "next/link";
import { requireCtx, can } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { mailStatus } from "@/lib/services/mail";
import { projectScope } from "@/lib/services/access";
import { mailConfigured, mailProvider } from "@/lib/integrations/mail";
import { PageHeader, Card, Chip } from "@/components/ui/bits";
import { Mailbox, SmtpTest } from "@/components/integrations/mailbox";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Mail & files");

export default async function IntegrationsPage() {
  const tr = await getT();
  const ctx = await requireCtx();
  const [status, projects, types] = await Promise.all([
    mailStatus(ctx),
    prisma.project.findMany({ where: { AND: [projectScope(ctx), { archivedAt: null }] }, select: { key: true, name: true }, orderBy: { key: "asc" } }),
    prisma.issueType.findMany({ where: { workspaceId: ctx.workspaceId, level: { lt: 3 } }, select: { id: true, name: true }, orderBy: [{ level: "desc" }, { name: "asc" }] }),
  ]);
  const admin = can(ctx, "integration:manage");
  const driver = process.env.STORAGE_DRIVER === "s3" ? "S3-compatible object storage" : "Local disk on the server";
  return (<>
    <PageHeader title={tr("Mail & files")} subtitle={tr("Connect your own mailbox to turn emails into issues, and reach files on servers through the technical portal.")} />
    <Mailbox status={JSON.parse(JSON.stringify(status))} projects={projects} types={types} canCreate={can(ctx, "issue:create")} />
    <div className="grid lg:grid-cols-3 gap-4 mt-6">
      <Card title={tr("Outgoing mail (notifications)")}>
        <div className="text-sm flex items-center gap-2">{mailConfigured() ? <Chip color="#34c759">{tr("Configured")}</Chip> : <Chip color="#8e8e93">{tr("Not configured")}</Chip>}</div>
        <p className="text-xs muted mt-2">{mailConfigured() ? tr("Assignment, mention, approval and reminder emails are sent through {0} set on the server.", mailProvider() === "brevo" ? tr("the Brevo email API") : mailProvider() === "gmail" ? tr("the Gmail account") : tr("the SMTP relay")) : tr("Notifications are shown in the app only. A server administrator sets BREVO_API_KEY or SMTP_HOST to enable email.")}</p>
        {admin && mailConfigured() && <SmtpTest email={ctx.user.email} />}
      </Card>
      <Card title={tr("Document storage")}>
        <div className="text-sm">{tr(driver)}</div>
        <p className="text-xs muted mt-2">{tr("Attachments and project documents are stored here with versioning. Executables and active content are rejected on upload.")}</p>
      </Card>
      <Card title={tr("Remote files")}>
        <p className="text-sm">{tr("Browse, upload and download files on SSH/SFTP servers from the technical portal.")}</p>
        {can(ctx, "tech:access") ? <Link href="/tech" className="btn-secondary btn-sm mt-3 inline-flex">{tr("Open technical portal")}</Link> : <p className="text-xs muted mt-2">{tr("Your role does not include technical portal access.")}</p>}
      </Card>
    </div>
  </>);
}
