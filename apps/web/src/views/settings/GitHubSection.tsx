import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowsClockwise, CheckCircle, XCircle } from "@phosphor-icons/react";
import type {
  AppConfig,
  AsterismState,
  GithubListsSyncResult,
  SupportedLocale,
} from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";
import { resolveLiveLogin } from "../../store/demoCleanup";
import { isSyncKeepToGithubEnabled, type StarSyncConfig } from "../../store/githubStarSync";
import { useDraftField, useUnsavedDraftsWarning } from "./drafts";
import { mobilePlatform } from "../../lib/platform";
import { isDesktopNativeRuntime, normalizeLoginDraft, resolveVerifiedLogin } from "./helpers";
import { SecretInput } from "./SecretInput";
import { FollowingImportPanel } from "../coldstart/FollowingImportPanel";
import { getColdStartBridge, type ColdStartFollowingPreview } from "../../store/coldStartBridge";
import { translateError } from "../../i18n/coreErrors";
import { UserAvatar } from "../../components/UserAvatar";
import { SettingsFold, useFold } from "./SettingsFold";
import type { SettingsHealth, Translator } from "./types";
import { SettingsGroup, SettingsRow, SETTINGS_ROW_CLASS, Switch } from "./controls";
import { SETTING, SETTING_DESC, SETTING_LABEL } from "../../lib/settingsSearch";
import { GitHubDeviceLogin } from "./GitHubDeviceLogin";
import { isGitHubOAuthToken, type GitHubDeviceLoginActions } from "../../adapters/githubDeviceLogin";

interface GitHubSectionProps {
  tr: Translator;
  locale: SupportedLocale;
  state: AsterismState;
  githubToken: string;
  localBridge: LocalBridgeState;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
  onSetGithubToken: (val: string) => Promise<void>;
  githubDeviceLogin?: GitHubDeviceLoginActions;
  manualSetupLabel?: string;
  onVerifyGitHub: () => Promise<{
    login: string | null;
    remaining: number | null;
    limit: number | null;
  }>;
  onSync: () => void;
  syncingGithubStars?: boolean;
  syncStarsLabel?: string;
  /** Runs the two-way sync with the native GitHub Star Lists. */
  onSyncStarLists?: () => Promise<GithubListsSyncResult>;
  /** True while the Star Lists sync is running. */
  syncingStarLists?: boolean;
  /** How many remote writes are waiting, and how many gave up for good. */
  pendingSyncCount?: { pending: number; deadLetter: number; total: number };
  /** Delivers the queued writes now. */
  onDrainSyncQueue?: () => Promise<unknown>;
  /** True while the queue is being delivered. */
  drainingSyncQueue?: boolean;
  /** Puts the writes that gave up back in the queue and delivers them. */
  onRetryDeadLetterSyncOps?: () => Promise<unknown>;
  onReviewUncertainLists?: () => Promise<unknown>;
  onAbandonUncertainLists?: () => Promise<unknown>;
  onHealthChange?: (health: SettingsHealth) => void;
}

const FINE_GRAINED_PAT_URL = "https://github.com/settings/personal-access-tokens/new";

export function GitHubSection({
  tr,
  locale,
  state,
  githubToken,
  localBridge,
  onUpdateConfig,
  onSetGithubToken,
  githubDeviceLogin,
  manualSetupLabel,
  onVerifyGitHub,
  onSync,
  syncingGithubStars,
  syncStarsLabel,
  onSyncStarLists,
  syncingStarLists,
  pendingSyncCount,
  onDrainSyncQueue,
  drainingSyncQueue,
  onRetryDeadLetterSyncOps,
  onReviewUncertainLists,
  onAbandonUncertainLists,
  onHealthChange,
}: GitHubSectionProps) {
  const [ghStatus, setGhStatus] = useState<{
    ok: boolean;
    text: string;
    quota?: string;
  } | null>(null);
  const [ghChecking, setGhChecking] = useState(false);
  const [followingPreview, setFollowingPreview] = useState<ColdStartFollowingPreview | null>(null);
  const [followingBusy, setFollowingBusy] = useState(false);
  const [followingError, setFollowingError] = useState<string | null>(null);
  const [listsStatus, setListsStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const { config } = state;
  // The demo account name is only a placeholder in a demo session. A live user
  // whose own GitHub login equals the demo account name keeps it.
  const storedLogin = resolveLiveLogin(state, config.me);
  // Latest committed login, so verification never judges against a stale snapshot.
  const storedLoginRef = useRef(storedLogin);
  storedLoginRef.current = storedLogin;
  const onVerifyRef = useRef(onVerifyGitHub);
  onVerifyRef.current = onVerifyGitHub;

  const loginField = useDraftField({
    key: "settings.github.login",
    committed: storedLogin,
    onCommit: (value) => {
      const normalized = normalizeLoginDraft(value);
      if (normalized === storedLoginRef.current) return;
      onUpdateConfig((c) => ({
        ...c,
        me: normalized,
        mode: normalized ? "live" : c.mode,
      }));
    },
  });

  const oauthConnected = isGitHubOAuthToken(githubToken);
  const tokenField = useDraftField({
    key: "settings.github.token",
    committed: oauthConnected ? "" : githubToken,
    onCommit: (value) => {
      if (value !== githubToken) void onSetGithubToken(value);
    },
  });

  // "@name" is stored as "name", which is not an unsaved change.
  const dirty = normalizeLoginDraft(loginField.value) !== storedLogin || tokenField.dirty;
  useUnsavedDraftsWarning(dirty);

  const usesBridgeToken = localBridge.available && localBridge.hasGithubToken;
  const hasCredential = Boolean(githubToken.trim()) || usesBridgeToken;
  const configured = config.mode === "live" && Boolean(storedLogin) && hasCredential;
  const failed =
    ghStatus?.ok === false || listsStatus?.ok === false || followingError !== null;
  const offerOAuthFirst = Boolean(manualSetupLabel && githubDeviceLogin);
  const fold = useFold(configured || offerOAuthFirst, dirty || failed || ghChecking || followingPreview !== null);

  const health: SettingsHealth =
    failed || (pendingSyncCount?.deadLetter ?? 0) > 0 ? "error" : configured ? "ok" : "off";
  useEffect(() => onHealthChange?.(health), [health, onHealthChange]);

  const commitDrafts = () => {
    loginField.commit();
    tokenField.commit();
  };

  const handleApply = () => {
    commitDrafts();
  };

  const handleVerifyGh = async () => {
    setGhChecking(true);
    setGhStatus(null);
    try {
      commitDrafts();
      // Let the committed token flow back through props/callbacks before verifying.
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const res = await onVerifyRef.current();
      const quotaText =
        res.remaining !== null && res.limit !== null
          ? tr("settings.github.quota", {
              remaining: res.remaining.toLocaleString(),
              limit: res.limit.toLocaleString(),
            })
          : tr("settings.github.connected");
      setGhStatus({
        ok: true,
        quota: quotaText,
        text: res.login
          ? tr("settings.github.verifiedUser", { login: res.login, quota: quotaText })
          : tr("settings.github.verifiedAnon", { quota: quotaText }),
      });
      // Trust the login reported by the verification, not the previous config snapshot.
      const verified = resolveVerifiedLogin(res.login, storedLoginRef.current);
      if (verified.shouldUpdate) {
        onUpdateConfig((c) => ({ ...c, me: verified.login, mode: "live" }));
        loginField.setValue(verified.login);
      }
      fold.release();
    } catch (err) {
      setGhStatus({
        ok: false,
        // translate the core error code when present; fall back to
        // the plain message so legacy errors still render.
        text:
          translateError(locale, err) ||
          (err instanceof Error ? err.message : tr("settings.github.verifyFailed")),
      });
    } finally {
      setGhChecking(false);
    }
  };

  const handlePreviewFollowing = async (username: string) => {
    const bridge = getColdStartBridge();
    if (!bridge) {
      setFollowingError(tr("coldstart.unavailable"));
      return;
    }
    setFollowingBusy(true);
    setFollowingError(null);
    try {
      setFollowingPreview(await bridge.previewFollowing(username));
    } catch (err) {
      setFollowingError(err instanceof Error ? err.message : tr("coldstart.unavailable"));
    } finally {
      setFollowingBusy(false);
    }
  };

  const handleCommitFollowing = async () => {
    const bridge = getColdStartBridge();
    if (!bridge) {
      setFollowingError(tr("coldstart.unavailable"));
      return;
    }
    setFollowingBusy(true);
    setFollowingError(null);
    try {
      const outcome = await bridge.commitFollowing();
      if (outcome.ok) setFollowingPreview(null);
      else setFollowingError(outcome.error ?? tr("coldstart.unavailable"));
    } catch (err) {
      setFollowingError(err instanceof Error ? err.message : tr("coldstart.unavailable"));
    } finally {
      setFollowingBusy(false);
    }
  };

  const handleSyncStarLists = async () => {
    if (!onSyncStarLists || !listsSyncEnabled) return;
    setListsStatus(null);
    const result = await onSyncStarLists();
    if (result.cancelled) return;
    if (!result.ok && result.error?.code === "missing_scope") {
      setListsStatus({ ok: false, text: tr("settings.github.listsSyncMissingScope") });
      return;
    }
    if (!result.ok && result.error) {
      setListsStatus({ ok: false, text: tr("library.lists.failed") });
      return;
    }
    setListsStatus({
      ok: true,
      text: tr("settings.github.listsSyncScope", {
        imported: result.summary.importedLists,
        created: result.summary.createdRemoteLists,
        updated: result.summary.updatedRepos,
      }),
    });
  };

  const handleCancelFollowing = () => {
    getColdStartBridge()?.cancelFollowing();
    setFollowingPreview(null);
  };

  // The import source follows what the user sees in the login field, falling
  // back to the committed value when the field is empty.
  const importLogin = normalizeLoginDraft(loginField.value) || storedLogin;

  const focusLogin = () => document.getElementById("settings-github-login")?.focus();

  const isLive = config.mode === "live";
  const summaryText = dirty
    ? tr("settings.fold.unsaved")
    : !configured
      ? tr("settings.nav.statusOff")
      : [
          tr(oauthConnected ? "settings.github.oauth.via" :
            githubToken.trim() ? "settings.github.viaPat" : "settings.github.viaBridge"),
          ghStatus?.quota,
        ]
          .filter(Boolean)
          .join(" · ");
  // The badge and its text speak of the computer app and its OS keychain.
  const desktopNative = !mobilePlatform() && isDesktopNativeRuntime();
  // The button writes to GitHub, so it obeys the switch next to it.
  const listsSyncEnabled = config.syncListsToGithub === true;
  const listsSyncDisabled = !listsSyncEnabled || Boolean(syncingStarLists);
  const deadLetterCount = pendingSyncCount?.deadLetter ?? 0;
  const ordinaryFailedCount = deadLetterCount - (onReviewUncertainLists ? 1 : 0);
  const canRetryFailed = ordinaryFailedCount > 0 && Boolean(onRetryDeadLetterSyncOps);
  const canRetryPending = (pendingSyncCount?.pending ?? 0) > 0 && Boolean(onDrainSyncQueue);
  const hasQueue = (pendingSyncCount?.total ?? 0) > 0;
  const syncNowRef = useRef<HTMLButtonElement>(null);
  const retryPendingRef = useRef<HTMLButtonElement>(null);
  const retryFailedRef = useRef<HTMLButtonElement>(null);
  const focusedRetry = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const previous = focusedRetry.current;
    if (!previous || previous.isConnected) return;
    focusedRetry.current = null;
    if (document.activeElement !== document.body) return;
    const next = retryFailedRef.current ?? retryPendingRef.current ?? syncNowRef.current;
    next?.focus({ preventScroll: true });
  }, [canRetryFailed, canRetryPending]);

  function retryQueue(retry: (() => Promise<unknown>) | undefined) {
    if (drainingSyncQueue || !retry) return;
    void retry();
  }

  const importPanel = (
    <FollowingImportPanel
      tr={tr}
      username={importLogin}
      hasLogin
      busy={followingBusy}
      preview={followingPreview}
      onGoToSettings={focusLogin}
      onPreview={(username) => void handlePreviewFollowing(username)}
      onApply={() => void handleCommitFollowing()}
      onCancel={handleCancelFollowing}
    />
  );

  return (
    <SettingsGroup
      title={tr("settings.github.title")}
      desc={fold.expanded ? tr("settings.github.desc") : undefined}
      aside={
        <>
          <span
            className="status-dot settings-health"
            data-health={health}
          />
          <span style={{ color: isLive ? "var(--ink-secondary)" : "var(--ink-muted)" }}>
            {isLive ? tr("settings.github.liveMode") : tr("settings.github.demoMode")}
          </span>
        </>
      }
    >
      {githubDeviceLogin && (
        <GitHubDeviceLogin tr={tr} locale={locale} linkedGistId={config.gistSync?.gistId} actions={githubDeviceLogin}
          connectedLogin={oauthConnected ? storedLogin : null} credential={oauthConnected ? githubToken : ""} />
      )}
      <SettingsFold
        tr={tr}
        id="settings-github-form"
        title={tr("settings.github.title")}
        fold={fold}
        openLabel={offerOAuthFirst ? manualSetupLabel : undefined}
        summary={
          storedLogin ? <>
            <UserAvatar login={storedLogin} size={28} />
            <div className="min-w-0">
              <p className="m-0 truncate font-mono-code text-[13px] font-medium">@{storedLogin}</p>
              <p className="m-0 mt-0.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {summaryText}
              </p>
            </div>
          </> : <span>{summaryText}</span>
        }
      >
        {desktopNative && (
          <SettingsRow
            label={
              <span className="inline-flex items-center gap-1.5">
                <span className="status-dot" style={{ background: "var(--status-ok)" }} />
                {tr("settings.github.desktopNativeBadge")}
              </span>
            }
            desc={tr("settings.github.desktopNativeDesc")}
          />
        )}

        <SettingsRow label={tr("settings.github.loginLabel")} htmlFor="settings-github-login">
          <div className="flex items-center gap-2">
            <input
              id="settings-github-login"
              type="text"
              data-testid="github-login-input"
              value={loginField.value}
              onChange={(e) => loginField.setValue(e.target.value)}
              onBlur={loginField.commit}
              autoComplete="off"
              spellCheck={false}
              placeholder="your-github-login"
              className="field-input h-8 min-w-0 flex-1 py-0 font-mono-code"
            />
            <button
              type="button"
              disabled={ghChecking}
              onClick={() => handleApply()}
              className="btn-secondary shrink-0"
            >
              {tr("settings.secret.apply")}
            </button>
          </div>
        </SettingsRow>

        <SettingsRow
          label={tr("settings.github.patLabel")}
          htmlFor="settings-github-pat"
          desc={
            <>
              <a
                href={FINE_GRAINED_PAT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="settings-inline-target underline decoration-dotted underline-offset-2 hover:opacity-80"
                style={{ color: "var(--accent)" }}
              >
                {tr("settings.github.createPat")}
              </a>
              <span className="block">{tr("settings.github.patNote")}</span>
              {localBridge.hasGithubToken && !tokenField.value.trim() && (
                <span className="mt-1 flex items-start gap-1.5">
                  <span
                    className="status-dot mt-1.5 shrink-0"
                    style={{ background: "var(--status-ok)" }}
                  />
                  {tr("settings.github.bridgeActiveNote")}
                </span>
              )}
            </>
          }
        >
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SecretInput
                tr={tr}
                id="settings-github-pat"
                value={tokenField.value}
                onChange={tokenField.setValue}
                onBlur={tokenField.commit}
                className="h-8 py-0 placeholder:font-sans"
                placeholder={
                  localBridge.hasGithubToken && !tokenField.value.trim()
                    ? tr("settings.github.patPlaceholderBridge")
                    : tr("settings.github.patPlaceholderManual")
                }
              />
            </div>
            <button
              type="button"
              disabled={ghChecking}
              onClick={() => void handleVerifyGh()}
              className="btn-secondary shrink-0"
            >
              {ghChecking ? tr("settings.github.verifying") : tr("settings.github.verify")}
            </button>
          </div>
          <div role="status" aria-live="polite">
            {ghStatus && (
              <span
                className="mt-1.5 flex items-start gap-1.5 text-[12.5px]"
                style={{ color: ghStatus.ok ? "var(--status-ok)" : "var(--status-danger)" }}
              >
                {ghStatus.ok ? (
                  <CheckCircle size={15} weight="fill" className="mt-0.5 shrink-0" />
                ) : (
                  <XCircle size={15} weight="fill" className="mt-0.5 shrink-0" />
                )}
                {ghStatus.text}
              </span>
            )}
          </div>
        </SettingsRow>

        {/* The account two-way sync: three independent switches, each with its own scope. */}
        <div
          className="divide-y divide-[var(--divider)]"
          data-testid="github-account-sync-group"
        >
          <div {...SETTING} className="px-4 py-2.5">
            <h3 {...SETTING_LABEL} className="m-0 text-[13px] font-medium">
              {tr("settings.github.syncGroup.title")}
            </h3>
            <p {...SETTING_DESC} className="m-0 mt-0.5 text-[12px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
              {tr("settings.github.syncGroup.desc")}
            </p>
          </div>
          <SettingsRow
            label={tr("settings.github.starSyncLabel")}
            htmlFor="settings-github-star-sync"
            descId="settings-github-star-sync-desc"
            control="switch"
            desc={tr("settings.github.starSyncDesc")}
          >
            <Switch
              id="settings-github-star-sync"
              data-testid="github-star-sync-switch"
              aria-describedby="settings-github-star-sync-desc"
              checked={isSyncKeepToGithubEnabled(config)}
              onChange={(e) => {
                const enabled = e.target.checked;
                onUpdateConfig((c): StarSyncConfig => ({ ...c, syncKeepToGithub: enabled }));
              }}
            />
          </SettingsRow>
          <SettingsRow
            label={tr("settings.github.followSyncLabel")}
            htmlFor="settings-github-follow-sync"
            descId="settings-github-follow-sync-desc"
            control="switch"
            desc={tr("settings.github.followSyncDesc")}
          >
            <Switch
              id="settings-github-follow-sync"
              data-testid="github-follow-sync-switch"
              aria-describedby="settings-github-follow-sync-desc"
              checked={config.syncFollowToGithub !== false}
              onChange={(e) => {
                const enabled = e.target.checked;
                onUpdateConfig((c) => ({ ...c, syncFollowToGithub: enabled }));
              }}
            />
          </SettingsRow>
          <SettingsRow
            label={tr("settings.github.listsSyncLabel")}
            htmlFor="settings-github-lists-sync"
            control="switch"
            desc={
              <>
                <span id="settings-github-lists-sync-desc">{tr("settings.github.listsSyncDesc")}</span>{" "}
                {onSyncStarLists && (
                  <button
                    type="button"
                    data-testid="github-lists-sync-now"
                    disabled={listsSyncDisabled}
                    aria-disabled={listsSyncDisabled}
                    aria-describedby={listsSyncEnabled ? undefined : "settings-github-lists-sync-off"}
                    title={
                      listsSyncEnabled
                        ? undefined
                        : `${tr("settings.github.listsSyncLabel")} · ${tr("settings.desktop.shortcutOff")}`
                    }
                    onClick={() => void handleSyncStarLists()}
                    className="btn-press settings-inline-target mr-1.5 inline-flex cursor-pointer items-center gap-1 whitespace-nowrap border-0 bg-transparent p-0 text-[12px] font-medium underline decoration-dotted underline-offset-2 hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-60"
                    style={{ color: "var(--accent)" }}
                  >
                    {syncingStarLists && (
                      <ArrowsClockwise
                        size={12}
                        aria-hidden
                        className="animate-spin motion-reduce:animate-none"
                      />
                    )}
                    {syncingStarLists
                      ? tr("settings.github.listsSyncSyncing")
                      : tr("settings.github.listsSyncNow")}
                  </button>
                )}
                {/* A title only shows on hover; the state of the switch must be readable without it. */}
                {onSyncStarLists && !listsSyncEnabled && (
                  <span id="settings-github-lists-sync-off" className="badge-subtle">
                    {tr("settings.desktop.shortcutOff")}
                  </span>
                )}
                <span role="status" aria-live="polite">
                  {listsStatus && (
                    <span
                      className="mt-1 block"
                      style={{
                        color: listsStatus.ok ? "var(--ink-secondary)" : "var(--status-danger)",
                      }}
                      data-testid="github-lists-sync-result"
                    >
                      {listsStatus.text}
                    </span>
                  )}
                </span>
              </>
            }
          >
            <Switch
              id="settings-github-lists-sync"
              data-testid="github-lists-sync-switch"
              aria-describedby="settings-github-lists-sync-desc"
              checked={config.syncListsToGithub === true}
              onChange={(e) => {
                const enabled = e.target.checked;
                onUpdateConfig((c) => ({ ...c, syncListsToGithub: enabled }));
              }}
            />
          </SettingsRow>
        </div>

        <div data-testid="github-following-import">
          <div {...SETTING} className={SETTINGS_ROW_CLASS}>
            <div className="min-w-0">
              <h3 {...SETTING_LABEL} className="m-0 text-[13px] font-medium">
                {tr("settings.github.importFollowing")}
              </h3>
              <p
                {...SETTING_DESC}
                className="m-0 mt-0.5 text-[12px] leading-[1.5]"
                style={{ color: "var(--ink-muted)" }}
              >
                {tr("settings.github.importFollowingDesc")}
              </p>
            </div>
            <div
              className={
                followingPreview
                  ? "min-w-0 sm:col-span-2"
                  : "settings-following min-w-0 sm:w-full sm:justify-self-end"
              }
            >
              {importLogin ? (
                importPanel
              ) : (
                <div data-testid="coldstart-following-import-needs-login">
                  <p className="m-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                    {tr("settings.github.needLogin")}
                  </p>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={focusLogin}
                  >
                    {tr("settings.github.fillLogin")}
                  </button>
                </div>
              )}
              {followingError && (
                <p
                  role="alert"
                  className="m-0 mt-1.5 text-[12px]"
                  style={{ color: "var(--status-danger)" }}
                >
                  {followingError}
                </p>
              )}
            </div>
          </div>
        </div>

      </SettingsFold>

      <div {...SETTING} className="settings-actions min-h-[52px] px-4 py-2.5">
        <button
          ref={syncNowRef}
          type="button"
          data-testid="github-stars-sync-now"
          data-star-retry-focus="sync"
          className="btn-primary"
          disabled={syncingGithubStars}
          aria-busy={syncingGithubStars}
          onClick={onSync}
        >
          <span {...SETTING_LABEL}>{syncStarsLabel ?? tr("settings.github.syncNow")}</span>
          {syncingGithubStars && (
            <ArrowsClockwise size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />
          )}
        </button>
        {syncingGithubStars && <span role="status">{tr("sidebar.syncingButton")}</span>}
      </div>

      {/* The offline outbox stays outside the fold, so waiting or failed writes are never hidden. */}
      <div
        className={hasQueue ? "flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[12.5px]" : "sr-only"}
        style={{ background: "var(--status-warn-soft)", color: "var(--ink-secondary)" }}
        data-testid={hasQueue ? "github-sync-queue-status" : undefined}
      >
        <span role="status" aria-atomic="true">
          {tr("settings.github.queuePending", {
            pending: pendingSyncCount?.pending ?? 0,
            failed: pendingSyncCount?.deadLetter ?? 0,
          })}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {/* Delivering the queue skips failed writes, so with only those left it does nothing. */}
          {canRetryPending && (
            <button
              ref={retryPendingRef}
              type="button"
              data-testid="github-sync-queue-retry"
              data-star-retry-focus="pending"
              aria-disabled={drainingSyncQueue}
              onFocus={(event) => { focusedRetry.current = event.currentTarget; }}
              onClick={() => retryQueue(onDrainSyncQueue)}
              className="btn-secondary aria-disabled:opacity-50"
            >
              {tr("settings.github.queueRetry")}
            </button>
          )}
          {canRetryFailed && (
            <button
              ref={retryFailedRef}
              type="button"
              data-testid="github-sync-queue-retry-failed"
              data-star-retry-focus="failed"
              aria-disabled={drainingSyncQueue}
              onFocus={(event) => { focusedRetry.current = event.currentTarget; }}
              onClick={() => retryQueue(onRetryDeadLetterSyncOps)}
              className="btn-secondary aria-disabled:opacity-50"
            >
              {tr("settings.syncQueue.retryFailed", { count: ordinaryFailedCount })}
            </button>
          )}
        </div>
        {hasQueue && onReviewUncertainLists && onAbandonUncertainLists && (
          <div className="flex w-full flex-wrap items-center gap-2">
            <p id="github-lists-pending-review" className="w-full" role="status">{tr("settings.github.listsReview")}</p>
            <button type="button" className="btn-secondary" data-testid="github-lists-review"
              aria-describedby="github-lists-pending-review" disabled={drainingSyncQueue}
              onClick={() => void onReviewUncertainLists()}>
              {tr("settings.github.listsVerify")}
            </button>
            <button type="button" className="btn-secondary" data-testid="github-lists-abandon"
              aria-describedby="github-lists-pending-review" disabled={drainingSyncQueue}
              onClick={() => void onAbandonUncertainLists()}>
              {tr("settings.github.listsAbandon")}
            </button>
          </div>
        )}
      </div>
    </SettingsGroup>
  );
}
