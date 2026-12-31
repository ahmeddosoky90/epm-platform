import { createHash, timingSafeEqual } from "crypto";
import { CLIENT_IP_HEADER, resolveClientIp } from "./client-ip";

type H = Record<string, string | string[] | undefined>;
const digest = (v: string) => createHash("sha256").update(v).digest();
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/**
 * Settles who is calling and under which host name, before anything else reads the headers. Requests that come through our
 * Cloudflare Worker (edge/worker.js) carry both in x-edge-* headers. They count only with the shared key, because anyone can
 * still call the Render address directly and write those headers. The x-edge-* headers never reach the app.
 */
export function applyProxyHeaders(headers: H, socketIp: string | undefined, env: Record<string, string | undefined> = process.env): string | null {
  const key = one(headers["x-edge-key"]), host = one(headers["x-edge-host"]), edgeIp = one(headers["x-edge-client-ip"]);
  for (const name of Object.keys(headers)) if (name.startsWith("x-edge-")) delete headers[name];
  const trusted = !!env.EDGE_PROXY_KEY && !!key && timingSafeEqual(digest(key), digest(env.EDGE_PROXY_KEY));
  if (trusted && /^[\w.-]+(:\d+)?$/.test(host)) { headers.host = host; headers["x-forwarded-host"] = host; }
  const ip = trusted && edgeIp.length <= 45 && /^[0-9a-f.:]+$/i.test(edgeIp) ? edgeIp : resolveClientIp(headers, socketIp, env);
  if (ip) headers[CLIENT_IP_HEADER] = ip; else delete headers[CLIENT_IP_HEADER];
  return ip;
}
