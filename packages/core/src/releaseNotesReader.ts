/**
 * Release notes reader: the recent releases of one repository as a clean timeline, with the notes
 * about security, breaking changes, migration and deprecations marked.
 *
 * - Pure and deterministic: nothing is requested, no clock is read, and the order of the input does
 *   not matter. Without a reference time the age of the latest release stays unknown.
 * - The notes are untrusted text. They come out as plain lines in which only `code` and **bold**
 *   keep their marks: no HTML, no images and no link targets. Credentials are masked.
 * - The only links are release pages on github.com, checked or built from checked parts.
 * - The marks are simple text rules. They can miss a note, so no text here says "safe".
 */

import { escapeAwesomeInline, publicLine, redactCredentialShapes, redactForPublic } from "./awesomeExport.ts";
import { parseCurationHabitTimestamp } from "./curationHabitGoals.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { cleanReleaseNotes, dropOpenMarks, parseSemverTag, type ParsedSemver } from "./releaseRadar.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** One release as the caller has it. Every field is checked, so unknown values are fine. */
export interface ReleaseNoteRecord {
  tagName?: unknown;
  name?: unknown;
  body?: unknown;
  publishedAt?: unknown;
  prerelease?: unknown;
  draft?: unknown;
  htmlUrl?: unknown;
  /** A login, or an object with a `login`. */
  author?: unknown;
}

/** Most serious first; lists of signals keep this order. */
export const RELEASE_NOTE_SIGNALS = [
  "security",
  "breaking",
  "migration",
  "deprecation",
  "feature",
  "fix",
] as const;
export type ReleaseNoteSignal = (typeof RELEASE_NOTE_SIGNALS)[number];

/** The signals worth reading before an upgrade. */
export const RELEASE_NOTE_ALERTS = ["security", "breaking", "migration", "deprecation"] as const;
export type ReleaseNoteAlert = (typeof RELEASE_NOTE_ALERTS)[number];

export interface ReleaseNoteLine {
  kind: "heading" | "item" | "text" | "code";
  /** Plain text; `code` and **bold** keep their marks, except in a line of kind "code". */
  text: string;
  signals: ReleaseNoteSignal[];
}

export interface ReleaseNotesEntry {
  tagName: string;
  /** The name of the release; "" when it only repeats the tag. */
  title: string;
  /** ISO 8601 in UTC, or null when the date is missing or invalid. */
  publishedAt: string | null;
  prerelease: boolean;
  author: string | null;
  /** The release page on github.com, or null when there is no trustworthy address. */
  url: string | null;
  /** What the title and the notes mention. */
  signals: ReleaseNoteSignal[];
  /** The first sentence or item of the notes, shortened; "" without notes. */
  summary: string;
  /** Lines with an alert, most serious first. */
  highlights: ReleaseNoteLine[];
  lines: ReleaseNoteLine[];
  /** The notes were longer than what `lines` holds. */
  truncated: boolean;
}

export interface ReleaseNotesCadence {
  /** Days on which a stable release came out. Packages released together count once. */
  shipDays: number;
  /** Null with fewer than two ship days, like the longest gap. */
  medianIntervalDays: number | null;
  longestGapDays: number | null;
  /** The newest dated release, prereleases included. */
  latestAt: string | null;
  /** Null without a reference time or a date. */
  daysSinceLatest: number | null;
}

export interface ReleaseNotesTimeline {
  /** `owner/name`, or "" when it was not valid. */
  fullName: string;
  /** Newest first. Releases without a date come last, highest version first. */
  releases: ReleaseNotesEntry[];
  /** How many of the releases carry each signal. */
  counts: Record<ReleaseNoteSignal, number>;
  /** Over all valid releases, not only the ones listed. */
  cadence: ReleaseNotesCadence;
  /** What is not listed, and why. */
  skipped: { drafts: number; invalid: number; duplicates: number; older: number };
}

export interface ReleaseNotesOptions {
  /** `owner/name`; release links are built from it. */
  fullName?: string | null;
  /** 1 to 100 releases, 30 by default. */
  limit?: number | null;
  /** Reference time for the age of the latest release. The clock is never read. */
  now?: Date | string | number | null;
  /** False when the tags are not known to exist, as in a changelog file: then no link is built. */
  buildLinks?: boolean;
}

/* ------------------------------------------------------------------ *
 * Limits and checks
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
export const RELEASE_NOTES_DEFAULT_LIMIT = 30;
export const RELEASE_NOTES_MAX_LIMIT = 100;
/** Characters of a body that are read, and the lines and characters that are kept. */
export const RELEASE_NOTES_MAX_BODY = 40_000;
export const RELEASE_NOTES_MAX_LINES = 160;
export const RELEASE_NOTES_MAX_LINE = 600;
export const RELEASE_NOTES_MAX_HIGHLIGHTS = 8;
const MAX_SUMMARY = 240;
const MAX_TITLE = 160;
const MAX_TAG = 200;

/** `.` and `..` would change the path of the link. */
const FULL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
/** Not possible in a git tag. */
const BAD_TAG_RE = /[\s\p{C}~^:?*[\\]|\.\.|@\{|^[-/]|[/.]$|\/\/|\.lock$/u;
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}(?:\[bot\])?$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const repoName = (value: unknown): string => {
  const name = text(value);
  return FULL_NAME_RE.test(name) ? name : "";
};

function tagOf(value: unknown): string {
  const tag = text(value).replace(/^refs\/tags\//, "");
  if (!tag || tag.length > MAX_TAG || BAD_TAG_RE.test(tag)) return "";
  return redactCredentialShapes(tag) === tag ? tag : "";
}

function authorOf(value: unknown): string | null {
  const login = text(
    typeof value === "object" && value !== null ? (value as { login?: unknown }).login : value,
  );
  return LOGIN_RE.test(login) && redactForPublic(login) === login ? login : null;
}

function timeOf(value: unknown): number | null {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? parseCurationHabitTimestamp(value)
        : value;
  return typeof ms === "number" && Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : null;
}

const tagUrl = (fullName: string, tag: string): string =>
  `https://github.com/${fullName}/releases/tag/${encodeURIComponent(tag)}`;

/**
 * The page of a release on github.com, written in one canonical form, or null. The address has to
 * name a valid repository and exactly this tag: no other host, port, account, query or fragment.
 */
export function safeReleaseTagUrl(value: unknown, tagName: string): string | null {
  const raw = text(value);
  if (!raw || raw.length > 1000 || !/^https:\/\/github\.com\//i.test(raw) || /[\\\s\p{C}]/u.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.origin !== "https://github.com" || url.username || url.password || url.search || url.hash) return null;
    const match = /^\/([^/]+\/[^/]+)\/releases\/tag\/(.+)$/.exec(url.pathname);
    if (!match || !FULL_NAME_RE.test(match[1]!) || decodeURIComponent(match[2]!) !== tagName) return null;
    return tagOf(tagName) === tagName ? tagUrl(match[1]!, tagName) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Signals
 * ------------------------------------------------------------------ */

/** Phrases that deny what the rules below look for. */
const DENIALS =
  /\b(?:instead of|replac(?:e|es|ed|ing)|avoid(?:s|ed|ing)?|stop(?:s|ped)? using|(?:don't|do not|no longer) use)\s+(?:the\s+|a\s+)?deprecated\b|\b(?:no|not|non|without|zero|0)[\s-]+(?:(?:result in|cause|contain|include|introduce|have|any|an?|actual|known|new|intended)\s+)*(?:breaking|backwards?[\s-]incompatible|incompatible|security|vulnerabilit(?:y|ies)|migrations?|deprecat(?:ed|ions?))\b(?:[\s-]+(?:changes?|issues?|impact|fix(?:es)?|steps?|vulnerabilit(?:y|ies)))?|(?:沒有|没有|無|无|不含|不需要?|无需|無需)(?:任何|已知的?)?(?:破壞性|破坏性|安全性?|漏洞|遷移|迁移|棄用|弃用)(?:變更|变更|更新|問題|问题)?|破壊的変更(?:は)?(?:なし|ありません)|호환성을 깨는 변경 (?:사항)?(?:은 |이 )?없/giu;

const ALERT_RULES: Record<ReleaseNoteAlert, RegExp> = {
  security:
    /\bCVE-\d{4}-\d{4,}\b|\bGHSA(?:-[0-9a-z]{4}){3}\b|\bsecurity[\s-]+(?:fix|patch|issue|advisor|vulnerab|update|release|hole|bug|flaw|bulletin|hardening)|^(?:\w+\()?security\)?!?:|\bvulnerab(?:le|ility|ilities)\b|\b(?:XSS|CSRF|SSRF|RCE|ReDoS)\b|\b(?:remote|arbitrary) code execution\b|\b(?:path|directory) traversal\b|\bprototype pollution\b|\b(?:sql|command|code|header|html|script) injection\b|\bprivilege escalation\b|\bdenial[\s-]of[\s-]service\b|\bauth(?:entication|orization)? bypass\b|漏洞|安全(?:性)?(?:修正|修復|修复|更新|公告|問題|问题)|脆弱性|セキュリティ(?:修正|更新|アップデート|問題|パッチ)|취약점|보안 (?:수정|업데이트|패치|문제|취약)/iu,
  breaking:
    /\bbreaking[\s_-]+(?:changes?|api)\b|^breaking\b|^[a-z]+(?:\([^()]*\))?!:|\bbackwards?[\s-]incompatib|\bincompatible (?:changes?|with)\b|\b(?:drop(?:s|ped|ping)?|remov(?:e|es|ed|ing)|end(?:s|ed)?)\s+(?:\w+\s+)?support\s+(?:for|of)\b|\bno longer (?:supports?|supported|works?|accepts?|exports?)\b|破壞性|破坏性|不(?:再)?(?:相容|兼容)|不再支援|不再支持|破壊的|後方互換性(?:の|が|を)?(?:ない|なく|失|壊)|互換性のない|호환성을 깨|호환되지 않|하위 호환성이 없/iu,
  migration:
    /\bmigration (?:guide|steps?|notes?|path|instructions?|tool|required|needed)\b|\bmigrat(?:e|ing) (?:from|to|your|away)\b|\b(?:must|need to|needs to|should|please|have to) migrate\b|\bupgrad(?:e|ing) (?:guide|notes?|steps?|instructions?|path)\b|\baction required\b|\bbefore (?:you )?upgrad|\b(?:when|after) upgrading\b|遷移|迁移|移行|升級(?:指南|步驟|說明|前)|升级(?:指南|步骤|说明|前)|アップグレード(?:ガイド|手順|前)|마이그레이션|업그레이드 (?:가이드|방법|전)/iu,
  deprecation:
    /\bdeprecat(?:e|es|ed|ing|ion|ions)\b|\bend[\s-]of[\s-]life\b|\bEOL\b|棄用|弃用|淘汰|非推奨|廃止予定|지원 (?:중단|종료)|더 이상 권장/iu,
};

const FEATURE_RULE =
  /^(?:feat(?:ure)?(?:\([^()]*\))?!?:|(?:add(?:s|ed)?|new|introduc(?:e|es|ed|ing)|support(?:s|ed)?|implement(?:s|ed)?|allow(?:s|ed)?)\b|新增|加入|支援|支持|追加|추가)|(?:を|に)(?:追加|対応)|(?:을|를) 추가/iu;
const FIX_RULE =
  /^(?:(?:bug|hot)?fix(?:es|ed)?\b|(?:resolve[sd]?|correct(?:s|ed)?|prevent(?:s|ed)?)\b|修正|修復|修复|수정)|\bfix(?:es|ed)\b|を修正|(?:을|를) 수정/iu;

/** What a heading says about the notes below it; a word alone is enough there. */
const HEADING_ALERTS: Record<ReleaseNoteAlert, RegExp> = {
  security: /\bsecurity\b|\bvulnerabilit|\bCVE-\d|安全|資安|漏洞|脆弱性|セキュリティ|보안|취약/iu,
  breaking: /\bbreaking\b|\bincompatib|^removed$|^removals?$|破壞性|破坏性|不相容|不兼容|破壊的|호환/iu,
  migration: /\bmigrat(?:e|ing|ion|ions)\b|\bupgrad(?:e|ing)\b|\baction required\b|遷移|迁移|移行|升級|升级|アップグレード|마이그레이션|업그레이드/iu,
  deprecation: /\bdeprecat|棄用|弃用|非推奨|지원 중단|사용 중단/iu,
};
const HEADING_FEATURE = /\bfeatures?\b|\badd(?:ed|itions)\b|\benhancements?\b|\bnew\b|新功能|新增|新機能|追加|새 기능|새로운|추가/iu;
const HEADING_FIX = /\b(?:bug|hot)?[\s-]?fix(?:es|ed)?\b|修正|修復|修复|버그|수정/iu;

/** "None", "N/A" or "No breaking changes": a section that says it is empty. */
const NOTHING_RE =
  /^(?:none|nothing|n\/?a|nil|(?:there (?:are|were|is) )?no(?! longer\b| more\b)\b.{0,60}|無|无|沒有|没有|なし|特になし|ありません|없음|없습니다)[.!。]?$/iu;

/** Without the scope of "**core:** adds x" and the emoji of "🚀 New x", which hide how it starts. */
const startOf = (line: string): string =>
  line.replaceAll("**", "").replace(/^[^\p{L}\p{N}`]+/u, "").replace(/^[\w./-]{1,40}:\s+(?=\p{L})/u, (scope) =>
    /^(?:feat(?:ure)?|(?:bug|hot)?fix|security|breaking)\b/i.test(scope) ? scope : "",
  );

const alertsIn = (line: string, rules: Record<ReleaseNoteAlert, RegExp>): ReleaseNoteAlert[] => {
  const claims = line.replace(DENIALS, " ");
  return RELEASE_NOTE_ALERTS.filter((id) => rules[id].test(claims));
};

const isAlert = (signal: ReleaseNoteSignal): signal is ReleaseNoteAlert =>
  (RELEASE_NOTE_ALERTS as readonly string[]).includes(signal);

const ordered = (signals: Iterable<ReleaseNoteSignal>): ReleaseNoteSignal[] => {
  const set = new Set(signals);
  return RELEASE_NOTE_SIGNALS.filter((signal) => set.has(signal));
};

function headingSignals(heading: string): ReleaseNoteSignal[] {
  const alerts = alertsIn(heading, HEADING_ALERTS);
  if (alerts.length > 0) return alerts;
  const feature = HEADING_FEATURE.test(heading);
  // "Features and fixes" does not say which of the two an item is.
  if (feature === HEADING_FIX.test(heading)) return [];
  return [feature ? "feature" : "fix"];
}

/** An alert says more than "feature" or "fix", so a line with one does not repeat the other. */
function lineSignals(line: string, section: readonly ReleaseNoteSignal[]): ReleaseNoteSignal[] {
  if (NOTHING_RE.test(line)) return [];
  const start = startOf(line);
  const alerts = ordered([...alertsIn(start, ALERT_RULES), ...section.filter(isAlert)]);
  if (alerts.length > 0) return alerts;
  if (FIX_RULE.test(start)) return ["fix"];
  if (FEATURE_RULE.test(start)) return ["feature"];
  return [...section];
}

/* ------------------------------------------------------------------ *
 * Notes
 * ------------------------------------------------------------------ */

/** Never cuts through a character, a `code` span or a **bold** one. */
function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${dropOpenMarks(chars.slice(0, max - 1).join("")).trimEnd()}…`;
}

/** A commit id or SHA-256 sum is no secret, but the masking rules cannot tell; its start is enough. */
const shortenDigests = (line: string): string =>
  line.replace(/(?<![A-Za-z0-9])([0-9a-f]{10})(?:[0-9a-f]{30}|[0-9a-f]{54})(?![A-Za-z0-9])/g, "$1");

/** Generated changelogs put a commit id before or after each item: "(2431bec)". It says nothing without its link. */
const dropCommitIds = (line: string): string =>
  line
    .replace(/^`?(?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,10}`?:?\s+(?=\S)/, "")
    .replace(/\s\((?=[0-9]*[a-f])(?=[a-f]*[0-9])[0-9a-f]{7,10}\)/g, "");

/** `https://github.com/acme/one/pull/12` reads as `#12`, or `acme/one#12` in another repository. */
function shortenGithubUrls(line: string, fullName: string): string {
  if (!line.includes("https://github.com/")) return line;
  const own = fullName.toLowerCase();
  return line
    .replace(
      /https:\/\/github\.com\/([\w-]{1,39}\/[\w.-]{1,100})\/(?:pull|issues|discussions)\/(\d{1,10})(?![\w/?#-])/g,
      (_, repo: string, id: string) => (repo.toLowerCase() === own ? `#${id}` : `${repo}#${id}`),
    )
    .replace(/https:\/\/github\.com\/[\w-]{1,39}\/[\w.-]{1,100}\/compare\/([^\s?#]{1,400})/g, "$1");
}

const proseOf = (raw: string, fullName: string): string =>
  publicLine(dropCommitIds(shortenGithubUrls(shortenDigests(cleanReleaseNotes(raw)), fullName)));

interface NoteBlock {
  kind: ReleaseNoteLine["kind"];
  raw: string[];
  /** Of a heading; 7 for a line in bold that serves as one. */
  level: number;
}

/** Splits the notes into headings, items, paragraphs and code. One pass over the lines. */
function readBlocks(body: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  let open: NoteBlock | null = null;
  let fence = "";
  const add = (kind: NoteBlock["kind"], raw: string, level = 0): NoteBlock => {
    const block = { kind, raw: [raw], level };
    blocks.push(block);
    return block;
  };

  for (const line of body.split("\n")) {
    const mark = /^\s{0,12}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) {
        fence = "";
        open = null;
      } else if (open) open.raw.push(line);
      else open = add("code", line);
      continue;
    }
    if (mark) {
      fence = mark;
      open = null;
      continue;
    }
    // Quoted lines read like any other, and "[!WARNING]" only picks the colour of a box.
    const trimmed = line.replace(/^\s*(?:>\s?)+/, "").replace(/^\s*\[!\w{1,20}\]\s*$/, "").trim();
    const heading = /^(#{1,6})(?:\s+|$)/.exec(trimmed);
    if (!trimmed || /^(?:[-*_=]\s*){3,}$/.test(trimmed)) {
      open = null;
    } else if (heading) {
      add("heading", trimmed, heading[1]!.length);
      open = null;
    } else if (/^\*\*[^*]{1,80}\*\*:?$/.test(trimmed)) {
      add("heading", trimmed, 7);
      open = null;
    } else if (/^(?:[-*+]|\d{1,4}[.)])\s/.test(trimmed)) {
      open = add("item", trimmed.replace(/^(?:[-*+]|\d{1,4}[.)])\s+(?:\[[ xX]\]\s+)?/, ""));
    } else if (trimmed.startsWith("|")) {
      open = null;
      if (!/^[|\s:-]+$/.test(trimmed)) add("text", trimmed.replace(/^\||\|$/g, "").replaceAll("|", " · "));
    } else if (open) {
      // The rest of a wrapped item or paragraph.
      open.raw.push(trimmed);
    } else {
      open = add("text", trimmed);
    }
  }
  return blocks;
}

/** The body with one kind of line break, without comments, and never cut inside a word. */
function readBody(value: unknown): { body: string; cut: boolean } {
  if (typeof value !== "string") return { body: "", cut: false };
  let body = value.length > RELEASE_NOTES_MAX_BODY ? value.slice(0, RELEASE_NOTES_MAX_BODY) : value;
  const isCut = body !== value;
  // What is left of a token that was cut in two may no longer look like one.
  if (isCut) body = body.replace(/\S+$/, "");
  body = body.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
  // A private key spans lines, so it has to go before they are read one by one.
  return { body: redactCredentialShapes(body), cut: isCut };
}

function readNotes(value: unknown, fullName: string): { lines: ReleaseNoteLine[]; truncated: boolean } {
  const { body, cut: isCut } = readBody(value);
  const lines: ReleaseNoteLine[] = [];
  let truncated = isCut;
  /** Signals of the headings above the current line, by level. */
  const sections: Array<ReleaseNoteSignal[] | undefined> = [];
  /** Headings without any content yet. */
  let waiting: ReleaseNoteLine[] = [];

  for (const { kind, raw, level } of readBlocks(body)) {
    if (kind === "code") {
      const code = raw
        .map((line) => `${/^\s{0,24}/.exec(line)![0].replaceAll("\t", "  ")}${publicLine(shortenDigests(line))}`.trimEnd())
        .join("\n");
      if (!code.trim()) continue;
      const kept = Array.from(code).slice(0, RELEASE_NOTES_MAX_LINE * 2).join("");
      if (kept !== code) truncated = true;
      lines.push({ kind, text: kept === code ? code : `${kept}…`, signals: [] });
    } else {
      const full = proseOf(raw.join(" "), fullName);
      if (!full) continue;
      const line = cut(full, RELEASE_NOTES_MAX_LINE);
      if (line !== full) truncated = true;
      if (kind === "heading") {
        const heading = line.replaceAll("**", "");
        const signals = headingSignals(heading);
        sections.length = level;
        sections[level] = signals;
        // "Security" alone only announces; "Security fixes" or "Fix CVE-2026-1" counts by itself.
        const own = { kind, text: heading, signals: alertsIn(startOf(heading), ALERT_RULES) };
        lines.push(own);
        waiting.push(own);
      } else {
        const section = sections.filter((signals) => signals && signals.length > 0).at(-1) ?? [];
        // "Breaking changes: none" takes the claim of its heading back.
        if (NOTHING_RE.test(line)) for (const above of waiting) above.signals = [];
        waiting = [];
        lines.push({ kind, text: line, signals: lineSignals(line, section) });
      }
    }
    if (lines.length > RELEASE_NOTES_MAX_LINES) {
      lines.length = RELEASE_NOTES_MAX_LINES;
      return { lines, truncated: true };
    }
  }
  return { lines, truncated };
}

/* ------------------------------------------------------------------ *
 * Timeline
 * ------------------------------------------------------------------ */

interface Candidate {
  tag: string;
  ms: number | null;
  version: ParsedSemver | null;
  record: ReleaseNoteRecord;
}

function comparePrerelease(a: readonly string[], b: readonly string[]): number {
  // 1.0.0 comes after every 1.0.0-rc.
  if (a.length === 0 || b.length === 0) return Math.sign(b.length - a.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [left, right] = [a[i]!, b[i]!];
    if (left === right) continue;
    const [isLeft, isRight] = [/^\d+$/.test(left), /^\d+$/.test(right)];
    if (isLeft !== isRight) return isLeft ? -1 : 1;
    const order = isLeft ? Number(left) - Number(right) : compare(left, right);
    if (order) return Math.sign(order);
  }
  return Math.sign(a.length - b.length);
}

/** Highest version first; tags that are no version come last. */
function compareVersions(a: ParsedSemver | null, b: ParsedSemver | null): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return (
    compare(a.packageName ?? "", b.packageName ?? "") ||
    b.major - a.major ||
    b.minor - a.minor ||
    b.patch - a.patch ||
    comparePrerelease(b.prerelease, a.prerelease)
  );
}

/** A total order, so that neither the order of the input nor a repeated tag can change the result. */
function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.ms !== b.ms) return a.ms === null ? 1 : b.ms === null ? -1 : b.ms - a.ms;
  const byTag = compareVersions(a.version, b.version) || compare(a.tag, b.tag);
  if (byTag) return byTag;
  const [bodyA, bodyB] = [text(a.record.body), text(b.record.body)];
  return (
    bodyB.length - bodyA.length ||
    compare(bodyA, bodyB) ||
    compare(text(a.record.name), text(b.record.name)) ||
    compare(text(a.record.htmlUrl), text(b.record.htmlUrl)) ||
    compare(authorOf(a.record.author) ?? "", authorOf(b.record.author) ?? "") ||
    Number(a.record.prerelease === true) - Number(b.record.prerelease === true)
  );
}

const isPrerelease = ({ record, version }: Candidate): boolean =>
  record.prerelease === true || Boolean(version?.prerelease.length);

function toEntry(candidate: Candidate, fullName: string, buildLinks: boolean): ReleaseNotesEntry {
  const { tag, ms, record } = candidate;
  const { lines, truncated } = readNotes(record.body, fullName);
  const name = cut(proseOf(text(record.name).slice(0, 2000), fullName), MAX_TITLE).replaceAll("**", "");
  const title = name.replace(/^v/i, "") === tag.replace(/^v/i, "") ? "" : name;
  const alerts = lines.filter(({ signals }) => signals.some(isAlert));
  // A heading repeats what the lines below it say, unless there is only code below.
  const content = alerts.filter(({ kind }) => kind !== "heading");
  // Items name the changes; the sentences around them introduce or thank.
  const rank = ({ kind, signals }: ReleaseNoteLine) =>
    RELEASE_NOTE_SIGNALS.indexOf(signals[0]!) * 2 + (kind === "item" ? 0 : 1);
  const first = lines.find(({ kind }) => kind === "text" || kind === "item");
  return {
    tagName: tag,
    title,
    publishedAt: ms === null ? null : new Date(ms).toISOString(),
    prerelease: isPrerelease(candidate),
    author: authorOf(record.author),
    url: safeReleaseTagUrl(record.htmlUrl, tag) ?? (fullName && buildLinks ? tagUrl(fullName, tag) : null),
    signals: ordered([...alertsIn(title, ALERT_RULES), ...lines.flatMap(({ signals }) => signals)]),
    summary: first ? cut(first.text, MAX_SUMMARY) : "",
    highlights: (content.length > 0 ? content : alerts)
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, RELEASE_NOTES_MAX_HIGHLIGHTS),
    lines,
    truncated,
  };
}

function cadenceOf(candidates: readonly Candidate[], now: number | null): ReleaseNotesCadence {
  const dated = candidates.filter(({ ms }) => ms !== null);
  const days = [
    ...new Set(dated.filter((one) => !isPrerelease(one)).map(({ ms }) => Math.floor(ms! / DAY_MS))),
  ].sort((a, b) => b - a);
  const gaps = days.slice(1).map((day, i) => days[i]! - day).sort((a, b) => a - b);
  const middle = gaps.length >> 1;
  const median = gaps.length % 2 ? gaps[middle]! : (gaps[middle - 1]! + gaps[middle]!) / 2;
  const latest = dated[0]?.ms ?? null;
  return {
    shipDays: days.length,
    medianIntervalDays: gaps.length > 0 ? Math.round(median) : null,
    longestGapDays: gaps.at(-1) ?? null,
    latestAt: latest === null ? null : new Date(latest).toISOString(),
    daysSinceLatest: latest === null || now === null ? null : Math.max(0, Math.floor((now - latest) / DAY_MS)),
  };
}

/** The recent releases of a repository, newest first, with their notes read and marked. */
export function buildReleaseNotesTimeline(
  records: readonly ReleaseNoteRecord[] | null | undefined,
  options: ReleaseNotesOptions = {},
): ReleaseNotesTimeline {
  const fullName = repoName(options.fullName);
  const wanted = options.limit;
  const limit =
    typeof wanted === "number" && Number.isFinite(wanted)
      ? Math.min(RELEASE_NOTES_MAX_LIMIT, Math.max(1, Math.floor(wanted)))
      : RELEASE_NOTES_DEFAULT_LIMIT;
  const skipped = { drafts: 0, invalid: 0, duplicates: 0, older: 0 };

  const candidates: Candidate[] = [];
  for (const record of Array.isArray(records) ? (records as readonly unknown[]) : []) {
    const known = typeof record === "object" && record !== null ? (record as ReleaseNoteRecord) : {};
    const tag = tagOf(known.tagName);
    if (known.draft === true) skipped.drafts++;
    else if (!tag) skipped.invalid++;
    else {
      const ms = typeof known.publishedAt === "string" ? timeOf(known.publishedAt) : null;
      candidates.push({ tag, ms, version: parseSemverTag(tag), record: known });
    }
  }
  candidates.sort(compareCandidates);

  const seen = new Set<string>();
  const unique = candidates.filter(({ tag }) => !seen.has(tag) && seen.add(tag));
  skipped.duplicates = candidates.length - unique.length;
  skipped.older = Math.max(0, unique.length - limit);

  // Only the notes of the releases that are listed are read.
  const releases = unique
    .slice(0, limit)
    .map((candidate) => toEntry(candidate, fullName, options.buildLinks !== false));
  const counts = Object.fromEntries(
    RELEASE_NOTE_SIGNALS.map((id) => [id, releases.filter(({ signals }) => signals.includes(id)).length]),
  ) as Record<ReleaseNoteSignal, number>;
  return { fullName, releases, counts, cadence: cadenceOf(unique, timeOf(options.now)), skipped };
}

/** True when the release has a note about security, a breaking change, migration or a deprecation. */
export const needsAttention = ({ signals }: Pick<ReleaseNotesEntry, "signals">): boolean => signals.some(isAlert);

/* ------------------------------------------------------------------ *
 * Reading what GitHub or the reader provides
 * ------------------------------------------------------------------ */

/** Characters of pasted text or of a file. */
export const RELEASE_NOTES_MAX_IMPORT = 2 * 1024 * 1024;

/** The fields of a release from the REST API, GraphQL or `gh release list --json`. */
export function toReleaseNoteRecord(value: unknown): ReleaseNoteRecord {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return {
    tagName: raw.tagName ?? raw.tag_name,
    name: raw.name,
    body: raw.body ?? raw.description,
    publishedAt: raw.publishedAt ?? raw.published_at,
    prerelease: raw.prerelease ?? raw.isPrerelease,
    draft: raw.draft ?? raw.isDraft,
    htmlUrl: raw.htmlUrl ?? raw.html_url ?? raw.url,
    author: raw.author,
  };
}

export type ReleaseNotesImport =
  | { ok: true; format: "json" | "changelog"; records: ReleaseNoteRecord[] }
  | { ok: false; error: "empty" | "too-large" | "unreadable" };

/** `## [1.2.0] - 2026-01-02`, `# v1.2`, `## pkg@1.2.0 (2026-01-02)`, `## Version 1.2.0`. */
const VERSION_HEADING =
  /^ {0,3}#{1,4}\s+(?:(?:release|version)\s+)?\[?((?:@?[\w./-]{1,100}@)?v?\d{1,9}(?:\.\d{1,9}){1,3}(?:[-+][0-9A-Za-z.+-]{1,60})?)(?=[\s\]():,–—]|$)(.*)$/i;

function parseChangelog(source: string): ReleaseNoteRecord[] {
  const records: Array<ReleaseNoteRecord & { lines: string[] }> = [];
  let fence = "";
  let current: string[] | null = null;
  for (const line of source.split(/\r\n?|\n/)) {
    const mark = /^\s{0,12}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = "";
    } else if (mark) fence = mark;
    const heading = !fence && line.length <= 500 ? VERSION_HEADING.exec(line) : null;
    if (heading) {
      const date = /(?<!\d)(\d{4})[-/.](\d{2})[-/.](\d{2})(?!\d)/.exec(heading[2]!);
      current = [];
      records.push({
        tagName: heading[1],
        publishedAt: date ? `${date[1]}-${date[2]}-${date[3]}` : null,
        lines: current,
      });
    } else if (/^ {0,3}#{1,2}\s+\[?unreleased\b/i.test(line) && !fence) {
      current = null;
    } else current?.push(line);
  }
  return records.map(({ lines, ...record }) => ({ ...record, body: lines.join("\n") }));
}

/** Reads pasted releases: JSON from GitHub, or a changelog in Markdown with version headings. */
export function parseReleaseNotesImport(input: unknown): ReleaseNotesImport {
  const source = text(input).replace(/^\ufeff/, "");
  if (!source) return { ok: false, error: "empty" };
  if (source.length > RELEASE_NOTES_MAX_IMPORT) return { ok: false, error: "too-large" };
  if (/^\{|^\[\s*[\]{]/.test(source)) {
    try {
      const data: unknown = JSON.parse(source);
      const nested = (data as { releases?: unknown }).releases;
      const list = Array.isArray(data) ? data : Array.isArray(nested) ? nested : [data];
      const records = list.map(toReleaseNoteRecord);
      // An empty list is an answer; a list without a single tag is something else.
      if (records.length === 0 || records.some(({ tagName }) => tagOf(tagName))) {
        return { ok: true, format: "json", records };
      }
    } catch {
      // Not JSON after all.
    }
    return { ok: false, error: "unreadable" };
  }
  const records = parseChangelog(source);
  return records.length > 0
    ? { ok: true, format: "changelog", records }
    : { ok: false, error: "unreadable" };
}

/* ------------------------------------------------------------------ *
 * Texts
 * ------------------------------------------------------------------ */

export interface ReleaseNotesCopy {
  title: string;
  signals: Record<ReleaseNoteSignal, string>;
  prerelease: string;
  undated: string;
  noNotes: string;
  /** Says what the marks are worth. */
  note: string;
}

interface Texts extends ReleaseNotesCopy {
  empty: string;
  releases: (count: string, one: boolean) => string;
  counted: (label: string, count: string) => string;
  /** The rhythm of stable releases. */
  every: (days: string, one: boolean) => string;
  latest: (days: string, one: boolean) => string;
  latestToday: string;
}

const COPY: Record<SupportedLocale, Texts> = {
  "zh-TW": {
    title: "版本說明",
    signals: { security: "安全性", breaking: "破壞性變更", migration: "遷移", deprecation: "棄用", feature: "新功能", fix: "修正" },
    prerelease: "預發布",
    undated: "日期不明",
    noNotes: "這個版本沒有說明。",
    note: "標記是依文字規則判斷的，可能有遺漏；升級前請閱讀原始說明。",
    empty: "沒有已發布的版本",
    releases: (count) => `${count} 個版本`,
    counted: (label, count) => `${label} ${count}`,
    every: (days) => `約每 ${days} 天發布一次`,
    latest: (days) => `最新版本在 ${days} 天前`,
    latestToday: "最新版本在今天",
  },
  "zh-CN": {
    title: "版本说明",
    signals: { security: "安全性", breaking: "破坏性变更", migration: "迁移", deprecation: "弃用", feature: "新功能", fix: "修复" },
    prerelease: "预发布",
    undated: "日期不明",
    noNotes: "这个版本没有说明。",
    note: "标记是按文字规则判断的，可能有遗漏；升级前请阅读原始说明。",
    empty: "没有已发布的版本",
    releases: (count) => `${count} 个版本`,
    counted: (label, count) => `${label} ${count}`,
    every: (days) => `约每 ${days} 天发布一次`,
    latest: (days) => `最新版本在 ${days} 天前`,
    latestToday: "最新版本在今天",
  },
  en: {
    title: "Release notes",
    signals: { security: "Security", breaking: "Breaking", migration: "Migration", deprecation: "Deprecation", feature: "Feature", fix: "Fix" },
    prerelease: "Pre-release",
    undated: "No date",
    noNotes: "This release has no notes.",
    note: "The marks come from simple text rules and can miss something. Read the original notes before you upgrade.",
    empty: "No published releases",
    releases: (count, one) => `${count} ${one ? "release" : "releases"}`,
    counted: (label, count) => `${label} ${count}`,
    every: (days, one) => (one ? "about one a day" : `about every ${days} days`),
    latest: (days, one) => `latest ${days} ${one ? "day" : "days"} ago`,
    latestToday: "latest today",
  },
  ja: {
    title: "リリースノート",
    signals: { security: "セキュリティ", breaking: "破壊的変更", migration: "移行", deprecation: "非推奨", feature: "新機能", fix: "修正" },
    prerelease: "プレリリース",
    undated: "日付不明",
    noNotes: "このリリースには説明がありません。",
    note: "印は文字のルールによる判定で、見落としがあり得ます。更新前に元のリリースノートを確認してください。",
    empty: "公開されたリリースはありません",
    releases: (count) => `リリース ${count} 件`,
    counted: (label, count) => `${label} ${count}`,
    every: (days) => `約 ${days} 日ごとに公開`,
    latest: (days) => `最新は ${days} 日前`,
    latestToday: "最新は今日",
  },
  ko: {
    title: "릴리스 노트",
    signals: { security: "보안", breaking: "호환성 변경", migration: "마이그레이션", deprecation: "지원 중단 예정", feature: "새 기능", fix: "수정" },
    prerelease: "사전 릴리스",
    undated: "날짜 없음",
    noNotes: "이 릴리스에는 설명이 없습니다.",
    note: "표시는 간단한 텍스트 규칙으로 판단하므로 놓친 내용이 있을 수 있습니다. 업그레이드 전에 원문을 읽어 주세요.",
    empty: "게시된 릴리스 없음",
    releases: (count) => `릴리스 ${count}개`,
    counted: (label, count) => `${label} ${count}`,
    every: (days) => `약 ${days}일마다 게시`,
    latest: (days) => `최신 릴리스 ${days}일 전`,
    latestToday: "최신 릴리스 오늘",
  },
};

/** The labels in one of the five languages; anything else gets English. */
export const releaseNotesCopy = (locale?: string | null): ReleaseNotesCopy => COPY[normalizeLocale(locale, "en")];

/** One line such as "12 releases · Security 1 · Breaking 2 · about every 14 days". */
export function describeReleaseNotes(
  { releases, counts, cadence }: Pick<ReleaseNotesTimeline, "releases" | "counts" | "cadence">,
  locale?: string | null,
): string {
  const lang = normalizeLocale(locale, "en");
  const copy = COPY[lang];
  if (releases.length === 0) return copy.empty;
  const number = (value: number) => value.toLocaleString(lang);
  const { medianIntervalDays: median, daysSinceLatest: age } = cadence;
  return [
    copy.releases(number(releases.length), releases.length === 1),
    ...RELEASE_NOTE_ALERTS.filter((id) => counts[id] > 0).map((id) => copy.counted(copy.signals[id], number(counts[id]))),
    ...(median === null ? [] : [copy.every(number(median), median === 1)]),
    ...(age === null ? [] : [age === 0 ? copy.latestToday : copy.latest(number(age), age === 1)]),
  ].join(" · ");
}

/* ------------------------------------------------------------------ *
 * Digest
 * ------------------------------------------------------------------ */

/**
 * Text for Markdown that is pasted elsewhere. A name after "@" becomes code there, because GitHub
 * would notify that person.
 */
const digestText = (line: string): string =>
  escapeAwesomeInline(line.replace(/(`+)([^`]+)\1|\*\*/g, (_, tick?: string, code?: string) => (tick ? code!.trim() : "")))
    .replace(/(?<![\p{L}\p{N}_`/])@([A-Za-z0-9][\w-]*(?:\/[\w.-]+)?)/gu, "`@$1`");

/** The releases as Markdown: links, dates and the marked notes, or the summary where nothing is marked. */
export function formatReleaseNotesDigest(
  timeline: ReleaseNotesTimeline,
  options: { locale?: string | null } = {},
): string {
  const copy = COPY[normalizeLocale(options.locale, "en")];
  // A name shaped like a credential is left out, as in every other export.
  const name = redactForPublic(timeline.fullName) === timeline.fullName ? timeline.fullName : "";
  const out = [
    `# ${[copy.title, digestText(name)].filter(Boolean).join(" · ")}`,
    "",
    describeReleaseNotes(timeline, options.locale),
    "",
  ];
  for (const release of timeline.releases) {
    const tag = digestText(release.tagName);
    const facts = [
      release.publishedAt?.slice(0, 10) ?? copy.undated,
      ...(release.prerelease ? [copy.prerelease] : []),
      ...release.signals.map((id) => copy.signals[id]),
    ];
    out.push(`## ${release.url && name ? `[${tag}](${release.url.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"))})` : tag}`, "");
    if (release.title) out.push(`**${digestText(release.title)}**`, "");
    out.push(facts.join(" · "), "");
    if (release.highlights.length > 0) {
      for (const { text: line, signals } of release.highlights) {
        const labels = signals.filter(isAlert).map((id) => copy.signals[id]);
        out.push(`- **${labels.join(", ")}:** ${digestText(line)}`);
      }
    } else out.push(release.summary ? `- ${digestText(release.summary)}` : copy.noNotes);
    out.push("");
  }
  out.push(`_${copy.note}_`, "");
  return out.join("\n");
}

/** A name every file system takes. */
export function releaseNotesFilename({ fullName }: Pick<ReleaseNotesTimeline, "fullName">): string {
  const slug = redactForPublic(fullName) === fullName ? fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-") : "";
  return `release-notes-${slug.slice(0, 80).replace(/^-+|-+$/g, "") || "project"}.md`;
}
