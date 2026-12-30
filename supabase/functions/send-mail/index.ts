/**
 * Sends one queued email through Gmail. Runs as a Supabase Edge Function because Render's free tier blocks the SMTP ports.
 *
 * The app writes the message to "MailOutbox" and calls this function with the row's id. The function takes nothing else from
 * the caller, so knowing its public URL is not enough to send mail: the id is random, works once and expires after 5 minutes.
 * That is why it is deployed with verify_jwt off.
 *
 * Function secrets: GMAIL_USER (the Gmail address) and GMAIL_APP_PASSWORD (a Google app password, not the account password).
 */
import nodemailer from "npm:nodemailer@7.0.12";
import postgres from "npm:postgres@3.4.7";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false, idle_timeout: 20 });
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply(405, { error: "Use POST" });
  const { id } = await req.json().catch(() => ({ id: null }));
  if (typeof id !== "string" || !UUID.test(id)) return reply(400, { error: "Invalid message id" });

  const user = Deno.env.get("GMAIL_USER")?.trim();
  const pass = Deno.env.get("GMAIL_APP_PASSWORD")?.replace(/\s/g, "");
  if (!user || !pass) return reply(503, { error: "GMAIL_USER and GMAIL_APP_PASSWORD are not set in Supabase" });

  // Taking the row and removing it is one statement, so a repeated call cannot send the message twice.
  const [m] = await sql`delete from public."MailOutbox" where id = ${id} and "createdAt" > (now() at time zone 'utc') - interval '5 minutes' returning "to", subject, text, html`;
  if (!m) return reply(404, { error: "Message not found or expired" });
  try {
    const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass }, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 });
    const info = await transport.sendMail({ from: { name: "Lumen PMO", address: user }, to: m.to, subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}) });
    return reply(200, { messageId: info.messageId });
  } catch (e) {
    return reply(502, { error: (e as Error).message.slice(0, 300) });
  }
});
