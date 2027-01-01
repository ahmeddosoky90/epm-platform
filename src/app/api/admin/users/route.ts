import { api, body } from "@/lib/api";
import { createUser, listMembers, userCreateSchema } from "@/lib/services/admin";
export const GET = api(async (_r, ctx) => listMembers(ctx));
export const POST = api(async (req, ctx) => createUser(ctx, await body(req, userCreateSchema)));
