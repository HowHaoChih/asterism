import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import type { MacNotificationStatus } from "../adapters/tauri";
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

const MAC_NOTIFICATION_HINTS = {
  "zh-TW": {
    manage: "可從 Asterism 選單列管理通知授權。",
    authorize: "從 Asterism 選單列選「允許通知」。",
    denied: "請在「系統設定 → 通知 → Asterism」開啟通知。",
    unavailable: "目前無法使用 macOS 通知。",
    unknown: "目前無法確認通知狀態。",
  },
  "zh-CN": {
    manage: "可在 Asterism 菜单栏中管理通知授权。",
    authorize: "在 Asterism 菜单栏中选择「允许通知」。",
    denied: "请在「系统设置 → 通知 → Asterism」中开启通知。",
    unavailable: "目前无法使用 macOS 通知。",
    unknown: "目前无法确认通知状态。",
  },
  en: {
    manage: "Manage notification permission from the Asterism menu bar.",
    authorize: "Choose Allow Notifications in the Asterism menu bar.",
    denied: "Enable Asterism in System Settings → Notifications.",
    unavailable: "macOS notifications are currently unavailable.",
    unknown: "The notification status could not be confirmed.",
  },
  ja: {
    manage: "通知の許可はメニューバーの Asterism から設定できます。",
    authorize: "メニューバーの Asterism で「通知を許可」を選択してください。",
    denied: "「システム設定 → 通知 → Asterism」で通知を許可してください。",
    unavailable: "現在 macOS の通知を利用できません。",
    unknown: "通知の状態を確認できませんでした。",
  },
  ko: {
    manage: "메뉴 막대의 Asterism에서 알림 권한을 관리할 수 있습니다.",
    authorize: "메뉴 막대의 Asterism에서 ‘알림 허용’을 선택하세요.",
    denied: "‘시스템 설정 → 알림 → Asterism’에서 알림을 허용하세요.",
    unavailable: "현재 macOS 알림을 사용할 수 없습니다.",
    unknown: "알림 상태를 확인할 수 없습니다.",
  },
} satisfies Record<SupportedLocale, Record<string, string>>;

export interface SignalWatchlistDialogProps extends Omit<
  SignalWatchlistPanelProps,
  "locale" | "embedded"
> {
  locale: SupportedLocale;
  /** Left out where the system has no notifications to offer: then there is no switch. */
  notifyDesktop?: boolean;
  macNotifications?: boolean;
  macNotificationStatus?: MacNotificationStatus | null;
  onNotifyDesktopChange?: (on: boolean) => void;
  onClose: () => void;
}

export function SignalWatchlistDialog({
  locale,
  notifyDesktop,
  macNotifications,
  macNotificationStatus,
  onNotifyDesktopChange,
  onClose,
  ...panel
}: SignalWatchlistDialogProps) {
  const t = SIGNAL_WATCHLIST_DIALOG_STRINGS[locale];
  const hints = MAC_NOTIFICATION_HINTS[locale];
  const macStatusHints = {
    "permission-denied": hints.denied,
    "permission-unavailable": hints.unavailable,
    "outcome-unknown": hints.unknown,
    "permission-granted": null,
    scheduled: null,
    "permission-not-determined": hints.authorize,
  } satisfies Record<MacNotificationStatus, string | null>;
  const macHint = macNotifications
    ? notifyDesktop && macNotificationStatus ? macStatusHints[macNotificationStatus] : hints.manage
    : null;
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
                  {macHint && <span className="block">{macHint}</span>}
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
