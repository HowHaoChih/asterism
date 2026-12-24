import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  computeLibraryGrowthTimeline,
  DEFAULT_LIBRARY_GROWTH_RANGE,
  formatLibraryGrowthSummary,
  LIBRARY_GROWTH_RANGES,
  type LibraryGrowthRange,
  type LibraryGrowthRepoInput,
  type LibraryGrowthShifts,
  type SupportedLocale,
} from "@asterism/core";

/** Two plots over one time axis: a total and a monthly count never share a scale. */
const TOTAL = { top: 24, bottom: 88 };
const ADDED = { top: 118, bottom: 206 };
const HEIGHT = 240;
const RIGHT = 12;
/** Used until the card has been measured. */
const DEFAULT_WIDTH = 640;
/** Room for one month name on the axis. */
const LABEL_WIDTH = 42;

interface Copy {
  title: string;
  intro: string;
  range: string;
  months: (n: number) => string;
  total: string;
  added: string;
  change: string;
  month: string;
  archived: string;
  average: (n: string) => string;
  latest: (n: number) => string;
  before: (n: string) => string;
  peak: string;
  streak: string;
  longest: (months: string) => string;
  projects: (n: number, shown: string) => string;
  none: string;
  quiet: string;
  languages: string;
  topics: string;
  shiftHint: (n: number) => string;
  points: (n: string) => string;
  noShift: string;
  tooFew: string;
  table: string;
  copy: string;
  copied: string;
  copyFailed: string;
  note: string;
  skipped: (undated: string, future: string) => string;
  emptyTitle: string;
  emptyBody: string;
}

const COPY: Record<SupportedLocale, Copy> = {
  "zh-TW": {
    title: "清單成長",
    intro: "依加星或收藏的時間，看清單每個月增加了多少專案。",
    range: "顯示期間",
    months: (n) => `${n} 個月`,
    total: "累計專案",
    added: "每月新增",
    change: "較上月",
    month: "月份",
    archived: "現已封存",
    average: (n) => `平均每月 ${n} 個`,
    latest: (n) => `最近 ${n} 個月`,
    before: (n) => `之前同長期間 ${n} 個`,
    peak: "新增最多的月份",
    streak: "連續新增",
    longest: (months) => `最長 ${months}`,
    projects: (_, n) => `${n} 個專案`,
    none: "無",
    quiet: "這段期間沒有新增專案。",
    languages: "語言占比變化",
    topics: "主題占比變化",
    shiftHint: (n) => `最近 ${n} 個月與之前 ${n} 個月的新增專案相比`,
    points: (n) => `${n} 個百分點`,
    noShift: "沒有明顯變化",
    tooFew: "新增的專案太少，還無法比較",
    table: "以表格檢視",
    copy: "複製摘要",
    copied: "已複製摘要",
    copyFailed: "無法複製，瀏覽器未允許使用剪貼簿",
    note: "只計入目前仍在清單中的專案，月份以 UTC 計算，本月尚未結束。",
    skipped: (undated, future) => `未列入：${undated} 個沒有可用日期，${future} 個日期在未來。`,
    emptyTitle: "還沒有可繪製的時間",
    emptyBody: "加星或收藏專案後，這裡會顯示清單每個月的成長。",
  },
  "zh-CN": {
    title: "清单成长",
    intro: "按加星或收藏的时间，看清单每个月增加了多少项目。",
    range: "显示期间",
    months: (n) => `${n} 个月`,
    total: "累计项目",
    added: "每月新增",
    change: "较上月",
    month: "月份",
    archived: "现已归档",
    average: (n) => `平均每月 ${n} 个`,
    latest: (n) => `最近 ${n} 个月`,
    before: (n) => `之前同长期间 ${n} 个`,
    peak: "新增最多的月份",
    streak: "连续新增",
    longest: (months) => `最长 ${months}`,
    projects: (_, n) => `${n} 个项目`,
    none: "无",
    quiet: "这段期间没有新增项目。",
    languages: "语言占比变化",
    topics: "主题占比变化",
    shiftHint: (n) => `最近 ${n} 个月与之前 ${n} 个月的新增项目相比`,
    points: (n) => `${n} 个百分点`,
    noShift: "没有明显变化",
    tooFew: "新增的项目太少，还无法比较",
    table: "以表格查看",
    copy: "复制摘要",
    copied: "已复制摘要",
    copyFailed: "无法复制，浏览器未允许使用剪贴板",
    note: "只计入目前仍在清单中的项目，月份以 UTC 计算，本月尚未结束。",
    skipped: (undated, future) => `未计入：${undated} 个没有可用日期，${future} 个日期在未来。`,
    emptyTitle: "还没有可绘制的时间",
    emptyBody: "加星或收藏项目后，这里会显示清单每个月的成长。",
  },
  en: {
    title: "Library growth",
    intro: "How many projects you starred or kept each month.",
    range: "Period",
    months: (n) => `${n} ${n === 1 ? "month" : "months"}`,
    total: "Total projects",
    added: "Added per month",
    change: "Change",
    month: "Month",
    archived: "Archived today",
    average: (n) => `${n} a month on average`,
    latest: (n) => `Last ${n} months`,
    before: (n) => `${n} in the same time before`,
    peak: "Busiest month",
    streak: "Current streak",
    longest: (months) => `Longest: ${months}`,
    projects: (n, shown) => `${shown} ${n === 1 ? "project" : "projects"}`,
    none: "None",
    quiet: "Nothing was added in this period.",
    languages: "Language shift",
    topics: "Topic shift",
    shiftHint: (n) => `Projects added in the last ${n} months against the ${n} months before`,
    points: (n) => `${n} points`,
    noShift: "No clear change",
    tooFew: "Too few additions to compare yet",
    table: "Show as a table",
    copy: "Copy summary",
    copied: "Summary copied",
    copyFailed: "Could not copy: the browser did not allow clipboard access",
    note: "Counts projects that are still in the library. Months are in UTC, and this one is not over yet.",
    skipped: (undated, future) => `Left out: ${undated} without a usable date, ${future} dated in the future.`,
    emptyTitle: "No dates to chart yet",
    emptyBody: "Star or keep a project, and the growth of your library appears here month by month.",
  },
  ja: {
    title: "マイリストの成長",
    intro: "スターまたは保存した時期をもとに、月ごとの追加数を表示します。",
    range: "表示期間",
    months: (n) => `${n} か月`,
    total: "累計プロジェクト",
    added: "月ごとの追加",
    change: "前月比",
    month: "月",
    archived: "現在アーカイブ済み",
    average: (n) => `月平均 ${n} 件`,
    latest: (n) => `直近 ${n} か月`,
    before: (n) => `その前の同じ長さの期間は ${n} 件`,
    peak: "追加が最も多い月",
    streak: "連続追加",
    longest: (months) => `最長 ${months}`,
    projects: (_, n) => `${n} 件`,
    none: "なし",
    quiet: "この期間に追加はありません。",
    languages: "言語の割合の変化",
    topics: "トピックの割合の変化",
    shiftHint: (n) => `直近 ${n} か月と、その前の ${n} か月に追加したプロジェクトの比較`,
    points: (n) => `${n} ポイント`,
    noShift: "目立った変化なし",
    tooFew: "追加が少ないため、まだ比較できません",
    table: "表で見る",
    copy: "概要をコピー",
    copied: "概要をコピーしました",
    copyFailed: "コピーできません。ブラウザーがクリップボードを許可していません",
    note: "現在もマイリストにあるプロジェクトだけを数えます。月は UTC 基準で、今月はまだ終わっていません。",
    skipped: (undated, future) => `対象外：有効な日付なし ${undated} 件、未来の日付 ${future} 件。`,
    emptyTitle: "グラフにできる日付がまだありません",
    emptyBody: "プロジェクトをスターまたは保存すると、月ごとの成長がここに表示されます。",
  },
  ko: {
    title: "내 목록의 성장",
    intro: "스타를 주거나 저장한 시점을 기준으로 매달 추가한 프로젝트 수를 보여 줍니다.",
    range: "표시 기간",
    months: (n) => `${n}개월`,
    total: "누적 프로젝트",
    added: "월별 추가",
    change: "전월 대비",
    month: "월",
    archived: "현재 보관됨",
    average: (n) => `월평균 ${n}개`,
    latest: (n) => `최근 ${n}개월`,
    before: (n) => `그 이전 같은 기간 ${n}개`,
    peak: "가장 많이 추가한 달",
    streak: "연속 추가",
    longest: (months) => `최장 ${months}`,
    projects: (_, n) => `프로젝트 ${n}개`,
    none: "없음",
    quiet: "이 기간에는 추가한 프로젝트가 없습니다.",
    languages: "언어 비중 변화",
    topics: "토픽 비중 변화",
    shiftHint: (n) => `최근 ${n}개월과 그 이전 ${n}개월에 추가한 프로젝트 비교`,
    points: (n) => `${n}포인트`,
    noShift: "뚜렷한 변화 없음",
    tooFew: "추가한 프로젝트가 적어 아직 비교할 수 없습니다",
    table: "표로 보기",
    copy: "요약 복사",
    copied: "요약을 복사했습니다",
    copyFailed: "복사할 수 없습니다. 브라우저가 클립보드를 허용하지 않았습니다",
    note: "현재 목록에 있는 프로젝트만 셉니다. 월은 UTC 기준이며 이번 달은 아직 끝나지 않았습니다.",
    skipped: (undated, future) => `제외: 사용할 수 있는 날짜 없음 ${undated}개, 미래 날짜 ${future}개.`,
    emptyTitle: "아직 차트로 그릴 날짜가 없습니다",
    emptyBody: "프로젝트에 스타를 주거나 저장하면 매달의 성장이 여기에 표시됩니다.",
  },
};

/** Whole-number gridlines around `min` and `max`: at most four ticks, evenly spaced. */
export function growthTicks(min: number, max: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  if (high <= low) {
    const base = Math.floor(low);
    return [base, base + 1];
  }
  for (let unit = 1; unit <= 1e15; unit *= 10) {
    for (const factor of [1, 2, 5]) {
      const step = factor * unit;
      const first = Math.floor(low / step);
      const last = Math.ceil(high / step);
      if (last - first <= 3) {
        return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
      }
    }
  }
  return [Math.floor(low), Math.ceil(high)];
}

const round = (n: number) => Math.round(n * 100) / 100;

function Figure({ label, value, detail }: { label: ReactNode; value: string; detail: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-[var(--ink-muted)]">{label}</dt>
      <dd className="m-0">
        <span className="tabular block text-[15px] font-semibold text-[var(--ink)]">{value}</span>
        <span className="tabular block text-[12px] text-[var(--ink-muted)]">{detail}</span>
      </dd>
    </div>
  );
}

export interface LibraryGrowthChartProps {
  /** The whole library. Several records of one project count once, from the earliest date. */
  repos: readonly LibraryGrowthRepoInput[];
  locale: SupportedLocale;
  /** The "today" of the chart; defaults to the time of the first render. */
  referenceDate?: Date | string;
  className?: string;
}

/** Projects added per month and in total, with what changed between the halves of the period. */
export const LibraryGrowthChart = memo(function LibraryGrowthChart({
  repos,
  locale: requested,
  referenceDate,
  className = "",
}: LibraryGrowthChartProps) {
  const locale: SupportedLocale = Object.hasOwn(COPY, requested) ? requested : "en";
  const copy = COPY[locale];
  const titleId = useId();
  const plotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [range, setRange] = useState<LibraryGrowthRange>(DEFAULT_LIBRARY_GROWTH_RANGE);
  /** The month on the readout; the running one until another is picked. */
  const [picked, setPicked] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [mountedAt] = useState(() => new Date());

  const timeline = useMemo(
    () => computeLibraryGrowthTimeline(repos, { range, referenceDate: referenceDate ?? mountedAt }),
    [mountedAt, range, referenceDate, repos],
  );
  const isEmpty = timeline.datedRepos === 0;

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

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 4000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const format = useMemo(() => {
    const number = new Intl.NumberFormat(locale);
    const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero" });
    const date = (options: Intl.DateTimeFormatOptions) => {
      const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
      return (month: string) => formatter.format(new Date(`${month}-01T00:00:00Z`));
    };
    return {
      number: (n: number) => number.format(n),
      signed: (n: number) => signed.format(n),
      short: date({ month: "short" }),
      long: date({ month: "short", year: "numeric" }),
    };
  }, [locale]);

  const skipped = timeline.undatedRepos + timeline.futureRepos > 0 && (
    <p data-testid="library-growth-skipped" className="m-0 mt-1">
      {copy.skipped(format.number(timeline.undatedRepos), format.number(timeline.futureRepos))}
    </p>
  );

  if (isEmpty) {
    return (
      <section
        aria-labelledby={titleId}
        lang={locale}
        data-testid="library-growth-empty"
        className={`card-surface px-6 py-8 text-center text-[12px] text-[var(--ink-muted)] ${className}`}
      >
        <svg width="120" height="28" viewBox="0 0 120 28" aria-hidden="true" className="mx-auto block">
          <path d="M0 24H120" stroke="var(--border-strong)" strokeDasharray="2 4" />
          <path d="M6 20L42 17L78 11L114 4" fill="none" stroke="var(--ink-faint)" strokeDasharray="2 4" />
        </svg>
        <h2 id={titleId} className="heading-section m-0 mt-3">
          {copy.emptyTitle}
        </h2>
        <p className="m-0 mt-1 text-[13px]">{copy.emptyBody}</p>
        {skipped}
      </section>
    );
  }

  const { months, peakMonth } = timeline;
  const last = months.length - 1;
  const totals = growthTicks(months[0].cumulative - months[0].added, months[last].cumulative);
  const counts = growthTicks(0, peakMonth?.added ?? 0);
  const scale = (ticks: readonly number[], plot: { top: number; bottom: number }) => (value: number) =>
    plot.bottom -
    ((value - ticks[0]) / (ticks[ticks.length - 1] - ticks[0])) * (plot.bottom - plot.top);
  const totalY = scale(totals, TOTAL);
  const addedY = scale(counts, ADDED);
  const tickLabels = [...totals, ...counts].map((tick) => format.number(tick).length);
  const left = 14 + Math.max(...tickLabels) * 7;
  const slot = Math.max(1, width - left - RIGHT) / months.length;
  const bar = Math.min(24, Math.max(2, slot * 0.6));
  const marks = months.map((month, i) => ({ ...month, x: left + (i + 0.5) * slot }));
  const found = marks.findIndex((mark) => mark.month === picked);
  const index = found < 0 ? last : found;
  const shown = marks[index];
  // Counted from the running month, which always has its name on the axis.
  const labelStep = [1, 2, 3, 6, 12].find((step) => step * slot >= LABEL_WIDTH) ?? 12;
  const labelled = marks.filter((_, i) => (last - i) % labelStep === 0);

  const half = range / 2;
  const projects = (n: number) => copy.projects(n, format.number(n));
  const streakMonths = (streak: { months: number } | null) =>
    streak ? copy.months(streak.months) : copy.none;
  const span = `${format.long(months[0].month)} – ${format.long(months[last].month)}`;
  const valueText = [
    format.long(shown.month),
    `${copy.added}: ${format.number(shown.added)}`,
    `${copy.change}: ${format.signed(shown.delta)}`,
    `${copy.total}: ${format.number(shown.cumulative)}`,
  ].join(", ");
  const chartLabel = [
    `${copy.title}, ${span}`,
    `${copy.latest(range)}: ${format.number(timeline.addedInRange)}`,
    `${copy.total}: ${format.number(timeline.datedRepos)}`,
    ...(peakMonth ? [`${copy.peak}: ${format.long(peakMonth.month)} (${format.number(peakMonth.added)})`] : []),
  ].join(". ");

  const pickAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / (box.width || width)) * width;
    setPicked(marks[Math.min(last, Math.max(0, Math.floor((x - left) / slot)))].month);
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
  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(formatLibraryGrowthSummary(timeline, { locale }));
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const plot = (name: string, ticks: readonly number[], y: (value: number) => number, top: number) => (
    <g>
      <text x={0} y={top - 12} fill="var(--ink-secondary)" fontWeight={500}>
        {name}
      </text>
      {ticks.map((tick, i) => (
        <g key={tick}>
          <line
            x1={left}
            x2={width - RIGHT}
            y1={y(tick)}
            y2={y(tick)}
            stroke={i === 0 ? "var(--border-strong)" : "var(--divider)"}
          />
          <text x={left - 8} y={y(tick)} textAnchor="end" dominantBaseline="central">
            {format.number(tick)}
          </text>
        </g>
      ))}
    </g>
  );
  const shiftList = (kind: "languages" | "topics", { comparable, rising, fading }: LibraryGrowthShifts) => (
    <div className="min-w-0" data-testid={`library-growth-${kind}`}>
      <h3 className="m-0 text-[12.5px] font-semibold text-[var(--ink)]">{copy[kind]}</h3>
      {rising.length + fading.length === 0 ? (
        <p className="m-0 mt-1.5 text-[12.5px] text-[var(--ink-muted)]">
          {comparable ? copy.noShift : copy.tooFew}
        </p>
      ) : (
        <ul className="m-0 mt-1 list-none p-0 text-[12.5px]">
          {[...rising, ...fading].map((shift) => (
            <li key={shift.name} className="flex min-h-6 items-baseline gap-2">
              <span className="min-w-0 flex-1 text-[var(--ink-secondary)] [overflow-wrap:anywhere]">{shift.name}</span>
              <span className="tabular shrink-0 text-[var(--ink-muted)]">
                {shift.earlierShare}% → {shift.recentShare}%
              </span>
              <span className="tabular shrink-0 text-right font-medium text-[var(--ink)]">
                {copy.points(format.signed(shift.points))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <section
      aria-labelledby={titleId}
      lang={locale}
      data-testid="library-growth-chart"
      className={`card-surface min-w-0 px-4 py-4 text-[var(--ink)] sm:px-5 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0 grow basis-[220px]">
          <h2 id={titleId} className="heading-section m-0">{copy.title}</h2>
          <p className="m-0 mt-0.5 text-[12.5px] text-[var(--ink-muted)]">{copy.intro}</p>
        </div>
        <div
          role="group"
          aria-label={copy.range}
          className="flex shrink-0 gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] p-0.5"
        >
          {LIBRARY_GROWTH_RANGES.map((months) => (
            <button
              key={months}
              type="button"
              data-testid={`library-growth-range-${months}`}
              aria-pressed={months === range}
              onClick={() => setRange(months)}
              className={`btn-press tabular h-7 cursor-pointer whitespace-nowrap rounded-[var(--radius-xs)] border-0 px-3 text-[12.5px] font-medium [@media(hover:none)]:h-10 ${
                months === range
                  ? "bg-[var(--segment-active-bg)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
                  : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {copy.months(months)}
            </button>
          ))}
        </div>
      </div>

      <dl data-testid="library-growth-figures" className="m-0 mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Figure
          label={copy.latest(range)}
          value={projects(timeline.addedInRange)}
          detail={copy.average(format.number(timeline.averagePerMonth))}
        />
        <Figure
          label={copy.latest(half)}
          value={projects(timeline.recentAdded)}
          detail={copy.before(format.number(timeline.earlierAdded))}
        />
        <Figure
          label={
            <>
              {peakMonth && (
                <span
                  aria-hidden="true"
                  className="mr-1.5 inline-block h-2 w-2 rounded-[2px] bg-[var(--starlight)]"
                />
              )}
              {copy.peak}
            </>
          }
          value={peakMonth ? format.long(peakMonth.month) : copy.none}
          detail={peakMonth ? projects(peakMonth.added) : ""}
        />
        <Figure
          label={copy.streak}
          value={streakMonths(timeline.currentStreak)}
          detail={copy.longest(streakMonths(timeline.longestStreak))}
        />
      </dl>

      {/* A fixed place above the plots, so no month can move them. The slider says the same. */}
      <div
        aria-hidden="true"
        data-testid="library-growth-readout"
        className="tabular mt-4 flex min-h-5 flex-wrap items-baseline gap-x-3 text-[12px] text-[var(--ink-muted)]"
      >
        <span className="text-[13px] font-medium text-[var(--ink)]">{format.long(shown.month)}</span>
        <span>{copy.added} {format.number(shown.added)}</span>
        <span>{copy.change} {format.signed(shown.delta)}</span>
        <span>{copy.total} {format.number(shown.cumulative)}</span>
      </div>
      <div ref={plotRef} className="relative mt-1.5" style={{ height: HEIGHT }}>
        <svg
          role="img"
          aria-label={chartLabel}
          width="100%"
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          className="tabular block text-[11px]"
          fill="var(--ink-muted)"
        >
          {plot(copy.total, totals, totalY, TOTAL.top)}
          {plot(copy.added, counts, addedY, ADDED.top)}
          <line
            data-testid="library-growth-cursor"
            x1={round(shown.x)}
            x2={round(shown.x)}
            y1={TOTAL.top}
            y2={ADDED.bottom}
            stroke="var(--ink-faint)"
            strokeDasharray="2 3"
          />
          {marks.map((mark, i) => {
            const height = mark.added > 0 ? Math.max(2, ADDED.bottom - addedY(mark.added)) : 0;
            const radius = Math.min(3, bar / 2, height);
            const x = mark.x - bar / 2;
            const top = ADDED.bottom - height;
            const isPeak = mark.month === peakMonth?.month;
            return (
              height > 0 && (
                <path
                  key={mark.month}
                  data-testid="library-growth-bar"
                  data-month={mark.month}
                  data-peak={isPeak || undefined}
                  // Rounded at the value only, flat on the baseline.
                  d={`M${round(x)} ${ADDED.bottom}V${round(top + radius)}q0 ${-radius} ${radius} ${-radius}h${round(bar - 2 * radius)}q${radius} 0 ${radius} ${radius}V${ADDED.bottom}Z`}
                  fill={isPeak ? "var(--starlight)" : "currentColor"}
                  opacity={isPeak || i === index ? 1 : 0.6}
                />
              )
            );
          })}
          <polyline
            data-testid="library-growth-line"
            points={marks.map((mark) => `${round(mark.x)},${round(totalY(mark.cumulative))}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={round(shown.x)}
            cy={round(totalY(shown.cumulative))}
            r={4}
            fill="currentColor"
            stroke="var(--surface)"
            strokeWidth={2}
          />
          {labelled.map((mark, i) => {
            const year = mark.month.slice(0, 4);
            const newYear = year !== labelled[i - 1]?.month.slice(0, 4);
            return (
              <g key={mark.month} data-testid="library-growth-label" textAnchor="middle">
                <text x={round(mark.x)} y={ADDED.bottom + 16}>{format.short(mark.month)}</text>
                {newYear && <text x={round(mark.x)} y={ADDED.bottom + 30}>{year}</text>}
              </g>
            );
          })}
        </svg>
        {/* Lies over the drawing instead of around it: a slider has no text of its own. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label={copy.month}
          aria-valuemin={1}
          aria-valuemax={marks.length}
          aria-valuenow={index + 1}
          aria-valuetext={valueText}
          data-testid="library-growth-slider"
          className="absolute inset-0 cursor-crosshair touch-pan-y rounded-[var(--radius-xs)]"
          onPointerDown={pickAt}
          onPointerMove={pickAt}
          onKeyDown={onKeyDown}
        />
      </div>

      {timeline.addedInRange === 0 ? (
        <p data-testid="library-growth-quiet" className="m-0 mt-3 text-[12.5px] text-[var(--ink-muted)]">
          {copy.quiet}
        </p>
      ) : (
        <div className="mt-4 border-0 border-t border-solid border-[var(--divider)] pt-3">
          <p className="m-0 text-[12px] text-[var(--ink-muted)]">{copy.shiftHint(half)}</p>
          <div className="mt-2.5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {shiftList("languages", timeline.languages)}
            {shiftList("topics", timeline.topics)}
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-0 border-t border-solid border-[var(--divider)] pt-3">
        <details className="min-w-0 grow basis-[240px]" data-testid="library-growth-table">
          <summary className="w-fit cursor-pointer rounded-[var(--radius-xs)] py-1 text-[12.5px] font-medium text-[var(--ink-secondary)] [@media(hover:none)]:py-2.5">
            {copy.table}
          </summary>
          <table className="tabular mt-1 w-full border-collapse text-right text-[12px] text-[var(--ink-secondary)] [&_td]:py-1 [&_th]:py-1 [&_th]:font-medium [&_tr>*+*]:pl-2">
            <caption className="sr-only">{`${copy.title}, ${span}`}</caption>
            <thead>
              <tr className="align-bottom text-[var(--ink-muted)]">
                <th scope="col" className="text-left">{copy.month}</th>
                <th scope="col">{copy.added}</th>
                <th scope="col">{copy.change}</th>
                <th scope="col">{copy.total}</th>
                <th scope="col">{copy.archived}</th>
              </tr>
            </thead>
            <tbody>
              {months.map((month) => (
                <tr key={month.month} className="border-0 border-t border-solid border-[var(--divider)]">
                  <th scope="row" className="text-left">{format.long(month.month)}</th>
                  <td>{format.number(month.added)}</td>
                  <td>{format.signed(month.delta)}</td>
                  <td>{format.number(month.cumulative)}</td>
                  <td>{format.number(month.archived)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <button
          type="button"
          data-testid="library-growth-copy"
          onClick={() => void copySummary()}
          className="btn-secondary shrink-0 [@media(hover:none)]:min-h-10"
          style={{ height: 28, padding: "0 10px", fontSize: 12.5 }}
        >
          {copy.copy}
        </button>
      </div>
      <p role="status" data-testid="library-growth-copy-status" className="m-0 text-[12px] text-[var(--ink-secondary)]">
        {copyState !== "idle" && (copyState === "copied" ? copy.copied : copy.copyFailed)}
      </p>
      <div className="mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
        <p className="m-0">{copy.note}</p>
        {skipped}
      </div>
    </section>
  );
});
