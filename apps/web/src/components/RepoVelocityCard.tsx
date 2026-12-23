import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  ArrowRight,
  CaretDoubleUp,
  ClockCounterClockwise,
  TrendDown,
  TrendUp,
  type Icon,
} from "@phosphor-icons/react";
import { normalizeLocale, type SupportedLocale } from "@asterism/core";
// Imported by path because the core index does not export this module yet.
import {
  MAX_MILESTONE_DAYS,
  averageDailyGainOver,
  computeRepoVelocity,
  type RepoVelocityMilestone,
  type RepoVelocityPoint,
  type StarSnapshotPoint,
  type VelocityPhase,
} from "../../../../packages/core/src/repoVelocity.ts";

export interface RepoVelocityCardProps {
  snapshots: readonly StarSnapshotPoint[];
  /** Unknown locales fall back to English. */
  locale?: string;
  className?: string;
}

/** Every value arrives formatted; the raw count beside it only picks the plural. */
interface VelocityCopy {
  title: string;
  phases: Record<VelocityPhase, string>;
  average: string;
  last7: string;
  last30: string;
  perDay: (gain: string) => string;
  milestone: (target: string) => string;
  remaining: (stars: string, count: number) => string;
  eta: (days: string, count: number) => string;
  etaCapped: string;
  etaNone: string;
  milestonesDone: string;
  chart: (from: string, to: string) => string;
  stars: (stars: string, count: number) => string;
  firstPoint: string;
  dayGain: (gain: string) => string;
  gapGain: (gain: string, days: string) => string;
  emptyTitle: string;
  emptyBody: string;
}

const COPY: Record<SupportedLocale, VelocityCopy> = {
  "zh-TW": {
    title: "星數動能",
    phases: {
      surging: "爆發成長",
      accelerating: "加速成長",
      steady: "穩健",
      cooling: "趨緩",
      insufficient: "資料不足",
    },
    average: "日均增量",
    last7: "近 7 日",
    last30: "近 30 日",
    perDay: (gain) => `${gain}／日`,
    milestone: (target) => `下個里程碑：${target} 星`,
    remaining: (stars) => `還差 ${stars} 星`,
    eta: (days) => `依近期速度約 ${days} 天`,
    etaCapped: "依近期速度需 10 年以上",
    etaNone: "近期沒有成長，無法預估",
    milestonesDone: "已超越所有里程碑",
    chart: (from, to) => `${from} 至 ${to} 的星數走勢`,
    stars: (stars) => `${stars} 星`,
    firstPoint: "第一筆紀錄",
    dayGain: (gain) => `單日 ${gain}`,
    gapGain: (gain, days) => `${days} 天平均每日 ${gain}`,
    emptyTitle: "還看不出走勢",
    emptyBody: "累積至少兩天的星數紀錄後，這裡會顯示成長速度。",
  },
  "zh-CN": {
    title: "星标动能",
    phases: {
      surging: "爆发增长",
      accelerating: "加速增长",
      steady: "稳健",
      cooling: "趋缓",
      insufficient: "数据不足",
    },
    average: "日均增量",
    last7: "近 7 天",
    last30: "近 30 天",
    perDay: (gain) => `${gain}/天`,
    milestone: (target) => `下个里程碑：${target} 星`,
    remaining: (stars) => `还差 ${stars} 星`,
    eta: (days) => `按近期速度约 ${days} 天`,
    etaCapped: "按近期速度需 10 年以上",
    etaNone: "近期没有增长，无法预估",
    milestonesDone: "已超越所有里程碑",
    chart: (from, to) => `${from} 至 ${to} 的星标走势`,
    stars: (stars) => `${stars} 星`,
    firstPoint: "第一条记录",
    dayGain: (gain) => `单日 ${gain}`,
    gapGain: (gain, days) => `${days} 天平均每天 ${gain}`,
    emptyTitle: "还看不出走势",
    emptyBody: "积累至少两天的星标记录后，这里会显示增长速度。",
  },
  en: {
    title: "Star velocity",
    phases: {
      surging: "Surging",
      accelerating: "Accelerating",
      steady: "Steady",
      cooling: "Cooling",
      insufficient: "Not enough data",
    },
    average: "Daily average",
    last7: "Last 7 days",
    last30: "Last 30 days",
    perDay: (gain) => `${gain}/day`,
    milestone: (target) => `Next milestone: ${target} stars`,
    remaining: (stars, count) => `${stars} ${count === 1 ? "star" : "stars"} to go`,
    eta: (days, count) => `About ${days} ${count === 1 ? "day" : "days"} at the recent pace`,
    etaCapped: "Over 10 years at the recent pace",
    etaNone: "No recent growth to estimate from",
    milestonesDone: "Past every milestone",
    chart: (from, to) => `Stars from ${from} to ${to}`,
    stars: (stars, count) => `${stars} ${count === 1 ? "star" : "stars"}`,
    firstPoint: "First record",
    dayGain: (gain) => `${gain} that day`,
    gapGain: (gain, days) => `${gain} a day over ${days} days`,
    emptyTitle: "No trend yet",
    emptyBody: "Growth shows up here once stars are recorded on at least two days.",
  },
  ja: {
    title: "スターの勢い",
    phases: {
      surging: "急成長",
      accelerating: "加速中",
      steady: "安定",
      cooling: "減速",
      insufficient: "データ不足",
    },
    average: "1日平均",
    last7: "直近7日",
    last30: "直近30日",
    perDay: (gain) => `${gain}/日`,
    milestone: (target) => `次の節目：${target} スター`,
    remaining: (stars) => `あと ${stars} スター`,
    eta: (days) => `最近のペースで約 ${days} 日`,
    etaCapped: "最近のペースでは10年以上",
    etaNone: "最近の増加がなく予測できません",
    milestonesDone: "すべての節目を達成済み",
    chart: (from, to) => `${from} から ${to} までのスター数の推移`,
    stars: (stars) => `${stars} スター`,
    firstPoint: "最初の記録",
    dayGain: (gain) => `この日 ${gain}`,
    gapGain: (gain, days) => `${days} 日間の1日平均 ${gain}`,
    emptyTitle: "まだ傾向は出ていません",
    emptyBody: "2日分以上のスター数が記録されると、成長の速さを表示します。",
  },
  ko: {
    title: "스타 증가 속도",
    phases: {
      surging: "급성장",
      accelerating: "가속 중",
      steady: "안정",
      cooling: "둔화",
      insufficient: "데이터 부족",
    },
    average: "일평균 증가",
    last7: "최근 7일",
    last30: "최근 30일",
    perDay: (gain) => `${gain}/일`,
    milestone: (target) => `다음 목표: 스타 ${target}개`,
    remaining: (stars) => `${stars}개 남음`,
    eta: (days) => `최근 속도로 약 ${days}일`,
    etaCapped: "최근 속도로 10년 이상",
    etaNone: "최근 증가가 없어 예측할 수 없음",
    milestonesDone: "모든 목표를 달성함",
    chart: (from, to) => `${from}부터 ${to}까지의 스타 추이`,
    stars: (stars) => `스타 ${stars}개`,
    firstPoint: "첫 기록",
    dayGain: (gain) => `당일 ${gain}`,
    gapGain: (gain, days) => `${days}일간 하루 평균 ${gain}`,
    emptyTitle: "아직 추세가 없습니다",
    emptyBody: "이틀 이상의 스타 수가 기록되면 증가 속도가 표시됩니다.",
  },
};

const PHASE_ICONS: Record<VelocityPhase, Icon> = {
  surging: CaretDoubleUp,
  accelerating: TrendUp,
  steady: ArrowRight,
  cooling: TrendDown,
  insufficient: ClockCounterClockwise,
};

const WIDTH = 320;
const HEIGHT = 112;
const PADDING = 8;
const DAY_MS = 86_400_000;
/** Above this many points the nodes shrink so that they do not merge into a band. */
const DENSE_POINTS = 45;

const round = (value: number) => Math.round(value * 100) / 100;

/** The x axis is proportional to time, so days without a snapshot show as a wider step. */
function layoutPoints(points: readonly RepoVelocityPoint[]): { x: number; y: number }[] {
  const days = points.map((point) => Date.parse(point.dateKey) / DAY_MS);
  const stars = points.map((point) => point.stars);
  const min = Math.min(...stars);
  const range = Math.max(...stars) - min;
  const span = days[days.length - 1] - days[0];
  return points.map((point, i) => ({
    x: round(PADDING + ((days[i] - days[0]) / span) * (WIDTH - PADDING * 2)),
    y: round(
      range === 0
        ? HEIGHT / 2
        : HEIGHT - PADDING - ((point.stars - min) / range) * (HEIGHT - PADDING * 2),
    ),
  }));
}

/**
 * Growth of one repository: its phase, daily pace, distance to the next milestone and an area
 * chart of the recorded days. The pointer or the arrow keys pick a day; the lines below the
 * chart keep their height, so nothing moves while days change.
 */
export function RepoVelocityCard({ snapshots, locale, className = "" }: RepoVelocityCardProps) {
  const titleId = useId();
  const language = normalizeLocale(locale, "en");
  const copy = COPY[language];
  const report = useMemo(() => computeRepoVelocity(snapshots), [snapshots]);
  const PhaseIcon = PHASE_ICONS[report.phase];
  const hot = report.phase === "surging" || report.phase === "accelerating";

  return (
    <section
      aria-labelledby={titleId}
      data-testid="repo-velocity-card"
      data-phase={report.phase}
      lang={language}
      className={`card-surface min-w-0 p-4 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="heading-section">
          {copy.title}
        </h3>
        <span data-testid="velocity-phase" className={hot ? "badge-starlight" : "badge-subtle"}>
          <PhaseIcon size={12} weight="bold" aria-hidden="true" />
          {copy.phases[report.phase]}
        </span>
      </div>
      {report.phase === "insufficient" ? (
        <div data-testid="velocity-empty" className="py-6 text-center">
          <p className="text-[13px] font-medium text-[var(--ink-secondary)]">{copy.emptyTitle}</p>
          <p className="mt-1 text-[12px] leading-[1.5] text-[var(--ink-muted)]">{copy.emptyBody}</p>
        </div>
      ) : (
        <>
          <Pace
            copy={copy}
            language={language}
            average={report.avgDailyGain}
            points={report.points}
          />
          <VelocityChart copy={copy} language={language} points={report.points} hot={hot} />
          <Milestone copy={copy} language={language} milestone={report.nextMilestone} />
        </>
      )}
    </section>
  );
}

function signedFormat(language: SupportedLocale): Intl.NumberFormat {
  return new Intl.NumberFormat(language, { signDisplay: "exceptZero", maximumFractionDigits: 1 });
}

interface PartProps {
  copy: VelocityCopy;
  language: SupportedLocale;
}

function Pace({
  copy,
  language,
  average,
  points,
}: PartProps & { average: number; points: readonly RepoVelocityPoint[] }) {
  const signed = signedFormat(language);
  const rates: [string, number | null][] = [
    [copy.average, average],
    [copy.last7, averageDailyGainOver(points, 7)],
    [copy.last30, averageDailyGainOver(points, 30)],
  ];
  return (
    <dl data-testid="velocity-pace" className="mt-3 grid grid-cols-3 gap-3">
      {rates.map(([label, rate]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[11px] leading-[1.4] text-[var(--ink-muted)]">{label}</dt>
          <dd className="tabular mt-0.5 text-[14px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
            {rate === null ? "—" : copy.perDay(signed.format(rate))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Milestone({
  copy,
  language,
  milestone,
}: PartProps & { milestone: RepoVelocityMilestone | null }) {
  const number = new Intl.NumberFormat(language);
  const row = "mt-3 border-t border-[var(--divider)] pt-3 text-[12px] leading-[1.5]";
  if (!milestone) {
    return (
      <p data-testid="velocity-milestone" className={`${row} text-[var(--ink-secondary)]`}>
        {copy.milestonesDone}
      </p>
    );
  }
  const { targetStars, remainingStars, estimatedDays } = milestone;
  let eta: string;
  if (estimatedDays === null) eta = copy.etaNone;
  else if (estimatedDays >= MAX_MILESTONE_DAYS) eta = copy.etaCapped;
  else eta = copy.eta(number.format(estimatedDays), estimatedDays);
  return (
    <div
      data-testid="velocity-milestone"
      className={`${row} tabular flex flex-wrap justify-between gap-x-4 gap-y-0.5`}
    >
      <p className="font-medium text-[var(--ink)]">{copy.milestone(number.format(targetStars))}</p>
      <p className="text-[var(--ink-secondary)]">
        {copy.remaining(number.format(remainingStars), remainingStars)} · {eta}
      </p>
    </div>
  );
}

function VelocityChart({
  copy,
  language,
  points,
  hot,
}: PartProps & { points: readonly RepoVelocityPoint[]; hot: boolean }) {
  const gradientId = `velocity${useId().replace(/\W/g, "")}`;
  // Kept as a date, so that new snapshots do not move the selection to another day.
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const coords = useMemo(() => layoutPoints(points), [points]);

  const last = points.length - 1;
  const picked = points.findIndex((point) => point.dateKey === pickedDate);
  const index = picked === -1 ? last : picked;
  const shown = points[index];
  const at = coords[index];

  const signed = signedFormat(language);
  const stars = copy.stars(new Intl.NumberFormat(language).format(shown.stars), shown.stars);
  let gain = copy.firstPoint;
  if (index > 0) {
    const days = (Date.parse(shown.dateKey) - Date.parse(points[index - 1].dateKey)) / DAY_MS;
    const delta = signed.format(shown.dailyDelta);
    gain = days === 1 ? copy.dayGain(delta) : copy.gapGain(delta, String(days));
  }

  const line = coords.map(({ x, y }) => `${x},${y}`).join(" L");
  const bottom = HEIGHT - 1;
  const area = `M${line} L${coords[last].x},${bottom} L${coords[0].x},${bottom} Z`;
  const color = hot ? "var(--starlight)" : "var(--ink-secondary)";
  const nodeRadius = points.length > DENSE_POINTS ? 1 : 1.75;

  const pickNearest = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / (box.width || WIDTH)) * WIDTH;
    let nearest = 0;
    coords.forEach((point, i) => {
      if (Math.abs(point.x - x) < Math.abs(coords[nearest].x - x)) nearest = i;
    });
    setPickedDate(points[nearest].dateKey);
  };
  const clearPick = () => setPickedDate(null);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    let next: number;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, index - 1);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(last, index + 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    event.stopPropagation();
    setPickedDate(points[next].dateKey);
  };

  return (
    <div className="mt-3">
      <div
        role="slider"
        tabIndex={0}
        aria-label={copy.chart(points[0].dateKey, points[last].dateKey)}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${shown.dateKey}, ${stars}, ${gain}`}
        data-testid="velocity-chart"
        className="block w-full cursor-crosshair touch-pan-y rounded-[var(--radius-xs)]"
        onPointerDown={pickNearest}
        onPointerMove={pickNearest}
        onPointerLeave={clearPick}
        onPointerCancel={clearPick}
        onKeyDown={onKeyDown}
        onBlur={clearPick}
      >
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block h-auto w-full"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: color, stopOpacity: 0.26 }} />
              <stop offset="1" style={{ stopColor: color, stopOpacity: 0.02 }} />
            </linearGradient>
          </defs>
          <path data-testid="velocity-area" d={area} fill={`url(#${gradientId})`} />
          <line
            x1={at.x}
            x2={at.x}
            y1={0}
            y2={bottom}
            stroke="var(--border-strong)"
            strokeWidth={1}
          />
          <path
            data-testid="velocity-line"
            d={`M${line}`}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {coords.map(({ x, y }, i) => (
            <circle
              key={points[i].dateKey}
              data-testid="velocity-node"
              cx={x}
              cy={y}
              r={nodeRadius}
              fill={color}
            />
          ))}
          <circle
            data-testid="velocity-marker"
            cx={at.x}
            cy={at.y}
            r={4}
            fill={color}
            stroke="var(--surface)"
            strokeWidth={1.5}
          />
        </svg>
      </div>
      {/* The slider announces the same in its value text. */}
      <div
        aria-hidden="true"
        data-testid="velocity-detail"
        className="tabular mt-2 h-10 overflow-hidden text-[12px] leading-5 text-[var(--ink-secondary)]"
      >
        <div className="flex h-5 justify-between gap-3 whitespace-nowrap">
          <span>{shown.dateKey}</span>
          <span className="font-semibold text-[var(--ink)]">{stars}</span>
        </div>
        <div className="h-5 truncate text-right">{gain}</div>
      </div>
    </div>
  );
}
