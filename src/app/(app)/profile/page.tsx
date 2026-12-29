import { requireCtx } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { PageHeader, Card } from "@/components/ui/bits";
import { mailConfigured } from "@/lib/integrations/mail";
import type { NotificationPrefs } from "@/lib/notification-prefs";
import { AvatarForm, NotificationPreferences, ProfileForm, PasswordForm, MfaPanel, RevokeSessions } from "@/components/profile/profile";
import { getT, pageTitle } from "@/lib/i18n-server";

export const generateMetadata = pageTitle("Profile & security");
export default async function Profile() {
  const tr = await getT();
  const ctx = await requireCtx();
  const [u, sessions, events] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { name: true, email: true, jobTitle: true, locale: true, mfaEnabled: true, lastLoginAt: true, passwordChangedAt: true, avatarUrl: true, notificationPrefs: true } }),
    prisma.session.findMany({ where: { userId: ctx.user.id, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" } }),
    prisma.auditLog.findMany({ where: { userId: ctx.user.id, eventType: { startsWith: "auth." } }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  return (<>
    <PageHeader title={tr("Profile & security")} subtitle={tr("{0} in {1}", tr(ctx.roleName), ctx.workspace.name)} />
    <div className="grid lg:grid-cols-3 gap-4">
      <Card title={tr("Profile")}><AvatarForm name={u.name} src={u.avatarUrl} /><ProfileForm user={u} /></Card>
      <Card title={tr("Password")}><PasswordForm /><p className="text-xs muted mt-3">{tr("Last changed {0}", tr.dateTime(u.passwordChangedAt))}</p></Card>
      <Card title={tr("Two-step verification")}><MfaPanel enabled={u.mfaEnabled} /></Card>
    </div>
    <Card title={tr("Notification preferences")} pad={false} className="mt-4"><NotificationPreferences prefs={(u.notificationPrefs ?? {}) as NotificationPrefs} emailOn={mailConfigured()} /></Card>
    <div className="grid lg:grid-cols-2 gap-4 mt-4">
      <Card title={tr("Active sessions")} action={<RevokeSessions others={sessions.length - 1} />} pad={false}>
        <table className="table"><thead><tr><th>{tr("Device")}</th><th>{tr("IP")}</th><th>{tr("Last active")}</th></tr></thead><tbody>{sessions.map((s) => <tr key={s.id}><td className="text-xs max-w-[260px] truncate" title={s.userAgent ?? ""}>{s.userAgent?.slice(0, 60) ?? tr("Unknown")}{s.id === ctx.sessionId && <span className="chip ms-2">{tr("this device")}</span>}</td><td className="text-xs">{s.ip ?? "—"}</td><td className="text-xs">{tr.dateTime(s.lastSeenAt)}</td></tr>)}</tbody></table>
      </Card>
      <Card title={tr("Recent sign-in activity")} pad={false}>
        <table className="table"><tbody>{events.map((e) => <tr key={e.id}><td className="text-xs">{tr(e.eventType.replace("auth.", "").replace(/_/g, " "))}</td><td className="text-xs">{e.ip ?? ""}</td><td className="text-xs">{tr.dateTime(e.createdAt)}</td></tr>)}</tbody></table>
      </Card>
    </div>
  </>);
}
