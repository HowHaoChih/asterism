import { describe, expect, it } from "vitest";
import type { LocalBridgeState } from "../../adapters/bridge";
import {
  CUSTOM_MODEL_VALUE,
  collectRecommendedModels,
  findMatchedEnvVar,
  isDesktopNativeRuntime,
  normalizeLoginDraft,
  presetHasDetectedEnv,
  resolveSelectedDropdownModel,
  resolveVerifiedLogin,
} from "./helpers";

function makeBridge(overrides: Partial<LocalBridgeState> = {}): LocalBridgeState {
  return {
    checked: true,
    available: true,
    detectedEnvVars: [],
    hasGithubToken: false,
    followConfig: null,
    ollamaModels: [],
    ...overrides,
  };
}

describe("settings helpers", () => {
  it("finds matched environment variables with provider aliases", () => {
    expect(findMatchedEnvVar(new Set(["OPENAI_API_KEY"]), "OPENAI_API_KEY", false)).toBeNull();
    expect(findMatchedEnvVar(new Set(["OPENAI_API_KEY"]), "OPENAI_API_KEY", true)).toBe(
      "OPENAI_API_KEY",
    );
    expect(findMatchedEnvVar(new Set(["OPENAI_API_KEY"]), "", true)).toBeNull();
    expect(findMatchedEnvVar(new Set(["GOOGLE_API_KEY"]), "GEMINI_API_KEY", true)).toBe(
      "GOOGLE_API_KEY",
    );
    expect(findMatchedEnvVar(new Set(["GEMINI_API_KEY"]), "GOOGLE_API_KEY", true)).toBe(
      "GEMINI_API_KEY",
    );
    expect(findMatchedEnvVar(new Set(["ASTERISM_LLM_API_KEY"]), "OPENAI_API_KEY", true)).toBe(
      "ASTERISM_LLM_API_KEY",
    );
    expect(findMatchedEnvVar(new Set(["OTHER"]), "OPENAI_API_KEY", true)).toBeNull();
  });

  it("merges local Ollama models ahead of preset recommendations", () => {
    const presets = ["model-a", "model-b"];
    expect(collectRecommendedModels(presets, false, ["local-1"])).toBe(presets);
    expect(collectRecommendedModels(presets, true, ["local-1", "model-a", "local-1"])).toEqual([
      "local-1",
      "model-a",
      "model-b",
    ]);
  });

  it("detects whether a preset has environment readiness", () => {
    const unavailable = makeBridge({ available: false });
    expect(presetHasDetectedEnv("openai", unavailable, new Set(["OPENAI_API_KEY"]))).toBe(false);

    const bridge = makeBridge({ ollamaModels: [] });
    expect(presetHasDetectedEnv("ollama", bridge, new Set())).toBe(false);
    expect(presetHasDetectedEnv("ollama", makeBridge({ ollamaModels: ["llama3"] }), new Set())).toBe(
      true,
    );
    expect(presetHasDetectedEnv("openai", bridge, new Set(["OPENAI_API_KEY"]))).toBe(true);
    expect(presetHasDetectedEnv("openai", bridge, new Set(["OPENAI_API_KEY", "ALT"]))).toBe(true);
    expect(presetHasDetectedEnv("openai", bridge, new Set())).toBe(false);
  });

  it("falls back to the custom model option when the current model is not recommended", () => {
    expect(resolveSelectedDropdownModel("gpt-4o", ["gpt-4o", "gpt-4o-mini"])).toBe("gpt-4o");
    expect(resolveSelectedDropdownModel("my-model", ["gpt-4o"])).toBe(CUSTOM_MODEL_VALUE);
  });

  it("normalizes login drafts by trimming whitespace and dropping a leading @", () => {
    expect(normalizeLoginDraft("  @octocat ")).toBe("octocat");
    expect(normalizeLoginDraft("octocat")).toBe("octocat");
    expect(normalizeLoginDraft("   ")).toBe("");
    expect(normalizeLoginDraft("")).toBe("");
  });

  it("prefers the freshly verified login over the stored value", () => {
    expect(resolveVerifiedLogin("octocat", "")).toEqual({
      login: "octocat",
      shouldUpdate: true,
    });
    expect(resolveVerifiedLogin("@octocat", "octocat")).toEqual({
      login: "octocat",
      shouldUpdate: false,
    });
    expect(resolveVerifiedLogin("octocat", "demo-explorer")).toEqual({
      login: "octocat",
      shouldUpdate: true,
    });
    expect(resolveVerifiedLogin(null, "octocat")).toEqual({
      login: "octocat",
      shouldUpdate: false,
    });
    expect(resolveVerifiedLogin("   ", "octocat")).toEqual({
      login: "octocat",
      shouldUpdate: false,
    });
  });

  it("detects the desktop-native runtime via dataset flag or Tauri internals", () => {
    expect(isDesktopNativeRuntime(undefined, undefined)).toBe(false);
    expect(
      isDesktopNativeRuntime({ documentElement: { dataset: { runtime: "desktop-native" } } }, {}),
    ).toBe(true);
    expect(
      isDesktopNativeRuntime({ documentElement: { dataset: { runtime: "web" } } }, {}),
    ).toBe(false);
    expect(isDesktopNativeRuntime({}, { __TAURI_INTERNALS__: {} })).toBe(true);
    expect(isDesktopNativeRuntime({}, {})).toBe(false);
  });
});
