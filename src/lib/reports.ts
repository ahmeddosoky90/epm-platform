import { z } from "zod";
/** Saved reports store what to open, never the figures, so they always show current data. */
export const REPORTS = { issues: "Issues by query", dashboard: "Dashboard", projects: "Project register", budget: "Project budget", agile: "Agile reports" } as const;
export const reportConfig = z.discriminatedUnion("report", [
  z.object({ report: z.literal("issues"), jql: z.string().trim().min(1, "Enter a query").max(2000), format: z.enum(["open", "xlsx", "csv"]).default("open") }),
  z.object({ report: z.literal("dashboard"), view: z.enum(["executive", "pmo", "pm"]) }),
  z.object({ report: z.literal("projects"), format: z.enum(["xlsx", "csv"]).default("xlsx") }),
  z.object({ report: z.literal("budget"), project: z.string().min(1, "Choose a project").max(40), format: z.enum(["open", "xlsx", "csv"]).default("open") }),
  z.object({ report: z.literal("agile"), project: z.string().min(1, "Choose a project").max(40) }),
]);
export type ReportConfig = z.infer<typeof reportConfig>;
export function reportHref(c: ReportConfig): string {
  const e = encodeURIComponent;
  switch (c.report) {
    case "issues": return c.format === "open" ? `/search?jql=${e(c.jql)}` : `/api/export/issues?format=${c.format}&jql=${e(c.jql)}`;
    case "dashboard": return `/dashboards?view=${c.view}`;
    case "projects": return `/api/export/projects?format=${c.format}`;
    case "budget": return c.format === "open" ? `/projects/${e(c.project)}/finance` : `/api/export/budget?projectId=${e(c.project)}&format=${c.format}`;
    case "agile": return `/projects/${e(c.project)}/reports`;
  }
}
