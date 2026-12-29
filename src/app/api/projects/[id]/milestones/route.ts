import { api, body } from "@/lib/api";
import { createMilestone, milestoneSchema } from "@/lib/services/setup";
export const POST = api(async (req, ctx, p) => createMilestone(ctx, p.id, await body(req, milestoneSchema)));
