import { NextRequest, NextResponse } from "next/server";
import { checkOrigin, errorResponse, hasBearer } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { getCtx, can } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { pruneSystemLog } from "@/lib/services/system-log";
import { runReminders } from "@/lib/services/reminders";

/** Run by a scheduler with header `Authorization: Bearer $CRON_SECRET`, or manually by a workspace admin. */
export async function POST(req: NextRequest) {
  try {
    let workspaceId: string | undefined;
    if (!hasBearer(req, process.env.CRON_SECRET)) {
      checkOrigin(req);
      const ctx = await getCtx();
      if (!ctx || !can(ctx, "admin:workspace")) throw new AppError(401, "UNAUTHORIZED", "Scheduler secret or admin session required");
      if (!rateLimit(`reminders:${ctx.workspaceId}`, 5, 15 * 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many requests");
      workspaceId = ctx.workspaceId;
    }
    const started = Date.now();
    const result = await runReminders(new Date(), workspaceId);
    const expired = await pruneSystemLog();
    log.info("job.reminders", { ...result, expiredLogEntries: expired, ms: Date.now() - started }, { store: true }); // the health check looks for this
    return NextResponse.json({ data: result });
  } catch (e) { return errorResponse(e); }
}
