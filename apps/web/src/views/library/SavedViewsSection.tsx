import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CaretDown, FunnelSimple, Plus, Sparkle, X } from "@phosphor-icons/react";
import type { SavedLibraryView, SuggestedSmartCollection, SupportedLocale } from "@asterism/core";
import type { StarManagerActions, Translate } from "./model";

export const STARTER_KITS_LABEL: Record<SupportedLocale, string> = {
  en: "Starter kits",
  "zh-TW": "檢視範本",
  "zh-CN": "视图模板",
  ja: "ビューのテンプレート",
  ko: "보기 템플릿",
};

export interface SavedViewsSectionProps {
  tr: Translate;
  locale: SupportedLocale;
  views: readonly SavedLibraryView[];
  /** Matching repositories per view id. */
  counts: Record<string, number>;
  activeId: string | undefined;
  suggestions: readonly SuggestedSmartCollection[];
  onSelect: (view: SavedLibraryView) => void;
  /** Omit in read-only mode; suggestions are then hidden. */
  onCreate?: StarManagerActions["createSavedLibraryView"];
  onDelete?: StarManagerActions["deleteSavedLibraryView"];
  /** Opens the view templates. */
  onOpenKits?: () => void;
}

/** Saved queries of the rail. Renders nothing while it has nothing to show or offer. */
export function SavedViewsSection({
  tr,
  locale,
  views,
  counts,
  activeId,
  suggestions,
  onSelect,
  onCreate,
  onDelete,
  onOpenKits,
}: SavedViewsSectionProps) {
  const [suggesting, setSuggesting] = useState(false);
  /** The last deleted view; its row offers the way back until something else is done here. */
  const [removed, setRemoved] = useState<{ view: SavedLibraryView; index: number } | null>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const suggestRef = useRef<HTMLButtonElement>(null);

  const offered = onCreate ? suggestions : [];
  if (views.length === 0 && offered.length === 0 && !removed && !onOpenKits) return null;

  const rows = views.map((view, index) => {
    const count = counts[view.id] ?? 0;
    return (
      <div key={view.id} className="library-rail-view">
        <button
          type="button"
          aria-pressed={view.id === activeId}
          data-testid={`library-view-${view.id}`}
          title={`${view.name}\n${view.query}`}
          onClick={() => {
            setRemoved(null);
            onSelect(view);
          }}
          className="library-rail-item"
        >
          <FunnelSimple size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
          <span
            className="no-shift-label min-w-0 max-w-[200px] overflow-hidden lg:flex-1"
            style={{ justifyItems: "start" }}
            data-label={view.name}
          >
            <span className="max-w-full truncate">{view.name}</span>
          </span>
          {/* Always there, so the delete button has a place of its own. */}
          <span className="library-rail-view-count tabular">{count > 0 && count}</span>
        </button>
        {onDelete && (
          <button
            type="button"
            aria-label={tr("library.savedViews.delete", { name: view.name })}
            title={tr("library.savedViews.delete", { name: view.name })}
            onClick={() => {
              const deleted = onDelete(view.id);
              if (deleted) setRemoved({ view: deleted, index });
            }}
            className="library-rail-view-delete"
          >
            <X size={11} weight="bold" />
          </button>
        )}
      </div>
    );
  });

  if (removed && onCreate) {
    const { name, query, icon, pinned } = removed.view;
    // Takes the place of the deleted row, so nothing below it moves.
    rows.splice(
      removed.index,
      0,
      <div key="removed" role="status" className="library-rail-removed">
        <span className="min-w-0 truncate" title={name}>
          {tr("library.savedViews.deleted", { name })}
        </span>
        <button
          type="button"
          autoFocus
          onClick={() => {
            const { created } = onCreate({ name, query, icon, pinned });
            if (!created) return;
            flushSync(() => setRemoved(null));
            sectionRef.current
              ?.querySelector<HTMLElement>(`[data-testid="library-view-${created.id}"]`)
              ?.focus({ preventScroll: true });
          }}
        >
          {tr("app.undo")}
        </button>
      </div>,
    );
  }

  return (
    <div ref={sectionRef} className="contents lg:mb-4 lg:block" data-testid="library-saved-views">
      {rows.length > 0 && (
        <h2 className="m-0 hidden px-2.5 pb-1 text-[11.5px] font-medium text-[var(--ink-muted)] lg:block">
          {tr("library.savedViews.title")}
        </h2>
      )}
      {rows}
      {offered.length > 0 && (
        <button
          ref={suggestRef}
          type="button"
          data-testid="library-view-suggestions"
          aria-expanded={suggesting}
          onClick={() => setSuggesting(!suggesting)}
          className="library-rail-item"
          style={{ color: "var(--ink-muted)" }}
        >
          {tr("library.savedViews.suggestions")}
          <CaretDown size={11} weight="bold" className={`library-caret ${suggesting ? "rotate-180" : ""}`} />
        </button>
      )}
      {suggesting &&
        offered.map(({ id, name, query, matchCount, sampleRepos }) => (
          <button
            key={id}
            type="button"
            data-testid={`library-${id}`}
            aria-label={tr("library.savedViews.add", { name, count: matchCount })}
            title={[name, query, ...sampleRepos].join("\n")}
            onClick={() => {
              setRemoved(null);
              onCreate?.({ name, query });
              // This button is about to go away.
              suggestRef.current?.focus({ preventScroll: true });
            }}
            className="library-rail-item"
            style={{ color: "var(--ink-muted)" }}
          >
            <Plus size={14} weight="regular" className="shrink-0" />
            <span className="min-w-0 max-w-[200px] truncate lg:flex-1">{name}</span>{" "}
            <span className="tabular text-[11.5px]">{matchCount}</span>
          </button>
        ))}
      {onOpenKits && (
        <button
          type="button"
          data-testid="library-view-kits"
          aria-haspopup="dialog"
          onClick={onOpenKits}
          className="library-rail-item"
          style={{ color: "var(--ink-muted)" }}
        >
          <Sparkle size={14} weight="regular" className="shrink-0" />
          {STARTER_KITS_LABEL[locale]}
        </button>
      )}
    </div>
  );
}
