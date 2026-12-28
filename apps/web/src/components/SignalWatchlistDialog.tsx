import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { SIGNAL_WATCHLIST_LABEL } from "../lib/curationLabels";
import { SignalWatchlistPanel, type SignalWatchlistPanelProps } from "./SignalWatchlistPanel";

export const SIGNAL_WATCHLIST_DIALOG_STRINGS: Record<
  SupportedLocale,
  { close: string; notify: string; notifyHint: string }
> = {
  "zh-TW": {
    close: "關閉訊號守望",
    notify: "高優先警報發送系統通知",
    notifyHint: "只通知之後新出現的警報，每次掃描最多一則。",
  },
  "zh-CN": {
    close: "关闭信号守望",
    notify: "高优先警报发送系统通知",
    notifyHint: "只通知之后新出现的警报，每次扫描最多一条。",
  },
  en: {
    close: "Close signal watchlist",
    notify: "System notifications for high priority alerts",
    notifyHint: "Only for alerts that appear from now on, at most one per scan.",
  },
  ja: {
    close: "シグナルウォッチを閉じる",
    notify: "優先度の高いアラートをシステム通知で受け取る",
    notifyHint: "今後の新しいアラートのみ、1 回のスキャンにつき最大 1 件です。",
  },
  ko: {
    close: "시그널 워치리스트 닫기",
    notify: "높은 우선순위 알림을 시스템 알림으로 받기",
    notifyHint: "앞으로 새로 생기는 알림만, 스캔마다 최대 한 번 보냅니다.",
  },
};

export interface SignalWatchlistDialogProps extends Omit<
  SignalWatchlistPanelProps,
  "locale" | "embedded"
> {
  locale: SupportedLocale;
  /** Left out where the system has no notifications to offer: then there is no switch. */
  notifyDesktop?: boolean;
  onNotifyDesktopChange?: (on: boolean) => void;
  onClose: () => void;
}

export function SignalWatchlistDialog({
  locale,
  notifyDesktop,
  onNotifyDesktopChange,
  onClose,
  ...panel
}: SignalWatchlistDialogProps) {
  const t = SIGNAL_WATCHLIST_DIALOG_STRINGS[locale];
  const title = SIGNAL_WATCHLIST_LABEL[locale];
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  // An alert or a rule takes its focused button along when it leaves the list.
  useEffect(() => {
    if (document.activeElement === document.body) panelRef.current?.focus({ preventScroll: true });
  }, [panel.alerts, panel.watches, panelRef]);

  return createPortal(
    <div className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div
        data-testid="signal-watchlist-backdrop"
        className="drawer-backdrop fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="signal-watchlist-dialog"
        lang={locale}
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2 className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {notifyDesktop !== undefined && (
            <label className="mb-4 flex cursor-pointer items-start gap-2.5 text-[13px] text-[var(--ink)]">
              <input
                type="checkbox"
                role="switch"
                className="mt-0.5 shrink-0"
                checked={notifyDesktop}
                onChange={(event) => onNotifyDesktopChange?.(event.target.checked)}
                aria-describedby="signal-watchlist-notify-hint"
                data-testid="signal-watchlist-notify"
              />
              <span className="min-w-0">
                {t.notify}
                <span
                  id="signal-watchlist-notify-hint"
                  className="block text-[12px] text-[var(--ink-muted)]"
                >
                  {t.notifyHint}
                </span>
              </span>
            </label>
          )}
          <SignalWatchlistPanel {...panel} locale={locale} embedded />
        </div>
      </div>
    </div>,
    document.body,
  );
}
