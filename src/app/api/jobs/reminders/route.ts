import { NextRequest, NextResponse } from "next/server";
import { errorResponse, hasBearer } from "@/lib/api";
import { getCtx, can } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { pruneSystemLog } from "@/lib/services/system-log";
import { runReminders } from "@/lib/services/reminders";

/** Run by a scheduler with header `Authorization: Bearer $CRON_SECRET`, or manually by a workspace admin. */
export async function POST(req: NextRequest) {
  try {
    if (!hasBearer(req, process.env.CRON_SECRET)) {
      const ctx = await getCtx();
      if (!ctx || !can(ctx, "admin:workspace")) throw new AppError(401, "UNAUTHORIZED", "Scheduler secret or admin session required");
    }
    const started = Date.now();
    const result = await runReminders();
    const expired = await pruneSystemLog();
    log.info("job.reminders", { ...result, expiredLogEntries: expired, ms: Date.now() - started }, { store: true }); // the health check looks for this
    return NextResponse.json({ data: result });
  } catch (e) { return errorResponse(e); }
}
