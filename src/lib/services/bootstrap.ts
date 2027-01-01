import { randomUUID } from "crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { placeStatus } from "../calc/board-columns";
import { SYSTEM_ROLES } from "../rbac/permissions";

type Tx = Prisma.TransactionClient | PrismaClient;

export const DEFAULT_ISSUE_TYPES = [
  { name: "Epic", icon: "zap", color: "#af52de", level: 3 },
  { name: "Feature", icon: "star", color: "#5856d6", level: 3 },
  { name: "Story", icon: "bookmark", color: "#34c759", level: 2 },
  { name: "Task", icon: "check-square", color: "#0a84ff", level: 2 },
  { name: "Bug", icon: "bug", color: "#ff3b30", level: 2 },
  { name: "Requirement", icon: "file-text", color: "#64d2ff", level: 2 },
  { name: "Change Request", icon: "git-pull-request", color: "#ff9f0a", level: 2 },
  { name: "Risk", icon: "alert-triangle", color: "#ff9500", level: 2 },
  { name: "Issue", icon: "alert-octagon", color: "#ff453a", level: 2 },
  { name: "Milestone", icon: "flag", color: "#30b0c7", level: 2 },
  { name: "Deliverable", icon: "package", color: "#a2845e", level: 2 },
  { name: "Subtask", icon: "corner-down-right", color: "#8e8e93", level: 1 },
];

export const DEFAULT_LIFECYCLE = [
  ["Idea", false], ["Initial Assessment", false], ["Business Case Development", false], ["Business Case Approval", true],
  ["Initiation", true], ["Planning", false], ["Execution", true], ["Monitoring and Control", false], ["Closure", true], ["Closed", false],
] as const;

export const DEFAULT_GATES: { name: string; checklist: string[]; approverRoles: string[]; validityDays?: number }[] = [
  { name: "Idea Assessment", checklist: ["Problem statement", "Strategic alignment"], approverRoles: ["PORTFOLIO_MANAGER"] },
  { name: "Business Case Approval", checklist: ["Approved business case", "Cost estimate", "Benefits defined"], approverRoles: ["PORTFOLIO_MANAGER", "FINANCE", "EXECUTIVE"], validityDays: 365 },
  { name: "Project Initiation", checklist: ["Approved project charter", "Defined project team", "Approved budget"], approverRoles: ["PMO_ADMIN"] },
  { name: "Planning Approval", checklist: ["Approved project plan", "Defined milestones", "Risk assessment", "Architecture approval"], approverRoles: ["PMO_ADMIN", "EXECUTIVE"] },
  { name: "Execution Authorization", checklist: ["Security assessment", "Compliance assessment", "Procurement approval"], approverRoles: ["HEAD_OF_PMO"] },
  { name: "Mid-Project Review", checklist: ["Status report", "Updated forecast"], approverRoles: ["PMO_ADMIN"] },
  { name: "Closure Approval", checklist: ["Closure report", "Lessons learned", "Handover sign-off"], approverRoles: ["PMO_ADMIN", "EXECUTIVE"] },
  { name: "Benefits Realization Review", checklist: ["Benefits measured"], approverRoles: ["STRATEGY"] },
];

export const DEFAULT_CRITERIA = [
  ["Strategic Alignment", 25], ["Business Value", 25], ["Regulatory Importance", 20], ["Financial Return", 15], ["Delivery Feasibility", 15],
] as const;

/** Default workflow per BRD 5.2, with rules: Done requires no open blockers + resolution. */
export async function createDefaultWorkflow(tx: Tx, workspaceId: string) {
  const wf = await tx.workflow.create({ data: { workspaceId, name: "Default Delivery Workflow", description: "Open → To Do → In Progress → In Review → Testing → Done", isDefault: true } });
  const defs = [
    ["Open", "TODO", "#8e8e93", true], ["To Do", "TODO", "#8e8e93", false], ["In Progress", "IN_PROGRESS", "#0a84ff", false],
    ["In Review", "IN_PROGRESS", "#5e5ce6", false], ["Testing", "IN_PROGRESS", "#bf5af2", false], ["Done", "DONE", "#34c759", false],
    ["Blocked", "IN_PROGRESS", "#ff3b30", false], ["On Hold", "TODO", "#ff9f0a", false], ["Reopened", "TODO", "#ff9500", false], ["Cancelled", "DONE", "#636366", false],
  ] as const;
  const s: Record<string, string> = Object.fromEntries(defs.map(([name]) => [name, randomUUID()]));
  await tx.workflowStatus.createMany({ data: defs.map(([name, category, color, isInitial], i) => ({ id: s[name], workflowId: wf.id, name, category, color, sortOrder: i, isInitial })) });
  const T = (name: string, from: string | null, to: string, extra: Partial<Prisma.WorkflowTransitionCreateManyInput> = {}) =>
    ({ workflowId: wf.id, name, fromStatusId: from ? s[from] : null, toStatusId: s[to], allowedRoles: [], requiredFields: [], ...extra });
  await tx.workflowTransition.createMany({ data: [
    T("Plan", "Open", "To Do"),
    T("Start", "Open", "In Progress", { requiredFields: ["assigneeId"] }),
    T("Start", "To Do", "In Progress", { requiredFields: ["assigneeId"] }),
    T("Start", "Reopened", "In Progress", { requiredFields: ["assigneeId"] }),
    T("Back to To Do", "In Progress", "To Do"),
    T("Submit for review", "In Progress", "In Review"),
    T("Send to testing", "In Review", "Testing"),
    T("Request changes", "In Review", "In Progress"),
    T("Fail testing", "Testing", "In Progress"),
    T("Pass testing", "Testing", "Done", { conditions: { noOpenBlockers: true }, postFunctions: { setResolution: "Done" } }),
    T("Done", "In Review", "Done", { conditions: { noOpenBlockers: true }, postFunctions: { setResolution: "Done" } }),
    T("Done", "In Progress", "Done", { conditions: { noOpenBlockers: true }, postFunctions: { setResolution: "Done" } }),
    T("Done", "To Do", "Done", { conditions: { noOpenBlockers: true }, postFunctions: { setResolution: "Done" } }),
    T("Block", null, "Blocked"),
    T("Unblock", "Blocked", "In Progress"),
    T("Put on hold", null, "On Hold"),
    T("Resume", "On Hold", "To Do"),
    T("Reopen", "Done", "Reopened", { allowedRoles: ["HEAD_OF_PMO", "PROJECT_MANAGER", "PRODUCT_OWNER", "SCRUM_MASTER", "PMO_ADMIN"] }),
    T("Cancel", null, "Cancelled", { allowedRoles: ["HEAD_OF_PMO", "PROJECT_MANAGER", "PRODUCT_OWNER", "PMO_ADMIN"], postFunctions: { setResolution: "Won't Do" } }),
  ] });
  return { workflow: wf, statusIds: s };
}

/** Everything a new workspace needs to be usable. Idempotent per workspace creation call. */
export async function bootstrapWorkspace(tx: Tx, workspaceId: string) {
  await tx.role.createMany({ data: SYSTEM_ROLES.map((r) => ({ workspaceId, key: r.key, name: r.name, description: r.description, isSystem: true, permissions: r.permissions })) });
  const types: Record<string, string> = Object.fromEntries(DEFAULT_ISSUE_TYPES.map((t) => [t.name, randomUUID()]));
  await tx.issueType.createMany({ data: DEFAULT_ISSUE_TYPES.map((t) => ({ id: types[t.name], workspaceId, ...t, isSystem: true })) });
  await tx.lifecycleStage.createMany({ data: DEFAULT_LIFECYCLE.map(([name, requiresApproval], i) => ({ workspaceId, name, sortOrder: i, requiresApproval })) });
  await tx.governanceStageDef.createMany({ data: DEFAULT_GATES.map((g, i) => ({ workspaceId, sortOrder: i, ...g })) });
  await tx.priorityCriterion.createMany({ data: DEFAULT_CRITERIA.map(([name, weight], i) => ({ workspaceId, name, weight, sortOrder: i })) });
  const wf = await createDefaultWorkflow(tx, workspaceId);
  await tx.projectTemplate.create({ data: { workspaceId, name: "Hybrid Delivery Project", methodology: "HYBRID", description: "Stage-gated project with agile delivery",
    definition: { milestones: [{ name: "Charter approved", offsetDays: 14 }, { name: "Plan baselined", offsetDays: 45 }, { name: "MVP release", offsetDays: 150 }, { name: "Go-live", offsetDays: 300 }],
      tasks: [{ summary: "Draft project charter", type: "Task" }, { summary: "Stakeholder analysis", type: "Task" }, { summary: "Define product backlog", type: "Epic" }],
      documents: ["Business Case", "Project Charter", "Project Plan"], boards: ["KANBAN", "SCRUM"] } } });
  await tx.projectTemplate.create({ data: { workspaceId, name: "Waterfall Infrastructure Project", methodology: "WATERFALL", description: "Classic phased delivery",
    definition: { milestones: [{ name: "Design complete", offsetDays: 30 }, { name: "Build complete", offsetDays: 120 }, { name: "UAT sign-off", offsetDays: 160 }, { name: "Cutover", offsetDays: 180 }],
      tasks: [{ summary: "Requirements sign-off", type: "Deliverable" }, { summary: "Solution design", type: "Deliverable" }], documents: ["Project Charter", "Architecture Documents", "Test Plans"], boards: ["KANBAN"] } } });
  return { types, workflow: wf };
}

export async function createDefaultBoards(tx: Tx, projectId: string, workflowId: string | null, methodology: string) {
  if (!workflowId) return;
  const st = await tx.workflowStatus.findMany({ where: { workflowId }, orderBy: { sortOrder: "asc" } });
  const ids = (...names: string[]) => st.filter((s) => names.includes(s.name)).map((s) => s.id);
  const columns = [
    { name: "To Do", statusIds: ids("Open", "To Do", "Reopened", "On Hold") },
    { name: "In Progress", statusIds: ids("In Progress", "Blocked"), wipLimit: 6 },
    { name: "Review", statusIds: ids("In Review"), wipLimit: 4 },
    { name: "Testing", statusIds: ids("Testing"), wipLimit: 4 },
    { name: "Done", statusIds: ids("Done", "Cancelled") },
  ];
  // Statuses with other names join the column of their category; a workflow with quite different statuses gets one column per status
  let cols = columns as { name: string; statusIds: string[]; wipLimit?: number }[];
  for (const s of st) cols = placeStatus(cols, s, st);
  if (columns.some((c) => !c.statusIds.length)) cols = st.map((s) => ({ name: s.name, statusIds: [s.id] }));
  const kinds = methodology === "WATERFALL" ? ["KANBAN"] : ["KANBAN", "SCRUM"];
  const boards = kinds.map((kind) => ({ id: randomUUID(), projectId, kind, name: kind === "KANBAN" ? "Kanban board" : "Scrum board" }));
  await tx.board.createMany({ data: boards });
  await tx.boardColumn.createMany({ data: boards.flatMap((b) => cols.map((c, i) => ({ ...c, boardId: b.id, sortOrder: i }))) });
}
