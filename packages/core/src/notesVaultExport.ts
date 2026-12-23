/**
 * Starred-notes vault export engine (Obsidian / Logseq / Notion).
 *
 * A reader who annotates open-source projects inside Asterism usually wants
 * the whole curated set out as a second brain: an index page, one
 * map-of-content page per topic and one note per repository, each with valid
 * YAML frontmatter and wiki links that point back and forth.
 *
 * Three rules drive the module:
 * - Pure and deterministic. No clock, no I/O, no locale dependent formatting.
 *   "generatedAt" is an option, so the same input always renders the same bytes.
 * - Zero path traversal. Every relative path is built from a slug that may only
 *   contain [a-z0-9._-]; Windows reserved device names get a safe prefix.
 * - Zero YAML injection. Every string that reaches a frontmatter field goes
 *   through escapeYamlString, so a value can never open a second document.
 *
 * The module is standalone: it depends on no other part of the package.
 */

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** One annotated repository of the reader's starred set. */
export interface VaultNoteRepoInput {
  /** "owner/repo". */
  fullName: string;
  /** Repository page; only a public https URL is trusted. */
  url?: string;
  description?: string | null;
  language?: string | null;
  stars?: number;
  /** Topics of the repository on GitHub. */
  topics?: readonly string[];
  /** Tags the reader added by hand. */
  customTags?: readonly string[];
  /** The reader's own note. */
  personalNote?: string | null;
  /** The verdict of the AI curation pass. */
  aiVerdict?: string | null;
  /** ISO timestamp of the moment the reader decided to keep it. */
  decidedAt?: string | null;
}

/** One file of the exported vault. */
export interface VaultExportFile {
  /**
   * Path of the file inside the vault, for example "INDEX.md",
   * "topics/rust.md" or "repos/owner--repo.md". Never absolute, never
   * contains "..", and every segment only holds [A-Za-z0-9._-].
   */
  relativePath: string;
  /** The whole file, frontmatter included. */
  content: string;
}

export interface NotesVaultExportOptions {
  /** Title of the vault; defaults to a localized title. */
  vaultTitle?: string;
  /**
   * Default: false. Only repositories carrying a note, a tag or an AI verdict
   * get their own page. Set to true to include every repository.
   */
  includeUnannotated?: boolean;
  /** Default: true. Credential shapes are replaced with "[REDACTED]". */
  redactSecrets?: boolean;
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** ISO timestamp written into the output; defaults to the current time. */
  generatedAt?: string;
  /** Maximum number of repository pages; defaults to 500. */
  maxRepos?: number;
}

export interface NotesVaultExportResult {
  /** Every file of the vault, sorted by path. No path appears twice. */
  files: VaultExportFile[];
  stats: {
    /** Repository note pages written. */
    repoPageCount: number;
    /** Map-of-content pages written, one per topic. */
    topicMocCount: number;
    /** Every file written, index page included. */
    totalFiles: number;
    /** Input entries that produced no page. */
    skippedCount: number;
  };
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** Written in place of anything that looks like a credential. */
export const NOTES_VAULT_REDACTED = "[REDACTED]";

/** Repository pages written when the caller does not choose a limit. */
export const DEFAULT_MAX_VAULT_REPOS = 500;

/** Hard ceiling, so that a typo cannot produce an enormous vault. */
export const MAX_VAULT_REPOS = 5000;

/** Hard ceiling for the number of map-of-content pages. */
export const MAX_VAULT_TOPIC_PAGES = 200;

/**
 * Related projects linked from one note, closest first. Without a limit, one topic shared by the
 * whole library links every note to every other one, and 2,000 notes grow to 140 MB. The topic
 * pages still list every project.
 */
export const MAX_VAULT_RELATED_REPOS = 12;

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 400;
const MAX_NOTE_LENGTH = 4000;
const MAX_VERDICT_LENGTH = 2000;
const MAX_LABEL_LENGTH = 60;
const MAX_TOPICS_PER_REPO = 20;
const MAX_TAGS_PER_REPO = 20;

/* ------------------------------------------------------------------ *
 * Labels
 * ------------------------------------------------------------------ */

/** Every label of the vault, in one locale. */
export interface NotesVaultLabels {
  defaultTitle: string;
  generated: string;
  topics: string;
  repositories: string;
  languages: string;
  empty: string;
  note: string;
  verdict: string;
  related: string;
  backToIndex: string;
  decidedAt: string;
  stars: string;
  untagged: string;
  moc: string;
}

/** The locales the engine can render. */
export type NotesVaultLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

const EN_LABELS: NotesVaultLabels = {
  defaultTitle: "Starred Notes Vault",
  generated: "Generated at",
  topics: "Topics",
  repositories: "Repositories",
  languages: "By language",
  empty: "No annotated repository yet.",
  note: "Personal note",
  verdict: "AI verdict",
  related: "Related projects",
  backToIndex: "Back to index",
  decidedAt: "Decided at",
  stars: "Stars",
  untagged: "Uncategorized",
  moc: "MOC",
};

const ZH_TW_LABELS: NotesVaultLabels = {
  defaultTitle: "星標筆記知識庫",
  generated: "產生時間",
  topics: "主題",
  repositories: "專案",
  languages: "依語言",
  empty: "尚無已標註的專案。",
  note: "私人筆記",
  verdict: "AI 評語",
  related: "相關專案",
  backToIndex: "回到索引",
  decidedAt: "決定於",
  stars: "星數",
  untagged: "未分類",
  moc: "MOC",
};

const ZH_CN_LABELS: NotesVaultLabels = {
  defaultTitle: "星标笔记知识库",
  generated: "生成时间",
  topics: "主题",
  repositories: "项目",
  languages: "按语言",
  empty: "暂无已标注的项目。",
  note: "私人笔记",
  verdict: "AI 评语",
  related: "相关项目",
  backToIndex: "返回索引",
  decidedAt: "决定于",
  stars: "Star 数",
  untagged: "未分类",
  moc: "MOC",
};

const JA_LABELS: NotesVaultLabels = {
  defaultTitle: "スター付きノートボールト",
  generated: "生成日時",
  topics: "トピック",
  repositories: "リポジトリ",
  languages: "言語別",
  empty: "注釈付きのリポジトリはまだありません。",
  note: "個人メモ",
  verdict: "AI 評価",
  related: "関連プロジェクト",
  backToIndex: "インデックスへ戻る",
  decidedAt: "決定日",
  stars: "スター数",
  untagged: "未分類",
  moc: "MOC",
};

const KO_LABELS: NotesVaultLabels = {
  defaultTitle: "스타 노트 볼트",
  generated: "생성 시각",
  topics: "토픽",
  repositories: "저장소",
  languages: "언어별",
  empty: "주석이 있는 저장소가 아직 없습니다.",
  note: "개인 메모",
  verdict: "AI 평가",
  related: "관련 프로젝트",
  backToIndex: "인덱스로 돌아가기",
  decidedAt: "결정일",
  stars: "스타 수",
  untagged: "미분류",
  moc: "MOC",
};

const LABELS_BY_LOCALE: Readonly<Record<NotesVaultLocale, NotesVaultLabels>> = {
  "zh-TW": ZH_TW_LABELS,
  "zh-CN": ZH_CN_LABELS,
  en: EN_LABELS,
  ja: JA_LABELS,
  ko: KO_LABELS,
};

/**
 * Maps a BCP 47 tag onto a supported locale. Unknown tags fall back to
 * English, because an English vault is still correct.
 */
export function resolveVaultLocale(locale?: string | null): NotesVaultLocale {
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
export function notesVaultLabels(locale?: string | null): NotesVaultLabels {
  return LABELS_BY_LOCALE[resolveVaultLocale(locale)];
}

/* ------------------------------------------------------------------ *
 * Credential redaction
 * ------------------------------------------------------------------ */

/**
 * Credential shapes that must never reach a vault file. The bounds are
 * deliberately loose: a false positive costs one word, a miss leaks a key
 * that is still valid.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{6,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/g,
];

/**
 * Replaces credential-shaped text with the placeholder. The bearer rule runs
 * first, so that no "Bearer " survives next to a masked token.
 */
export function redactVaultSecrets(text: string): string {
  if (typeof text !== "string" || !text) return "";
  let out = text.replace(/(?<![A-Za-z])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, NOTES_VAULT_REDACTED);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, NOTES_VAULT_REDACTED);
  return out;
}

/* ------------------------------------------------------------------ *
 * Slugs: zero path traversal
 * ------------------------------------------------------------------ */

/**
 * Windows device names. They are reserved even with an extension, so
 * "nul.md" is as dangerous as "nul".
 */
const WINDOWS_RESERVED_NAMES: ReadonlySet<string> = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

/** The only characters a slug may hold. */
const SLUG_ALLOWED_RE = /^[a-z0-9._-]+$/;

/**
 * Turns any string into a file name that is safe on every platform.
 *
 * The result only holds [a-z0-9._-]. Path separators, traversal dots and
 * every character Windows forbids are removed, a trailing dot is dropped and
 * a reserved device name receives a safe prefix.
 */
export function toSafeVaultSlug(raw: string): string {
  const source = typeof raw === "string" ? raw : "";
  let slug = source.toLowerCase();
  // Everything outside the allowed set becomes a single dash.
  // Everything outside the allowed set becomes a single dash. A run of
  // dashes is kept: "owner--repo" is the name of a note, not a typo.
  slug = slug.replace(/[^a-z0-9._-]+/g, "-");
  // A run of dots can never stay: ".." is a traversal, "..." is worse.
  slug = slug.replace(/\.{2,}/g, ".");
  // A leading dot hides the file, a trailing dot is illegal on Windows.
  slug = slug.replace(/^[._-]+/, "");
  slug = slug.replace(/[._-]+$/, "");
  if (!slug) return "untitled";
  const stem = slug.split(".")[0] ?? "";
  if (WINDOWS_RESERVED_NAMES.has(stem)) slug = "_" + slug;
  return slug;
}

/** Whether a string may be used as one path segment of the vault. */
export function isSafeVaultSlug(value: string): boolean {
  if (typeof value !== "string" || !value) return false;
  if (!SLUG_ALLOWED_RE.test(value)) return false;
  if (value.includes("..")) return false;
  if (value === "." || value === "..") return false;
  const stem = value.split(".")[0] ?? "";
  if (WINDOWS_RESERVED_NAMES.has(stem)) return false;
  return true;
}

/* ------------------------------------------------------------------ *
 * YAML: zero injection
 * ------------------------------------------------------------------ */

/**
 * Quotes a value so that it can be written after "key: " and stay legal YAML.
 *
 * The result always is a double quoted scalar: backslashes, quotes, line
 * breaks, tabs and control characters are escaped, so the value can never
 * open a second document, never start a comment and never break the
 * frontmatter block.
 */
export function escapeYamlString(value: string): string {
  const raw = typeof value === "string" ? value : "";
  let out = "\"";
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\\") out += "\\\\";
    else if (ch === "\"") out += "\\\"";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 0x20 || code === 0x7f) {
      out += "\\u" + code.toString(16).padStart(4, "0");
    } else out += ch;
  }
  return out + "\"";
}

/* ------------------------------------------------------------------ *
 * Text helpers
 * ------------------------------------------------------------------ */

/** Control characters no renderer understands. */
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** Zero-width characters and bidi overrides: they hide text. */
const INVISIBLE_CHARS_RE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** The character a code span uses. */
const BACKTICK = String.fromCharCode(96);

/** Turns any value into one line of safe text. */
function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL_CHARS_RE, "").replace(INVISIBLE_CHARS_RE, "");
  text = text.replace(/\s+/g, " ").trim();
  if (!text) return "";
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd() + "…";
}

/** Turns any value into safe text that keeps its line breaks. */
function cleanMultiline(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL_CHARS_RE, "").replace(INVISIBLE_CHARS_RE, "");
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return "";
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd() + "…";
}

/**
 * Escapes the Markdown that could turn reader text into structure: a wiki
 * link opener, a code span, a heading or a list marker.
 */
function escapeBodyText(text: string): string {
  return text
    .replace(/\[\[/g, "\\[\\[")
    .replace(/\]\]/g, "\\]\\]")
    .replace(/\u0060/g, "\\" + BACKTICK)
    .replace(/(^|\n)(#{1,6})(?=\s)/g, "$1\\$2")
    .replace(/(^|\n)([-+>])(?=\s)/g, "$1\\$2");
}

/** A list of safe labels, de-duplicated case-insensitively. */
function cleanList(values: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const text = cleanText(value, maxLength);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** A non-negative whole number, or zero. */
function safeCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  return Math.floor(value);
}

/** An ISO 8601 timestamp, or nothing when the input is not a date. */
function normalizeIsoDate(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return "";
  return new Date(parsed).toISOString();
}

/* ------------------------------------------------------------------ *
 * Repository names and urls
 * ------------------------------------------------------------------ */

/** "owner/repo", without spaces or path separators. */
const FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Whether a string is a usable "owner/repo". */
function isValidFullName(value: string): boolean {
  if (!FULL_NAME_RE.test(value)) return false;
  const slash = value.indexOf("/");
  const owner = value.slice(0, slash);
  const repo = value.slice(slash + 1);
  if (!owner || !repo) return false;
  if (owner.includes("..") || repo.includes("..")) return false;
  if (owner.startsWith(".") || repo.startsWith(".")) return false;
  return true;
}

/**
 * The page of a repository. Only a public https URL is trusted; anything
 * else falls back to the GitHub page of the validated name.
 */
function safeRepoUrl(url: unknown, fullName: string): string {
  const fallback = "https://github.com/" + fullName;
  if (typeof url !== "string") return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;
  if (!/^https:\/\//i.test(trimmed)) return fallback;
  if (/[\s"'<>\\]/.test(trimmed)) return fallback;
  // A url that carries a credential is never written down.
  if (redactVaultSecrets(trimmed) !== trimmed) return fallback;
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/.test(trimmed)) return fallback;
  return trimmed;
}

/* ------------------------------------------------------------------ *
 * Normalized records
 * ------------------------------------------------------------------ */

interface VaultRepo {
  fullName: string;
  /** File name of the note, without extension. */
  slug: string;
  /** Path of the note inside the vault. */
  pagePath: string;
  /** Wiki link target of the note. */
  linkTarget: string;
  url: string;
  description: string;
  language: string;
  stars: number;
  topics: string[];
  tags: string[];
  note: string;
  verdict: string;
  decidedAt: string;
}

interface VaultTopic {
  /** The topic as the reader wrote it. */
  label: string;
  /** Key used to group topics, case-insensitively. */
  key: string;
  /** File name of the map-of-content page, without extension. */
  slug: string;
  pagePath: string;
  linkTarget: string;
  repos: VaultRepo[];
}

/**
 * Hands out a slug that is not used yet. Two different names can collapse
 * into one slug, for example "a--b/c" and "a/b--c", so the second one gets
 * a numeric suffix.
 */
function uniqueSlug(base: string, counts: Map<string, number>): string {
  const used = counts.get(base) ?? 0;
  let candidate = used === 0 ? base : base + "-" + String(used + 1);
  while (counts.has(candidate)) {
    const next = (counts.get(candidate) ?? 0) + 1;
    counts.set(candidate, next);
    candidate = base + "-" + String(next + 1);
  }
  counts.set(candidate, 1);
  return candidate;
}

/** Resolves the repository limit. */
function resolveMaxRepos(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MAX_VAULT_REPOS;
  if (value < 1) return DEFAULT_MAX_VAULT_REPOS;
  return Math.min(Math.floor(value), MAX_VAULT_REPOS);
}

/* ------------------------------------------------------------------ *
 * Renderers
 * ------------------------------------------------------------------ */

/** Wraps frontmatter fields into a YAML block. */
function renderFrontmatter(fields: readonly string[]): string {
  return ["---", ...fields, "---", ""].join("\n");
}

/** A wiki link, with an alias so that the note stays readable. */
function wikiLink(target: string, alias: string): string {
  return "[[" + target + "|" + alias + "]]";
}

/** A list of YAML scalars. */
function yamlList(values: readonly string[]): string {
  if (values.length === 0) return "[]";
  return "[" + values.map((value) => escapeYamlString(value)).join(", ") + "]";
}

/** The note of one repository. */
function renderRepoPage(
  repo: VaultRepo,
  labels: NotesVaultLabels,
  generatedAt: string,
  topicLinks: readonly { label: string; target: string }[],
  related: readonly VaultRepo[],
): string {
  const fields: string[] = [
    "type: \"repo\"",
    "title: " + escapeYamlString(repo.fullName),
    "repo: " + escapeYamlString(repo.fullName),
    "url: " + escapeYamlString(repo.url),
    "description: " + escapeYamlString(repo.description),
    "language: " + escapeYamlString(repo.language),
    "stars: " + String(repo.stars),
    "topics: " + yamlList(repo.topics),
    "tags: " + yamlList(repo.tags),
    "annotated: " + String(Boolean(repo.note || repo.verdict || repo.tags.length > 0)),
    "decided_at: " + escapeYamlString(repo.decidedAt),
    "generated_at: " + escapeYamlString(generatedAt),
  ];

  const lines: string[] = [];
  lines.push(renderFrontmatter(fields).trimEnd());
  lines.push("");
  lines.push("# " + escapeBodyText(repo.fullName));
  lines.push("");
  if (repo.description) {
    lines.push(escapeBodyText(repo.description));
    lines.push("");
  }
  const meta: string[] = [];
  if (repo.language) meta.push(escapeBodyText(repo.language));
  meta.push(labels.stars + ": " + String(repo.stars));
  if (repo.decidedAt) meta.push(labels.decidedAt + ": " + escapeBodyText(repo.decidedAt));
  lines.push(meta.join(" · "));
  lines.push("");
  if (repo.note) {
    lines.push("## " + labels.note);
    lines.push("");
    lines.push(escapeBodyText(repo.note));
    lines.push("");
  }
  if (repo.verdict) {
    lines.push("## " + labels.verdict);
    lines.push("");
    lines.push(escapeBodyText(repo.verdict));
    lines.push("");
  }
  if (topicLinks.length > 0) {
    lines.push("## " + labels.topics);
    lines.push("");
    for (const link of topicLinks) {
      lines.push("- " + wikiLink(link.target, link.label));
    }
    lines.push("");
  }
  if (related.length > 0) {
    lines.push("## " + labels.related);
    lines.push("");
    for (const other of related) {
      lines.push("- " + wikiLink(other.linkTarget, other.fullName));
    }
    lines.push("");
  }
  lines.push("- " + wikiLink("INDEX", labels.backToIndex));
  lines.push("");
  return lines.join("\n");
}

/** The map-of-content page of one topic, grouped by language. */
function renderTopicPage(
  topic: VaultTopic,
  labels: NotesVaultLabels,
  generatedAt: string,
): string {
  const fields: string[] = [
    "type: \"moc\"",
    "title: " + escapeYamlString(topic.label),
    "topic: " + escapeYamlString(topic.label),
    "repo_count: " + String(topic.repos.length),
    "generated_at: " + escapeYamlString(generatedAt),
  ];

  const byLanguage = new Map<string, VaultRepo[]>();
  for (const repo of topic.repos) {
    const key = repo.language || labels.untagged;
    const bucket = byLanguage.get(key);
    if (bucket) bucket.push(repo);
    else byLanguage.set(key, [repo]);
  }
  const languageKeys = Array.from(byLanguage.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const lines: string[] = [];
  lines.push(renderFrontmatter(fields).trimEnd());
  lines.push("");
  lines.push("# " + labels.moc + ": " + escapeBodyText(topic.label));
  lines.push("");
  lines.push(labels.repositories + ": " + String(topic.repos.length));
  lines.push("");
  for (const key of languageKeys) {
    lines.push("## " + escapeBodyText(key));
    lines.push("");
    for (const repo of byLanguage.get(key) ?? []) {
      const summary = repo.description ? " — " + escapeBodyText(repo.description) : "";
      lines.push("- " + wikiLink(repo.linkTarget, repo.fullName) + summary);
    }
    lines.push("");
  }
  lines.push("- " + wikiLink("INDEX", labels.backToIndex));
  lines.push("");
  return lines.join("\n");
}

/** The index page of the vault. */
function renderIndexPage(
  vaultTitle: string,
  labels: NotesVaultLabels,
  generatedAt: string,
  repos: readonly VaultRepo[],
  topics: readonly VaultTopic[],
): string {
  const fields: string[] = [
    "type: \"index\"",
    "title: " + escapeYamlString(vaultTitle),
    "repo_count: " + String(repos.length),
    "topic_count: " + String(topics.length),
    "generated_at: " + escapeYamlString(generatedAt),
  ];

  const lines: string[] = [];
  lines.push(renderFrontmatter(fields).trimEnd());
  lines.push("");
  lines.push("# " + escapeBodyText(vaultTitle));
  lines.push("");
  lines.push(labels.generated + ": " + escapeBodyText(generatedAt));
  lines.push("");

  lines.push("## " + labels.topics);
  lines.push("");
  if (topics.length === 0) {
    lines.push("_" + labels.empty + "_");
  } else {
    for (const topic of topics) {
      lines.push(
        "- " + wikiLink(topic.linkTarget, topic.label) + " (" + String(topic.repos.length) + ")",
      );
    }
  }
  lines.push("");

  lines.push("## " + labels.repositories);
  lines.push("");
  if (repos.length === 0) {
    lines.push("_" + labels.empty + "_");
  } else {
    for (const repo of repos) {
      const language = repo.language ? " — " + escapeBodyText(repo.language) : "";
      const stars = " — " + labels.stars + " " + String(repo.stars);
      lines.push("- " + wikiLink(repo.linkTarget, repo.fullName) + language + stars);
    }
  }
  lines.push("");

  const byLanguage = new Map<string, VaultRepo[]>();
  for (const repo of repos) {
    const key = repo.language || labels.untagged;
    const bucket = byLanguage.get(key);
    if (bucket) bucket.push(repo);
    else byLanguage.set(key, [repo]);
  }
  const languageKeys = Array.from(byLanguage.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (languageKeys.length > 0) {
    lines.push("## " + labels.languages);
    lines.push("");
    for (const key of languageKeys) {
      lines.push("### " + escapeBodyText(key));
      lines.push("");
      for (const repo of byLanguage.get(key) ?? []) {
        lines.push("- " + wikiLink(repo.linkTarget, repo.fullName));
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * Builds the whole vault: an index page, one map-of-content page per topic
 * and one note per annotated repository.
 *
 * The result depends only on the arguments: the same repositories and options
 * always produce the same files, which keeps a diff of an exported vault
 * readable.
 */
export function buildNotesVaultExport(
  repos: readonly VaultNoteRepoInput[],
  options?: NotesVaultExportOptions,
): NotesVaultExportResult {
  const opts = options ?? {};
  const locale = resolveVaultLocale(opts.locale);
  const labels = LABELS_BY_LOCALE[locale];
  const includeUnannotated = opts.includeUnannotated === true;
  const redact = opts.redactSecrets !== false;
  const maxRepos = resolveMaxRepos(opts.maxRepos);
  const generatedAt = normalizeIsoDate(opts.generatedAt) || new Date().toISOString();
  const vaultTitle = cleanText(opts.vaultTitle, MAX_TITLE_LENGTH) || labels.defaultTitle;

  /* Mask the credentials before anything is written down. */
  const masked = (value: unknown): unknown => {
    if (!redact) return value;
    if (typeof value === "string") return redactVaultSecrets(value);
    if (Array.isArray(value)) {
      return value.map((item) => (typeof item === "string" ? redactVaultSecrets(item) : item));
    }
    return value;
  };

  /* Collect the repositories. */
  const accepted: VaultRepo[] = [];
  const seenNames = new Set<string>();
  const slugCounts = new Map<string, number>();
  let skipped = 0;

  const list = Array.isArray(repos) ? repos : [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") {
      skipped += 1;
      continue;
    }
    const fullName = typeof raw.fullName === "string" ? raw.fullName.trim() : "";
    if (!isValidFullName(fullName)) {
      skipped += 1;
      continue;
    }
    const nameKey = fullName.toLowerCase();
    if (seenNames.has(nameKey)) {
      skipped += 1;
      continue;
    }
    seenNames.add(nameKey);

    const note = cleanMultiline(masked(raw.personalNote), MAX_NOTE_LENGTH);
    const verdict = cleanMultiline(masked(raw.aiVerdict), MAX_VERDICT_LENGTH);
    const topics = cleanList(masked(raw.topics), MAX_TOPICS_PER_REPO, MAX_LABEL_LENGTH);
    const tags = cleanList(masked(raw.customTags), MAX_TAGS_PER_REPO, MAX_LABEL_LENGTH);
    const annotated = note.length > 0 || verdict.length > 0 || tags.length > 0;
    if (!includeUnannotated && !annotated) {
      skipped += 1;
      continue;
    }
    if (accepted.length >= maxRepos) {
      skipped += 1;
      continue;
    }

    const slug = uniqueSlug(toSafeVaultSlug(fullName.replace("/", "--")), slugCounts);
    accepted.push({
      fullName,
      slug,
      pagePath: "repos/" + slug + ".md",
      linkTarget: "repos/" + slug,
      url: safeRepoUrl(raw.url, fullName),
      description: cleanText(masked(raw.description), MAX_DESCRIPTION_LENGTH),
      language: cleanText(masked(raw.language), MAX_LABEL_LENGTH),
      stars: safeCount(raw.stars),
      topics,
      tags,
      note,
      verdict,
      decidedAt: normalizeIsoDate(raw.decidedAt),
    });
  }

  /* Group the topics. */
  const topicMap = new Map<string, VaultTopic>();
  const topicSlugCounts = new Map<string, number>();
  const addTopic = (label: string, repo: VaultRepo): void => {
    const key = label.toLowerCase();
    let topic = topicMap.get(key);
    if (!topic) {
      const slug = uniqueSlug(toSafeVaultSlug(label), topicSlugCounts);
      topic = {
        label,
        key,
        slug,
        pagePath: "topics/" + slug + ".md",
        linkTarget: "topics/" + slug,
        repos: [],
      };
      topicMap.set(key, topic);
    }
    topic.repos.push(repo);
  };
  for (const repo of accepted) {
    for (const topic of repo.topics) addTopic(topic, repo);
    for (const tag of repo.tags) addTopic(tag, repo);
  }

  const topics = Array.from(topicMap.values())
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, MAX_VAULT_TOPIC_PAGES);

  /* The topics every repository belongs to. */
  const topicKeysOfRepo = new Map<string, string[]>();
  for (const repo of accepted) {
    const keys: string[] = [];
    for (const label of repo.topics.concat(repo.tags)) {
      const key = label.toLowerCase();
      if (!keys.includes(key)) keys.push(key);
    }
    topicKeysOfRepo.set(repo.slug, keys);
  }

  /* Render the files. */
  const files = new Map<string, VaultExportFile>();
  const addFile = (file: VaultExportFile): void => {
    if (files.has(file.relativePath)) {
      skipped += 1;
      return;
    }
    files.set(file.relativePath, file);
  };

  const orderedRepos = accepted.slice().sort((a, b) => {
    const left = a.fullName.toLowerCase();
    const right = b.fullName.toLowerCase();
    return left < right ? -1 : left > right ? 1 : 0;
  });

  /* The repositories of every topic, as positions in orderedRepos. */
  const positionsOfTopic = new Map<string, number[]>();
  orderedRepos.forEach((repo, position) => {
    for (const key of topicKeysOfRepo.get(repo.slug) ?? []) {
      const positions = positionsOfTopic.get(key);
      if (positions) positions.push(position);
      else positionsOfTopic.set(key, [position]);
    }
  });
  const relatedOf = (repo: VaultRepo, keys: readonly string[]): VaultRepo[] => {
    const shared = new Map<number, number>();
    for (const key of keys) {
      for (const position of positionsOfTopic.get(key) ?? []) {
        if (orderedRepos[position] !== repo) shared.set(position, (shared.get(position) ?? 0) + 1);
      }
    }
    return Array.from(shared)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, MAX_VAULT_RELATED_REPOS)
      .map(([position]) => orderedRepos[position]!);
  };

  for (const repo of orderedRepos) {
    const keys = topicKeysOfRepo.get(repo.slug) ?? [];
    const topicLinks = topics
      .filter((topic) => keys.includes(topic.key))
      .map((topic) => ({ label: topic.label, target: topic.linkTarget }));
    const related = relatedOf(repo, keys);
    addFile({
      relativePath: repo.pagePath,
      content: renderRepoPage(repo, labels, generatedAt, topicLinks, related),
    });
  }

  for (const topic of topics) {
    const members = (positionsOfTopic.get(topic.key) ?? []).map((position) => orderedRepos[position]!);
    addFile({
      relativePath: topic.pagePath,
      content: renderTopicPage({ ...topic, repos: members }, labels, generatedAt),
    });
  }

  addFile({
    relativePath: "INDEX.md",
    content: renderIndexPage(vaultTitle, labels, generatedAt, orderedRepos, topics),
  });

  const sortedFiles = Array.from(files.values()).sort((a, b) =>
    a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0,
  );

  return {
    files: sortedFiles,
    stats: {
      repoPageCount: orderedRepos.length,
      topicMocCount: topics.length,
      totalFiles: sortedFiles.length,
      skippedCount: skipped,
    },
  };
}
