import { z } from "zod";
import { api, body } from "@/lib/api";
import { addTeamToProject } from "@/lib/services/setup";
export const POST = api(async (req, ctx, p) => { const b = await body(req, z.object({ teamId: z.string().uuid(), projectRole: z.enum(["Manager", "Member", "Viewer"]).default("Member") })); return addTeamToProject(ctx, p.id, b.teamId, b.projectRole); });
