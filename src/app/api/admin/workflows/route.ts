import { api, body } from "@/lib/api";
import { createWorkflow, workflowCreateSchema } from "@/lib/services/setup";
export const POST = api(async (req, ctx) => createWorkflow(ctx, await body(req, workflowCreateSchema)));
