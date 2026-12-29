import { z } from "zod";
import { prisma } from "@/lib/db";
import { api, body } from "@/lib/api";
import { requirePermission } from "@/lib/auth";
import { badRequest, notFound } from "@/lib/errors";
import { parse } from "@/lib/jql";
import { reportConfig } from "@/lib/reports";
import { loadProject } from "@/lib/services/access";

export const GET = api(async (_r, ctx) => { requirePermission(ctx, "report:view"); return prisma.savedReport.findMany({ where: { workspaceId: ctx.workspaceId, OR: [{ ownerId: ctx.user.id }, { shared: true }] }, orderBy: { name: "asc" } }); });
export const POST = api(async (req, ctx) => {
  requirePermission(ctx, "report:view");
  const b = await body(req, z.object({ name: z.string().trim().min(1).max(80), shared: z.boolean().default(false), config: reportConfig }));
  if (b.config.report === "issues") try { parse(b.config.jql); } catch (e) { throw badRequest(`Query error: ${(e as Error).message}`); }
  if ("project" in b.config) await loadProject(ctx, b.config.project);
  return prisma.savedReport.create({ data: { ...b, workspaceId: ctx.workspaceId, ownerId: ctx.user.id } });
});
export const DELETE = api(async (req, ctx) => {
  const r = await prisma.savedReport.deleteMany({ where: { id: req.nextUrl.searchParams.get("id") ?? "", workspaceId: ctx.workspaceId, ownerId: ctx.user.id } });
  if (!r.count) throw notFound("Report (only its owner can delete it)");
  return { ok: true };
});
