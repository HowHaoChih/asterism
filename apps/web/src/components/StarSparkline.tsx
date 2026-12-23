import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ClockCounterClockwise, Star } from "@phosphor-icons/react";
import {
  buildSparklineGeometry,
  computeStarTrajectory,
  type StarHistoryPoint,
  type SupportedLocale,
} from "@asterism/core";
import { t } from "../i18n";

const WIDTH = 88;
const HEIGHT = 22;

export interface StarSparklineProps {
  locale: SupportedLocale;
  /** Recorded observations in ascending date order. */
  points: readonly StarHistoryPoint[] | undefined;
  /** Epoch milliseconds; defaults to the current time. */
  now?: number;
}

/**
 * Star growth drawn from recorded daily counts only. A repo without enough observations has no
 * curve, never an estimated one: two that differ are stated as a badge, fewer render nothing.
 * The pointer or the arrow keys read out single days of the curve.
 */
export function StarSparkline({ locale, points = [], now = Date.now() }: StarSparklineProps) {
  const gradientId = `spark${useId().replace(/\W/g, "")}`;
  const [picked, setPicked] = useState<number | null>(null);
  // Points dated after today (a clock that ran ahead) are left out of the rates by core;
  // the curve has to describe the same observations.
  const today = new Date(now).toISOString().slice(0, 10);
  const observed = points.filter((point) => point.d <= today);
  const geometry = buildSparklineGeometry(observed, { width: WIDTH, height: HEIGHT });
  const trajectory = computeStarTrajectory(observed, { now });
  const hasCurve = geometry !== null && trajectory.hasEnoughData;
  if (!hasCurve && (trajectory.pointCount !== 2 || trajectory.deltaTotal === 0)) return null;

  const signed = new Intl.NumberFormat(locale, {
    signDisplay: "exceptZero",
    maximumFractionDigits: 1,
  });
  const first = observed[0];
  const last = observed.length - 1;
  const label = t(locale, "sparkline.aria", {
    from: first.d,
    to: observed[last].d,
    count: trajectory.pointCount,
    delta: signed.format(trajectory.deltaTotal),
    rate: signed.format(trajectory.ratePerDay),
  });

  if (!hasCurve) {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        data-testid="star-history-badge"
        className="badge-subtle"
      >
        <ClockCounterClockwise size={12} weight="regular" aria-hidden="true" />
        {signed.format(trajectory.deltaTotal)} · {first.d} – {observed[last].d}
      </span>
    );
  }

  const hot = trajectory.direction === "surging" || trajectory.isAccelerating;
  const color = hot ? "var(--starlight)" : "var(--ink-secondary)";
  const number = new Intl.NumberFormat(locale);
  const coords = geometry.polyline.split(" ").map((pair) => {
    const [x, y] = pair.split(",").map(Number);
    return { x, y };
  });
  // The drawer can move on to a repo with a shorter history while a day is picked.
  const index = picked !== null && picked <= last ? picked : null;
  const shown = observed[index ?? last];
  const delta = signed.format(shown.s - first.s);
  const at = index === null ? undefined : coords[index];

  const pickNearest = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / (box.width || WIDTH)) * WIDTH;
    let nearest = 0;
    coords.forEach((point, i) => {
      if (Math.abs(point.x - x) < Math.abs(coords[nearest].x - x)) nearest = i;
    });
    setPicked(nearest);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const from = index ?? last;
    let next: number | null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, from - 1);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(last, from + 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    // The first Escape puts the readout away, the next one closes the drawer.
    else if (event.key === "Escape" && index !== null) next = null;
    else return;
    event.preventDefault();
    event.stopPropagation();
    setPicked(next);
  };

  return (
    <span data-testid="star-sparkline" className="inline-flex items-center gap-1.5">
      <span
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={observed.length}
        aria-valuenow={(index ?? last) + 1}
        aria-valuetext={`${shown.d}, ${t(locale, "library.export.field.stars", {
          value: number.format(shown.s),
        })}, ${delta}`}
        data-testid="star-sparkline-days"
        // Taller than the curve, so that a finger can hit it; the row keeps its height.
        className="relative -my-1.5 block shrink-0 cursor-crosshair touch-pan-y rounded-[var(--radius-xs)] py-1.5"
        onPointerDown={pickNearest}
        onPointerMove={pickNearest}
        onPointerLeave={() => setPicked(null)}
        onPointerCancel={() => setPicked(null)}
        onKeyDown={onKeyDown}
        onBlur={() => setPicked(null)}
      >
        <svg
          role="img"
          aria-label={label}
          width={WIDTH}
          height={HEIGHT}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block shrink-0 overflow-visible"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: color, stopOpacity: 0.08 }} />
              <stop offset="1" style={{ stopColor: color, stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <path d={geometry.areaPath} fill={`url(#${gradientId})`} />
          {at && (
            <line
              x1={at.x}
              x2={at.x}
              y1={0}
              y2={HEIGHT}
              stroke="var(--border-strong)"
              strokeWidth={1}
            />
          )}
          <polyline
            points={geometry.polyline}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx={geometry.lastPoint.x} cy={geometry.lastPoint.y} r={2.5} fill={color} />
          {at && (
            <circle
              data-testid="star-sparkline-point"
              cx={at.x}
              cy={at.y}
              r={3.5}
              fill={color}
              stroke="var(--surface-elevated)"
              strokeWidth={1.5}
            />
          )}
        </svg>
        {at && (
          // The slider already says the same in its value text.
          <span
            aria-hidden="true"
            data-testid="star-sparkline-readout"
            className="tabular pointer-events-none absolute bottom-full left-0 z-10 mb-1 inline-flex items-center gap-2 whitespace-nowrap rounded-[var(--radius-sm)] bg-[var(--surface-elevated)] px-2 py-1 text-[12px] leading-[1.4] text-[var(--ink-secondary)] shadow-[var(--shadow-card)]"
          >
            <span>{shown.d}</span>
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]">
              <Star size={11} weight="regular" />
              {number.format(shown.s)}
            </span>
            <span>{delta}</span>
          </span>
        )}
      </span>
      {trajectory.recent7dRate !== undefined && (
        <span
          data-testid="star-sparkline-rate"
          style={{ color: hot ? "var(--starlight-ink)" : undefined }}
        >
          {t(locale, "sparkline.rate7d", { rate: signed.format(trajectory.recent7dRate) })}
        </span>
      )}
    </span>
  );
}
