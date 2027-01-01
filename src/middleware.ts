import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/session-cookie";

/**
 * Content security policy: only scripts that carry this request's nonce run, so injected markup cannot execute code.
 * Next.js reads the nonce from the request header and puts it on its own scripts. Inline styles stay allowed,
 * because charts and coloured labels set them. Development needs eval for hot reloading.
 */
function policy(nonce: string, host: string) {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "font-src 'self' data:", `connect-src 'self' ws://${host} wss://${host}`, "worker-src 'self' blob:", "media-src 'self' data: blob:",
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
}

// Cheap edge gate: no session cookie → login. Real session validation happens server-side on every request.
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/api") || pathname.startsWith("/_next") || pathname === "/favicon.ico") return NextResponse.next();
  if (!pathname.startsWith("/login") && !pathname.startsWith("/reset") && !req.cookies.get(SESSION_COOKIE)) {
    const url = req.nextUrl.clone(); url.pathname = "/login"; url.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(url);
  }
  const nonce = btoa(crypto.randomUUID()); const host = (req.headers.get("host") ?? "").replace(/[^\w.:[\]-]/g, "");
  const csp = policy(nonce, host);
  const headers = new Headers(req.headers); headers.set("x-nonce", nonce); headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
