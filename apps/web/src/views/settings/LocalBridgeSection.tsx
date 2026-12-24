import { useMemo, useState } from "react";
import { ArrowsClockwise } from "@phosphor-icons/react";
import type { AppConfig, LlmProtocol } from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";
import type { Translator } from "./types";
import { SettingsGroup, SettingsRow } from "./controls";

interface LocalBridgeSectionProps {
  tr: Translator;
  config: AppConfig;
  localBridge: LocalBridgeState;
  activeProtocol: LlmProtocol;
  onApplyLocalFollowConfig: (syncAfter?: boolean) => void;
  onApplyLocalLlmProfile: (profileName: string) => void;
  onRefreshLocalBridge: () => Promise<void>;
  onSetPreferManualKey: (prefer: boolean) => void;
  onClearLlmStatus: () => void;
}

export function LocalBridgeSection({
  tr,
  config,
  localBridge,
  activeProtocol,
  onApplyLocalFollowConfig,
  onApplyLocalLlmProfile,
  onRefreshLocalBridge,
  onSetPreferManualKey,
  onClearLlmStatus,
}: LocalBridgeSectionProps) {
  const [bridgeRefreshing, setBridgeRefreshing] = useState(false);

  const localProfiles = useMemo(
    () => (localBridge.followConfig ? Object.values(localBridge.followConfig.llmProfiles) : []),
    [localBridge.followConfig],
  );

  const handleRefreshBridge = async () => {
    setBridgeRefreshing(true);
    try {
      await onRefreshLocalBridge();
    } finally {
      setBridgeRefreshing(false);
    }
  };

  return (
    <SettingsGroup
      title={tr("settings.bridge.title")}
      desc={tr("settings.bridge.desc")}
      level={3}
      aside={
        <>
          <span className="status-dot" style={{ background: "var(--status-ok)" }} />
          <span style={{ color: "var(--ink-secondary)" }}>{tr("settings.bridge.connected")}</span>
          <button
            type="button"
            disabled={bridgeRefreshing}
            onClick={() => void handleRefreshBridge()}
            className="btn-ghost"
            style={{ padding: "5px 8px", fontSize: 12 }}
          >
            <ArrowsClockwise
              size={13}
              weight="regular"
              className={bridgeRefreshing ? "animate-spin motion-reduce:animate-none" : ""}
            />
            {bridgeRefreshing ? tr("settings.bridge.refreshing") : tr("settings.bridge.refresh")}
          </button>
        </>
      }
    >
      <SettingsRow label={tr("settings.bridge.ghCreds")}>
        <span className="flex items-center gap-2 text-[12px] sm:justify-end">
          <span
            className="status-dot"
            style={{
              background: localBridge.hasGithubToken ? "var(--status-ok)" : "var(--ink-muted)",
            }}
          />
          <span style={{ color: localBridge.hasGithubToken ? "var(--ink)" : "var(--ink-muted)" }}>
            {localBridge.hasGithubToken
              ? tr("settings.bridge.ghDetected")
              : tr("settings.bridge.ghMissing")}
          </span>
        </span>
      </SettingsRow>

      <SettingsRow label={tr("settings.bridge.llmEnvVars")}>
        {localBridge.detectedEnvVars.length === 0 ? (
          <span className="block text-[12px] sm:text-right" style={{ color: "var(--ink-muted)" }}>
            {tr("settings.bridge.llmEnvNone")}
          </span>
        ) : (
          <div className="flex flex-wrap gap-1.5 sm:justify-end">
            {localBridge.detectedEnvVars.map((envName) => (
              <span key={envName} className="badge-subtle font-mono-code">
                {envName}
              </span>
            ))}
          </div>
        )}
      </SettingsRow>

      {localBridge.ollamaModels.length > 0 && (
        <SettingsRow label={tr("settings.bridge.ollamaModels")}>
          <div className="flex flex-wrap gap-x-3 gap-y-1 sm:justify-end">
            {localBridge.ollamaModels.slice(0, 6).map((modelName) => (
              <span
                key={modelName}
                className="font-mono-code text-[12px]"
                style={{ color: "var(--ink-secondary)" }}
              >
                {modelName}
              </span>
            ))}
          </div>
        </SettingsRow>
      )}

      {/* 1-Click config/follow.json Import & Local LLM Profile Switcher */}
      {localBridge.followConfig && (
        <SettingsRow
          label={tr("settings.bridge.followFound")}
          desc={
            <span className="tabular">
              {localBridge.followConfig.me ? `@${localBridge.followConfig.me} · ` : ""}
              {tr("settings.bridge.followMeta", {
                count: localBridge.followConfig.tastemakers.length,
              })}
              {localProfiles.length > 0
                ? ` · ${tr("settings.bridge.followProfiles", { count: localProfiles.length })}`
                : ""}
            </span>
          }
        >
          <div className="settings-actions">
            <button
              type="button"
              onClick={() => onApplyLocalFollowConfig(true)}
              className="btn-secondary"
            >
              {tr("settings.bridge.importAndSync")}
            </button>
            <button
              type="button"
              onClick={() => onApplyLocalFollowConfig(false)}
              className="btn-ghost"
            >
              {tr("settings.bridge.importOnly")}
            </button>
          </div>
        </SettingsRow>
      )}

      {localProfiles.length > 0 && (
        <SettingsRow label={tr("settings.bridge.quickProfile")}>
          <div className="settings-actions">
            {localProfiles.map((profile) => {
              const isCurrent =
                config.llm.model === profile.model &&
                config.llm.baseUrl === profile.baseUrl &&
                activeProtocol === profile.protocol;
              return (
                <button
                  key={profile.name}
                  type="button"
                  aria-pressed={isCurrent}
                  onClick={() => {
                    onSetPreferManualKey(false);
                    onApplyLocalLlmProfile(profile.name);
                    onClearLlmStatus();
                  }}
                  className="btn-secondary max-w-full"
                  style={{
                    fontSize: 12,
                    borderColor: isCurrent ? "var(--accent)" : undefined,
                    background: isCurrent ? "var(--accent-soft)" : undefined,
                  }}
                >
                  <span
                    className="status-dot shrink-0"
                    style={{
                      background: profile.hasEnvKey ? "var(--status-ok)" : "var(--ink-muted)",
                    }}
                  />
                  <span className="font-mono-code font-medium">{profile.name}</span>
                  <span className="truncate font-mono-code" style={{ color: "var(--ink-muted)" }}>
                    {profile.model}
                  </span>
                </button>
              );
            })}
          </div>
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
