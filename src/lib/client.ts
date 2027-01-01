"use client";
/** Browser-side API client. All mutations go through REST endpoints that enforce authorization. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export async function apiFetch<T = unknown>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401 && typeof window !== "undefined" && !url.includes("/api/auth/")) { window.location.href = "/login?next=" + encodeURIComponent(location.pathname); }
  const ct = res.headers.get("content-type") ?? "";
  const payload = ct.includes("json") ? await res.json() : null;
  if (!res.ok) {
    const e = payload?.error ?? {};
    const reasons = e.details?.reasons as string[] | undefined;
    const fieldErrs = e.details?.fieldErrors ? Object.entries(e.details.fieldErrors as Record<string, string[]>).map(([k, v]) => `${k}: ${v.join(", ")}`) : [];
    throw new ApiError(res.status, e.code ?? "ERROR", [e.message ?? res.statusText, ...(e.requestId ? [`reference ${e.requestId}`] : []), ...(reasons ?? []), ...fieldErrs].join(" — "), e.details);
  }
  return payload?.data as T;
}

/** Checks the size in the browser, so nobody waits for a long upload that the server will refuse. */
export function tooLarge(file: File, maxMb: number): Error | null { return file.size > maxMb * 1024 * 1024 ? new Error(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${maxMb} MB.`) : null; }

/** Lists that load their own data listen for this, so issues created elsewhere on the page appear at once. */
const ISSUES_CHANGED = "epm:issues-changed";
export const issuesChanged = () => window.dispatchEvent(new Event(ISSUES_CHANGED));
export const onIssuesChanged = (fn: () => void) => { window.addEventListener(ISSUES_CHANGED, fn); return () => window.removeEventListener(ISSUES_CHANGED, fn); };
