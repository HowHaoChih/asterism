import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../../../examples/cloudflare-worker-proxy/worker.js", import.meta.url), "utf8").replace(/^\uFEFF/, "");
const worker = (await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`)).default;
const env = { ALLOWED_ORIGIN: "https://app.example" };
const request = (path: string, init: RequestInit = {}) => new Request(`https://proxy.example${path}`, { ...init, headers: { Origin: env.ALLOWED_ORIGIN, ...init.headers } });
afterEach(() => vi.unstubAllGlobals());

describe("personal proxy", () => {
  it.each(["/login/device/code", "/login/oauth/access_token"])("relays only the device POST to %s", async (path) => {
    const body = "client_id=public";
    const post = vi.fn(async (_url: string, options: RequestInit) => {
      expect(await new Response(options.body).text()).toBe(body);
      return Response.json({ mock: true });
    });
    vi.stubGlobal("fetch", post);
    const proxyPath = "/github" + path;
    expect((await worker.fetch(request(proxyPath), env)).status).toBe(405);
    expect((await worker.fetch(request(proxyPath + "?x=y", { method: "POST" }), env)).status).toBe(404);
    expect((await worker.fetch(request(proxyPath, {
      method: "OPTIONS",
      headers: { "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization" },
    }), env)).status).toBe(403);
    const result = await worker.fetch(request(proxyPath, {
      method: "POST",
      body,
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Bearer existing", Cookie: "private=secret", "X-API-Key": "secret" },
    }), env);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ mock: true });
    expect(post).toHaveBeenCalledOnce();
    const [url, options] = post.mock.calls[0]!;
    expect(url).toBe("https://github.com" + path);
    expect(options.redirect).toBe("manual");
    expect([...new Headers(options.headers)]).toEqual([
      ["accept", "application/json"], ["content-type", "application/x-www-form-urlencoded"],
    ]);
  });
  it("fails closed for missing configuration, other origins, paths, queries and methods", async () => {
    expect((await worker.fetch(request("/openai/v1/models"), {})).status).toBe(500);
    expect((await worker.fetch(new Request("https://proxy.example/openai/v1/models"), env)).status).toBe(403);
    for (const path of ["/http://127.0.0.1/", "/openai/v1/models?url=http://127.0.0.1", "/openai/v1/files", "/constructor"]) expect((await worker.fetch(request(path), env)).status).toBe(404);
    expect((await worker.fetch(request("/openai/v1/models", { method: "POST" }), env)).status).toBe(405);
  });
  it("forwards only allowed headers to the fixed upstream and refuses redirects", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } }));
    vi.stubGlobal("fetch", fetch);
    const response = await worker.fetch(request("/openai/v1/models", { headers: { Origin: env.ALLOWED_ORIGIN, Authorization: "Bearer secret", Cookie: "secret" } }), env);
    expect(response.status).toBe(502);
    expect(fetch).toHaveBeenCalledOnce();
    const [target, options] = fetch.mock.calls[0]!;
    expect(target).toBe("https://api.openai.com/v1/models");
    expect(options.redirect).toBe("manual");
    expect(options.headers.get("authorization")).toBe("Bearer secret");
    expect(options.headers.has("cookie")).toBe(false);
  });
});
