import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  DEFAULT_LLM_MAX_TOKENS,
  LLM_PROTOCOL_META,
  LLM_PROVIDER_PRESETS,
  type AppConfig,
  type LlmProtocol,
  type LlmProviderPresetId,
  type SupportedLocale,
} from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";
import { getProviderNote } from "../../i18n";
import { useDraftField, useUnsavedDraftsWarning } from "./drafts";
import {
  CUSTOM_MODEL_VALUE,
  collectRecommendedModels,
  findMatchedEnvVar,
  resolveSelectedDropdownModel,
} from "./helpers";
import { LlmAdvancedPanel } from "./LlmAdvancedPanel";
import { LlmKeyRow, LlmKeySourceFields } from "./LlmAuthFields";
import { LlmProviderModelFields } from "./LlmProviderModelFields";
import { SettingsFold, useFold } from "./SettingsFold";
import type { SettingsHealth, Translator } from "./types";
import { SettingsGroup } from "./controls";

interface LlmSectionProps {
  tr: Translator;
  locale: SupportedLocale;
  config: AppConfig;
  llmApiKey: string;
  llmEnabled: boolean;
  llmUsingLocalEnv: boolean;
  localBridge: LocalBridgeState;
  activeProtocol: LlmProtocol;
  preferManualKey: boolean;
  llmStatus: { ok: boolean; text: string } | null;
  onSetLlmStatus: (status: { ok: boolean; text: string } | null) => void;
  onSetPreferManualKey: (prefer: boolean) => void;
  onSetLlmApiKey: (val: string) => Promise<void>;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
  onTestLlm: () => Promise<{ ok: boolean; message: string }>;
  onHealthChange?: (health: SettingsHealth) => void;
}

export function LlmSection({
  tr,
  locale,
  config,
  llmApiKey,
  llmEnabled,
  llmUsingLocalEnv,
  localBridge,
  activeProtocol,
  preferManualKey,
  llmStatus,
  onSetLlmStatus,
  onSetPreferManualKey,
  onSetLlmApiKey,
  onUpdateConfig,
  onTestLlm,
  onHealthChange,
}: LlmSectionProps) {
  const [llmChecking, setLlmChecking] = useState(false);
  // A custom endpoint cannot work without its address, which lives in the advanced panel.
  const [advancedOpen, setAdvancedOpen] = useState(
    () => config.llm.providerPreset === "custom" && !llmEnabled,
  );
  const customModelInputRef = useRef<HTMLInputElement | null>(null);
  const onTestRef = useRef(onTestLlm);
  onTestRef.current = onTestLlm;

  const keyField = useDraftField({
    key: "settings.llm.manualKey",
    committed: llmApiKey,
    onCommit: (value) => {
      if (value !== llmApiKey) void onSetLlmApiKey(value);
    },
  });
  useUnsavedDraftsWarning(keyField.dirty);

  const failed = llmStatus?.ok === false;
  const fold = useFold(llmEnabled, keyField.dirty || failed || llmChecking);
  const health: SettingsHealth = failed ? "error" : llmEnabled ? "ok" : "off";
  useEffect(() => onHealthChange?.(health), [health, onHealthChange]);

  const activePreset = useMemo(
    () => LLM_PROVIDER_PRESETS.find((p) => p.id === config.llm.providerPreset),
    [config.llm.providerPreset],
  );

  const protocolMeta = LLM_PROTOCOL_META[activeProtocol];
  const isOllama = activeProtocol === "ollama" || config.llm.providerPreset === "ollama";

  const detectedSet = useMemo(
    () => new Set(localBridge.detectedEnvVars),
    [localBridge.detectedEnvVars],
  );

  const isManualAuthMode = Boolean(llmApiKey.trim()) || preferManualKey || !localBridge.available;

  const effectiveEnvVar = (config.llm.apiKeyEnv?.trim() || activePreset?.defaultEnvVar || "").trim();
  const matchedEnvVar = useMemo(
    () => findMatchedEnvVar(detectedSet, effectiveEnvVar, localBridge.available),
    [detectedSet, effectiveEnvVar, localBridge.available],
  );

  const recommendedModelOptions = useMemo(
    () =>
      collectRecommendedModels(
        activePreset?.recommendedModels ?? [],
        isOllama,
        localBridge.ollamaModels,
      ),
    [activePreset, isOllama, localBridge.ollamaModels],
  );

  const selectedDropdownModel = resolveSelectedDropdownModel(
    config.llm.model,
    recommendedModelOptions,
  );

  const handleTestLlm = async () => {
    setLlmChecking(true);
    onSetLlmStatus(null);
    try {
      keyField.commit();
      // Let the committed key reach the client before testing it.
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const res = await onTestRef.current();
      onSetLlmStatus({ ok: res.ok, text: res.message });
      if (res.ok) fold.release();
    } catch (err) {
      onSetLlmStatus({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLlmChecking(false);
    }
  };

  const handlePresetChange = (presetId: LlmProviderPresetId) => {
    const preset = LLM_PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (presetId === "custom") setAdvancedOpen(true);
    const nextModel =
      preset.id === "ollama" && localBridge.ollamaModels.length > 0
        ? localBridge.ollamaModels[0]
        : preset.defaultModel || config.llm.model;

    onUpdateConfig((c) => ({
      ...c,
      llm: {
        ...c.llm,
        providerPreset: presetId,
        protocol: preset.protocol,
        baseUrl: preset.id === "custom" ? c.llm.baseUrl : preset.baseUrl,
        model: preset.id === "custom" ? c.llm.model : nextModel,
        apiKeyEnv: preset.defaultEnvVar,
        maxTokens: preset.defaultMaxTokens ?? DEFAULT_LLM_MAX_TOKENS,
        tokenParam: preset.defaultTokenParam ?? "max_tokens",
        extraJson: preset.defaultExtraJson ?? "",
      },
    }));
    onSetLlmStatus(null);
  };

  const handleProtocolChange = (protocol: LlmProtocol) => {
    onUpdateConfig((c) => ({
      ...c,
      llm: {
        ...c.llm,
        protocol,
      },
    }));
    onSetLlmStatus(null);
  };

  const handleRecommendedModelChange = (val: string) => {
    if (val === CUSTOM_MODEL_VALUE) {
      // The field sits in the advanced panel, which must be open before it can take focus.
      flushSync(() => setAdvancedOpen(true));
      customModelInputRef.current?.focus();
      customModelInputRef.current?.select();
      return;
    }
    onUpdateConfig((c) => ({
      ...c,
      llm: { ...c.llm, model: val },
    }));
    onSetLlmStatus(null);
  };

  const handleSwitchToEnvAuth = () => {
    onSetPreferManualKey(false);
    if (llmApiKey.trim()) {
      void onSetLlmApiKey("");
    }
    onSetLlmStatus(null);
  };

  const handleSwitchToManualAuth = () => {
    onSetPreferManualKey(true);
    onSetLlmStatus(null);
  };

  const llmStatusLabel = (() => {
    if (llmEnabled) {
      if (isOllama) return tr("settings.ai.statusOllama");
      if (llmUsingLocalEnv) return tr("settings.ai.statusEnv");
      return tr("settings.ai.statusManual");
    }
    return tr("settings.ai.statusOff");
  })();

  return (
    <SettingsGroup
      title={tr("settings.ai.title")}
      desc={fold.expanded ? tr("settings.ai.desc") : undefined}
      aside={
        // The summary row already carries the same badge.
        !fold.showSummary && (
          <>
            <span className="status-dot settings-health" data-health={health} />
            <span style={{ color: llmEnabled ? "var(--ink-secondary)" : "var(--ink-muted)" }}>
              {llmStatusLabel}
            </span>
          </>
        )
      }
    >
      <SettingsFold
        tr={tr}
        id="settings-llm-form"
        title={tr("settings.ai.title")}
        fold={fold}
        summary={
          // On a phone the badge moves below the text, so the model id keeps the row's width.
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            <div className="w-full min-w-0 sm:w-auto sm:flex-1">
              <p className="m-0 truncate text-[13px] font-medium">
                {activePreset?.label ?? config.llm.providerPreset}
              </p>
              <p
                className="m-0 mt-0.5 font-mono-code text-[12px] [overflow-wrap:anywhere]"
                style={{ color: "var(--ink-muted)" }}
                title={config.llm.model}
                data-testid="llm-summary-model"
              >
                {config.llm.model}
              </p>
            </div>
            <span className="badge-subtle shrink-0" data-testid="llm-source-badge">
              {keyField.dirty ? tr("settings.fold.unsaved") : llmStatusLabel}
            </span>
          </div>
        }
      >
        <LlmProviderModelFields
          tr={tr}
          config={config}
          providerNote={
            activePreset
              ? `${getProviderNote(locale, activePreset.id)}${
                  !localBridge.available && !activePreset.corsFriendly
                    ? tr("settings.ai.staticCorsNote")
                    : ""
                }`
              : undefined
          }
          activePreset={activePreset}
          isOllama={isOllama}
          localBridge={localBridge}
          detectedSet={detectedSet}
          recommendedModelOptions={recommendedModelOptions}
          selectedDropdownModel={selectedDropdownModel}
          onPresetChange={handlePresetChange}
          onRecommendedModelChange={handleRecommendedModelChange}
        />

        <LlmKeyRow
          tr={tr}
          keyField={keyField}
          isOllama={isOllama}
          isManualAuthMode={isManualAuthMode}
          effectiveEnvVar={effectiveEnvVar}
          matchedEnvVar={matchedEnvVar}
          checking={llmChecking}
          status={llmStatus}
          onVerify={() => void handleTestLlm()}
          onSwitchToManualAuth={handleSwitchToManualAuth}
        />

        <LlmAdvancedPanel
          tr={tr}
          config={config}
          activeProtocol={activeProtocol}
          protocolMeta={protocolMeta}
          open={advancedOpen}
          onOpenChange={setAdvancedOpen}
          customModelInputRef={customModelInputRef}
          keySource={
            <LlmKeySourceFields
              tr={tr}
              config={config}
              localBridge={localBridge}
              activePreset={activePreset}
              isOllama={isOllama}
              isManualAuthMode={isManualAuthMode}
              onUpdateConfig={onUpdateConfig}
              onSwitchToEnvAuth={handleSwitchToEnvAuth}
              onSwitchToManualAuth={handleSwitchToManualAuth}
            />
          }
          onProtocolChange={handleProtocolChange}
          onUpdateConfig={onUpdateConfig}
        />
      </SettingsFold>
    </SettingsGroup>
  );
}
