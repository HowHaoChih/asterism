/**
 * Curation milestones: the emotional layer of a star library.
 *
 * Three stories come out of a plain list of starred repositories:
 *  - "on this day": what you starred on the same calendar day in an earlier year;
 *  - nth-star milestones: which project was your 1st, 10th, 100th, ... star;
 *  - early scout gems: projects that were still small when you found them.
 *
 * Everything is pure and local. The reference time is an input, so equal input always gives
 * equal output. Names are matched case-insensitively and the earliest star date wins, unusable
 * or future dates are dropped, and no arithmetic here can produce NaN or Infinity.
 */

/** A starred repository, reduced to what the milestone engine needs. */
export interface MilestoneRepoInput {
  fullName: string;
  /** ISO date of the star. Date-only strings and full timestamps are both accepted. */
  starredAt: string;
  /** Stars the project has today. */
  currentStars?: number;
  /** Stars the project had when it entered the collection; null when unknown. */
  starsAtDiscovery?: number | null;
  language?: string | null;
  description?: string | null;
}

/** A repository starred on the same calendar day in an earlier year. */
export interface OnThisDayMemory {
  fullName: string;
  /** Whole years between the star and the reference year; at least 1. */
  yearsAgo: number;
  /** Star date as `YYYY-MM-DD`. */
  starredDateKey: string;
  language: string | null;
  currentStars: number;
}

/** The project that was the n-th star of the collection. */
export interface NthStarMilestone {
  /** 1, 10, 50, 100, 250, 500, 1000, 2500 or 5000. */
  rank: number;
  fullName: string;
  starredDateKey: string;
  /** Localized ordinal marker, for example `第 100 顆星`. */
  label: string;
}

/** A project that was still small when it was collected and grew a lot afterwards. */
export interface EarlyScoutGem {
  fullName: string;
  starsAtDiscovery: number;
  currentStars: number;
  /** Growth ratio, rounded to one decimal, for example 14.2. */
  growthMultiplier: number;
  starredDateKey: string;
}

export interface CurationMilestonesReport {
  /** Distinct repositories with a usable, non-future star date. */
  totalStarred: number;
  /** Earliest star date as `YYYY-MM-DD`, or null without a usable date. */
  firstStarDateKey: string | null;
  /** At most 5 entries, most distant year first. */
  onThisDay: OnThisDayMemory[];
  /** Ascending by rank; a rank is present only when the collection is large enough. */
  nthMilestones: NthStarMilestone[];
  /** At most 5 entries, biggest growth first. */
  earlyScoutGems: EarlyScoutGem[];
}

export interface CurationMilestonesOptions {
  /** The "today" of the report. Defaults to the current time. */
  referenceDate?: Date | string;
  /** `zh-TW`, `zh-CN`, `en`, `ja` or `ko`. Anything else falls back to English. */
  locale?: string;
  /** Largest star count still considered "early". Default 1000. */
  earlyScoutMaxInitialStars?: number;
  /** Smallest growth ratio that counts as a gem. Default 2 (at least doubled). */
  earlyScoutMinMultiplier?: number;
  /** Extra days of slack around the anniversary. Default 0, which is an exact match. */
  onThisDayToleranceDays?: number;
}

/** Locales with built-in copy. Any other locale falls back to English. */
export const CURATION_MILESTONES_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

export type CurationMilestonesLocale = (typeof CURATION_MILESTONES_LOCALES)[number];

/** The star counts that become their own milestone. */
export const NTH_STAR_RANKS = [1, 10, 50, 100, 250, 500, 1000, 2500, 5000] as const;

export const DEFAULT_EARLY_SCOUT_MAX_INITIAL_STARS = 1000;
export const DEFAULT_EARLY_SCOUT_MIN_MULTIPLIER = 2;
export const MAX_ON_THIS_DAY = 5;
export const MAX_EARLY_SCOUT_GEMS = 5;

/* ------------------------------------------------------------------ *
 * Dates
 * ------------------------------------------------------------------ */

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Days before the first of each month, for a common year and for a leap year. */
const MONTH_OFFSETS_COMMON = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const MONTH_OFFSETS_LEAP = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];

const ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

const CHAR_DASH = 45;
const CHAR_T = 84;
const CHAR_Z = 90;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12) return 0;
  return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

/** The digits in `text[from..to)`, or -1 when any character is not a digit. */
function parseDigits(text: string, from: number, to: number): number {
  let value = 0;
  for (let index = from; index < to; index++) {
    const code = text.charCodeAt(index);
    if (code < 48 || code > 57) return -1;
    value = value * 10 + (code - 48);
  }
  return value;
}

/** Day of the year, 1 for January 1st. */
function dayOfYear(year: number, month: number, day: number): number {
  const offsets = isLeapYear(year) ? MONTH_OFFSETS_LEAP : MONTH_OFFSETS_COMMON;
  return offsets[month - 1]! + day;
}

/** The UTC day of a timestamp as `YYYY-MM-DD`. */
function utcDateKey(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

interface ParsedDate {
  /** The calendar day as `YYYY-MM-DD`. */
  key: string;
  year: number;
  month: number;
  day: number;
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

/**
 * Turns a star date into its calendar day, or null when the value cannot be read as a real day.
 *
 * The two shapes that a star list actually holds - `YYYY-MM-DD` and the UTC timestamp GitHub
 * sends - are read without a regular expression, because this runs once per repository.
 */
function parseDateParts(value: unknown): ParsedDate | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const length = text.length;
  if (length === 0) return null;

  if (length === 10 && text.charCodeAt(4) === CHAR_DASH && text.charCodeAt(7) === CHAR_DASH) {
    const year = parseDigits(text, 0, 4);
    const month = parseDigits(text, 5, 7);
    const day = parseDigits(text, 8, 10);
    if (!isValidYmd(year, month, day)) return null;
    return { key: text, year, month, day };
  }

  if (
    length === 20 &&
    text.charCodeAt(4) === CHAR_DASH &&
    text.charCodeAt(7) === CHAR_DASH &&
    text.charCodeAt(10) === CHAR_T &&
    text.charCodeAt(19) === CHAR_Z
  ) {
    const year = parseDigits(text, 0, 4);
    const month = parseDigits(text, 5, 7);
    const day = parseDigits(text, 8, 10);
    const hour = parseDigits(text, 11, 13);
    const minute = parseDigits(text, 14, 16);
    const second = parseDigits(text, 17, 19);
    if (
      isValidYmd(year, month, day) &&
      hour >= 0 &&
      hour < 24 &&
      minute >= 0 &&
      minute < 60 &&
      second >= 0 &&
      second < 61
    ) {
      return { key: text.slice(0, 10), year, month, day };
    }
  }

  const iso = ISO_RE.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (!isValidYmd(year, month, day)) return null;
    const offset = iso[7];
    // Without an offset the calendar day is taken as written, which keeps the result independent
    // of the machine time zone. A numeric offset means the UTC day can differ, so it is computed.
    if (!offset || offset === "Z") {
      return { key: `${iso[1]}-${iso[2]}-${iso[3]}`, year, month, day };
    }
    const shifted = utcDateKey(Date.parse(text));
    if (!shifted) return null;
    return {
      key: shifted,
      year: Number(shifted.slice(0, 4)),
      month: Number(shifted.slice(5, 7)),
      day: Number(shifted.slice(8, 10)),
    };
  }

  const fallback = utcDateKey(Date.parse(text));
  if (!fallback) return null;
  return {
    key: fallback,
    year: Number(fallback.slice(0, 4)),
    month: Number(fallback.slice(5, 7)),
    day: Number(fallback.slice(8, 10)),
  };
}

/**
 * Turns a star date into a `YYYY-MM-DD` key, or null when the value cannot be read as a real
 * calendar day.
 */
export function parseMilestoneDateKey(value: unknown): string | null {
  return parseDateParts(value)?.key ?? null;
}

/* ------------------------------------------------------------------ *
 * Numbers
 * ------------------------------------------------------------------ */

/** A star count is a non-negative finite number; anything else counts as unknown. */
function isValidStarCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** A star count as a whole number; unusable input becomes 0. */
function normalizeStarCount(value: unknown): number {
  if (!isValidStarCount(value)) return 0;
  return Math.floor(value);
}

/** The star count at discovery time, or null when it is missing or not positive. */
function normalizeInitialStars(value: unknown): number | null {
  if (typeof value !== "number") return null;
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

/** Rounds to one decimal and turns -0 into 0. */
function round1(value: number): number {
  return Math.round(value * 10) / 10 + 0;
}

/** Thousands separators, without depending on the machine locale. */
function formatNumber(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** English ordinal suffix: 1st, 2nd, 3rd, 4th, 11th, 21st, ... */
function englishOrdinalSuffix(value: number): string {
  const mod100 = value % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  switch (value % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

/* ------------------------------------------------------------------ *
 * Locale copy
 * ------------------------------------------------------------------ */

interface MilestonesCopy {
  nthStarLabel: (rank: number) => string;
}

const COPY: Record<CurationMilestonesLocale, MilestonesCopy> = {
  "zh-TW": {
    nthStarLabel: (rank) => `第 ${rank} 顆星`,
  },
  "zh-CN": {
    nthStarLabel: (rank) => `第 ${rank} 颗星`,
  },
  en: {
    nthStarLabel: (rank) => `${formatNumber(rank)}${englishOrdinalSuffix(rank)} star`,
  },
  ja: {
    nthStarLabel: (rank) => `${rank} 個目のスター`,
  },
  ko: {
    nthStarLabel: (rank) => `${rank}번째 스타`,
  },
};

/** Unknown and malformed locales fall back to English. */
function resolveLocale(input: unknown): CurationMilestonesLocale {
  if (typeof input !== "string") return "en";
  const low = input.trim().toLowerCase().replace(/_/g, "-");
  if (!low) return "en";
  if (low === "zh-tw" || low === "zh-hant" || low.startsWith("zh-tw-") || low.startsWith("zh-hant-")) {
    return "zh-TW";
  }
  if (low === "zh-cn" || low === "zh-hans" || low.startsWith("zh-cn-") || low.startsWith("zh-hans-")) {
    return "zh-CN";
  }
  if (low === "en" || low.startsWith("en-")) return "en";
  if (low === "ja" || low.startsWith("ja-")) return "ja";
  if (low === "ko" || low.startsWith("ko-")) return "ko";
  return "en";
}

/* ------------------------------------------------------------------ *
 * Normalization
 * ------------------------------------------------------------------ */

interface NormalizedRepo {
  /** Spelling of the winning entry, trimmed. */
  fullName: string;
  /** Lower-cased name used for matching. */
  key: string;
  dateKey: string;
  year: number;
  month: number;
  day: number;
  currentStars: number;
  currentStarsKnown: boolean;
  starsAtDiscovery: number | null;
  language: string | null;
  /** Position in the input, used as the final tie-break. */
  index: number;
}

function toCandidate(raw: MilestoneRepoInput, index: number): NormalizedRepo | null {
  if (!raw || typeof raw !== "object") return null;
  const fullName = typeof raw.fullName === "string" ? raw.fullName.trim() : "";
  if (!fullName) return null;
  const parsed = parseDateParts(raw.starredAt);
  if (!parsed) return null;
  const language =
    typeof raw.language === "string" && raw.language.trim() ? raw.language.trim() : null;
  return {
    fullName,
    key: fullName.toLowerCase(),
    dateKey: parsed.key,
    year: parsed.year,
    month: parsed.month,
    day: parsed.day,
    currentStars: normalizeStarCount(raw.currentStars),
    currentStarsKnown: isValidStarCount(raw.currentStars),
    starsAtDiscovery: normalizeInitialStars(raw.starsAtDiscovery),
    language,
    index,
  };
}

/**
 * Drops unusable entries and folds duplicates together. Names that differ only by case describe
 * the same repository: the earliest star date wins, and a field the winner does not know is
 * taken from the next entry that does.
 */
function normalizeRepos(
  repos: readonly MilestoneRepoInput[],
  referenceDateKey: string,
): NormalizedRepo[] {
  if (!Array.isArray(repos)) return [];
  const byKey = new Map<string, NormalizedRepo>();
  for (let index = 0; index < repos.length; index++) {
    const candidate = toCandidate(repos[index] as MilestoneRepoInput, index);
    if (!candidate) continue;
    // A star in the future is not a milestone yet.
    if (candidate.dateKey > referenceDateKey) continue;
    const existing = byKey.get(candidate.key);
    if (!existing) {
      byKey.set(candidate.key, candidate);
      continue;
    }
    if (candidate.dateKey < existing.dateKey) {
      // The newcomer is the earliest star, so it becomes the base and inherits what the old
      // base knew: the old base is now the next earliest entry, so its values still rank first.
      byKey.set(candidate.key, {
        ...candidate,
        currentStars: candidate.currentStarsKnown ? candidate.currentStars : existing.currentStars,
        currentStarsKnown: candidate.currentStarsKnown || existing.currentStarsKnown,
        starsAtDiscovery: candidate.starsAtDiscovery ?? existing.starsAtDiscovery,
        language: candidate.language ?? existing.language,
      });
      continue;
    }
    // Same day or later: the base stays and takes over what it is still missing.
    if (!existing.currentStarsKnown && candidate.currentStarsKnown) {
      existing.currentStars = candidate.currentStars;
      existing.currentStarsKnown = true;
    }
    if (existing.starsAtDiscovery === null && candidate.starsAtDiscovery !== null) {
      existing.starsAtDiscovery = candidate.starsAtDiscovery;
    }
    if (existing.language === null && candidate.language !== null) {
      existing.language = candidate.language;
    }
  }
  return [...byKey.values()];
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

interface ReferenceDate {
  dateKey: string;
  year: number;
  month: number;
  day: number;
  dayOfYear: number;
}

function resolveReferenceDate(input: Date | string | undefined): ReferenceDate {
  let ms = Date.now();
  if (input instanceof Date) {
    ms = input.getTime();
  } else if (typeof input === "string") {
    ms = Date.parse(input);
  }
  if (!Number.isFinite(ms)) ms = Date.now();
  const parsed = parseDateParts(new Date(ms).toISOString());
  if (!parsed) {
    const fallback = parseDateParts(new Date().toISOString())!;
    return {
      dateKey: fallback.key,
      year: fallback.year,
      month: fallback.month,
      day: fallback.day,
      dayOfYear: dayOfYear(fallback.year, fallback.month, fallback.day),
    };
  }
  return {
    dateKey: parsed.key,
    year: parsed.year,
    month: parsed.month,
    day: parsed.day,
    dayOfYear: dayOfYear(parsed.year, parsed.month, parsed.day),
  };
}

/**
 * The anniversary of a star date inside the reference year. February 29th only exists in leap
 * years, so in a common year it lands on February 28th instead of falling off the calendar.
 */
function anniversaryDay(starMonth: number, starDay: number, referenceYear: number): number {
  if (starMonth === 2 && starDay === 29 && !isLeapYear(referenceYear)) {
    return dayOfYear(referenceYear, 2, 28);
  }
  return dayOfYear(referenceYear, starMonth, starDay);
}

function buildOnThisDay(
  repos: readonly NormalizedRepo[],
  reference: ReferenceDate,
  toleranceDays: number,
): OnThisDayMemory[] {
  const matches: OnThisDayMemory[] = [];
  for (const repo of repos) {
    const yearsAgo = reference.year - repo.year;
    if (yearsAgo < 1) continue;
    const anniversary = anniversaryDay(repo.month, repo.day, reference.year);
    const distance = Math.abs(anniversary - reference.dayOfYear);
    if (distance > toleranceDays) continue;
    matches.push({
      fullName: repo.fullName,
      yearsAgo,
      starredDateKey: repo.dateKey,
      language: repo.language,
      currentStars: repo.currentStars,
    });
  }
  matches.sort((a, b) => {
    if (a.yearsAgo !== b.yearsAgo) return b.yearsAgo - a.yearsAgo;
    if (a.starredDateKey !== b.starredDateKey) return a.starredDateKey < b.starredDateKey ? -1 : 1;
    return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
  });
  return matches.length > MAX_ON_THIS_DAY ? matches.slice(0, MAX_ON_THIS_DAY) : matches;
}

function buildNthMilestones(
  starOrder: readonly NormalizedRepo[],
  copy: MilestonesCopy,
): NthStarMilestone[] {
  const out: NthStarMilestone[] = [];
  for (const rank of NTH_STAR_RANKS) {
    if (rank > starOrder.length) continue;
    const repo = starOrder[rank - 1]!;
    out.push({
      rank,
      fullName: repo.fullName,
      starredDateKey: repo.dateKey,
      label: copy.nthStarLabel(rank),
    });
  }
  return out;
}

function buildEarlyScoutGems(
  repos: readonly NormalizedRepo[],
  maxInitialStars: number,
  minMultiplier: number,
): EarlyScoutGem[] {
  const gems: { gem: EarlyScoutGem; raw: number }[] = [];
  for (const repo of repos) {
    const initial = repo.starsAtDiscovery;
    // A project with no known or non-positive star count at discovery cannot show growth.
    if (initial === null || initial <= 0) continue;
    if (initial > maxInitialStars) continue;
    const raw = repo.currentStars / initial;
    if (!Number.isFinite(raw)) continue;
    if (raw < minMultiplier) continue;
    gems.push({
      gem: {
        fullName: repo.fullName,
        starsAtDiscovery: initial,
        currentStars: repo.currentStars,
        growthMultiplier: round1(raw),
        starredDateKey: repo.dateKey,
      },
      raw,
    });
  }
  gems.sort((a, b) => {
    if (a.gem.growthMultiplier !== b.gem.growthMultiplier) {
      return b.gem.growthMultiplier - a.gem.growthMultiplier;
    }
    if (a.raw !== b.raw) return b.raw - a.raw;
    return a.gem.fullName < b.gem.fullName ? -1 : a.gem.fullName > b.gem.fullName ? 1 : 0;
  });
  const kept = gems.length > MAX_EARLY_SCOUT_GEMS ? gems.slice(0, MAX_EARLY_SCOUT_GEMS) : gems;
  return kept.map((entry) => entry.gem);
}

/**
 * Builds the milestone report for a collection of starred repositories.
 *
 * The report is a pure function of its input and the options, so the same collection always
 * produces the same cards. Nothing here touches the network or the file system.
 */
export function computeCurationMilestones(
  repos: readonly MilestoneRepoInput[],
  options: CurationMilestonesOptions = {},
): CurationMilestonesReport {
  const locale = resolveLocale(options.locale);
  const copy = COPY[locale];
  const reference = resolveReferenceDate(options.referenceDate);
  const normalized = normalizeRepos(repos, reference.dateKey);

  // The collection in star order: the first entry is the very first star of the library.
  normalized.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1;
    return a.index - b.index;
  });

  const toleranceDays = Number.isFinite(options.onThisDayToleranceDays)
    ? Math.max(0, Math.floor(options.onThisDayToleranceDays as number))
    : 0;
  const maxInitialStars = Number.isFinite(options.earlyScoutMaxInitialStars)
    ? Math.max(0, options.earlyScoutMaxInitialStars as number)
    : DEFAULT_EARLY_SCOUT_MAX_INITIAL_STARS;
  const minMultiplier = Number.isFinite(options.earlyScoutMinMultiplier)
    ? Math.max(0, options.earlyScoutMinMultiplier as number)
    : DEFAULT_EARLY_SCOUT_MIN_MULTIPLIER;

  return {
    totalStarred: normalized.length,
    firstStarDateKey: normalized.length > 0 ? normalized[0]!.dateKey : null,
    onThisDay: buildOnThisDay(normalized, reference, toleranceDays),
    nthMilestones: buildNthMilestones(normalized, copy),
    earlyScoutGems: buildEarlyScoutGems(normalized, maxInitialStars, minMultiplier),
  };
}
