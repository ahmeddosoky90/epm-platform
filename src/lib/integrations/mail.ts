import { randomUUID } from "crypto";
import nodemailer from "nodemailer";
import { prisma } from "../db";
import { log } from "../log";

/**
 * Outgoing email. Three real transports, nothing is faked:
 *   1. Brevo HTTPS API, when BREVO_API_KEY is set. For hosts that block SMTP ports (e.g. Render's free tier).
 *   2. Gmail through the send-mail Supabase function (supabase/functions/send-mail), when MAIL_RELAY_URL is set. Also HTTPS only.
 *   3. SMTP (nodemailer), when SMTP_HOST is set. Office 365 (smtp.office365.com:587), Gmail (app password) or any relay.
 * The sender is the Gmail account for option 2. Otherwise it is MAIL_FROM, falling back to SMTP_FROM, then SMTP_USER. "Name <address>" or a bare address.
 * With no transport configured, email is disabled and callers are told so.
 */
export const mailProvider = (): "brevo" | "gmail" | "smtp" | null =>
  process.env.BREVO_API_KEY ? "brevo" : process.env.MAIL_RELAY_URL ? "gmail" : process.env.SMTP_HOST ? "smtp" : null;
export const mailConfigured = () => mailProvider() !== null;

const fromHeader = () => process.env.MAIL_FROM || process.env.SMTP_FROM || process.env.SMTP_USER || "";

/** Splits `Name <a@b.c>` into its parts. */
export function parseAddress(v: string): { name?: string; email: string } {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<\s*([^>\s]+)\s*>\s*$/);
  if (m) return { name: m[1].trim() || undefined, email: m[2] };
  return { email: v.trim() };
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === "true",
      requireTLS: process.env.SMTP_ALLOW_PLAINTEXT !== "true", // password links must not cross the network in clear text
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

async function sendViaBrevo(m: { to: string; subject: string; text: string; html?: string }) {
  const from = fromHeader();
  if (!from) throw new Error("MAIL_FROM is not set (use the sender address verified in Brevo)");
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY!, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: parseAddress(from), to: [{ email: m.to }], subject: m.subject, textContent: m.text, ...(m.html ? { htmlContent: m.html } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Brevo returned ${res.status}${body ? `: ${body.slice(0, 300)}` : ""}`);
  }
  return (await res.json().catch(() => ({}))) as { messageId?: string };
}

/** Stores the message, then asks the function to send it. The function reads the message from the database, so only its id travels. */
async function sendViaRelay(m: { to: string; subject: string; text: string; html?: string }) {
  const { id } = await prisma.mailOutbox.create({ data: { to: m.to, subject: m.subject, text: m.text, html: m.html ?? null }, select: { id: true } });
  try {
    const res = await fetch(process.env.MAIL_RELAY_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(30_000) });
    const body = (await res.json().catch(() => ({}))) as { messageId?: string; error?: string };
    if (!res.ok) throw new Error(`Gmail sending failed (${res.status})${body.error ? `: ${body.error}` : ""}`);
    return body;
  } finally {
    // Already gone after a send. This clears it when the function never got to it, because messages can hold password links.
    await prisma.mailOutbox.deleteMany({ where: { id } }).catch((e) => log.error("mail.outbox_not_cleared", { id }, e));
  }
}

export async function sendMail(m: { to: string; subject: string; text: string; html?: string }) {
  const provider = mailProvider();
  if (!provider) throw new Error("Outgoing email is not configured");
  try {
    if (provider === "brevo") return await sendViaBrevo(m);
    if (provider === "gmail") return await sendViaRelay(m);
    return await getTransport().sendMail({ from: fromHeader(), ...m });
  } catch (e) { log.error("mail.failed", { provider }, e); throw e; }
}

/** Checks the mail service without sending anything. Throws with the reason when it cannot send. */
export async function checkMail(): Promise<string> {
  const provider = mailProvider(), signal = AbortSignal.timeout(10_000);
  if (provider === "smtp") { await getTransport().verify(); return "the SMTP server accepts our sign-in"; }
  if (provider === "brevo") {
    const res = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": process.env.BREVO_API_KEY!, accept: "application/json" }, signal });
    if (!res.ok) throw new Error(`Brevo returned ${res.status}`);
    return "Brevo accepts our key";
  }
  // The function looks for its Gmail settings before the message, so an id that does not exist proves that it runs, has them and reaches the database.
  const res = await fetch(process.env.MAIL_RELAY_URL!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: randomUUID() }), signal });
  const { error } = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status !== 404 || !error?.startsWith("Message not found")) throw new Error(`The send-mail function returned ${res.status}${error ? `: ${error}` : ""}`);
  return "the send-mail function is running and has its Gmail settings";
}
