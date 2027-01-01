import { AppError, badRequest } from "./errors";

export const UPLOAD_MAX_MB = Number(process.env.UPLOAD_MAX_MB ?? 25);

/** Content-Disposition that is valid for any file name, including Arabic (RFC 6266 / RFC 5987). */
export function contentDisposition(type: "attachment" | "inline", name: string): string {
  const ascii = name.normalize("NFKD").replace(/[^\x20-\x7e]/g, "_").replace(/["\\%]/g, "_");
  const utf8 = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

/** No form here sends more than a handful. Every part becomes an object, so a body full of tiny ones would fill the memory. */
const MAX_PARTS = 50;
function countParts(body: Buffer, boundary: string) {
  let parts = 0;
  for (let at = body.indexOf(`--${boundary}`); at >= 0 && parts <= MAX_PARTS; at = body.indexOf(`--${boundary}`, at + 1)) parts++;
  return parts;
}

/** Reads a multipart body; oversize requests get a clear message instead of a parse error. */
export async function readForm(req: Request, maxMb = UPLOAD_MAX_MB): Promise<FormData> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > (maxMb + 1) * 1024 * 1024) throw new AppError(413, "FILE_TOO_LARGE", `The file is larger than ${maxMb} MB. Choose a smaller file.`);
  const unreadable = () => badRequest("The upload could not be read. Send the file again.");
  const boundary = /^multipart\/form-data\s*;\s*boundary="?([^";\s]{1,70})"?\s*$/i.exec(req.headers.get("content-type") ?? "")?.[1];
  if (!boundary) throw unreadable();
  const body = Buffer.from(await req.arrayBuffer());
  if (countParts(body, boundary) > MAX_PARTS) throw unreadable();
  try { return await new Response(body, { headers: { "content-type": `multipart/form-data; boundary="${boundary}"` } }).formData(); } catch { throw unreadable(); }
}
