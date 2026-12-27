import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { resolveLlmProtocol } from "@asterism/core";
import { isTauriRuntime } from "../adapters/tauri";
import { mobilePlatform } from "../lib/platform";
import { createTranslator } from "../i18n";
import { lazyView } from "../lib/lazyView";
import { BackupSection, backupSectionTitle } from "./settings/BackupSection";
import { DataSection } from "./settings/DataSection";
import { DesktopSection } from "./settings/DesktopSection";
import { GistStudioSection } from "./settings/GistStudioSection";
import { GistSyncSection } from "./settings/GistSyncSection";
import { GitHubSection } from "./settings/GitHubSection";
import { LanguageBand } from "./settings/LanguageBand";
import { LlmSection } from "./settings/LlmSection";
import { LocalBridgeSection } from "./settings/LocalBridgeSection";
import { PreferencesPackSection } from "./settings/PreferencesPackSection";
import { PrivacyFootprintSection } from "./settings/PrivacyFootprintSection";
import {
  SETTINGS_END_ID,
  SettingsNav,
  sectionAnchorId,
  type SettingsNavItem,
} from "./settings/SettingsNav";
import { SettingsFinder } from "./settings/SettingsFinder";
import { SignalRulesSection } from "./settings/SignalRulesSection";
import { SyncBudgetSection } from "./settings/SyncBudgetSection";
import type { SettingsHealth, SettingsViewProps } from "./settings/types";
import "./settings/settings.css";

export type { SettingsViewProps } from "./settings/types";

const SyncFolderSection = lazy(() => import("./settings/SyncFolderSection"));

const AppearanceStudioPanel = lazyView(() =>
  import("../components/AppearanceStudioPanel").then((m) => m.AppearanceStudioPanel),
);
// This view is itself fetched ahead of time, so the panel is normally here before it opens.
AppearanceStudioPanel.preload().catch(() => {});

export function SettingsView({
  state,
  locale,
  theme,
  appearance,
  onAppearanceChange,
  display,
  githubToken,
  llmApiKey,
  llmEnabled,
  llmUsingLocalEnv,
  localBridge,
  onSetUiLanguage,
  onSetGithubToken,
  githubDeviceLogin,
  onSetLlmApiKey,
  onUpdateConfig,
  onVerifyGitHub,
  onTestLlm,
  onSync,
  recoveryBackups,
  onExportRecoveryBackup,
  onDiscardRecoveryBackup,
  onImportJson,
  onApplyLocalFollowConfig,
  onApplyLocalLlmProfile,
  onRefreshLocalBridge,
  onResetDemo,
  onNotify,
  onPushGistSync,
  onPullGistSync,
  gistSyncing,
  onSyncStarLists,
  syncingStarLists,
  pendingSyncCount,
  onDrainSyncQueue,
  drainingSyncQueue,
  onRetryDeadLetterSyncOps,
  canRestorePreImport,
  onRestorePreImport,
  desktopRuntimeInfo,
}: SettingsViewProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const { config } = state;
  const [llmStatus, setLlmStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [preferManualKey, setPreferManualKey] = useState(() => Boolean(llmApiKey.trim()));

  // Sections that can fail report their own state; the index draws it.
  const [health, setHealth] = useState<Partial<Record<string, SettingsHealth>>>({});
  const reportGitHub = useCallback((h: SettingsHealth) => setHealth((s) => ({ ...s, github: h })), []);
  const reportGist = useCallback((h: SettingsHealth) => setHealth((s) => ({ ...s, gist: h })), []);
  const reportAi = useCallback((h: SettingsHealth) => setHealth((s) => ({ ...s, ai: h })), []);

  const hasGist = Boolean(onPushGistSync && onPullGistSync);
  // Tray, global shortcut and local folders do not exist on a phone, inside a shell or not.
  const isDesktop = !mobilePlatform() && (Boolean(desktopRuntimeInfo) || isTauriRuntime());
  const navItems: SettingsNavItem[] = [
    { id: "general", label: tr("settings.nav.general") },
    { id: "github", label: tr("settings.nav.github"), health: health.github ?? "off" },
    ...(hasGist
      ? [{ id: "gist", label: tr("settings.nav.gist"), health: health.gist ?? ("off" as const) }]
      : []),
    { id: "ai", label: tr("settings.nav.ai"), health: health.ai ?? "off" },
    { id: "rules", label: tr("settings.nav.rules") },
    ...(isDesktop ? [{ id: "desktop", label: tr("settings.desktop.title") }] : []),
    { id: "backup", label: backupSectionTitle(locale) },
    // A recovery backup means changes that could not be saved.
    { id: "data", label: tr("settings.nav.data"), health: recoveryBackups.length > 0 ? "error" : undefined },
  ];

  const activeProtocol = resolveLlmProtocol(config.llm);
  const sectionsRef = useRef<HTMLDivElement | null>(null);

  return (
    <div className="settings-view min-h-full">
      <header className="page-chrome settings-chrome">
        <div className="page-shell">
          <div className="page-header-row">
            <h1 className="heading-page">{tr("settings.title")}</h1>
            <SettingsFinder locale={locale} sections={navItems} rootRef={sectionsRef} />
          </div>
        </div>
      </header>

      <div className="page-shell settings-page">
        <div className="settings-layout">
          <SettingsNav tr={tr} items={navItems} />

          <div ref={sectionsRef} className="settings-sections">
            <SettingsAnchor id="general">
              <LanguageBand locale={locale} llmEnabled={llmEnabled} onSetUiLanguage={onSetUiLanguage} />
              {appearance && onAppearanceChange && (
                <Suspense fallback={<div aria-hidden className="settings-appearance-slot" />}>
                  <AppearanceStudioPanel
                    value={appearance}
                    resolvedTheme={theme}
                    locale={locale}
                    onChange={onAppearanceChange}
                  />
                </Suspense>
              )}
            </SettingsAnchor>
            <SettingsAnchor id="github">
              <GitHubSection
                tr={tr}
                locale={locale}
                state={state}
                githubToken={githubToken}
                localBridge={localBridge}
                onUpdateConfig={onUpdateConfig}
                onSetGithubToken={onSetGithubToken}
                githubDeviceLogin={githubDeviceLogin}
                onVerifyGitHub={onVerifyGitHub}
                onSync={onSync}
                onSyncStarLists={onSyncStarLists}
                syncingStarLists={syncingStarLists}
                pendingSyncCount={pendingSyncCount}
                onDrainSyncQueue={onDrainSyncQueue}
                drainingSyncQueue={drainingSyncQueue}
                onRetryDeadLetterSyncOps={onRetryDeadLetterSyncOps}
                onHealthChange={reportGitHub}
              />
              <SyncBudgetSection state={state} locale={locale} pendingSyncCount={pendingSyncCount} />
            </SettingsAnchor>
            {onPushGistSync && onPullGistSync && (
              <SettingsAnchor id="gist">
                <GistSyncSection
                  tr={tr}
                  locale={locale}
                  config={config}
                  gistSyncing={gistSyncing}
                  onPushGistSync={onPushGistSync}
                  onPullGistSync={onPullGistSync}
                  onHealthChange={reportGist}
                />
              </SettingsAnchor>
            )}
            <SettingsAnchor id="ai">
              <LlmSection
                tr={tr}
                locale={locale}
                config={config}
                llmApiKey={llmApiKey}
                llmEnabled={llmEnabled}
                llmUsingLocalEnv={llmUsingLocalEnv}
                localBridge={localBridge}
                activeProtocol={activeProtocol}
                preferManualKey={preferManualKey}
                llmStatus={llmStatus}
                onSetLlmStatus={setLlmStatus}
                onSetPreferManualKey={setPreferManualKey}
                onSetLlmApiKey={onSetLlmApiKey}
                onUpdateConfig={onUpdateConfig}
                onTestLlm={onTestLlm}
                onHealthChange={reportAi}
              />
            </SettingsAnchor>
            <SettingsAnchor id="rules">
              <SignalRulesSection tr={tr} config={config} onUpdateConfig={onUpdateConfig} />
            </SettingsAnchor>
            {isDesktop && (
              <SettingsAnchor id="desktop">
                <DesktopSection
                  tr={tr}
                  config={config}
                  onUpdateConfig={onUpdateConfig}
                  runtimeInfo={desktopRuntimeInfo}
                />
              </SettingsAnchor>
            )}
            <SettingsAnchor id="backup">
              <BackupSection state={state} locale={locale} onImportJson={onImportJson} />
            </SettingsAnchor>
            <SettingsAnchor id="data">
              <h2 className="settings-title">{tr("settings.nav.data")}</h2>
              {/* Local dev / preview only */}
              {localBridge.available && (
                <LocalBridgeSection
                  tr={tr}
                  config={config}
                  localBridge={localBridge}
                  activeProtocol={activeProtocol}
                  onApplyLocalFollowConfig={onApplyLocalFollowConfig}
                  onApplyLocalLlmProfile={onApplyLocalLlmProfile}
                  onRefreshLocalBridge={onRefreshLocalBridge}
                  onSetPreferManualKey={setPreferManualKey}
                  onClearLlmStatus={() => setLlmStatus(null)}
                />
              )}
              <PrivacyFootprintSection
                state={state}
                locale={locale}
                hasManualKey={Boolean(githubToken.trim() || llmApiKey.trim())}
                hasEnvironmentKey={llmUsingLocalEnv || localBridge.hasGithubToken}
                hasGithubToken={Boolean(githubToken.trim()) || localBridge.hasGithubToken}
                llmEnabled={llmEnabled}
              />
              {hasGist && appearance && onAppearanceChange && display && (
                <GistStudioSection
                  tr={tr}
                  state={state}
                  locale={locale}
                  appearance={appearance}
                  display={display}
                  onSetUiLanguage={onSetUiLanguage}
                  onAppearanceChange={onAppearanceChange}
                  hasAuth={Boolean(githubToken.trim()) || (localBridge.available && localBridge.hasGithubToken)}
                  onUpdateConfig={onUpdateConfig}
                />
              )}
              {appearance && onAppearanceChange && display && (
                <PreferencesPackSection
                  locale={locale}
                  appearance={appearance}
                  display={display}
                  onSetUiLanguage={onSetUiLanguage}
                  onAppearanceChange={onAppearanceChange}
                />
              )}
              {isTauriRuntime() && !mobilePlatform() && (
                <Suspense fallback={null}>
                  <SyncFolderSection locale={locale} />
                </Suspense>
              )}
              <DataSection
                tr={tr}
                state={state}
                recoveryBackups={recoveryBackups}
                onExportRecoveryBackup={onExportRecoveryBackup}
                onDiscardRecoveryBackup={onDiscardRecoveryBackup}
                onImportJson={onImportJson}
                canRestorePreImport={canRestorePreImport}
                onRestorePreImport={onRestorePreImport}
                onResetDemo={onResetDemo}
                onNotify={onNotify}
              />
            </SettingsAnchor>
          </div>
        </div>
        <div id={SETTINGS_END_ID} aria-hidden className="h-px" />
      </div>
    </div>
  );
}

function SettingsAnchor({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={sectionAnchorId(id)} data-section={id} tabIndex={-1} className="settings-anchor">
      {children}
    </div>
  );
}
