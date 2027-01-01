import { redirect } from "next/navigation";
import { getT } from "@/lib/i18n-server";
import { getCtx, can } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Shell, type NavItem } from "@/components/shell/shell";
import { ToastProvider } from "@/components/ui/toast";
import { ErrorReporter } from "@/components/shell/error-reporter";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  const [workspaces, unread, self] = await Promise.all([
    prisma.workspaceMember.findMany({ where: { userId: ctx.user.id, isActive: true }, include: { workspace: { select: { id: true, name: true } } } }),
    prisma.notification.count({ where: { userId: ctx.user.id, readAt: null } }),
    prisma.user.findUnique({ where: { id: ctx.user.id }, select: { avatarUrl: true } }),
  ]);
  const P = (p: Parameters<typeof can>[1]) => can(ctx, p);
  const nav: NavItem[] = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/my-work", label: "My Work", icon: "inbox" },
    { href: "/projects", label: "Projects", icon: "folder" },
    ...(P("portfolio:view") ? [{ href: "/portfolios", label: "Portfolios", icon: "layers" } as NavItem, { href: "/programs", label: "Programs", icon: "git-branch" } as NavItem, { href: "/roadmap", label: "Roadmap", icon: "map" } as NavItem] : []),
    { href: "/boards", label: "Boards", icon: "kanban", section: "Delivery" },
    { href: "/backlogs", label: "Backlogs", icon: "list" },
    { href: "/sprints", label: "Sprints", icon: "timer" },
    { href: "/search", label: "Issues & filters", icon: "search" },
    ...(P("report:view") ? [{ href: "/dashboards", label: "Dashboards", icon: "gauge", section: "Insight" } as NavItem, { href: "/reports", label: "Reports", icon: "bar-chart" } as NavItem] : []),
    ...(P("resource:view") ? [{ href: "/resources", label: "Resources", icon: "users", section: "PMO" } as NavItem] : []),
    ...(P("finance:view") ? [{ href: "/finance", label: "Financials", icon: "wallet", section: P("resource:view") ? undefined : "PMO" } as NavItem] : []),
    { href: "/governance", label: "Governance", icon: "shield", section: P("resource:view") || P("finance:view") ? undefined : "PMO" },
    { href: "/integrations", label: "Mail & files", icon: "mail", section: "Workspace" },
    ...(P("tech:access") ? [{ href: "/tech", label: "Technical portal", icon: "terminal" } as NavItem] : []),
    ...(P("admin:users") || P("admin:workflows") || P("admin:workspace") || P("audit:view") ? [{ href: "/admin", label: "Administration", icon: "settings" } as NavItem] : []),
  ];
  const tr = await getT();
  const localNav = nav.map((n) => ({ ...n, label: tr(n.label), section: n.section && tr(n.section) }));
  return (
    <ToastProvider>
      <ErrorReporter />
      <Shell lang={tr.lang} nav={localNav} user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.roleName, avatarUrl: self?.avatarUrl ?? null }} workspace={ctx.workspace} workspaces={workspaces.map((w) => w.workspace)} unread={unread} canCreate={P("issue:create")} canAddWorkspace={ctx.permissions.includes("*")}>
        {children}
      </Shell>
    </ToastProvider>
  );
}
