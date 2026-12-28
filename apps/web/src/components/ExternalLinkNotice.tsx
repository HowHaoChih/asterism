import { normalizeLocale, type SupportedLocale } from "@asterism/core";
import { useId, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { EXTERNAL_LINK_FAILED, getExternalLinkFailure } from "../adapters/tauri";
import { useDialogFocus } from "../hooks/useDialogFocus";

const COPY = {
  "zh-TW": { failed: "無法開啟外部連結", retry: "重試", again: "重試後仍無法開啟", close: "關閉" },
  "zh-CN": { failed: "无法打开外部链接", retry: "重试", again: "重试后仍无法打开", close: "关闭" },
  en: { failed: "Could not open the external link", retry: "Retry", again: "The link still could not be opened", close: "Close" },
  ja: { failed: "外部リンクを開けませんでした", retry: "再試行", again: "再試行しても開けませんでした", close: "閉じる" },
  ko: { failed: "외부 링크를 열 수 없습니다", retry: "다시 시도", again: "다시 시도했지만 열리지 않았습니다", close: "닫기" },
} satisfies Record<SupportedLocale, { failed: string; retry: string; again: string; close: string }>;

function subscribe(listener: () => void) {
  window.addEventListener(EXTERNAL_LINK_FAILED, listener);
  return () => window.removeEventListener(EXTERNAL_LINK_FAILED, listener);
}

const getFailure = () => getExternalLinkFailure(window);

export function ExternalLinkNotice() {
  const failure = useSyncExternalStore(subscribe, getFailure);
  return failure ? <Notice {...failure} /> : null;
}

function Notice({ retry, dismiss }: NonNullable<ReturnType<typeof getFailure>>) {
  const [status, setStatus] = useState<"idle" | "retrying" | "failed">("idle");
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: dismiss });
  const locale = normalizeLocale(document.documentElement.lang, "en");
  const t = COPY[locale];

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
      <div className="drawer-backdrop fixed inset-0" aria-hidden="true" />
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={id}
        className="dialog-surface relative w-full max-w-[400px] p-4"
      >
        <h2 id={id} className="m-0 text-base font-semibold">
          {t.failed}
        </h2>
        <div role="status" className="text-sm text-[var(--ink-secondary)]">
          {status === "failed" ? t.again : ""}
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={dismiss}>
            {t.close}
          </button>
          <button
            type="button"
            className="btn-primary"
            aria-disabled={status !== "idle"}
            onClick={async () => {
              if (status !== "idle") return;
              setStatus("retrying");
              if (!(await retry())) setStatus("failed");
            }}
          >
            {t.retry}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
