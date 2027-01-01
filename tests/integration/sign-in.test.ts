/** Sign-in, two-step sign-in and password links, through the real routes and database. */
import { NextRequest } from "next/server";
import { authenticator } from "otplib";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), set: (k: string, v: string) => jar.set(k, v), delete: (k: string) => jar.delete(k) }),
}));

import { PATCH as completeReset } from "@/app/api/auth/reset/route";
import { PUT as changePassword } from "@/app/api/auth/password/route";
import { PATCH as confirmMfa, PUT as startMfa } from "@/app/api/auth/mfa/route";
import { hashPassword, login } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { prisma } from "@/lib/db";

const email = "sign-in-test@epm.local", password = "First-Password-1!";
const call = async (fn: unknown, method: string, body?: unknown) => {
  const res: Response = await (fn as (r: NextRequest, c: unknown) => Promise<Response>)(new NextRequest("http://localhost:3000/api", { method, headers: { origin: "http://localhost:3000", host: "localhost:3000" }, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({}) });
  return { status: res.status, data: (await res.json()).data };
};
const user = () => prisma.user.findUniqueOrThrow({ where: { email }, include: { sessions: true } });

beforeEach(async () => {
  jar.clear(); await prisma.user.deleteMany({ where: { email } });
  const role = await prisma.role.findFirstOrThrow({ where: { key: "TEAM_MEMBER", workspaceId: { not: null } } });
  await prisma.user.create({ data: { email, name: "Sign In", passwordHash: await hashPassword(password), homeWorkspaceId: role.workspaceId, memberships: { create: { workspaceId: role.workspaceId!, roleId: role.id } } } });
});
afterAll(async () => { await prisma.user.deleteMany({ where: { email } }); await prisma.$disconnect(); });

it("turning on two-step sign-in ends other sessions, and its codes cannot be guessed there afterwards", async () => {
  await login(email, password); jar.clear(); await login(email, password);
  expect((await user()).sessions).toHaveLength(2);
  const { secret } = (await call(startMfa, "PUT")).data;
  expect((await call(confirmMfa, "PATCH", { code: authenticator.generate(secret) })).status).toBe(200);
  expect((await user()).sessions).toHaveLength(1);
  expect((await call(confirmMfa, "PATCH", { code: authenticator.generate(secret) })).status).toBe(409);
  expect((await call(startMfa, "PUT")).status).toBe(409);
  expect((await user()).mfaEnabled).toBe(true);
});

it("a sign-in that was waiting does not remove a lock set meanwhile", async () => {
  const waiting = login(email, password);
  await prisma.user.update({ where: { email }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
  await expect(waiting).rejects.toThrow();
  expect((await user()).lockedUntil).not.toBeNull();
  expect((await user()).sessions).toHaveLength(0);
});

it("changing the password works, and only from a session that still exists", async () => {
  await login(email, password);
  expect((await call(changePassword, "PUT", { current: password, next: "Second-Password-2!" })).status).toBe(200);
  await expect(login(email, password)).rejects.toThrow();
  await expect(login(email, "Second-Password-2!")).resolves.toEqual({ mfaRequired: false });
});

describe("password links", () => {
  const link = async (shown: boolean) => { const token = `token-for-the-test-${shown}-${Date.now()}`; await prisma.passwordResetToken.create({ data: { id: sha256(token), userId: (await user()).id, shown, expiresAt: new Date(Date.now() + 60_000) } }); return token; };
  it("an emailed link proves the address and removes what someone else set up", async () => {
    await prisma.user.update({ where: { email }, data: { mfaEnabled: true, mfaSecret: "x" } });
    expect((await call(completeReset, "PATCH", { token: await link(false), password: "Third-Password-3!" })).status).toBe(200);
    const u = await user(); expect(u.emailVerifiedAt).not.toBeNull(); expect(u.mfaEnabled).toBe(false);
  });
  it("a link that an administrator saw proves nothing and disconnects the mailbox", async () => {
    const u = await user();
    await prisma.integrationAccount.create({ data: { workspaceId: u.homeWorkspaceId!, ownerId: u.id, kind: "IMAP", name: "box", config: {} } });
    expect((await call(completeReset, "PATCH", { token: await link(true), password: "Third-Password-3!" })).status).toBe(200);
    expect((await user()).emailVerifiedAt).toBeNull();
    expect(await prisma.integrationAccount.count({ where: { ownerId: u.id } })).toBe(0);
  });
});
