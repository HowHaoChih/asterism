import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import type { Translate } from "./model";

interface LibrarySheetProps {
  tr: Translate;
  title: string;
  testId: string;
  onClose: () => void;
  /** Stays at the bottom while the content scrolls. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * A sheet from the bottom edge for phones. A dialog, so the system back button and Escape close
 * it, and it lies above the tab bar however long it is.
 */
export function LibrarySheet({ tr, title, testId, onClose, footer, children }: LibrarySheetProps) {
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  return createPortal(
    <div
      className="drawer-backdrop library-sheet-backdrop fixed inset-0 z-50 flex items-end justify-center"
      // A portal still bubbles through React: the row below must not take the tap.
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        tabIndex={-1}
        className="dialog-surface library-sheet"
      >
        <div className="library-sheet-head">
          <h2 className="heading-section m-0 min-w-0 truncate">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("app.close")}
            className="btn-ghost library-sheet-close"
          >
            <X size={16} weight="regular" aria-hidden="true" />
          </button>
        </div>
        <div className="library-sheet-body">{children}</div>
        {footer && <div className="library-sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
