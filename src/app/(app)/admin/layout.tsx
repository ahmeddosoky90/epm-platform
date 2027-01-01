import { ReactNode } from "react";
import { pageCtx, can } from "@/lib/auth";
import { PageHeader } from "@/components/ui/bits";
import { AdminTabs } from "@/components/admin/tabs";
import { getT } from "@/lib/i18n-server";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const tr = await getT();
  const ctx = await pageCtx();
  const tabs = [
    can(ctx, "admin:users") && { href: "/admin/users", label: tr("Users") },
    can(ctx, "admin:roles") && { href: "/admin/roles", label: tr("Roles & permissions") },
    can(ctx, "admin:workflows") && { href: "/admin/workflows", label: tr("Workflows") },
    can(ctx, "admin:workflows") && { href: "/admin/issue-types", label: tr("Issue types & fields") },
    can(ctx, "admin:workspace") && { href: "/admin/workspace", label: tr("Workspace & calendar") },
    can(ctx, "admin:workspace") && { href: "/admin/governance", label: tr("Lifecycle & gates") },
    can(ctx, "audit:view") && { href: "/admin/audit", label: tr("Audit log") },
    ctx.user.isPlatformAdmin && { href: "/admin/system", label: tr("System") },
  ].filter(Boolean) as { href: string; label: string }[];
  if (!tabs.length) return <><PageHeader title={tr("Administration")} /><div className="card p-10 text-center"><div className="font-medium">{tr("You don't have access to administration")}</div><div className="text-sm muted mt-1">{tr("Ask a workspace administrator if you need it.")}</div></div></>;
  return (<><PageHeader title={tr("Administration")} subtitle={ctx.workspace.name} /><AdminTabs tabs={tabs} /><div className="mt-4">{children}</div></>);
}
