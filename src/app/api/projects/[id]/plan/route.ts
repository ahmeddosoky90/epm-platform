import { api, body } from "@/lib/api";
import { visibleProject } from "@/lib/services/access";
import { createTask, getPlan, taskSchema } from "@/lib/services/plan";
export const GET = api(async (_r, ctx, p) => { const { project, ...rest } = await getPlan(ctx, p.id); return { ...rest, project: visibleProject(ctx, project) }; });
export const POST = api(async (req, ctx, p) => createTask(ctx, p.id, await body(req, taskSchema)));
