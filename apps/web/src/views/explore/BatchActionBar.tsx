import { useLayoutEffect } from "react";
import { BookmarkSimple, ListChecks, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";
import { MAX_UNDO_STACK } from "../../store/useAsterism";

interface BatchActionBarProps {
  locale: SupportedLocale;
  count: number;
  onKeep: () => void;
  onSkip: () => void;
  onSelectAll: () => void;
  onClear: () => void;
}

const OFFSET_PROPERTY = "--batch-bar-offset";

export function BatchActionBar({
  locale,
  count,
  onKeep,
  onSkip,
  onSelectAll,
  onClear,
}: BatchActionBarProps) {
  // Lifts the toast above the bar while it is on screen.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(OFFSET_PROPERTY, "56px");
    return () => {
      root.style.removeProperty(OFFSET_PROPERTY);
    };
  }, []);

  const selectAllLabel = t(locale, "explore.batch.selectAll");
  const clearLabel = t(locale, "explore.batch.clear");

  return (
    <div
      role="toolbar"
      aria-label={t(locale, "explore.batch.barAria")}
      data-testid="batch-action-bar"
      className="fixed bottom-5 left-1/2 z-40 flex h-11 w-max max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 rounded-[var(--radius-lg)] px-1.5 md:left-[calc(50%+112px)]"
      style={{ background: "var(--surface-elevated)", boxShadow: "var(--shadow-toast)" }}
    >
      <span
        className="tabular whitespace-nowrap px-2.5 text-[13px] font-[550]"
        style={{ color: "var(--ink)" }}
        role="status"
      >
        {t(locale, "explore.batch.selected", { count })}
        {count > MAX_UNDO_STACK && (
          <span
            className="ml-2 hidden text-[12px] font-normal sm:inline"
            style={{ color: "var(--status-warn)" }}
          >
            {t(locale, "explore.batch.undoLimit", { max: MAX_UNDO_STACK })}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className="mr-1 h-5 w-px shrink-0"
        style={{ background: "var(--border)" }}
      />
      <button type="button" onClick={onKeep} disabled={count === 0} className="btn-primary h-[30px] shrink-0">
        <BookmarkSimple size={14} weight="regular" />
        {t(locale, "explore.batch.keep")}
      </button>
      <button type="button" onClick={onSkip} disabled={count === 0} className="btn-ghost h-[30px] shrink-0">
        {t(locale, "explore.batch.skip")}
      </button>
      <button
        type="button"
        onClick={onSelectAll}
        className="btn-ghost h-[30px] shrink-0"
        aria-label={selectAllLabel}
        title={selectAllLabel}
      >
        <ListChecks size={15} weight="regular" />
        <span className="hidden sm:inline">{selectAllLabel}</span>
      </button>
      <button
        type="button"
        onClick={onClear}
        className="btn-ghost h-[30px] w-[30px] shrink-0"
        style={{ padding: 0 }}
        aria-label={clearLabel}
        title={clearLabel}
        aria-keyshortcuts="Escape"
      >
        <X size={15} weight="regular" />
      </button>
    </div>
  );
}
