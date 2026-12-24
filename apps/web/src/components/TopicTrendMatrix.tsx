import { Fragment, memo, useState } from "react";
import type {
  TopicMomentumState,
  TopicTrendReport,
  TopicTrendRow,
  TopicTrendWindowDays,
} from "@asterism/core";

export interface TopicTrendMatrixProps {
  /** Its `windowDays` is the pressed period. */
  report: TopicTrendReport;
  /** Asks the host for the report of another window. */
  onWindowChange?: (windowDays: TopicTrendWindowDays) => void;
  onSelectTopic?: (topic: string) => void;
  /** The topic the host filters by at the moment. */
  selectedTopic?: string | null;
  locale?: string;
  /** Rows shown before the list is folded; defaults to 12. */
  maxVisibleRows?: number;
  className?: string;
}

const WINDOWS: readonly TopicTrendWindowDays[] = [7, 30, 90];
const DEFAULT_MAX_VISIBLE = 12;
const MAX_BREAKOUT_CHIPS = 6;
const MAX_REPOS = 3;
/** The engine stops counting here, so the figure is a lower bound. */
const DELTA_CAP = 999;

const SPARK_WIDTH = 84;
const SPARK_HEIGHT = 24;
const SPARK_PAD = 3;
const SPARK_BUCKETS = 7;

interface MatrixCopy {
  title: string;
  subtitle: string;
  windows: string;
  breakouts: string;
  noBreakouts: string;
  topics: string;
  empty: string;
  total: (n: number) => string;
  state: Record<TopicMomentumState, string>;
  isNew: string;
  stars: (current: number, previous: number) => string;
  curators: (n: number) => string;
  repos: (n: number) => string;
  showAll: (n: number) => string;
  showLess: string;
}

const COPY: Record<string, MatrixCopy> = {
  "zh-TW": {
    title: "主題趨勢雷達",
    subtitle: "你追蹤的伯樂最近把星標給了哪些主題與語言，與前一段等長期間相比。",
    windows: "比較期間",
    breakouts: "正在起飛",
    noBreakouts: "這段期間沒有多位伯樂同時關注的新星主題。",
    topics: "主題動能",
    empty: "這段期間沒有可比較的星標訊號。換個期間，或先同步伯樂的星標。",
    total: (n) => `期間內 ${n} 筆星標`,
    state: { breakout: "起飛", rising: "升溫", steady: "穩定", cooling: "降溫" },
    isNew: "新出現",
    stars: (current, previous) => `${current} 次星標（前期 ${previous}）`,
    curators: (n) => `${n} 位伯樂`,
    repos: (n) => `${n} 個專案`,
    showAll: (n) => `展開全部（另有 ${n} 個主題）`,
    showLess: "收合",
  },
  "zh-CN": {
    title: "主题趋势雷达",
    subtitle: "你关注的伯乐最近把星标给了哪些主题与语言，与前一段等长期间相比。",
    windows: "比较期间",
    breakouts: "正在起飞",
    noBreakouts: "这段期间没有多位伯乐同时关注的新星主题。",
    topics: "主题动能",
    empty: "这段期间没有可比较的星标信号。换个期间，或先同步伯乐的星标。",
    total: (n) => `期间内 ${n} 条星标`,
    state: { breakout: "起飞", rising: "升温", steady: "稳定", cooling: "降温" },
    isNew: "新出现",
    stars: (current, previous) => `${current} 次星标（前期 ${previous}）`,
    curators: (n) => `${n} 位伯乐`,
    repos: (n) => `${n} 个项目`,
    showAll: (n) => `展开全部（另有 ${n} 个主题）`,
    showLess: "收起",
  },
  en: {
    title: "Topic trend radar",
    subtitle:
      "The topics and languages your curators starred lately, compared with the equally long period before.",
    windows: "Comparison period",
    breakouts: "Breaking out",
    noBreakouts: "No new topic caught several curators at once in this period.",
    topics: "Topic momentum",
    empty: "No stars to compare in this period. Try another one, or sync your curators first.",
    total: (n) => `${n} ${n === 1 ? "star" : "stars"} in this period`,
    state: { breakout: "Breakout", rising: "Rising", steady: "Steady", cooling: "Cooling" },
    isNew: "New",
    stars: (current, previous) =>
      `${current} ${current === 1 ? "star" : "stars"} (${previous} before)`,
    curators: (n) => `${n} ${n === 1 ? "curator" : "curators"}`,
    repos: (n) => `${n} ${n === 1 ? "repo" : "repos"}`,
    showAll: (n) => `Show all (${n} more)`,
    showLess: "Show fewer",
  },
  ja: {
    title: "トピックトレンドレーダー",
    subtitle:
      "フォロー中のキュレーターが最近スターを付けたトピックと言語を、直前の同じ長さの期間と比べます。",
    windows: "比較期間",
    breakouts: "急浮上",
    noBreakouts: "この期間に複数のキュレーターが同時に注目した新しいトピックはありません。",
    topics: "トピックの勢い",
    empty:
      "この期間に比較できるスターはありません。期間を変えるか、先にキュレーターを同期してください。",
    total: (n) => `期間内のスター ${n} 件`,
    state: { breakout: "急浮上", rising: "上昇", steady: "安定", cooling: "下降" },
    isNew: "新登場",
    stars: (current, previous) => `スター ${current} 件（前期 ${previous} 件）`,
    curators: (n) => `キュレーター ${n} 人`,
    repos: (n) => `リポジトリ ${n} 件`,
    showAll: (n) => `すべて表示（ほか ${n} 件）`,
    showLess: "折りたたむ",
  },
  ko: {
    title: "토픽 트렌드 레이더",
    subtitle:
      "팔로우하는 큐레이터가 최근 스타를 준 토픽과 언어를 직전의 같은 길이 기간과 비교합니다.",
    windows: "비교 기간",
    breakouts: "급부상",
    noBreakouts: "이 기간에 여러 큐레이터가 동시에 주목한 새 토픽이 없습니다.",
    topics: "토픽 모멘텀",
    empty: "이 기간에는 비교할 스타가 없습니다. 기간을 바꾸거나 먼저 큐레이터를 동기화하세요.",
    total: (n) => `기간 내 스타 ${n}개`,
    state: { breakout: "급부상", rising: "상승", steady: "안정", cooling: "하락" },
    isNew: "신규",
    stars: (current, previous) => `스타 ${current}개 (이전 ${previous}개)`,
    curators: (n) => `큐레이터 ${n}명`,
    repos: (n) => `저장소 ${n}개`,
    showAll: (n) => `모두 보기 (토픽 ${n}개 더 있음)`,
    showLess: "접기",
  },
};

/** The copy for a locale, with English as the fallback for anything unknown. */
export function matrixCopy(locale?: string): MatrixCopy {
  return locale && Object.hasOwn(COPY, locale) ? COPY[locale] : COPY.en;
}

const MOMENTUM: Record<TopicMomentumState, { symbol: string; ink: string; fill: string }> = {
  breakout: { symbol: "▲", ink: "var(--starlight-ink)", fill: "var(--starlight-soft)" },
  rising: { symbol: "▲", ink: "var(--status-ok)", fill: "var(--status-ok-soft)" },
  steady: { symbol: "•", ink: "var(--ink-secondary)", fill: "var(--surface-active)" },
  cooling: { symbol: "▼", ink: "var(--signal-accent)", fill: "var(--signal-accent-soft)" },
};

/** The change as text. Without a baseline there is no percentage, so the topic is called new. */
export function formatTrendDelta(
  row: Pick<TopicTrendRow, "deltaPercent" | "previousCount">,
  isNew: string,
): string {
  if (row.previousCount === 0) return isNew;
  if (!Number.isFinite(row.deltaPercent)) return "—";
  const percent = Math.round(row.deltaPercent);
  if (percent >= DELTA_CAP) return `≥${DELTA_CAP}%`;
  if (percent < 0) return `−${Math.min(100, -percent)}%`;
  return percent === 0 ? "0%" : `+${percent}%`;
}

/** Seven points inside the drawing area; the highest bucket touches the top. */
export function trendSparkPoints(values: readonly number[]): { x: number; y: number }[] {
  const counts = Array.from({ length: SPARK_BUCKETS }, (_, i) =>
    Number.isFinite(values[i]) ? Math.max(0, values[i]) : 0,
  );
  const max = Math.max(1, ...counts);
  const round = (n: number) => Math.round(n * 10) / 10;
  return counts.map((count, i) => ({
    x: round(SPARK_PAD + (i / (SPARK_BUCKETS - 1)) * (SPARK_WIDTH - 2 * SPARK_PAD)),
    y: round(SPARK_HEIGHT - SPARK_PAD - (count / max) * (SPARK_HEIGHT - 2 * SPARK_PAD)),
  }));
}

function TrendSparkline({ row }: { row: TopicTrendRow }) {
  const points = trendSparkPoints(row.sparkline);
  const line = points.map(({ x, y }) => `${x},${y}`).join(" ");
  const last = points[points.length - 1];
  const base = SPARK_HEIGHT - SPARK_PAD;
  const { ink } = MOMENTUM[row.state];
  return (
    // The row states the same figures as text.
    <svg
      aria-hidden="true"
      data-testid="topic-trend-sparkline"
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      className="block shrink-0"
    >
      <polygon
        points={`${points[0].x},${base} ${line} ${last.x},${base}`}
        style={{ fill: ink, opacity: 0.1 }}
      />
      <polyline
        points={line}
        fill="none"
        style={{ stroke: ink }}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last.x} cy={last.y} r={2.25} style={{ fill: ink }} />
    </svg>
  );
}

function MomentumBadge({ row, copy }: { row: TopicTrendRow; copy: MatrixCopy }) {
  const { symbol, ink, fill } = MOMENTUM[row.state];
  return (
    <span
      className="tabular inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px] font-medium"
      style={{ color: ink, background: fill }}
      data-testid="topic-trend-badge"
      data-state={row.state}
    >
      <span aria-hidden="true">{symbol}</span>
      <span>{copy.state[row.state]}</span>{" "}
      <span data-testid="topic-trend-delta">{formatTrendDelta(row, copy.isNew)}</span>
    </span>
  );
}

function TopicTrendMatrixInner({
  report,
  onWindowChange,
  onSelectTopic,
  selectedTopic,
  locale = "en",
  maxVisibleRows = DEFAULT_MAX_VISIBLE,
  className = "",
}: TopicTrendMatrixProps) {
  const copy = matrixCopy(locale);
  const [expanded, setExpanded] = useState(false);

  const { rows, windowDays } = report;
  const limit = maxVisibleRows >= 1 ? Math.floor(maxVisibleRows) : DEFAULT_MAX_VISIBLE;
  const visible = expanded ? rows : rows.slice(0, limit);
  const breakouts = report.breakoutTopics.slice(0, MAX_BREAKOUT_CHIPS);
  // A plain button until the host says that it tracks a selection.
  const pressed = (topic: string) =>
    selectedTopic === undefined ? undefined : selectedTopic === topic;

  return (
    <section
      className={`@container min-w-0 ${className}`}
      aria-label={copy.title}
      data-testid="topic-trend-matrix"
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>
        </div>
        {/* A filter like the Explore periods, not page tabs */}
        <div
          role="group"
          aria-label={copy.windows}
          className="inline-flex shrink-0 gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-active)] p-[3px]"
        >
          {WINDOWS.map((days) => {
            const active = days === windowDays;
            return (
              <button
                key={days}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (!active) onWindowChange?.(days);
                }}
                className={`btn-press h-7 cursor-pointer rounded-[var(--radius-xs)] border-0 px-3 text-[12.5px] font-medium tabular-nums [@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11 ${
                  active
                    ? "bg-[var(--segment-active-bg)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
                    : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                {`${days}d`}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-w-0">
        {rows.length === 0 ? (
          <p
            className="card-surface m-0 px-6 py-8 text-center text-[13px]"
            style={{ color: "var(--ink-muted)" }}
            data-testid="topic-trend-empty"
          >
            {copy.empty}
          </p>
        ) : (
          <>
            <div className="mb-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <h3 className="m-0 text-[12.5px] font-semibold" style={{ color: "var(--ink)" }}>
                {copy.breakouts}
              </h3>
              {breakouts.length === 0 ? (
                <p
                  className="m-0 text-[12.5px]"
                  style={{ color: "var(--ink-muted)" }}
                  data-testid="topic-trend-no-breakouts"
                >
                  {copy.noBreakouts}
                </p>
              ) : (
                <ul
                  // Below the line with the total, so neither pushes the other onto a line of its own.
                  className="order-1 m-0 flex min-w-0 basis-full list-none flex-wrap gap-2 p-0"
                  aria-label={copy.breakouts}
                >
                  {breakouts.map((row) => (
                    <li key={row.topic} className="min-w-0 max-w-full">
                      <button
                        type="button"
                        aria-pressed={pressed(row.topic)}
                        onClick={() => onSelectTopic?.(row.topic)}
                        title={row.topic}
                        className="flex min-h-7 max-w-full cursor-pointer items-center gap-1.5 [@media(hover:none)]:min-h-11 rounded-[var(--radius-sm)] border border-solid border-[var(--starlight-line)] bg-[var(--starlight-soft)] px-2.5 py-1 text-[12.5px] text-[var(--starlight-ink)] hover:border-[var(--starlight)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] aria-pressed:border-[var(--starlight)]"
                        data-testid="topic-trend-breakout"
                      >
                        <span aria-hidden="true">▲</span>
                        <span className="min-w-0 truncate font-medium">{row.topic}</span>{" "}
                        <span className="tabular shrink-0">{copy.curators(row.uniqueCurators)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <span
                className="tabular ml-auto text-[12px]"
                style={{ color: "var(--ink-muted)" }}
                data-testid="topic-trend-total"
              >
                {copy.total(report.totalEventsInWindow)}
              </span>
            </div>

            <ul
              className="card-surface m-0 min-w-0 list-none overflow-hidden p-0"
              aria-label={copy.topics}
            >
              {visible.map((row) => (
                <li
                  key={row.topic}
                  className="min-w-0 border-0 border-b border-solid border-[var(--divider)] last:border-b-0"
                >
                  <button
                    type="button"
                    aria-pressed={pressed(row.topic)}
                    onClick={() => onSelectTopic?.(row.topic)}
                    className="grid w-full min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-0 bg-transparent px-4 py-3 text-left text-[var(--ink)] hover:bg-[var(--wash-hover)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] aria-pressed:bg-[var(--surface-active)] @2xl:grid-cols-[minmax(0,1fr)_auto_10.5rem]"
                    data-testid="topic-trend-row"
                    data-topic={row.topic}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13.5px] font-medium" title={row.topic}>
                        {row.topic}
                      </span>{" "}
                      <span
                        className="tabular block text-[12px]"
                        style={{ color: "var(--ink-secondary)" }}
                        data-testid="topic-trend-figures"
                      >
                        {[
                          copy.stars(row.currentCount, row.previousCount),
                          copy.curators(row.uniqueCurators),
                          copy.repos(row.uniqueRepos),
                        ].map((figure, i) => (
                          // Lines break between figures, not inside "9 個專案".
                          <Fragment key={i}>
                            {i > 0 && " · "}
                            <span className="inline-block">{figure}</span>
                          </Fragment>
                        ))}
                      </span>{" "}
                      {row.topRepos.length > 0 && (
                        <span
                          className="font-mono-code block truncate text-[11.5px]"
                          style={{ color: "var(--ink-muted)" }}
                          data-testid="topic-trend-repos"
                        >
                          {row.topRepos.slice(0, MAX_REPOS).join(", ")}
                        </span>
                      )}
                    </span>{" "}
                    <TrendSparkline row={row} />
                    <span className="col-span-2 flex min-w-0 @2xl:col-span-1 @2xl:justify-end">
                      <MomentumBadge row={row} copy={copy} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            {rows.length > limit && (
              <div className="mt-3 text-center">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                  className="btn-secondary"
                  style={{ padding: "6px 12px" }}
                  data-testid="topic-trend-toggle"
                >
                  {expanded ? copy.showLess : copy.showAll(rows.length - limit)}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/**
 * Momentum of topics and languages among the followed curators: breakouts on top, then one row
 * per topic with its curve, figures and a state that never relies on colour alone.
 */
export const TopicTrendMatrix = memo(TopicTrendMatrixInner);
