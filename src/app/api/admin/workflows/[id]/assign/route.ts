import { z } from "zod";
import { api, body } from "@/lib/api";
import { assignWorkflow } from "@/lib/services/setup";
export const POST = api(async (req, ctx, p) => assignWorkflow(ctx, p.id, (await body(req, z.object({ projectId: z.string().uuid() }))).projectId));
