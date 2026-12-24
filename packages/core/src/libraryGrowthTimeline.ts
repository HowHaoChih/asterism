/**
 * How a star library grew: projects added per month, the running total, streaks, and which
 * languages and topics gained or lost ground.
 *
 * Pure and deterministic: with a fixed `referenceDate` the result depends on the set of records
 * only, never on their order, the machine's time zone or its locale. Months are UTC months.
 *
 * The input is the library of today. A project that was removed again is unknown here, so the
 * running total counts what is still in the library and is not a history of its size.
 */

export const LIBRARY_GROWTH_RANGES = [6, 12, 24] as const;
export type LibraryGrowthRange = (typeof LIBRARY_GROWTH_RANGES)[number];
export const DEFAULT_LIBRARY_GROWTH_RANGE: LibraryGrowthRange = 12;

export const LIBRARY_GROWTH_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type LibraryGrowthLocale = (typeof LIBRARY_GROWTH_LOCALES)[number];

export interface LibraryGrowthRepoInput {
  /** `owner/name`; matched case-insensitively. */
  fullName: string;
  /** ISO 8601. Without an offset it is read as UTC. */
  starredAt?: string | null;
  language?: string | null;
  topics?: readonly string[] | null;
  /** Archived today; when that happened is unknown. */
  archived?: boolean | null;
}

export interface LibraryGrowthMonth {
  /** `YYYY-MM`. */
  month: string;
  added: number;
  /** Change in `added` against the month before, also for the first month of the range. */
  delta: number;
  /** Dated projects added up to the end of this month, including those before the range. */
  cumulative: number;
  /** Projects of `added` that are archived today. */
  archived: number;
}

export interface LibraryGrowthStreak {
  /** Consecutive months with at least one addition. */
  months: number;
  start: string;
  end: string;
}

/** The part of the additions one language or topic had in each half of the range. */
export interface LibraryGrowthShift {
  name: string;
  recentCount: number;
  earlierCount: number;
  /** Whole percent of the additions with a known language, or with topics. */
  recentShare: number;
  earlierShare: number;
  /** `recentShare - earlierShare`, in percentage points. */
  points: number;
}

export interface LibraryGrowthShifts {
  /** False when either half has fewer than `LIBRARY_GROWTH_MIN_SAMPLE` additions to compare. */
  comparable: boolean;
  /** Largest gain first, at most three. */
  rising: LibraryGrowthShift[];
  /** Largest loss first, at most three. */
  fading: LibraryGrowthShift[];
}

export interface LibraryGrowthTimeline {
  range: LibraryGrowthRange;
  /** Exactly `range` months, oldest first. The last one is the running month. */
  months: LibraryGrowthMonth[];
  /** Distinct projects, with or without a usable date. */
  totalRepos: number;
  /** Projects on the timeline; equals the last `cumulative`. */
  datedRepos: number;
  /** Left out: no readable date, or one before GitHub existed. */
  undatedRepos: number;
  /** Left out: only dated in the future. */
  futureRepos: number;
  addedInRange: number;
  /** `addedInRange` per month, with one decimal. */
  averagePerMonth: number;
  /** Projects of `addedInRange` that are archived today. */
  archivedInRange: number;
  /** Additions in the newer and in the older half of the range. */
  recentAdded: number;
  earlierAdded: number;
  /** The month of the range with the most additions, the latest on a tie; null without any. */
  peakMonth: { month: string; added: number } | null;
  /** Over the whole history, not only the range; the latest on a tie. */
  longestStreak: LibraryGrowthStreak | null;
  /** Ends this month, or last month while this one has no addition yet. */
  currentStreak: LibraryGrowthStreak | null;
  languages: LibraryGrowthShifts;
  topics: LibraryGrowthShifts;
}

export interface LibraryGrowthOptions {
  /** 6, 12 or 24 months; anything else becomes 12. */
  range?: LibraryGrowthRange;
  /** Defaults to the current time, also when it cannot be read as a date. */
  referenceDate?: Date | string;
}

/** Fewer additions than this in one half say nothing about a change of taste. */
export const LIBRARY_GROWTH_MIN_SAMPLE = 3;

const MS_PER_DAY = 86_400_000;
/** GitHub opened in 2008. Earlier dates are placeholders such as 1970-01-01. */
const FIRST_MONTH = 2008 * 12;
const MAX_SHIFTS = 3;
const MAX_NAME_LENGTH = 50;

const ISO_PATTERN =
  /^(\d{4})-(\d\d)-(\d\d)(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d+)?)?(?:Z|([+-])([01]\d|2[0-3]):?([0-5]\d))?)?$/i;

/** Epoch milliseconds, or NaN. `Date.parse` alone takes "1" and reads some forms as local time. */
function parseIso(value: unknown): number {
  const match = typeof value === "string" ? ISO_PATTERN.exec(value.trim()) : null;
  if (!match) return Number.NaN;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const midnight = Date.UTC(Number(match[1]), month - 1, day);
  // February 30th would become March 2nd.
  const date = new Date(midnight);
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return Number.NaN;
  const offset = (Number(match[8] ?? 0) * 60 + Number(match[9] ?? 0)) * (match[7] === "-" ? -1 : 1);
  const minutes = Number(match[4] ?? 0) * 60 + Number(match[5] ?? 0) - offset;
  return midnight + minutes * 60_000 + Number(match[6] ?? 0) * 1000;
}

/** Months since year 0, so that neighbours differ by one across a new year. */
function monthIndex(ms: number): number {
  const date = new Date(ms);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
}

function monthKey(index: number): string {
  const year = String(Math.floor(index / 12)).padStart(4, "0");
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}`;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A name without control and bidi characters, or "" for anything that is not a short text. */
function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return name.length <= MAX_NAME_LENGTH ? name : "";
}

interface Project {
  /** Month index, or null without a usable date. */
  month: number | null;
  /** Epoch milliseconds of the earliest usable date. */
  at: number;
  future: boolean;
  language: string;
  topics: Set<string>;
  archived: boolean;
}

/** One project per name. Of several records the earliest date counts, and their facts are merged. */
function collectProjects(repos: unknown, now: number, thisMonth: number): Project[] {
  const projects = new Map<string, Project>();
  for (const repo of Array.isArray(repos) ? (repos as Array<LibraryGrowthRepoInput | null>) : []) {
    const key = typeof repo?.fullName === "string" ? repo.fullName.trim().toLowerCase() : "";
    if (!repo || !key) continue;
    let project = projects.get(key);
    if (!project) {
      project = {
        month: null,
        at: Infinity,
        future: false,
        language: "",
        topics: new Set(),
        archived: false,
      };
      projects.set(key, project);
    }

    const at = parseIso(repo.starredAt);
    if (at > now + MS_PER_DAY) {
      project.future = true;
    } else if (at < project.at && monthIndex(at) >= FIRST_MONTH) {
      project.at = at;
      // A day of tolerance for clocks that run ahead must not open a month that has not begun.
      project.month = Math.min(monthIndex(at), thisMonth);
    }

    const language = cleanName(repo.language);
    if (language && (!project.language || language < project.language)) project.language = language;
    for (const raw of Array.isArray(repo.topics) ? repo.topics : []) {
      const topic = cleanName(raw).toLowerCase();
      if (topic) project.topics.add(topic);
    }
    if (repo.archived === true) project.archived = true;
  }
  return [...projects.values()];
}

/** Compares the newer with the older half. `namesOf` lists what one project counts for. */
function computeShifts(
  recent: readonly Project[],
  earlier: readonly Project[],
  namesOf: (project: Project) => Iterable<string>,
): LibraryGrowthShifts {
  // Counted without regard to case; the smallest spelling is shown, whatever the order.
  const counts = new Map<string, { name: string; recent: number; earlier: number }>();
  const tally = (projects: readonly Project[], half: "recent" | "earlier") => {
    let known = 0;
    for (const project of projects) {
      let hasName = false;
      for (const name of namesOf(project)) {
        hasName = true;
        const key = name.toLowerCase();
        let count = counts.get(key);
        if (!count) counts.set(key, (count = { name, recent: 0, earlier: 0 }));
        if (name < count.name) count.name = name;
        count[half] += 1;
      }
      if (hasName) known += 1;
    }
    return known;
  };
  const recentTotal = tally(recent, "recent");
  const earlierTotal = tally(earlier, "earlier");
  if (Math.min(recentTotal, earlierTotal) < LIBRARY_GROWTH_MIN_SAMPLE) {
    return { comparable: false, rising: [], fading: [] };
  }

  const shifts = [...counts.values()]
    // A single project is no trend.
    .filter((count) => Math.max(count.recent, count.earlier) > 1)
    .map((count): LibraryGrowthShift => {
      const recentShare = Math.round((count.recent / recentTotal) * 100);
      const earlierShare = Math.round((count.earlier / earlierTotal) * 100);
      return {
        name: count.name,
        recentCount: count.recent,
        earlierCount: count.earlier,
        recentShare,
        earlierShare,
        points: recentShare - earlierShare,
      };
    });
  const pick = (sign: 1 | -1) =>
    shifts
      .filter((shift) => shift.points * sign > 0)
      .sort(
        (a, b) =>
          (b.points - a.points) * sign ||
          b.recentCount + b.earlierCount - (a.recentCount + a.earlierCount) ||
          compareText(a.name, b.name),
      )
      .slice(0, MAX_SHIFTS);
  return { comparable: true, rising: pick(1), fading: pick(-1) };
}

/** The longest and the running streak of the months with additions. */
function computeStreaks(active: ReadonlySet<number>, thisMonth: number) {
  let longest: LibraryGrowthStreak | null = null;
  let current: LibraryGrowthStreak | null = null;
  for (const start of [...active].sort((a, b) => a - b)) {
    if (active.has(start - 1)) continue;
    let end = start;
    while (active.has(end + 1)) end += 1;
    const streak = { months: end - start + 1, start: monthKey(start), end: monthKey(end) };
    if (!longest || streak.months >= longest.months) longest = streak;
    if (end >= thisMonth - 1) current = streak;
  }
  return { longestStreak: longest, currentStreak: current };
}

export function computeLibraryGrowthTimeline(
  repos: readonly LibraryGrowthRepoInput[],
  options: LibraryGrowthOptions = {},
): LibraryGrowthTimeline {
  const range = LIBRARY_GROWTH_RANGES.find((months) => months === options.range) ?? DEFAULT_LIBRARY_GROWTH_RANGE;
  const { referenceDate } = options;
  const reference = referenceDate instanceof Date ? referenceDate.getTime() : parseIso(referenceDate);
  const now = Number.isFinite(reference) ? reference : Date.now();
  const thisMonth = monthIndex(now);
  const firstMonth = thisMonth - range + 1;
  const middle = firstMonth + range / 2;

  const projects = collectProjects(repos, now, thisMonth);
  const added = new Map<number, number>();
  const archived = new Map<number, number>();
  const recent: Project[] = [];
  const earlier: Project[] = [];
  let baseline = 0;
  let datedRepos = 0;
  let futureRepos = 0;
  for (const project of projects) {
    const { month } = project;
    if (month === null) {
      if (project.future) futureRepos += 1;
      continue;
    }
    datedRepos += 1;
    added.set(month, (added.get(month) ?? 0) + 1);
    if (project.archived) archived.set(month, (archived.get(month) ?? 0) + 1);
    if (month < firstMonth) baseline += 1;
    else if (month < middle) earlier.push(project);
    else recent.push(project);
  }

  let cumulative = baseline;
  let peakMonth: LibraryGrowthTimeline["peakMonth"] = null;
  const months = Array.from({ length: range }, (_, i): LibraryGrowthMonth => {
    const index = firstMonth + i;
    const count = added.get(index) ?? 0;
    cumulative += count;
    const month = monthKey(index);
    if (count > 0 && count >= (peakMonth?.added ?? 0)) peakMonth = { month, added: count };
    return {
      month,
      added: count,
      delta: count - (added.get(index - 1) ?? 0),
      cumulative,
      archived: archived.get(index) ?? 0,
    };
  });

  const addedInRange = recent.length + earlier.length;
  return {
    range,
    months,
    totalRepos: projects.length,
    datedRepos,
    undatedRepos: projects.length - datedRepos - futureRepos,
    futureRepos,
    addedInRange,
    averagePerMonth: Math.round((addedInRange / range) * 10) / 10,
    archivedInRange: months.reduce((sum, month) => sum + month.archived, 0),
    recentAdded: recent.length,
    earlierAdded: earlier.length,
    peakMonth,
    ...computeStreaks(new Set(added.keys()), thisMonth),
    languages: computeShifts(recent, earlier, ({ language }) => (language ? [language] : [])),
    topics: computeShifts(recent, earlier, ({ topics }) => topics),
  };
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

interface SummaryCopy {
  title: string;
  /** Between a label and its value. */
  colon: string;
  /** Between the items of a list. */
  comma: string;
  period: string;
  added: string;
  addedValue: (count: string, average: string) => string;
  total: string;
  trend: string;
  trendValue: (half: number, recent: string, earlier: string, change: string) => string;
  peak: string;
  longest: string;
  current: string;
  streak: (months: number) => string;
  none: string;
  archived: string;
  archivedValue: (count: string, added: string) => string;
  languages: string;
  topics: string;
  points: (value: string) => string;
  noShift: string;
  tooFew: string;
  skipped: string;
  skippedValue: (undated: string, future: string) => string;
  columns: readonly [string, string, string, string];
  empty: string;
  note: string;
}

const COPY: Record<LibraryGrowthLocale, SummaryCopy> = {
  "zh-TW": {
    title: "我的清單成長時間軸",
    colon: "：",
    comma: "、",
    period: "期間（UTC）",
    added: "期間新增",
    addedValue: (count, average) => `${count} 個專案，平均每月 ${average} 個`,
    total: "期末累計",
    trend: "前後對比",
    trendValue: (half, recent, earlier, change) =>
      `最近 ${half} 個月 ${recent} 個，之前 ${half} 個月 ${earlier} 個（${change}）`,
    peak: "新增最多的月份",
    longest: "最長連續新增",
    current: "目前連續新增",
    streak: (months) => `${months} 個月`,
    none: "無",
    archived: "已封存",
    archivedValue: (count, added) => `新增的 ${added} 個專案中有 ${count} 個現已封存`,
    languages: "語言占比變化",
    topics: "主題占比變化",
    points: (value) => `${value} 個百分點`,
    noShift: "沒有明顯變化",
    tooFew: "新增的專案太少，無法比較",
    skipped: "未列入",
    skippedValue: (undated, future) => `${undated} 個沒有可用日期，${future} 個日期在未來`,
    columns: ["月份", "新增", "較上月", "累計"],
    empty: "還沒有可繪製的加入日期。",
    note: "只計入目前仍在清單中的專案；最後一個月尚未結束。",
  },
  "zh-CN": {
    title: "我的清单成长时间线",
    colon: "：",
    comma: "、",
    period: "期间（UTC）",
    added: "期间新增",
    addedValue: (count, average) => `${count} 个项目，平均每月 ${average} 个`,
    total: "期末累计",
    trend: "前后对比",
    trendValue: (half, recent, earlier, change) =>
      `最近 ${half} 个月 ${recent} 个，之前 ${half} 个月 ${earlier} 个（${change}）`,
    peak: "新增最多的月份",
    longest: "最长连续新增",
    current: "目前连续新增",
    streak: (months) => `${months} 个月`,
    none: "无",
    archived: "已归档",
    archivedValue: (count, added) => `新增的 ${added} 个项目中有 ${count} 个现已归档`,
    languages: "语言占比变化",
    topics: "主题占比变化",
    points: (value) => `${value} 个百分点`,
    noShift: "没有明显变化",
    tooFew: "新增的项目太少，无法比较",
    skipped: "未计入",
    skippedValue: (undated, future) => `${undated} 个没有可用日期，${future} 个日期在未来`,
    columns: ["月份", "新增", "较上月", "累计"],
    empty: "还没有可绘制的加入日期。",
    note: "只计入目前仍在清单中的项目；最后一个月尚未结束。",
  },
  en: {
    title: "Library growth timeline",
    colon: ": ",
    comma: ", ",
    period: "Period (UTC)",
    added: "Added",
    addedValue: (count, average) => `${count} ${count === "1" ? "project" : "projects"}, ${average} a month on average`,
    total: "Total at the end",
    trend: "Before and after",
    trendValue: (half, recent, earlier, change) =>
      `${recent} in the last ${half} months, ${earlier} in the ${half} months before (${change})`,
    peak: "Busiest month",
    longest: "Longest streak",
    current: "Current streak",
    streak: (months) => `${months} ${months === 1 ? "month" : "months"}`,
    none: "none",
    archived: "Archived",
    archivedValue: (count, added) => `${count} of the ${added} added are archived today`,
    languages: "Language shift",
    topics: "Topic shift",
    points: (value) => `${value} points`,
    noShift: "no clear change",
    tooFew: "too few additions to compare",
    skipped: "Left out",
    skippedValue: (undated, future) => `${undated} without a usable date, ${future} dated in the future`,
    columns: ["Month", "Added", "Change", "Total"],
    empty: "There are no dates to chart yet.",
    note: "Counts projects that are still in the library. The last month is not over yet.",
  },
  ja: {
    title: "マイリストの成長タイムライン",
    colon: "：",
    comma: "、",
    period: "期間（UTC）",
    added: "期間中の追加",
    addedValue: (count, average) => `${count} 件（月平均 ${average} 件）`,
    total: "期末の累計",
    trend: "前後の比較",
    trendValue: (half, recent, earlier, change) =>
      `直近 ${half} か月は ${recent} 件、その前の ${half} か月は ${earlier} 件（${change}）`,
    peak: "追加が最も多い月",
    longest: "最長の連続追加",
    current: "現在の連続追加",
    streak: (months) => `${months} か月`,
    none: "なし",
    archived: "アーカイブ済み",
    archivedValue: (count, added) => `追加した ${added} 件のうち ${count} 件が現在アーカイブ済み`,
    languages: "言語の割合の変化",
    topics: "トピックの割合の変化",
    points: (value) => `${value} ポイント`,
    noShift: "目立った変化なし",
    tooFew: "追加が少ないため比較できません",
    skipped: "対象外",
    skippedValue: (undated, future) => `有効な日付なし ${undated} 件、未来の日付 ${future} 件`,
    columns: ["月", "追加", "前月比", "累計"],
    empty: "グラフにできる追加日がまだありません。",
    note: "現在もマイリストにあるプロジェクトだけを数えています。最後の月はまだ終わっていません。",
  },
  ko: {
    title: "내 목록 성장 타임라인",
    colon: ": ",
    comma: ", ",
    period: "기간(UTC)",
    added: "기간 내 추가",
    addedValue: (count, average) => `프로젝트 ${count}개, 월평균 ${average}개`,
    total: "기간 말 누적",
    trend: "전후 비교",
    trendValue: (half, recent, earlier, change) =>
      `최근 ${half}개월 ${recent}개, 그 이전 ${half}개월 ${earlier}개 (${change})`,
    peak: "가장 많이 추가한 달",
    longest: "최장 연속 추가",
    current: "현재 연속 추가",
    streak: (months) => `${months}개월`,
    none: "없음",
    archived: "보관됨",
    archivedValue: (count, added) => `추가한 ${added}개 중 ${count}개가 현재 보관된 상태`,
    languages: "언어 비중 변화",
    topics: "토픽 비중 변화",
    points: (value) => `${value}포인트`,
    noShift: "뚜렷한 변화 없음",
    tooFew: "추가한 프로젝트가 적어 비교할 수 없음",
    skipped: "제외",
    skippedValue: (undated, future) => `사용할 수 있는 날짜 없음 ${undated}개, 미래 날짜 ${future}개`,
    columns: ["월", "추가", "전월 대비", "누적"],
    empty: "아직 차트로 그릴 추가 날짜가 없습니다.",
    note: "현재 목록에 있는 프로젝트만 셉니다. 마지막 달은 아직 끝나지 않았습니다.",
  },
};

/** The supported locale for a tag such as `zh-Hant` or `ja-JP`; English for anything unknown. */
export function resolveLibraryGrowthLocale(locale: unknown): LibraryGrowthLocale {
  const tag = typeof locale === "string" ? locale.trim().toLowerCase().replace(/_/g, "-") : "";
  if (/^zh(-|$)/.test(tag)) return /^zh-(cn|sg|hans)/.test(tag) ? "zh-CN" : "zh-TW";
  const [language] = tag.split("-");
  return language === "ja" || language === "ko" ? language : "en";
}

const formatCount = (value: number) => String(value).replace(/\B(?=(\d{3})+$)/g, ",");
const formatSigned = (value: number) =>
  value === 0 ? "0" : `${value > 0 ? "+" : "−"}${formatCount(Math.abs(value))}`;
const escapeMarkdown = (text: string) => text.replace(/[\\`*_~[\]<>|&]/g, "\\$&");

export interface LibraryGrowthSummaryOptions {
  /** Unknown locales read English. */
  locale?: string;
  /** Markdown adds a table with every month. Defaults to Markdown. */
  format?: "markdown" | "text";
}

/** The timeline in words, for the clipboard. It names languages and topics, never a project. */
export function formatLibraryGrowthSummary(
  timeline: LibraryGrowthTimeline,
  options: LibraryGrowthSummaryOptions = {},
): string {
  const copy = COPY[resolveLibraryGrowthLocale(options.locale)];
  const markdown = options.format !== "text";
  const { months, peakMonth, addedInRange } = timeline;
  const heading = markdown ? `## ${copy.title}` : copy.title;
  const skipped =
    timeline.undatedRepos + timeline.futureRepos > 0
      ? copy.skippedValue(formatCount(timeline.undatedRepos), formatCount(timeline.futureRepos))
      : null;
  const line = (label: string, value: string) =>
    markdown ? `- **${label}**${copy.colon}${value}` : `${label}${copy.colon}${value}`;

  if (timeline.datedRepos === 0) {
    return [heading, "", copy.empty, ...(skipped ? ["", line(copy.skipped, skipped)] : []), ""].join("\n");
  }

  const span = (streak: LibraryGrowthStreak | null) =>
    streak ? `${copy.streak(streak.months)} (${streak.start} – ${streak.end})` : copy.none;
  const shifts = ({ comparable, rising, fading }: LibraryGrowthShifts) => {
    if (!comparable) return copy.tooFew;
    const items = [...rising, ...fading].map(({ name, earlierShare, recentShare, points }) => {
      const shown = markdown ? escapeMarkdown(name) : name;
      return `${shown} ${earlierShare}% → ${recentShare}% (${copy.points(formatSigned(points))})`;
    });
    return items.length > 0 ? items.join(copy.comma) : copy.noShift;
  };

  const lines = [
    line(copy.period, `${months[0].month} – ${months[months.length - 1].month}`),
    line(copy.added, copy.addedValue(formatCount(addedInRange), String(timeline.averagePerMonth))),
    line(copy.total, formatCount(timeline.datedRepos)),
    line(
      copy.trend,
      copy.trendValue(
        timeline.range / 2,
        formatCount(timeline.recentAdded),
        formatCount(timeline.earlierAdded),
        formatSigned(timeline.recentAdded - timeline.earlierAdded),
      ),
    ),
    line(copy.peak, peakMonth ? `${peakMonth.month} (${formatCount(peakMonth.added)})` : copy.none),
    line(copy.longest, span(timeline.longestStreak)),
    line(copy.current, span(timeline.currentStreak)),
    ...(addedInRange > 0
      ? [
          line(copy.archived, copy.archivedValue(formatCount(timeline.archivedInRange), formatCount(addedInRange))),
          line(copy.languages, shifts(timeline.languages)),
          line(copy.topics, shifts(timeline.topics)),
        ]
      : []),
    ...(skipped ? [line(copy.skipped, skipped)] : []),
  ];
  const table = markdown
    ? [
        "",
        `| ${copy.columns.join(" | ")} |`,
        "| --- | ---: | ---: | ---: |",
        ...months.map(
          (m) =>
            `| ${m.month} | ${formatCount(m.added)} | ${formatSigned(m.delta)} | ${formatCount(m.cumulative)} |`,
        ),
      ]
    : [];
  return [heading, "", ...lines, ...table, "", copy.note, ""].join("\n");
}
