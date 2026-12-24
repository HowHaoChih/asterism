/**
 * Syndication feed studio: the publishing dialog for an open-source subscription feed.
 *
 * The dialog lets a curator shape one feed — title, description, item limit and
 * whether the feed names them — and then read the result as JSON Feed 1.1, RSS 2.0
 * or Atom 1.0 before it is copied or downloaded.
 *
 * Safety rules baked into this file:
 * - the preview is plain text in a read-only `<pre><code>`; no HTML is ever
 *   injected, so a malicious description cannot execute;
 * - the fallback builder escapes every character that could start markup and
 *   masks credential-shaped text before it is written anywhere;
 * - a private note is never part of a feed, because the builder only ever reads
 *   the public fields of an item;
 * - the author stays out of the feed unless the curator asks for it.
 *
 * The locale copy lives here, so the global five-locale bundle stays untouched.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

/** The three open feed formats the studio can write. */
export type SyndicationFormat = "jsonfeed" | "rss" | "atom";

/** One repository of a curated stream, as the studio needs it. */
export interface SyndicationStudioItem {
  fullName: string;
  url?: string;
  title?: string | null;
  description?: string | null;
  whyTrending?: string | null;
  language?: string | null;
  stars?: number;
  topics?: readonly string[];
  curators?: readonly string[];
  publishedAt?: string | null;
}

/** Everything the builder needs, apart from the items themselves. */
export interface SyndicationFeedBuildRequest {
  format: SyndicationFormat;
  feedTitle: string;
  feedDescription: string;
  includeAuthor: boolean;
  authorName: string;
  maxItems: number;
}

export interface SyndicationFeedModalProps {
  open: boolean;
  locale?: string;
  items: readonly SyndicationStudioItem[];
  defaultTitle?: string;
  defaultDescription?: string;
  defaultAuthorName?: string;
  /** 選填外部建置器（整合時接入 @asterism/core）；未傳時使用內建安全預覽產生器 */
  onBuildFeed?: (req: SyndicationFeedBuildRequest) => string;
  onCopy?: (content: string, format: SyndicationFormat) => void | Promise<void>;
  onDownload?: (
    content: string,
    filename: string,
    mimeType: string,
    format: SyndicationFormat,
  ) => void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const SYNDICATION_STUDIO_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

export type SyndicationStudioLocale = (typeof SYNDICATION_STUDIO_LOCALES)[number];

/** The three feed formats, in tab order. */
export const SYNDICATION_STUDIO_FORMATS: readonly SyndicationFormat[] = [
  "jsonfeed",
  "rss",
  "atom",
];

/** The item limits the curator can choose from. */
export const SYNDICATION_STUDIO_ITEM_LIMITS: readonly number[] = [25, 50, 100];

/** The file extension of each format. */
export const SYNDICATION_STUDIO_FILE_EXTENSIONS: Record<SyndicationFormat, string> = {
  jsonfeed: "json",
  rss: "rss.xml",
  atom: "atom.xml",
};

/** The MIME type of each format. */
export const SYNDICATION_STUDIO_MIME_TYPES: Record<SyndicationFormat, string> = {
  jsonfeed: "application/feed+json;charset=utf-8",
  rss: "application/rss+xml;charset=utf-8",
  atom: "application/atom+xml;charset=utf-8",
};

export interface SyndicationStudioStrings {
  title: string;
  subtitle: string;
  closeAria: string;
  formatLabel: string;
  formatJsonFeed: string;
  formatRss: string;
  formatAtom: string;
  defaultTitle: string;
  feedTitleLabel: string;
  feedTitlePlaceholder: string;
  feedDescriptionLabel: string;
  feedDescriptionPlaceholder: string;
  includeAuthorLabel: string;
  includeAuthorHint: string;
  authorNameLabel: string;
  authorNamePlaceholder: string;
  maxItemsLabel: string;
  safetyNoteBadge: string;
  safetyKeyBadge: string;
  previewLabel: string;
  statItems: string;
  statBytes: string;
  copyAction: string;
  copyFeedback: string;
  copyFailed: string;
  downloadAction: string;
  downloaded: string;
  empty: string;
}

export const SYNDICATION_STUDIO_STRINGS: Record<SyndicationStudioLocale, SyndicationStudioStrings> = {
  "zh-TW": {
    title: "訂閱源工作室",
    subtitle: "預覽並匯出你的開源精選流或版本雷達訂閱源，支援 JSON Feed 1.1、RSS 2.0 與 Atom 1.0。",
    closeAria: "關閉訂閱源工作室",
    formatLabel: "訂閱源格式",
    formatJsonFeed: "JSON Feed 1.1",
    formatRss: "RSS 2.0",
    formatAtom: "Atom 1.0",
    defaultTitle: "Asterism 開源精選流",
    feedTitleLabel: "訂閱源標題",
    feedTitlePlaceholder: "例如：開源精選流",
    feedDescriptionLabel: "訂閱源簡介",
    feedDescriptionPlaceholder: "一句話說明這份訂閱源的內容。",
    includeAuthorLabel: "顯示作者署名",
    includeAuthorHint: "預設關閉，保護你的隱私。",
    authorNameLabel: "作者名稱",
    authorNamePlaceholder: "你的名字或帳號",
    maxItemsLabel: "項目上限",
    safetyNoteBadge: "私人筆記絕不匯出",
    safetyKeyBadge: "金鑰自動遮罩",
    previewLabel: "預覽",
    statItems: "項目數",
    statBytes: "位元組",
    copyAction: "複製",
    copyFeedback: "已複製",
    copyFailed: "複製失敗，請允許使用剪貼簿",
    downloadAction: "下載",
    downloaded: "檔案已開始下載",
    empty: "目前沒有可匯出的項目，先收藏一些專案再回來匯出。",
  },
  "zh-CN": {
    title: "订阅源工作室",
    subtitle: "预览并导出你的开源精选流或版本雷达订阅源，支持 JSON Feed 1.1、RSS 2.0 与 Atom 1.0。",
    closeAria: "关闭订阅源工作室",
    formatLabel: "订阅源格式",
    formatJsonFeed: "JSON Feed 1.1",
    formatRss: "RSS 2.0",
    formatAtom: "Atom 1.0",
    defaultTitle: "Asterism 开源精选流",
    feedTitleLabel: "订阅源标题",
    feedTitlePlaceholder: "例如：开源精选流",
    feedDescriptionLabel: "订阅源简介",
    feedDescriptionPlaceholder: "一句话说明这份订阅源的内容。",
    includeAuthorLabel: "显示作者署名",
    includeAuthorHint: "默认关闭，保护你的隐私。",
    authorNameLabel: "作者名称",
    authorNamePlaceholder: "你的名字或账号",
    maxItemsLabel: "项目上限",
    safetyNoteBadge: "私人笔记绝不导出",
    safetyKeyBadge: "密钥自动遮罩",
    previewLabel: "预览",
    statItems: "项目数",
    statBytes: "字节",
    copyAction: "复制",
    copyFeedback: "已复制",
    copyFailed: "复制失败，请允许使用剪贴板",
    downloadAction: "下载",
    downloaded: "文件已开始下载",
    empty: "目前没有可导出的项目，先收藏一些项目再回来导出。",
  },
  en: {
    title: "Syndication feed studio",
    subtitle:
      "Preview and export your open-source picks or release radar feed as JSON Feed 1.1, RSS 2.0 or Atom 1.0.",
    closeAria: "Close the syndication feed studio",
    formatLabel: "Feed format",
    formatJsonFeed: "JSON Feed 1.1",
    formatRss: "RSS 2.0",
    formatAtom: "Atom 1.0",
    defaultTitle: "Asterism open-source picks",
    feedTitleLabel: "Feed title",
    feedTitlePlaceholder: "For example: Open-source picks",
    feedDescriptionLabel: "Feed description",
    feedDescriptionPlaceholder: "One line about what this feed carries.",
    includeAuthorLabel: "Show the author name",
    includeAuthorHint: "Off by default, so a shared feed does not name you.",
    authorNameLabel: "Author name",
    authorNamePlaceholder: "Your name or handle",
    maxItemsLabel: "Item limit",
    safetyNoteBadge: "Private notes are never exported",
    safetyKeyBadge: "Keys are masked automatically",
    previewLabel: "Preview",
    statItems: "Items",
    statBytes: "Bytes",
    copyAction: "Copy",
    copyFeedback: "Copied",
    copyFailed: "Copy failed, please allow the clipboard",
    downloadAction: "Download",
    downloaded: "The file download has started",
    empty: "There is nothing to export yet. Save a few projects first, then come back.",
  },
  ja: {
    title: "購読フィード スタジオ",
    subtitle:
      "オープンソースのピックアップやリリースレーダーのフィードを、JSON Feed 1.1、RSS 2.0、Atom 1.0 として確認・書き出せます。",
    closeAria: "購読フィード スタジオを閉じる",
    formatLabel: "フィード形式",
    formatJsonFeed: "JSON Feed 1.1",
    formatRss: "RSS 2.0",
    formatAtom: "Atom 1.0",
    defaultTitle: "Asterism オープンソース セレクション",
    feedTitleLabel: "フィードのタイトル",
    feedTitlePlaceholder: "例: オープンソースのピックアップ",
    feedDescriptionLabel: "フィードの説明",
    feedDescriptionPlaceholder: "このフィードの内容を一行で説明してください。",
    includeAuthorLabel: "作者名を表示する",
    includeAuthorHint: "既定ではオフ。共有したフィードに名前を残しません。",
    authorNameLabel: "作者名",
    authorNamePlaceholder: "あなたの名前またはハンドル",
    maxItemsLabel: "件数の上限",
    safetyNoteBadge: "個人メモは書き出しません",
    safetyKeyBadge: "キーは自動で伏せ字",
    previewLabel: "プレビュー",
    statItems: "件数",
    statBytes: "バイト数",
    copyAction: "コピー",
    copyFeedback: "コピーしました",
    copyFailed: "コピーに失敗しました。クリップボードを許可してください",
    downloadAction: "ダウンロード",
    downloaded: "ファイルのダウンロードを開始しました",
    empty: "書き出せる項目がまだありません。プロジェクトを保存してから戻ってください。",
  },
  ko: {
    title: "구독 피드 스튜디오",
    subtitle:
      "오픈소스 엄선 피드나 릴리스 레이더 피드를 JSON Feed 1.1, RSS 2.0, Atom 1.0으로 미리 보고 내보내세요.",
    closeAria: "구독 피드 스튜디오 닫기",
    formatLabel: "피드 형식",
    formatJsonFeed: "JSON Feed 1.1",
    formatRss: "RSS 2.0",
    formatAtom: "Atom 1.0",
    defaultTitle: "Asterism 오픈소스 엄선",
    feedTitleLabel: "피드 제목",
    feedTitlePlaceholder: "예: 오픈소스 엄선 피드",
    feedDescriptionLabel: "피드 설명",
    feedDescriptionPlaceholder: "이 피드가 담고 있는 내용을 한 줄로 적어 주세요.",
    includeAuthorLabel: "작성자 이름 표시",
    includeAuthorHint: "기본값은 꺼짐. 공유한 피드에 이름이 남지 않습니다.",
    authorNameLabel: "작성자 이름",
    authorNamePlaceholder: "이름 또는 핸들",
    maxItemsLabel: "항목 수 제한",
    safetyNoteBadge: "개인 메모는 내보내지 않습니다",
    safetyKeyBadge: "키는 자동으로 가려집니다",
    previewLabel: "미리보기",
    statItems: "항목 수",
    statBytes: "바이트",
    copyAction: "복사",
    copyFeedback: "복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드를 허용해 주세요",
    downloadAction: "다운로드",
    downloaded: "파일 다운로드를 시작했습니다",
    empty: "내보낼 항목이 아직 없습니다. 프로젝트를 저장한 뒤 다시 오세요.",
  },
};

/** The locale of the studio, with every unknown tag falling back to English. */
export function resolveSyndicationLocale(input: unknown): SyndicationStudioLocale {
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

/**
 * The BCP 47 tag of a locale, for the language field of a feed.
 *
 * Without a locale there is no language to write: a feed that does not name one
 * is still a valid feed, and a wrong tag would be worse than none.
 */
export function syndicationLanguageTag(locale: unknown): string {
  if (typeof locale !== "string" || !locale.trim()) return "";
  return resolveSyndicationLocale(locale);
}

/* -------------------------------------------------------------------------- */
/* Text hygiene                                                               */
/* -------------------------------------------------------------------------- */

/** What a masked credential looks like in the output. */
export const SYNDICATION_STUDIO_REDACTION = "[REDACTED]";

/**
 * Credential shapes that must never reach a feed. The patterns are deliberately
 * generous: a false positive costs a word, a miss leaks a key.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  // GitHub personal access, OAuth, app, user and refresh tokens.
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  // GitHub fine-grained personal access tokens.
  /github_pat_[A-Za-z0-9_]{8,}/g,
  // OpenAI-style keys.
  /sk-[A-Za-z0-9_-]{12,}/g,
  // Anthropic keys.
  /sk-ant-[A-Za-z0-9_-]{12,}/g,
  // Google API keys.
  /AIza[A-Za-z0-9_-]{10,}/g,
  // AWS access key ids.
  /AKIA[0-9A-Z]{8,}/g,
  // An authorization header: the word and the token go together.
  /Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi,
];

/** Everything XML 1.0 forbids, plus the code points that cannot be encoded. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Replaces every known credential shape with the placeholder. */
export function maskSyndicationSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SYNDICATION_STUDIO_REDACTION);
  return out;
}

/** Text of one line: control characters, credentials and repeated spaces are gone. */
function safeLine(value: unknown, maxLength = 300): string {
  if (typeof value !== "string") return "";
  const text = maskSyndicationSecrets(value.replace(CONTROL_CHARS, ""))
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(text);
  return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join("").trimEnd()}…` : text;
}

/** Text of a block: the line breaks stay, everything else is removed. */
function safeText(value: unknown, maxLength = 4000): string {
  if (typeof value !== "string") return "";
  const text = maskSyndicationSecrets(value.replace(CONTROL_CHARS, "")).trim();
  const chars = Array.from(text);
  return chars.length > maxLength ? `${chars.slice(0, maxLength - 1).join("").trimEnd()}…` : text;
}

/** Text for an XML element or attribute. */
function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => {
    if (char === "&") return "&amp;";
    if (char === "<") return "&lt;";
    if (char === ">") return "&gt;";
    if (char === '"') return "&quot;";
    return "&apos;";
  });
}

/** The size of a string in bytes, without depending on the machine locale. */
export function syndicationByteLength(text: string): number {
  try {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text).length;
  } catch {
    // Fall through to the cheap estimate below.
  }
  return text.length;
}

/* -------------------------------------------------------------------------- */
/* Items                                                                      */
/* -------------------------------------------------------------------------- */

const PROJECT_URL = "https://github.com/HowHaoChih/asterism";
const FULL_NAME = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

/** One public item of a feed, after the hygiene rules have been applied. */
export interface SyndicationPreparedItem {
  fullName: string;
  url: string;
  title: string;
  description: string;
  reason: string;
  language: string;
  stars: number | null;
  topics: string[];
  curators: string[];
  /** The ISO date the item was published, when it has one. */
  date: string | null;
}

function distinct(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/** The item link: the given one when it is a public https URL, the repository page otherwise. */
function itemUrl(value: unknown, fullName: string): string {
  if (typeof value !== "string") return `https://github.com/${fullName}`;
  const raw = value.trim();
  if (!/^https:\/\//i.test(raw)) return `https://github.com/${fullName}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) {
      return `https://github.com/${fullName}`;
    }
    if (maskSyndicationSecrets(url.href) !== url.href) return `https://github.com/${fullName}`;
    return url.href;
  } catch {
    return `https://github.com/${fullName}`;
  }
}

/**
 * One public item.
 *
 * Only the public fields of the item are read. A private note is never part of
 * this type, so it cannot reach a feed even when a caller carries one along.
 */
function prepareItem(raw: SyndicationStudioItem): SyndicationPreparedItem | null {
  if (!raw || typeof raw !== "object") return null;
  const fullName = typeof raw.fullName === "string" ? raw.fullName.trim() : "";
  if (!FULL_NAME.test(fullName)) return null;
  if (maskSyndicationSecrets(fullName) !== fullName) return null;

  const stars =
    typeof raw.stars === "number" && Number.isFinite(raw.stars) && raw.stars >= 0
      ? Math.floor(raw.stars)
      : null;
  const topics = Array.isArray(raw.topics)
    ? distinct(raw.topics.map((topic) => safeLine(topic, 60)))
    : [];
  const curators = Array.isArray(raw.curators)
    ? distinct(raw.curators.map((curator) => safeLine(curator, 60)))
    : [];

  let date: string | null = null;
  if (typeof raw.publishedAt === "string") {
    const parsed = new Date(raw.publishedAt);
    if (!Number.isNaN(parsed.getTime())) date = parsed.toISOString();
  }

  return {
    fullName,
    url: itemUrl(raw.url, fullName),
    title: safeLine(raw.title) || fullName,
    description: safeText(raw.description, 1000),
    reason: safeLine(raw.whyTrending, 320),
    language: safeLine(raw.language, 40),
    stars,
    topics,
    curators,
    date,
  };
}

/**
 * The public items of a feed, newest first, without duplicates and inside the
 * item limit.
 */
export function prepareSyndicationItems(
  items: readonly SyndicationStudioItem[],
  maxItems: number,
): SyndicationPreparedItem[] {
  const unique = new Map<string, SyndicationPreparedItem>();
  for (const raw of Array.isArray(items) ? items : []) {
    const prepared = prepareItem(raw);
    if (!prepared) continue;
    const key = prepared.fullName.toLowerCase();
    if (!unique.has(key)) unique.set(key, prepared);
  }
  const sorted = [...unique.values()].sort((a, b) => {
    const left = a.date ? Date.parse(a.date) : Number.NEGATIVE_INFINITY;
    const right = b.date ? Date.parse(b.date) : Number.NEGATIVE_INFINITY;
    if (left !== right) return right - left;
    return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
  });
  const limit = Number.isFinite(maxItems) && maxItems >= 0 ? Math.floor(maxItems) : sorted.length;
  return sorted.slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* The default builder                                                        */
/* -------------------------------------------------------------------------- */

/** The author of the feed, but only when the curator asked for it. */
function feedAuthor(request: SyndicationFeedBuildRequest): string {
  if (request?.includeAuthor !== true) return "";
  return safeLine(request.authorName, 120);
}

function feedTitle(request: SyndicationFeedBuildRequest): string {
  return safeLine(request?.feedTitle) || "Asterism";
}

function feedDescription(request: SyndicationFeedBuildRequest): string {
  return safeText(request?.feedDescription, 600);
}

function itemFacts(item: SyndicationPreparedItem): string[] {
  const facts: string[] = [];
  if (item.stars !== null) facts.push(`★ ${item.stars}`);
  if (item.language) facts.push(item.language);
  if (item.topics.length) facts.push(`Topics: ${item.topics.join(", ")}`);
  if (item.curators.length) facts.push(`Curated by: ${item.curators.join(", ")}`);
  return facts;
}

function itemContent(item: SyndicationPreparedItem): string {
  const parts: string[] = [];
  if (item.description) parts.push(item.description);
  if (item.reason) parts.push(`Why trending: ${item.reason}`);
  const facts = itemFacts(item);
  if (facts.length) parts.push(facts.join(" · "));
  return parts.join("\n\n") || item.title;
}

/** The feed as a JSON Feed 1.1 document. */
function buildJsonFeed(
  items: readonly SyndicationPreparedItem[],
  request: SyndicationFeedBuildRequest,
  language: string,
): string {
  const document: Record<string, unknown> = {
    version: "https://jsonfeed.org/version/1.1",
    title: feedTitle(request),
    home_page_url: PROJECT_URL,
  };
  if (language) document.language = language;
  const description = feedDescription(request);
  if (description) document.description = description;
  const author = feedAuthor(request);
  if (author) document.authors = [{ name: author }];

  const usedIds = new Set<string>();
  const entries = items.map((item) => {
    let id = item.url;
    for (let suffix = 2; usedIds.has(id); suffix += 1) id = `${item.url}#${suffix}`;
    usedIds.add(id);
    const entry: Record<string, unknown> = {
      id,
      url: item.url,
      title: item.title,
      content_text: itemContent(item),
    };
    if (item.description) entry.summary = item.description.replace(/\s+/g, " ").trim();
    if (item.date) entry.date_published = item.date;
    const tags = distinct([...item.topics, ...item.curators]);
    if (tags.length) entry.tags = tags;
    return entry;
  });

  document.items = entries;
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** The feed as RSS 2.0. */
function buildRss(
  items: readonly SyndicationPreparedItem[],
  request: SyndicationFeedBuildRequest,
  language: string,
): string {
  const title = escapeXml(feedTitle(request));
  const description = escapeXml(feedDescription(request) || feedTitle(request));
  const author = feedAuthor(request);
  const generatedAt = new Date().toUTCString();

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    `    <title>${title}</title>`,
    `    <link>${escapeXml(PROJECT_URL)}</link>`,
    `    <description>${description}</description>`,
    `    <lastBuildDate>${generatedAt}</lastBuildDate>`,
  ];
  if (language) lines.push(`    <language>${escapeXml(language)}</language>`);
  if (author) lines.push(`    <managingEditor>${escapeXml(author)}</managingEditor>`);

  for (const item of items) {
    lines.push(
      "    <item>",
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${escapeXml(item.url)}</link>`,
      `      <guid isPermaLink="false">${escapeXml(item.url)}</guid>`,
      `      <description>${escapeXml(itemContent(item))}</description>`,
    );
    if (item.date) {
      lines.push(`      <pubDate>${new Date(item.date).toUTCString()}</pubDate>`);
    }
    for (const tag of distinct([...item.topics, ...item.curators])) {
      lines.push(`      <category>${escapeXml(tag)}</category>`);
    }
    lines.push("    </item>");
  }

  lines.push("  </channel>", "</rss>");
  return `${lines.join("\n")}\n`;
}

/** The feed as Atom 1.0. */
function buildAtom(
  items: readonly SyndicationPreparedItem[],
  request: SyndicationFeedBuildRequest,
  language: string,
): string {
  const title = escapeXml(feedTitle(request));
  const subtitle = escapeXml(feedDescription(request));
  const author = feedAuthor(request);
  const generatedAt = new Date().toISOString();

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<feed xmlns="http://www.w3.org/2005/Atom"${language ? ` xml:lang="${escapeXml(language)}"` : ""}>`,
    `  <id>${escapeXml(PROJECT_URL)}</id>`,
    `  <title type="text">${title}</title>`,
  ];
  if (subtitle) lines.push(`  <subtitle type="text">${subtitle}</subtitle>`);
  lines.push(
    `  <updated>${generatedAt}</updated>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(PROJECT_URL)}"/>`,
  );
  if (author) lines.push(`  <author><name>${escapeXml(author)}</name></author>`);

  for (const item of items) {
    const updated = item.date ?? generatedAt;
    lines.push(
      "  <entry>",
      `    <id>${escapeXml(item.url)}</id>`,
      `    <title type="text">${escapeXml(item.title)}</title>`,
      `    <updated>${updated}</updated>`,
    );
    if (item.date) lines.push(`    <published>${item.date}</published>`);
    lines.push(
      `    <link rel="alternate" type="text/html" href="${escapeXml(item.url)}"/>`,
      `    <summary type="text">${escapeXml(item.description || item.title)}</summary>`,
      `    <content type="text">${escapeXml(itemContent(item))}</content>`,
    );
    for (const tag of distinct([...item.topics, ...item.curators])) {
      lines.push(`    <category term="${escapeXml(tag)}"/>`);
    }
    lines.push("  </entry>");
  }

  lines.push("</feed>");
  return `${lines.join("\n")}\n`;
}

/**
 * The safe default builder: the feed as text, ready to be copied or downloaded.
 *
 * It never throws. Items without a usable name are dropped, duplicates are
 * dropped, credentials are masked and every character that could start markup
 * is escaped in the XML formats.
 */
export function buildDefaultSyndicationFeed(
  items: readonly SyndicationStudioItem[],
  request: SyndicationFeedBuildRequest,
  locale?: string,
): string {
  const safeRequest: SyndicationFeedBuildRequest = {
    format: request?.format ?? "jsonfeed",
    feedTitle: request?.feedTitle ?? "",
    feedDescription: request?.feedDescription ?? "",
    includeAuthor: request?.includeAuthor === true,
    authorName: request?.authorName ?? "",
    maxItems: request?.maxItems ?? 100,
  };
  const prepared = prepareSyndicationItems(items, safeRequest.maxItems);
  const language = syndicationLanguageTag(locale);
  switch (safeRequest.format) {
    case "rss":
      return buildRss(prepared, safeRequest, language);
    case "atom":
      return buildAtom(prepared, safeRequest, language);
    default:
      return buildJsonFeed(prepared, safeRequest, language);
  }
}

/* -------------------------------------------------------------------------- */
/* File names                                                                 */
/* -------------------------------------------------------------------------- */

/** A safe, readable file name for the feed. */
export function syndicationFeedFilename(format: SyndicationFormat, title: string): string {
  const slug =
    maskSyndicationSecrets(title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "feed";
  return `syndication-${slug}.${SYNDICATION_STUDIO_FILE_EXTENSIONS[format]}`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

const FORMAT_LABEL: Record<SyndicationFormat, (s: SyndicationStudioStrings) => string> = {
  jsonfeed: (s) => s.formatJsonFeed,
  rss: (s) => s.formatRss,
  atom: (s) => s.formatAtom,
};

export function SyndicationFeedModal({
  open,
  locale,
  items,
  defaultTitle,
  defaultDescription,
  defaultAuthorName,
  onBuildFeed,
  onCopy,
  onDownload,
  onClose,
}: SyndicationFeedModalProps) {
  const activeLocale = resolveSyndicationLocale(locale);
  const copy = SYNDICATION_STUDIO_STRINGS[activeLocale];

  const [title, setTitle] = useState(() => defaultTitle ?? "");
  const [description, setDescription] = useState(() => defaultDescription ?? "");
  const [includeAuthor, setIncludeAuthor] = useState(false);
  const [authorName, setAuthorName] = useState(() => defaultAuthorName ?? "");
  const [maxItems, setMaxItems] = useState<number>(25);
  const [format, setFormat] = useState<SyndicationFormat>("jsonfeed");
  const [status, setStatus] = useState<"copied" | "copyFailed" | "downloaded" | null>(null);

  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose });
  const formatRefs = useRef<Partial<Record<SyndicationFormat, HTMLButtonElement | null>>>({});
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const buildRequest = useMemo<SyndicationFeedBuildRequest>(
    () => ({
      format,
      feedTitle: title.trim() || copy.defaultTitle,
      feedDescription: description.trim(),
      includeAuthor,
      authorName: authorName.trim(),
      maxItems,
    }),
    [format, title, description, includeAuthor, authorName, maxItems, copy.defaultTitle],
  );

  const preview = useMemo(() => {
    if (onBuildFeed) {
      try {
        const built = onBuildFeed(buildRequest);
        if (typeof built === "string") return built;
      } catch {
        // A broken builder must never take the dialog down: the safe default
        // builder takes over instead.
      }
    }
    return buildDefaultSyndicationFeed(items, buildRequest, activeLocale);
  }, [onBuildFeed, buildRequest, items, activeLocale]);

  const preparedCount = useMemo(
    () => prepareSyndicationItems(items, maxItems).length,
    [items, maxItems],
  );

  const isEmpty = items.length === 0;
  const byteLength = useMemo(() => syndicationByteLength(preview), [preview]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  if (!open) return null;

  const onFormatKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const count = SYNDICATION_STUDIO_FORMATS.length;
    const currentIndex = SYNDICATION_STUDIO_FORMATS.indexOf(format);
    let nextIndex: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % count;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    } else {
      return;
    }
    event.preventDefault();
    const next = SYNDICATION_STUDIO_FORMATS[nextIndex];
    setFormat(next);
    formatRefs.current[next]?.focus();
  };

  const copyCurrentFormat = async () => {
    if (isEmpty) return;
    try {
      if (onCopy) {
        await onCopy(preview, format);
      } else {
        await navigator.clipboard.writeText(preview);
      }
      if (mountedRef.current) setStatus("copied");
    } catch {
      if (mountedRef.current) setStatus("copyFailed");
    }
  };

  const downloadCurrentFormat = () => {
    if (isEmpty) return;
    const filename = syndicationFeedFilename(format, buildRequest.feedTitle);
    const mimeType = SYNDICATION_STUDIO_MIME_TYPES[format];
    if (onDownload) {
      onDownload(preview, filename, mimeType, format);
    } else {
      downloadTextFile({ filename, content: preview, mimeType });
    }
    setStatus("downloaded");
  };

  const formatButton = (id: SyndicationFormat) => {
    const selected = id === format;
    return (
      <button
        key={id}
        ref={(element) => {
          formatRefs.current[id] = element;
        }}
        type="button"
        role="tab"
        id={`syndication-feed-tab-${id}`}
        aria-selected={selected}
        aria-controls={`syndication-feed-panel-${id}`}
        tabIndex={selected ? 0 : -1}
        onClick={() => setFormat(id)}
        className="tab-underline"
      >
        {FORMAT_LABEL[id](copy)}
      </button>
    );
  };

  const copyLabel = `${copy.copyAction} ${FORMAT_LABEL[format](copy)}`;
  const downloadLabel = `${copy.downloadAction} .${SYNDICATION_STUDIO_FILE_EXTENSIONS[format]}`;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        data-testid="syndication-feed-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[760px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2 className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={copy.closeAria}
            title={copy.closeAria}
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <p className="m-0 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              data-testid="syndication-feed-safety-note"
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-[11.5px] leading-[1.4]"
              style={{
                background: "var(--status-ok-soft)",
                color: "var(--status-ok)",
              }}
            >
              {copy.safetyNoteBadge}
            </span>
            <span
              data-testid="syndication-feed-safety-key"
              className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-[11.5px] leading-[1.4]"
              style={{
                background: "var(--status-warn-soft)",
                color: "var(--status-warn)",
              }}
            >
              {copy.safetyKeyBadge}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor="syndication-feed-title"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.feedTitleLabel}
              </label>
              <input
                id="syndication-feed-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={copy.feedTitlePlaceholder}
                maxLength={200}
                className="field-input w-full text-[13px]"
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor="syndication-feed-max-items"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.maxItemsLabel}
              </label>
              <select
                id="syndication-feed-max-items"
                value={String(maxItems)}
                onChange={(event) => setMaxItems(Number(event.target.value))}
                className="field-input w-full cursor-pointer text-[13px]"
              >
                {SYNDICATION_STUDIO_ITEM_LIMITS.map((limit) => (
                  <option key={limit} value={String(limit)}>
                    {limit}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-1.5">
            <label
              htmlFor="syndication-feed-description"
              className="text-[12.5px] font-medium"
              style={{ color: "var(--ink-secondary)" }}
            >
              {copy.feedDescriptionLabel}
            </label>
            <textarea
              id="syndication-feed-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={copy.feedDescriptionPlaceholder}
              maxLength={600}
              rows={2}
              className="field-input w-full resize-y text-[13px]"
            />
          </div>

          <label
            className="mt-3 flex cursor-pointer items-start gap-2.5 text-[13px]"
            style={{ color: "var(--ink)" }}
          >
            <input
              id="syndication-feed-include-author"
              type="checkbox"
              checked={includeAuthor}
              onChange={(event) => setIncludeAuthor(event.target.checked)}
              className="mt-0.5"
              style={{ accentColor: "var(--accent)" }}
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">{copy.includeAuthorLabel}</span>
              <span
                className="block text-[11.5px] leading-[1.5]"
                style={{ color: "var(--ink-faint)" }}
              >
                {copy.includeAuthorHint}
              </span>
            </span>
          </label>

          {includeAuthor ? (
            <div className="mt-3 flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor="syndication-feed-author-name"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.authorNameLabel}
              </label>
              <input
                id="syndication-feed-author-name"
                type="text"
                value={authorName}
                onChange={(event) => setAuthorName(event.target.value)}
                placeholder={copy.authorNamePlaceholder}
                maxLength={120}
                className="field-input w-full text-[13px]"
              />
            </div>
          ) : null}

          <div className="mt-4">
            <div
              role="tablist"
              aria-label={copy.formatLabel}
              onKeyDown={onFormatKeyDown}
              className="flex flex-wrap gap-1 border-0 border-b border-solid border-[var(--divider)]"
            >
              {SYNDICATION_STUDIO_FORMATS.map(formatButton)}
            </div>
            <div
              role="tabpanel"
              id={`syndication-feed-panel-${format}`}
              aria-labelledby={`syndication-feed-tab-${format}`}
              className="mt-3 min-w-0"
            >
              <p className="sr-only">{copy.previewLabel}</p>
              <dl
                data-testid="syndication-feed-stats"
                className="m-0 mb-3 flex flex-wrap gap-x-6 gap-y-2 border-0 border-b border-solid border-[var(--divider)] pb-3"
              >
                {(
                  [
                    [copy.statItems, preparedCount],
                    [copy.statBytes, byteLength],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex min-w-0 flex-col gap-0.5">
                    <dt
                      className="text-[11.5px] leading-[1.4]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {label}
                    </dt>
                    <dd
                      className="tabular m-0 text-[19px] font-semibold leading-[1.3]"
                      style={{ color: "var(--ink)" }}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              {isEmpty ? (
                <p
                  data-testid="syndication-feed-empty"
                  className="m-0 rounded-[var(--radius-md)] border px-3 py-6 text-center text-[13px] leading-[1.6]"
                  style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
                >
                  {copy.empty}
                </p>
              ) : (
                <pre
                  data-testid="syndication-feed-preview"
                  tabIndex={0}
                  className="m-0 max-h-[46vh] overflow-auto rounded-[var(--radius-md)] border p-3 font-mono-code text-[12px] leading-[1.6]"
                  style={{
                    borderColor: "var(--border)",
                    background: "var(--surface-subtle)",
                    color: "var(--ink)",
                    overflowX: "auto",
                  }}
                >
                  <code data-testid="syndication-feed-code">{preview}</code>
                </pre>
              )}
            </div>
          </div>
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => void copyCurrentFormat()}
              disabled={isEmpty}
              aria-label={copyLabel}
              className={`btn-secondary ${ACTION_CLASS}`}
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {copyLabel}
            </button>
            <button
              type="button"
              onClick={downloadCurrentFormat}
              disabled={isEmpty}
              aria-label={downloadLabel}
              className={`btn-primary ${ACTION_CLASS}`}
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {downloadLabel}
            </button>
          </div>
          <p
            role="status"
            data-testid="syndication-feed-status"
            className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5]"
            style={{
              color: status === "copyFailed" ? "var(--status-danger)" : "var(--ink-muted)",
            }}
          >
            {status === "copied"
              ? `${copy.copyFeedback} ${FORMAT_LABEL[format](copy)}`
              : status === "copyFailed"
                ? copy.copyFailed
                : status === "downloaded"
                  ? copy.downloaded
                  : ""}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}