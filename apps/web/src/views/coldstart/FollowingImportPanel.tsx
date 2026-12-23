import { useState } from "react";
import { CheckCircle, DownloadSimple, SpinnerGap, X } from "@phosphor-icons/react";
import type { Translator } from "../settings/types";

export interface FollowingPreview {
  username: string;
  /** Number of tastemakers that will actually be added. */
  willAdd: number;
  /** Number of logins that are skipped (already tracked or excluded). */
  skipped: number;
  /** Total number of following entries GitHub returned. */
  total: number;
  truncated: boolean;
  /** Logins that will be added, for a compact preview list. */
  logins: string[];
}

export interface FollowingImportPanelProps {
  tr: Translator;
  /** The GitHub login whose following list should be imported. */
  username: string;
  /** True when the user already configured a GitHub login. */
  hasLogin: boolean;
  busy: boolean;
  preview: FollowingPreview | null;
  /** Draw the entry action as the view's primary button (the cold-start card). */
  primary?: boolean;
  onGoToSettings: () => void;
  onPreview: (username: string) => void;
  onApply: () => void;
  onCancel: () => void;
}

/**
 * Shared "import my GitHub following" entry point.
 *
 * The import is always a two-step flow: preview first (showing how many
 * people will be added and how many are skipped), then an explicit confirm
 * that can still be cancelled.
 */
export function FollowingImportPanel({
  tr,
  username,
  hasLogin,
  busy,
  preview,
  primary = false,
  onGoToSettings,
  onPreview,
  onApply,
  onCancel,
}: FollowingImportPanelProps) {
  const [showLogins, setShowLogins] = useState(false);
  const entryClass = primary ? "btn-primary" : "btn-secondary";

  return (
    <div className="space-y-2.5">
      {!hasLogin ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="coldstart-following-import-needs-login">
          <p className="m-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {tr("coldstart.importNeedLogin")}
          </p>
          <button type="button" className={entryClass} onClick={onGoToSettings}>
            {tr("coldstart.importGoSettings")}
          </button>
        </div>
      ) : preview ? (
        <div
          className="border p-3"
          style={{ borderColor: "var(--border-subtle)", borderRadius: "var(--radius-sm)" }}
        >
          <p className="m-0 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
            {tr("coldstart.importPreviewSummary", {
              added: preview.willAdd,
              skipped: preview.skipped,
            })}
          </p>
          {preview.logins.length > 0 && (
            <>
              <button
                type="button"
                className="btn-ghost mt-2"
                style={{ padding: "2px 0", fontSize: 12 }}
                aria-expanded={showLogins}
                onClick={() => setShowLogins((v) => !v)}
              >
                {showLogins
                  ? tr("coldstart.importHideLogins")
                  : tr("coldstart.importShowLogins")}
              </button>
              {showLogins && (
                <ul
                  className="m-0 mt-1 flex flex-wrap gap-x-2 gap-y-1 list-none p-0"
                  aria-label={tr("coldstart.importLoginsAria")}
                >
                  {preview.logins.map((login) => (
                    <li key={login} className="font-mono-code text-[11.5px]">
                      @{login}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={busy || preview.willAdd === 0}
              onClick={onApply}
            >
              <CheckCircle size={14} weight="bold" />
              {tr("coldstart.importConfirm")}
            </button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>
              <X size={14} weight="bold" />
              {tr("coldstart.importCancel")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={entryClass}
          disabled={busy}
          onClick={() => onPreview(username)}
          data-testid="coldstart-following-import-button"
        >
          {busy ? (
            <SpinnerGap size={14} weight="bold" />
          ) : (
            <DownloadSimple size={14} weight="bold" />
          )}
          {busy ? tr("coldstart.importBusy") : tr("coldstart.importPreviewButton")}
        </button>
      )}
    </div>
  );
}
