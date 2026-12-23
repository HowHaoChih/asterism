// @vitest-environment happy-dom
/** One language switch drives both the interface and the AI output language. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, fireEvent, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { LlmClient, type AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";

const persisted: { current: unknown } = { current: null };

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => persisted.current,
      saveState: async () => {},
    },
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
const { migrateAndNormalizeState, validateAndNormalizeImportedState } = await import(
  "../src/store/stateMigrations"
);
const { UI_LANGUAGE_STORAGE_KEY } = await import("../src/store/uiLanguageStorage");
const { LanguageBand } = await import("../src/views/settings/LanguageBand");

function divergedState(): AsterismState {
  const demo = createDemoState();
  return {
    ...demo,
    config: { ...demo.config, uiLanguage: "zh-TW", language: "en" },
    summariesByLang: { "zh-TW": { "a/zh": "中文" }, en: { "a/en": "english" } },
    briefsByLang: {},
  };
}

async function hydratedHook() {
  const hook = renderHook(() => useAsterism());
  await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
  return hook;
}

beforeEach(() => {
  localStorage.clear();
  persisted.current = divergedState();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("unified language", () => {
  it("aligns a diverged persisted state and imported backup to the UI language", () => {
    const migrated = migrateAndNormalizeState(divergedState());
    expect(migrated.config.language).toBe("zh-TW");
    expect(migrated.summaries).toEqual(migrated.summariesByLang?.["zh-TW"]);

    const imported = validateAndNormalizeImportedState(JSON.parse(JSON.stringify(divergedState())));
    expect(imported.ok).toBe(true);
    if (imported.ok) expect(imported.state.config.language).toBe("zh-TW");
  });

  it("lets the synchronously stored UI language win for both on hydration", async () => {
    localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, "en");
    const { result } = await hydratedHook();
    expect(result.current.state.config.uiLanguage).toBe("en");
    expect(result.current.state.config.language).toBe("en");
    expect(result.current.activeSummaries["a/en"]).toBe("english");
  });

  it.each(["setUiLanguage", "setSummaryLanguage"] as const)(
    "%s switches both languages, the cache and the stored choice",
    async (method) => {
      const { result } = await hydratedHook();
      await act(async () => result.current[method]("en"));
      await waitFor(() => expect(result.current.state.config.uiLanguage).toBe("en"));
      expect(result.current.state.config.language).toBe("en");
      expect(result.current.summaryLanguage).toBe("en");
      expect(result.current.activeSummaries["a/en"]).toBe("english");
      expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBe("en");
    },
  );

  it("cancels the previous language's in-flight summaries", async () => {
    vi.spyOn(LlmClient.prototype, "enabled", "get").mockReturnValue(true);
    const state = divergedState();
    persisted.current = { ...state, config: { ...state.config, mode: "live" } };
    const pending: { lang: string; resolve: (text: string) => void }[] = [];
    vi.spyOn(LlmClient.prototype, "summarizeRepo").mockImplementation(
      (_name, _desc, _topics, lang) =>
        new Promise<string>((resolve) => pending.push({ lang: String(lang), resolve })),
    );
    const { result } = await hydratedHook();

    await act(async () => result.current.setUiLanguage("en"));
    await waitFor(() => expect(pending.length).toBe(1));
    await act(async () => result.current.setUiLanguage("ja"));
    await waitFor(() => expect(pending.length).toBe(2));
    expect(pending.map((p) => p.lang)).toEqual(["en", "ja"]);
    const enBefore = result.current.state.summariesByLang?.en;

    await act(async () => pending[0].resolve("stale"));
    expect(result.current.state.summariesByLang?.en).toEqual(enBefore);
    expect(pending.length).toBe(2);
    expect(result.current.state.config.language).toBe("ja");
  });

  it("never sends demo repositories to the model on a switch", async () => {
    vi.spyOn(LlmClient.prototype, "enabled", "get").mockReturnValue(true);
    const summarize = vi.spyOn(LlmClient.prototype, "summarizeRepo").mockResolvedValue("paid");
    const { result } = await hydratedHook();
    expect(result.current.state.config.mode).toBe("demo");

    await act(async () => result.current.setUiLanguage("en"));
    await waitFor(() => expect(result.current.state.config.uiLanguage).toBe("en"));
    expect(result.current.activeSummaries).toEqual({ "a/en": "english" });
    expect(result.current.toast?.text).toBe("Switched existing summaries to English.");
    expect(result.current.summarizing.active).toBe(false);
    expect(summarize).not.toHaveBeenCalled();
  });

  it("drops a choice still loading its dictionary when a newer one is made", async () => {
    const { result } = await hydratedHook();
    await act(async () => {
      result.current.setUiLanguage("ko");
      result.current.setUiLanguage("zh-TW");
    });
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(result.current.state.config.uiLanguage).toBe("zh-TW");
    expect(result.current.state.config.language).toBe("zh-TW");
  });

  it("renders a single language select in Settings for every locale", () => {
    const onSet = vi.fn();
    for (const locale of ["en", "zh-TW", "zh-CN", "ja", "ko"] as const) {
      const view = render(
        createElement(LanguageBand, { locale, llmEnabled: false, onSetUiLanguage: onSet }),
      );
      const selects = view.container.querySelectorAll("select");
      expect(selects).toHaveLength(1);
      expect(selects[0].value).toBe(locale);
      fireEvent.change(selects[0], { target: { value: "en" === locale ? "ja" : "en" } });
      view.unmount();
    }
    expect(onSet).toHaveBeenCalledTimes(5);
  });
});
