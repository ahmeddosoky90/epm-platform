/**
 * The caller's IP address, decided once in server.ts and passed on in a private header.
 * X-Forwarded-For is written by the caller, so its first entries can be forged. Only entries added by
 * our own proxies are trusted:
 *   - on Render (behind Cloudflare) CF-Connecting-IP, which Cloudflare always overwrites;
 *   - elsewhere the entry added by the outermost of TRUST_PROXY_HOPS proxies (0 = no proxy: use the socket).
 */
export const CLIENT_IP_HEADER = "x-epm-client-ip";
type H = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(",") : v)?.trim();
const looksLikeIp = (v: string | undefined): v is string => !!v && v.length <= 45 && /^[0-9a-f.:]+$/i.test(v);

export function resolveClientIp(headers: H, socketIp: string | undefined, env: Record<string, string | undefined> = process.env): string | null {
  const trustedHeader = env.TRUSTED_IP_HEADER?.toLowerCase() ?? (env.RENDER ? "cf-connecting-ip" : undefined);
  if (trustedHeader) { const v = one(headers[trustedHeader]); if (looksLikeIp(v)) return v; }
  const hops = Number(env.TRUST_PROXY_HOPS ?? (env.RENDER ? 1 : 0)) || 0;
  if (hops > 0) {
    const chain = (one(headers["x-forwarded-for"]) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const v = chain[Math.max(0, chain.length - hops)];
    if (looksLikeIp(v)) return v;
  }
  return socketIp?.replace(/^::ffff:/, "") ?? null;
}
