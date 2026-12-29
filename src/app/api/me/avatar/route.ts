import path from "path";
import { prisma } from "@/lib/db";
import { api } from "@/lib/api";
import { audit } from "@/lib/audit";
import { badRequest } from "@/lib/errors";
import { readForm } from "@/lib/http";
import { putObject, validateUpload } from "@/lib/storage";

const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
export const POST = api(async (req, ctx) => {
  const file = (await readForm(req, 2)).get("file");
  if (!(file instanceof File)) throw badRequest("Choose a picture");
  const type = TYPES[path.extname(file.name).toLowerCase()];
  if (!type) throw badRequest("Use a PNG, JPG or WebP picture");
  if (file.size > 2 * 1024 * 1024) throw badRequest("The picture is larger than 2 MB");
  const bytes = Buffer.from(await file.arrayBuffer()); validateUpload(file.name, bytes);
  const obj = await putObject(`avatars/${ctx.user.id}`, file.name, bytes, type);
  const avatarUrl = `/api/users/${ctx.user.id}/avatar?v=${Date.now().toString(36)}`;
  await prisma.user.update({ where: { id: ctx.user.id }, data: { avatarKey: obj.key, avatarUrl } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "user.avatar_changed", entityType: "User", entityId: ctx.user.id, ip: ctx.ip });
  return { avatarUrl };
});
export const DELETE = api(async (_r, ctx) => { await prisma.user.update({ where: { id: ctx.user.id }, data: { avatarKey: null, avatarUrl: null } }); return { ok: true }; });
