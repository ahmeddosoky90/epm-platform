import { z } from "zod";
import { signedAmount } from "@/lib/validation";
import { prisma } from "@/lib/db";
import { api, body } from "@/lib/api";
import { loadProject, visibleChange } from "@/lib/services/access";
import { createChangeRequest } from "@/lib/services/governance";
export const GET = api(async (_r, ctx, p) => {
  const project = await loadProject(ctx, p.id);
  const rows = await prisma.changeRequest.findMany({ where: { projectId: project.id }, include: { approvals: true }, orderBy: { number: "desc" } });
  return rows.map((r) => visibleChange(ctx, project, r));
});
export const POST = api(async (req, ctx, p) => createChangeRequest(ctx, p.id, await body(req, z.object({
  title: z.string().trim().min(3).max(200), description: z.string().max(10000).optional(), category: z.enum(["Scope", "Schedule", "Budget", "Resource", "Quality", "Other"]),
  justification: z.string().max(5000).optional(), scopeImpact: z.string().max(5000).optional(), scheduleImpactDays: z.number().int().min(-365).max(3650).default(0),
  financialImpact: signedAmount.default("0"), resourceImpact: z.string().max(2000).optional(), riskImpact: z.string().max(2000).optional(),
}))));
