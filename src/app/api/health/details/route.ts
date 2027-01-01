import { NextRequest, NextResponse } from "next/server";
import { errorResponse, hasBearer } from "@/lib/api";
import { getCtx } from "@/lib/auth";
import { CLIENT_IP_HEADER } from "@/lib/client-ip";
import { AppError } from "@/lib/errors";
import { rateLimit } from "@/lib/rate-limit";
import { healthReport } from "@/lib/services/health";

/** Full report, for `Authorization: Bearer $HEALTH_TOKEN` or a signed-in platform administrator. 503 when a check fails. */
export async function GET(req: NextRequest) {
  try {
    if (!rateLimit(`health:${req.headers.get(CLIENT_IP_HEADER) ?? "local"}`, 20, 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many requests");
    if (!hasBearer(req, process.env.HEALTH_TOKEN) && !(await getCtx())?.user.isPlatformAdmin) throw new AppError(401, "UNAUTHORIZED", "Health token or platform administrator session required");
    const report = await healthReport();
    return NextResponse.json({ data: report }, { status: report.status === "fail" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  } catch (e) { return errorResponse(e); }
}
