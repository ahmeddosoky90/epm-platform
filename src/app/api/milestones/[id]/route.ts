import { api, body } from "@/lib/api";
import { deleteMilestone, updateMilestone, milestonePatchSchema } from "@/lib/services/setup";
export const PATCH = api(async (req, ctx, p) => updateMilestone(ctx, p.id, await body(req, milestonePatchSchema)));
export const DELETE = api(async (_r, ctx, p) => { await deleteMilestone(ctx, p.id); return { ok: true }; });
