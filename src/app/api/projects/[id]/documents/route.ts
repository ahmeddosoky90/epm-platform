import { api } from "@/lib/api";
import { readForm } from "@/lib/http";
import { visibleProject } from "@/lib/services/access";
import { listDocuments, uploadDocument } from "@/lib/services/documents";
export const GET = api(async (_r, ctx, p) => { const { project, ...rest } = await listDocuments(ctx, p.id); return { ...rest, project: visibleProject(ctx, project) }; });
/** multipart: file, and either documentId (new version) or title+category[+issueKey, gateStageId] */
export const POST = api(async (req, ctx, p) => uploadDocument(ctx, p.id, await readForm(req)));
