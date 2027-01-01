import { z } from "zod";
import { api, body } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.object({ message: z.string().max(1000), stack: z.string().max(8000).optional(), page: z.string().max(300) });

/** Errors in someone's browser, sent by src/components/shell/error-reporter.tsx. */
export const POST = api(async (req, ctx) => {
  if (!rateLimit(`client-errors:${ctx.user.id}`, 10, 60_000)) throw new AppError(429, "RATE_LIMITED", "Too many requests");
  const b = await body(req, schema);
  const e = new Error(b.message); e.name = "Browser";
  e.stack = b.stack?.split("\n").filter((l) => /:\d+:\d+/.test(l)).map((l) => `    at ${l.trim().replace(/^at /, "")}`).join("\n");
  log.error("client.error", { page: b.page, browser: ctx.userAgent }, e);
});
