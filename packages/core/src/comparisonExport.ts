
/**
 * Side-by-side comparison matrix export engine.
 *
 * The Compare Matrix in Asterism lets a reader put two to five candidate
 * projects next to each other and then copy the result into a technical
 * selection RFC, an ADR, a Notion page or a GitHub issue. This module turns
 * that matrix into three deterministic artifacts:
 *
 * - a Markdown table, ready to paste into a decision record,
 * - a CSV that cannot be turned into a spreadsheet formula,
 * - a structured JSON document for further automation.
 *
 * Three rules drive every decision here:
 * - Pure and deterministic. No clock, no I/O, no locale-dependent formatting.
 *   "generatedAt" is an option, so the same input always renders the same bytes.
 * - Private by default. The reader's own note never leaves the machine unless
 *   "includePersonalNotes" says so.
 * - Safe to paste. Credential-shaped text is masked, HTML fragments are
 *   neutralized, a pipe never breaks a table column and a leading "=" never
 *   becomes a spreadsheet formula.
 */

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** One candidate project in the comparison matrix. */
export interface ComparisonExportRepo {
  /** "owner/repo". */
  fullName: string;
  /** Repository page; only a public https URL is trusted. */
  url?: string;
  description?: string | null;
  language?: string | null;
  /** SPDX license id. */
  license?: string | null;
  /** Leave a count out when it is unknown: it is then exported as unknown, never as zero. */
  stars?: number;
  forks?: number;
  openIssues?: number;
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  archived?: boolean;
  topics?: readonly string[];
  /** Logins of the curators that endorsed the repository. */
  curators?: readonly string[];
  /** The reader's own verdict on this candidate. */
  verdictSummary?: string | null;
  /** The reader's private note. Never exported unless explicitly requested. */
  personalNote?: string | null;
}

export interface ComparisonExportOptions {
  /** Heading of the Markdown document and the JSON title. */
  title?: string;
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** Default: false, because a personal note is private. */
  includePersonalNotes?: boolean;
  /** ISO timestamp written into the output; defaults to the current time. */
  generatedAt?: string;
  /** Maximum number of repositories; defaults to 8. */
  maxRepos?: number;
}

export interface ComparisonExportOutput {
  /** Markdown comparison table. */
  markdown: string;
  /** RFC 4180 CSV that is safe to open in a spreadsheet. */
  csv: string;
  /** Structured JSON document. */
  json: string;
  /** Repositories actually written; duplicates and invalid names are dropped. */
  repoCount: number;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** Schema version of the JSON document, so that a consumer can migrate. */
export const COMPARISON_EXPORT_SCHEMA_VERSION = 1;

/** Repositories written when the caller does not choose a limit. */
export const DEFAULT_MAX_COMPARISON_REPOS = 8;

/** Hard ceiling, so that a typo cannot produce an enormous document. */
export const MAX_COMPARISON_REPOS = 50;

/** Written in place of anything that looks like a credential. */
export const REDACTED_PLACEHOLDER = "[REDACTED]";

const MAX_DESCRIPTION_LENGTH = 240;
const MAX_VERDICT_LENGTH = 320;
const MAX_NOTE_LENGTH = 400;
const MAX_SHORT_TEXT_LENGTH = 80;
const MAX_TOPIC_LENGTH = 60;
const MAX_TOPICS = 12;
const MAX_CURATORS = 12;

/** "owner/repo", without spaces or path separators. */
const FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/* ------------------------------------------------------------------ *
 * Labels
 * ------------------------------------------------------------------ */

/** Every label of the Markdown document, in one locale. */
export interface ComparisonExportLabels {
  title: string;
  generated: string;
  repos: string;
  empty: string;
  criterion: string;
  url: string;
  description: string;
  language: string;
  license: string;
  stars: string;
  forks: string;
  openIssues: string;
  lastPush: string;
  archived: string;
  topics: string;
  curators: string;
  verdict: string;
  note: string;
  yes: string;
  no: string;
}

/** The locales the engine can render. */
export type ComparisonExportLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

const EN_LABELS: ComparisonExportLabels = {
  title: "Comparison Matrix",
  generated: "Generated at",
  repos: "Repositories",
  empty: "No repositories to compare.",
  criterion: "Criterion",
  url: "Repository URL",
  description: "Description",
  language: "Language",
  license: "License",
  stars: "Stars",
  forks: "Forks",
  openIssues: "Open issues",
  lastPush: "Last push",
  archived: "Archived",
  topics: "Topics",
  curators: "Curators",
  verdict: "Verdict",
  note: "Personal note",
  yes: "Yes",
  no: "No",
};

const ZH_TW_LABELS: ComparisonExportLabels = {
  title: "並排比較矩陣",
  generated: "產生時間",
  repos: "專案數",
  empty: "沒有可比較的專案。",
  criterion: "比較項目",
  url: "專案網址",
  description: "簡介",
  language: "語言",
  license: "授權條款",
  stars: "星數",
  forks: "分支數",
  openIssues: "未結 Issue 數",
  lastPush: "最後推送",
  archived: "已封存",
  topics: "主題標籤",
  curators: "策展者",
  verdict: "結論",
  note: "私人筆記",
  yes: "是",
  no: "否",
};

const ZH_CN_LABELS: ComparisonExportLabels = {
  title: "并排比较矩阵",
  generated: "生成时间",
  repos: "项目数",
  empty: "没有可比较的项目。",
  criterion: "比较项",
  url: "项目网址",
  description: "简介",
  language: "语言",
  license: "许可证",
  stars: "Star 数",
  forks: "Fork 数",
  openIssues: "未关闭 Issue 数",
  lastPush: "最后推送",
  archived: "已归档",
  topics: "主题标签",
  curators: "策展人",
  verdict: "结论",
  note: "私人笔记",
  yes: "是",
  no: "否",
};

const JA_LABELS: ComparisonExportLabels = {
  title: "比較マトリクス",
  generated: "生成日時",
  repos: "リポジトリ数",
  empty: "比較するリポジトリがありません。",
  criterion: "比較項目",
  url: "リポジトリ URL",
  description: "説明",
  language: "言語",
  license: "ライセンス",
  stars: "スター数",
  forks: "フォーク数",
  openIssues: "未解決 Issue 数",
  lastPush: "最終プッシュ",
  archived: "アーカイブ済み",
  topics: "トピック",
  curators: "キュレーター",
  verdict: "評価",
  note: "個人メモ",
  yes: "はい",
  no: "いいえ",
};

const KO_LABELS: ComparisonExportLabels = {
  title: "비교 매트릭스",
  generated: "생성 시각",
  repos: "저장소 수",
  empty: "비교할 저장소가 없습니다.",
  criterion: "비교 항목",
  url: "저장소 URL",
  description: "설명",
  language: "언어",
  license: "라이선스",
  stars: "스타 수",
  forks: "포크 수",
  openIssues: "미해결 Issue 수",
  lastPush: "마지막 푸시",
  archived: "보관됨",
  topics: "토픽",
  curators: "큐레이터",
  verdict: "평가",
  note: "개인 메모",
  yes: "예",
  no: "아니오",
};

const LABELS_BY_LOCALE: Readonly<Record<ComparisonExportLocale, ComparisonExportLabels>> = {
  "zh-TW": ZH_TW_LABELS,
  "zh-CN": ZH_CN_LABELS,
  en: EN_LABELS,
  ja: JA_LABELS,
  ko: KO_LABELS,
};

/**
 * Maps a BCP 47 tag onto a supported locale. Unknown tags fall back to
 * English, because an English document is still correct.
 */
export function resolveComparisonLocale(locale?: string | null): ComparisonExportLocale {
  const raw = typeof locale === "string" ? locale.trim().toLowerCase().replace(/_/g, "-") : "";
  if (!raw) return "en";
  if (raw === "zh-tw" || raw.startsWith("zh-hant")) return "zh-TW";
  if (raw === "zh-cn" || raw.startsWith("zh-hans") || raw === "zh-sg" || raw === "zh-my") {
    return "zh-CN";
  }
  if (raw === "zh") return "zh-TW";
  if (raw === "en" || raw.startsWith("en-")) return "en";
  if (raw === "ja" || raw.startsWith("ja-")) return "ja";
  if (raw === "ko" || raw.startsWith("ko-")) return "ko";
  return "en";
}

/** The labels of one locale; handy for a preview or a test. */
export function comparisonExportLabels(locale?: string | null): ComparisonExportLabels {
  return LABELS_BY_LOCALE[resolveComparisonLocale(locale)];
}

/* ------------------------------------------------------------------ *
 * Credential redaction
 * ------------------------------------------------------------------ */

/**
 * Credential shapes that must never reach a document somebody else reads.
 * The bounds are deliberately loose: a false positive costs one word, a miss
 * leaks a key that is still valid.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{12,}/g,
  // A hyphenated variant, but only when it carries a digit: a slug such as
  // "sk-learn-extension-toolkit" is not a key.
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{12,}/g,
];

/**
 * Replaces credential-shaped text with the placeholder. The bearer rule runs
 * first, so that no "Bearer " survives next to a masked token.
 */
export function redactComparisonSecrets(text: string): string {
  if (typeof text !== "string" || !text) return "";
  let out = text.replace(/(?<![A-Za-z])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, REDACTED_PLACEHOLDER);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTED_PLACEHOLDER);
  return out;
}

/* ------------------------------------------------------------------ *
 * Text helpers
 * ------------------------------------------------------------------ */

/** Control characters that no renderer understands, plus zero-width marks. */
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const HIDDEN_CHARS_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/**
 * One safe line of plain text: masked, without control characters, without
 * line breaks and not too long. Redaction runs before and after the cut, so
 * that a key can neither hide at the end nor be split by the cut.
 */
function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = redactComparisonSecrets(value);
  text = text.replace(CONTROL_CHARS_RE, "").replace(HIDDEN_CHARS_RE, "");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLength) {
    const chars = Array.from(text);
    text = chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd() + "…";
  }
  return redactComparisonSecrets(text);
}

/** A short list, cleaned, de-duplicated and capped. */
function cleanList(values: unknown, limit: number, maxLength: number): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = cleanText(value, maxLength);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= limit) break;
  }
  return out;
}

/** Untrusted counts are never NaN, never negative and never fractional. */
function safeCount(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  return Math.floor(Math.min(value, Number.MAX_SAFE_INTEGER));
}

/** An unknown count stays blank. */
function countText(value: number | null): string {
  return value === null ? "" : String(value);
}

/** The date part of a parseable timestamp, or an empty string. */
function isoDate(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const ms = Date.parse(value.trim());
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Only a public https URL is trusted. Anything else (javascript:, data:,
 * plain http, a URL with credentials, a URL carrying a key) falls back to the
 * canonical GitHub page of the repository.
 */
function safeRepoUrl(value: unknown, fullName: string): string {
  const fallback = "https://github.com/" + fullName;
  if (typeof value !== "string") return fallback;
  const raw = value.trim();
  if (!raw) return fallback;
  if (!/^https:\/\//i.test(raw)) return fallback;
  if (/\s/.test(raw)) return fallback;
  if (raw.includes("@")) return fallback;
  if (redactComparisonSecrets(raw) !== raw) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  return raw;
}

/* ------------------------------------------------------------------ *
 * Escaping
 * ------------------------------------------------------------------ */

/**
 * Makes a value safe inside a Markdown table cell.
 *
 * - a pipe becomes an escaped pipe, so the column count cannot change,
 * - a line break becomes a space, so the row cannot end early,
 * - control characters and zero-width marks are removed,
 * - script-like HTML fragments are dropped and the remaining angle brackets
 *   become entities, so that pasted markup cannot become live HTML.
 */
export function escapeMarkdownTableCell(value: string): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL_CHARS_RE, "").replace(HIDDEN_CHARS_RE, "");
  text = text.replace(/\r\n|\r|\n/g, " ");
  text = text.replace(/<\s*\/?\s*script\b[^>]*>/gi, "");
  text = text.replace(/<\s*\/?\s*(?:iframe|object|embed|link|meta|svg)\b[^>]*>/gi, "");
  text = text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // The backslash runs first, so that the escapes added below stay single.
  text = text.replace(/\\/g, "\\\\");
  text = text.replace(/\|/g, "\\|");
  return text.trim();
}

/**
 * Makes a value safe as one CSV field.
 *
 * A leading "=", "+", "-", "@", tab or carriage return would make a spreadsheet
 * evaluate the cell, so such a field gets a leading apostrophe. The field is
 * then quoted when RFC 4180 requires it: an embedded quote is doubled, and a
 * comma or a line break forces the quotes around the whole field.
 */
export function sanitizeCsvFormulaCell(value: string): string {
  const raw = typeof value === "string" ? value : "";
  let text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
  if (!text) return "";
  // Leading whitespace never hides the trigger character.
  const leading = text.replace(/^[\s\u0000-\u001f]+/, "");
  if (/^[=+\-@\t\r]/.test(leading)) {
    text = "'" + text;
  }
  const needsQuotes = /[",\n\r]/.test(text) || /^\s/.test(text) || /\s$/.test(text);
  if (!needsQuotes) return text;
  return '"' + text.replace(/"/g, '""') + '"';
}

/* ------------------------------------------------------------------ *
 * Normalized rows
 * ------------------------------------------------------------------ */

interface ComparisonRow {
  fullName: string;
  url: string;
  description: string;
  language: string;
  license: string;
  /** Null when the caller does not know the count. */
  stars: number | null;
  forks: number | null;
  openIssues: number | null;
  lastPush: string;
  archived: boolean;
  topics: string[];
  curators: string[];
  verdictSummary: string;
  /** Null when the note must stay private. */
  personalNote: string | null;
}

function resolveMaxRepos(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MAX_COMPARISON_REPOS;
  if (value < 1) return DEFAULT_MAX_COMPARISON_REPOS;
  return Math.min(Math.floor(value), MAX_COMPARISON_REPOS);
}

function normalizeRepos(
  repos: readonly ComparisonExportRepo[],
  includePersonalNotes: boolean,
  maxRepos: number,
): ComparisonRow[] {
  const rows: ComparisonRow[] = [];
  if (!Array.isArray(repos)) return rows;
  const seen = new Set<string>();
  for (const repo of repos) {
    if (!repo || typeof repo !== "object") continue;
    const fullName = typeof repo.fullName === "string" ? repo.fullName.trim() : "";
    if (!FULL_NAME_RE.test(fullName)) continue;
    // The same repository must not appear twice, whatever its casing.
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      fullName,
      url: safeRepoUrl(repo.url, fullName),
      description: cleanText(repo.description, MAX_DESCRIPTION_LENGTH),
      language: cleanText(repo.language, MAX_SHORT_TEXT_LENGTH),
      license: cleanText(repo.license, MAX_SHORT_TEXT_LENGTH),
      stars: safeCount(repo.stars),
      forks: safeCount(repo.forks),
      openIssues: safeCount(repo.openIssues),
      lastPush: isoDate(repo.pushedAt),
      archived: repo.archived === true,
      topics: cleanList(repo.topics, MAX_TOPICS, MAX_TOPIC_LENGTH),
      curators: cleanList(repo.curators, MAX_CURATORS, MAX_TOPIC_LENGTH),
      verdictSummary: cleanText(repo.verdictSummary, MAX_VERDICT_LENGTH),
      personalNote: includePersonalNotes ? cleanText(repo.personalNote, MAX_NOTE_LENGTH) : null,
    });
    if (rows.length >= maxRepos) break;
  }
  return rows;
}

/* ------------------------------------------------------------------ *
 * Renderers
 * ------------------------------------------------------------------ */

/** A criterion that is unknown for every repository is left out of the table. */
function countRow(label: string, counts: readonly (number | null)[]): string[][] {
  return counts.every((count) => count === null) ? [] : [[label, ...counts.map(countText)]];
}

function renderMarkdown(
  rows: readonly ComparisonRow[],
  labels: ComparisonExportLabels,
  title: string,
  generatedAt: string,
): string {
  const lines: string[] = [];
  lines.push("# " + escapeMarkdownTableCell(title));
  lines.push("");
  lines.push("- " + labels.generated + ": " + escapeMarkdownTableCell(generatedAt));
  lines.push("- " + labels.repos + ": " + String(rows.length));
  lines.push("");
  if (rows.length === 0) {
    lines.push("_" + escapeMarkdownTableCell(labels.empty) + "_");
    return lines.join("\n") + "\n";
  }

  const header = [labels.criterion].concat(rows.map((row) => row.fullName));
  lines.push("| " + header.map(escapeMarkdownTableCell).join(" | ") + " |");
  lines.push("| " + header.map(() => "---").join(" | ") + " |");

  const body: string[][] = [
    [labels.url].concat(rows.map((row) => row.url)),
    [labels.description].concat(rows.map((row) => row.description)),
    [labels.language].concat(rows.map((row) => row.language)),
    [labels.license].concat(rows.map((row) => row.license)),
    ...countRow(labels.stars, rows.map((row) => row.stars)),
    ...countRow(labels.forks, rows.map((row) => row.forks)),
    ...countRow(labels.openIssues, rows.map((row) => row.openIssues)),
    [labels.lastPush].concat(rows.map((row) => row.lastPush)),
    [labels.archived].concat(rows.map((row) => (row.archived ? labels.yes : labels.no))),
    [labels.topics].concat(rows.map((row) => row.topics.join(", "))),
    [labels.curators].concat(rows.map((row) => row.curators.join(", "))),
    [labels.verdict].concat(rows.map((row) => row.verdictSummary)),
  ];
  // The personal note only exists when the reader asked for it.
  if (rows.some((row) => row.personalNote !== null)) {
    body.push([labels.note].concat(rows.map((row) => row.personalNote ?? "")));
  }
  for (const cells of body) {
    lines.push("| " + cells.map(escapeMarkdownTableCell).join(" | ") + " |");
  }
  return lines.join("\n") + "\n";
}

const CSV_HEADER = [
  "fullName",
  "url",
  "description",
  "language",
  "license",
  "stars",
  "forks",
  "openIssues",
  "lastPush",
  "archived",
  "topics",
  "curators",
  "verdictSummary",
];

function renderCsv(rows: readonly ComparisonRow[]): string {
  const withNote = rows.some((row) => row.personalNote !== null);
  const header = CSV_HEADER.concat(withNote ? ["personalNote"] : []);
  const lines: string[] = [header.map(sanitizeCsvFormulaCell).join(",")];
  for (const row of rows) {
    const fields = [
      row.fullName,
      row.url,
      row.description,
      row.language,
      row.license,
      countText(row.stars),
      countText(row.forks),
      countText(row.openIssues),
      row.lastPush,
      row.archived ? "true" : "false",
      row.topics.join("; "),
      row.curators.join("; "),
      row.verdictSummary,
    ];
    if (withNote) fields.push(row.personalNote ?? "");
    lines.push(fields.map(sanitizeCsvFormulaCell).join(","));
  }
  // RFC 4180 uses CRLF between records.
  return lines.join("\r\n") + "\r\n";
}

function renderJson(
  rows: readonly ComparisonRow[],
  title: string,
  locale: ComparisonExportLocale,
  generatedAt: string,
): string {
  const languages = Array.from(new Set(rows.map((row) => row.language).filter(Boolean))).sort();
  const licenses = Array.from(new Set(rows.map((row) => row.license).filter(Boolean))).sort();
  let totalStars = 0;
  let mostStarred: string | null = null;
  for (const row of rows) totalStars += row.stars ?? 0;
  // The winner is the first repository with the highest star count.
  let best = -1;
  for (const row of rows) {
    if (row.stars !== null && row.stars > best) {
      best = row.stars;
      mostStarred = row.fullName;
    }
  }

  const payload = {
    schemaVersion: COMPARISON_EXPORT_SCHEMA_VERSION,
    title,
    locale,
    generatedAt,
    repoCount: rows.length,
    summary: {
      repoCount: rows.length,
      languages,
      licenses,
      totalStars,
      mostStarred,
    },
    repos: rows.map((row) => {
      const entry: Record<string, unknown> = {
        fullName: row.fullName,
        url: row.url,
        description: row.description,
        language: row.language,
        license: row.license,
        stars: row.stars,
        forks: row.forks,
        openIssues: row.openIssues,
        lastPush: row.lastPush,
        archived: row.archived,
        topics: row.topics,
        curators: row.curators,
        verdictSummary: row.verdictSummary,
      };
      if (row.personalNote !== null) entry.personalNote = row.personalNote;
      return entry;
    }),
  };
  return JSON.stringify(payload, null, 2) + "\n";
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * Builds the Markdown, CSV and JSON rendering of a comparison matrix.
 *
 * The result depends only on the arguments: the same repositories and options
 * always produce the same bytes, which keeps a diff of an exported decision
 * record readable.
 */
export function buildComparisonExport(
  repos: readonly ComparisonExportRepo[],
  options?: ComparisonExportOptions,
): ComparisonExportOutput {
  const opts = options ?? {};
  const locale = resolveComparisonLocale(opts.locale);
  const labels = LABELS_BY_LOCALE[locale];
  const includePersonalNotes = opts.includePersonalNotes === true;
  const maxRepos = resolveMaxRepos(opts.maxRepos);
  const title =
    typeof opts.title === "string" && opts.title.trim() ? opts.title.trim() : labels.title;
  const generatedAt =
    typeof opts.generatedAt === "string" && opts.generatedAt.trim()
      ? opts.generatedAt.trim()
      : new Date().toISOString();

  const rows = normalizeRepos(repos, includePersonalNotes, maxRepos);
  return {
    markdown: renderMarkdown(rows, labels, title, generatedAt),
    csv: renderCsv(rows),
    json: renderJson(rows, title, locale, generatedAt),
    repoCount: rows.length,
  };
}
