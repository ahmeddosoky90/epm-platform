import path from "path";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { api } from "@/lib/api";
import { notFound } from "@/lib/errors";
import { getObject } from "@/lib/storage";
const TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
/** Profile pictures are visible to people who share the current workspace. */
export const GET = api(async (_r, ctx, p) => {
  const u = await prisma.user.findFirst({ where: { id: p.id, OR: [{ id: ctx.user.id }, { memberships: { some: { workspaceId: ctx.workspaceId } } }] }, select: { avatarKey: true } });
  if (!u?.avatarKey) throw notFound("Picture");
  return new NextResponse(new Uint8Array(await getObject(u.avatarKey)), { headers: { "Content-Type": TYPES[path.extname(u.avatarKey)] ?? "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" } });
});
