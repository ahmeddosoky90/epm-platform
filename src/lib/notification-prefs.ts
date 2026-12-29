import { z } from "zod";
/** What people can choose to receive. Approvals always stay in the app, because work waits for them. */
export const PREF_GROUPS = {
  assigned: { label: "Work assigned to me", kinds: ["assigned"] },
  mention: { label: "Mentions", kinds: ["mention"] },
  comment: { label: "Comments on issues I follow", kinds: ["comment"] },
  status: { label: "Status changes on issues I follow", kinds: ["status"] },
  approval: { label: "Approvals and decisions", kinds: ["approval", "approval_done", "approval.waiting"], alwaysInApp: true },
  reminder: { label: "Reminders about overdue work and reports", kinds: ["issue.overdue", "risk.overdue", "status.due", "dependency_blocked"] },
} as const;
export type PrefGroup = keyof typeof PREF_GROUPS;
export type NotificationPrefs = Partial<Record<PrefGroup, { app?: boolean; email?: boolean }>>;
export const prefsSchema = z.partialRecord(z.enum(Object.keys(PREF_GROUPS) as [PrefGroup, ...PrefGroup[]]), z.object({ app: z.boolean().optional(), email: z.boolean().optional() }));
/** Everything is on until the person turns it off. */
export function wants(prefs: unknown, kind: string, channel: "app" | "email"): boolean {
  const g = (Object.keys(PREF_GROUPS) as PrefGroup[]).find((k) => (PREF_GROUPS[k].kinds as readonly string[]).includes(kind));
  if (!g || (channel === "app" && "alwaysInApp" in PREF_GROUPS[g])) return true;
  return (prefs as NotificationPrefs | null)?.[g]?.[channel] !== false;
}
