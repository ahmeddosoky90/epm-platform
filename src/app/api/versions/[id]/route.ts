import { api, body } from "@/lib/api";
import { deleteVersion, updateVersion, versionPatchSchema } from "@/lib/services/setup";
export const PATCH = api(async (req, ctx, p) => updateVersion(ctx, p.id, await body(req, versionPatchSchema)));
export const DELETE = api(async (_r, ctx, p) => { await deleteVersion(ctx, p.id); return { ok: true }; });
