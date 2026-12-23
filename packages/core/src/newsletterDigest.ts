/**
 * Curated newsletter digest publisher.
 *
 * Turns one week of curated GitHub picks into three publishable artefacts:
 * a Markdown file, an email-safe inline-CSS HTML newsletter, and a plain-text
 * version for chat and Slack.
 *
 * The rules that make the output safe to publish:
 * - Private notes (`personalNote`) never leave the process, in any format.
 * - Credential-shaped text is masked before it is written anywhere.
 * - The HTML uses tables and inline styles only: no script, no iframe, no event
 *   handlers, no external fonts, no tracking pixels.
 * - The output is deterministic: the same input always renders the same bytes.
 */

export interface DigestEntryInput {
  /** `owner/repo`. Entries without a valid name are dropped. */
  fullName: string;
  /** Repository page. Only `https://` URLs are used; anything else falls back to GitHub. */
  url?: string;
  description?: string | null;
  language?: string | null;
  stars?: number;
  /** Logins of the curators who recommended the repository. */
  curators?: readonly string[];
  /** One-line AI highlight. */
  whyTrending?: string | null;
  /** At most the first three highlights are used. */
  highlights?: readonly string[];
  /** At most the first four topics are used. */
  topics?: readonly string[];
  /** Private note. Never exported, in any format. */
  personalNote?: string | null;
}

export interface NewsletterDigestOptions {
  issueTitle: string;
  issueNumber?: number;
  dateRangeLabel?: string;
  introNote?: string;
  curatorHandle?: string;
  /** Default false, because a public newsletter should not sign a private account. */
  includeCuratorHandle?: boolean;
  locale?: "zh-TW" | "zh-CN" | "en" | "ja" | "ko" | (string & {});
  /** Default 25. */
  maxEntries?: number;
}

export interface NewsletterDigestResult {
  markdown: string;
  html: string;
  plainText: string;
  stats: {
    /** Entries actually published. */
    entryCount: number;
    /** Entries left out because the name or the link was unusable, or because it was a duplicate. */
    droppedInvalidCount: number;
    /** Published entries per language. Entries without a language count as "Unknown". */
    languageCounts: Record<string, number>;
    /** Distinct curator logins across the published entries. */
    uniqueCuratorCount: number;
  };
}

/* ------------------------------------------------------------------ *
 * Locale copy
 * ------------------------------------------------------------------ */

/** Locales with built-in copy. Any other locale falls back to English. */
export const NEWSLETTER_DIGEST_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

export type NewsletterDigestLocale = (typeof NEWSLETTER_DIGEST_LOCALES)[number];

interface DigestCopy {
  defaultTitle: string;
  issue: (number: string) => string;
  picks: string;
  ai: string;
  curators: string;
  highlights: string;
  topics: string;
  languages: string;
  languageSeparator: string;
  /** Between a label and its value. */
  labelSeparator: string;
  stars: string;
  empty: string;
  curatedBy: string;
  unknownLanguage: string;
}

const COPY: Record<NewsletterDigestLocale, DigestCopy> = {
  "zh-TW": {
    defaultTitle: "本週策展精選",
    issue: (n) => `第 ${n} 期`,
    picks: "本週焦點",
    ai: "AI 亮點",
    curators: "伯樂推薦",
    highlights: "重點摘錄",
    topics: "主題",
    languages: "語言分佈",
    languageSeparator: "：",
    labelSeparator: "：",
    stars: "★",
    empty: "本週沒有符合條件的精選專案。",
    curatedBy: "策展人",
    unknownLanguage: "未知語言",
  },
  "zh-CN": {
    defaultTitle: "本周策展精选",
    issue: (n) => `第 ${n} 期`,
    picks: "本周焦点",
    ai: "AI 亮点",
    curators: "伯乐推荐",
    highlights: "要点摘录",
    topics: "主题",
    languages: "语言分布",
    languageSeparator: "：",
    labelSeparator: "：",
    stars: "★",
    empty: "本周没有符合条件的精选项目。",
    curatedBy: "策展人",
    unknownLanguage: "未知语言",
  },
  en: {
    defaultTitle: "This Week's Curated Picks",
    issue: (n) => `Issue ${n}`,
    picks: "This week's picks",
    ai: "AI highlight",
    curators: "Curator picks",
    highlights: "Highlights",
    topics: "Topics",
    languages: "Language breakdown",
    languageSeparator: ": ",
    labelSeparator: ": ",
    stars: "★",
    empty: "No featured repositories this week.",
    curatedBy: "Curated by",
    unknownLanguage: "Unknown",
  },
  ja: {
    defaultTitle: "今週のキュレーション厳選",
    issue: (n) => `第${n}号`,
    picks: "今週の注目",
    ai: "AIハイライト",
    curators: "キュレーター推薦",
    highlights: "ハイライト",
    topics: "トピック",
    languages: "言語の分布",
    languageSeparator: "：",
    labelSeparator: "：",
    stars: "★",
    empty: "今週の注目リポジトリはありません。",
    curatedBy: "キュレーター",
    unknownLanguage: "不明",
  },
  ko: {
    defaultTitle: "이번 주 큐레이션 추천",
    issue: (n) => `${n}호`,
    picks: "이번 주 추천",
    ai: "AI 하이라이트",
    curators: "큐레이터 추천",
    highlights: "하이라이트",
    topics: "토픽",
    languages: "언어 분포",
    languageSeparator: ": ",
    labelSeparator: ": ",
    stars: "★",
    empty: "이번 주 추천 저장소가 없습니다.",
    curatedBy: "큐레이터",
    unknownLanguage: "알 수 없음",
  },
};

/** Unknown and malformed locales fall back to English. */
function resolveLocale(input: unknown): NewsletterDigestLocale {
  if (typeof input !== "string") return "en";
  const low = input.trim().toLowerCase().replace(/_/g, "-");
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
 * Redaction and text hygiene
 * ------------------------------------------------------------------ */

/** What a masked credential looks like in the output. */
export const NEWSLETTER_REDACTION = "[REDACTED]";

/**
 * Credential shapes. Each pattern is replaced as a whole, so that no tail of
 * a longer token survives. The look-behind keeps ordinary words such as
 * "task-manager" from being mistaken for a secret.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  // A long run with a digit or an upper-case letter: "sk-queue-processing" stays readable.
  /sk-(?=[A-Za-z0-9_-]{0,80}[A-Z0-9])[A-Za-z0-9_-]{12,}/g,
  /AIza[A-Za-z0-9_-]{5,}/g,
  /AKIA[0-9A-Z]{5,}/g,
  /Bearer\s+[^\s"'<>]{4,}/gi,
];

/** Markup that only makes sense in a browser, never in a newsletter. */
const HTML_TAG = /<\/?[a-zA-Z][^>]{0,500}>/g;
/** Scheme-like text that would turn into a link. */
const DANGEROUS_SCHEME = /(?<![A-Za-z0-9])(?:javascript|vbscript|data)\s*:/gi;
/** An event handler, even without its tag. */
const EVENT_HANDLER = /(?<![A-Za-z0-9])on[a-z]{3,}\s*=/gi;
/** Zero-width and bidi controls, which can hide a token or reorder a line. */
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
/** Control characters. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

const MAX_TITLE = 200;
const MAX_INTRO = 600;
const MAX_RANGE = 80;
const MAX_DESCRIPTION = 280;
const MAX_WHY = 320;
const MAX_HIGHLIGHT = 200;
const MAX_TOPIC = 60;
const MAX_CURATOR = 60;
const MAX_LANGUAGE = 40;
const DEFAULT_MAX_ENTRIES = 25;
const MAX_HIGHLIGHTS = 3;
const MAX_TOPICS = 4;

/** Replaces every known credential shape with the redaction placeholder. */
export function redactNewsletterSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, NEWSLETTER_REDACTION);
  return out;
}

/**
 * One safe line of public text: no markup, no credential, no control
 * character, no dangerous scheme, and no longer than `maxLength`.
 */
export function sanitizeNewsletterText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = value.replace(INVISIBLE, "");
  text = text.replace(HTML_TAG, "");
  text = redactNewsletterSecrets(text);
  text = text.replace(DANGEROUS_SCHEME, NEWSLETTER_REDACTION);
  text = text.replace(EVENT_HANDLER, `${NEWSLETTER_REDACTION}=`);
  text = text.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const limit = Math.max(1, Math.floor(maxLength));
  if (text.length <= limit) return text;
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const head = chars.slice(0, limit - 1).join("");
  const cut = head.lastIndexOf(" ");
  const body = cut > limit * 0.6 ? head.slice(0, cut) : head;
  return `${body.replace(/\s+$/, "")}…`;
}

/* ------------------------------------------------------------------ *
 * Escaping
 * ------------------------------------------------------------------ */

/** Escapes every character that could start markup, in HTML and in attributes. */
export function escapeNewsletterHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Untrusted text as literal Markdown. Angle brackets become entities. */
function mdText(text: string): string {
  return text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]{}#|~]/g, "\\$&")
    // The redaction placeholder is not markup, so it stays readable as written.
    .replace(/\\\[REDACTED\\\]/g, NEWSLETTER_REDACTION);
}

function mdLink(label: string, url: string): string {
  const safe = url.replace(/[()\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `[${mdText(label)}](${safe})`;
}

/** Thousands separators, without depending on the machine locale. */
function formatNumber(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/* ------------------------------------------------------------------ *
 * Entries
 * ------------------------------------------------------------------ */

interface DigestEntry {
  fullName: string;
  key: string;
  url: string;
  description: string;
  language: string;
  stars: number | null;
  curators: string[];
  whyTrending: string;
  highlights: string[];
  topics: string[];
}

const FULL_NAME = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** A repository name GitHub could actually have. */
function isValidFullName(value: string): boolean {
  if (!FULL_NAME.test(value)) return false;
  const [owner, repo] = value.split("/");
  if (!owner || !repo) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  if (owner.startsWith(".") || owner.endsWith(".") || owner.startsWith("-") || owner.endsWith("-")) return false;
  if (repo.startsWith(".") || repo.endsWith(".")) return false;
  return true;
}

/** Only a plain `https://` URL is ever published. */
function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw || /\s/.test(raw)) return null;
  if (!/^https:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (!url.hostname || url.username || url.password) return null;
    // A link carrying a credential is not a link.
    if (redactNewsletterSecrets(url.href) !== url.href) return null;
    return url.href;
  } catch {
    return null;
  }
}

function toStrings(value: unknown, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = sanitizeNewsletterText(item, maxLength);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function toEntry(input: DigestEntryInput): DigestEntry | null {
  if (!input || typeof input !== "object") return null;
  const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
  if (!isValidFullName(fullName)) return null;
  const fallbackUrl = `https://github.com/${fullName}`;
  const url = safeUrl(input.url) ?? fallbackUrl;
  const stars =
    typeof input.stars === "number" && Number.isFinite(input.stars) && input.stars >= 0
      ? Math.floor(input.stars)
      : null;
  return {
    fullName,
    key: fullName.toLowerCase(),
    url,
    description: sanitizeNewsletterText(input.description, MAX_DESCRIPTION),
    language: sanitizeNewsletterText(input.language, MAX_LANGUAGE),
    stars,
    curators: toStrings(input.curators, MAX_CURATOR),
    whyTrending: sanitizeNewsletterText(input.whyTrending, MAX_WHY),
    highlights: toStrings(input.highlights, MAX_HIGHLIGHT).slice(0, MAX_HIGHLIGHTS),
    topics: toStrings(input.topics, MAX_TOPIC).slice(0, MAX_TOPICS),
  };
}

/* ------------------------------------------------------------------ *
 * Rendering context
 * ------------------------------------------------------------------ */

interface DigestContext {
  copy: DigestCopy;
  locale: NewsletterDigestLocale;
  title: string;
  issueLabel: string;
  dateRange: string;
  intro: string;
  entries: DigestEntry[];
  languageRows: { language: string; count: number }[];
  curatorHandle: string;
}

function renderMarkdown(ctx: DigestContext): string {
  const t = ctx.copy;
  const blocks: string[] = [`# ${mdText(ctx.title)}`];
  const meta = [ctx.issueLabel, ctx.dateRange].filter(Boolean);
  if (meta.length > 0) blocks.push(`**${meta.map(mdText).join(" · ")}**`);
  if (ctx.intro) blocks.push(`> ${mdText(ctx.intro)}`);

  blocks.push(`## ${mdText(t.picks)}`);
  if (ctx.entries.length === 0) {
    blocks.push(mdText(t.empty));
  } else {
    blocks.push(ctx.entries.map((entry, index) => renderMarkdownEntry(entry, index, t)).join("\n"));
  }

  blocks.push(`## ${mdText(t.languages)}`);
  blocks.push(
    ctx.languageRows
      .map((row) => `- ${mdText(row.language)}${t.languageSeparator}${row.count}`)
      .join("\n"),
  );

  if (ctx.curatorHandle) blocks.push(`*${mdText(`${t.curatedBy} @${ctx.curatorHandle}`)}*`);

  return `${blocks.join("\n\n")}\n`;
}

function renderMarkdownEntry(entry: DigestEntry, index: number, t: DigestCopy): string {
  const head = [`**${mdLink(entry.fullName, entry.url)}**`];
  if (entry.language) head.push(mdText(entry.language));
  if (entry.stars !== null) head.push(`${t.stars} ${formatNumber(entry.stars)}`);
  const body: string[] = [];
  if (entry.description) body.push(mdText(entry.description));
  if (entry.whyTrending) body.push(`**${mdText(t.ai)}**${t.labelSeparator}${mdText(entry.whyTrending)}`);
  if (entry.highlights.length > 0) {
    body.push(`**${mdText(t.highlights)}**`);
    for (const highlight of entry.highlights) body.push(`- ${mdText(highlight)}`);
  }
  if (entry.curators.length > 0) {
    body.push(
      `**${mdText(t.curators)}**${t.labelSeparator}${entry.curators.map((c) => mdText(`@${c}`)).join(", ")}`,
    );
  }
  if (entry.topics.length > 0) {
    body.push(`**${mdText(t.topics)}**${t.labelSeparator}${entry.topics.map((topic) => mdText(topic)).join(", ")}`);
  }
  return [`${index + 1}. ${head.join(" · ")}`, ...body.map((line) => `   ${line}`)].join("\n");
}

function renderHtml(ctx: DigestContext): string {
  const t = ctx.copy;
  const parts: string[] = [];
  parts.push(
    `<div lang="${ctx.locale}" style="margin:0;padding:0;background-color:#f6f8fa;font-family:Arial,Helvetica,sans-serif;color:#0d1117;">`,
  );
  parts.push(
    '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">',
  );
  parts.push('<tr><td align="center" style="padding:24px 12px;">');
  parts.push(
    '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="600" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e1e4e8;border-radius:8px;">',
  );

  parts.push('<tr><td style="padding:24px 24px 8px 24px;">');
  parts.push(
    `<h1 style="margin:0 0 6px 0;font-size:22px;line-height:1.35;font-weight:700;color:#0d1117;">${escapeNewsletterHtml(ctx.title)}</h1>`,
  );
  const meta = [ctx.issueLabel, ctx.dateRange].filter(Boolean);
  if (meta.length > 0) {
    parts.push(
      `<p style="margin:0 0 12px 0;font-size:13px;line-height:1.5;color:#57606a;">${escapeNewsletterHtml(meta.join(" · "))}</p>`,
    );
  }
  if (ctx.intro) {
    parts.push(
      `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#24292f;">${escapeNewsletterHtml(ctx.intro)}</p>`,
    );
  }
  parts.push("</td></tr>");

  parts.push(
    `<tr><td style="padding:8px 24px 0 24px;"><h2 style="margin:0 0 8px 0;font-size:17px;line-height:1.4;font-weight:700;color:#0d1117;">${escapeNewsletterHtml(t.picks)}</h2></td></tr>`,
  );
  if (ctx.entries.length === 0) {
    parts.push(
      `<tr><td style="padding:0 24px 16px 24px;"><p style="margin:0;font-size:14px;line-height:1.6;color:#57606a;">${escapeNewsletterHtml(t.empty)}</p></td></tr>`,
    );
  }
  for (const entry of ctx.entries) {
    parts.push('<tr><td style="padding:16px 24px;border-top:1px solid #eaeef2;">');
    parts.push(
      `<p style="margin:0;font-size:16px;line-height:1.45;font-weight:700;"><a href="${escapeNewsletterHtml(entry.url)}" style="color:#0969da;text-decoration:none;">${escapeNewsletterHtml(entry.fullName)}</a></p>`,
    );
    const metaBits: string[] = [];
    if (entry.language) metaBits.push(escapeNewsletterHtml(entry.language));
    if (entry.stars !== null) metaBits.push(escapeNewsletterHtml(`${t.stars} ${formatNumber(entry.stars)}`));
    if (metaBits.length > 0) {
      parts.push(
        `<p style="margin:4px 0 0 0;font-size:12px;line-height:1.5;color:#57606a;">${metaBits.join(" &middot; ")}</p>`,
      );
    }
    if (entry.description) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:14px;line-height:1.6;color:#24292f;">${escapeNewsletterHtml(entry.description)}</p>`,
      );
    }
    if (entry.whyTrending) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:13px;line-height:1.6;color:#24292f;"><strong style="color:#0d1117;">${escapeNewsletterHtml(t.ai)}${escapeNewsletterHtml(t.labelSeparator)}</strong> ${escapeNewsletterHtml(entry.whyTrending)}</p>`,
      );
    }
    if (entry.highlights.length > 0) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:13px;line-height:1.6;color:#24292f;"><strong style="color:#0d1117;">${escapeNewsletterHtml(t.highlights)}</strong></p>`,
      );
      parts.push(
        '<ul style="margin:4px 0 0 0;padding-left:20px;font-size:13px;line-height:1.6;color:#24292f;">',
      );
      for (const highlight of entry.highlights) {
        parts.push(`<li style="margin:0 0 4px 0;">${escapeNewsletterHtml(highlight)}</li>`);
      }
      parts.push("</ul>");
    }
    if (entry.curators.length > 0) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:13px;line-height:1.6;color:#24292f;"><strong style="color:#0d1117;">${escapeNewsletterHtml(t.curators)}${escapeNewsletterHtml(t.labelSeparator)}</strong> ${entry.curators.map((c) => escapeNewsletterHtml(`@${c}`)).join(", ")}</p>`,
      );
    }
    if (entry.topics.length > 0) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:12px;line-height:1.6;color:#57606a;"><strong style="color:#24292f;">${escapeNewsletterHtml(t.topics)}${escapeNewsletterHtml(t.labelSeparator)}</strong> ${entry.topics.map((topic) => escapeNewsletterHtml(topic)).join(", ")}</p>`,
      );
    }
    parts.push("</td></tr>");
  }

  parts.push(
    `<tr><td style="padding:16px 24px;border-top:1px solid #eaeef2;"><h2 style="margin:0 0 8px 0;font-size:17px;line-height:1.4;font-weight:700;color:#0d1117;">${escapeNewsletterHtml(t.languages)}</h2>`,
  );
  parts.push(
    '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">',
  );
  for (const row of ctx.languageRows) {
    parts.push(
      `<tr><td style="padding:3px 0;font-size:13px;line-height:1.5;color:#24292f;">${escapeNewsletterHtml(row.language)}</td><td align="right" style="padding:3px 0;font-size:13px;line-height:1.5;color:#57606a;">${row.count}</td></tr>`,
    );
  }
  parts.push("</table></td></tr>");

  if (ctx.curatorHandle) {
    parts.push(
      `<tr><td style="padding:12px 24px 20px 24px;border-top:1px solid #eaeef2;"><p style="margin:0;font-size:12px;line-height:1.5;color:#8c959f;">${escapeNewsletterHtml(`${t.curatedBy} @${ctx.curatorHandle}`)}</p></td></tr>`,
    );
  }

  parts.push("</table>");
  parts.push("</td></tr>");
  parts.push("</table>");
  parts.push("</div>");
  return parts.join("\n");
}

function renderPlainText(ctx: DigestContext): string {
  const t = ctx.copy;
  const blocks: string[] = [ctx.title];
  const meta = [ctx.issueLabel, ctx.dateRange].filter(Boolean);
  if (meta.length > 0) blocks.push(meta.join(" · "));
  if (ctx.intro) blocks.push(ctx.intro);

  blocks.push(t.picks);
  if (ctx.entries.length === 0) {
    blocks.push(t.empty);
  } else {
    for (const [index, entry] of ctx.entries.entries()) {
      const lines: string[] = [`${index + 1}. ${entry.fullName}`, entry.url];
      const metaBits: string[] = [];
      if (entry.language) metaBits.push(entry.language);
      if (entry.stars !== null) metaBits.push(`${t.stars} ${formatNumber(entry.stars)}`);
      if (metaBits.length > 0) lines.push(metaBits.join(" · "));
      if (entry.description) lines.push(entry.description);
      if (entry.whyTrending) lines.push(`${t.ai}: ${entry.whyTrending}`);
      if (entry.highlights.length > 0) {
        lines.push(`${t.highlights}:`);
        for (const highlight of entry.highlights) lines.push(`- ${highlight}`);
      }
      if (entry.curators.length > 0) {
        lines.push(`${t.curators}: ${entry.curators.map((c) => `@${c}`).join(", ")}`);
      }
      if (entry.topics.length > 0) lines.push(`${t.topics}: ${entry.topics.join(", ")}`);
      blocks.push(lines.join("\n"));
    }
  }

  blocks.push(t.languages);
  blocks.push(
    ctx.languageRows.map((row) => `${row.language}${t.languageSeparator}${row.count}`).join("\n"),
  );

  if (ctx.curatorHandle) blocks.push(`${t.curatedBy} @${ctx.curatorHandle}`);

  return `${blocks.join("\n\n")}\n`;
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

/**
 * Builds the three publishable formats from the curated entries of one week.
 *
 * Never throws: invalid entries are dropped and counted, and an empty week
 * still produces a valid, publishable issue.
 */
export function buildNewsletterDigest(
  entries: readonly DigestEntryInput[],
  options: NewsletterDigestOptions,
): NewsletterDigestResult {
  const locale = resolveLocale(options?.locale);
  const copy = COPY[locale];
  const safeOptions = options ?? ({} as NewsletterDigestOptions);

  const title = sanitizeNewsletterText(safeOptions.issueTitle, MAX_TITLE) || copy.defaultTitle;
  const issueNumber =
    typeof safeOptions.issueNumber === "number" &&
    Number.isFinite(safeOptions.issueNumber) &&
    safeOptions.issueNumber >= 0
      ? Math.floor(safeOptions.issueNumber)
      : null;
  const issueLabel = issueNumber === null ? "" : copy.issue(formatNumber(issueNumber));
  const dateRange = sanitizeNewsletterText(safeOptions.dateRangeLabel, MAX_RANGE);
  const intro = sanitizeNewsletterText(safeOptions.introNote, MAX_INTRO);

  const requested =
    typeof safeOptions.maxEntries === "number" && Number.isFinite(safeOptions.maxEntries)
      ? Math.floor(safeOptions.maxEntries)
      : DEFAULT_MAX_ENTRIES;
  const limit = Math.max(0, requested);

  const seen = new Set<string>();
  const kept: DigestEntry[] = [];
  let droppedInvalidCount = 0;
  const list = Array.isArray(entries) ? entries : [];
  for (const input of list) {
    const entry = toEntry(input as DigestEntryInput);
    if (!entry || seen.has(entry.key)) {
      droppedInvalidCount += 1;
      continue;
    }
    seen.add(entry.key);
    if (kept.length < limit) kept.push(entry);
  }

  const languageCounts: Record<string, number> = {};
  const curators = new Set<string>();
  for (const entry of kept) {
    const language = entry.language || "Unknown";
    languageCounts[language] = (languageCounts[language] ?? 0) + 1;
    for (const curator of entry.curators) curators.add(curator.toLowerCase());
  }
  const languageRows = Object.entries(languageCounts)
    .map(([language, count]) => ({ language, count }))
    .sort((a, b) => b.count - a.count || (a.language < b.language ? -1 : a.language > b.language ? 1 : 0));

  const handle = sanitizeNewsletterText(safeOptions.curatorHandle, 60);
  const curatorHandle =
    safeOptions.includeCuratorHandle === true && GITHUB_LOGIN.test(handle) ? handle : "";

  const ctx: DigestContext = {
    copy,
    locale,
    title,
    issueLabel,
    dateRange,
    intro,
    entries: kept,
    languageRows,
    curatorHandle,
  };

  return {
    markdown: renderMarkdown(ctx),
    html: renderHtml(ctx),
    plainText: renderPlainText(ctx),
    stats: {
      entryCount: kept.length,
      droppedInvalidCount,
      languageCounts,
      uniqueCuratorCount: curators.size,
    },
  };
}
