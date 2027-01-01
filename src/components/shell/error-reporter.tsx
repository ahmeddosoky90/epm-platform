"use client";
import { useEffect } from "react";
import { ApiError } from "@/lib/client";

const sent = new Set<string>();
/** Sends a browser error to the system log: each one once, at most five per page load, and never the server's own errors, which are already there. */
export function reportError(e: unknown) {
  if (e instanceof ApiError || (e as { digest?: string } | null)?.digest) return;
  const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  if (sent.has(message) || sent.size >= 5 || /^(Error: )?(Script error\.?|ResizeObserver loop)|AbortError|Failed to fetch|NetworkError|Load failed/.test(message)) return;
  sent.add(message);
  void fetch("/api/client-errors", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: message.slice(0, 1000), stack: e instanceof Error ? e.stack?.slice(0, 8000) : undefined, page: location.pathname.slice(0, 300) }) }).catch(() => {});
}

export function ErrorReporter() {
  useEffect(() => {
    const onError = (ev: ErrorEvent) => reportError(ev.error ?? ev.message), onRejection = (ev: PromiseRejectionEvent) => reportError(ev.reason);
    window.addEventListener("error", onError); window.addEventListener("unhandledrejection", onRejection);
    return () => { window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection); };
  }, []);
  return null;
}
