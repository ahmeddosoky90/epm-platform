import type { Instrumentation } from "next";

/** Errors while a page or server component renders. The digest is the reference the error page shows. */
export const onRequestError: Instrumentation.onRequestError = async (err, _request, context) => {
  // Written as a positive test, so the build leaves the import out of the edge bundle, which has no Node.js modules
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { log } = await import("./lib/log");
    log.error("page.unhandled", { digest: (err as { digest?: string }).digest, route: context.routePath, routeType: context.routeType }, err);
  }
};
