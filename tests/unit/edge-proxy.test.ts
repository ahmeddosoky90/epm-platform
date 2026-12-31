import { describe, expect, it } from "vitest";
import { applyProxyHeaders } from "@/lib/edge-proxy";
import { CLIENT_IP_HEADER } from "@/lib/client-ip";

const env = { EDGE_PROXY_KEY: "shared-key", RENDER: "true" };
const viaWorker = (key?: string) => ({ host: "app.onrender.com", "cf-connecting-ip": "2a06:98c0:3600::103", "x-edge-host": "app.example.workers.dev", "x-edge-client-ip": "41.33.0.7", ...(key ? { "x-edge-key": key } : {}) }) as Record<string, string | undefined>;

describe("requests through the Cloudflare Worker", () => {
  it("uses the visitor's address and the public host when the key matches", () => {
    const h = viaWorker("shared-key");
    expect(applyProxyHeaders(h, "10.0.0.1", env)).toBe("41.33.0.7");
    expect(h).toMatchObject({ host: "app.example.workers.dev", "x-forwarded-host": "app.example.workers.dev", [CLIENT_IP_HEADER]: "41.33.0.7" });
    expect(Object.keys(h).some((k) => k.startsWith("x-edge-"))).toBe(false);
  });
  it.each([["wrong", "other-key", env], ["missing", undefined, env], ["not configured", "shared-key", { RENDER: "true" }]])("ignores them when the key is %s", (_n, key, e) => {
    const h = viaWorker(key);
    expect(applyProxyHeaders(h, "10.0.0.1", e)).toBe("2a06:98c0:3600::103");
    expect(h.host).toBe("app.onrender.com");
    expect(h["x-forwarded-host"]).toBeUndefined();
    expect(Object.keys(h).some((k) => k.startsWith("x-edge-"))).toBe(false);
  });
});
