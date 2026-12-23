import type { GitHubClient } from "../github.ts";
import type { HttpPort } from "../ports.ts";
import { isCuratedListRepo } from "../signals.ts";
import type { EvidenceCitation, Repo, RepoKind } from "../types.ts";
import { toRepoKind, type EditorialKind } from "./editorial.ts";
import { forwardFinder } from "./llmJson.ts";
import { getToolCopy } from "./messages.ts";
import type { AgentTool } from "./runtime.ts";

const MANIFEST_FILES = [
  "package.json",
  "pyproject.toml",
  "Cargo.toml",
  "go.mod",
  "composer.json",
  "Gemfile",
];

/** Splits free text into comparable tokens (word boundaries, not substrings). */
export function tokenizeForMatch(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map((token) => token.replace(/^\.+|\.+$/g, ""))
    .filter((token) => token.length > 0);
}

/**
 * Word-boundary keyword match: "go" never matches "google", "cli" matches "sqlite-cli",
 * and multi-word keywords ("vector database") match when every part is present.
 */
export function matchesKeyword(tokens: string[], keyword: string): boolean {
  const parts = tokenizeForMatch(keyword);
  if (parts.length === 0) return false;
  if (parts.length === 1) {
    const key = parts[0];
    if (tokens.includes(key)) return true;
    // Long keywords may match a token prefix ("sqlite" -> "sqlite3").
    return key.length >= 4 && tokens.some((token) => token.startsWith(key));
  }
  return parts.every((part) => tokens.includes(part));
}

/** Maximum characters of compressed README handed to the model. */
export const AGENT_README_MAX_CHARS = 5000;

/** Raw README characters fetched before compression, so late "Why" sections are still seen. */
const README_RAW_MAX_CHARS = 24_000;

/** Kinds whose value lies in their content, so software maintenance metrics do not apply. */
export const NON_SOFTWARE_KINDS: ReadonlySet<RepoKind> = new Set<RepoKind>([
  "manifesto-or-license",
  "curated-resource",
  "research-or-benchmark",
]);

const README_CONTEXT_HEADING =
  /^\s{0,3}#{1,4}\s.*(why|motivation|background|story|faq|rationale|動機|动机|背景|緣起|缘起|為什麼|为什么|なぜ|背景|왜|배경)/i;

const HN_TIMEOUT_MS = 3_000;
const ISSUES_TIMEOUT_MS = 8_000;
const HN_MIN_POINTS = 20;
const KEYWORD_MAX_CHARS = 80;
const DAY_MS = 86_400_000;

/**
 * Characters a reader cannot see but a model or the layout reacts to: controls, zero-width and
 * bidi marks, tag characters and halves of a cut emoji. The joiners of emoji and scripts stay.
 */
const INVISIBLE =
  /[\u0000-\u0008\u000E-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u{E0000}-\u{E007F}\p{Surrogate}]/gu;

export function stripInvisible(text: string): string {
  return text.replace(INVISIBLE, "");
}

/** Replaces every part from a match of `open` to the next `close` with a space, in linear time. */
function dropSpans(text: string, open: RegExp, close: string): string {
  const findClose = forwardFinder(text, close);
  let out = "";
  let pos = 0;
  for (const { index, 0: mark } of text.matchAll(open)) {
    if (index < pos) continue;
    const end = findClose(index + mark.length);
    if (end === -1) break;
    out += `${text.slice(pos, index)} `;
    pos = end + close.length;
  }
  return out + text.slice(pos);
}

/** Drops badges, `[![alt](src)](href)`, or images, `![alt](src)`. */
function dropImages(text: string, badges: boolean): string {
  const open = badges ? "[![" : "![";
  const findOpen = forwardFinder(text, open);
  const findLabelEnd = forwardFinder(text, "]");
  const findSrcEnd = forwardFinder(text, ")");
  const findHrefEnd = forwardFinder(text, ")");
  let out = "";
  let pos = 0;
  for (let at = findOpen(0); at !== -1; at = findOpen(Math.max(at + 1, pos))) {
    const label = findLabelEnd(at + open.length);
    if (label === -1) break;
    if (text[label + 1] !== "(") continue;
    let end = findSrcEnd(label + 2);
    if (end !== -1 && badges) {
      if (!text.startsWith("](", end + 1)) continue;
      end = findHrefEnd(end + 3);
    }
    if (end === -1) break;
    out += `${text.slice(pos, at)} `;
    pos = end + 1;
  }
  return out + text.slice(pos);
}

/**
 * Compresses a raw README into a dense, token-cheap excerpt:
 * badges, images, raw HTML and fenced code blocks are dropped, whitespace is collapsed
 * and the result is cut on a word boundary. Runs in linear time on hostile input.
 */
export function compressReadme(raw: string, maxChars = AGENT_README_MAX_CHARS): string {
  if (!raw) return "";
  let text = dropImages(dropImages(stripInvisible(raw), true), false);
  // Raw html blocks
  text = dropSpans(text, /<img/gi, ">");
  text = dropSpans(text, /<!--/g, "-->");
  // Fenced code blocks
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/~~~[\s\S]*?~~~/g, " ");
  // A comment block that never closes hides the rest of the page from readers, so from the model too.
  const hidden = text.search(/^ {0,3}<!--(?!-?>)/m);
  if (hidden !== -1) text = text.slice(0, hidden);
  // Remaining html tags
  text = dropSpans(text, /<(?!>)/g, ">");
  // Headings, blockquotes and list markers keep their text but lose decoration
  text = text.replace(/^\s{0,3}#{1,6}\s*/gm, "");
  text = text.replace(/^\s{0,3}>\s?/gm, "");
  text = text.replace(/^[^\S\r\n\u2028\u2029]*[-*+]\s+/gm, "");
  text = text.replace(/^[^\S\r\n\u2028\u2029]*\d+\.\s+/gm, "");
  // Inline code and emphasis markers
  text = text.replace(/`([^`]*)`/g, "$1");
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)([^*_\n]+)\1/g, "$2");
  // Whitespace collapse
  text = text.replace(/\s+/g, " ").trim();

  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  const trimmed = lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut;
  return trimmed.replace(/[\uD800-\uDBFF]$/, "").trim();
}

/** Cuts at a word or character boundary and appends "…"; the result never exceeds `maxLen`. */
export function clipExcerpt(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen < 1) return "";
  let end = maxLen - 1;
  const inWord = (at: number) => at >= 0 && /[A-Za-z0-9_\u00C0-\u024F]/.test(text[at] ?? "");
  if (inWord(end) && inWord(end - 1)) {
    let start = end;
    while (inWord(start - 1)) start--;
    // A long unbroken run (a hash or URL) is cut where it stands.
    if (start > maxLen / 2) end = start;
  }
  // Never split a surrogate pair, a combining sequence or a joined emoji.
  const joins = /[\uDC00-\uDFFF\u0300-\u036F\u200D\uFE0E\uFE0F]/;
  while (end > 0 && (joins.test(text[end] ?? "") || text[end - 1] === "\u200D")) end--;
  while (end > 0 && /[\s,;:·、，；：([（「—-]/.test(text[end - 1])) end--;
  return `${text.slice(0, end)}…`;
}

/** Block syntax: comments, fenced code, heading/quote/list markers, rules, link definitions. */
function stripBlockMarkup(raw: string): string {
  let text = "";
  let pos = 0;
  for (;;) {
    const open = raw.indexOf("<!--", pos);
    text += raw.slice(pos, open === -1 ? undefined : open);
    const close = open === -1 ? -1 : raw.indexOf("-->", open + 4);
    if (close === -1) break;
    text += " ";
    pos = close + 3;
  }
  let fence = "";
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const mark = /^[ \t>]*(```|~~~)/.exec(line)?.[1];
    if (mark && (!fence || fence === mark)) {
      fence = fence ? "" : mark;
      continue;
    }
    if (fence || /^\s*(?:[-*_=][ \t]*){3,}$/.test(line) || /^ {0,3}\[[^\]]+\]:\s*\S/.test(line)) continue;
    // A table's delimiter row; the cells of the other rows stay.
    if (/^[\s|:-]+$/.test(line) && line.includes("-")) continue;
    lines.push(line.replace(/^\s*(?:>\s?)*(?:#{1,6}(?=\s|$)|[-*+]\s+(?:\[[ xX]\]\s)?|\d{1,9}[.)]\s+)?/, ""));
  }
  return lines.join("\n");
}

/** Index of the bracket closing the one at each position, or -1. */
function matchBrackets(text: string, open: string, close: string): Int32Array {
  const match = new Int32Array(text.length).fill(-1);
  const stack: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === open) stack.push(i);
    else if (text[i] === close && stack.length > 0) match[stack.pop()!] = i;
  }
  return match;
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

/**
 * README or issue Markdown as one line of plain text for the evidence list: links keep their
 * label; images, HTML tags, comments and code blocks go. Runs in linear time on hostile input.
 */
export function cleanEvidenceExcerpt(raw: string, maxLen: number): string {
  if (!raw) return "";
  const text = stripBlockMarkup(stripInvisible(raw));
  const parens = matchBrackets(text, "(", ")");
  const squares = matchBrackets(text, "[", "]");
  const out: string[] = [];
  const brackets: Array<{ at: number; image: boolean; afterWord: boolean }> = [];
  const isWord = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
  let nextGt = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "\\" && next && /[!-/:-@[-`{-~]/.test(next)) {
      out.push(next);
      i++;
    } else if (ch === "`") {
      let end = i;
      while (text[end + 1] === "`") end++;
      const close = text.indexOf("`", end + 1);
      // Without a closing mark there is none further on either, so this search never repeats.
      if (close === -1) {
        out.push(text.slice(end + 1).replace(/`/g, ""));
        break;
      }
      out.push(text.slice(end + 1, close));
      i = close;
      while (text[i + 1] === "`") i++;
    } else if (ch === "[" || (ch === "!" && next === "[")) {
      const image = ch === "!";
      brackets.push({ at: out.length, image, afterWord: isWord(text[i - 1]) });
      out.push(image ? "![" : "[");
      if (image) i++;
    } else if (ch === "]" && brackets.length > 0) {
      const { at, image, afterWord } = brackets.pop()!;
      const target =
        next === "(" ? parens[i + 1] : next === "[" && (image || !afterWord) ? squares[i + 1] : -1;
      if (target === -1) {
        out.push("]");
        continue;
      }
      if (image) out.length = at;
      else out[at] = "";
      if (image) out.push(" ");
      i = target;
    } else if (ch === "<" && next && /[A-Za-z/!?]/.test(next)) {
      if (nextGt !== -1 && nextGt <= i) nextGt = text.indexOf(">", i);
      const nextLt = text.indexOf("<", i + 1);
      // Not a tag when another "<" comes first.
      if (nextGt === -1 || (nextLt !== -1 && nextLt < nextGt)) {
        out.push(ch);
        continue;
      }
      const inner = text.slice(i + 1, nextGt);
      out.push(/^(?:https?:\/\/|mailto:)\S+$/i.test(inner) ? inner : " ");
      i = nextGt;
    } else if (ch === "*" || ch === "_" || ch === "~") {
      let end = i;
      while (text[end + 1] === ch) end++;
      const prev = text[i - 1];
      const after = text[end + 1];
      // Emphasis hugs a word on one side only; "2 * 3", "*.ts" and snake_case stay.
      const opens = !isWord(prev) && after !== undefined && /[\p{L}\p{N}["'“「(`]/u.test(after);
      const closes = prev !== undefined && !/\s/.test(prev) && !isWord(after);
      const strong = end > i && ch !== "_";
      if (!strong && (ch === "~" || !(opens || closes))) out.push(text.slice(i, end + 1));
      i = end;
    } else {
      out.push(ch);
    }
  }
  const plain = out
    .join("")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name])
    .replace(/\s+/g, " ")
    .trim();
  return clipExcerpt(plain, maxLen);
}

/** Raw sections, heading line included, whose heading matches. */
function readmeSections(raw: string, heading: RegExp): string[] {
  const sections: string[] = [];
  let current: string[] | null = null;
  let inFence = false;
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && /^\s{0,3}#{1,4}\s/.test(line)) {
      if (current) sections.push(current.join("\n"));
      current = heading.test(line) ? [line] : null;
      continue;
    }
    current?.push(line);
  }
  if (current) sections.push(current.join("\n"));
  return sections;
}

const README_MOTIVE_HEADING =
  /^\s{0,3}#{1,4}\s.*(\b(?:why|motivation|background|rationale|backstory)\b|動機|动机|背景|緣起|缘起|起因|為什麼|为什么|なぜ|경위|왜|배경|동기)/i;

const MOTIVE_MAX_CHARS = 220;
/** Enough text to find two sentences in; the sentence pattern is slow on long runs of dots. */
const MOTIVE_SOURCE_CHARS = 2000;

/** Opening sentences of the README's "Why / Motivation / Background" section; empty when absent. */
export function extractMotivation(raw: string): string {
  for (const section of readmeSections(raw, README_MOTIVE_HEADING)) {
    const body = cleanEvidenceExcerpt(section.split("\n").slice(1).join("\n"), MOTIVE_SOURCE_CHARS);
    if (body.length < 12) continue;
    let motive = "";
    for (const sentence of (body.match(/[\s\S]+?(?:[。！？]+|[.!?]+(?=\s|$)|$)/g) ?? []).slice(0, 2)) {
      if (motive && motive.length + sentence.length > MOTIVE_MAX_CHARS) break;
      motive += sentence;
    }
    return clipExcerpt(motive.trim(), MOTIVE_MAX_CHARS);
  }
  return "";
}

/**
 * Compressed README excerpt that keeps motivation / background / FAQ sections even when
 * they sit past the length limit.
 */
export function excerptReadme(raw: string, maxChars = AGENT_README_MAX_CHARS): string {
  const full = compressReadme(raw, Number.MAX_SAFE_INTEGER);
  if (full.length <= maxChars) return full;

  const sections = readmeSections(raw, README_CONTEXT_HEADING);
  const context = sections.length > 0 ? compressReadme(sections.join("\n"), Math.floor(maxChars * 0.4)) : "";
  const head = compressReadme(raw, maxChars - context.length - (context ? 5 : 0));
  // Sections already visible in the head need no repetition.
  if (!context || head.includes(context.slice(0, 120))) return compressReadme(raw, maxChars);
  return `${head} […] ${context}`;
}

export interface StarVelocity {
  stars: number;
  /** Null when the creation date is unknown. */
  ageDays: number | null;
  starsPerDay: number | null;
  level: "viral" | "rising" | "steady" | "unknown";
  daysSincePush: number | null;
}

/** Average star velocity since creation. Pure computation, no requests. */
export function computeStarVelocity(repo: Repo, now: Date = new Date()): StarVelocity {
  const daysSince = (iso: string): number | null => {
    const ms = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(ms) ? Math.max(0, (now.getTime() - ms) / DAY_MS) : null;
  };
  const age = daysSince(repo.createdAt);
  const pushed = daysSince(repo.pushedAt);
  const ageDays = age === null ? null : Math.max(1, Math.round(age));
  const starsPerDay = ageDays === null ? null : Math.round(repo.stars / ageDays);
  let level: StarVelocity["level"] = "unknown";
  if (ageDays !== null && starsPerDay !== null) {
    if (ageDays <= 30 && starsPerDay >= 500) level = "viral";
    else if (ageDays <= 90 && starsPerDay >= 50) level = "rising";
    else level = "steady";
  }
  return {
    stars: repo.stars,
    ageDays,
    starsPerDay,
    level,
    daysSincePush: pushed === null ? null : Math.floor(pushed),
  };
}

const MANIFESTO_RE =
  /\b(licen[cs]e|manifesto|petition|open letter|declaration|protest|boycott|pledge)\b|授權條款|授权条款|許可證|许可证|宣言|聲明|声明|抗議|抗议/i;
const RESEARCH_RE = /\b(paper|arxiv|benchmark|dataset|research)\b|論文|论文|資料集|数据集/i;
/** Wording that marks paper code or an evaluation suite even when the repository has source files. */
const RESEARCH_CODE_RE =
  /\bofficial (?:\w+ )?(?:implementation|code|repository)\b.*\b(?:paper|arxiv|neurips|icml|iclr|cvpr|acl|emnlp)\b|\b(?:code|implementation) (?:for|of) (?:the|our) paper\b|\bbenchmark (?:for|suite)\b|論文實作|论文实现/i;
const TEMPLATE_RE = /\b(template|boilerplate|starter|dotfiles|scaffold)\b(?!\s+(engine|literal|library|parser))|範本|模板/i;
const LIST_RE =
  /\b(lists?|collections?|curated|resources|tutorials?|roadmaps?|handbook|cheat ?sheets?|courses?|books)\b|清單|清单|合集|教學|教程|資源|资源|まとめ|모음/i;

/** Software named "awesome" (such as a window manager) is not a list: its description says what it does. */
function isCuratedRepo(repo: Repo): boolean {
  if (!isCuratedListRepo(repo.fullName, repo)) return false;
  const nameOnly = !isCuratedListRepo("_/_", repo);
  return !(
    nameOnly &&
    /awesome/i.test(repo.fullName) &&
    repo.language &&
    repo.description &&
    !LIST_RE.test(repo.description)
  );
}

const SOFTWARE_FORMS: Array<[EditorialKind, RegExp]> = [
  ["framework", /\b(framework|platform|runtime|orchestrator)\b|框架|平台|フレームワーク|프레임워크/gi],
  ["library", /\b(library|sdk|bindings?|crate|package|toolkit|wrapper|parser)\b|程式庫|函式庫|程序库|ライブラリ|라이브러리/gi],
  [
    "tool",
    /\b(cli|command[- ]line|tui|app|application|client|server|editor|terminal|extension|plugin|tool|utility|alternative|replacement|manager)\b|工具|ツール|도구/gi,
  ],
];

/** The noun a phrase ends on decides: "CLI framework" is a framework, "library for CLIs" a library. */
function softwareForm(text: string): EditorialKind | undefined {
  let best: { kind: EditorialKind; at: number } | undefined;
  for (const [kind, pattern] of SOFTWARE_FORMS) {
    for (const match of text.matchAll(pattern)) {
      if (!best || match.index > best.at) best = { kind, at: match.index };
    }
  }
  return best?.kind;
}

/** True when the root holds only prose, licensing and images: there is no code to maintain. */
export function isContentOnlyRoot(files: Array<{ name: string; type?: string }>): boolean {
  if (files.length === 0) return false;
  return files.every(({ name, type }) =>
    type === "dir"
      ? /^(\.github|assets|images?|img|docs?|translations?|i18n)$/i.test(name)
      : /^(readme|licen[cs]e|copying|notice|contributing|code_of_conduct|citation)/i.test(name) ||
        /\.(md|mdx|rst|pdf|png|jpe?g|gif|svg|webp)$/i.test(name) ||
        /^\.git(ignore|attributes)$/i.test(name),
  );
}

/**
 * Deterministic classification from metadata and, when known, the root listing.
 * Returns undefined when the evidence does not support any kind.
 */
export function inferEditorialKind(
  repo: Repo,
  rootFiles?: Array<{ name: string; type?: string }>,
): EditorialKind | undefined {
  const text = `${repo.fullName.replace(/[/_-]/g, " ")} ${repo.description} ${repo.topics.join(" ")}`;
  if (isCuratedRepo(repo)) return "awesome_or_curated";
  if (TEMPLATE_RE.test(text)) return "template_or_config";
  const nonCode = rootFiles && rootFiles.length > 0 ? isContentOnlyRoot(rootFiles) : !repo.language;
  if (nonCode && MANIFESTO_RE.test(text)) return "manifesto_or_license";
  if ((nonCode && RESEARCH_RE.test(text)) || RESEARCH_CODE_RE.test(repo.description)) return "research_or_benchmark";
  if (nonCode && LIST_RE.test(repo.description)) return "awesome_or_curated";
  if (!repo.language) return undefined;
  const description = repo.description.replace(/\b(?:cross|multi)-platform\b/gi, "");
  const headline = description.split(/\s(?:for|with|that|to|built|written|powered|using|based|on|in)\s|[,.:;，。：；]/i)[0];
  return softwareForm(headline) ?? softwareForm(repo.topics.join(" ")) ?? softwareForm(description);
}

/** Same classification in the persisted taxonomy, where code of an unclear form is still software. */
export function inferRepoKind(
  repo: Repo,
  rootFiles?: Array<{ name: string; type?: string }>,
): RepoKind | undefined {
  const kind = inferEditorialKind(repo, rootFiles);
  if (kind) return toRepoKind(kind);
  return repo.language ? "software" : undefined;
}

/** True when a known package manifest sits in the repository root. */
export function hasPackageManifest(files: Array<{ name: string }>): boolean {
  return files.some((f) => MANIFEST_FILES.includes(f.name));
}

export interface CommunityBuzz {
  velocity: StarVelocity;
  issues: Array<{
    title: string;
    comments: number;
    reactions: number;
    isPullRequest: boolean;
    excerpt: string;
  }>;
  hackerNews: Array<{
    title: string;
    points: number;
    comments: number;
    linksToRepo: boolean;
    /** ISO submission date, when the search API reports one. */
    createdAt?: string;
  }>;
}

/** Facts the tools observed, shared with the caller for classification and fallbacks. */
export interface TriageFindings {
  rootFiles?: Array<{ name: string; type: string }>;
  community?: CommunityBuzz;
  /** Opening of the README's motivation section, when it has one. */
  motivation?: string;
}

async function settleWithin<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallback),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), Math.max(0, timeoutMs));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A count from an external API; anything but a number counts as zero. */
const countOf = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** A single-line title from an external source, or "" when there is none. */
const titleOf = (value: unknown, maxLen: number): string =>
  typeof value === "string" ? clipExcerpt(stripInvisible(value).replace(/\s+/g, " ").trim(), maxLen) : "";

async function fetchHotIssues(github: GitHubClient, fullName: string): Promise<CommunityBuzz["issues"]> {
  const { data } = await github.getJson<
    Array<{
      title?: unknown;
      body?: unknown;
      comments?: unknown;
      reactions?: { total_count?: unknown };
      pull_request?: unknown;
    } | null>
  >(`https://api.github.com/repos/${fullName}/issues?state=all&sort=comments&direction=desc&per_page=5`);
  if (!Array.isArray(data)) return [];
  return data
    .map((x) => ({
      title: titleOf(x?.title, 160),
      comments: countOf(x?.comments),
      reactions: countOf(x?.reactions?.total_count),
      isPullRequest: Boolean(x?.pull_request),
      excerpt: typeof x?.body === "string" ? cleanEvidenceExcerpt(x.body, 160) : "",
    }))
    .filter((x) => x.title)
    .slice(0, 5);
}

async function fetchHackerNews(
  http: HttpPort,
  fullName: string,
  timeoutMs: number,
): Promise<CommunityBuzz["hackerNews"]> {
  // Deliberately a bare request: no GitHub credentials ever leave for a third-party host.
  const res = await http.request({
    url: `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(fullName)}&tags=story&hitsPerPage=3`,
    method: "GET",
    headers: { Accept: "application/json" },
    timeoutMs,
  });
  if (res.status !== 200) return [];
  const body = JSON.parse(res.text) as {
    hits?: Array<{
      title?: unknown;
      url?: unknown;
      points?: unknown;
      num_comments?: unknown;
      created_at?: unknown;
    } | null>;
  };
  const repoUrl = `github.com/${fullName}`.toLowerCase();
  return (body.hits ?? [])
    .map((h) => ({
      title: titleOf(h?.title, 200),
      points: countOf(h?.points),
      comments: countOf(h?.num_comments),
      linksToRepo: typeof h?.url === "string" && h.url.toLowerCase().includes(repoUrl),
      ...(typeof h?.created_at === "string" ? { createdAt: h.created_at } : {}),
    }))
    .filter((h) => h.title && h.points >= HN_MIN_POINTS);
}

export interface TriageToolContext {
  repo: Repo;
  github?: GitHubClient;
  userLibraryRepos: Repo[];
  collectedEvidence: EvidenceCitation[];
  locale?: string;
  /** Transport for non-GitHub sources; defaults to the port the GitHub client already uses. */
  http?: HttpPort;
  starredByCount?: number;
  findings?: TriageFindings;
}

export function createTriageTools(ctx: TriageToolContext): AgentTool[] {
  const { repo, github, userLibraryRepos, collectedEvidence } = ctx;
  const copy = getToolCopy(ctx.locale);
  const findings = ctx.findings ?? {};
  // Reusing the client's port keeps HN on the same platform transport (native on desktop).
  const http = ctx.http ?? (github as unknown as { http?: HttpPort } | undefined)?.http;

  const readReadmeTool: AgentTool = {
    name: "read_readme",
    description: "Fetch the repository README excerpt to understand what the project builds and, in the motivation field, why its author started it.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute() {
      if (!github) {
        return { summary: copy.offlineReadme, data: { available: false, description: repo.description } };
      }
      const readme = await github.fetchReadme(repo.fullName, README_RAW_MAX_CHARS);
      if (!readme) {
        return { summary: copy.noReadme, data: { available: false } };
      }
      const motivation = extractMotivation(readme);
      if (motivation) findings.motivation = motivation;
      const cleanExcerpt = cleanEvidenceExcerpt(readme, 220);
      collectedEvidence.push({
        source: "readme",
        label: "README.md",
        excerpt: cleanExcerpt,
      });
      return {
        summary: copy.readmeLoaded(readme.length),
        data: { available: true, ...(motivation ? { motivation } : {}), excerpt: excerptReadme(readme) },
      };
    },
  };

  const inspectManifestTool: AgentTool = {
    name: "inspect_manifest",
    description: "Inspect repository root files and primary dependency manifest (package.json, pyproject.toml, Cargo.toml, go.mod) to verify real code and stack.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute() {
      if (!github) {
        return { summary: copy.offlineManifest, data: { language: repo.language, topics: repo.topics } };
      }
      const root = await github.fetchRootContents(repo.fullName);
      const names = root.map((f) => f.name);
      const manifestName = MANIFEST_FILES.find((m) => names.includes(m));
      const manifestText = manifestName ? await github.fetchFileText(repo.fullName, manifestName, 2200) : null;
      findings.rootFiles = root;
      const contentOnly = !manifestName && isContentOnlyRoot(root);

      collectedEvidence.push({
        source: "manifest",
        label: manifestName ?? copy.projectRoot,
        excerpt: manifestName
          ? copy.manifestDetected(manifestName, names.slice(0, 8).join(", "))
          : contentOnly
            ? `${copy.rootFiles(names.slice(0, 8).join(", "))} · ${copy.contentOnlyRepo}`
            : copy.rootFiles(names.slice(0, 8).join(", ") || copy.noVisibleFiles),
      });

      return {
        summary: manifestName ? copy.inspectedManifest(manifestName) : copy.inspectedRoot(names.length),
        data: {
          rootFiles: names.slice(0, 25),
          manifestName: manifestName ?? null,
          manifestText,
          ...(contentOnly
            ? {
                contentOnly: true,
                note: "Documentation / license / content repository, not a code package. Missing manifest, tests or CI is expected and is not a quality problem.",
              }
            : {}),
        },
      };
    },
  };

  const checkActivityTool: AgentTool = {
    name: "check_activity",
    description: "Check recent commits and archived status to evaluate maintenance health.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute() {
      const commits = github ? await github.fetchRecentCommits(repo.fullName, 5) : [];
      const latestDate = commits[0]?.date || repo.pushedAt;
      collectedEvidence.push({
        source: "activity",
        label: copy.recentCommitsLabel,
        excerpt: repo.archived
          ? copy.archivedRepo(latestDate.slice(0, 10) || copy.unknownDate)
          : commits.length > 0
            ? copy.recentCommits(commits.length, commits[0].date.slice(0, 10) || copy.unknownDate, stripInvisible(commits[0].message))
            : copy.lastPushed(repo.pushedAt.slice(0, 10) || copy.unknownDate),
      });
      return {
        summary: copy.activityChecked(repo.archived, commits.length),
        data: {
          archived: repo.archived,
          pushedAt: repo.pushedAt,
          recentCommits: commits,
          ...(NON_SOFTWARE_KINDS.has(inferRepoKind(repo, findings.rootFiles) ?? "software") ||
          (findings.rootFiles && isContentOnlyRoot(findings.rootFiles))
            ? { note: "Content-type repository: few commits are normal. Judge its content and impact, not release cadence." }
            : {}),
        },
      };
    },
  };

  const searchUserLibraryTool: AgentTool<{ keywords?: unknown }> = {
    name: "search_user_library",
    description: "Search the user's own starred repositories to find similar or competing tools they already know.",
    parameters: {
      type: "object",
      properties: {
        keywords: {
          type: "array",
          items: { type: "string" },
          description: "Topic or capability keywords to match against user's starred repos.",
        },
      },
    },
    async execute(input) {
      const given = (Array.isArray(input.keywords) ? (input.keywords as unknown[]) : [])
        .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        .map((k) => k.slice(0, KEYWORD_MAX_CHARS));
      const rawKeywords = given.length > 0
        ? given
        : [...repo.topics, repo.language, ...repo.fullName.split(/[/_-]/)]
            .map((s) => s.toLowerCase())
            .filter((s) => s.length >= 3);
      const kwSet = Array.from(new Set(rawKeywords.map((k) => k.toLowerCase()).filter(Boolean))).slice(0, 10);

      const scored = userLibraryRepos
        .filter((r) => r.fullName !== repo.fullName)
        .map((r) => {
          const tokens = tokenizeForMatch(
            `${r.fullName} ${r.description} ${r.language} ${r.topics.join(" ")}`,
          );
          const hits = kwSet.filter((k) => matchesKeyword(tokens, k));
          return { repo: r, hits };
        })
        .filter((x) => x.hits.length > 0)
        .sort((a, b) => b.hits.length - a.hits.length || b.repo.stars - a.repo.stars)
        .slice(0, 4);

      if (scored.length > 0) {
        collectedEvidence.push({
          source: "library",
          label: copy.libraryLabel,
          excerpt: copy.libraryFound(scored.length, scored.map((s) => s.repo.fullName).join(copy.listSep)),
        });
      }

      return {
        summary: copy.librarySummary(scored.length),
        data: {
          matches: scored.map((s) => ({
            fullName: s.repo.fullName,
            language: s.repo.language,
            stars: s.repo.stars,
            description: s.repo.description.slice(0, 140),
            matchedKeywords: s.hits,
          })),
        },
      };
    },
  };

  const checkCommunityBuzzTool: AgentTool = {
    name: "check_community_buzz",
    description:
      "Explain why a repository is getting attention: star velocity, the most-commented GitHub issues/PRs, and related Hacker News stories.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute(_input, context) {
      const remaining = context?.remainingMs ?? ISSUES_TIMEOUT_MS;
      // Stay inside the tool's own budget so a slow source cannot discard the other results.
      const cap = (limit: number) => Math.max(0, Math.min(limit, remaining - 250));
      const velocity = computeStarVelocity(repo);
      const [issues, hackerNews] = await Promise.all([
        github
          ? settleWithin(fetchHotIssues(github, repo.fullName), cap(ISSUES_TIMEOUT_MS), [])
          : [],
        http
          ? settleWithin(fetchHackerNews(http, repo.fullName, cap(HN_TIMEOUT_MS)), cap(HN_TIMEOUT_MS), [])
          : [],
      ]);
      findings.community = { velocity, issues, hackerNews };

      const lines = [
        velocity.ageDays !== null && velocity.starsPerDay !== null
          ? copy.velocity(repo.stars.toLocaleString("en-US"), velocity.ageDays, velocity.starsPerDay.toLocaleString("en-US"))
          : "",
        ...hackerNews.slice(0, 2).map((h) => `HN: ${h.title} (${h.points} points, ${h.comments} comments)`),
        ...issues.slice(0, 2).map((i) => `Issue: ${i.title} (${i.comments} comments)`),
      ].filter(Boolean);
      if (lines.length > 0) {
        collectedEvidence.push({
          // Reuses an existing source so persisted briefs stay readable by current UIs.
          source: "activity",
          label: copy.communityLabel,
          excerpt: lines.join(" · "),
        });
      }

      return {
        summary: copy.communityChecked(issues.length, hackerNews.length),
        data: {
          velocity,
          starredByTastemakers: ctx.starredByCount ?? 0,
          hotIssues: issues,
          hackerNews,
        },
      };
    },
  };

  return [
    readReadmeTool,
    inspectManifestTool,
    checkActivityTool,
    searchUserLibraryTool,
    checkCommunityBuzzTool,
  ];
}
