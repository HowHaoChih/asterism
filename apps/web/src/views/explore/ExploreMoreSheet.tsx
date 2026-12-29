import { useState, type ReactNode } from "react";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Article,
  ListChecks,
  type Icon,
} from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import {
  ListDensityToggle,
  translateListDensity,
  type ListDensity,
} from "../../components/ListDensityToggle";
import { t } from "../../i18n";
import { ExploreSheet } from "./ExploreSheet";
import { EXPLORE_MOBILE_COPY } from "./mobileCopy";

interface ExploreMoreSheetProps {
  locale: SupportedLocale;
  onClose: () => void;
  onUndo: () => false | Promise<string | undefined>;
  /** Missing while the list is empty. */
  onSelect?: () => void;
  summary?: { label: string; disabled: boolean; onStart: () => void };
  /** Trending only. */
  refresh?: { busy: boolean; onStart: () => void };
  density?: ListDensity;
  onDensityChange?: (density: ListDensity) => void;
  /** The tools that stand above the list on a wide page. */
  tools?: ReactNode;
}

function ActionRow({
  icon: RowIcon,
  label,
  note,
  disabled,
  testId,
  onClick,
}: {
  icon: Icon;
  label: string;
  note?: string;
  disabled?: boolean;
  testId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="explore-sheet-row"
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
    >
      <RowIcon size={20} aria-hidden="true" />
      <span className="flex-1">{label}</span>
      <span role="status" className="explore-sheet-note">
        {note}
      </span>
    </button>
  );
}

/** Everything of the phone layout that is not needed for every card. */
export function ExploreMoreSheet({
  locale,
  onClose,
  onUndo,
  onSelect,
  summary,
  refresh,
  density,
  onDensityChange,
  tools,
}: ExploreMoreSheetProps) {
  const copy = EXPLORE_MOBILE_COPY[locale];
  const [nothingToUndo, setNothingToUndo] = useState(false);
  return (
    <ExploreSheet
      title={copy.more}
      closeLabel={copy.close}
      testId="explore-more-sheet"
      onClose={onClose}
      tall={Boolean(tools)}
    >
      <ActionRow
        icon={ArrowCounterClockwise}
        label={copy.undo}
        note={nothingToUndo ? copy.nothingToUndo : undefined}
        testId="explore-undo-last"
        onClick={() => {
          const request = onUndo();
          if (!request) setNothingToUndo(true);
          else void request.then((repo) => { if (repo) onClose(); });
        }}
      />
      {onSelect && <ActionRow icon={ListChecks} label={copy.select} onClick={onSelect} />}
      {summary && (
        <ActionRow
          icon={Article}
          label={summary.label}
          disabled={summary.disabled}
          onClick={summary.onStart}
        />
      )}
      {refresh && (
        <ActionRow
          icon={ArrowsClockwise}
          label={t(locale, refresh.busy ? "explore.trending.refreshing" : "explore.trending.refresh")}
          disabled={refresh.busy}
          onClick={refresh.onStart}
        />
      )}
      {density && onDensityChange && (
        <div className="explore-sheet-group">
          <span aria-hidden="true" className="explore-sheet-label">
            {translateListDensity(locale, "toggle.groupLabel")}
          </span>
          <ListDensityToggle value={density} onChange={onDensityChange} locale={locale} />
        </div>
      )}
      {tools && (
        <section aria-label={copy.tools} className="explore-sheet-group">
          <h3 className="explore-sheet-label">{copy.tools}</h3>
          {tools}
        </section>
      )}
    </ExploreSheet>
  );
}
