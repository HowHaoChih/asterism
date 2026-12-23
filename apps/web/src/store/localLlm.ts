import {
  getProviderPreset,
  DEFAULT_LLM_MAX_TOKENS,
  LLM_PROVIDER_PRESETS,
  resolveLlmProtocol,
  type LlmConfig,
} from "@asterism/core";
import type { LocalBridgeState, LocalLlmProfile } from "../adapters/bridge";

const ENV_AUTO_PRIORITY = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "MINIMAX_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
] as const;

export function profileToLlmConfig(profile: LocalLlmProfile): LlmConfig {
  return {
    providerPreset: profile.providerPreset,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    apiKeyEnv: profile.apiKeyEnv,
    maxTokens: profile.maxTokens ?? DEFAULT_LLM_MAX_TOKENS,
    tokenParam: profile.tokenParam ?? "max_tokens",
    extraJson: profile.extra ? JSON.stringify(profile.extra) : "",
  };
}

export function hasMatchingLocalEnvKey(llmCfg: LlmConfig, bridge: LocalBridgeState): boolean {
  if (!bridge.available) return false;
  if (resolveLlmProtocol(llmCfg) === "ollama" || llmCfg.providerPreset === "ollama") {
    return false;
  }
  const detected = new Set(bridge.detectedEnvVars);
  if (detected.size === 0) return false;

  const candidates = new Set<string>();
  const explicit = llmCfg.apiKeyEnv?.trim();
  if (explicit) {
    candidates.add(explicit);
    if (explicit === "GEMINI_API_KEY") candidates.add("GOOGLE_API_KEY");
    if (explicit === "GOOGLE_API_KEY") candidates.add("GEMINI_API_KEY");
  } else {
    const preset = getProviderPreset(llmCfg.providerPreset);
    if (preset?.defaultEnvVar) candidates.add(preset.defaultEnvVar);
    for (const alt of preset?.alternateEnvVars ?? []) candidates.add(alt);
  }
  candidates.add("ASTERISM_LLM_API_KEY");

  for (const name of candidates) {
    if (detected.has(name)) return true;
  }
  return false;
}

export function pickBestLocalLlmConfig(bridge: LocalBridgeState): LlmConfig | null {
  if (!bridge.available) return null;

  // Priority 1: follow.json default or first profile that has a matching env key
  const fc = bridge.followConfig;
  if (fc && Object.keys(fc.llmProfiles).length > 0) {
    if (fc.defaultLlmProfile && fc.llmProfiles[fc.defaultLlmProfile]?.hasEnvKey) {
      return profileToLlmConfig(fc.llmProfiles[fc.defaultLlmProfile]);
    }
    const readyProfile = Object.values(fc.llmProfiles).find((p) => p.hasEnvKey);
    if (readyProfile) {
      return profileToLlmConfig(readyProfile);
    }
  }

  // Priority 2: detected standard env vars matched to verified provider presets
  const detected = new Set(bridge.detectedEnvVars);
  for (const envName of ENV_AUTO_PRIORITY) {
    if (!detected.has(envName)) continue;
    const preset = LLM_PROVIDER_PRESETS.find(
      (p) => p.defaultEnvVar === envName || p.alternateEnvVars?.includes(envName),
    );
    if (preset) {
      return {
        providerPreset: preset.id,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        model: preset.defaultModel,
        apiKeyEnv: envName,
        maxTokens: preset.defaultMaxTokens ?? DEFAULT_LLM_MAX_TOKENS,
        tokenParam: preset.defaultTokenParam ?? "max_tokens",
        extraJson: preset.defaultExtraJson ?? "",
      };
    }
  }

  // Priority 3: running local Ollama instance with installed models
  if (bridge.ollamaModels.length > 0) {
    const ollamaPreset = getProviderPreset("ollama");
    return {
      providerPreset: "ollama",
      protocol: "ollama",
      baseUrl: ollamaPreset?.baseUrl ?? "http://127.0.0.1:11434",
      model: bridge.ollamaModels[0],
      apiKeyEnv: "",
      maxTokens: DEFAULT_LLM_MAX_TOKENS,
      tokenParam: "max_tokens",
      extraJson: "",
    };
  }

  return null;
}
