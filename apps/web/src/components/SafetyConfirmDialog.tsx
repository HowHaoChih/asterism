import { useRef, useSyncExternalStore } from "react";
import { Warning, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../i18n";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { usePhoneLayout, useTouchUi } from "../hooks/useTouchUi";
import { ghostDialogExit } from "./CommandPalette";
import {
  getPendingSafetyConfirm,
  resolveSafetyConfirm,
  subscribeSafetyConfirm,
} from "../store/safetyDialog";

/**
 * Global host for destructive-action confirmations requested through the
 * safetyDialog channel. Mounted once in App so views that
 * cannot import the store (ColdStartCard) and the store itself can both ask
 * for an explicit confirmation without prop-drilling.
 */
export function SafetyConfirmDialog({ locale }: { locale: SupportedLocale }) {
  const pending = useSyncExternalStore(
    subscribeSafetyConfirm,
    getPendingSafetyConfirm,
    getPendingSafetyConfirm,
  );
  const open = Boolean(pending);
  // A thumb brushes the scrim without meaning to: there, only a button (or "back") answers.
  const touchUi = useTouchUi();
  const strict = usePhoneLayout() || touchUi;
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const answer = (confirmed: boolean) => {
    ghostDialogExit(backdropRef.current, panelRef.current);
    resolveSafetyConfirm(confirmed);
  };
  const cancel = () => answer(false);
  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose: cancel });

  if (!pending) return null;
  const { spec } = pending;
  const danger = spec.tone === "danger";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={strict ? undefined : cancel}>
      {/* A sibling of the panel, so the two can leave with different motion. */}
      <div ref={backdropRef} aria-hidden="true" className="drawer-backdrop absolute inset-0" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={spec.title}
        data-testid="safety-confirm-dialog"
        data-mobile="center"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-[calc(100dvh-32px)] w-full max-w-[440px] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b py-2.5 pl-5 pr-3"
          style={{ borderColor: "var(--divider)" }}
        >
          <h2 className="heading-section m-0 flex items-center gap-2" style={{ fontSize: 15 }}>
            {danger && (
              <Warning
                size={16}
                weight="fill"
                aria-hidden="true"
                className="shrink-0"
                style={{ color: "var(--status-danger)" }}
              />
            )}
            {spec.title}
          </h2>
          <button
            type="button"
            onClick={cancel}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={t(locale, "app.close")}
          >
            <X size={15} weight="regular" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-[13px] leading-relaxed">
          <p className="m-0" style={{ color: "var(--ink-secondary)" }}>
            {spec.body}
          </p>
          {spec.details && spec.details.length > 0 && (
            <ul
              className="m-0 list-none space-y-1 border p-3 text-[12.5px]"
              style={{
                borderColor: "var(--border-subtle)",
                borderRadius: "var(--radius-sm)",
                background: "var(--surface-subtle)",
                color: "var(--ink-secondary)",
              }}
            >
              {spec.details.map((line) => (
                <li key={line} className="tabular">
                  {line}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div
          className="thumb-dock flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-3"
          style={{ borderColor: "var(--divider)" }}
        >
          <button
            type="button"
            onClick={cancel}
            className="btn-secondary"
            data-testid="safety-confirm-cancel"
          >
            {spec.cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => answer(true)}
            className="btn-primary"
            data-testid="safety-confirm-ok"
            style={
              danger
                ? {
                    background: "var(--status-danger)",
                    borderColor: "var(--status-danger)",
                    color: "var(--accent-ink)",
                  }
                : undefined
            }
          >
            {spec.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
