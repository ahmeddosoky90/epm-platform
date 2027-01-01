import { prisma } from "../db";
import { notifyMany, type NotifyInput } from "./notify";

/**
 * Scheduled reminders (BRD 16): overdue issues, milestones due soon or missed, approvals waiting,
 * risks past target date, status reports due. Idempotent per day via dedupe keys, so it can run
 * as often as the scheduler likes (cron → POST /api/jobs/reminders). The scheduler covers every workspace, an administrator their own.
 */
export async function runReminders(now = new Date(), workspaceId?: string) {
  const project = { archivedAt: null, ...(workspaceId ? { workspaceId } : {}) };
  const day = now.toISOString().slice(0, 10);
  const soon = new Date(now.getTime() + 7 * 86400000);
  const due: NotifyInput[] = [];

  const overdue = await prisma.issue.findMany({ where: { deletedAt: null, dueDate: { lt: now }, assigneeId: { not: null }, status: { category: { not: "DONE" } }, project }, select: { id: true, key: true, summary: true, assigneeId: true, projectId: true } });
  for (const i of overdue) due.push({ userIds: [i.assigneeId], projectId: i.projectId, kind: "issue.overdue", title: `${i.key} is overdue`, body: i.summary, link: `/issues/${i.key}`, dedupeKey: `overdue:${i.id}:${day}` });

  const ms = await prisma.milestone.findMany({ where: { completedAt: null, dueDate: { lte: soon }, project: { ...project, status: "ACTIVE" } }, include: { project: { select: { key: true, managerId: true } } } });
  for (const m of ms) {
    const missed = m.dueDate < now;
    due.push({ userIds: [m.project.managerId], projectId: m.projectId, kind: missed ? "milestone.missed" : "milestone.due", title: `${m.project.key}: milestone "${m.name}" ${missed ? "is past due" : "is due within 7 days"}`, link: `/projects/${m.project.key}/plan`, dedupeKey: `ms:${m.id}:${missed ? "missed" : "due"}` });
  }

  const pending = await prisma.approval.findMany({ where: { decision: "PENDING", supersededAt: null, ...(workspaceId ? { OR: [{ gate: { project } }, { changeRequest: { project } }] } : {}) }, include: { gate: { include: { stage: true, project: { select: { id: true, key: true, workspaceId: true, managerId: true } }, approvals: { where: { supersededAt: null } } } }, changeRequest: { include: { project: { select: { id: true, key: true, workspaceId: true, managerId: true } }, approvals: { where: { supersededAt: null } } } } } });
  const roles = new Map<string, string[]>();
  for (const m of await prisma.workspaceMember.findMany({ where: { isActive: true, role: { key: { in: [...new Set(pending.map((a) => a.approverRole))] } } }, select: { userId: true, workspaceId: true, role: { select: { key: true } } } })) {
    const k = `${m.workspaceId} ${m.role.key}`; roles.set(k, [...(roles.get(k) ?? []), m.userId]);
  }
  for (const a of pending) {
    const chain = a.gate?.approvals ?? a.changeRequest?.approvals ?? [];
    const active = chain.filter((x) => x.step < a.step).every((x) => x.decision === "APPROVED") && (a.gate ? a.gate.status === "IN_REVIEW" : a.changeRequest?.status === "SUBMITTED");
    if (!active) continue;
    const { id: projectId, workspaceId: ws, managerId } = (a.gate?.project ?? a.changeRequest?.project)!;
    // Other project managers may not even see this project
    const users = a.approverId ? [a.approverId] : a.approverRole === "PROJECT_MANAGER" ? [managerId] : roles.get(`${ws} ${a.approverRole}`) ?? [];
    const what = a.gate ? `gate "${a.gate.stage.name}"` : `change request "${a.changeRequest!.title}"`;
    const key = (a.gate?.project ?? a.changeRequest?.project)!.key;
    due.push({ userIds: users, projectId, kind: "approval.waiting", title: `${key}: ${what} is waiting for your decision`, link: a.gate ? `/projects/${key}/governance` : `/projects/${key}/changes`, dedupeKey: `appr:${a.id}:${day}` });
  }

  const risks = await prisma.risk.findMany({ where: { status: { not: "CLOSED" }, targetDate: { lt: now }, ownerId: { not: null }, project }, include: { project: { select: { key: true } } } });
  for (const r of risks) due.push({ userIds: [r.ownerId], projectId: r.projectId, kind: "risk.overdue", title: `${r.project.key}: risk response overdue`, body: r.title, link: `/projects/${r.project.key}/raid`, dedupeKey: `risk:${r.id}:${day.slice(0, 7)}` });

  const active = await prisma.project.findMany({ where: { ...project, status: "ACTIVE" }, include: { statusReports: { orderBy: { createdAt: "desc" }, take: 1 } } });
  for (const p of active) {
    const last = p.statusReports[0];
    if (!last || now.getTime() - last.createdAt.getTime() > 14 * 86400000) due.push({ userIds: [p.managerId], projectId: p.id, kind: "status.due", title: `${p.key}: status report due`, body: last ? `Last report was ${Math.floor((now.getTime() - last.createdAt.getTime()) / 86400000)} days ago` : "No status report yet", link: `/projects/${p.key}`, dedupeKey: `status:${p.id}:${day}` });
  }
  await notifyMany(due);
  return { checked: due.length, at: now.toISOString() };
}
