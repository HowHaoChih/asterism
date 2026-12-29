import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { CaretLeft } from "@phosphor-icons/react";
import { LOCALE_OPTIONS, resolveLlmProtocol } from "@asterism/core";
import { isTauriRuntime } from "../adapters/tauri";
import { mobilePlatform } from "../lib/platform";
import { createTranslator } from "../i18n";
import { lazyView } from "../lib/lazyView";
import { SelectField, SettingsRow } from "./settings/controls";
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
import {
  SettingsPageBackLayer,
  SettingsRootList,
  usePhoneSettings,
  useSettingsPages,
} from "./settings/SettingsPages";
import { PHONE_SECTIONS } from "./settings/settingsLocation";
import { SETTINGS_PHONE_COPY } from "./settings/settingsPhoneCopy";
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
  syncingGithubStars,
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
  onReviewUncertainLists,
  onAbandonUncertainLists,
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

  const phone = usePhoneSettings();
  const phoneCopy = SETTINGS_PHONE_COPY[locale];
  const sectionsRef = useRef<HTMLDivElement | null>(null);
  const pages = useSettingsPages(phone, sectionsRef);
  const hasGist = Boolean(onPushGistSync && onPullGistSync);
  const gistLinked = Boolean(config.gistSync?.gistId);
  const gistHealth = health.gist ?? (gistLinked ? "ok" : "off");
  // Tray, global shortcut and local folders do not exist on a phone, inside a shell or not.
  const isDesktop = !phone && !mobilePlatform() && (Boolean(desktopRuntimeInfo) || isTauriRuntime());
  const navItems: SettingsNavItem[] = [
    { id: "general", label: tr("settings.nav.general") },
    { id: "github", label: tr("settings.nav.github"), health: health.github ?? "off" },
    ...(hasGist || phone ? [{ id: "gist", label: tr("settings.nav.gist"), health: gistHealth }] : []),
    { id: "ai", label: tr("settings.nav.ai"), health: health.ai ?? "off" },
    { id: "rules", label: tr("settings.nav.rules") },
    ...(isDesktop ? [{ id: "desktop", label: tr("settings.desktop.title") }] : []),
    { id: "backup", label: backupSectionTitle(locale) },
    // A recovery backup means changes that could not be saved.
    { id: "data", label: tr("settings.nav.data"), health: recoveryBackups.length > 0 ? "error" : undefined },
  ];

  const activeProtocol = resolveLlmProtocol(config.llm);
  const phoneItems = PHONE_SECTIONS.flatMap((id) => {
    const item = navItems.find((candidate) => candidate.id === id);
    if (!item) return [];
    const label = id === "github" ? phoneCopy.account : id === "general" ? phoneCopy.appearance : item.label;
    return [{ ...item, label }];
  });
  const currentLabel = phoneItems.find((item) => item.id === pages.active)?.label;
  const languageLabel = LOCALE_OPTIONS.find((option) => option.code === locale)?.nativeLabel ?? locale;
  const status = {
    github: health.github === "error" ? tr("settings.nav.statusError")
      : health.github === "ok" ? phoneCopy.linked : tr("settings.nav.statusOff"),
    gist: gistSyncing ? phoneCopy.syncing : gistHealth === "error" ? tr("settings.nav.statusError")
      : gistLinked ? phoneCopy.linked : tr("settings.nav.statusOff"),
    general: languageLabel,
    ai: health.ai === "error" ? tr("settings.nav.statusError")
      : llmEnabled ? tr("settings.nav.statusOk") : tr("settings.nav.statusOff"),
    rules: `≥ ${config.gems.minStars.toLocaleString(locale)} ★`,
    backup: phoneCopy.local,
    data: recoveryBackups.length ? tr("settings.nav.statusError") : phoneCopy.local,
  };

  return (
    <div className="settings-view min-h-full" data-settings-phone={phone || undefined}>
      {Array.from({ length: pages.depth }, (_, index) => (
        <SettingsPageBackLayer key={index} back={pages.back} />
      ))}
      <header className="page-chrome settings-chrome">
        <div className="page-shell">
          <div className="page-header-row">
            {phone ? (
              <div className="settings-heading">
                {pages.active && (
                  <button
                    type="button"
                    className="settings-phone-back btn-press"
                    data-testid="settings-mobile-back"
                    aria-label={phoneCopy.back}
                    onClick={pages.back}
                  >
                    <CaretLeft size={20} aria-hidden />
                  </button>
                )}
                <h1 className="heading-page">{currentLabel ?? tr("settings.title")}</h1>
              </div>
            ) : <h1 className="heading-page">{tr("settings.title")}</h1>}
            <SettingsFinder
              locale={locale}
              sections={phone ? phoneItems : navItems}
              rootRef={sectionsRef}
              onChoose={phone ? (match) => pages.visit(match.section, match.element) : undefined}
              restoringFocus={pages.restoringFocus}
            />
          </div>
        </div>
      </header>

      <div className="page-shell settings-page">
        <div className="settings-layout">
          {phone ? (
            <SettingsRootList
              tr={tr}
              items={phoneItems}
              status={status}
              hidden={Boolean(pages.active)}
              open={(id, trigger) => pages.visit(id, undefined, trigger)}
            />
          ) : <SettingsNav tr={tr} items={navItems} />}

          <div ref={sectionsRef} className="settings-sections" hidden={phone && !pages.active}>
            {/* Existing section links focus an anchor. Forward that focus into the phone stack. */}
            {pages.active && ["github", "data"].filter((id) => id !== pages.active).map((id) => (
              <span
                key={id}
                id={sectionAnchorId(id)}
                tabIndex={-1}
                className="settings-anchor-proxy"
                onFocus={(event) => {
                  const trigger = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : undefined;
                  const row = id === "data" ? document.getElementById("settings-data-backup") : null;
                  pages.visit(id, row ?? undefined, trigger);
                }}
              />
            ))}
            <SettingsAnchor id="general" hidden={phone && pages.active !== "general"}>
              <LanguageBand locale={locale} llmEnabled={llmEnabled} onSetUiLanguage={onSetUiLanguage}>
                {phone && display && (
                  <SettingsRow label={phoneCopy.theme} htmlFor="settings-phone-theme">
                    <SelectField
                      id="settings-phone-theme"
                      value={display.theme}
                      onChange={(event) => {
                        const next = event.target.value;
                        if (next === "system" || next === "light" || next === "dark") display.onThemeChange(next);
                      }}
                    >
                      <option value="system">{phoneCopy.system}</option>
                      <option value="light">{tr("sidebar.lightTheme")}</option>
                      <option value="dark">{tr("sidebar.darkTheme")}</option>
                    </SelectField>
                  </SettingsRow>
                )}
              </LanguageBand>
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
            <SettingsAnchor id="github" hidden={phone && pages.active !== "github"}>
              <GitHubSection
                tr={tr}
                locale={locale}
                state={state}
                githubToken={githubToken}
                localBridge={localBridge}
                onUpdateConfig={onUpdateConfig}
                onSetGithubToken={onSetGithubToken}
                githubDeviceLogin={githubDeviceLogin}
                manualSetupLabel={phone ? phoneCopy.manual : undefined}
                onVerifyGitHub={onVerifyGitHub}
                onSync={onSync}
                syncingGithubStars={syncingGithubStars}
                syncStarsLabel={phone ? phoneCopy.syncStars : undefined}
                onSyncStarLists={onSyncStarLists}
                syncingStarLists={syncingStarLists}
                pendingSyncCount={pendingSyncCount}
                onDrainSyncQueue={onDrainSyncQueue}
                drainingSyncQueue={drainingSyncQueue}
                onRetryDeadLetterSyncOps={onRetryDeadLetterSyncOps}
                onReviewUncertainLists={onReviewUncertainLists}
                onAbandonUncertainLists={onAbandonUncertainLists}
                onHealthChange={reportGitHub}
              />
              <SyncBudgetSection state={state} locale={locale} pendingSyncCount={pendingSyncCount} />
            </SettingsAnchor>
            <SettingsAnchor id="gist" hidden={phone ? pages.active !== "gist" : !hasGist}>
              {hasGist && appearance && onAppearanceChange && display ? (
                <>
                  {/* On a phone the header already says it, so the group below takes its level. */}
                  {!phone && <h2 className="settings-title">{tr("settings.nav.gist")}</h2>}
                  <GistStudioSection
                    level={phone ? 2 : 3}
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
                </>
              ) : onPushGistSync && onPullGistSync ? (
                <GistSyncSection
                  tr={tr}
                  locale={locale}
                  config={config}
                  gistSyncing={gistSyncing}
                  onPushGistSync={onPushGistSync}
                  onPullGistSync={onPullGistSync}
                  onHealthChange={reportGist}
                />
              ) : <p>{tr("settings.nav.statusOff")}</p>}
            </SettingsAnchor>
            <SettingsAnchor id="ai" hidden={phone && pages.active !== "ai"}>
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
            <SettingsAnchor id="rules" hidden={phone && pages.active !== "rules"}>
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
            <SettingsAnchor id="backup" hidden={phone && pages.active !== "backup"}>
              <BackupSection state={state} locale={locale} onImportJson={onImportJson} />
            </SettingsAnchor>
            <SettingsAnchor id="data" hidden={phone && pages.active !== "data"}>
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

function SettingsAnchor({ id, hidden, children }: { id: string; hidden?: boolean; children: ReactNode }) {
  return (
    <div
      id={hidden && (id === "github" || id === "data") ? undefined : sectionAnchorId(id)}
      data-section={id}
      tabIndex={-1}
      className="settings-anchor"
      hidden={hidden}
    >
      {children}
    </div>
  );
}
