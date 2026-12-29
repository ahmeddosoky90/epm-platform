import { api } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { readForm } from "@/lib/http";
import { importIssues } from "@/lib/services/issue-import";
/** POST a CSV file. Without commit=1 the file is only checked. */
export const POST = api(async (req, ctx, p) => {
  const form = await readForm(req, 5); const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a CSV file");
  return importIssues(ctx, p.id, new Uint8Array(await file.arrayBuffer()), file.name.slice(0, 200), form.get("commit") === "1");
});
