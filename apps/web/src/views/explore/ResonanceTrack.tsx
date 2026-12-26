import type { SupportedLocale } from "@asterism/core";
import { UserAvatar } from "../../components/UserAvatar";
import { t } from "../../i18n";
import { formatRelativeTime } from "../../lib/format";
import { formatResonanceSpan } from "./explainSignal";

const MS_PER_DAY = 86_400_000;

export interface TrackStar {
  login: string;
  starredAt: string;
}

/** The time domain of a track: the 90 day window, or 180 days when every star counts. */
export function trackDays(sinceDays: number | null): 90 | 180 {
  return sinceDays === null ? 180 : 90;
}

/**
 * Where a star sits between the left end (`days` ago, 0) and today (1). Older stars stick to
 * the left end. A date that cannot be read has no position.
 */
export function trackPosition(starredAt: string, days: number, now: number): number | null {
  const at = Date.parse(starredAt);
  if (!Number.isFinite(at)) return null;
  return Math.min(1, Math.max(0, 1 - (now - at) / (days * MS_PER_DAY)));
}

/** Keeps neighbours at least `gap` apart inside 0..1. Expects ascending positions. */
export function spreadPositions(positions: readonly number[], gap: number): number[] {
  const out = [...positions];
  const last = out.length - 1;
  if (last < 1) return out;
  const step = Math.min(gap, 1 / last);
  for (let i = last - 1; i >= 0; i -= 1) out[i] = Math.min(out[i], out[i + 1] - step);
  out[0] = Math.max(0, out[0]);
  for (let i = 1; i <= last; i += 1) out[i] = Math.max(out[i], out[i - 1] + step);
  return out;
}

interface PlacedStar extends TrackStar {
  at: number;
}

/** Oldest first, so the newest star is drawn on top. */
function placeStars(stars: readonly TrackStar[], days: number): PlacedStar[] {
  const now = Date.now();
  return stars
    .flatMap((star) => {
      const at = trackPosition(star.starredAt, days, now);
      return at === null ? [] : [{ ...star, at }];
    })
    .sort((a, b) => Date.parse(a.starredAt) - Date.parse(b.starredAt));
}

function describeTrack(locale: SupportedLocale, placed: readonly PlacedStar[]): string {
  const newest = placed[placed.length - 1];
  const when = formatRelativeTime(newest.starredAt, locale);
  if (placed.length === 1) return t(locale, "explore.track.one", { when });
  return t(locale, "explore.track.many", {
    count: placed.length,
    span: formatResonanceSpan(locale, placed[0].starredAt, newest.starredAt),
    when,
  });
}

const HEIGHT = 16;
const INSET_PERCENT = (3 / 72) * 100;
const AXIS_Y = 8.5;
const percent = (value: number) => `${Number((value * 100).toFixed(2))}%`;

/** One dot per star on a fixed time axis: closer dots agree more, dots further right are newer. */
export function ResonanceTrack({
  locale,
  stars,
  days,
}: {
  locale: SupportedLocale;
  stars: readonly TrackStar[];
  days: number;
}) {
  const placed = placeStars(stars, days);
  if (placed.length === 0) return null;
  const label = describeTrack(locale, placed);
  const positions = placed.map(({ at }) => INSET_PERCENT + at * (100 - 2 * INSET_PERCENT));
  const arcs = positions
    .slice(1)
    .map((end, i) => {
      const start = positions[i];
      const gap = end - start;
      if (gap === 0) return "";
      const controlY = AXIS_Y - Math.min(8, gap / 2);
      return `M${start} ${AXIS_Y}Q${start + gap / 2} ${controlY} ${end} ${AXIS_Y}`;
    })
    .join("");
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="resonance-track"
      width={72}
      height={HEIGHT}
      className="block shrink-0 min-[1680px]:w-[120px]"
    >
      <title>{label}</title>
      <svg viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">
        <path
          d={`M0.7 ${AXIS_Y}H99.3M0.7 ${AXIS_Y - 1.5}v3M99.3 ${AXIS_Y - 1.5}v3${arcs}`}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {placed.map((star, i) => {
        const newest = i === placed.length - 1;
        return (
          <circle
            key={star.login}
            cx={`${positions[i]}%`}
            cy={AXIS_Y}
            r={newest ? 2.5 : 2}
            fill={newest ? "var(--starlight)" : "var(--ink-secondary)"}
          />
        );
      })}
    </svg>
  );
}

/** Closest that two 24px pictures may stand, as a share of the drawer's track width. */
const PICTURE_GAP = 0.055;

/**
 * The same track at reading size, with pictures. Crowded pictures step aside, but a line
 * always leads from each one to the true date on the axis.
 */
export function ResonanceTimeline({
  locale,
  stars,
  avatarUrlFor,
}: {
  locale: SupportedLocale;
  stars: readonly TrackStar[];
  avatarUrlFor: (login: string) => string | undefined;
}) {
  const recent = placeStars(stars, 90);
  const days = recent.some((star) => star.at === 0) ? 180 : 90;
  const placed = days === 90 ? recent : placeStars(stars, days);
  if (placed.length === 0) return null;
  const pictures = spreadPositions(
    placed.map((star) => star.at),
    PICTURE_GAP,
  );
  const clamped = placed[0].at === 0;
  return (
    <div data-testid="resonance-timeline">
      <div role="img" aria-label={describeTrack(locale, placed)} className="relative h-11 px-3">
        <div className="relative h-full">
          <svg aria-hidden="true" width="100%" height={44} className="absolute inset-0 overflow-visible">
            <g stroke="var(--border-strong)">
              <line x1="0%" y1={38.5} x2="100%" y2={38.5} />
              <line x1="0%" y1={36} x2="0%" y2={41} />
              <line x1="100%" y1={36} x2="100%" y2={41} />
              {placed.map((star, i) => (
                <line
                  key={star.login}
                  x1={percent(pictures[i])}
                  y1={24}
                  x2={percent(star.at)}
                  y2={38.5}
                />
              ))}
            </g>
            {placed.map((star, i) => {
              const newest = i === placed.length - 1;
              return (
                <circle
                  key={star.login}
                  cx={percent(star.at)}
                  cy={38.5}
                  r={newest ? 3 : 2.5}
                  fill={newest ? "var(--starlight)" : "var(--ink-secondary)"}
                />
              );
            })}
          </svg>
          {placed.map((star, i) => (
            <span
              key={star.login}
              title={`@${star.login} · ${star.starredAt.slice(0, 10)}`}
              className="absolute top-0 -translate-x-1/2"
              style={{ left: percent(pictures[i]) }}
            >
              <UserAvatar
                login={star.login}
                avatarUrl={avatarUrlFor(star.login)}
                size={24}
                className="ring-[1.5px] ring-[var(--surface)]"
              />
            </span>
          ))}
        </div>
      </div>
      <div
        aria-hidden="true"
        className="tabular mt-1 flex justify-between px-3 text-[11px] leading-[1.4]"
        style={{ color: "var(--ink-muted)" }}
      >
        <span>{t(locale, "drawer.track.start", { days: clamped ? `${days}+` : days })}</span>
        <span>{t(locale, "drawer.track.end")}</span>
      </div>
    </div>
  );
}
