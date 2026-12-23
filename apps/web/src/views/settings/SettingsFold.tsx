import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { Translator } from "./types";

export interface FoldState {
  expanded: boolean;
  showSummary: boolean;
  canToggle: boolean;
  toggle: () => void;
  open: () => void;
  /** Called when focus enters the form. */
  hold: () => void;
  /** Ends the hold, e.g. after a successful check. */
  release: () => void;
}

/**
 * Collapses a section that needs nothing right now. It never closes over an unfinished setup, a draft or an
 * error, and nothing moves while the form is in use: a blur can commit the last missing value,
 * and a row appearing at that moment would slide the button away from the pointer.
 */
export function useFold(foldable: boolean, mustStayOpen: boolean): FoldState {
  const [opened, setOpened] = useState(false);
  const [heldSummary, setHeldSummary] = useState<boolean | null>(null);
  const expanded = !foldable || mustStayOpen || opened;

  return {
    expanded,
    showSummary: heldSummary ?? foldable,
    canToggle: foldable && !mustStayOpen,
    toggle: () => {
      setOpened(!expanded);
      setHeldSummary(null);
    },
    open: () => setOpened(true),
    hold: () => {
      setOpened(true);
      setHeldSummary((held) => held ?? foldable);
    },
    release: () => setHeldSummary(null),
  };
}

export function SettingsFold({
  tr,
  id,
  title,
  fold,
  summary,
  openLabel,
  children,
}: {
  tr: Translator;
  id: string;
  /** Section name, so two "Manage" buttons do not sound the same. */
  title: string;
  fold: FoldState;
  summary: ReactNode;
  /** Text of the button while closed; "Manage" by default. */
  openLabel?: string;
  children: ReactNode;
}) {
  const regionRef = useRef<HTMLDivElement | null>(null);
  const { expanded, showSummary, canToggle } = fold;
  const openRef = useRef(fold.open);
  openRef.current = fold.open;

  // React only knows a boolean `hidden`.
  useLayoutEffect(() => {
    if (expanded) regionRef.current?.removeAttribute("hidden");
    else regionRef.current?.setAttribute("hidden", "until-found");
  }, [expanded]);

  useEffect(() => {
    const region = regionRef.current;
    const reveal = () => openRef.current();
    region?.addEventListener("beforematch", reveal);
    return () => region?.removeEventListener("beforematch", reveal);
  }, []);

  const action = expanded ? tr("settings.fold.collapse") : (openLabel ?? tr("settings.fold.manage"));

  return (
    <div>
      {showSummary && (
        <div
          className="flex min-h-[60px] items-center gap-3 px-4 py-2.5"
          data-testid={`${id}-summary`}
        >
          {summary}
          {canToggle && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={id}
              aria-label={`${action} · ${title}`}
              data-testid={`${id}-toggle`}
              onClick={fold.toggle}
              className="btn-secondary ml-auto shrink-0"
              style={{ height: 32 }}
            >
              {action}
              <CaretDown
                size={12}
                aria-hidden
                className={`transition-transform motion-reduce:transition-none ${
                  expanded ? "rotate-180" : ""
                }`}
              />
            </button>
          )}
        </div>
      )}
      <div id={id} ref={regionRef} className="settings-fold" onFocusCapture={fold.hold}>
        <div
          className={`divide-y divide-[var(--divider)] ${
            showSummary ? "border-t border-[var(--divider)]" : ""
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
