import { z } from "zod";
import { api, body } from "@/lib/api";
import { completeSprint, editSprint, startSprint } from "@/lib/services/sprints";
import { isoDate } from "@/lib/validation";

const d = isoDate.transform((v) => new Date(v));
export const PATCH = api(async (req, ctx, p) => {
  const b = await body(req, z.discriminatedUnion("action", [
    z.object({ action: z.literal("start"), startDate: d, endDate: d, goal: z.string().max(500).optional() }),
    z.object({ action: z.literal("complete"), moveTo: z.string().uuid().nullable() }),
    z.object({ action: z.literal("cancel"), moveTo: z.string().uuid().nullable() }),
    z.object({ action: z.literal("edit"), name: z.string().min(1).max(80).optional(), goal: z.string().max(500).optional(), capacityPoints: z.number().min(0).nullable().optional(), endDate: d.optional() }),
  ]));
  if (b.action === "start") return startSprint(ctx, p.id, b);
  if (b.action === "complete") return completeSprint(ctx, p.id, b.moveTo);
  if (b.action === "cancel") return completeSprint(ctx, p.id, b.moveTo, true);
  return editSprint(ctx, p.id, b);
});
