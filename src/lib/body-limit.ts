import type { IncomingMessage, ServerResponse } from "http";
import { SESSION_COOKIE } from "./session-cookie";

const MB = 1024 * 1024;
const JSON_MAX = MB;
const FORM_MAX = (Number(process.env.UPLOAD_MAX_MB ?? 25) + 1) * MB;

/**
 * Stops large request bodies before Next.js collects them in memory. Only file uploads may be larger than 1 MB, and only from
 * a browser that is signed in (the route then checks the session itself). Returns false when the request has been refused.
 */
export function limitBody(req: IncomingMessage, res: ServerResponse): boolean {
  const upload = /^multipart\/form-data/i.test(req.headers["content-type"] ?? "") && (req.headers.cookie ?? "").includes(`${SESSION_COOKIE}=`);
  const max = upload ? FORM_MAX : JSON_MAX;
  const message = upload ? `The file is larger than ${FORM_MAX / MB - 1} MB. Choose a smaller file.` : "The request is too large";
  if (Number(req.headers["content-length"] ?? 0) > max) {
    res.writeHead(413, { "Content-Type": "application/json", Connection: "close" }).end(JSON.stringify({ error: { code: "TOO_LARGE", message } }));
    return false;
  }
  // A chunked body has no length up front, so it is counted as it arrives
  if (req.headers["transfer-encoding"]) {
    let size = 0; const push = req.push.bind(req);
    req.push = (chunk, encoding) => { size += chunk?.length ?? 0; if (size > max) { req.destroy(); return false; } return push(chunk, encoding); };
  }
  return true;
}
