import { requireCtx, pagePermission } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ConfigTable } from "@/components/admin/config-table";
import { WorkspaceSettings } from "@/components/admin/workspace-settings";
import { getT } from "@/lib/i18n-server";

export default async function WorkspaceAdmin() {
  const tr = await getT();
  const ctx = await requireCtx(); pagePermission(ctx, "admin:workspace");
  const [ws, holidays, rates, depts] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: ctx.workspaceId } }),
    prisma.holiday.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { date: "asc" } }),
    prisma.exchangeRate.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: [{ currency: "asc" }, { effectiveDate: "desc" }] }),
    prisma.department.findMany({ where: { workspaceId: ctx.workspaceId }, orderBy: { name: "asc" } }),
  ]);
  const J = <T,>(x: T) => JSON.parse(JSON.stringify(x));
  return (<>
    <WorkspaceSettings ws={J({ name: ws.name, description: ws.description, timezone: ws.timezone, currency: ws.currency, fiscalYearStartMonth: ws.fiscalYearStartMonth, workingDays: ws.workingDays, hoursPerDay: Number(ws.hoursPerDay) })} />
    <div className="grid lg:grid-cols-2 gap-4 mt-4">
      <ConfigTable entity="holiday" title={tr("Holidays")} note={tr("Excluded from capacity and schedule calculations")} rows={J(holidays)} canUpdate={false} fields={[{ key: "date", label: tr("Date"), type: "date", required: true }, { key: "name", label: tr("Name"), required: true }]} />
      <ConfigTable entity="exchangeRate" title={tr("Exchange rates")} note={tr("Units of {0} per 1 unit of currency, effective from the date", ws.currency)} rows={J(rates.map((r) => ({ ...r, rateToBase: r.rateToBase.toString() })))} canUpdate={false} fields={[{ key: "currency", label: tr("Currency"), required: true, hint: tr("ISO code, e.g. USD") }, { key: "rateToBase", label: tr("Rate"), required: true }, { key: "effectiveDate", label: tr("Effective"), type: "date", required: true }]} />
    </div>
    <ConfigTable entity="department" title={tr("Departments")} rows={J(depts)} fields={[{ key: "name", label: tr("Name"), required: true }, { key: "costCenter", label: tr("Cost centre") }]} />
  </>);
}
