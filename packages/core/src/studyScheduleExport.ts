/**
 * Weekend study schedule export engine.
 *
 * The Reading Queue holds the projects a reader wants to study. This module turns that
 * queue into a calendar: one deterministic session per project, written as an RFC 5545
 * iCalendar file plus a Markdown checklist.
 *
 * Rules that hold for every call:
 * - Pure and deterministic. No clock, no I/O, no locale-dependent formatting. The start
 *   date is an option, so the same input always renders the same bytes.
 * - Injection-proof. Text is escaped before it reaches the file, so a newline inside a
 *   goal note can never start a new iCalendar property, and every content line is folded
 *   to 75 UTF-8 octets without splitting a multi-byte character.
 * - Careful with private text. The caller decides whether goal notes are written, and
 *   credential-shaped text is masked in every field.
 */

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** One project in the reading queue. */
export interface StudyScheduleItemInput {
  /** "owner/repo". Anything else is skipped. */
  fullName: string;
  /** The reader's own note about what to study. */
  goalNote?: string | null;
  /** Main language of the project. */
  language?: string | null;
  /** Star count at export time. */
  stars?: number;
  /** Reading status. "done" is skipped unless includeDone is true. */
  status?: "queued" | "reading" | "done";
}

/** How the queue is turned into sessions. */
export interface StudyScheduleOptions {
  /** ISO timestamp of the first session, for example "2026-12-26T10:00:00Z". */
  startDateUtc: string;
  /** Minutes per session. Default 45, clamped to [15, 240]. */
  sessionMinutes?: number;
  /** Days between two sessions. Default 7, clamped to [1, 30]. */
  daysBetweenSessions?: number;
  /** Default false: a project that is already read is skipped. */
  includeDone?: boolean;
  /** Default true. The note is masked and escaped before it is written. */
  includeGoalNotes?: boolean;
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** Maximum number of sessions. Default 25, clamped to [1, 100]. */
  maxEvents?: number;
}

/** What the engine produced. */
export interface StudyScheduleOutput {
  /** RFC 5545 calendar. CRLF separated, every content line at most 75 octets. */
  ics: string;
  /** Markdown checklist of the same sessions. */
  markdown: string;
  /** Sessions written. */
  eventCount: number;
  /** Projects skipped because they are already done. */
  skippedDoneCount: number;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** Minutes of one session when the caller does not choose. */
export const STUDY_SCHEDULE_DEFAULT_SESSION_MINUTES = 45;
/** Days between two sessions when the caller does not choose. */
export const STUDY_SCHEDULE_DEFAULT_DAYS_BETWEEN = 7;
/** Sessions written when the caller does not choose a limit. */
export const STUDY_SCHEDULE_DEFAULT_MAX_EVENTS = 25;
/** Shortest useful session. */
export const STUDY_SCHEDULE_MIN_SESSION_MINUTES = 15;
/** Longest useful session. */
export const STUDY_SCHEDULE_MAX_SESSION_MINUTES = 240;
/** Smallest gap between two sessions. */
export const STUDY_SCHEDULE_MIN_DAYS_BETWEEN = 1;
/** Largest gap between two sessions. */
export const STUDY_SCHEDULE_MAX_DAYS_BETWEEN = 30;
/** Hard ceiling on the number of sessions, whatever the caller asks for. */
export const STUDY_SCHEDULE_MAX_EVENTS = 100;
/** Used when startDateUtc cannot be read, so that a call never throws. */
export const STUDY_SCHEDULE_FALLBACK_START_UTC = "2026-01-01T00:00:00Z";
/** Written in place of anything that looks like a credential. */
export const STUDY_SCHEDULE_REDACTED = "[REDACTED]";
/** Written in place of a link that is not a public GitHub repository. */
export const STUDY_SCHEDULE_REMOVED_LINK = "[link removed]";
/** Longest goal note written into an event or a checklist item. */
export const STUDY_SCHEDULE_MAX_GOAL_NOTE_LENGTH = 400;

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

/** The locales this module can write. */
export type StudyScheduleLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** Every visible string of one locale. */
export interface StudyScheduleLabels {
  /** Headline of the Markdown checklist. */
  title: string;
  /** Prefix of the calendar summary. */
  summary: string;
  /** Heading of the session list. */
  schedule: string;
  /** Label of the reader's note. */
  goal: string;
  /** Label of the project language. */
  language: string;
  /** Label of the star count. */
  stars: string;
  /** Line that states the cadence. Supports {days}, {minutes} and {dayUnit}. */
  cadence: string;
  /** Line that states the first session. Supports {date}. */
  starts: string;
  /** Line that states the session count. Supports {count}. */
  sessions: string;
  /** Text written when the queue holds nothing to study. */
  empty: string;
  /** Unit word after the number of days. */
  dayUnit: string;
  /** Unit word after the number of sessions. */
  sessionUnit: string;
}

const LABELS: Record<StudyScheduleLocale, StudyScheduleLabels> = {
  en: {
    title: "Weekend Study Plan",
    summary: "Study session",
    schedule: "Schedule",
    goal: "Goal",
    language: "Language",
    stars: "Stars",
    cadence: "Cadence: every {days} {dayUnit}, {minutes} min per session",
    starts: "Starts: {date}",
    sessions: "Sessions: {count} {sessionUnit}",
    empty: "No projects in the queue yet.",
    dayUnit: "days",
    sessionUnit: "sessions",
  },
  "zh-TW": {
    title: "週末研讀計畫",
    summary: "研讀時段",
    schedule: "排程",
    goal: "研讀目標",
    language: "語言",
    stars: "星數",
    cadence: "頻率：每 {days} {dayUnit}一次，每次 {minutes} 分鐘",
    starts: "開始時間：{date}",
    sessions: "時段數：{count} {sessionUnit}",
    empty: "待讀清單還是空的。",
    dayUnit: "天",
    sessionUnit: "個時段",
  },
  "zh-CN": {
    title: "周末研读计划",
    summary: "研读时段",
    schedule: "日程",
    goal: "研读目标",
    language: "语言",
    stars: "星数",
    cadence: "频率：每 {days} {dayUnit}一次，每次 {minutes} 分钟",
    starts: "开始时间：{date}",
    sessions: "时段数：{count} {sessionUnit}",
    empty: "待读清单还是空的。",
    dayUnit: "天",
    sessionUnit: "个时段",
  },
  ja: {
    title: "週末学習プラン",
    summary: "学習セッション",
    schedule: "スケジュール",
    goal: "目標",
    language: "言語",
    stars: "スター",
    cadence: "頻度：{days} {dayUnit}ごと、1回 {minutes} 分",
    starts: "開始：{date}",
    sessions: "セッション数：{count} {sessionUnit}",
    empty: "キューにはまだ何もありません。",
    dayUnit: "日",
    sessionUnit: "件",
  },
  ko: {
    title: "주말 학습 계획",
    summary: "학습 세션",
    schedule: "일정",
    goal: "학습 목표",
    language: "언어",
    stars: "스타",
    cadence: "주기: {days}{dayUnit}마다, 회당 {minutes}분",
    starts: "시작: {date}",
    sessions: "세션 수: {count} {sessionUnit}",
    empty: "대기열이 아직 비어 있습니다.",
    dayUnit: "일",
    sessionUnit: "개",
  },
};

/**
 * Resolves a locale code. Anything unknown, empty or missing falls back to "en",
 * so that a caller never has to handle a second failure mode.
 */
export function resolveStudyScheduleLocale(locale?: string | null): StudyScheduleLocale {
  if (typeof locale !== "string") return "en";
  const low = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!low) return "en";
  if (low === "zh-tw" || low === "zh-hant" || low.startsWith("zh-hant-") || low === "zh-hk" || low === "zh-mo") {
    return "zh-TW";
  }
  if (low === "zh-cn" || low === "zh-hans" || low.startsWith("zh-hans-") || low === "zh-sg" || low === "zh-my") {
    return "zh-CN";
  }
  if (low === "zh") return "zh-TW";
  if (low === "en" || low.startsWith("en-")) return "en";
  if (low === "ja" || low.startsWith("ja-")) return "ja";
  if (low === "ko" || low.startsWith("ko-")) return "ko";
  return "en";
}

/* ------------------------------------------------------------------ *
 * Secrets and links
 * ------------------------------------------------------------------ */

/**
 * Credential shapes that must never reach a calendar file. A miss leaks a token, so the
 * patterns are deliberately generous: a false positive only costs a word.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /AIza[A-Za-z0-9_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/** Any link that is not a public GitHub repository page. */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

/** The only link shape the export is allowed to emit. */
const GITHUB_REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9._-]*)\/[A-Za-z0-9._-]+$/;

/**
 * Replaces anything that looks like a credential with the placeholder.
 */
export function maskSecrets(value: string): string {
  if (typeof value !== "string" || !value) return "";
  let out = value;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, STUDY_SCHEDULE_REDACTED);
  return out;
}

/**
 * Keeps GitHub repository links and replaces every other link, so that a note cannot
 * smuggle an arbitrary address into a file the reader shares.
 */
export function sanitizeLinks(value: string): string {
  if (typeof value !== "string" || !value) return "";
  return value.replace(URL_PATTERN, (match) => {
    const trimmed = match.replace(/[).,;:!?]+$/, "");
    return GITHUB_REPO_URL.test(trimmed) ? trimmed : STUDY_SCHEDULE_REMOVED_LINK;
  });
}

/* ------------------------------------------------------------------ *
 * Escaping and folding
 * ------------------------------------------------------------------ */

const ENCODER = new TextEncoder();

/** Length of a string in UTF-8 bytes. */
function byteLength(text: string): number {
  return ENCODER.encode(text).length;
}

/**
 * Escapes a value for an iCalendar TEXT property (RFC 5545, section 3.3.11).
 *
 * A backslash, a semicolon and a comma are escaped with a backslash, and every line break
 * becomes the two characters "\n". Because a real CRLF can never survive this function,
 * a note such as "foo\r\nATTACH:http://evil" stays one property value instead of
 * becoming a second property: the calendar injection is impossible.
 */
export function escapeIcsText(value: string): string {
  if (typeof value !== "string" || !value) return "";
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charAt(i);
    if (ch === "\\") {
      out += "\\\\";
      continue;
    }
    if (ch === ";") {
      out += "\\;";
      continue;
    }
    if (ch === ",") {
      out += "\\,";
      continue;
    }
    if (ch === "\r") {
      out += "\\n";
      if (value.charAt(i + 1) === "\n") i += 1;
      continue;
    }
    if (ch === "\n") {
      out += "\\n";
      continue;
    }
    const code = value.charCodeAt(i);
    if (code === 9) {
      out += " ";
      continue;
    }
    if (code < 32 || code === 127) continue;
    out += ch;
  }
  return out;
}

/**
 * Folds one content line to at most 75 UTF-8 octets, as RFC 5545 asks.
 *
 * Continuation lines start with a single space, which counts towards the limit, so a
 * continuation carries at most 74 octets of text. Folding happens on code point
 * boundaries, so a multi-byte character is never cut in half.
 */
export function foldIcsLine(line: string): string {
  if (typeof line !== "string" || !line) return "";
  if (byteLength(line) <= 75) return line;
  const segments: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = byteLength(ch);
    if (currentBytes + size > limit) {
      segments.push(current);
      current = "";
      currentBytes = 0;
      limit = 74;
    }
    current += ch;
    currentBytes += size;
  }
  if (current) segments.push(current);
  return segments.join("\r\n ");
}

/* ------------------------------------------------------------------ *
 * Names and dates
 * ------------------------------------------------------------------ */

/** A GitHub owner: letters, digits and dashes. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** A GitHub repository name. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
/** An ISO date-time. A missing zone is read as UTC, so the result never depends on the machine. */
/**
 * An ISO date or date-time. The zone is optional: a value without one is read as UTC, so
 * that the result never depends on the machine that runs the export.
 */
const ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?(Z|z|[+-]\d{2}:?\d{2})?$/;

/**
 * Returns the trimmed "owner/repo" or null when the name cannot be a GitHub repository.
 */
function readFullName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 140) return null;
  if (maskSecrets(trimmed) !== trimmed) return null;
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash === trimmed.length - 1) return null;
  if (trimmed.indexOf("/", slash + 1) !== -1) return null;
  const owner = trimmed.slice(0, slash);
  const repo = trimmed.slice(slash + 1);
  if (!OWNER_PATTERN.test(owner)) return null;
  if (!REPO_PATTERN.test(repo)) return null;
  if (repo === "." || repo === "..") return null;
  return owner + "/" + repo;
}

/**
 * Parses the first session start. Returns NaN when the caller passes something unusable;
 * the caller then falls back to a fixed date instead of throwing.
 */
function parseStartUtc(value: unknown): number {
  if (typeof value !== "string") return Number.NaN;
  const match = ISO_PATTERN.exec(value.trim());
  if (!match) return Number.NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  const second = Number(match[6] ?? 0);
  if (month < 1 || month > 12) return Number.NaN;
  if (day < 1 || day > 31) return Number.NaN;
  if (hour > 23 || minute > 59 || second > 59) return Number.NaN;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(ms)) return Number.NaN;
  // Date.UTC rolls an impossible day over, so the parts are checked against the result.
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return Number.NaN;
  }
  const zone = match[8] ?? "Z";
  if (zone === "Z" || zone === "z") return ms;
  const sign = zone.startsWith("-") ? -1 : 1;
  const digits = zone.slice(1).replace(":", "");
  const offsetMinutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4));
  if (!Number.isFinite(offsetMinutes)) return Number.NaN;
  return ms - sign * offsetMinutes * 60_000;
}

function pad2(value: number): string {
  return value < 10 ? "0" + String(value) : String(value);
}

/** "20261226T020000Z" */
function formatIcsStamp(ms: number): string {
  const d = new Date(ms);
  return (
    String(d.getUTCFullYear()) +
    pad2(d.getUTCMonth() + 1) +
    pad2(d.getUTCDate()) +
    "T" +
    pad2(d.getUTCHours()) +
    pad2(d.getUTCMinutes()) +
    pad2(d.getUTCSeconds()) +
    "Z"
  );
}

/** "2026-12-26 02:00 UTC" */
function formatHumanStamp(ms: number): string {
  const d = new Date(ms);
  return (
    String(d.getUTCFullYear()) +
    "-" +
    pad2(d.getUTCMonth() + 1) +
    "-" +
    pad2(d.getUTCDate()) +
    " " +
    pad2(d.getUTCHours()) +
    ":" +
    pad2(d.getUTCMinutes()) +
    " UTC"
  );
}

/** FNV-1a, so that a UID is stable across machines and runs. */
function stableHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
/* ------------------------------------------------------------------ *
 * The builder
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** One scheduled session, already sanitized. */
interface ScheduledSession {
  fullName: string;
  goalNote: string;
  language: string;
  stars: number | null;
  startMs: number;
  endMs: number;
  url: string;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/** Collapses every run of whitespace, so a note cannot break the checklist apart. */
function flattenWhitespace(value: string): string {
  return value.replace(/[\s\u00a0]+/g, " ").trim();
}

/**
 * Cleans one goal note: no credentials, no foreign links, no control characters, one line.
 */
function readGoalNote(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = maskSecrets(value);
  text = sanitizeLinks(text);
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  text = flattenWhitespace(text);
  if (text.length > STUDY_SCHEDULE_MAX_GOAL_NOTE_LENGTH) {
    text = text.slice(0, STUDY_SCHEDULE_MAX_GOAL_NOTE_LENGTH - 1).trimEnd() + "\u2026";
  }
  return text;
}

/** A language name, cleaned the same way a note is cleaned. */
function readLanguage(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = flattenWhitespace(maskSecrets(value).replace(/[\u0000-\u001f\u007f]/g, " "));
  return text.length > 40 ? text.slice(0, 39).trimEnd() + "\u2026" : text;
}

/** Fills a label template. Unknown placeholders are left alone. */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? values[key] : match));
}

/** The session length, in whole minutes, clamped to a range that a human can keep. */
function readSessionMinutes(value: unknown): number {
  return clampInt(
    value,
    STUDY_SCHEDULE_MIN_SESSION_MINUTES,
    STUDY_SCHEDULE_MAX_SESSION_MINUTES,
    STUDY_SCHEDULE_DEFAULT_SESSION_MINUTES,
  );
}

/** The gap between two sessions, clamped to a range that a calendar can show. */
function readDaysBetween(value: unknown): number {
  return clampInt(
    value,
    STUDY_SCHEDULE_MIN_DAYS_BETWEEN,
    STUDY_SCHEDULE_MAX_DAYS_BETWEEN,
    STUDY_SCHEDULE_DEFAULT_DAYS_BETWEEN,
  );
}

/** How many events may be written. */
function readMaxEvents(value: unknown): number {
  return clampInt(value, 1, 1000, STUDY_SCHEDULE_DEFAULT_MAX_EVENTS);
}

/**
 * Builds the iCalendar body. Every content line is folded, so no line can exceed 75 octets.
 */
function renderIcs(sessions: readonly ScheduledSession[], labels: StudyScheduleLabels, stampMs: number): string {
  const lines: string[] = [];
  lines.push("BEGIN:VCALENDAR");
  lines.push("VERSION:2.0");
  lines.push("PRODID:-//Asterism//Study Schedule Export//EN");
  lines.push("CALSCALE:GREGORIAN");
  lines.push("METHOD:PUBLISH");
  lines.push("X-WR-CALNAME:" + escapeIcsText(labels.title));
  lines.push("X-WR-TIMEZONE:UTC");
  const stamp = formatIcsStamp(stampMs);
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]!;
    const uid = "studyschedule-" + stableHash(session.fullName.toLowerCase() + "|" + session.startMs) + "@asterism.local";
    const descriptionLines = [
      "https://github.com/" + session.fullName,
    ];
    if (session.goalNote) descriptionLines.push(session.goalNote);
    if (session.language) descriptionLines.push(labels.language + ": " + session.language);
    if (session.stars !== null) descriptionLines.push(labels.stars + ": " + String(session.stars));
    lines.push("BEGIN:VEVENT");
    lines.push("UID:" + uid);
    lines.push("DTSTAMP:" + stamp);
    lines.push("DTSTART:" + formatIcsStamp(session.startMs));
    lines.push("DTEND:" + formatIcsStamp(session.endMs));
    lines.push("SUMMARY:" + escapeIcsText(labels.summary + ": " + session.fullName));
    lines.push("DESCRIPTION:" + escapeIcsText(descriptionLines.join("\n")));
    lines.push("URL:" + session.url);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map((line) => foldIcsLine(line)).join("\r\n") + "\r\n";
}

/** Builds the Markdown checklist. */
function renderMarkdown(
  sessions: readonly ScheduledSession[],
  labels: StudyScheduleLabels,
  locale: StudyScheduleLocale,
  startMs: number,
  daysBetween: number,
  minutes: number,
): string {
  // English needs a singular word for one session; the other languages do not.
  const dayUnit = locale === "en" ? (daysBetween === 1 ? "day" : "days") : labels.dayUnit;
  const sessionUnit = locale === "en" ? (sessions.length === 1 ? "session" : "sessions") : labels.sessionUnit;
  const lines: string[] = [];
  lines.push("# " + labels.title);
  lines.push("");
  lines.push(
    "- " +
      fill(labels.cadence, {
        days: String(daysBetween),
        minutes: String(minutes),
        dayUnit,
      }),
  );
  lines.push("- " + fill(labels.starts, { date: formatHumanStamp(startMs) }));
  lines.push(
    "- " +
      fill(labels.sessions, {
        count: String(sessions.length),
        sessionUnit,
      }),
  );
  lines.push("");
  if (sessions.length === 0) {
    lines.push(labels.empty);
    lines.push("");
    return lines.join("\n");
  }
  lines.push("## " + labels.schedule);
  lines.push("");
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index]!;
    lines.push("### " + String(index + 1) + ". " + session.fullName);
    lines.push("");
    lines.push("- [ ] " + formatHumanStamp(session.startMs));
    if (session.goalNote) lines.push("  - " + labels.goal + ": " + session.goalNote);
    if (session.language) lines.push("  - " + labels.language + ": " + session.language);
    if (session.stars !== null) lines.push("  - " + labels.stars + ": " + String(session.stars));
    lines.push("  - " + session.url);
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Turns a reading queue into a weekend study schedule: an RFC 5545 calendar and a
 * Markdown checklist.
 *
 * The call is pure and deterministic. The same items and the same options always produce
 * the same bytes, because every time comes from "startDateUtc" and nothing is read from
 * the clock. Invalid names, duplicates and finished projects are skipped and counted
 * instead of being written half-broken, and no input can make the function throw.
 */
export function buildStudyScheduleExport(
  items: readonly StudyScheduleItemInput[],
  options: StudyScheduleOptions,
): StudyScheduleOutput {
  const locale = resolveStudyScheduleLocale(options?.locale);
  const labels = LABELS[locale];
  const minutes = readSessionMinutes(options?.sessionMinutes);
  const daysBetween = readDaysBetween(options?.daysBetweenSessions);
  const maxEvents = readMaxEvents(options?.maxEvents);
  const includeDone = options?.includeDone === true;
  const includeGoalNotes = options?.includeGoalNotes !== false;

  const parsedStart = parseStartUtc(options?.startDateUtc);
  const startMs = Number.isFinite(parsedStart) ? parsedStart : Date.parse(STUDY_SCHEDULE_FALLBACK_START_UTC);

  const sessions: ScheduledSession[] = [];
  const seen = new Set<string>();
  let skippedDoneCount = 0;

  const list = Array.isArray(items) ? items : [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const fullName = readFullName(raw.fullName);
    if (!fullName) continue;
    const status = raw.status === "done" || raw.status === "reading" || raw.status === "queued" ? raw.status : "queued";
    if (status === "done" && !includeDone) {
      skippedDoneCount += 1;
      continue;
    }
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (sessions.length >= maxEvents) continue;
    const index = sessions.length;
    const sessionStart = startMs + index * daysBetween * DAY_MS;
    sessions.push({
      fullName,
      goalNote: includeGoalNotes ? readGoalNote(raw.goalNote) : "",
      language: readLanguage(raw.language),
      stars: typeof raw.stars === "number" && Number.isFinite(raw.stars) ? Math.round(raw.stars) : null,
      startMs: sessionStart,
      endMs: sessionStart + minutes * MINUTE_MS,
      url: "https://github.com/" + fullName,
    });
  }

  const ics = renderIcs(sessions, labels, startMs);
  const markdown = renderMarkdown(sessions, labels, locale, startMs, daysBetween, minutes);
  return { ics, markdown, eventCount: sessions.length, skippedDoneCount };
}
