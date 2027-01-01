import { Prisma, PrismaClient } from "@prisma/client";
import { log, setLogStore } from "./log";

const SLOW_QUERY_MS = Number(process.env.SLOW_QUERY_MS ?? 1000);

function connect(): PrismaClient {
  const client = new PrismaClient({ log: [{ emit: "event", level: "query" }, { emit: "event", level: "warn" }, { emit: "event", level: "error" }] });
  client.$on("query", (q) => {
    log.debug("db.query", { ms: q.duration, sql: q.query });
    // The values are left out, because they can be personal or secret. A slow save of a log entry must not log itself again.
    if (q.duration >= SLOW_QUERY_MS && !q.query.includes('"SystemLog"')) log.warn("db.slow_query", { ms: q.duration, sql: q.query });
  });
  // Printed only: the code that ran the query gets the same error and decides whether it matters.
  client.$on("warn", (e) => log.warn("db.warning", { target: e.target }, e.message, { store: false }));
  client.$on("error", (e) => log.warn("db.error", { target: e.target }, e.message, { store: false }));
  return client;
}

const g = globalThis as unknown as { prisma?: PrismaClient };
export const prisma = g.prisma ?? connect();
if (process.env.NODE_ENV !== "production") g.prisma = prisma;

setLogStore((e) => prisma.systemLog.create({ data: { ...e, data: e.data as Prisma.InputJsonValue | undefined }, select: { id: true } }));
