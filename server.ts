/**
 * Custom server: Next.js app + WebSocket endpoint for browser SSH terminals.
 *   npm run dev   → development
 *   npm start     → production (after `npm run build`)
 * WebSockets (one-time ticket from POST /api/tech/connections/:id/ticket):
 *   /ws/ssh?ticket=…   SSH terminal (xterm.js ⇄ ssh2)
 *   /ws/rdp?ticket=…   RDP in the browser (guacamole-common-js ⇄ guacd ⇄ RDP server)
 */
import { createServer, type IncomingMessage } from "http";
import { parse } from "url";
import next from "next";
import { WebSocketServer, type WebSocket } from "ws";
import { prisma } from "./src/lib/db";
import { consumeTicket } from "./src/lib/tech/tickets";
import { connectSsh } from "./src/lib/tech/ssh";
import { guacdConnect, splitInstructions, encode } from "./src/lib/tech/guac";
import { decryptSecret } from "./src/lib/crypto";
import { audit } from "./src/lib/audit";
import { CLIENT_IP_HEADER } from "./src/lib/client-ip";
import { applyProxyHeaders } from "./src/lib/edge-proxy";
import { hasPermission } from "./src/lib/rbac/permissions";
import { flushLog, log, newScope, runInScope, tagRequest, type RequestScope } from "./src/lib/log";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);
const IDLE_MS = Number(process.env.TECH_IDLE_MINUTES ?? 30) * 60_000;
const app = next({ dev });
const handle = app.getRequestHandler();
const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS ?? 5000);

function originOk(req: IncomingMessage) {
  const origin = req.headers.origin; if (!origin) return false;
  const host = (req.headers["x-forwarded-host"] as string) ?? req.headers.host;
  try { return new URL(origin).host === host; } catch { return false; }
}

async function authorise(ws: WebSocket, req: IncomingMessage, ticketId: string, protocol: string) {
  const ip = (req.headers[CLIENT_IP_HEADER] as string | undefined) ?? null;
  const t = consumeTicket(ticketId);
  if (!t) { ws.close(4401, "Invalid or expired ticket"); return null; }
  const [user, member, conn] = await Promise.all([
    prisma.user.findUnique({ where: { id: t.userId } }),
    prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: t.workspaceId, userId: t.userId } }, include: { role: true } }),
    prisma.techConnection.findFirst({ where: { id: t.connectionId, workspaceId: t.workspaceId } }),
  ]);
  const perms = user?.isPlatformAdmin ? ["*"] : member?.role.permissions ?? [];
  if (!user?.isActive || !conn || conn.protocol !== protocol || !hasPermission(perms, "tech:access")) { ws.close(4403, "Not allowed"); return null; }
  tagRequest({ userId: user.id, workspaceId: t.workspaceId });
  return { t, user, conn, ip };
}

async function rdpSession(ws: WebSocket, req: IncomingMessage, ticketId: string) {
  const a = await authorise(ws, req, ticketId, "RDP"); if (!a) return;
  const { t, user, conn, ip } = a;
  const q = parse(req.url ?? "", true).query;
  const session = await prisma.techSession.create({ data: { connectionId: conn.id, userId: user.id, ip } });
  await audit({ workspaceId: t.workspaceId, userId: user.id, eventType: "tech.rdp_started", entityType: "TechConnection", entityId: conn.id, after: { sessionId: session.id, host: conn.host, user: conn.username }, ip });
  let bytesIn = 0, bytesOut = 0, outcome = "closed";
  let guac: Awaited<ReturnType<typeof guacdConnect>> | null = null;
  let idle: NodeJS.Timeout | null = null;
  const touch = () => { if (idle) clearTimeout(idle); idle = setTimeout(() => { outcome = "idle-timeout"; ws.close(1000); }, IDLE_MS); };
  ws.once("close", async () => {
    if (idle) clearTimeout(idle); guac?.socket.destroy();
    await prisma.techSession.update({ where: { id: session.id }, data: { endedAt: new Date(), bytesIn, bytesOut, outcome } }).catch((e) => log.error("tech.session_not_saved", { sessionId: session.id }, e));
    await audit({ workspaceId: t.workspaceId, userId: user.id, eventType: "tech.rdp_ended", entityType: "TechConnection", entityId: conn.id, after: { sessionId: session.id, bytesIn, bytesOut, outcome }, ip }).catch((e) => log.error("tech.audit_not_saved", { sessionId: session.id }, e));
  });
  try {
    guac = await guacdConnect({ hostname: conn.host, port: conn.port, username: conn.username, domain: conn.domain, password: t.password ?? (conn.secretEnc ? decryptSecret(conn.secretEnc) : undefined), ignoreCert: conn.ignoreCert,
      width: Math.min(3840, Number(q.width) || 1280), height: Math.min(2160, Number(q.height) || 720), dpi: Math.min(300, Number(q.dpi) || 96) });
  } catch (e) {
    outcome = "connect-failed"; log.warn("tech.connect_failed", { protocol: "RDP", connectionId: conn.id }, e);
    if (ws.readyState === ws.OPEN) ws.send(encode("error", (e as Error).message, "519"));
    ws.close(1011); return;
  }
  ws.send(encode("", session.id)); // tunnel UUID: tells guacamole-common-js the tunnel is open
  touch();
  let fromGuacd = guac.leftover;
  const flush = () => { let ins: string[]; try { [, fromGuacd, ins] = splitInstructions(fromGuacd); } catch { ws.close(1011); return; } if (ins.length && ws.readyState === ws.OPEN) { const m = ins.join(""); bytesOut += m.length; ws.send(m); } };
  flush();
  guac.socket.on("data", (d: string) => { fromGuacd += d; flush(); });
  guac.socket.on("close", () => { if (outcome === "closed") outcome = "remote-closed"; ws.close(1000); });
  let fromClient = "";
  ws.on("message", (m: Buffer) => {
    touch(); fromClient += m.toString("utf8");
    let parsed: string[][], raw: string[];
    try { [parsed, fromClient, raw] = splitInstructions(fromClient); } catch { ws.close(1002); return; }
    parsed.forEach((ins, i) => {
      if (ins[0] === "") { if (ins[1] === "ping") ws.send(raw[i]); return; } // internal tunnel opcode: answer pings, never forward
      bytesIn += raw[i].length; guac!.socket.write(raw[i]);
    });
  });
}

async function sshSession(ws: WebSocket, req: IncomingMessage, ticketId: string) {
  const a = await authorise(ws, req, ticketId, "SSH"); if (!a) return;
  const { t, user, conn, ip } = a;
  const session = await prisma.techSession.create({ data: { connectionId: conn.id, userId: user.id, ip } });
  await audit({ workspaceId: t.workspaceId, userId: user.id, eventType: "tech.ssh_started", entityType: "TechConnection", entityId: conn.id, after: { sessionId: session.id, host: conn.host, user: conn.username }, ip });
  let bytesIn = 0, bytesOut = 0, outcome = "closed";
  const send = (o: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)); };
  let ssh: Awaited<ReturnType<typeof connectSsh>> | null = null;
  let idle: NodeJS.Timeout | null = null;
  const touch = () => { if (idle) clearTimeout(idle); idle = setTimeout(() => { outcome = "idle-timeout"; send({ type: "status", text: "\r\n[Session closed after inactivity]\r\n" }); ws.close(1000); }, IDLE_MS); };
  const finish = async () => {
    if (idle) clearTimeout(idle);
    ssh?.client.end();
    await prisma.techSession.update({ where: { id: session.id }, data: { endedAt: new Date(), bytesIn, bytesOut, outcome } }).catch((e) => log.error("tech.session_not_saved", { sessionId: session.id }, e));
    await audit({ workspaceId: t.workspaceId, userId: user.id, eventType: "tech.ssh_ended", entityType: "TechConnection", entityId: conn.id, after: { sessionId: session.id, bytesIn, bytesOut, outcome }, ip }).catch((e) => log.error("tech.audit_not_saved", { sessionId: session.id }, e));
  };
  ws.once("close", () => { void finish(); });

  try {
    send({ type: "status", text: `Connecting to ${conn.username}@${conn.host}:${conn.port}…\r\n` });
    ssh = await connectSsh(conn);
    if (ssh.firstUse) send({ type: "status", text: `Host key pinned: SHA256:${ssh.fingerprint}\r\n` });
    const url = parse(req.url ?? "", true);
    const cols = Math.min(500, Number(url.query.cols) || 120), rows = Math.min(200, Number(url.query.rows) || 32);
    ssh.client.shell({ term: "xterm-256color", cols, rows }, (err, stream) => {
      if (err) { outcome = "shell-error"; send({ type: "error", text: err.message }); ws.close(1011); return; }
      touch();
      stream.on("data", (d: Buffer) => { bytesOut += d.length; if (ws.readyState === ws.OPEN) ws.send(d); });
      stream.stderr.on("data", (d: Buffer) => { bytesOut += d.length; if (ws.readyState === ws.OPEN) ws.send(d); });
      stream.on("close", () => { outcome = "remote-closed"; ws.close(1000); });
      ws.on("message", (m: Buffer, isBinary: boolean) => {
        touch();
        if (isBinary) { bytesIn += m.length; stream.write(m); return; }
        try { const msg = JSON.parse(m.toString()); if (msg.type === "data") { bytesIn += msg.data.length; stream.write(msg.data); } else if (msg.type === "resize") stream.setWindow(Math.min(200, msg.rows), Math.min(500, msg.cols), 0, 0); } catch { /* ignore malformed */ }
      });
    });
  } catch (e) {
    outcome = "connect-failed"; log.warn("tech.connect_failed", { protocol: "SSH", connectionId: conn.id }, e);
    send({ type: "error", text: (e as Error).message });
    ws.close(1011);
  }
}

/** One line per request. Static files are left out, and so are health pings that succeed. */
function logRequest(s: RequestScope, status: number, finished: boolean) {
  const ms = Date.now() - s.startedAt, path = s.path ?? "";
  if (path.startsWith("/_next/") || (path.startsWith("/api/health") && status < 400)) return;
  const entry = { status, ms, ...(finished ? {} : { aborted: true }) };
  if (ms >= SLOW_REQUEST_MS) log.warn("http.slow", entry); else log.info("http.request", entry);
}

// A crash is saved before the process ends. Unhandled rejections do not end it: one failed background task must not take everyone's session down.
process.on("unhandledRejection", (e) => log.error("server.unhandled_rejection", {}, e));
process.on("uncaughtException", (e) => { log.error("server.crashed", {}, e); void flushLog().finally(() => process.exit(1)); });

app.prepare().then(() => {
  const server = createServer((req, res) => {
    // Overwrites whatever the caller sent under this name; the app reads the address only from here.
    applyProxyHeaders(req.headers, req.socket.remoteAddress);
    const url = parse(req.url ?? "", true), scope = newScope(req.method, url.pathname ?? "/");
    res.setHeader("X-Request-Id", scope.requestId);
    res.once("close", () => runInScope(scope, () => logRequest(scope, res.statusCode, res.writableFinished)));
    return runInScope(scope, () => handle(req, res, url));
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const guacWss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, handleProtocols: (p) => (p.has("guacamole") ? "guacamole" : false) });
  const nextUpgrade = app.getUpgradeHandler();
  server.on("upgrade", (req, socket, head) => {
    applyProxyHeaders(req.headers, req.socket.remoteAddress);
    const { pathname, query } = parse(req.url ?? "", true);
    if (pathname === "/ws/ssh") {
      if (!originOk(req)) { socket.write("HTTP/1.1 403 Forbidden\r\n\r\n"); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => { void runInScope(newScope("WS", pathname), () => sshSession(ws, req, String(query.ticket ?? ""))); });
      return;
    }
    if (pathname === "/ws/rdp") {
      if (!originOk(req)) { socket.write("HTTP/1.1 403 Forbidden\r\n\r\n"); socket.destroy(); return; }
      guacWss.handleUpgrade(req, socket, head, (ws) => { void runInScope(newScope("WS", pathname), () => rdpSession(ws, req, String(query.ticket ?? ""))); });
      return;
    }
    nextUpgrade(req, socket, head); // Next.js dev HMR
  });
  // The health check compares starts with stops: a start without a stop before it means the process was killed, for example for using too much memory.
  const stop = (signal: string) => { log.info("server.stopping", { signal }, { store: true }); void flushLog().finally(() => process.exit(0)); };
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
  server.listen(port, () => log.info("server.started", { url: `http://localhost:${port}`, mode: dev ? "dev" : "production" }, { store: true }));
});
