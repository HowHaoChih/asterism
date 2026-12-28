import { readFileSync } from "node:fs";
import type { AsterismState } from "@asterism/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listenDesktopQuickCapture } from "../hooks/useDesktopQuickCapture";
import { connectBackHistory } from "../lib/backNavigation";
import { footprintFacts } from "../views/settings/privacyFootprintMetrics";
import {
  listenDesktopTrayActions,
  setDesktopTraySummary,
  setDesktopUnreadBadge,
  setDesktopWindowTheme,
  type TauriInvoke,
} from "./tauri";

const listen = vi.hoisted(() => vi.fn(async () => () => undefined));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

function stubPhone(userAgent: string): void {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 5 });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
}

afterEach(() => {
  vi.unstubAllGlobals();
  listen.mockClear();
});

describe.each(["Mozilla/5.0 (Linux; Android 15)", "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)"])(
  "desktop-only shell features on a phone (%s)",
  (userAgent) => {
    it("calls no title, theme or tray command", async () => {
      stubPhone(userAgent);
      const invoke = vi.fn(async () => undefined) as unknown as TauriInvoke;
      await expect(setDesktopUnreadBadge(3, invoke)).resolves.toBe(false);
      await setDesktopWindowTheme("dark", invoke);
      await setDesktopTraySummary(3, "synced", "en", invoke);
      expect(invoke).not.toHaveBeenCalled();
    });

    it("claims a keychain for a typed key only where there is one", () => {
      stubPhone(userAgent);
      const { credentials } = footprintFacts(
        { config: { llm: {} } as AsterismState["config"] },
        { hasManualKey: true, hasEnvironmentKey: false, hasGithubToken: true, llmEnabled: false },
      );
      expect(credentials).toBe(userAgent.includes("Android") ? "keychain" : "memory");
    });

    it("subscribes to no tray or quick capture event", async () => {
      stubPhone(userAgent);
      await listenDesktopTrayActions(() => undefined);
      await listenDesktopQuickCapture(() => undefined);
      expect(listen).not.toHaveBeenCalled();
    });
  },
);

describe("Android back key", () => {
  it("is asked of the function the page actually installs", () => {
    const activity = readFileSync(
      new URL(
        "../../../desktop/src-tauri/gen/android/app/src/main/java/dev/asterism/app/MainActivity.kt",
        import.meta.url,
      ),
      "utf8",
    );
    const asked = /window\.(\w+)\?\.\(\) === true/.exec(activity)?.[1];
    const win = Object.assign(new EventTarget(), {
      history: { state: null, pushState: vi.fn(), replaceState: vi.fn(), go: vi.fn() },
      setTimeout: vi.fn(),
      clearTimeout: vi.fn(),
    }) as unknown as Window;
    const disconnect = connectBackHistory(win);
    expect(asked).toBeDefined();
    expect(typeof (win as unknown as Record<string, unknown>)[asked!]).toBe("function");
    disconnect();
  });
});
