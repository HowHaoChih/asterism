import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import type { Translate } from "./model";

interface LibraryDialogProps {
  tr: Translate;
  title: string;
  testId: string;
  maxWidth: number;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

/** Modal frame. Rendered into the body, because everything inside the page becomes inert. */
export function LibraryDialog({
  tr,
  title,
  testId,
  maxWidth,
  onClose,
  footer,
  children,
}: LibraryDialogProps) {
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        tabIndex={-1}
        className="dialog-surface flex max-h-[calc(100dvh-32px)] w-full flex-col overflow-hidden"
        style={{ maxWidth }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-5 pr-3">
          <h2 className="heading-section m-0 min-w-0 truncate" style={{ fontSize: 15 }}>
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={tr("app.close")}
          >
            <X size={15} weight="regular" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-[13px]">{children}</div>
        {footer && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
