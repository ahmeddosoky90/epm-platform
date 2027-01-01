import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { wants } from "../notification-prefs";
import { sendMail, mailConfigured } from "../integrations/mail";

type Tx = Prisma.TransactionClient | typeof prisma;
export interface NotifyInput { userIds: (string | null | undefined)[]; kind: string; title: string; body?: string; link?: string; dedupeKey?: string; excludeUserId?: string }

/**
 * In-app notifications with de-duplication (unique userId+dedupeKey). If email is configured, a copy is sent as well
 * (best effort; sendMail logs failures). Any number of notifications takes the same few queries.
 */
export async function notifyMany(list: NotifyInput[], tx: Tx = prisma) {
  let out = list.flatMap((n) => [...new Set(n.userIds)].filter((id): id is string => !!id && id !== n.excludeUserId).map((userId) => ({ n, userId })));
  const keys = [...new Set(out.flatMap((o) => o.n.dedupeKey ?? []))];
  if (keys.length) {
    // Skip people who already got this notification so they are not emailed twice either
    const id = (userId: string, key: string) => `${userId} ${key}`;
    const seen = new Set((await tx.notification.findMany({ where: { userId: { in: [...new Set(out.map((o) => o.userId))] }, dedupeKey: { in: keys } }, select: { userId: true, dedupeKey: true } })).map((s) => id(s.userId, s.dedupeKey!)));
    out = out.filter(({ n, userId }) => { if (!n.dedupeKey) return true; const k = id(userId, n.dedupeKey); return !seen.has(k) && !!seen.add(k); });
  }
  if (!out.length) return;
  const users = new Map((await tx.user.findMany({ where: { id: { in: [...new Set(out.map((o) => o.userId))] } }, select: { id: true, email: true, notificationPrefs: true, memberships: { where: { isActive: true }, select: { id: true }, take: 1 } } })).map((u) => [u.id, u]));
  const inApp = out.filter((o) => wants(users.get(o.userId)?.notificationPrefs, o.n.kind, "app"));
  if (inApp.length) await tx.notification.createMany({
    data: inApp.map(({ n, userId }) => ({ userId, kind: n.kind, title: n.title, body: n.body, link: n.link, dedupeKey: n.dedupeKey ?? null })),
    skipDuplicates: true,
  });
  if (!mailConfigured() || process.env.EMAIL_NOTIFICATIONS === "off") return;
  const mails = out.flatMap(({ n, userId }) => {
    const u = users.get(userId);
    return u?.memberships.length && wants(u.notificationPrefs, n.kind, "email") ? [{ to: u.email, subject: n.title, text: `${n.body ?? ""}\n\n${n.link ? `${process.env.APP_URL ?? ""}${n.link}` : ""}`.trim() }] : [];
  });
  // In the background and one after the other, so a large batch of reminders is not a burst at the mail server
  void (async () => { for (const m of mails) await sendMail(m).catch(() => {}); })(); // sendMail has logged it
}
export const notify = (n: NotifyInput, tx: Tx = prisma) => notifyMany([n], tx);

/** Mentions use @email-localpart or @"Full Name" in comment bodies. */
export async function resolveMentions(workspaceId: string, text: string): Promise<string[]> {
  const handles = [...text.matchAll(/@([\w.\-]+)/g)].map((m) => m[1].toLowerCase());
  if (!handles.length) return [];
  const members = await prisma.workspaceMember.findMany({ where: { workspaceId, isActive: true }, include: { user: { select: { id: true, email: true } } } });
  return members.filter((m) => handles.includes(m.user.email.split("@")[0].toLowerCase())).map((m) => m.user.id);
}
