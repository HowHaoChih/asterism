import type { ReactNode, RefObject } from "react";
import { CaretDown } from "@phosphor-icons/react";
import {
  DEFAULT_LLM_MAX_TOKENS,
  LLM_PROTOCOL_META,
  type AppConfig,
  type LlmConfig,
  type LlmProtocol,
} from "@asterism/core";
import { PROTOCOL_ORDER } from "./helpers";
import type { Translator } from "./types";
import { SelectField, SettingsRow, SETTINGS_ROW_CLASS } from "./controls";
import { SETTING, SETTING_LABEL } from "../../lib/settingsSearch";

interface LlmAdvancedPanelProps {
  tr: Translator;
  config: AppConfig;
  activeProtocol: LlmProtocol;
  protocolMeta: (typeof LLM_PROTOCOL_META)[LlmProtocol];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customModelInputRef: RefObject<HTMLInputElement | null>;
  /** The key source rows. */
  keySource: ReactNode;
  onProtocolChange: (protocol: LlmProtocol) => void;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
}

export function LlmAdvancedPanel({
  tr,
  config,
  activeProtocol,
  protocolMeta,
  open,
  onOpenChange,
  customModelInputRef,
  keySource,
  onProtocolChange,
  onUpdateConfig,
}: LlmAdvancedPanelProps) {
  return (
    <details
      className="group"
      open={open}
      onToggle={(e) => onOpenChange(e.currentTarget.open)}
      data-testid="llm-advanced"
    >
      <summary
        className="settings-summary flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 text-[13px] font-medium select-none"
        style={{ color: "var(--ink-secondary)" }}
      >
        <span>{tr("settings.ai.advancedSummary")}</span>
        <CaretDown
          size={14}
          weight="regular"
          className="settings-caret shrink-0"
          style={{ color: "var(--ink-muted)" }}
        />
      </summary>

      <div className="divide-y divide-[var(--divider)] border-t border-[var(--divider)]">
        <SettingsRow
          label={tr("settings.ai.protocol")}
          htmlFor="settings-llm-protocol"
          detail={{
            label: tr("settings.detailLabel", { label: tr("settings.ai.protocol") }),
            text: <span className="font-mono-code break-all">{protocolMeta.endpointHint}</span>,
          }}
        >
          <SelectField
            id="settings-llm-protocol"
            value={activeProtocol}
            onChange={(e) => onProtocolChange(e.target.value as LlmProtocol)}
          >
            {PROTOCOL_ORDER.map((proto) => (
              <option key={proto} value={proto}>
                {LLM_PROTOCOL_META[proto].label}
              </option>
            ))}
          </SelectField>
        </SettingsRow>

        {/* A model id or an address needs the full row: beside its label the end of it is cut off. */}
        <div {...SETTING} className={SETTINGS_ROW_CLASS}>
          <label
            {...SETTING_LABEL}
            htmlFor="settings-llm-model"
            className="min-w-0 text-[13px] font-medium [overflow-wrap:anywhere] sm:col-span-2"
          >
            {tr("settings.ai.modelIdLabel")}
          </label>
          <input
            id="settings-llm-model"
            ref={customModelInputRef}
            type="text"
            value={config.llm.model}
            title={config.llm.model}
            onChange={(e) =>
              onUpdateConfig((c) => ({ ...c, llm: { ...c.llm, model: e.target.value } }))
            }
            placeholder={tr("settings.ai.modelIdPlaceholder")}
            className="field-input h-8 min-w-0 py-0 font-mono-code placeholder:font-sans sm:col-span-2"
          />
        </div>

        {keySource}

        <div {...SETTING} className={SETTINGS_ROW_CLASS}>
          <label
            {...SETTING_LABEL}
            htmlFor="settings-llm-base-url"
            className="min-w-0 text-[13px] font-medium [overflow-wrap:anywhere] sm:col-span-2"
          >
            {tr("settings.ai.baseUrlLabel", { hint: protocolMeta.endpointHint })}
          </label>
          <input
            id="settings-llm-base-url"
            type="url"
            value={config.llm.baseUrl}
            title={config.llm.baseUrl}
            onChange={(e) =>
              onUpdateConfig((c) => ({ ...c, llm: { ...c.llm, baseUrl: e.target.value } }))
            }
            className="field-input h-8 min-w-0 py-0 font-mono-code sm:col-span-2"
          />
        </div>

        <SettingsRow label={tr("settings.ai.maxTokensLabel")} htmlFor="settings-llm-max-tokens">
          <input
            id="settings-llm-max-tokens"
            type="number"
            min={128}
            max={32768}
            value={config.llm.maxTokens}
            onChange={(e) =>
              onUpdateConfig((c) => ({
                ...c,
                llm: {
                  ...c.llm,
                  maxTokens: Math.max(128, Number(e.target.value) || DEFAULT_LLM_MAX_TOKENS),
                },
              }))
            }
            className="field-input tabular h-8 py-0"
          />
        </SettingsRow>

        <SettingsRow label={tr("settings.ai.maxToolCallsLabel")} htmlFor="settings-llm-max-tools">
          <input
            id="settings-llm-max-tools"
            type="number"
            min={1}
            max={8}
            value={config.agentBudget.maxToolCalls}
            onChange={(e) =>
              onUpdateConfig((c) => ({
                ...c,
                agentBudget: {
                  ...c.agentBudget,
                  maxToolCalls: Math.max(1, Math.min(8, Number(e.target.value) || 5)),
                },
              }))
            }
            className="field-input tabular h-8 py-0"
          />
        </SettingsRow>

        {activeProtocol === "openai-chat" && (
          <SettingsRow label={tr("settings.ai.tokenParamLabel")} htmlFor="settings-llm-token-param">
            <SelectField
              id="settings-llm-token-param"
              value={config.llm.tokenParam}
              onChange={(e) =>
                onUpdateConfig((c) => ({
                  ...c,
                  llm: { ...c.llm, tokenParam: e.target.value as LlmConfig["tokenParam"] },
                }))
              }
              className="h-8 py-0 font-mono-code"
            >
              <option value="max_tokens">max_tokens</option>
              <option value="max_completion_tokens">max_completion_tokens</option>
            </SelectField>
          </SettingsRow>
        )}

        <SettingsRow label={tr("settings.ai.extraJsonLabel")} htmlFor="settings-llm-extra-json">
          <input
            id="settings-llm-extra-json"
            type="text"
            value={config.llm.extraJson}
            onChange={(e) =>
              onUpdateConfig((c) => ({ ...c, llm: { ...c.llm, extraJson: e.target.value } }))
            }
            placeholder={tr("settings.ai.extraJsonPlaceholder")}
            className="field-input h-8 py-0 font-mono-code placeholder:font-sans"
          />
        </SettingsRow>
      </div>
    </details>
  );
}
