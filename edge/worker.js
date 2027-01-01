/**
 * Public address of the app, on Cloudflare Workers. It passes every request on to Render, because many networks
 * in Egypt cannot connect to Render directly (docs/DEPLOY.md).
 *
 * Render sees this Worker as the visitor, so the visitor's address and the public host name travel in x-edge-* headers.
 * The app believes them only with the shared key (src/lib/edge-proxy.ts).
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/edge-check") return new Response("Lumen PMO: this address works from your network.\n", { headers: { "cache-control": "no-store" } });

    const origin = new URL(env.ORIGIN);
    const headers = new Headers(request.headers);
    for (const name of [...headers.keys()]) if (name.startsWith("x-edge-")) headers.delete(name);
    headers.set("x-edge-host", url.host);
    headers.set("x-edge-client-ip", request.headers.get("cf-connecting-ip") ?? "");
    if (env.EDGE_PROXY_KEY) headers.set("x-edge-key", env.EDGE_PROXY_KEY);

    // Only the path and query come from the visitor. Resolving the path as a link would let "//other.host" choose the server.
    const target = new URL(origin);
    target.pathname = url.pathname;
    target.search = url.search;
    const upstream = await fetch(target, { method: request.method, headers, body: request.body, redirect: "manual" });
    if (upstream.webSocket) return upstream;

    // An absolute redirect to Render would take the visitor back to the address they cannot reach.
    const location = upstream.headers.get("location");
    if (!location || !URL.canParse(location) || new URL(location).host !== origin.host) return upstream;
    const to = new URL(location);
    const res = new Response(upstream.body, upstream);
    res.headers.set("location", url.origin + to.pathname + to.search + to.hash);
    return res;
  },
};
