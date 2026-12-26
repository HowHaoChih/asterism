import { readFileSync, existsSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { canRegisterPwa, registerPwa } from "./pwa";

const publicDir = new URL("../../public/", import.meta.url);

describe("PWA", () => {
  it("never registers on Tauri or insecure remote origins", () => {
    expect(canRegisterPwa({ protocol: "https:", hostname: "example.com" }, true)).toBe(false);
    expect(canRegisterPwa({ protocol: "tauri:", hostname: "localhost" }, false)).toBe(false);
    expect(canRegisterPwa({ protocol: "http:", hostname: "tauri.localhost" }, false)).toBe(false);
    expect(canRegisterPwa({ protocol: "http:", hostname: "example.com" }, false)).toBe(false);
    expect(canRegisterPwa({ protocol: "http:", hostname: "127.0.0.1" }, false)).toBe(true);
    expect(canRegisterPwa({ protocol: "https:", hostname: "example.com" }, false)).toBe(true);
  });
  it("does not register from the Tauri webview", () => {
    const register = vi.fn();
    vi.stubEnv("PROD", true);
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    vi.stubGlobal("location", { protocol: "http:", hostname: "tauri.localhost" });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try { registerPwa(); expect(register).not.toHaveBeenCalled(); }
    finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });
  it("ships the manifest and real PNG icons at the declared dimensions", () => {
    const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", publicDir), "utf8").replace(/^\uFEFF/, ""));
    expect(manifest.share_target).toEqual({ action: "./?asterism_share=1", method: "GET", params: { title: "share_title", text: "share_text", url: "share_url" } });
    expect(manifest).toMatchObject({ name: "Asterism", short_name: "Asterism", display: "standalone", start_url: "./", scope: "./", theme_color: "#08090c", background_color: "#08090c" });
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === "maskable")).toBe(true);
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const icon of manifest.icons) {
      const path = new URL(icon.src, publicDir);
      expect(existsSync(path)).toBe(true);
      const png = readFileSync(path);
      expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
    }
  });
  it("only intercepts declared same-origin assets and app navigation", () => {
    const handlers: Record<string, (event: any) => void> = {};
    const self = { registration: { scope: "https://site.example/repo/" }, __ASTERISM_REVISION__: "1", __ASTERISM_ASSETS__: ["assets/app-123.js"], addEventListener: (name: string, cb: (event: any) => void) => { handlers[name] = cb; } };
    runInNewContext(readFileSync(new URL("sw.js", publicDir), "utf8"), { self, URL, importScripts: () => {} });
    const intercepts = (url: string, opts: { mode?: string; headers?: Record<string, string>; method?: string } = {}) => {
      const respondWith = vi.fn((promise: Promise<unknown>) => { void promise.catch(() => {}); });
      handlers.fetch!({ request: { url, method: opts.method ?? "GET", mode: opts.mode ?? "cors", headers: new Headers(opts.headers) }, respondWith });
      return respondWith.mock.calls.length > 0;
    };
    expect(intercepts("https://site.example/repo/assets/app-123.js")).toBe(true);
    expect(intercepts("https://site.example/repo/", { mode: "navigate" })).toBe(true);
    expect(intercepts("https://site.example/repo/?asterism_share=1&share_text=private", { mode: "navigate" })).toBe(false);
    for (const url of ["https://api.github.com/user", "https://api.openai.com/v1/models", "https://site.example/api/test", "https://site.example/repo/api/test", "https://site.example/repo/assets/secret.js", "https://site.example/repo/assets/app-123.js?token=x"]) expect(intercepts(url)).toBe(false);
    expect(intercepts("https://site.example/repo/assets/app-123.js", { headers: { Authorization: "Bearer secret" } })).toBe(false);
    expect(intercepts("https://site.example/repo/", { mode: "navigate", headers: { Authorization: "Bearer secret" } })).toBe(false);
    expect(intercepts("https://site.example/repo/assets/app-123.js", { headers: { "x-api-key": "secret" } })).toBe(false);
    expect(intercepts("https://site.example/repo/assets/app-123.js", { method: "POST" })).toBe(false);
  });
});
