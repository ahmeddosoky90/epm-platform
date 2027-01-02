/** After a project starts, only an approved change request changes its approved budget and end date. */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ctx } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { createChangeRequest, decide, implementChange } from "@/lib/services/governance";
import { createProject, projectUpdateSchema, updateProject } from "@/lib/services/projects";

const KEY = "APPRPLAN"; let head: Ctx, id: string;
const clean = () => prisma.project.deleteMany({ where: { key: KEY } });
const update = (patch: object) => updateProject(head, id, projectUpdateSchema.parse(patch));
const project = () => prisma.project.findUniqueOrThrow({ where: { id } });
beforeAll(async () => {
  const u = await prisma.user.findUniqueOrThrow({ where: { email: "layla.hassan@epm.local" } });
  const m = await prisma.workspaceMember.findFirstOrThrow({ where: { userId: u.id }, include: { role: true, workspace: true } });
  head = { user: u, sessionId: "test", workspaceId: m.workspaceId, workspace: m.workspace, roleKey: m.role.key, roleName: m.role.name, permissions: m.role.permissions, ip: null, userAgent: "vitest" } as unknown as Ctx;
  await clean();
  id = (await createProject(head, { name: "Approved plan test", key: KEY, methodology: "HYBRID", priority: "Medium", startDate: null, plannedEndDate: null })).id;
});
afterAll(async () => { await clean(); await prisma.$disconnect(); });

it("lets a proposed project change freely, and a started one get its first values", async () => {
  await update({ approvedBudget: "500" }); await update({ approvedBudget: "1000" });
  await update({ status: "ACTIVE" });
  await update({ plannedEndDate: "2027-06-30" });
  expect((await project()).plannedEndDate?.toISOString().slice(0, 10)).toBe("2027-06-30");
});
it("refuses direct changes after that, also for the head of PMO", async () => {
  for (const patch of [{ approvedBudget: "2000" }, { approvedBudget: "0" }, { currency: "JPY" }, { plannedEndDate: "2027-07-01" }, { plannedEndDate: null }, { status: "PROPOSED" }]) await expect(update(patch), JSON.stringify(patch)).rejects.toMatchObject({ status: 400 });
  // Forms send every field, so values that stay the same are fine
  await update({ name: "Approved plan renamed", status: "ON_HOLD", approvedBudget: "1000", capexBudget: "400", plannedEndDate: "2027-06-30" });
  expect(await project()).toMatchObject({ name: "Approved plan renamed", status: "ON_HOLD" });
});
it("applies an approved change request", async () => {
  const cr = await createChangeRequest(head, id, { title: "More time", category: "Schedule", scheduleImpactDays: 10, financialImpact: "500" });
  await expect(implementChange(head, cr.id)).rejects.toMatchObject({ status: 400 });
  for (const a of await prisma.approval.findMany({ where: { changeRequestId: cr.id }, orderBy: { step: "asc" } })) await decide(head, a.id, "APPROVED", "ok");
  await implementChange(head, cr.id);
  const p = await project();
  expect([p.approvedBudget.toString(), p.plannedEndDate?.toISOString().slice(0, 10)]).toEqual(["1500", "2027-07-10"]);
});
