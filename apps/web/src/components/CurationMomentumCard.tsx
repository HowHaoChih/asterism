import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

/**
 * CurationMomentumCard — 12-week open-source curation heatmap + momentum card.
 *
 * Zero external dependencies: pure React + inline SVG. All copy is built in for
 * zh-TW / zh-CN / en / ja / ko so this card never mutates the shared i18n table.
 */

export interface CurationActivityEvent {
  timestamp: string; // ISO date string
  kind?: "keep" | "star" | "skip" | "note";
}

export interface HeatmapDayCell {
  dateKey: string; // YYYY-MM-DD (UTC)
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  weekIndex: number; // 0..11
  dayOfWeek: number; // 0..6 (Sun..Sat)
}

export interface CurationMomentumSummary {
  cells: HeatmapDayCell[]; // exactly 84 days (12 weeks x 7 days)
  totalActions: number;
  activeDays: number;
  currentStreakDays: number;
  longestStreakDays: number;
  peakDay: { dateKey: string; count: number } | null;
  last7DaysCount: number;
}

export interface CurationMomentumCardProps {
  events: readonly CurationActivityEvent[];
  referenceDate?: Date | string;
  locale?: string;
  className?: string;
}

export type CurationLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const CURATION_LOCALE_FALLBACK: CurationLocale = "en";

const MS_PER_DAY = 86_400_000;
const DEFAULT_WEEKS = 12;

/* -------------------------------------------------------------------------- */
/* Pure computation                                                            */
/* -------------------------------------------------------------------------- */

function utcDayStart(value: Date | string | undefined | null): number | null {
  if (value === undefined || value === null) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / MS_PER_DAY) * MS_PER_DAY;
}

function dateKeyOf(dayStart: number): string {
  return new Date(dayStart).toISOString().slice(0, 10);
}

/** 0 = Sunday .. 6 = Saturday (UTC). */
function weekdayOf(dayStart: number): number {
  return (Math.floor(dayStart / MS_PER_DAY) + 4) % 7;
}

export function resolveCurationLocale(locale?: string): CurationLocale {
  if (!locale || typeof locale !== "string") return CURATION_LOCALE_FALLBACK;
  const low = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!low) return CURATION_LOCALE_FALLBACK;
  if (low === "zh-tw" || low.startsWith("zh-hant") || low === "zh-hk" || low === "zh-mo") {
    return "zh-TW";
  }
  if (low === "zh-cn" || low.startsWith("zh-hans") || low === "zh") return "zh-CN";
  if (low === "en" || low.startsWith("en-")) return "en";
  if (low === "ja" || low.startsWith("ja-")) return "ja";
  if (low === "ko" || low.startsWith("ko-")) return "ko";
  return CURATION_LOCALE_FALLBACK;
}

/**
 * Builds the 12-week x 7-day grid ending with the week that contains
 * referenceDate. Days after referenceDate inside the final week stay in the
 * grid (the grid must be exactly 84 cells) but remain empty, because future
 * timestamps are discarded.
 */
export function computeCurationMomentum(
  events: readonly CurationActivityEvent[],
  referenceDate?: Date | string,
  weeks: number = DEFAULT_WEEKS,
): CurationMomentumSummary {
  const weekCount = Math.max(1, Math.floor(weeks) || DEFAULT_WEEKS);
  const now = new Date();
  const fallbackDay = utcDayStart(now)!;
  const referenceDay = utcDayStart(referenceDate ?? now) ?? fallbackDay;
  const referenceWeekday = weekdayOf(referenceDay);
  const weekStart = referenceDay - referenceWeekday * MS_PER_DAY;
  const windowStart = weekStart - (weekCount - 1) * 7 * MS_PER_DAY;

  const counts = new Map<string, number>();
  for (const event of events ?? []) {
    const day = utcDayStart(event?.timestamp);
    if (day === null) continue; // invalid / NaN timestamp
    if (day > referenceDay) continue; // future anomaly
    if (day < windowStart) continue; // outside the window
    const key = dateKeyOf(day);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let max = 0;
  for (const value of counts.values()) if (value > max) max = value;

  const cells: HeatmapDayCell[] = [];
  let totalActions = 0;
  let activeDays = 0;
  let longestStreakDays = 0;
  let runningStreak = 0;
  let peakDay: { dateKey: string; count: number } | null = null;

  for (let weekIndex = 0; weekIndex < weekCount; weekIndex += 1) {
    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
      const day = windowStart + (weekIndex * 7 + dayOfWeek) * MS_PER_DAY;
      const dateKey = dateKeyOf(day);
      const count = counts.get(dateKey) ?? 0;
      // Level buckets are relative to the period maximum: the quietest active
      // day is level 1 and the peak day is level 4. No activity stays level 0.
      const level: HeatmapDayCell["level"] =
        count <= 0
          ? 0
          : max <= 1
            ? 1
            : (Math.min(
                4,
                Math.max(1, 1 + Math.floor((3 * (count - 1)) / (max - 1))),
              ) as HeatmapDayCell["level"]);

      cells.push({ dateKey, count, level, weekIndex, dayOfWeek });

      totalActions += count;
      if (count > 0) activeDays += 1;

      if (count > 0) {
        runningStreak += 1;
        if (runningStreak > longestStreakDays) longestStreakDays = runningStreak;
      } else {
        runningStreak = 0;
      }

      if (count > 0 && (peakDay === null || count > peakDay.count)) {
        peakDay = { dateKey, count };
      }
    }
  }

  const countOn = (day: number): number => counts.get(dateKeyOf(day)) ?? 0;

  let currentStreakDays = 0;
  let cursor: number | null = null;
  if (countOn(referenceDay) > 0) {
    cursor = referenceDay;
  } else if (countOn(referenceDay - MS_PER_DAY) > 0) {
    cursor = referenceDay - MS_PER_DAY;
  }
  if (cursor !== null) {
    while (cursor >= windowStart && countOn(cursor) > 0) {
      currentStreakDays += 1;
      cursor -= MS_PER_DAY;
    }
  }

  let last7DaysCount = 0;
  for (let offset = 0; offset < 7; offset += 1) {
    last7DaysCount += countOn(referenceDay - offset * MS_PER_DAY);
  }

  return {
    cells,
    totalActions,
    activeDays,
    currentStreakDays,
    longestStreakDays,
    peakDay,
    last7DaysCount,
  };
}

/**
 * Grid-axis focus movement. The heatmap is laid out as 12 week-columns x 7
 * weekday-rows, so Right/Left move one week and Down/Up move one weekday —
 * exactly like a GitHub contribution graph. Movement is clamped to the grid.
 */
export function resolveGridFocus(
  currentIndex: number,
  key: string,
  total: number,
): number {
  if (total <= 0) return 0;
  const index = Math.min(Math.max(0, currentIndex), total - 1);
  const weeks = Math.max(1, Math.ceil(total / 7));
  const week = Math.floor(index / 7);
  const weekday = index % 7;

  let nextWeek = week;
  let nextWeekday = weekday;
  switch (key) {
    case "ArrowRight":
      nextWeek = week + 1; // one week later, same weekday
      break;
    case "ArrowLeft":
      nextWeek = week - 1; // one week earlier, same weekday
      break;
    case "ArrowDown":
      // next weekday; the Saturday row wraps into the Sunday of the next week
      nextWeekday = weekday + 1;
      if (nextWeekday > 6) {
        nextWeekday = 0;
        nextWeek = week + 1;
      }
      break;
    case "ArrowUp":
      // previous weekday; the Sunday row wraps back into the Saturday before
      nextWeekday = weekday - 1;
      if (nextWeekday < 0) {
        nextWeekday = 6;
        nextWeek = week - 1;
      }
      break;
    default:
      return index;
  }

  if (nextWeek < 0 || nextWeek >= weeks) return index;
  return nextWeek * 7 + nextWeekday;
}

/* -------------------------------------------------------------------------- */
/* Built-in 5-locale copy                                                       */
/* -------------------------------------------------------------------------- */

export interface CurationMomentumCopy {
  title: string;
  statTotal: string;
  statStreak: string;
  statMomentum: string;
  days: string;
  legendLess: string;
  legendMore: string;
  emptyTitle: string;
  emptyBody: string;
  gridAria: string;
  statusHint: string;
  previousDay: string;
  nextDay: string;
  statusValue: string;
  peakDay: string;
  activeDays: string;
  actionsUnit: string;
}

export const CURATION_MOMENTUM_COPY: Record<CurationLocale, CurationMomentumCopy> = {
  "zh-TW": {
    title: "策展動能",
    statTotal: "近 12 週策展總數",
    statStreak: "目前連續天數",
    statMomentum: "近 7 天動能",
    days: "天",
    legendLess: "少",
    legendMore: "多",
    emptyTitle: "尚無策展紀錄",
    emptyBody: "收錄或略過任何專案後，這裡就會顯示你的策展節奏。",
    gridAria: "近 12 週策展熱力圖",
    statusHint: "選擇日期查看詳情",
    previousDay: "前一天",
    nextDay: "後一天",
    statusValue: "{date} · {count} 次",
    peakDay: "最高產日",
    activeDays: "活躍天數",
    actionsUnit: "次",
  },
  "zh-CN": {
    title: "策展动能",
    statTotal: "近 12 周策展总数",
    statStreak: "当前连续天数",
    statMomentum: "近 7 天动能",
    days: "天",
    legendLess: "少",
    legendMore: "多",
    emptyTitle: "尚无策展记录",
    emptyBody: "收录或跳过任何项目后，这里就会显示你的策展节奏。",
    gridAria: "近 12 周策展热力图",
    statusHint: "选择日期查看详情",
    previousDay: "前一天",
    nextDay: "后一天",
    statusValue: "{date} · {count} 次",
    peakDay: "最高产日",
    activeDays: "活跃天数",
    actionsUnit: "次",
  },
  en: {
    title: "Curation Momentum",
    statTotal: "Curation total · 12 weeks",
    statStreak: "Current streak",
    statMomentum: "Momentum · last 7 days",
    days: "days",
    legendLess: "Less",
    legendMore: "More",
    emptyTitle: "No curation activity yet",
    emptyBody: "Keep or skip a repo and your curation rhythm shows up here.",
    gridAria: "Curation heatmap, last 12 weeks",
    statusHint: "Select a day to see its activity",
    previousDay: "Previous day",
    nextDay: "Next day",
    statusValue: "{date} · {count} actions",
    peakDay: "Peak day",
    activeDays: "Active days",
    actionsUnit: "actions",
  },
  ja: {
    title: "キュレーションの勢",
    statTotal: "直近12週間の収集数",
    statStreak: "現在の連続日数",
    statMomentum: "直近7日間の勢い",
    days: "日",
    legendLess: "少",
    legendMore: "多",
    emptyTitle: "キュレーション履歴がありません",
    emptyBody: "リポジトリを保存またはスキップすると、ここに勢いが表示されます。",
    gridAria: "直近12週間のキュレーション熱力図",
    statusHint: "日付を選んで詳細を表示",
    previousDay: "前日",
    nextDay: "翌日",
    statusValue: "{date} · {count} 件",
    peakDay: "最大の日",
    activeDays: "活動日数",
    actionsUnit: "件",
  },
  ko: {
    title: "큐레이션 모멘텀",
    statTotal: "최근 12주 수집 합계",
    statStreak: "현재 연속 일수",
    statMomentum: "최근 7일 모멘텀",
    days: "일",
    legendLess: "적음",
    legendMore: "많음",
    emptyTitle: "아직 큐레이션 기록이 없습니다",
    emptyBody: "프로젝트를 저장하거나 건너뛰면 여기에 리듬이 표시됩니다.",
    gridAria: "최근 12주 큐레이션 히트맵",
    statusHint: "날짜를 선택해 활동 보기",
    previousDay: "이전 날짜",
    nextDay: "다음 날짜",
    statusValue: "{date} · {count}건",
    peakDay: "최고의 날",
    activeDays: "활동 일수",
    actionsUnit: "건",
  },
};

export function getCurationMomentumCopy(locale?: string): CurationMomentumCopy {
  return CURATION_MOMENTUM_COPY[resolveCurationLocale(locale)];
}

/**
 * Formats the fixed-height detail row for a hovered or focused day.
 * Exported so the interaction contract can be verified without a DOM.
 */
export function formatCurationCellDetail(
  cell: HeatmapDayCell | null,
  copy: CurationMomentumCopy,
): string {
  if (!cell) return copy.statusHint;
  return copy.statusValue.replace("{date}", cell.dateKey).replace("{count}", String(cell.count));
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const CELL_SIZE = 13;
const CELL_GAP = 3;
const GRID_WIDTH = DEFAULT_WEEKS * CELL_SIZE + (DEFAULT_WEEKS - 1) * CELL_GAP;
const GRID_HEIGHT = 7 * CELL_SIZE + 6 * CELL_GAP;

/**
 * Heatmap cell fills.
 *
 * Every level is an opaque mix of the accent with the card surface, so the
 * result adapts to the light and dark themes instead of relying on a
 * translucent overlay whose contrast would depend on the backdrop.
 */
function levelFill(level: HeatmapDayCell["level"]): string {
  switch (level) {
    case 1:
      return "color-mix(in srgb, var(--accent) 30%, var(--surface))";
    case 2:
      return "color-mix(in srgb, var(--accent) 55%, var(--surface))";
    case 3:
      return "color-mix(in srgb, var(--accent) 80%, var(--surface))";
    case 4:
      return "var(--accent)";
    default:
      return "var(--surface)";
  }
}

/**
 * Cell outline. Mixing the ink token with transparency keeps the empty cells
 * visible against both themes (the border tokens alone are too faint to
 * satisfy the 3:1 non-text contrast requirement).
 */
const CELL_STROKE = "color-mix(in srgb, var(--ink) 45%, transparent)";

export function CurationMomentumCard({
  events,
  referenceDate,
  locale,
  className,
}: CurationMomentumCardProps) {
  const copy = getCurationMomentumCopy(locale);
  const summary = useMemo(
    () => computeCurationMomentum(events, referenceDate, DEFAULT_WEEKS),
    [events, referenceDate],
  );

  const referenceDay = utcDayStart(referenceDate ?? new Date()) ?? 0;
  const initialIndex = Math.max(
    0,
    summary.cells.findIndex((cell) => cell.dateKey === dateKeyOf(referenceDay)),
  );

  const [focusedIndex, setFocusedIndex] = useState(initialIndex);
  const [hasFocus, setHasFocus] = useState(false);
  const [browsingDays, setBrowsingDays] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const cellRefs = useRef<Array<SVGGElement | null>>([]);

  // Keep the roving focus on the reference day when the window moves.
  useEffect(() => {
    setFocusedIndex(initialIndex);
    setBrowsingDays(false);
  }, [initialIndex]);

  const activeIndex = hoveredIndex ?? (hasFocus || browsingDays ? focusedIndex : null);
  const activeCell = activeIndex === null ? null : (summary.cells[activeIndex] ?? null);
  const browseDay = (delta: number) => {
    setHoveredIndex(null);
    setBrowsingDays(true);
    setFocusedIndex((index) => Math.max(0, Math.min(index + delta, initialIndex)));
  };

  const moveFocus = (next: number) => {
    const clamped = Math.min(Math.max(0, next), summary.cells.length - 1);
    setFocusedIndex(clamped);
    setHasFocus(true);
    const node = cellRefs.current[clamped];
    if (node && typeof node.focus === "function") node.focus();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<SVGGElement>) => {
    setHasFocus(true);
    const next = resolveGridFocus(focusedIndex, event.key, summary.cells.length);
    if (next === focusedIndex) return;
    event.preventDefault();
    moveFocus(next);
  };

  const statusText = formatCurationCellDetail(activeCell, copy);

  const hasActivity = summary.totalActions > 0;
  const metaParts: string[] = [];
  metaParts.push(copy.activeDays + " " + summary.activeDays + " " + copy.days);
  if (summary.peakDay) {
    metaParts.push(copy.peakDay + " " + summary.peakDay.dateKey + " (" + summary.peakDay.count + ")");
  }

  return (
    <section
      data-testid="curation-momentum-card"
      aria-label={copy.title}
      className={["card-surface p-4", className].filter(Boolean).join(" ")}
    >
      {/* Header + summary numbers */}
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="heading-section m-0">{copy.title}</h3>
          <p
            className="m-0 mt-1 text-[11.5px] tabular"
            style={{ color: "var(--ink-muted)" }}
            data-testid="curation-momentum-meta"
          >
            {metaParts.join(" · ")}
          </p>
        </div>

        <dl className="m-0 grid w-full grid-cols-3 gap-4" data-testid="curation-momentum-stats">
          <div className="flex flex-col justify-between gap-1">
            <dt className="text-[11.5px] leading-4" style={{ color: "var(--ink-muted)" }}>
              {copy.statTotal}
            </dt>
            <dd
              className="m-0 tabular text-[18px] font-medium leading-tight"
              style={{ color: "var(--ink)" }}
              data-testid="stat-total"
            >
              {summary.totalActions}
            </dd>
          </div>
          <div className="flex flex-col justify-between gap-1">
            <dt className="text-[11.5px] leading-4" style={{ color: "var(--ink-muted)" }}>
              {copy.statStreak}
            </dt>
            <dd
              className="m-0 tabular text-[18px] font-medium leading-tight"
              style={{ color: "var(--ink)" }}
              data-testid="stat-streak"
            >
              {summary.currentStreakDays}
              <span
                className="ml-1 text-[11px] font-normal"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.days}
              </span>
            </dd>
          </div>
          <div className="flex flex-col justify-between gap-1">
            <dt className="text-[11.5px] leading-4" style={{ color: "var(--ink-muted)" }}>
              {copy.statMomentum}
            </dt>
            <dd
              className="m-0 tabular text-[18px] font-medium leading-tight"
              style={{ color: "var(--ink)" }}
              data-testid="stat-momentum"
            >
              {summary.last7DaysCount}
            </dd>
          </div>
        </dl>

        <div
          className="flex items-center gap-1.5 text-[11.5px]"
          style={{ color: "var(--ink-muted)" }}
          data-testid="curation-momentum-legend"
        >
          <span>{copy.legendLess}</span>
          <span aria-hidden="true" className="flex items-center gap-[2px]">
            {[0, 1, 2, 3, 4].map((level) => (
              <span
                key={level}
                data-testid="curation-momentum-legend-swatch"
                data-level={level}
                className="inline-block h-[9px] w-[9px] rounded-[2px]"
                style={{
                  background: levelFill(level as HeatmapDayCell["level"]),
                  boxShadow: "inset 0 0 0 1px " + CELL_STROKE,
                }}
              />
            ))}
          </span>
          <span>{copy.legendMore}</span>
        </div>
      </header>

      {hasActivity ? (
        <>
          {/* Scrollable region — focusable so keyboard users can scroll it */}
          <div
            data-testid="curation-momentum-scroll"
            role="region"
            aria-label={copy.gridAria}
            tabIndex={0}
            className="overflow-x-auto pb-1"
            style={{ overflowX: "auto" }}
          >
            <svg
              width={GRID_WIDTH}
              height={GRID_HEIGHT}
              viewBox={"0 0 " + GRID_WIDTH + " " + GRID_HEIGHT}
              role="grid"
              aria-label={copy.gridAria}
              aria-rowcount={7}
              aria-colcount={DEFAULT_WEEKS}
              data-testid="curation-momentum-grid"
            >
              {/* One row per weekday, one column per week — the same layout as a
                  GitHub contribution graph. */}
              {Array.from({ length: 7 }, (_, dayOfWeek) => (
                <g key={dayOfWeek} role="row" aria-rowindex={dayOfWeek + 1}>
                  {Array.from({ length: DEFAULT_WEEKS }, (_, weekIndex) => {
                    const index = weekIndex * 7 + dayOfWeek;
                    const cell = summary.cells[index];
                    if (!cell) return null;
                    const x = weekIndex * (CELL_SIZE + CELL_GAP);
                    const y = dayOfWeek * (CELL_SIZE + CELL_GAP);
                    const isFocused = index === focusedIndex;
                    const cellLabel = cell.dateKey + " · " + cell.count + " " + copy.actionsUnit;
                    return (
                      <g
                        key={cell.dateKey}
                        ref={(node) => {
                          cellRefs.current[index] = node;
                        }}
                        role="gridcell"
                        aria-colindex={weekIndex + 1}
                        tabIndex={isFocused ? 0 : -1}
                        aria-label={cellLabel}
                        data-testid="curation-momentum-cell"
                        data-datekey={cell.dateKey}
                        data-level={cell.level}
                        data-index={index}
                        data-week={cell.weekIndex}
                        data-weekday={cell.dayOfWeek}
                        onKeyDown={handleKeyDown}
                        onFocus={() => {
                          setFocusedIndex(index);
                          setHasFocus(true);
                        }}
                        onBlur={() => setHasFocus(false)}
                        onClick={() => moveFocus(index)}
                        onMouseOver={() => setHoveredIndex(index)}
                        onMouseLeave={() => setHoveredIndex(null)}
                        style={{ cursor: "pointer", outline: "none" }}
                      >
                        <title>{cellLabel}</title>
                        <rect
                          x={x}
                          y={y}
                          width={CELL_SIZE}
                          height={CELL_SIZE}
                          rx={3}
                          fill={levelFill(cell.level)}
                          stroke={isFocused ? "var(--ink)" : CELL_STROKE}
                          strokeWidth={isFocused ? 1.5 : 1}
                        />
                      </g>
                    );
                  })}
                </g>
              ))}
            </svg>
          </div>

          {/* Fixed-height status bar — the height never changes, so hovering
              or focusing a day cannot shift the layout. */}
          <p
            data-testid="curation-momentum-status"
            role="status"
            aria-live="polite"
            className="m-0 mt-2 truncate text-[11.5px] tabular"
            style={{ color: "var(--ink-secondary)", height: 18 }}
          >
            {statusText}
          </p>
          <div className="mt-2 hidden flex-wrap gap-2 [@media(pointer:coarse)]:flex">
            <button
              type="button"
              className="btn-secondary min-h-11"
              aria-disabled={focusedIndex <= 0}
              onClick={() => {
                if (focusedIndex > 0) browseDay(-1);
              }}
            >
              {copy.previousDay}
            </button>
            <button
              type="button"
              className="btn-secondary min-h-11"
              aria-disabled={focusedIndex >= initialIndex}
              onClick={() => {
                if (focusedIndex < initialIndex) browseDay(1);
              }}
            >
              {copy.nextDay}
            </button>
          </div>
        </>
      ) : (
        <div
          data-testid="curation-momentum-empty"
          role="status"
          className="rounded-md border px-3 py-4 text-center"
          style={{ borderColor: "var(--border-subtle)", background: "var(--surface-subtle)" }}
        >
          <p className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
            {copy.emptyTitle}
          </p>
          <p className="m-0 mt-1 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.emptyBody}
          </p>
        </div>
      )}
    </section>
  );
}

export default CurationMomentumCard;
