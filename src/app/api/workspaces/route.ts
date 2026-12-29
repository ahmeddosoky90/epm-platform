import { api, body } from "@/lib/api";
import { createWorkspace, workspaceSchema } from "@/lib/services/setup";
export const POST = api(async (req, ctx) => createWorkspace(ctx, await body(req, workspaceSchema)));
