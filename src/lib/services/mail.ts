import type { Prisma } from "@prisma/client";
import { lookup } from "dns/promises";
import { BlockList, isIP, isIPv6 } from "net";
import { z } from "zod";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { prisma } from "../db";
import { type Ctx } from "../auth";
import { audit } from "../audit";
import { AppError, badRequest, notFound } from "../errors";
import { decryptSecret, encryptSecret } from "../crypto";
import { putObject, validateUpload, safeName } from "../storage";
import { createIssue } from "./issues";

/**
 * Personal mailbox connection (IMAP). Each person links their own mailbox; the password is
 * encrypted at rest and only ever used server-side. Works with any IMAP server
 * (Exchange/Outlook with IMAP enabled, Gmail with an app password, Dovecot, …).
 */
export const mailAccountSchema = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.\-]+$/, "Host name only"), port: z.union([z.literal(993), z.literal(143)], "Use port 993 or 143").default(993),
  secure: z.boolean().default(true), user: z.string().trim().min(1).max(200), password: z.string().max(500).optional(), allowSelfSigned: z.boolean().default(false),
});
type Cfg = { host: string; port: number; secure: boolean; user: string; allowSelfSigned: boolean };

const why = (e: unknown) => { const x = e as { authenticationFailed?: boolean; responseText?: string; message?: string }; return x.authenticationFailed ? "the server rejected the username or password" : x.responseText || x.message || "unknown error"; };

const INTERNAL = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) INTERNAL.addSubnet(net, bits, "ipv4");
const PUBLIC_V6 = new BlockList(); PUBLIC_V6.addSubnet("2000::", 3, "ipv6");
/** IPv6 has one public range (2000::/3). Addresses there that wrap an IPv4 address (6to4, Teredo) are refused as well. */
export const isPublicAddress = (ip: string) => (isIPv6(ip) ? PUBLIC_V6.check(ip, "ipv6") && !/^(2002:|2001:0{0,4}:)/i.test(ip) : !INTERNAL.check(ip, "ipv4"));

/**
 * The address of a mail server that a person typed in. Anyone may connect a mailbox, so without this check the server
 * could be used to reach machines in its own network. The connection then goes to this address, not to a second look-up.
 */
async function mailServerAddress(host: string) {
  const found = await lookup(host, { all: true }).catch(() => []);
  if (!found.length) throw badRequest(`Cannot find the mail server ${host}`);
  if (process.env.MAILBOX_ALLOW_PRIVATE !== "true" && !found.every((a) => isPublicAddress(a.address))) throw badRequest("This mail server is inside a private network. Use its public address, or ask the system administrator to allow it.");
  return found[0].address;
}

const client = async (cfg: Cfg, pass: string) => new ImapFlow({
  host: await mailServerAddress(cfg.host), ...(isIP(cfg.host) ? {} : { servername: cfg.host }), port: cfg.port, secure: cfg.secure, auth: { user: cfg.user, pass }, logger: false,
  tls: { rejectUnauthorized: !cfg.allowSelfSigned }, socketTimeout: 30_000, greetingTimeout: 15_000, connectionTimeout: 15_000,
});

async function account(ctx: Ctx) {
  return prisma.integrationAccount.findFirst({ where: { workspaceId: ctx.workspaceId, ownerId: ctx.user.id, kind: "IMAP" } });
}

export async function mailStatus(ctx: Ctx) {
  const a = await account(ctx);
  return a ? { connected: true, ...(a.config as Cfg) } : { connected: false };
}

async function withImap<T>(ctx: Ctx, fn: (c: ImapFlow) => Promise<T>) {
  const a = await account(ctx);
  if (!a?.secretEnc) throw badRequest("Connect your mailbox first");
  const c = await client(a.config as Cfg, decryptSecret(a.secretEnc));
  c.on("error", () => {}); // a lost connection also fails the running command; without a listener it would end the process
  try { await c.connect(); }
  catch (e) { throw new AppError(502, "MAIL_CONNECT", `Could not sign in to ${(a.config as Cfg).host}: ${why(e)}`); }
  try { return await fn(c); } finally { await c.logout().catch(() => {}); }
}

export async function saveMailAccount(ctx: Ctx, b: z.infer<typeof mailAccountSchema>) {
  const existing = await account(ctx);
  const { password, ...cfg } = b;
  // The stored password stays with the server it was entered for
  const same = existing && (Object.keys(cfg) as (keyof Cfg)[]).every((k) => (existing.config as Cfg)[k] === cfg[k]);
  const pass = password || (same && existing.secretEnc ? decryptSecret(existing.secretEnc) : "");
  if (!pass) throw badRequest(existing ? "Enter the password again when you change the mailbox settings" : "Password is required");
  // Verify before saving so people find out about wrong settings straight away
  const c = await client(cfg, pass);
  c.on("error", () => {});
  try { await c.connect(); await c.logout(); }
  catch (e) { throw badRequest(`Sign-in failed: ${why(e)}. Check host, port, TLS and that IMAP is enabled for this mailbox.`); }
  const data = { config: cfg, secretEnc: encryptSecret(pass), name: `${cfg.user}@${cfg.host}` };
  const a = existing ? await prisma.integrationAccount.update({ where: { id: existing.id }, data }) : await prisma.integrationAccount.create({ data: { ...data, workspaceId: ctx.workspaceId, ownerId: ctx.user.id, kind: "IMAP" } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "integration.mail_connected", entityType: "IntegrationAccount", entityId: a.id, after: cfg, ip: ctx.ip });
  return { connected: true, ...cfg };
}

export async function disconnectMail(ctx: Ctx) {
  const a = await account(ctx);
  if (!a) return;
  await prisma.integrationAccount.delete({ where: { id: a.id } });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "integration.mail_disconnected", entityType: "IntegrationAccount", entityId: a.id, ip: ctx.ip });
}

export async function listMessages(ctx: Ctx, opts: { folder?: string; q?: string; limit?: number } = {}) {
  return withImap(ctx, async (c) => {
    const folder = opts.folder || "INBOX";
    const lock = await c.getMailboxLock(folder);
    try {
      const box = c.mailbox as { exists: number } | false;
      const total = box ? box.exists : 0;
      if (!total) return { folder, total: 0, messages: [] };
      const limit = opts.limit ?? 40;
      const found = opts.q ? (((await c.search({ or: [{ subject: opts.q }, { from: opts.q }, { body: opts.q }] }, { uid: true })) || []) as number[]).slice(-limit) : null;
      const range = found ?? `${Math.max(1, total - limit + 1)}:*`; // without a search, the newest by position
      const out: { uid: number; subject: string; from: string; date: string | null; seen: boolean; hasAttachments: boolean }[] = [];
      if (range.length) for await (const m of c.fetch(range, { envelope: true, flags: true, bodyStructure: true }, { uid: !!found })) {
        if (out.length >= limit + 20) { c.close(); throw badRequest("The mail server sent more messages than it was asked for"); } // a few may arrive while the list is read
        const from = m.envelope?.from?.[0];
        const sent = m.envelope?.date ? new Date(m.envelope.date) : null;
        const hasAtt = JSON.stringify(m.bodyStructure ?? {}).includes('"disposition":"attachment"');
        out.push({ uid: m.uid, subject: (m.envelope?.subject ?? "(no subject)").slice(0, 500), from: (from ? (from.name ? `${from.name} <${from.address}>` : from.address ?? "") : "").slice(0, 300), date: sent && !isNaN(sent.getTime()) ? sent.toISOString() : null, seen: !!m.flags?.has("\\Seen"), hasAttachments: hasAtt });
      }
      return { folder, total, messages: out.reverse() };
    } finally { lock.release(); }
  });
}

/** A message is held in memory while it is read. */
const MESSAGE_MAX_MB = 25;
const reading = new Set<string>();
/** One message at a time per person. */
async function oneAtATime<T>(ctx: Ctx, fn: () => Promise<T>) {
  if (reading.has(ctx.user.id)) throw new AppError(429, "BUSY", "Another message is still opening. Try again in a moment.");
  reading.add(ctx.user.id);
  try { return await fn(); } finally { reading.delete(ctx.user.id); }
}
async function fetchParsed(c: ImapFlow, folder: string, uid: number) {
  const lock = await c.getMailboxLock(folder);
  try {
    const head = await c.fetchOne(String(uid), { size: true }, { uid: true });
    if (!head) throw notFound("Message");
    const tooLarge = () => badRequest(`This message is larger than ${MESSAGE_MAX_MB} MB. Open it in your mail program.`);
    if ((head.size ?? 0) > MESSAGE_MAX_MB * 1024 * 1024) throw tooLarge();
    // The size is the mail server's own statement, so the download is limited as well
    const m = await c.fetchOne(String(uid), { source: { maxLength: MESSAGE_MAX_MB * 1024 * 1024 + 1 } }, { uid: true });
    if (!m || !m.source) throw notFound("Message");
    if (m.source.length > MESSAGE_MAX_MB * 1024 * 1024) throw tooLarge();
    return await simpleParser(m.source);
  } finally { lock.release(); }
}

const toText = (p: Awaited<ReturnType<typeof simpleParser>>) => (p.text ?? (typeof p.html === "string" ? p.html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : "")).trim();

/** Message as plain text only (HTML is converted, never rendered, so mail cannot inject script into the app). */
export async function readMessage(ctx: Ctx, uid: number, folder = "INBOX") {
  return oneAtATime(ctx, () => withImap(ctx, async (c) => {
    const p = await fetchParsed(c, folder, uid);
    return { uid, subject: p.subject ?? "(no subject)", from: p.from?.text ?? "", to: Array.isArray(p.to) ? p.to.map((t) => t.text).join(", ") : p.to?.text ?? "", date: p.date?.toISOString() ?? null, text: toText(p).slice(0, 100_000), attachments: p.attachments.map((a) => ({ filename: a.filename ?? "attachment", size: a.size, contentType: a.contentType })) };
  }));
}

export const emailToIssueSchema = z.object({ uid: z.number().int().positive(), folder: z.string().max(200).default("INBOX"), projectKey: z.string().min(2).max(10), typeId: z.string().uuid(), priority: z.enum(["Blocker", "Critical", "High", "Medium", "Low"]).default("Medium"), includeAttachments: z.boolean().default(true) });

/** Creates an issue from an email: subject → summary, body → description, attachments copied to the issue. */
export async function emailToIssue(ctx: Ctx, b: z.infer<typeof emailToIssueSchema>) {
  const p = await oneAtATime(ctx, () => withImap(ctx, (c) => fetchParsed(c, b.folder, b.uid)));
  const header = `From: ${p.from?.text ?? ""}\nDate: ${p.date?.toISOString() ?? ""}\nSubject: ${p.subject ?? ""}\n\n`;
  const issue = await createIssue(ctx, b.projectKey, { summary: (p.subject || "Email without subject").slice(0, 255), description: (header + toText(p)).slice(0, 50_000), typeId: b.typeId, priority: b.priority, labels: ["email"], dueDate: null, startDate: null });
  const skipped: string[] = [], saved: Prisma.AttachmentCreateManyInput[] = [];
  if (b.includeAttachments) for (const a of p.attachments.slice(0, 20)) {
    const name = a.filename ?? "attachment.bin";
    try { validateUpload(name, a.content); } catch (e) { skipped.push(`${name}: ${(e as Error).message}`); continue; }
    const obj = await putObject(`issues/${issue.id}`, name, a.content, a.contentType || "application/octet-stream");
    saved.push({ issueId: issue.id, fileName: safeName(name), mimeType: a.contentType || "application/octet-stream", sizeBytes: obj.size, storageKey: obj.key, uploadedById: ctx.user.id });
  }
  if (saved.length) await prisma.attachment.createMany({ data: saved });
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "integration.email_to_issue", entityType: "Issue", entityId: issue.id, after: { key: issue.key, messageId: p.messageId, attachments: p.attachments.length, skipped }, ip: ctx.ip });
  return { key: issue.key, skipped };
}
