import { z } from "zod";
import { api, body } from "@/lib/api";
import { transitionIssues, updateIssues, type IssueResult } from "@/lib/services/issues";
import type { AppError } from "@/lib/errors";

/** Bulk update: applies the same patch to each issue through the normal (authorised, audited) path. */
export const POST = api(async (req, ctx) => {
  const b = await body(req, z.object({
    keys: z.array(z.string()).min(1).max(200),
    patch: z.object({ assigneeId: z.string().uuid().nullable().optional(), priority: z.enum(["Blocker", "Critical", "High", "Medium", "Low"]).optional(), sprintId: z.string().uuid().nullable().optional(), labels: z.array(z.string()).optional() }).optional(),
    toStatusId: z.string().uuid().optional(),
  }));
  let results = b.keys.map((key) => ({ key, error: null as AppError | null }));
  const step = async (run: (keys: string[]) => Promise<IssueResult[]>) => {
    const open = results.filter((r) => !r.error), done = open.length ? await run(open.map((r) => r.key)) : [];
    const failed = new Map(open.flatMap((r, i) => { const d = done[i]; return "error" in d ? [[r, d.error] as const] : []; }));
    results = results.map((r) => ({ ...r, error: r.error ?? failed.get(r) ?? null }));
  };
  if (b.patch && Object.keys(b.patch).length) await step((keys) => updateIssues(ctx, keys, b.patch!));
  if (b.toStatusId) await step((keys) => transitionIssues(ctx, keys, { toStatusId: b.toStatusId }));
  const text = (e: AppError) => [e.message, (e.details as { reasons?: string[] } | undefined)?.reasons?.join("; ")].filter(Boolean).join(": ");
  const failed = results.filter((r) => r.error).length;
  return { results: results.map((r) => (r.error ? { key: r.key, ok: false, error: text(r.error) } : { key: r.key, ok: true })), updated: results.length - failed, failed };
});
