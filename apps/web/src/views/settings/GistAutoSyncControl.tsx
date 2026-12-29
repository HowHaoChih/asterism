import { useId, useSyncExternalStore } from "react";
import type { AppConfig, SupportedLocale } from "@asterism/core";
import type { MessageKey } from "../../i18n";
import {
  GIST_AUTO_RETRY, getGistAutoStatus, hasVerifiedGistWrite, rememberGistAutoPending,
  subscribeGistAutoStatus, type GistAutoPhase,
} from "../../store/gistAutoStatus";
import { SettingsRow, Switch } from "./controls";
import { GIST_ERROR_KEYS } from "./GistSyncSection";
import type { Translator } from "./types";

const PHASE_KEYS = {
  idle: "settings.gist.autoIdle",
  checking: "settings.gist.autoChecking",
  syncing: "settings.gist.autoSyncing",
  synced: "settings.gist.autoSynced",
  paused_attention: "settings.gist.autoPaused",
  offline_pending: "settings.gist.autoOffline",
} satisfies Record<GistAutoPhase, MessageKey>;

export interface GistAutoSyncControlProps {
  tr: Translator;
  config: AppConfig;
  locale: SupportedLocale;
  hasAuth: boolean;
  onUpdateConfig: (updater: (config: AppConfig) => AppConfig) => void;
  onOpenGithubSettings: () => void;
  onReview?: () => void;
  inDialog?: boolean;
}

export function GistAutoSyncControl({
  tr, config, locale, hasAuth, onUpdateConfig, onOpenGithubSettings, onReview, inDialog,
}: GistAutoSyncControlProps) {
  const id = useId();
  const status = useSyncExternalStore(subscribeGistAutoStatus, getGistAutoStatus);
  const enabled = config.autoGistSync === true && Boolean(config.gistSync?.gistId);
  const canEnable = hasAuth && Boolean(config.gistSync?.gistId) && hasVerifiedGistWrite(config.gistSync);
  const phase = enabled && !canEnable ? "paused_attention" : enabled ? status.phase : "idle";
  const error = enabled && canEnable ? status.error : undefined;
  const authError = error === "gist_sync.unauthorized" || error === "gist_sync.missing_scope" ||
    error === "gist_sync.not_writable" || error === "gist_sync.not_found";
  const needsReview = error === "review" || error === "remote_changed" || error === "gist_sync.public_gist";
  const hint = !config.gistSync?.gistId ? "settings.gist.autoSyncNeedsGist" :
    !hasAuth || authError ? "settings.gist.autoWriteAccess" :
    config.gistSync.reviewRequired ? "settings.gist.error.reviewRequired" :
    !canEnable ? "settings.gist.autoVerifyWrite" :
    error === "gist_sync.public_gist" ? "settings.gist.autoPublic" :
    error === "concurrent_write" ? "settings.gist.autoConcurrent" :
    error === "review" || error === "remote_changed" ? "settings.gist.autoReview" :
    error === "storage" || error === "gist_sync.storage_unreadable" ? "settings.gist.autoStorage" :
    error === "unknown" || error === "gist_sync.network_error" || error === "gist_sync.upload_unknown" ? "settings.gist.autoRetryHint" :
    error ? GIST_ERROR_KEYS[error] : "settings.gist.autoSyncDesc";
  const time = (date: string) => new Date(date).toLocaleString(locale);
  const testPrefix = inDialog ? "gist-dialog-auto" : "gist-auto";

  return (
    <div className={inDialog ? "rounded-[var(--radius-md)] border border-solid border-[var(--border)]" : undefined}>
      <SettingsRow
        label={tr("settings.gist.autoSyncLabel")}
        htmlFor={id}
        descId={`${id}-desc`}
        control="switch"
        desc={tr(hint)}
      >
        <Switch
          id={id}
          containedTarget
          data-testid={`${testPrefix}-sync-switch`}
          checked={enabled}
          disabled={!enabled && !canEnable}
          aria-describedby={`${id}-desc`}
          onChange={(event) => {
            const checked = event.target.checked;
            if (!checked) rememberGistAutoPending();
            onUpdateConfig((prev) => {
              if (!checked) return { ...prev, autoGistSync: false };
              const link = prev.gistSync;
              if (!canEnable || !link?.gistId || link.gistId !== config.gistSync?.gistId ||
                  !hasVerifiedGistWrite(link)) return prev;
              return { ...prev, autoGistSync: true, gistSync: { ...link, writeVerified: true } };
            });
          }}
        />
      </SettingsRow>
      {enabled && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-3 text-[12px] [overflow-wrap:anywhere]">
          <span role="status" data-testid={`${testPrefix}-status`} data-phase={phase}>
            {tr(PHASE_KEYS[phase])}
          </span>
          {status.lastCheckedAt && (
            <span data-testid={`${testPrefix}-last-check`}>
              {tr("settings.gist.autoLastCheck", { time: time(status.lastCheckedAt) })}
            </span>
          )}
          {config.gistSync?.lastSyncedAt && (
            <span data-testid={`${testPrefix}-last-sync`}>
              {tr("settings.gist.autoLastSync", { time: time(config.gistSync.lastSyncedAt) })}
            </span>
          )}
          {phase === "paused_attention" && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {(!hasAuth || authError) && (
                <button type="button" className="btn-secondary" onClick={onOpenGithubSettings}>
                  {tr("settings.github.title")}
                </button>
              )}
              {needsReview && onReview && (
                <button type="button" className="btn-secondary" onClick={onReview}>
                  {tr("settings.gist.autoCompare")}
                </button>
              )}
              {error === "concurrent_write" && (
                <a
                  className="btn-secondary"
                  href={`https://gist.github.com/${encodeURIComponent(config.gistSync?.gistId ?? "")}/revisions`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {tr("settings.gist.autoHistory")}
                </a>
              )}
              {canEnable && error !== "gist_sync.public_gist" && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => window.dispatchEvent(new Event(GIST_AUTO_RETRY))}
                >
                  {tr("settings.gist.autoRetry")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
