import { useId } from "react";
import type { StarHealthSummary } from "@asterism/core";
import type { Translate } from "./model";

interface HealthSummaryProps {
  tr: Translate;
  health: StarHealthSummary;
  /** Repositories without a push for a year; archived ones are not counted again. */
  stale: number;
  archived: number;
  disabled: boolean;
  onOrganize: () => void;
}

/** A 4px split of the library and the one thing to do about it; the score waits in a tooltip. */
export function HealthSummary({
  tr,
  health,
  stale,
  archived,
  disabled,
  onOrganize,
}: HealthSummaryProps) {
  const tooltipId = useId();
  const { deprecated, unorganized } = health.counts;
  const segments = [
    {
      key: "healthy",
      count: Math.max(0, health.total - stale - archived),
      color: "var(--status-ok)",
      label: "library.health.healthyCount",
    },
    { key: "stale", count: stale, color: "var(--status-warn)", label: "library.health.staleCount" },
    {
      key: "archived",
      count: archived,
      color: "var(--status-danger)",
      label: "library.health.archivedCount",
    },
  ] as const;

  return (
    <div data-testid="library-health" className="library-health">
      <div
        role="img"
        aria-label={segments.map(({ label, count }) => tr(label, { count })).join(", ")}
        className="library-health-bar"
      >
        {segments.map(
          ({ key, count, color }) =>
            count > 0 && (
              <span key={key} data-segment={key} style={{ flexGrow: count, background: color }} />
            ),
        )}
      </div>
      {unorganized > 0 ? (
        <button
          type="button"
          disabled={disabled}
          aria-describedby={tooltipId}
          onClick={onOrganize}
          className="library-health-action"
        >
          {tr("library.health.organizeAction", { count: unorganized })}
        </button>
      ) : (
        <p className="m-0 text-[12px] leading-[1.45] text-[var(--ink-muted)]">
          {tr("library.health.allOrganized")}
        </p>
      )}
      <div id={tooltipId} role="tooltip" className="library-health-tooltip">
        <strong className="block font-medium text-[var(--ink)]">
          {tr("library.health.score", { score: health.healthScore, grade: health.grade })}
        </strong>
        {segments.map(({ key, label, count }) => (
          <span key={key} className="block">
            {tr(label, { count })}
          </span>
        ))}
        <span className="block">{tr("library.health.deprecatedCount", { count: deprecated })}</span>
      </div>
    </div>
  );
}
