import { z } from "zod";
import { api, body } from "@/lib/api";
import { deleteComment, editComment } from "@/lib/services/issues";
export const PATCH = api(async (req, ctx, p) => editComment(ctx, p.id, p.commentId, (await body(req, z.object({ body: z.string().trim().min(1).max(20000) }))).body));
export const DELETE = api(async (_r, ctx, p) => { await deleteComment(ctx, p.id, p.commentId); return { ok: true }; });
