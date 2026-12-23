import {
  memo,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { SupportedLocale } from "@asterism/core";
import { buildTasteTimeline, type TasteMonth, type TasteTimelineInput } from "./constellationLayout";
import { findRise } from "./timelineBands";

const HEIGHT = 176;
const PAD = { top: 14, right: 10, bottom: 26, left: 30 };
const BASELINE = HEIGHT - PAD.bottom;
const PLOT_HEIGHT = BASELINE - PAD.top;
/** Used until the card has been measured. */
const DEFAULT_WIDTH = 640;
const TOP_TOPICS = 3;
/** Below this width three topic names would all be cut short, so the readout shows two. */
const NARROW = 400;

interface ChartCopy {
  name: string;
  starred: string;
  kept: string;
  topTopics: string;
  noTopics: string;
  quiet: string;
  repos: (n: number) => string;
  rise: (gain: number) => string;
  empty: string;
}

const COPY: Record<SupportedLocale, ChartCopy> = {
  "zh-TW": {
    name: "每月收錄與星標數量",
    starred: "星標",
    kept: "收錄",
    topTopics: "最活躍主題",
    noTopics: "沒有主題標籤",
    quiet: "無新增",
    repos: (n) => `${n} 個專案`,
    rise: (n) => `較上月 +${n}`,
    empty: "還沒有可繪製的月份",
  },
  "zh-CN": {
    name: "每月收录与星标数量",
    starred: "星标",
    kept: "收录",
    topTopics: "最活跃主题",
    noTopics: "没有主题标签",
    quiet: "无新增",
    repos: (n) => `${n} 个项目`,
    rise: (n) => `较上月 +${n}`,
    empty: "还没有可绘制的月份",
  },
  en: {
    name: "Repos kept and starred per month",
    starred: "Starred",
    kept: "Kept",
    topTopics: "Top topics",
    noTopics: "No topic labels",
    quiet: "Nothing new",
    repos: (n) => `${n} ${n === 1 ? "repo" : "repos"}`,
    rise: (n) => `+${n} on last month`,
    empty: "No months to chart yet",
  },
  ja: {
    name: "月ごとの保存・スター数",
    starred: "スター",
    kept: "保存",
    topTopics: "主なトピック",
    noTopics: "トピックなし",
    quiet: "追加なし",
    repos: (n) => `${n} 件`,
    rise: (n) => `前月比 +${n}`,
    empty: "グラフにできる月がまだありません",
  },
  ko: {
    name: "월별 보관 및 스타 수",
    starred: "스타",
    kept: "보관",
    topTopics: "주요 주제",
    noTopics: "주제 없음",
    quiet: "추가 없음",
    repos: (n) => `${n}개`,
    rise: (n) => `지난달보다 +${n}`,
    empty: "아직 표시할 달이 없습니다",
  },
};

export interface TastePeriod extends TasteMonth {
  /** Part of `total` that was kept before (or without) being starred; the others were starred. */
  kept: number;
}

/** The months of the taste timeline, with each total divided into kept and starred. */
export function buildTastePeriods(input: TasteTimelineInput): TastePeriod[] {
  // One clock for both passes, so that they cannot end up in different months.
  const shared = { ...input, now: input.now ?? new Date() };
  const key = (name: string) => name.trim().toLowerCase();
  const me = key(input.me ?? "");
  const starredAt = new Map<string, number>();
  if (me) {
    for (const event of input.events) {
      const at = Date.parse(event.starredAt);
      if (key(event.login) !== me || !Number.isFinite(at)) continue;
      starredAt.set(key(event.repo), Math.min(at, starredAt.get(key(event.repo)) ?? Infinity));
    }
  }
  // The timeline counts a repository once, when it was first seen. Do the same for its origin.
  const keptFirst = Object.fromEntries(
    Object.entries(input.decisions).filter(
      ([, { repo, decidedAt }]) => Date.parse(decidedAt) <= (starredAt.get(key(repo)) ?? Infinity),
    ),
  );
  const kept = buildTasteTimeline({ ...shared, decisions: keptFirst, events: [] }).months;
  return buildTasteTimeline(shared).months.map((month, i) => ({ ...month, kept: kept[i].total }));
}

const countOf = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

/** Whole-number gridlines from 0 to at least `max`: three steps at most. */
export function axisTicks(max: number): number[] {
  const top = Math.max(1, countOf(max));
  let step = 1;
  for (let unit = 1; step * 3 < top; unit *= 10) {
    step = [1, 2, 5, 10].map((n) => n * unit).find((n) => n * 3 >= top) ?? step;
  }
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, i) => i * step);
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A curve through evenly spaced points that never leaves the range of its neighbours (monotone
 * cubic), so it cannot dip below zero between two months. Fewer than two points have no curve.
 */
export function trendPath(points: readonly { x: number; y: number }[]): string {
  if (points.length < 2) return "";
  const slopes = points.slice(1).map((p, i) => (p.y - points[i].y) / (p.x - points[i].x));
  const tangents = points.map((_, i) => {
    const before = slopes[i - 1];
    const after = slopes[i];
    if (before === undefined || after === undefined) return before ?? after;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  return points
    .map(({ x, y }, i) => {
      if (i === 0) return `M${round(x)} ${round(y)}`;
      const from = points[i - 1];
      const third = (x - from.x) / 3;
      return `C${[
        from.x + third,
        from.y + tangents[i - 1] * third,
        x - third,
        y - tangents[i] * third,
        x,
        y,
      ]
        .map(round)
        .join(" ")}`;
    })
    .join("");
}

export interface TasteTimelineChartProps {
  locale: SupportedLocale;
  /** Oldest first. */
  periods: readonly TastePeriod[];
  className?: string;
}

function TasteTimelineChartInner({ locale, periods, className = "" }: TasteTimelineChartProps) {
  const copy = COPY[locale] ?? COPY.en;
  const gradientId = `tt${useId().replace(/\W/g, "")}`;
  const plotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  /** The month on the readout. It outlives the hover, as the card of the star chart does. */
  const [picked, setPicked] = useState<string | null>(null);
  const isEmpty = !periods.some((p) => countOf(p.total) > 0);

  // One SVG unit is one pixel, so text and strokes keep their size at every width.
  useLayoutEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const measure = () => setWidth(plot.clientWidth || DEFAULT_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(plot);
    return () => observer.disconnect();
  }, [isEmpty]);

  const formats = useMemo(() => {
    const options = { month: "short", timeZone: "UTC" } as const;
    const short = new Intl.DateTimeFormat(locale, options);
    const long = new Intl.DateTimeFormat(locale, { ...options, year: "numeric" });
    const write = (format: Intl.DateTimeFormat) => (month: string) => {
      const date = new Date(`${month}-01T00:00:00Z`);
      return Number.isNaN(date.getTime()) ? month : format.format(date);
    };
    return { short: write(short), long: write(long) };
  }, [locale]);
  const rise = useMemo(() => findRise(periods, "topics"), [periods]);

  if (isEmpty) {
    return (
      <div
        className={`card-surface px-6 py-8 text-center ${className}`}
        data-testid="taste-chart-empty"
      >
        <svg width="120" height="28" viewBox="0 0 120 28" aria-hidden="true" className="mx-auto block">
          <path d="M0 20H120" stroke="var(--border-strong)" strokeDasharray="2 4" />
          <circle cx="60" cy="20" r="3.5" fill="var(--surface)" stroke="var(--ink-faint)" />
        </svg>
        <p className="mt-2 mb-0 text-[13px]" style={{ color: "var(--ink-muted)" }}>
          {copy.empty}
        </p>
      </div>
    );
  }

  const ticks = axisTicks(Math.max(...periods.map((p) => countOf(p.total))));
  const yOf = (count: number) => BASELINE - (count / ticks[ticks.length - 1]) * PLOT_HEIGHT;
  const slot = Math.max(1, width - PAD.left - PAD.right) / periods.length;
  const bar = Math.min(18, slot * 0.3);
  const marks = periods.map((period, i) => {
    const total = countOf(period.total);
    return {
      ...period,
      total,
      kept: Math.min(total, countOf(period.kept)),
      x: PAD.left + (i + 0.5) * slot,
      y: yOf(total),
    };
  });
  const last = marks.length - 1;
  const curve = trendPath(marks);
  const found = marks.findIndex((m) => m.month === picked);
  const index = found < 0 ? last : found;
  const shown = marks[index];
  const topics = shown.topics
    .filter((s) => s.label !== null)
    .sort((a, b) => b.count - a.count)
    .slice(0, TOP_TOPICS);
  const isRising = (label: string | null) => rise?.month === shown.month && rise.label === label;
  const starred = shown.total - shown.kept;
  const date = formats.long(shown.month);

  const valueText =
    shown.total === 0
      ? `${date}, ${copy.quiet}`
      : [
          date,
          copy.repos(shown.total),
          `${copy.starred} ${starred}`,
          `${copy.kept} ${shown.kept}`,
          topics.length > 0
            ? `${copy.topTopics}: ${topics
                .map((s) => `${s.label} ${s.count}${isRising(s.label) && rise ? ` (${copy.rise(rise.gain)})` : ""}`)
                .join(", ")}`
            : copy.noTopics,
        ].join(", ");
  const range = [...new Set([marks[0], marks[last]].map((m) => formats.long(m.month)))].join(" – ");
  const summary = `${copy.name}, ${range}, ${copy.repos(marks.reduce((sum, m) => sum + m.total, 0))}`;

  const pickAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / (box.width || width)) * width;
    const at = Math.floor((x - PAD.left) / slot);
    setPicked(marks[Math.min(last, Math.max(0, at))].month);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    let next: number;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, index - 1);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(last, index + 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    // Keep the app's global shortcuts out of it.
    event.stopPropagation();
    setPicked(marks[next].month);
  };

  return (
    <div
      // `tt-root` brings the ink scale of the timeline.
      className={`tt-root card-surface px-4 pt-3 pb-2 sm:px-5 ${className}`}
      data-testid="taste-chart"
    >
      {/* Two lines of a fixed height: no month can move the chart. The slider says the same. */}
      <div aria-hidden="true" data-testid="taste-chart-readout" className="h-11 overflow-hidden whitespace-nowrap text-[12px]">
        <div className="tabular flex h-[22px] items-center gap-x-3" style={{ color: "var(--ink-muted)" }}>
          <span className="text-[13px] font-medium" style={{ color: "var(--ink)" }}>{date}</span>
          <span>{shown.total === 0 ? copy.quiet : copy.repos(shown.total)}</span>
          <span className="ml-auto inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-[2px]"
              style={{ background: "var(--tt-rest)", boxShadow: "inset 0 0 0 1px var(--tt-1)" }}
            />
            {copy.starred} {starred}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: "var(--tt-0)" }} />
            {copy.kept} {shown.kept}
          </span>
        </div>
        <div className="flex h-[22px] items-center gap-x-3" style={{ color: "var(--ink-muted)" }}>
          {topics.length > 0 ? (
            <>
              <span className="shrink-0">{copy.topTopics}</span>
              {topics.slice(0, width < NARROW ? 2 : TOP_TOPICS).map((s) => (
                <span key={s.label} className="inline-flex min-w-0 items-center gap-1">
                  <span className="truncate" style={{ color: "var(--ink-secondary)" }}>{s.label}</span>
                  <span className="tabular shrink-0" style={{ color: isRising(s.label) ? "var(--starlight-ink)" : undefined }}>
                    {s.count}
                  </span>
                </span>
              ))}
            </>
          ) : (
            shown.total > 0 && copy.noTopics
          )}
        </div>
      </div>

      <div ref={plotRef} className="relative mt-2" style={{ height: HEIGHT }}>
        <svg
          role="img"
          aria-label={summary}
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          className="block"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--ink)", stopOpacity: 0.16 }} />
              <stop offset="1" style={{ stopColor: "var(--ink)", stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <g fontSize={11} fill="var(--ink-muted)" className="tabular">
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={yOf(tick)}
                  y2={yOf(tick)}
                  stroke={tick === 0 ? "var(--border-strong)" : "var(--divider)"}
                />
                <text x={PAD.left - 8} y={yOf(tick)} textAnchor="end" dominantBaseline="central">
                  {tick}
                </text>
              </g>
            ))}
            {marks.map((m, i) => (
              <text
                key={m.month}
                x={m.x}
                y={HEIGHT - 8}
                textAnchor="middle"
                fill={i === index ? "var(--ink)" : undefined}
                fontWeight={i === index ? 500 : undefined}
              >
                {formats.short(m.month)}
              </text>
            ))}
          </g>
          {curve && (
            <path
              data-testid="taste-chart-area"
              d={`${curve}L${round(marks[last].x)} ${BASELINE}L${round(marks[0].x)} ${BASELINE}Z`}
              fill={`url(#${gradientId})`}
            />
          )}
          <line
            data-testid="taste-chart-cursor"
            x1={0}
            x2={0}
            y1={PAD.top - 6}
            y2={Math.max(PAD.top - 6, round(shown.y))}
            stroke="var(--ink-faint)"
            strokeDasharray="2 3"
            className="motion-safe:transition-transform motion-safe:duration-150"
            style={{ transform: `translateX(${round(shown.x)}px)` }}
          />
          {marks.map((m, i) => {
            const keptTop = yOf(m.kept);
            // The gap between the two parts comes off the upper one.
            const starredHeight = keptTop - m.y - (m.kept > 0 ? 2 : 0);
            return (
              <g
                key={m.month}
                data-month={m.month}
                opacity={i === index ? 1 : 0.75}
                className="motion-safe:transition-opacity motion-safe:duration-150"
              >
                {m.kept > 0 && (
                  <rect
                    x={m.x - bar / 2}
                    y={keptTop}
                    width={bar}
                    height={BASELINE - keptTop}
                    rx={2}
                    fill="var(--tt-0)"
                  />
                )}
                {m.total > m.kept && starredHeight > 1 && (
                  <rect
                    x={m.x - bar / 2 + 0.5}
                    y={m.y + 0.5}
                    width={Math.max(0, bar - 1)}
                    height={starredHeight - 1}
                    rx={2}
                    fill="var(--tt-rest)"
                    stroke="var(--tt-1)"
                  />
                )}
              </g>
            );
          })}
          {curve && (
            <path
              data-testid="taste-chart-curve"
              d={curve}
              fill="none"
              stroke="var(--ink)"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {marks.map((m, i) => (
            <circle
              key={m.month}
              data-testid="taste-chart-point"
              data-active={i === index ? "" : undefined}
              cx={m.x}
              cy={m.y}
              r={i === index ? 5 : 3}
              // Amber means the same as in the rows above: the topic that grew the most.
              fill={rise?.month === m.month ? "var(--starlight)" : m.total > 0 ? "var(--ink)" : "var(--surface)"}
              stroke={m.total > 0 ? "var(--surface)" : "var(--ink-faint)"}
              strokeWidth={m.total > 0 ? 2 : 1}
            />
          ))}
        </svg>
        {/* Lies over the drawing instead of around it: a slider has no text of its own. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label={copy.name}
          aria-valuemin={1}
          aria-valuemax={marks.length}
          aria-valuenow={index + 1}
          aria-valuetext={valueText}
          data-testid="taste-chart-slider"
          className="absolute inset-0 cursor-crosshair touch-pan-y rounded-[var(--radius-xs)]"
          onPointerDown={pickAt}
          onPointerMove={pickAt}
          onKeyDown={onKeyDown}
        />
      </div>
    </div>
  );
}

/** Monthly activity as an instrument: bars, their trend, and a readout for one month at a time. */
export const TasteTimelineChart = memo(TasteTimelineChartInner);
