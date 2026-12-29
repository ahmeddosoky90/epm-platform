import { prisma } from "../db";
import { requirePermission, type Ctx } from "../auth";
import { audit } from "../audit";
import { AppError, badRequest } from "../errors";
import { decodeText, parseCsv } from "../csv";
import { assertProjectContributor, loadProject } from "./access";
import { checkCustomFields } from "./custom-fields";
import { createIssue, issueCreateSchema } from "./issues";

export const IMPORT_MAX_ROWS = 500;
const ALIASES: Record<string, string> = {
  summary: "summary", title: "summary", type: "type", "issue type": "type", priority: "priority", description: "description", assignee: "assignee", "assignee email": "assignee", parent: "parent", "parent key": "parent",
  "due date": "dueDate", due: "dueDate", "start date": "startDate", "story points": "storyPoints", points: "storyPoints", "estimate (hours)": "estimate", "estimate hours": "estimate", labels: "labels", components: "components", severity: "severity", "show-stopper": "isShowStopper", "show stopper": "isShowStopper",
};
/** Columns written by our own export that cannot be set on a new issue. */
const IGNORED = new Set(["key", "status", "reporter", "created", "updated", "resolved", "project", "sprint"]);
export interface ImportRow { line: number; summary: string; errors: string[] }

/** Accepts 2027-03-31 and 31/03/2027. Anything else is left as it is, so validation names it. */
export const toIsoDate = (v: string) => { const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v.slice(0, 10); };

/** Checks every row first. Nothing is created unless all rows are valid and `commit` is set. */
export async function importIssues(ctx: Ctx, projectKey: string, bytes: Uint8Array, fileName: string, commit: boolean) {
  requirePermission(ctx, "issue:create");
  const p = await loadProject(ctx, projectKey, { active: true }); await assertProjectContributor(ctx, p.id);
  let table: string[][];
  try { table = parseCsv(decodeText(bytes)); } catch (e) { throw badRequest(`The file is not valid CSV: ${(e as Error).message}`); }
  if (table.length < 2) throw badRequest("The file needs a header row and at least one issue");
  if (table.length - 1 > IMPORT_MAX_ROWS) throw badRequest(`The file has ${table.length - 1} rows. Import at most ${IMPORT_MAX_ROWS} at a time.`);
  const [types, members, fields] = await Promise.all([
    prisma.issueType.findMany({ where: { workspaceId: ctx.workspaceId } }),
    prisma.workspaceMember.findMany({ where: { workspaceId: ctx.workspaceId, user: { isActive: true } }, include: { user: { select: { id: true, name: true, email: true } } } }),
    prisma.customField.findMany({ where: { workspaceId: ctx.workspaceId } }),
  ]);
  const heads = table[0].map((h) => h.trim().toLowerCase());
  const cols = heads.map((h) => ALIASES[h] ?? (fields.find((f) => f.name.toLowerCase() === h) ? `cf:${fields.find((f) => f.name.toLowerCase() === h)!.key}` : null));
  if (!cols.includes("summary")) throw badRequest('The file has no "Summary" column');
  const ignored = table[0].filter((h, i) => h.trim() && !cols[i]).map((h) => h.trim());
  const warnings = ignored.length ? [`Columns not imported: ${ignored.join(", ")}${ignored.some((h) => IGNORED.has(h.toLowerCase())) ? " (new issues start in the first status with a new key)" : ""}`] : [];
  const parents = new Map((await prisma.issue.findMany({ where: { projectId: p.id, deletedAt: null, key: { in: table.slice(1).map((r) => (r[cols.indexOf("parent")] ?? "").trim().toUpperCase()).filter(Boolean) } }, select: { id: true, key: true, type: { select: { level: true } } } })).map((i) => [i.key, i]));
  const rows: ImportRow[] = []; const inputs: Parameters<typeof createIssue>[2][] = [];
  for (const [i, r] of table.slice(1).entries()) {
    const v = (k: string) => (cols.includes(k) ? (r[cols.indexOf(k)] ?? "").trim() : ""); const errors: string[] = [];
    const typeName = v("type") || "Task"; const type = types.find((t) => t.name.toLowerCase() === typeName.toLowerCase());
    if (!type) errors.push(`Unknown type "${typeName}"`);
    const who = v("assignee").toLowerCase(); const matches = who && who !== "unassigned" ? members.filter((m) => m.user.email.toLowerCase() === who || m.user.name.toLowerCase() === who) : [];
    if (who && who !== "unassigned" && matches.length !== 1) errors.push(matches.length ? `Several people are called "${v("assignee")}". Use the email address` : `Unknown assignee "${v("assignee")}"`);
    const parent = v("parent") ? parents.get(v("parent").toUpperCase()) : null;
    if (v("parent") && !parent) errors.push(`Unknown parent "${v("parent")}"`);
    if (parent && type && parent.type.level <= type.level) errors.push(`${type.name} cannot be under ${v("parent")}`);
    const number = (k: string, label: string) => { if (!v(k)) return null; const n = Number(v(k)); if (!Number.isFinite(n)) { errors.push(`${label}: enter a number`); return null; } return n; };
    const points = number("storyPoints", "Story points"), hours = number("estimate", "Estimate");
    const list = (k: string) => v(k).split(/[;,]/).map((s) => s.trim()).filter(Boolean);
    const custom: Record<string, unknown> = {};
    for (const [c, k] of cols.entries()) if (k?.startsWith("cf:") && (r[c] ?? "").trim()) {
      const f = fields.find((x) => x.key === k.slice(3))!, raw = r[c].trim();
      custom[f.key] = f.fieldType === "CHECKBOX" ? /^(yes|true|1|نعم)$/i.test(raw) : f.fieldType === "MULTISELECT" ? raw.split(";").map((s) => s.trim()).filter(Boolean) : f.fieldType === "DATE" ? toIsoDate(raw) : f.fieldType === "USER" ? members.find((m) => m.user.email.toLowerCase() === raw.toLowerCase())?.user.id ?? raw : raw;
    }
    const priority = ["Blocker", "Critical", "High", "Medium", "Low"].find((x) => x.toLowerCase() === v("priority").toLowerCase()) ?? (v("priority") || "Medium");
    const parsed = issueCreateSchema.safeParse({ summary: v("summary"), description: v("description") || undefined, typeId: type?.id ?? "00000000-0000-4000-8000-000000000000", priority, assigneeId: matches[0]?.user.id ?? null, parentId: parent?.id ?? null, storyPoints: points, originalEstimateMin: hours === null ? null : Math.round(hours * 60),
      dueDate: v("dueDate") ? toIsoDate(v("dueDate")) : null, startDate: v("startDate") ? toIsoDate(v("startDate")) : null, labels: list("labels"), components: list("components"), severity: v("severity").toUpperCase() || null, isShowStopper: /^(yes|true|1|نعم)$/i.test(v("isShowStopper")), customFields: custom });
    if (!parsed.success) errors.push(...parsed.error.issues.map((x) => `${String(x.path[0] ?? "row")}: ${x.message}`));
    else {
      if (parsed.data.startDate && parsed.data.dueDate && parsed.data.dueDate < parsed.data.startDate) errors.push("Due date is before start date");
      if (type) try { await checkCustomFields(prisma, ctx.workspaceId, type.id, custom, "create"); } catch (e) { if (!(e instanceof AppError)) throw e; errors.push([e.message, ...((e.details as { reasons?: string[] } | undefined)?.reasons ?? [])].join(": ")); }
      inputs.push(parsed.data);
    }
    rows.push({ line: i + 2, summary: v("summary").slice(0, 120), errors });
  }
  const failed = rows.filter((r) => r.errors.length);
  if (!commit || failed.length) return { total: rows.length, valid: rows.length - failed.length, errors: failed.slice(0, 100), warnings, created: [] as string[] };
  const created: string[] = [];
  for (const [i, input] of inputs.entries()) {
    try { created.push((await createIssue(ctx, p.id, input)).key); }
    catch (e) { if (!(e instanceof AppError)) throw e; rows[i].errors.push(e.message); }
  }
  await audit({ workspaceId: ctx.workspaceId, userId: ctx.user.id, eventType: "issue.imported", entityType: "Project", entityId: p.id, after: { fileName, rows: rows.length, created: created.length }, ip: ctx.ip });
  return { total: rows.length, valid: created.length, errors: rows.filter((r) => r.errors.length), warnings, created };
}
