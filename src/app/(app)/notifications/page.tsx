import { requireCtx } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/ui/bits";
import { NotificationList } from "@/components/notifications/list";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Notifications");
export default async function Notifications() {
  const tr = await getT();
  const ctx = await requireCtx();
  const items = await prisma.notification.findMany({ where: { userId: ctx.user.id }, orderBy: { createdAt: "desc" }, take: 200 });
  return (<><PageHeader title={tr("Notifications")} subtitle={tr("Assignments, mentions, approvals, due dates and reminders. Email copies are sent when SMTP is configured.")} />
    <NotificationList items={JSON.parse(JSON.stringify(items))} /></>);
}
