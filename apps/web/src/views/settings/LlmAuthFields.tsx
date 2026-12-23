import { CheckCircle, XCircle } from "@phosphor-icons/react";
import { LLM_PROVIDER_PRESETS, type AppConfig } from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";
import type { DraftField } from "./drafts";
import { SecretInput } from "./SecretInput";
import type { Translator } from "./types";
import { SettingsRow } from "./controls";

interface LlmKeyRowProps {
  tr: Translator;
  keyField: DraftField;
  isOllama: boolean;
  isManualAuthMode: boolean;
  effectiveEnvVar: string;
  matchedEnvVar: string | null;
  checking: boolean;
  status: { ok: boolean; text: string } | null;
  onVerify: () => void;
  onSwitchToManualAuth: () => void;
}

/** The key and its check in one row: whichever source is active, "Verify" sits next to it. */
export function LlmKeyRow({
  tr,
  keyField,
  isOllama,
  isManualAuthMode,
  effectiveEnvVar,
  matchedEnvVar,
  checking,
  status,
  onVerify,
  onSwitchToManualAuth,
}: LlmKeyRowProps) {
  const manual = !isOllama && isManualAuthMode;
  const envMissing = !isOllama && !isManualAuthMode && !matchedEnvVar;
  const envVar = matchedEnvVar ?? (effectiveEnvVar || "ASTERISM_LLM_API_KEY");

  return (
    <SettingsRow
      label={tr("settings.ai.apiKeyLabel")}
      htmlFor={manual ? "settings-llm-manual-key" : undefined}
      testId="llm-key-row"
      desc={
        isOllama ? (
          tr("settings.ai.ollamaNoKey")
        ) : manual ? (
          tr("settings.ai.manualKeyNote")
        ) : (
          <span style={{ color: envMissing ? "var(--status-warn)" : undefined }}>
            {tr(envMissing ? "settings.ai.envMissing" : "settings.ai.envMatched", { envVar })}
          </span>
        )
      }
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        {manual && (
          <div className="min-w-0 flex-1">
            <SecretInput
              tr={tr}
              id="settings-llm-manual-key"
              value={keyField.value}
              onChange={keyField.setValue}
              onBlur={keyField.commit}
              className="h-8 py-0 placeholder:font-sans"
              placeholder={tr("settings.ai.manualKeyPlaceholder")}
            />
          </div>
        )}
        {envMissing && (
          <button
            type="button"
            onClick={onSwitchToManualAuth}
            className="btn-ghost"
            style={{ height: 32 }}
          >
            {tr("settings.ai.useManualKey")}
          </button>
        )}
        <button
          type="button"
          disabled={checking}
          onClick={onVerify}
          className="btn-secondary shrink-0"
          style={{ height: 32 }}
          data-testid="llm-verify"
        >
          {checking ? tr("settings.ai.testing") : tr("settings.ai.testBtn")}
        </button>
      </div>
      <div role="status" aria-live="polite">
        {status && (
          <span
            className="mt-1.5 flex items-start justify-end gap-1.5 text-[12.5px]"
            style={{ color: status.ok ? "var(--status-ok)" : "var(--status-danger)" }}
          >
            {status.ok ? (
              <CheckCircle size={15} weight="fill" className="mt-0.5 shrink-0" />
            ) : (
              <XCircle size={15} weight="fill" className="mt-0.5 shrink-0" />
            )}
            <span className="min-w-0 break-words">{status.text}</span>
          </span>
        )}
      </div>
    </SettingsRow>
  );
}

interface LlmKeySourceFieldsProps {
  tr: Translator;
  config: AppConfig;
  localBridge: LocalBridgeState;
  activePreset: (typeof LLM_PROVIDER_PRESETS)[number] | undefined;
  isOllama: boolean;
  isManualAuthMode: boolean;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
  onSwitchToEnvAuth: () => void;
  onSwitchToManualAuth: () => void;
}

/** Advanced: where the key comes from, and which environment variable holds it. */
export function LlmKeySourceFields({
  tr,
  config,
  localBridge,
  activePreset,
  isOllama,
  isManualAuthMode,
  onUpdateConfig,
  onSwitchToEnvAuth,
  onSwitchToManualAuth,
}: LlmKeySourceFieldsProps) {
  if (isOllama) return null;

  const segment = (label: string, active: boolean, onClick: () => void) => (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="btn-press inline-flex h-6 cursor-pointer items-center whitespace-nowrap rounded-[var(--radius-xs)] border-0 px-2.5 text-[12px] font-medium"
      style={{
        background: active ? "var(--segment-active-bg)" : "transparent",
        color: active ? "var(--ink)" : "var(--ink-muted)",
        boxShadow: active ? "var(--shadow-control)" : "none",
      }}
    >
      {label}
    </button>
  );

  return (
    <>
      {/* A static deploy cannot read env vars, so it gets a reason, not a dead segment. */}
      <SettingsRow
        label={tr("settings.ai.authSource")}
        desc={localBridge.available ? undefined : tr("settings.ai.envUnavailable")}
      >
        {localBridge.available && (
          <div className="flex justify-end">
            <div
              className="inline-flex h-[30px] items-center gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-active)] p-[3px]"
              role="group"
              aria-label={tr("settings.ai.authSourceAria")}
            >
              {segment(tr("settings.ai.authEnv"), !isManualAuthMode, onSwitchToEnvAuth)}
              {segment(tr("settings.ai.authManual"), isManualAuthMode, onSwitchToManualAuth)}
            </div>
          </div>
        )}
      </SettingsRow>

      {!isManualAuthMode && (
        <SettingsRow label={tr("settings.ai.envVarLabel")} htmlFor="settings-llm-env-var">
          <input
            id="settings-llm-env-var"
            type="text"
            value={config.llm.apiKeyEnv ?? activePreset?.defaultEnvVar ?? ""}
            onChange={(e) =>
              onUpdateConfig((c) => ({
                ...c,
                llm: { ...c.llm, apiKeyEnv: e.target.value.trim() },
              }))
            }
            placeholder={activePreset?.defaultEnvVar || "ASTERISM_LLM_API_KEY"}
            className="field-input h-8 py-0 font-mono-code"
          />
        </SettingsRow>
      )}
    </>
  );
}
