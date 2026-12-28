import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useDialogFocus } from "../../hooks/useDialogFocus";

interface ExploreSheetProps {
  title: string;
  closeLabel: string;
  testId: string;
  onClose: () => void;
  /** One height whatever is folded out, so nothing moves under the finger. */
  tall?: boolean;
  /** Stays in reach of the thumb while the content scrolls. */
  footer?: ReactNode;
  children: ReactNode;
}

/** A sheet at the bottom edge. The scrim, the cross, Escape and "back" all close it. */
export function ExploreSheet({ title, closeLabel, testId, onClose, tall, footer, children }: ExploreSheetProps) {
  const titleId = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  return createPortal(
    <div className="explore-sheet-frame fixed inset-0 z-50 flex items-end justify-center">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
        data-tall={tall || undefined}
        className="dialog-surface explore-sheet"
      >
        <div className="explore-sheet-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn-ghost" aria-label={closeLabel} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="explore-sheet-body">{children}</div>
        {footer && <div className="explore-sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
