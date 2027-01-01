import { Prisma } from "@prisma/client";
import { prisma } from "../db";

const KEEP_DAYS = 30, KEEP_ROWS = 20_000;

/** Removes entries older than 30 days, and the oldest beyond 20,000. Runs with the hourly job. Returns how many went. */
export async function pruneSystemLog(now = new Date()) {
  const oldestKept = await prisma.systemLog.findFirst({ orderBy: { createdAt: "desc" }, skip: KEEP_ROWS, select: { createdAt: true } });
  const byAge = new Date(now.getTime() - KEEP_DAYS * 86_400_000);
  const before = oldestKept && oldestKept.createdAt > byAge ? oldestKept.createdAt : byAge;
  return (await prisma.systemLog.deleteMany({ where: { createdAt: { lt: before } } })).count;
}

export const LOG_PAGE = 50;
/** `q` finds an error reference (request id or page digest), an event, a path or part of the message. */
export async function searchSystemLog(f: { level?: string; q?: string; page?: number }) {
  const q = f.q?.trim(), page = Math.max(1, Math.floor(Number(f.page)) || 1);
  const has = { contains: q, mode: "insensitive" as const };
  const where: Prisma.SystemLogWhereInput = {
    ...(f.level ? { level: f.level } : {}),
    ...(q ? { OR: [{ requestId: q }, { data: { path: ["digest"], equals: q } }, { event: has }, { path: has }, { message: has }] } : {}),
  };
  const [total, items] = await Promise.all([prisma.systemLog.count({ where }), prisma.systemLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * LOG_PAGE, take: LOG_PAGE })]);
  const ids = [...new Set(items.map((i) => i.userId).filter((x): x is string => !!x))];
  const users = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return { total, page, items, users };
}
