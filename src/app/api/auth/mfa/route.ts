import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { authenticator } from "otplib";
import { prisma } from "@/lib/db";
import { sha256, encryptSecret, decryptSecret } from "@/lib/crypto";
import { MAX_FAILED_LOGINS, registerFailure, requireCtx, verifyPassword } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/session-cookie";
import { CLIENT_IP_HEADER } from "@/lib/client-ip";
import { rateLimit } from "@/lib/rate-limit";
import { checkOrigin, errorResponse } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { audit } from "@/lib/audit";

/** POST {code}: complete MFA for a pending session. */
export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(await req.json());
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const s = token ? await prisma.session.findUnique({ where: { id: sha256(token) }, include: { user: true } }) : null;
    if (!s || !s.mfaPending || !s.user.mfaSecret || s.expiresAt < new Date()) throw new AppError(400, "NO_MFA", "No pending MFA challenge");
    const ip = req.headers.get(CLIENT_IP_HEADER);
    const lockedNow = () => new AppError(401, "MFA_LOCKED", `Too many wrong codes. Sign in again in 15 minutes.`);
    if (s.user.lockedUntil && s.user.lockedUntil > new Date()) { await prisma.session.deleteMany({ where: { id: s.id } }); throw lockedNow(); }
    // Count the attempt before checking it, so parallel guesses cannot all slip in under the limit
    const reserved = await prisma.user.updateMany({ where: { id: s.userId, failedLogins: { lt: MAX_FAILED_LOGINS } }, data: { failedLogins: { increment: 1 } } });
    if (!reserved.count) throw lockedNow();
    if (!authenticator.check(code, decryptSecret(s.user.mfaSecret))) {
      if (await registerFailure(s.userId, s.workspaceId, "auth.mfa_failed", ip)) { await prisma.session.deleteMany({ where: { userId: s.userId, mfaPending: true } }); throw lockedNow(); }
      throw new AppError(401, "BAD_CODE", `Invalid code. ${MAX_FAILED_LOGINS} wrong codes lock the account for 15 minutes.`);
    }
    await prisma.$transaction([
      prisma.session.update({ where: { id: s.id }, data: { mfaPending: false } }),
      prisma.user.update({ where: { id: s.userId }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } }),
    ]);
    await audit({ workspaceId: s.workspaceId, userId: s.userId, eventType: "auth.login", entityType: "User", entityId: s.userId, after: { mfa: true }, ip });
    return NextResponse.json({ data: { ok: true } });
  } catch (e) { return errorResponse(e); }
}

const alreadyOn = () => new AppError(409, "MFA_ON", "Two-step sign-in is already on. Turn it off first to set it up again.");

/** PUT: begin enrolment (returns otpauth URI). PATCH {code}: confirm & enable. DELETE {password, code}: disable. */
export async function PUT(req: NextRequest) {
  try {
    checkOrigin(req);
    const ctx = await requireCtx();
    // Starting a new enrolment replaces the secret, so it must not become a way to switch MFA off
    const secret = authenticator.generateSecret();
    const started = await prisma.user.updateMany({ where: { id: ctx.user.id, mfaEnabled: false }, data: { mfaSecret: encryptSecret(secret) } });
    if (!started.count) throw alreadyOn();
    return NextResponse.json({ data: { secret, uri: authenticator.keyuri(ctx.user.email, "Lumen PMO", secret) } });
  } catch (e) { return errorResponse(e); }
}
export async function PATCH(req: NextRequest) {
  try {
    checkOrigin(req);
    const ctx = await requireCtx();
    if (!rateLimit(`mfa-on:${ctx.user.id}`, 10, 15 * 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many attempts, try again later");
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(await req.json());
    const u = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
    if (u.mfaEnabled) throw alreadyOn(); // this page must not tell whether a code for the active secret is right
    if (!u.mfaSecret || !authenticator.check(code, decryptSecret(u.mfaSecret))) throw new AppError(401, "BAD_CODE", "Invalid code");
    const enabled = await prisma.user.updateMany({ where: { id: u.id, mfaEnabled: false, mfaSecret: u.mfaSecret }, data: { mfaEnabled: true } });
    if (!enabled.count) throw new AppError(401, "BAD_CODE", "Invalid code");
    await prisma.session.deleteMany({ where: { userId: u.id, id: { not: ctx.sessionId } } }); // they were opened with the password alone
    await audit({ workspaceId: ctx.workspaceId, userId: u.id, eventType: "auth.mfa_enabled", entityType: "User", entityId: u.id, ip: ctx.ip });
    return NextResponse.json({ data: { ok: true } });
  } catch (e) { return errorResponse(e); }
}
export async function DELETE(req: NextRequest) {
  try {
    checkOrigin(req);
    const ctx = await requireCtx();
    if (!rateLimit(`mfa-off:${ctx.user.id}`, 5, 15 * 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many attempts, try again later");
    const b = z.object({ password: z.string().min(1, "Enter your password").max(200), code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") }).parse(await req.json().catch(() => ({})));
    const u = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
    if (!u.mfaEnabled || !u.mfaSecret) throw new AppError(400, "NO_MFA", "Two-step sign-in is not on");
    const codeOk = authenticator.check(b.code, decryptSecret(u.mfaSecret));
    if (!(await verifyPassword(b.password, u.passwordHash)) || !codeOk) throw new AppError(400, "BAD_CONFIRMATION", "The password or the code is incorrect");
    await prisma.user.update({ where: { id: ctx.user.id }, data: { mfaEnabled: false, mfaSecret: null } });
    await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "auth.mfa_disabled", entityType: "User", entityId: ctx.user.id, ip: ctx.ip });
    return NextResponse.json({ data: { ok: true } });
  } catch (e) { return errorResponse(e); }
}
