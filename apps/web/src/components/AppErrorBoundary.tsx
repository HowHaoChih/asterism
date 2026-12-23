import { Component, type ReactNode } from "react";
import type { SupportedLocale } from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";

interface RecoveryCopy {
  title: string;
  body: string;
  reload: string;
  close: string;
}

/** Kept here, not in the dictionaries: this screen must work when another chunk cannot load. */
const COPY: Record<SupportedLocale, RecoveryCopy> = {
  "zh-TW": {
    title: "這個畫面無法顯示",
    body: "可能是 Asterism 剛更新過，或連線中斷。請重新載入後再試一次。",
    reload: "重新載入",
    close: "關閉",
  },
  "zh-CN": {
    title: "这个界面无法显示",
    body: "可能是 Asterism 刚更新过，或连接中断。请重新加载后再试一次。",
    reload: "重新加载",
    close: "关闭",
  },
  en: {
    title: "This view could not be shown",
    body: "Asterism may have just been updated, or the connection dropped. Reload and try again.",
    reload: "Reload",
    close: "Close",
  },
  ja: {
    title: "この画面を表示できません",
    body: "Asterism が更新された直後か、接続が切れた可能性があります。再読み込みしてもう一度お試しください。",
    reload: "再読み込み",
    close: "閉じる",
  },
  ko: {
    title: "이 화면을 표시할 수 없습니다",
    body: "Asterism이 방금 업데이트되었거나 연결이 끊겼을 수 있습니다. 다시 불러온 뒤 시도해 주세요.",
    reload: "다시 불러오기",
    close: "닫기",
  },
};

/** Outside the shell the chosen language is unknown; the store mirrors it in `<html lang>`. */
function recoveryCopy(locale: SupportedLocale | undefined): RecoveryCopy {
  return COPY[locale ?? (document.documentElement.lang as SupportedLocale)] ?? COPY.en;
}

function Recovery({ copy, onClose }: { copy: RecoveryCopy; onClose?: () => void }) {
  return (
    <>
      <h2 className="heading-section m-0">{copy.title}</h2>
      <p className="m-0 mt-2 text-[13.5px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
        {copy.body}
      </p>
      <div className="mt-5 flex items-center gap-2">
        <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
          {copy.reload}
        </button>
        {onClose && (
          <button type="button" className="btn-secondary" onClick={onClose}>
            {copy.close}
          </button>
        )}
      </div>
    </>
  );
}

function RecoveryDialog({ copy, onClose }: { copy: RecoveryCopy; onClose: () => void }) {
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  return (
    <div
      ref={panelRef}
      role="alertdialog"
      aria-modal="true"
      aria-label={copy.title}
      tabIndex={-1}
      data-testid="app-error-recovery"
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div className="dialog-surface w-full max-w-[420px] p-6">
        <Recovery copy={copy} onClose={onClose} />
      </div>
    </div>
  );
}

interface AppErrorBoundaryProps {
  children: ReactNode;
  locale?: SupportedLocale;
  /** A new value (e.g. another view) clears the error and renders the children again. */
  resetKey?: string;
  /** For overlays: the recovery screen becomes a dialog that this closes. */
  onClose?: () => void;
}

interface AppErrorBoundaryState {
  failed: boolean;
  resetKey?: string;
}

/**
 * Shows a way out instead of a blank page when a view crashes or its chunk is gone, which is
 * what an open tab runs into after a new version was deployed. React logs the error itself.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<AppErrorBoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    { resetKey }: AppErrorBoundaryProps,
    state: AppErrorBoundaryState,
  ): AppErrorBoundaryState | null {
    return resetKey === state.resetKey ? null : { failed: false, resetKey };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { locale, onClose } = this.props;
    const copy = recoveryCopy(locale);
    if (onClose) return <RecoveryDialog copy={copy} onClose={onClose} />;
    return (
      <div
        role="alert"
        data-testid="app-error-recovery"
        className="mx-auto flex min-h-[60dvh] w-full max-w-[420px] flex-col justify-center p-6"
      >
        <Recovery copy={copy} />
      </div>
    );
  }
}
