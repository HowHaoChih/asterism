import {
  LLM_PROVIDER_PRESETS,
  type LlmProtocol,
  type LlmProviderPresetId,
} from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";

export const PROTOCOL_ORDER: LlmProtocol[] = [
  "openai-responses",
  "openai-chat",
  "anthropic",
  "gemini",
  "ollama",
];

export const CUSTOM_MODEL_VALUE = "__custom__";

export function findMatchedEnvVar(
  detectedSet: Set<string>,
  effectiveEnvVar: string,
  bridgeAvailable: boolean,
): string | null {
  if (!bridgeAvailable || !effectiveEnvVar) return null;
  if (detectedSet.has(effectiveEnvVar)) return effectiveEnvVar;
  if (effectiveEnvVar === "GEMINI_API_KEY" && detectedSet.has("GOOGLE_API_KEY")) {
    return "GOOGLE_API_KEY";
  }
  if (effectiveEnvVar === "GOOGLE_API_KEY" && detectedSet.has("GEMINI_API_KEY")) {
    return "GEMINI_API_KEY";
  }
  if (detectedSet.has("ASTERISM_LLM_API_KEY")) return "ASTERISM_LLM_API_KEY";
  return null;
}

export function collectRecommendedModels(
  presetModels: string[],
  isOllama: boolean,
  ollamaModels: string[],
): string[] {
  if (!isOllama) return presetModels;
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const m of ollamaModels) {
    if (!seen.has(m)) {
      seen.add(m);
      combined.push(m);
    }
  }
  for (const m of presetModels) {
    if (!seen.has(m)) {
      seen.add(m);
      combined.push(m);
    }
  }
  return combined;
}

export function presetHasDetectedEnv(
  presetId: LlmProviderPresetId,
  localBridge: LocalBridgeState,
  detectedSet: Set<string>,
): boolean {
  if (!localBridge.available) return false;
  const preset = LLM_PROVIDER_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  if (preset.id === "ollama") return localBridge.ollamaModels.length > 0;
  if (preset.defaultEnvVar && detectedSet.has(preset.defaultEnvVar)) return true;
  return Boolean(preset.alternateEnvVars?.some((name) => detectedSet.has(name)));
}

export function resolveSelectedDropdownModel(
  model: string,
  recommendedModelOptions: string[],
): string {
  return recommendedModelOptions.includes(model) ? model : CUSTOM_MODEL_VALUE;
}

/** Normalize a GitHub login draft: trim whitespace and drop a leading "@". */
export function normalizeLoginDraft(value: string): string {
  return value.trim().replace(/^@/, "");
}

/**
 * Resolve the identity reported by a successful GitHub verification.
 *
 * The freshly verified login is authoritative: it replaces the stored value when
 * it differs, instead of relying on a possibly stale `config.me` snapshot.
 */
export function resolveVerifiedLogin(
  verifiedLogin: string | null | undefined,
  storedLogin: string,
): { login: string; shouldUpdate: boolean } {
  const login = normalizeLoginDraft(verifiedLogin ?? "");
  if (!login) return { login: storedLogin, shouldUpdate: false };
  return { login, shouldUpdate: login !== storedLogin };
}

/** Detect the Tauri v2 native shell via the runtime dataset flag or injected internals. */
export function isDesktopNativeRuntime(
  doc: unknown = typeof document === "undefined" ? undefined : document,
  win: unknown = typeof window === "undefined" ? undefined : window,
): boolean {
  const dataset = (
    doc as { documentElement?: { dataset?: Record<string, string | undefined> } } | null | undefined
  )?.documentElement?.dataset;
  if (dataset?.runtime === "desktop-native") return true;
  return Boolean(
    win &&
      typeof win === "object" &&
      "__TAURI_INTERNALS__" in win &&
      (win as Record<string, unknown>).__TAURI_INTERNALS__,
  );
}
