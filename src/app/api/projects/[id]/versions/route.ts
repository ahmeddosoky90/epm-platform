import { api, body } from "@/lib/api";
import { createVersion, versionSchema } from "@/lib/services/setup";
export const POST = api(async (req, ctx, p) => createVersion(ctx, p.id, await body(req, versionSchema)));
