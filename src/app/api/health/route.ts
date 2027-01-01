import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

/**
 * Public probe for Render and the keep-awake job: 200 when the app and the database answer, 503 otherwise.
 * It says nothing else, because anyone can call it. The full report is GET /api/health/details.
 */
export async function GET() {
  const ok = await prisma.$queryRaw`SELECT 1`.then(() => true, () => false);
  return NextResponse.json({ status: ok ? "ok" : "fail" }, { status: ok ? 200 : 503 });
}
