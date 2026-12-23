import { describe, expect, it } from "vitest";
import {
  getProviderPreset,
  LLM_PROVIDER_PRESETS,
  type LlmConfig,
} from "@asterism/core";
import type { LocalBridgeState, LocalLlmProfile } from "../src/adapters/bridge";
import {
  hasMatchingLocalEnvKey,
  pickBestLocalLlmConfig,
  profileToLlmConfig,
} from "../src/store/localLlm";

function bridge(overrides: Partial<LocalBridgeState> = {}): LocalBridgeState {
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

function profile(overrides: Partial<LocalLlmProfile> = {}): LocalLlmProfile {
  return {
    name: "default",
    protocol: "openai-chat",
    providerPreset: "custom",
    baseUrl: "https://example.test/v1",
    model: "test-model",
    hasEnvKey: false,
    ...overrides,
  };
}

function llmConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    providerPreset: "custom",
    protocol: "openai-chat",
    baseUrl: "https://example.test/v1",
    model: "test-model",
    maxTokens: 1024,
    tokenParam: "max_tokens",
    extraJson: "",
    ...overrides,
  };
}

describe("profileToLlmConfig", () => {
  it("maps profile fields and applies token/extra defaults", () => {
    const cfg = profileToLlmConfig(profile());
    expect(cfg).toEqual({
      providerPreset: "custom",
      protocol: "openai-chat",
      baseUrl: "https://example.test/v1",
      model: "test-model",
      apiKeyEnv: undefined,
      maxTokens: 4096,
      tokenParam: "max_tokens",
      extraJson: "",
    });
  });

  it("preserves explicit maxTokens, tokenParam, apiKeyEnv and serializes extra", () => {
    const cfg = profileToLlmConfig(
      profile({
        providerPreset: "minimax",
        protocol: "openai-chat",
        apiKeyEnv: "MINIMAX_API_KEY",
        maxTokens: 4096,
        tokenParam: "max_completion_tokens",
        extra: { reasoning_effort: "low", nested: { flag: true } },
      }),
    );
    expect(cfg.apiKeyEnv).toBe("MINIMAX_API_KEY");
    expect(cfg.maxTokens).toBe(4096);
    expect(cfg.tokenParam).toBe("max_completion_tokens");
    expect(JSON.parse(cfg.extraJson)).toEqual({
      reasoning_effort: "low",
      nested: { flag: true },
    });
  });
});

describe("hasMatchingLocalEnvKey", () => {
  it("is false when the local bridge is unavailable", () => {
    expect(
      hasMatchingLocalEnvKey(llmConfig({ apiKeyEnv: "OPENAI_API_KEY" }), bridge({ available: false, detectedEnvVars: ["OPENAI_API_KEY"] })),
    ).toBe(false);
  });

  it("is false for Ollama whether selected by protocol or preset", () => {
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "ollama", protocol: "ollama", apiKeyEnv: "ASTERISM_LLM_API_KEY" }),
        bridge({ detectedEnvVars: ["ASTERISM_LLM_API_KEY", "OPENAI_API_KEY"] }),
      ),
    ).toBe(false);
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "custom", protocol: "ollama", apiKeyEnv: "OPENAI_API_KEY" }),
        bridge({ detectedEnvVars: ["OPENAI_API_KEY"] }),
      ),
    ).toBe(false);
  });

  it("is false when no env keys were detected", () => {
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ apiKeyEnv: "OPENAI_API_KEY" }),
        bridge({ detectedEnvVars: [] }),
      ),
    ).toBe(false);
  });

  it("matches an explicit env var after trimming and catches Gemini/Google aliases", () => {
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ apiKeyEnv: "  MY_CUSTOM_KEY  " }),
        bridge({ detectedEnvVars: ["MY_CUSTOM_KEY"] }),
      ),
    ).toBe(true);
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ apiKeyEnv: "MY_CUSTOM_KEY" }),
        bridge({ detectedEnvVars: ["OTHER_KEY"] }),
      ),
    ).toBe(false);

    // GEMINI_API_KEY and GOOGLE_API_KEY are interchangeable for Gemini.
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "gemini", protocol: "gemini", apiKeyEnv: "GEMINI_API_KEY" }),
        bridge({ detectedEnvVars: ["GOOGLE_API_KEY"] }),
      ),
    ).toBe(true);
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "gemini", protocol: "gemini", apiKeyEnv: "GOOGLE_API_KEY" }),
        bridge({ detectedEnvVars: ["GEMINI_API_KEY"] }),
      ),
    ).toBe(true);
  });

  it("falls back to preset default/alternate env vars when apiKeyEnv is blank", () => {
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "openai", protocol: "openai-responses", apiKeyEnv: undefined }),
        bridge({ detectedEnvVars: ["OPENAI_API_KEY"] }),
      ),
    ).toBe(true);
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "openai", protocol: "openai-responses", apiKeyEnv: "   " }),
        bridge({ detectedEnvVars: ["ANTHROPIC_API_KEY"] }),
      ),
    ).toBe(false);
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "gemini", protocol: "gemini", apiKeyEnv: "" }),
        bridge({ detectedEnvVars: ["GOOGLE_API_KEY"] }),
      ),
    ).toBe(true);
  });

  it("always accepts ASTERISM_LLM_API_KEY as the shared fallback", () => {
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "custom", apiKeyEnv: undefined }),
        bridge({ detectedEnvVars: ["ASTERISM_LLM_API_KEY"] }),
      ),
    ).toBe(true);
    expect(
      hasMatchingLocalEnvKey(
        llmConfig({ providerPreset: "openai", apiKeyEnv: "UNRELATED_KEY" }),
        bridge({ detectedEnvVars: ["ASTERISM_LLM_API_KEY"] }),
      ),
    ).toBe(true);
  });
});

describe("pickBestLocalLlmConfig", () => {
  it("returns null when the bridge is unavailable", () => {
    expect(
      pickBestLocalLlmConfig(
        bridge({
          available: false,
          detectedEnvVars: ["GEMINI_API_KEY"],
          ollamaModels: ["qwen3:8b"],
          followConfig: {
            me: "tester",
            tastemakers: [],
            excluded: {},
            llmProfiles: { p: profile({ hasEnvKey: true }) },
            defaultLlmProfile: "p",
          },
        }),
      ),
    ).toBeNull();
  });

  it("prefers the follow.json default profile when it has an env key", () => {
    const defaultProfile = profile({
      name: "default",
      providerPreset: "anthropic",
      protocol: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-haiku-5-5",
      apiKeyEnv: "ANTHROPIC_API_KEY",
      maxTokens: 2048,
      tokenParam: "max_completion_tokens",
      extra: { a: 1 },
      hasEnvKey: true,
    });
    const other = profile({
      name: "other",
      providerPreset: "openai",
      hasEnvKey: true,
    });
    const cfg = pickBestLocalLlmConfig(
      bridge({
        detectedEnvVars: ["GEMINI_API_KEY"],
        ollamaModels: ["qwen3:8b"],
        followConfig: {
          me: "tester",
          tastemakers: [],
          excluded: {},
          llmProfiles: { other, default: defaultProfile },
          defaultLlmProfile: "default",
        },
      }),
    );
    expect(cfg).toEqual(profileToLlmConfig(defaultProfile));
    expect(cfg?.maxTokens).toBe(2048);
    expect(cfg?.tokenParam).toBe("max_completion_tokens");
    expect(cfg?.extraJson).toBe('{"a":1}');
  });

  it("uses the first ready profile when the default profile lacks an env key", () => {
    const missing = profile({ name: "missing", hasEnvKey: false });
    const ready = profile({
      name: "ready",
      providerPreset: "deepseek",
      protocol: "openai-chat",
      model: "deepseek-flash",
      hasEnvKey: true,
    });
    const cfg = pickBestLocalLlmConfig(
      bridge({
        followConfig: {
          me: "tester",
          tastemakers: [],
          excluded: {},
          llmProfiles: { missing, ready },
          defaultLlmProfile: "missing",
        },
      }),
    );
    expect(cfg?.providerPreset).toBe("deepseek");
    expect(cfg?.model).toBe("deepseek-flash");
    expect(cfg?.tokenParam).toBe("max_tokens");
  });

  it("falls through to detected env vars when no follow profile is ready", () => {
    const cfg = pickBestLocalLlmConfig(
      bridge({
        detectedEnvVars: ["OPENAI_API_KEY"],
        followConfig: {
          me: "tester",
          tastemakers: [],
          excluded: {},
          llmProfiles: { missing: profile({ hasEnvKey: false }) },
          defaultLlmProfile: "missing",
        },
      }),
    );
    expect(cfg?.providerPreset).toBe("openai");
    expect(cfg?.apiKeyEnv).toBe("OPENAI_API_KEY");
  });

  it("follows the env auto-priority order", () => {
    const cfg = pickBestLocalLlmConfig(
      bridge({
        detectedEnvVars: [
          "XAI_API_KEY",
          "OPENAI_API_KEY",
          "ANTHROPIC_API_KEY",
          "GEMINI_API_KEY",
        ],
      }),
    );
    expect(cfg?.providerPreset).toBe("gemini");
    expect(cfg?.apiKeyEnv).toBe("GEMINI_API_KEY");
    expect(cfg?.protocol).toBe("gemini");
  });

  it("maps alternate env vars to their provider preset", () => {
    const cfg = pickBestLocalLlmConfig(
      bridge({ detectedEnvVars: ["GOOGLE_API_KEY"] }),
    );
    expect(cfg?.providerPreset).toBe("gemini");
    expect(cfg?.apiKeyEnv).toBe("GOOGLE_API_KEY");
    expect(cfg?.baseUrl).toBe(getProviderPreset("gemini")?.baseUrl);
  });

  it("builds config from preset defaults for each auto-detected provider", () => {
    for (const preset of LLM_PROVIDER_PRESETS) {
      if (!preset.defaultEnvVar || preset.id === "custom" || preset.id === "ollama") continue;
      const cfg = pickBestLocalLlmConfig(
        bridge({ detectedEnvVars: [preset.defaultEnvVar] }),
      );
      expect(cfg, `${preset.id} was not detected`).not.toBeNull();
      expect(cfg?.providerPreset).toBe(preset.id);
      expect(cfg?.protocol).toBe(preset.protocol);
      expect(cfg?.baseUrl).toBe(preset.baseUrl);
      expect(cfg?.model).toBe(preset.defaultModel);
      expect(cfg?.apiKeyEnv).toBe(preset.defaultEnvVar);
      expect(cfg?.maxTokens).toBe(preset.defaultMaxTokens ?? 4096);
      expect(cfg?.tokenParam).toBe(preset.defaultTokenParam ?? "max_tokens");
      expect(cfg?.extraJson).toBe(preset.defaultExtraJson ?? "");
    }
  });

  it("falls back to the first local Ollama model when no env key matches", () => {
    const cfg = pickBestLocalLlmConfig(
      bridge({
        detectedEnvVars: ["SOME_UNRELATED_KEY"],
        ollamaModels: ["qwen3:8b", "gemma4:latest"],
      }),
    );
    expect(cfg).toEqual({
      providerPreset: "ollama",
      protocol: "ollama",
      baseUrl: getProviderPreset("ollama")?.baseUrl ?? "http://127.0.0.1:11434",
      model: "qwen3:8b",
      apiKeyEnv: "",
      maxTokens: 4096,
      tokenParam: "max_tokens",
      extraJson: "",
    });
  });

  it("prefers an env-matched provider over a running Ollama instance", () => {
    const cfg = pickBestLocalLlmConfig(
      bridge({
        detectedEnvVars: ["DEEPSEEK_API_KEY"],
        ollamaModels: ["qwen3:8b"],
      }),
    );
    expect(cfg?.providerPreset).toBe("deepseek");
    expect(cfg?.apiKeyEnv).toBe("DEEPSEEK_API_KEY");
  });

  it("returns null when nothing is configured", () => {
    expect(
      pickBestLocalLlmConfig(
        bridge({ detectedEnvVars: ["UNKNOWN_KEY"], ollamaModels: [] }),
      ),
    ).toBeNull();
    expect(
      pickBestLocalLlmConfig(
        bridge({
          followConfig: {
            me: "tester",
            tastemakers: [],
            excluded: {},
            llmProfiles: {},
            defaultLlmProfile: null,
          },
        }),
      ),
    ).toBeNull();
  });
});
