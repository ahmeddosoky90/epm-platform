import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { badRequest } from "../errors";
import { isRealDate } from "../validation";

type Tx = Prisma.TransactionClient | typeof prisma;
export interface FieldDef { key: string; name: string; fieldType: string; options: string[]; issueTypeIds: string[]; required: boolean }
const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

/** Returns the stored form of a value, or throws with a message that names the field. Pure, except for USER (checked by the caller). */
export function normaliseField(f: FieldDef, v: unknown): unknown {
  if (empty(v)) return null;
  const bad = (m: string) => badRequest(`${f.name}: ${m}`);
  switch (f.fieldType) {
    case "NUMBER": case "CURRENCY": case "PERCENT": {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      if (!Number.isFinite(n) || Math.abs(n) > 1e15) throw bad("enter a number");
      if (f.fieldType === "PERCENT" && (n < 0 || n > 100)) throw bad("enter a percentage from 0 to 100");
      return n;
    }
    case "DATE": if (typeof v !== "string" || !isRealDate(v)) throw bad("enter a real date"); return v;
    case "CHECKBOX": if (typeof v !== "boolean") throw bad("must be on or off"); return v;
    case "SELECT": if (typeof v !== "string" || !f.options.includes(v)) throw bad("choose one of the listed options"); return v;
    case "MULTISELECT": if (!Array.isArray(v) || v.some((x) => !f.options.includes(x as string))) throw bad("choose from the listed options"); return v;
    case "URL": { let ok = false; try { ok = ["http:", "https:"].includes(new URL(String(v)).protocol); } catch { /* not a URL */ } if (!ok) throw bad("enter a full web address starting with https://"); return String(v).slice(0, 2000); }
    default: if (typeof v !== "string") throw bad("enter text"); return v.trim().slice(0, 5000) || null;
  }
}

export interface FieldRules { defs: FieldDef[]; memberIds: Set<string> }
/** Everything checkCustomFields needs to check these sets of values. */
export async function loadFieldRules(tx: Tx, workspaceId: string, values: Record<string, unknown>[]): Promise<FieldRules> {
  const defs = await tx.customField.findMany({ where: { workspaceId } });
  const people = [...new Set(defs.filter((f) => f.fieldType === "USER").flatMap((f) => values.map((v) => v[f.key]).filter((v): v is string => typeof v === "string" && !!v.trim()).map((v) => v.trim())))];
  const members = people.length ? await tx.workspaceMember.findMany({ where: { workspaceId, userId: { in: people } }, select: { userId: true } }) : [];
  return { defs, memberIds: new Set(members.map((m) => m.userId)) };
}

/**
 * Validates custom field values against their definitions and merges them over the current ones.
 * Mandatory fields must be filled when an issue is created and cannot be emptied afterwards.
 */
export function checkCustomFields(rules: FieldRules, typeId: string, values: Record<string, unknown>, mode: "create" | "update", current: Record<string, unknown> = {}): Prisma.InputJsonObject {
  const defs = rules.defs.filter((f) => !f.issueTypeIds.length || f.issueTypeIds.includes(typeId));
  const out: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(values)) {
    const f = defs.find((d) => d.key === k);
    if (!f) { if (empty(v) || (mode === "create")) continue; throw badRequest(`Unknown custom field for this issue type: ${k.slice(0, 60)}`); }
    const n = normaliseField(f, v);
    if (f.fieldType === "USER" && n && !rules.memberIds.has(String(n))) throw badRequest(`${f.name}: choose a member of this workspace`);
    if (n === null) delete out[k]; else out[k] = n;
  }
  const missing = defs.filter((f) => f.required && (mode === "create" || f.key in values) && (f.fieldType === "CHECKBOX" ? out[f.key] !== true && out[f.key] !== false : empty(out[f.key])));
  if (missing.length) throw badRequest("Fill in the mandatory fields", { reasons: missing.map((f) => `${f.name} is required`), fields: missing.map((f) => f.key) });
  return out as Prisma.InputJsonObject;
}
