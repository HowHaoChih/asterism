// @vitest-environment happy-dom
/** A first visit follows the browser language; anything already stored always wins. */
import { readFileSync } from "node:fs";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { detectBrowserLocale } from "../src/i18n";

const persisted: { current: unknown } = { current: null };

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: { loadState: async () => persisted.current, saveState: async () => {} },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {} },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { migrateAndNormalizeState } = await import("../src/store/stateMigrations");
const { UI_LANGUAGE_STORAGE_KEY } = await import("../src/store/uiLanguageStorage");

const CASES: [readonly string[], string][] = [
  [["zh-TW"], "zh-TW"],
  [["zh-HK"], "zh-TW"],
  [["zh-MO"], "zh-TW"],
  [["zh-Hant"], "zh-TW"],
  [["zh-Hant-HK"], "zh-TW"],
  [["zh_TW"], "zh-TW"],
  [["zh-CN"], "zh-CN"],
  [["zh-SG"], "zh-CN"],
  [["zh-Hans"], "zh-CN"],
  [["zh-Hans-HK"], "zh-CN"],
  [["zh"], "zh-CN"],
  [["ja"], "ja"],
  [["ja-JP"], "ja"],
  [["ko-KR"], "ko"],
  [["EN-us"], "en"],
  [["fr-FR"], "en"],
  [["de-DE"], "en"],
  // Only the language subtag counts, not a shared prefix.
  [["kok-IN"], "en"],
  [["fr-FR", "ja-JP", "en-US"], "ja"],
  [["en-US", "zh-TW"], "en"],
  [[""], "en"],
];

function stubBrowser(languages: readonly string[], language = languages[0] ?? "") {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
  vi.spyOn(navigator, "language", "get").mockReturnValue(language);
}

function savedState(uiLanguage: string | undefined): AsterismState {
  const demo = createDemoState();
  return { ...demo, config: { ...demo.config, uiLanguage } } as AsterismState;
}

async function hydrate() {
  const hook = renderHook(() => useAsterism());
  await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
  return hook.result.current;
}

beforeEach(() => {
  localStorage.clear();
  persisted.current = null;
  document.title = "Asterism";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("detectBrowserLocale", () => {
  it.each(CASES)("maps %j to %s", (languages, expected) => {
    expect(detectBrowserLocale(languages)).toBe(expected);
  });

  it("accepts a single tag and falls back to English without one", () => {
    expect(detectBrowserLocale("ko-KR")).toBe("ko");
    expect(detectBrowserLocale(null)).toBe("en");
    expect(detectBrowserLocale([])).toBe("en");
  });

  it("reads navigator.languages, then navigator.language", () => {
    stubBrowser(["ja-JP"], "ko-KR");
    expect(detectBrowserLocale()).toBe("ja");
    stubBrowser([], "ko-KR");
    expect(detectBrowserLocale()).toBe("ko");
  });
});

describe("index.html bootstrap", () => {
  const html = readFileSync(`${import.meta.dirname}/../index.html`, "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1])
    .find((code) => code.includes("asterism_ui_language"))!;
  const boot = () => {
    document.documentElement.lang = "";
    new Function(script)();
    return document.documentElement.lang;
  };

  it("ships a neutral title", () => {
    expect(html).toContain("<title>Asterism</title>");
  });

  it.each(CASES)("agrees with detectBrowserLocale for %j", (languages, expected) => {
    stubBrowser(languages);
    expect(boot()).toBe(expected);
  });

  it("prefers a stored language and ignores an invalid one", () => {
    stubBrowser(["ja-JP"]);
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, "ko");
    expect(boot()).toBe("ko");
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, "xx");
    expect(boot()).toBe("ja");
  });
});

describe("first run", () => {
  it("starts in the browser language for the interface and the AI output", async () => {
    stubBrowser(["ja-JP"]);
    const app = await hydrate();
    expect(app.state.config).toMatchObject({ uiLanguage: "ja", language: "ja" });
    expect(document.documentElement.lang).toBe("ja");
  });

  it("keeps the language of a saved state", async () => {
    stubBrowser(["ja-JP"]);
    persisted.current = savedState("zh-CN");
    expect((await hydrate()).state.config).toMatchObject({ uiLanguage: "zh-CN", language: "zh-CN" });
  });

  it("does not switch an older saved state that has no language field", async () => {
    stubBrowser(["en-US"]);
    persisted.current = savedState(undefined);
    expect((await hydrate()).uiLanguage).toBe("zh-TW");
  });

  it("lets a stored choice win even when the state itself is gone", async () => {
    stubBrowser(["en-US"]);
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, "ko");
    expect((await hydrate()).uiLanguage).toBe("ko");
  });

  it("only overrides the language when the caller marks a first run", () => {
    expect(migrateAndNormalizeState(savedState("ko")).config.uiLanguage).toBe("ko");
    expect(
      migrateAndNormalizeState(savedState("zh-TW"), { firstRunLocale: "en" }).config,
    ).toMatchObject({ uiLanguage: "en", language: "en" });
  });
});
