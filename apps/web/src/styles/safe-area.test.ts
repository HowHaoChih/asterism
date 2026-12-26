import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mobilePlatform } from "../lib/platform";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("safe areas", () => {
  it("asks for the whole screen without limiting zoom", () => {
    const viewport = read("../../index.html").match(/name="viewport" content="([^"]+)"/)![1];
    expect(viewport).toContain("viewport-fit=cover");
    expect(viewport).not.toMatch(/user-scalable|maximum-scale/);
  });

  it("reads all four insets, with a zero fallback", () => {
    const css = read("./mobile.css");
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(css).toContain(`--safe-${side}: env(safe-area-inset-${side}, 0px);`);
    }
  });

  it("keeps a 100vh fallback ahead of the dynamic viewport height", () => {
    expect(read("./app.css")).toMatch(/height: 100vh;\s*height: 100dvh;/);
  });

  it("lets the tab bar and the toast clear the gesture bar", () => {
    const shell = read("../components/shell.css");
    expect(shell).toContain("calc(57px + var(--safe-bottom, 0px))");
    expect(shell).toContain("padding-bottom: var(--safe-bottom, 0px);");
  });
});

describe("mobilePlatform", () => {
  afterEach(() => vi.unstubAllGlobals());

  const agent = (userAgent: string, maxTouchPoints = 0) =>
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints });

  it("knows phones, including an iPad that calls itself a Mac", () => {
    agent("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36");
    expect(mobilePlatform()).toBe("android");
    agent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    expect(mobilePlatform()).toBe("ios");
    agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5);
    expect(mobilePlatform()).toBe("ios");
  });

  it("leaves computers alone, and lets a shell state the platform", () => {
    agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10);
    expect(mobilePlatform()).toBeNull();
    vi.stubGlobal("document", { documentElement: { dataset: { platform: "android" } } });
    expect(mobilePlatform()).toBe("android");
  });
});
