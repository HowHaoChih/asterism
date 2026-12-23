import {
  LLM_PROVIDER_PRESETS,
  type AppConfig,
  type LlmProviderPresetId,
} from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";
import {
  CUSTOM_MODEL_VALUE,
  presetHasDetectedEnv,
} from "./helpers";
import type { Translator } from "./types";
import { SelectField, SettingsRow } from "./controls";

interface LlmProviderModelFieldsProps {
  tr: Translator;
  config: AppConfig;
  providerNote?: string;
  activePreset: (typeof LLM_PROVIDER_PRESETS)[number] | undefined;
  isOllama: boolean;
  localBridge: LocalBridgeState;
  detectedSet: Set<string>;
  recommendedModelOptions: string[];
  selectedDropdownModel: string;
  onPresetChange: (presetId: LlmProviderPresetId) => void;
  onRecommendedModelChange: (val: string) => void;
}

export function LlmProviderModelFields({
  tr,
  config,
  providerNote,
  activePreset,
  isOllama,
  localBridge,
  detectedSet,
  recommendedModelOptions,
  selectedDropdownModel,
  onPresetChange,
  onRecommendedModelChange,
}: LlmProviderModelFieldsProps) {
  return (
    <>
      <SettingsRow
        label={tr("settings.ai.providerPreset")}
        htmlFor="settings-llm-preset"
        desc={providerNote || undefined}
      >
        <SelectField
          id="settings-llm-preset"
          value={config.llm.providerPreset}
          onChange={(e) => onPresetChange(e.target.value as LlmProviderPresetId)}
        >
          {LLM_PROVIDER_PRESETS.map((p) => {
            const ready = presetHasDetectedEnv(p.id, localBridge, detectedSet);
            return (
              <option key={p.id} value={p.id}>
                {ready ? tr("settings.ai.detectedTag", { label: p.label }) : p.label}
              </option>
            );
          })}
        </SelectField>
      </SettingsRow>

      <SettingsRow
        label={
          isOllama && localBridge.ollamaModels.length > 0
            ? tr("settings.ai.localAndRecModels")
            : tr("settings.ai.recModels")
        }
        htmlFor="settings-llm-recommended"
        desc={
          selectedDropdownModel === CUSTOM_MODEL_VALUE && config.llm.model ? (
            <span className="font-mono-code break-all">{config.llm.model}</span>
          ) : undefined
        }
      >
        <SelectField
          id="settings-llm-recommended"
          value={selectedDropdownModel}
          onChange={(e) => onRecommendedModelChange(e.target.value)}
          className="h-8 py-0 font-mono-code"
        >
          {isOllama && localBridge.ollamaModels.length > 0 ? (
            <>
              <optgroup label={tr("settings.ai.ollamaInstalledGroup")}>
                {localBridge.ollamaModels.map((m) => (
                  <option key={`local-${m}`} value={m}>
                    {m}
                  </option>
                ))}
              </optgroup>
              {(activePreset?.recommendedModels ?? []).some(
                (m) => !localBridge.ollamaModels.includes(m),
              ) && (
                <optgroup label={tr("settings.ai.ollamaRecGroup")}>
                  {(activePreset?.recommendedModels ?? [])
                    .filter((m) => !localBridge.ollamaModels.includes(m))
                    .map((m) => (
                      <option key={`rec-${m}`} value={m}>
                        {m}
                      </option>
                    ))}
                </optgroup>
              )}
            </>
          ) : (
            recommendedModelOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))
          )}
          <option value={CUSTOM_MODEL_VALUE}>{tr("settings.ai.customModelOption")}</option>
        </SelectField>
      </SettingsRow>
    </>
  );
}
