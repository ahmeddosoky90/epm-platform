import { api, body } from "@/lib/api";
import { createRequirement, requirementPatchSchema, requirementSchema, traceability, updateRequirement } from "@/lib/services/documents";
export const GET = api(async (_r, ctx, p) => traceability(ctx, p.id));
export const POST = api(async (req, ctx, p) => createRequirement(ctx, p.id, await body(req, requirementSchema)));
export const PATCH = api(async (req, ctx, p) => updateRequirement(ctx, p.id, req.nextUrl.searchParams.get("id") ?? "", await body(req, requirementPatchSchema)));
