/**
 * Single-file static showcase generator for curated repository collections.
 *
 * A curator who wants a hand-picked set of repositories published - on GitHub
 * Pages, on Cloudflare Pages or on a personal site - needs a page that is
 * entirely self contained: one file, no build step, no network, no fonts.
 * This module renders that page.
 *
 * Four rules drive the whole design:
 * - Zero script. The output holds no script tag, no inline event handler, no
 *   external stylesheet, font or image, and it ships a strict
 *   Content-Security-Policy that would refuse any of them anyway. The page
 *   stays readable with scripting disabled, forever.
 * - Nothing private leaves. Personal notes never reach the output, the
 *   curator stays anonymous unless the caller explicitly opts in, and every
 *   piece of public text is scanned for credential shapes before it is
 *   written.
 * - Every byte is escaped. Titles, descriptions, topics and handles are
 *   attacker controlled, so they are escaped as HTML entities before they are
 *   placed anywhere, and the few residual markup shapes that survive plain
 *   escaping (scheme prefixes, event handler look-alikes) are neutralised too.
 * - The same input renders the same bytes. No clock, no locale dependent
 *   formatting, no random identifiers: the timestamp is an option.
 */

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** One repository of the curated collection. */
export interface ShowcaseRepoInput {
  /** "owner/repo". Anything else is ignored. */
  fullName: string;
  /** Public repository description. */
  description?: string | null;
  /** Public curator recommendation. Optional. */
  whySelected?: string | null;
  /** Main language, used to group the cards. */
  language?: string | null;
  /** Star count. Unknown, negative or broken numbers are dropped. */
  stars?: number | null;
  /** SPDX identifier of the license, for example "MIT". */
  licenseSpdx?: string | null;
  /** Repository topics. */
  topics?: readonly string[];
  /** True when the repository is archived on GitHub. */
  archived?: boolean;
  /** The reader's own note. Strictly ignored: it never reaches the output. */
  personalNote?: string | null;
}

/** How the page is laid out. */
export interface CollectionShowcaseHtmlOptions {
  /** Page title. */
  title: string;
  /** One line under the title. */
  subtitle?: string;
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** The curator's login, published only when includeCuratorHandle allows it. */
  curatorHandle?: string | null;
  /** Default: false, so a collection stays anonymous unless asked otherwise. */
  includeCuratorHandle?: boolean;
  /** Default: "language". "flat" keeps every card in one section. */
  groupBy?: "language" | "flat";
  /** ISO timestamp written into the page. Defaults to the current time. */
  generatedAt?: string;
  /** Maximum number of repositories. Default and ceiling: 500. */
  maxRepos?: number;
}

/** What the generator produced. */
export interface CollectionShowcaseHtmlResult {
  /** The locale actually used, after fallback. */
  locale: ShowcaseLocale;
  /** The whole page, ready to be written as "index.html". */
  html: string;
  /** Repositories rendered on the page. */
  repoCount: number;
  /** Sections rendered on the page. */
  groupCount: number;
  /** True when valid repositories were left out by maxRepos. */
  truncated: boolean;
  /** Size of the page in UTF-8 bytes. */
  byteLength: number;
  /** A safe ASCII file name for the page. */
  suggestedFilename: string;
}

/** The locales the page can be rendered in. */
export type ShowcaseLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** Hard ceiling on the number of rendered repositories. */
export const MAX_SHOWCASE_HTML_REPOS = 500;

/** What a masked credential looks like in the output. */
export const SHOWCASE_REDACTED = "[REDACTED]";

/** Written into the file name when the title holds nothing sluggable. */
export const SHOWCASE_FALLBACK_FILENAME = "collection-showcase.html";

const MAX_TITLE_LENGTH = 160;
const MAX_SUBTITLE_LENGTH = 400;
const MAX_DESCRIPTION_LENGTH = 600;
const MAX_WHY_LENGTH = 400;
const MAX_LANGUAGE_LENGTH = 60;
const MAX_LICENSE_LENGTH = 60;
const MAX_HANDLE_LENGTH = 39;
const MAX_TOPIC_LENGTH = 50;
const MAX_TOPICS_PER_REPO = 8;
const MAX_FILENAME_LENGTH = 60;

/* ------------------------------------------------------------------ *
 * Labels
 * ------------------------------------------------------------------ */

/** Every visible string of the page, in one locale. */
export interface ShowcaseLabels {
  skipToContent: string;
  eyebrow: string;
  contents: string;
  repositories: string;
  groups: string;
  generated: string;
  curatedBy: string;
  stars: string;
  archived: string;
  license: string;
  topics: string;
  whySelected: string;
  otherGroup: string;
  allGroup: string;
  untitled: string;
  empty: string;
  footerNote: string;
  backToTop: string;
}

const EN_LABELS: ShowcaseLabels = {
  skipToContent: "Skip to main content",
  eyebrow: "Curated Collection",
  contents: "Contents",
  repositories: "Repositories",
  groups: "Groups",
  generated: "Generated",
  curatedBy: "Curated by",
  stars: "Stars",
  archived: "Archived",
  license: "License",
  topics: "Topics",
  whySelected: "Why this pick",
  otherGroup: "Other",
  allGroup: "All repositories",
  untitled: "Untitled Collection",
  empty: "This collection does not hold any repository yet.",
  footerNote: "Published as a single static page. Read it, share it, keep it.",
  backToTop: "Back to top",
};

const ZH_TW_LABELS: ShowcaseLabels = {
  skipToContent: "跳至主要內容",
  eyebrow: "策展精選",
  contents: "目錄",
  repositories: "專案數",
  groups: "分組數",
  generated: "產生於",
  curatedBy: "策展人",
  stars: "星數",
  archived: "已封存",
  license: "授權",
  topics: "主題",
  whySelected: "精選理由",
  otherGroup: "其他",
  allGroup: "全部專案",
  untitled: "未命名策展合集",
  empty: "這個合集目前還沒有任何專案。",
  footerNote: "以單一靜態頁面發布，內容可自由閱讀與分享。",
  backToTop: "回到頂端",
};

const ZH_CN_LABELS: ShowcaseLabels = {
  skipToContent: "跳到主要内容",
  eyebrow: "策展精选",
  contents: "目录",
  repositories: "项目数",
  groups: "分组数",
  generated: "生成于",
  curatedBy: "策展人",
  stars: "星数",
  archived: "已归档",
  license: "许可证",
  topics: "主题",
  whySelected: "精选理由",
  otherGroup: "其他",
  allGroup: "全部项目",
  untitled: "未命名策展合集",
  empty: "这个合集目前还没有任何项目。",
  footerNote: "以单一静态页面发布，内容可自由阅读与分享。",
  backToTop: "回到顶部",
};

const JA_LABELS: ShowcaseLabels = {
  skipToContent: "メインコンテンツへスキップ",
  eyebrow: "厳選コレクション",
  contents: "目次",
  repositories: "リポジトリ数",
  groups: "グループ数",
  generated: "生成日時",
  curatedBy: "選定者",
  stars: "スター数",
  archived: "アーカイブ済み",
  license: "ライセンス",
  topics: "トピック",
  whySelected: "選定理由",
  otherGroup: "その他",
  allGroup: "すべてのリポジトリ",
  untitled: "無題のコレクション",
  empty: "このコレクションにはまだリポジトリがありません。",
  footerNote: "単一の静的ページとして公開しました。読んで、共有して、残してください。",
  backToTop: "ページ上部へ",
};

const KO_LABELS: ShowcaseLabels = {
  skipToContent: "본문으로 건너뛰기",
  eyebrow: "큐레이션 컬렉션",
  contents: "목차",
  repositories: "저장소 수",
  groups: "그룹 수",
  generated: "생성 시각",
  curatedBy: "큐레이터",
  stars: "스타 수",
  archived: "보관됨",
  license: "라이선스",
  topics: "토픽",
  whySelected: "선정 이유",
  otherGroup: "기타",
  allGroup: "모든 저장소",
  untitled: "제목 없는 컬렉션",
  empty: "이 컬렉션에는 아직 저장소가 없습니다.",
  footerNote: "단일 정적 페이지로 공개했습니다. 읽고, 공유하고, 보관하세요.",
  backToTop: "맨 위로",
};

const LABELS_BY_LOCALE: Readonly<Record<ShowcaseLocale, ShowcaseLabels>> = {
  "zh-TW": ZH_TW_LABELS,
  "zh-CN": ZH_CN_LABELS,
  en: EN_LABELS,
  ja: JA_LABELS,
  ko: KO_LABELS,
};

/**
 * Maps a BCP 47 tag onto a supported locale. Unknown tags fall back to
 * English, because an English page is still correct.
 */
export function resolveShowcaseLocale(locale?: string | null): ShowcaseLocale {
  const raw = typeof locale === "string" ? locale.trim().toLowerCase().replace(/_/g, "-") : "";
  if (!raw) return "en";
  if (
    raw === "zh-tw" ||
    raw === "zh-hant" ||
    raw.startsWith("zh-hant-") ||
    raw === "zh-hk" ||
    raw === "zh-mo"
  ) {
    return "zh-TW";
  }
  if (
    raw === "zh-cn" ||
    raw === "zh-hans" ||
    raw.startsWith("zh-hans-") ||
    raw === "zh-sg" ||
    raw === "zh-my"
  ) {
    return "zh-CN";
  }
  if (raw === "zh" || raw.startsWith("zh-")) return "zh-TW";
  if (raw === "en" || raw.startsWith("en-")) return "en";
  if (raw === "ja" || raw.startsWith("ja-")) return "ja";
  if (raw === "ko" || raw.startsWith("ko-")) return "ko";
  return "en";
}

/** The labels of one locale; handy for a preview or a test. */
export function showcaseLabels(locale?: string | null): ShowcaseLabels {
  return LABELS_BY_LOCALE[resolveShowcaseLocale(locale)];
}

/* ------------------------------------------------------------------ *
 * Credential redaction
 * ------------------------------------------------------------------ */

/**
 * Credential shapes that must never reach a public page. The bounds are
 * deliberately loose: a false positive costs one word, a miss costs a key
 * that still works.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /gh[pousr]_[A-Za-z0-9]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{6,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
];

/**
 * Replaces credential-shaped text with the redaction placeholder. The bearer
 * rule runs first, so that no "Bearer " survives next to a masked token.
 */
export function redactShowcaseSecrets(text: string): string {
  if (typeof text !== "string" || !text) return "";
  let out = text.replace(
    /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    SHOWCASE_REDACTED,
  );
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SHOWCASE_REDACTED);
  return out;
}

/* ------------------------------------------------------------------ *
 * Text sanitation and escaping
 * ------------------------------------------------------------------ */

/**
 * Control characters, zero-width characters and bidi overrides. They hide a
 * token or reorder a line, so they never survive into a published page.
 */
const INVISIBLE_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

/**
 * Event handler attributes. They are inert once the text is escaped, but the
 * names still read like live handlers in the source, so the "=" is encoded.
 */
const EVENT_HANDLER_RE =
  /\b(?:on(?:click|dblclick|mousedown|mouseup|mousemove|mouseover|mouseout|mouseenter|mouseleave|contextmenu|wheel|keydown|keyup|keypress|input|change|submit|reset|focus|focusin|focusout|blur|load|unload|beforeunload|error|abort|scroll|resize|select|toggle|copy|cut|paste|drag|drop|dragover|dragenter|dragleave|play|pause|ended|canplay|timeupdate|volumechange|pointerdown|pointerup|pointermove|pointerover|pointerout|pointerenter|pointerleave|touchstart|touchend|touchmove|animationstart|animationend|animationiteration|transitionstart|transitionend|transitionrun|transitioncancel|message|storage|hashchange|popstate|online|offline|beforeprint|afterprint))\s*=/gi;

/** URL schemes that must not appear as a literal sequence in the source. */
const SCHEME_RE = /(javascript|vbscript):/gi;

/**
 * Escapes the five HTML entities. The ampersand goes first, so that an
 * escaped ampersand is never escaped twice.
 */
export function escapeHtml(value: string): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Turns any value into safe public text: credential shapes masked, invisible
 * characters dropped, whitespace folded and the length capped.
 */
export function sanitizeShowcaseText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  // Redact first, drop invisibles second, redact again: stripping a zero-width
  // character can glue two halves of a token back together.
  let text = redactShowcaseSecrets(value);
  text = text.replace(INVISIBLE_CHARS, "");
  text = redactShowcaseSecrets(text);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLength) text = text.slice(0, maxLength).trim();
  return text;
}

/**
 * Escapes text for a text node or an attribute value, and neutralises the
 * markup shapes that survive plain escaping.
 */
export function escapeShowcaseText(value: string): string {
  const escaped = escapeHtml(value);
  return escaped
    .replace(SCHEME_RE, (match) => match.slice(0, -1) + "&#58;")
    .replace(EVENT_HANDLER_RE, (match) => match.replace("=", "&#61;"));
}

/* ------------------------------------------------------------------ *
 * Slugs and file names
 * ------------------------------------------------------------------ */

/**
 * Turns any string into a slug that is safe on every platform: only
 * [a-z0-9-], no path separator, no traversal dot, ASCII only.
 */
export function toSafeShowcaseSlug(raw: string): string {
  const source = typeof raw === "string" ? raw : "";
  let slug = source
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length > MAX_FILENAME_LENGTH) {
    slug = slug.slice(0, MAX_FILENAME_LENGTH).replace(/-+$/g, "");
  }
  return slug;
}

/**
 * Builds the suggested file name of the page: a safe ASCII slug plus
 * ".html". Titles that hold no sluggable character fall back to a fixed name.
 */
export function toSafeShowcaseFilename(title: string): string {
  const slug = toSafeShowcaseSlug(title);
  if (!slug) return SHOWCASE_FALLBACK_FILENAME;
  return slug + ".html";
}

/* ------------------------------------------------------------------ *
 * Repository names
 * ------------------------------------------------------------------ */

/** GitHub owners: alphanumerics and dashes, at most 39 characters. */
const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/** GitHub repositories: alphanumerics, dots, dashes and underscores. */
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Validates an "owner/repo" pair and returns it unchanged, or null when the
 * name is not a legal GitHub repository. Path traversal, extra segments and
 * names that could be confused with a local path are all refused.
 */
export function normalizeRepoFullName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 140) return null;
  if (trimmed.includes("\\")) return null;
  if (/\s/.test(trimmed)) return null;
  const parts = trimmed.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0] ?? "";
  const repo = parts[1] ?? "";
  if (!OWNER_RE.test(owner)) return null;
  if (!REPO_RE.test(repo)) return null;
  if (repo === "." || repo === "..") return null;
  if (repo.startsWith(".")) return null;
  if (repo.endsWith(".git")) return null;
  if (owner.endsWith("-") || owner.startsWith("-")) return null;
  return owner + "/" + repo;
}

/* ------------------------------------------------------------------ *
 * Internal model
 * ------------------------------------------------------------------ */

/** A repository after validation and sanitation. */
interface NormalizedRepo {
  /** Display name, as written by the curator. */
  fullName: string;
  /** Canonical page. */
  url: string;
  /** Sanitised, not yet escaped. */
  description: string;
  /** Sanitised, not yet escaped. */
  whySelected: string;
  /** Sanitised, not yet escaped. Empty when the repository has no language. */
  language: string;
  /** Star count, or null when unknown. */
  stars: number | null;
  /** Sanitised, not yet escaped. */
  licenseSpdx: string;
  /** Sanitised, not yet escaped. */
  topics: string[];
  archived: boolean;
}

/** One rendered section. */
interface ShowcaseGroup {
  /** Anchor id, unique on the page. */
  id: string;
  /** Section heading, sanitised. */
  label: string;
  repos: NormalizedRepo[];
}

/**
 * Reads an own property. Inherited values are ignored, so a payload that
 * carries a prototype cannot inject a description or a note.
 */
function readOwn(source: unknown, key: string): unknown {
  if (!source || typeof source !== "object") return undefined;
  if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
  return (source as Record<string, unknown>)[key];
}

/** Normalises a star count: unknown, broken and negative numbers are dropped. */
function normalizeStars(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.floor(value);
}

/** Groups a number with commas, without depending on the machine locale. */
function formatCount(value: number): string {
  const digits = Math.abs(Math.floor(value)).toString();
  let out = "";
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ",";
    out += digits[i];
  }
  return value < 0 ? "-" + out : out;
}

/** Formats an ISO timestamp as a plain UTC date, for example "2026-12-24". */
function formatDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "";
  return new Date(parsed).toISOString().slice(0, 10);
}

/**
 * Sanitises one input repository, or returns null when it does not describe a
 * legal repository. The personal note is never read.
 */
function normalizeRepo(input: unknown): NormalizedRepo | null {
  const fullName = normalizeRepoFullName(readOwn(input, "fullName"));
  if (!fullName) return null;
  const [owner = "", repo = ""] = fullName.split("/");
  const topicsRaw = readOwn(input, "topics");
  const topics: string[] = [];
  if (Array.isArray(topicsRaw)) {
    for (const topic of topicsRaw) {
      if (typeof topic !== "string") continue;
      const clean = sanitizeShowcaseText(topic, MAX_TOPIC_LENGTH);
      if (!clean) continue;
      if (topics.some((existing) => existing.toLowerCase() === clean.toLowerCase())) continue;
      topics.push(clean);
      if (topics.length >= MAX_TOPICS_PER_REPO) break;
    }
  }
  return {
    fullName,
    url: "https://github.com/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo),
    description: sanitizeShowcaseText(readOwn(input, "description"), MAX_DESCRIPTION_LENGTH),
    whySelected: sanitizeShowcaseText(readOwn(input, "whySelected"), MAX_WHY_LENGTH),
    language: sanitizeShowcaseText(readOwn(input, "language"), MAX_LANGUAGE_LENGTH),
    stars: normalizeStars(readOwn(input, "stars")),
    licenseSpdx: sanitizeShowcaseText(readOwn(input, "licenseSpdx"), MAX_LICENSE_LENGTH),
    topics,
    archived: readOwn(input, "archived") === true,
  };
}

/* ------------------------------------------------------------------ *
 * Stylesheet
 * ------------------------------------------------------------------ */

/**
 * The whole stylesheet, inline. No import, no webfont, no external asset:
 * the page must render the same offline, in five years, on a phone.
 */
const STYLESHEET = [
  ":root{color-scheme:light dark;--bg:#faf9f6;--surface:#ffffff;--surface-2:#f3f1ec;--text:#14161a;--muted:#5b6270;--line:#e3dfd6;--accent:#1f5f4b;--accent-soft:#e7f0eb;--tag:#eeebe4;--shadow:0 1px 2px rgba(18,20,25,.05),0 10px 30px rgba(18,20,25,.06);--radius:14px;--maxw:1120px}",
  "@media (prefers-color-scheme:dark){:root{--bg:#0d0f12;--surface:#14171c;--surface-2:#1a1e25;--text:#e9e6e0;--muted:#98a0ad;--line:#272c35;--accent:#7fd1ae;--accent-soft:#14231e;--tag:#1d212a;--shadow:0 1px 2px rgba(0,0,0,.5),0 12px 34px rgba(0,0,0,.45)}}",
  "*,*::before,*::after{box-sizing:border-box}",
  "html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}",
  "body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue','Noto Sans','Noto Sans TC','Noto Sans JP','Noto Sans KR',sans-serif;font-size:16px;line-height:1.65;-webkit-font-smoothing:antialiased}",
  "a{color:var(--accent)}",
  ".wrap{width:100%;max-width:var(--maxw);margin-inline:auto;padding-inline:clamp(1rem,4vw,2.5rem)}",
  ".skip-link{position:absolute;left:-9999px;top:0;z-index:20;background:var(--accent);color:#fff;padding:.75rem 1.1rem;border-radius:0 0 10px 0;text-decoration:none;font-weight:600}",
  ".skip-link:focus{left:0}",
  ":focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:4px}",
  ".site-header{padding:clamp(2.5rem,7vw,5rem) 0 clamp(1.5rem,4vw,2.5rem);border-bottom:1px solid var(--line)}",
  ".eyebrow{margin:0 0 .75rem;text-transform:uppercase;letter-spacing:.14em;font-size:.72rem;font-weight:700;color:var(--accent)}",
  "h1{margin:0;font-size:clamp(1.9rem,5vw,3rem);line-height:1.15;letter-spacing:-.02em;font-weight:700}",
  ".subtitle{margin:.9rem 0 0;max-width:60ch;color:var(--muted);font-size:clamp(1rem,2.2vw,1.125rem)}",
  ".curator{margin:.85rem 0 0;color:var(--muted);font-size:.95rem}",
  ".curator b{color:var(--text)}",
  ".stats{display:flex;flex-wrap:wrap;gap:.75rem;margin:1.75rem 0 0;padding:0}",
  ".stats>div{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:.7rem 1rem;min-width:8.5rem;box-shadow:var(--shadow)}",
  ".stats dt{margin:0;font-size:.72rem;letter-spacing:.09em;text-transform:uppercase;color:var(--muted)}",
  ".stats dd{margin:.15rem 0 0;font-size:1.3rem;font-weight:700;font-variant-numeric:tabular-nums}",
  ".toc{margin:2rem 0 0}",
  ".toc .wrap{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:1.25rem 1.4rem}",
  ".toc h2{margin:0 0 .75rem;font-size:.78rem;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}",
  ".toc ul{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:.4rem 1.25rem}",
  ".toc a{display:inline-block;padding:.2rem 0;color:var(--text);text-decoration:none;border-bottom:1px solid transparent}",
  ".toc a:hover{border-bottom-color:var(--accent)}",
  ".toc .count{color:var(--muted);font-size:.85rem;margin-left:.35rem;font-variant-numeric:tabular-nums}",
  "main{padding:2.5rem 0 1rem}",
  ".group{margin:0 0 3rem}",
  ".group-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:.6rem;margin:0 0 1.1rem;padding-bottom:.6rem;border-bottom:2px solid var(--line)}",
  ".group-head h2{margin:0;font-size:1.35rem;letter-spacing:-.01em}",
  ".group-head .count{color:var(--muted);font-size:.9rem;font-variant-numeric:tabular-nums}",
  ".cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr));gap:1.1rem}",
  ".card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:1.15rem 1.25rem 1.25rem;box-shadow:var(--shadow);display:flex;flex-direction:column;gap:.55rem;min-width:0}",
  ".card h3{margin:0;font-size:1.05rem;line-height:1.35;word-break:break-word;overflow-wrap:anywhere}",
  ".card h3 a{color:var(--text);text-decoration:none}",
  ".card h3 a:hover{text-decoration:underline;text-decoration-color:var(--accent);text-underline-offset:3px}",
  ".card .desc{margin:0;color:var(--muted);font-size:.94rem;overflow-wrap:anywhere}",
  ".card .why{margin:0;padding:.65rem .8rem;background:var(--accent-soft);border-radius:10px;font-size:.92rem;overflow-wrap:anywhere}",
  ".card .why .label{display:block;font-size:.68rem;letter-spacing:.11em;text-transform:uppercase;color:var(--accent);font-weight:700;margin-bottom:.2rem}",
  ".meta{display:flex;flex-wrap:wrap;gap:.4rem;margin:0;padding:0;list-style:none}",
  ".meta li{display:inline-flex;align-items:center;gap:.3rem;max-width:100%;background:var(--tag);border-radius:999px;padding:.18rem .6rem;font-size:.76rem;color:var(--muted);overflow-wrap:anywhere}",
  ".meta li.lang{color:var(--text);font-weight:600}",
  ".topics{display:flex;flex-wrap:wrap;gap:.35rem;margin:0;padding:0;list-style:none}",
  ".topics li{border:1px solid var(--line);border-radius:999px;padding:.12rem .55rem;font-size:.72rem;color:var(--muted);overflow-wrap:anywhere}",
  ".empty{margin:2rem 0;padding:2rem 1.5rem;background:var(--surface);border:1px dashed var(--line);border-radius:var(--radius);text-align:center;color:var(--muted)}",
  ".site-footer{margin-top:3rem;padding:1.75rem 0 2.75rem;border-top:1px solid var(--line);color:var(--muted);font-size:.9rem;display:flex;flex-wrap:wrap;gap:.6rem 1.5rem;align-items:center;justify-content:space-between}",
  ".site-footer a{color:var(--accent)}",
  "@media (max-width:640px){.cards{grid-template-columns:1fr}.toc ul{grid-template-columns:1fr}.stats>div{flex:1 1 8rem}.site-footer{flex-direction:column;align-items:flex-start}}",
  "@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}",
  "@media print{.toc,.skip-link{display:none}.card{break-inside:avoid;box-shadow:none}.site-header{padding-top:0}}",
].join("");

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

/** Renders one repository card. */
function renderCard(repo: NormalizedRepo, labels: ShowcaseLabels): string {
  const parts: string[] = [];
  parts.push(
    '<article class="card"><h3><a href="' +
      escapeShowcaseText(repo.url) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeShowcaseText(repo.fullName) +
      "</a></h3>",
  );
  if (repo.description) {
    parts.push('<p class="desc">' + escapeShowcaseText(repo.description) + "</p>");
  }
  if (repo.whySelected) {
    parts.push(
      '<p class="why"><span class="label">' +
        escapeShowcaseText(labels.whySelected) +
        "</span>" +
        escapeShowcaseText(repo.whySelected) +
        "</p>",
    );
  }
  const meta: string[] = [];
  if (repo.language) {
    meta.push('<li class="lang">' + escapeShowcaseText(repo.language) + "</li>");
  }
  if (repo.stars !== null) {
    meta.push(
      "<li>" +
        escapeShowcaseText(labels.stars) +
        " " +
        escapeShowcaseText(formatCount(repo.stars)) +
        "</li>",
    );
  }
  if (repo.licenseSpdx) {
    meta.push(
      "<li>" +
        escapeShowcaseText(labels.license) +
        " " +
        escapeShowcaseText(repo.licenseSpdx) +
        "</li>",
    );
  }
  if (repo.archived) {
    meta.push("<li>" + escapeShowcaseText(labels.archived) + "</li>");
  }
  if (meta.length > 0) parts.push('<ul class="meta">' + meta.join("") + "</ul>");
  if (repo.topics.length > 0) {
    const chips = repo.topics
      .map((topic) => "<li>" + escapeShowcaseText(topic) + "</li>")
      .join("");
    parts.push('<ul class="topics">' + chips + "</ul>");
  }
  parts.push("</article>");
  return parts.join("");
}

/** Builds the section headings and the table of contents. */
function buildGroups(
  repos: NormalizedRepo[],
  groupBy: "language" | "flat",
  labels: ShowcaseLabels,
): ShowcaseGroup[] {
  if (groupBy === "flat") {
    if (repos.length === 0) return [];
    return [{ id: "group-all", label: labels.allGroup, repos }];
  }
  const buckets = new Map<string, NormalizedRepo[]>();
  for (const repo of repos) {
    const key = repo.language.toLowerCase();
    const bucket = buckets.get(key);
    if (bucket) bucket.push(repo);
    else buckets.set(key, [repo]);
  }
  const groups: ShowcaseGroup[] = [];
  const usedIds = new Set<string>();
  const entries = Array.from(buckets.entries()).sort((a, b) => {
    if (a[0] === "") return 1;
    if (b[0] === "") return -1;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  for (const [key, bucket] of entries) {
    const first = bucket[0];
    const label = first && first.language ? first.language : labels.otherGroup;
    const base = toSafeShowcaseSlug(key) || "other";
    let id = "group-" + base;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = "group-" + base + "-" + suffix;
      suffix += 1;
    }
    usedIds.add(id);
    groups.push({ id, label, repos: bucket });
  }
  return groups;
}

/** Renders the whole page. */
function renderPage(input: {
  locale: ShowcaseLocale;
  labels: ShowcaseLabels;
  title: string;
  subtitle: string;
  curator: string;
  generatedAt: string;
  groups: ShowcaseGroup[];
  repoCount: number;
  groupBy: "language" | "flat";
}): string {
  const { locale, labels } = input;
  const title = input.title || labels.untitled;
  const lines: string[] = [];

  lines.push("<!DOCTYPE html>");
  lines.push('<html lang="' + escapeShowcaseText(locale) + '">');
  lines.push("<head>");
  lines.push('<meta charset="utf-8">');
  lines.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  lines.push('<meta name="referrer" content="no-referrer">');
  lines.push(
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
  );
  lines.push("<title>" + escapeShowcaseText(title) + "</title>");
  lines.push("<style>" + STYLESHEET + "</style>");
  lines.push("</head>");
  lines.push("<body>");
  lines.push('<a class="skip-link" href="#main">' + escapeShowcaseText(labels.skipToContent) + "</a>");

  lines.push('<header class="site-header"><div class="wrap">');
  lines.push('<p class="eyebrow">' + escapeShowcaseText(labels.eyebrow) + "</p>");
  lines.push("<h1>" + escapeShowcaseText(title) + "</h1>");
  if (input.subtitle) {
    lines.push('<p class="subtitle">' + escapeShowcaseText(input.subtitle) + "</p>");
  }
  if (input.curator) {
    lines.push(
      '<p class="curator">' +
        escapeShowcaseText(labels.curatedBy) +
        " <b>" +
        escapeShowcaseText(input.curator) +
        "</b></p>",
    );
  }
  lines.push('<dl class="stats">');
  lines.push(
    "<div><dt>" +
      escapeShowcaseText(labels.repositories) +
      "</dt><dd>" +
      escapeShowcaseText(formatCount(input.repoCount)) +
      "</dd></div>",
  );
  if (input.groupBy === "language") {
    lines.push(
      "<div><dt>" +
        escapeShowcaseText(labels.groups) +
        "</dt><dd>" +
        escapeShowcaseText(formatCount(input.groups.length)) +
        "</dd></div>",
    );
  }
  const date = formatDate(input.generatedAt);
  if (date) {
    lines.push(
      "<div><dt>" +
        escapeShowcaseText(labels.generated) +
        '</dt><dd><time datetime="' +
        escapeShowcaseText(input.generatedAt) +
        '">' +
        escapeShowcaseText(date) +
        "</time></dd></div>",
    );
  }
  lines.push("</dl>");
  lines.push("</div></header>");

  if (input.groups.length > 0) {
    lines.push('<nav class="toc"><div class="wrap"><h2>' + escapeShowcaseText(labels.contents) + "</h2>");
    lines.push("<ul>");
    for (const group of input.groups) {
      lines.push(
        '<li><a href="#' +
          escapeShowcaseText(group.id) +
          '">' +
          escapeShowcaseText(group.label) +
          '<span class="count">' +
          escapeShowcaseText(formatCount(group.repos.length)) +
          "</span></a></li>",
      );
    }
    lines.push("</ul></div></nav>");
  }

  lines.push('<main id="main"><div class="wrap">');
  if (input.groups.length === 0) {
    lines.push('<p class="empty">' + escapeShowcaseText(labels.empty) + "</p>");
  }
  for (const group of input.groups) {
    lines.push('<section class="group" id="' + escapeShowcaseText(group.id) + '">');
    lines.push(
      '<div class="group-head"><h2>' +
        escapeShowcaseText(group.label) +
        '</h2><span class="count">' +
        escapeShowcaseText(formatCount(group.repos.length)) +
        "</span></div>",
    );
    lines.push('<div class="cards">');
    for (const repo of group.repos) lines.push(renderCard(repo, labels));
    lines.push("</div></section>");
  }
  lines.push("</div></main>");

  lines.push('<footer class="site-footer"><div class="wrap">');
  lines.push("<span>" + escapeShowcaseText(labels.footerNote) + "</span>");
  lines.push('<a href="#main">' + escapeShowcaseText(labels.backToTop) + "</a>");
  lines.push("</div></footer>");

  lines.push("</body>");
  lines.push("</html>");

  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * Renders a curated collection as one self contained, script free HTML page.
 *
 * The function is total: it never throws, whatever the input is. Repositories
 * that are not legal "owner/repo" pairs are ignored, duplicates are dropped
 * case-insensitively and the personal note of a repository is never read.
 */
export function buildCollectionShowcaseHtml(
  repos: readonly ShowcaseRepoInput[],
  options: CollectionShowcaseHtmlOptions,
): CollectionShowcaseHtmlResult {
  const locale = resolveShowcaseLocale(options?.locale);
  const labels = LABELS_BY_LOCALE[locale];

  const rawTitle = sanitizeShowcaseText(options?.title, MAX_TITLE_LENGTH);
  const title = rawTitle || labels.untitled;
  const subtitle = sanitizeShowcaseText(options?.subtitle, MAX_SUBTITLE_LENGTH);

  const curatorHandle = sanitizeShowcaseText(options?.curatorHandle, MAX_HANDLE_LENGTH);
  const curator = options?.includeCuratorHandle === true ? curatorHandle : "";

  let maxRepos = MAX_SHOWCASE_HTML_REPOS;
  if (typeof options?.maxRepos === "number" && Number.isFinite(options.maxRepos)) {
    maxRepos = Math.min(MAX_SHOWCASE_HTML_REPOS, Math.max(0, Math.floor(options.maxRepos)));
  }

  const groupBy = options?.groupBy === "flat" ? "flat" : "language";

  const valid: NormalizedRepo[] = [];
  const seen = new Set<string>();
  const inputList = Array.isArray(repos) ? repos : [];
  for (const entry of inputList) {
    const normalized = normalizeRepo(entry);
    if (!normalized) continue;
    const key = normalized.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push(normalized);
  }

  const truncated = valid.length > maxRepos;
  const selected = valid.slice(0, maxRepos);

  const groups = buildGroups(selected, groupBy, labels);

  let generatedAt: string;
  if (typeof options?.generatedAt === "string" && options.generatedAt.trim()) {
    const parsed = Date.parse(options.generatedAt);
    generatedAt = Number.isNaN(parsed) ? new Date().toISOString() : new Date(parsed).toISOString();
  } else {
    generatedAt = new Date().toISOString();
  }

  const html = renderPage({
    locale,
    labels,
    title,
    subtitle,
    curator,
    generatedAt,
    groups,
    repoCount: selected.length,
    groupBy,
  });

  return {
    locale,
    html,
    repoCount: selected.length,
    groupCount: groups.length,
    truncated,
    byteLength: new TextEncoder().encode(html).length,
    suggestedFilename: toSafeShowcaseFilename(title),
  };
}
