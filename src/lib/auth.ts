import { redirect } from "next/navigation";
import "server-only";
import { cookies, headers } from "next/headers";
import { prisma } from "./db";
import { randomToken, sha256 } from "./crypto";
import { AppError, forbidden, unauthorized } from "./errors";
import { hasPermission, type Permission } from "./rbac/permissions";
import { audit } from "./audit";
import { CLIENT_IP_HEADER } from "./client-ip";
import { tagRequest } from "./log";
import { SESSION_COOKIE } from "./session-cookie";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "./password-hash";
export { hashPassword, verifyPassword };

const TTL_HOURS = Number(process.env.SESSION_TTL_HOURS ?? 12);
const IDLE_MINUTES = Number(process.env.SESSION_IDLE_MINUTES ?? 60);
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

export interface PasswordPolicy { minLength: number; requireUpper: boolean; requireLower: boolean; requireDigit: boolean; requireSymbol: boolean }
export const PASSWORD_POLICY: PasswordPolicy = {
  minLength: Number(process.env.PASSWORD_MIN_LENGTH ?? 10),
  requireUpper: true, requireLower: true, requireDigit: true, requireSymbol: true,
};

export function validatePassword(pw: string, policy = PASSWORD_POLICY): string[] {
  const errs: string[] = [];
  if (pw.length < policy.minLength) errs.push(`At least ${policy.minLength} characters`);
  if (policy.requireUpper && !/[A-Z]/.test(pw)) errs.push("An uppercase letter");
  if (policy.requireLower && !/[a-z]/.test(pw)) errs.push("A lowercase letter");
  if (policy.requireDigit && !/\d/.test(pw)) errs.push("A digit");
  if (policy.requireSymbol && !/[^A-Za-z0-9]/.test(pw)) errs.push("A symbol");
  return errs;
}


export async function createSession(userId: string, workspaceId: string | null, mfaPending: boolean) {
  const token = randomToken();
  const h = await headers();
  await prisma.session.create({
    data: {
      id: sha256(token), userId, workspaceId, mfaPending,
      ip: h.get(CLIENT_IP_HEADER),
      userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
      expiresAt: new Date(Date.now() + TTL_HOURS * 3600_000),
    },
  });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/",
    secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false",
    maxAge: TTL_HOURS * 3600,
  });
  return token;
}

export async function destroySession() {
  const c = await cookies();
  const token = c.get(SESSION_COOKIE)?.value;
  if (token) await prisma.session.deleteMany({ where: { id: sha256(token) } });
  c.delete(SESSION_COOKIE);
}

export interface Ctx {
  user: { id: string; name: string; email: string; isPlatformAdmin: boolean; avatarUrl: string | null; locale: string };
  sessionId: string;
  workspaceId: string;
  workspace: { id: string; name: string; currency: string; timezone: string; locale: string };
  roleKey: string;
  roleName: string;
  permissions: string[];
  ip: string | null;
  userAgent: string | null;
}

/** Resolve session from cookie; returns null if not signed in (or session expired/idle). */
export async function getCtx(): Promise<Ctx | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const s = await prisma.session.findUnique({ where: { id: sha256(token) }, include: { user: true } });
  if (!s || s.mfaPending) return null;
  const now = Date.now();
  if (s.expiresAt.getTime() < now || now - s.lastSeenAt.getTime() > IDLE_MINUTES * 60_000) {
    await prisma.session.delete({ where: { id: s.id } }).catch(() => {});
    return null;
  }
  // Resolve workspace: the session's selection, else the user's first membership.
  let member = s.workspaceId
    ? await prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: s.workspaceId, userId: s.userId } }, include: { role: true, workspace: true } })
    : null;
  if (!member?.isActive) member = await prisma.workspaceMember.findFirst({ where: { userId: s.userId, isActive: true }, include: { role: true, workspace: true }, orderBy: { createdAt: "asc" } });
  if (!member) return null;
  if (now - s.lastSeenAt.getTime() > 60_000 || s.workspaceId !== member.workspaceId) {
    await prisma.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date(), workspaceId: member.workspaceId } });
  }
  tagRequest({ userId: s.userId, workspaceId: member.workspaceId });
  const h = await headers();
  const perms = s.user.isPlatformAdmin ? ["*"] : member.role.permissions;
  return {
    user: { id: s.user.id, name: s.user.name, email: s.user.email, isPlatformAdmin: s.user.isPlatformAdmin, avatarUrl: s.user.avatarUrl, locale: s.user.locale },
    sessionId: s.id,
    workspaceId: member.workspaceId,
    workspace: { id: member.workspace.id, name: member.workspace.name, currency: member.workspace.currency, timezone: member.workspace.timezone, locale: member.workspace.locale },
    roleKey: member.role.key,
    roleName: member.role.name,
    permissions: perms,
    ip: h.get(CLIENT_IP_HEADER),
    userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
  };
}

/** For pages: an expired session goes to sign-in. Throwing here instead would leave an open app on an error whose "Try again" can never work. */
export async function pageCtx(): Promise<Ctx> {
  return (await getCtx()) ?? redirect("/login");
}

/** For API routes: an expired session is a 401. */
export async function requireCtx(): Promise<Ctx> {
  const ctx = await getCtx();
  if (!ctx) throw unauthorized();
  return ctx;
}

export const can = (ctx: Ctx, p: Permission) => hasPermission(ctx.permissions, p);
export function requirePermission(ctx: Ctx, p: Permission) {
  if (!can(ctx, p)) throw forbidden(`Missing permission: ${p}`);
}

/** One failed password or MFA code. Locks the account after MAX_FAILED_LOGINS in a row. Returns true when it is now locked. */
export async function registerFailure(userId: string, workspaceId: string | null | undefined, kind: "auth.login_failed" | "auth.mfa_failed", ip: string | null) {
  // The MFA route has already counted its attempt before checking the code
  const { failedLogins } = kind === "auth.mfa_failed" ? await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { failedLogins: true } })
    : await prisma.user.update({ where: { id: userId }, data: { failedLogins: { increment: 1 } }, select: { failedLogins: true } });
  const locked = failedLogins >= MAX_FAILED_LOGINS;
  if (locked) await prisma.user.update({ where: { id: userId }, data: { lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000), failedLogins: 0 } });
  await audit({ workspaceId, userId, eventType: locked ? "auth.locked" : kind, entityType: "User", entityId: userId, after: locked ? { after: kind } : undefined, ip });
  return locked;
}

/**
 * Login with lockout after repeated failures. Returns whether MFA is still needed. A wrong password, an unknown
 * email and a locked account all give the same answer, so the page cannot be used to find out who has an account.
 */
export async function login(email: string, password: string): Promise<{ mfaRequired: boolean }> {
  const ip = (await headers()).get(CLIENT_IP_HEADER);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  const generic = new AppError(401, "INVALID_CREDENTIALS", `Email or password is incorrect. After ${MAX_FAILED_LOGINS} failed attempts an account is locked for ${LOCKOUT_MINUTES} minutes.`);
  if (!user) { await verifyAgainstDummy(password, ip); throw generic; }
  const ok = await verifyPassword(password, user.passwordHash, ip);
  if (user.lockedUntil && user.lockedUntil > new Date()) throw generic;
  const member = await prisma.workspaceMember.findFirst({ where: { userId: user.id }, orderBy: [{ isActive: "desc" }, { createdAt: "asc" }] });
  if (!ok) { await registerFailure(user.id, member?.workspaceId, "auth.login_failed", ip); throw generic; }
  if (!member?.isActive) throw new AppError(403, "INACTIVE", "This account has been deactivated");
  // With MFA the failure counter is only cleared once the code is right; otherwise the password step would reset it for a code guesser.
  // The password check can wait in a queue, so the account is looked at again: a lock set meanwhile stays, and a changed password or a new second factor counts.
  const unchanged = { id: user.id, passwordHash: user.passwordHash, mfaEnabled: user.mfaEnabled };
  const open = await prisma.user.updateMany({ where: { ...unchanged, OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }] }, data: user.mfaEnabled ? { lockedUntil: null } : { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  if (!open.count) throw generic;
  const token = await createSession(user.id, member.workspaceId, user.mfaEnabled);
  if (!(await prisma.user.count({ where: unchanged }))) { await prisma.session.deleteMany({ where: { id: sha256(token) } }); throw generic; }
  await setLanguageCookie(user.locale);
  await audit({ workspaceId: member.workspaceId, userId: user.id, eventType: user.mfaEnabled ? "auth.password_ok_mfa_pending" : "auth.login", entityType: "User", entityId: user.id, ip });
  return { mfaRequired: user.mfaEnabled };
}

/** The saved language follows the user to every browser they sign in on. */
export async function setLanguageCookie(locale: string) {
  (await cookies()).set("epm_lang", locale === "ar" ? "ar" : "en", { path: "/", sameSite: "lax", maxAge: 365 * 86400 });
}

/** For server-rendered pages: send the user to a friendly "no access" page (error messages are hidden in production). */
export function pagePermission(ctx: Ctx, p: Permission) {
  if (!can(ctx, p)) redirect(`/denied?need=${encodeURIComponent(p)}`);
}
