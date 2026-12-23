/**
 * Newsletter studio: the publishing dialog for one curated weekly issue.
 *
 * The dialog never leaves the browser. It renders the three publishable
 * formats of a week — Markdown, email-safe HTML and plain text — from the
 * curated picks the caller hands over, and lets the curator copy or download
 * the one they want to publish.
 *
 * Safety rules baked into this file:
 * - the preview is plain text in a read-only `<pre><code>`; no HTML is ever
 *   injected, so a malicious description cannot execute;
 * - the fallback builder escapes every character that could start markup and
 *   masks credential-shaped text before it is written anywhere;
 * - the curator handle stays out of the output unless the curator asks for it.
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

/** One curated repository, as the studio needs it. */
export interface NewsletterStudioEntry {
  fullName: string;
  description?: string | null;
  language?: string | null;
  stars?: number;
  curators?: readonly string[];
  whyTrending?: string | null;
  highlights?: readonly string[];
  topics?: readonly string[];
}

/** The three publishable formats of one issue, plus its statistics. */
export interface NewsletterStudioBuildOutput {
  markdown: string;
  html: string;
  plainText: string;
  stats: {
    entryCount: number;
    languageCounts: Record<string, number>;
    uniqueCuratorCount: number;
  };
}

export interface NewsletterStudioDialogProps {
  open: boolean;
  entries: readonly NewsletterStudioEntry[];
  defaultTitle?: string;
  defaultIssueNumber?: number;
  dateRangeLabel?: string;
  curatorHandle?: string;
  locale?: string;
  onBuildDigest?: (options: {
    issueTitle: string;
    issueNumber?: number;
    dateRangeLabel?: string;
    introNote: string;
    curatorHandle?: string;
    includeCuratorHandle: boolean;
    locale: string;
  }) => NewsletterStudioBuildOutput;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const NEWSLETTER_STUDIO_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

export type NewsletterStudioLocale = (typeof NEWSLETTER_STUDIO_LOCALES)[number];

/** The three publishing formats, in tab order. */
export type NewsletterStudioFormat = "markdown" | "html" | "plainText";

export const NEWSLETTER_STUDIO_FORMATS: readonly NewsletterStudioFormat[] = [
  "markdown",
  "html",
  "plainText",
];

/** File extension of each format. */
export const NEWSLETTER_STUDIO_FILE_EXTENSIONS: Record<NewsletterStudioFormat, string> = {
  markdown: "md",
  html: "html",
  plainText: "txt",
};

export interface NewsletterStudioStrings {
  title: string;
  subtitle: string;
  closeAria: string;
  defaultTitle: string;
  issueTitleLabel: string;
  issueTitlePlaceholder: string;
  issueNumberLabel: string;
  issueNumberHint: string;
  introLabel: string;
  introHint: string;
  introPlaceholder: string;
  signatureLabel: string;
  signatureHint: string;
  showHandle: string;
  formatLabel: string;
  formatMarkdown: string;
  formatEmailHtml: string;
  formatPlainText: string;
  previewLabel: string;
  statEntries: string;
  statLanguages: string;
  statCurators: string;
  copyAction: string;
  copyFeedback: string;
  copyFailed: string;
  downloadAction: string;
  downloaded: string;
  empty: string;
  issue: (number: string) => string;
  picks: string;
  ai: string;
  curators: string;
  highlights: string;
  topics: string;
  languages: string;
  stars: string;
  curatedBy: string;
  unknownLanguage: string;
}

export const NEWSLETTER_STUDIO_STRINGS: Record<NewsletterStudioLocale, NewsletterStudioStrings> = {
  "zh-TW": {
    title: "週報出版工作室",
    subtitle: "自訂期數標題、期號與導言，預覽後直接複製或下載要發佈的格式。",
    closeAria: "關閉週報出版工作室",
    defaultTitle: "本週策展精選",
    issueTitleLabel: "期數標題",
    issueTitlePlaceholder: "本週策展精選",
    issueNumberLabel: "期號（選填）",
    issueNumberHint: "只能是正整數，例如 42。",
    introLabel: "導言（選填）",
    introHint: "最多 300 字。",
    introPlaceholder: "一句話說明本週精選的主軸。",
    signatureLabel: "署名",
    signatureHint: "預設匿名，發佈時不顯示你的帳號。",
    showHandle: "顯示策展人署名",
    formatLabel: "出版格式",
    formatMarkdown: "Markdown",
    formatEmailHtml: "Email HTML",
    formatPlainText: "純文字",
    previewLabel: "預覽",
    statEntries: "精選專案",
    statLanguages: "涵蓋語言",
    statCurators: "伯樂人數",
    copyAction: "複製",
    copyFeedback: "已複製",
    copyFailed: "複製失敗，請允許使用剪貼簿",
    downloadAction: "下載",
    downloaded: "檔案已開始下載",
    empty: "本週還沒有精選專案，先收藏一些再回來出版。",
    issue: (n) => `第 ${n} 期`,
    picks: "本週焦點",
    ai: "AI 亮點",
    curators: "伯樂推薦",
    highlights: "重點摘錄",
    topics: "主題",
    languages: "語言分佈",
    stars: "★",
    curatedBy: "策展人",
    unknownLanguage: "未知語言",
  },
  "zh-CN": {
    title: "周报出版工作室",
    subtitle: "自定义期数标题、期号与导言，预览后直接复制或下载要发布的格式。",
    closeAria: "关闭周报出版工作室",
    defaultTitle: "本周策展精选",
    issueTitleLabel: "期数标题",
    issueTitlePlaceholder: "本周策展精选",
    issueNumberLabel: "期号（选填）",
    issueNumberHint: "只能填正整数，例如 42。",
    introLabel: "导言（选填）",
    introHint: "最多 300 字。",
    introPlaceholder: "一句话说明本周精选的主轴。",
    signatureLabel: "署名",
    signatureHint: "默认匿名，发布时不显示你的账号。",
    showHandle: "显示策展人署名",
    formatLabel: "发布格式",
    formatMarkdown: "Markdown",
    formatEmailHtml: "Email HTML",
    formatPlainText: "纯文本",
    previewLabel: "预览",
    statEntries: "精选项目",
    statLanguages: "覆盖语言",
    statCurators: "伯乐人数",
    copyAction: "复制",
    copyFeedback: "已复制",
    copyFailed: "复制失败，请允许使用剪贴板",
    downloadAction: "下载",
    downloaded: "文件已开始下载",
    empty: "本周还没有精选项目，先收藏一些再回来发布。",
    issue: (n) => `第 ${n} 期`,
    picks: "本周焦点",
    ai: "AI 亮点",
    curators: "伯乐推荐",
    highlights: "要点摘录",
    topics: "主题",
    languages: "语言分布",
    stars: "★",
    curatedBy: "策展人",
    unknownLanguage: "未知语言",
  },
  en: {
    title: "Newsletter studio",
    subtitle: "Set the issue title, number and intro, then copy or download the format to publish.",
    closeAria: "Close newsletter studio",
    defaultTitle: "This week's curated picks",
    issueTitleLabel: "Issue title",
    issueTitlePlaceholder: "This week's curated picks",
    issueNumberLabel: "Issue number (optional)",
    issueNumberHint: "A positive whole number, for example 42.",
    introLabel: "Intro note (optional)",
    introHint: "Up to 300 characters.",
    introPlaceholder: "One line about what this week is about.",
    signatureLabel: "Signature",
    signatureHint: "Anonymous by default: your account stays out of the published issue.",
    showHandle: "Show the curator handle",
    formatLabel: "Publishing format",
    formatMarkdown: "Markdown",
    formatEmailHtml: "Email HTML",
    formatPlainText: "Plain Text",
    previewLabel: "Preview",
    statEntries: "Picked projects",
    statLanguages: "Languages",
    statCurators: "Curators",
    copyAction: "Copy",
    copyFeedback: "Copied",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
    downloadAction: "Download",
    downloaded: "Download started",
    empty: "Nothing picked this week yet. Save a few projects and come back.",
    issue: (n) => `Issue ${n}`,
    picks: "This week's picks",
    ai: "AI highlight",
    curators: "Curator picks",
    highlights: "Highlights",
    topics: "Topics",
    languages: "Language breakdown",
    stars: "★",
    curatedBy: "Curated by",
    unknownLanguage: "Unknown",
  },
  ja: {
    title: "ニュースレター公開スタジオ",
    subtitle: "号タイトル・号数・導入文を設定し、公開する形式をそのままコピーまたはダウンロードします。",
    closeAria: "ニュースレター公開スタジオを閉じる",
    defaultTitle: "今週のキュレーション厳選",
    issueTitleLabel: "号タイトル",
    issueTitlePlaceholder: "今週のキュレーション厳選",
    issueNumberLabel: "号数（任意）",
    issueNumberHint: "正の整数のみ。例: 42。",
    introLabel: "導入文（任意）",
    introHint: "最大 300 文字。",
    introPlaceholder: "今週の主題を一言で。",
    signatureLabel: "署名",
    signatureHint: "既定では匿名。アカウントは公開されません。",
    showHandle: "キュレーターの署名を表示",
    formatLabel: "公開形式",
    formatMarkdown: "Markdown",
    formatEmailHtml: "Email HTML",
    formatPlainText: "プレーンテキスト",
    previewLabel: "プレビュー",
    statEntries: "掲載プロジェクト",
    statLanguages: "対応言語",
    statCurators: "キュレーター数",
    copyAction: "コピー",
    copyFeedback: "コピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください",
    downloadAction: "ダウンロード",
    downloaded: "ダウンロードを開始しました",
    empty: "今週はまだ掲載がありません。プロジェクトを保存してから戻ってください。",
    issue: (n) => `第${n}号`,
    picks: "今週の注目",
    ai: "AIハイライト",
    curators: "キュレーター推薦",
    highlights: "ハイライト",
    topics: "トピック",
    languages: "言語の分布",
    stars: "★",
    curatedBy: "キュレーター",
    unknownLanguage: "不明",
  },
  ko: {
    title: "뉴스레터 출판 스튜디오",
    subtitle: "회차 제목과 번호, 소개를 정한 뒤 그대로 게시할 형식으로 복사하거나 내려받으세요.",
    closeAria: "뉴스레터 출판 스튜디오 닫기",
    defaultTitle: "이번 주 큐레이션 추천",
    issueTitleLabel: "회차 제목",
    issueTitlePlaceholder: "이번 주 큐레이션 추천",
    issueNumberLabel: "회차 번호(선택)",
    issueNumberHint: "양의 정수만 가능합니다. 예: 42.",
    introLabel: "소개(선택)",
    introHint: "최대 300자.",
    introPlaceholder: "이번 주 주제를 한 문장으로.",
    signatureLabel: "서명",
    signatureHint: "기본은 익명이며 계정이 발행물에 노출되지 않습니다.",
    showHandle: "큐레이터 서명 표시",
    formatLabel: "발행 형식",
    formatMarkdown: "Markdown",
    formatEmailHtml: "Email HTML",
    formatPlainText: "플레인 텍스트",
    previewLabel: "미리보기",
    statEntries: "선택한 프로젝트",
    statLanguages: "언어 수",
    statCurators: "큐레이터 수",
    copyAction: "복사",
    copyFeedback: "복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요",
    downloadAction: "다운로드",
    downloaded: "다운로드를 시작했습니다",
    empty: "이번 주에 아직 선택한 항목이 없습니다. 프로젝트를 저장한 뒤 다시 오세요.",
    issue: (n) => `${n}호`,
    picks: "이번 주 추천",
    ai: "AI 하이라이트",
    curators: "큐레이터 추천",
    highlights: "하이라이트",
    topics: "토픽",
    languages: "언어 분포",
    stars: "★",
    curatedBy: "큐레이터",
    unknownLanguage: "알 수 없음",
  },
};

/** Unknown and malformed locales fall back to English. */
export function resolveNewsletterStudioLocale(input: unknown): NewsletterStudioLocale {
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

/* -------------------------------------------------------------------------- */
/* Text hygiene                                                               */
/* -------------------------------------------------------------------------- */

/** What a masked credential looks like in the output. */
export const NEWSLETTER_STUDIO_REDACTION = "[REDACTED]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /sk-(?=[A-Za-z0-9_-]{0,80}[A-Z0-9])[A-Za-z0-9_-]{12,}/g,
  /AIza[A-Za-z0-9_-]{5,}/g,
  /AKIA[0-9A-Z]{5,}/g,
  /Bearer\s+[^\s"'<>]{4,}/gi,
];

const HTML_TAG = /<\/?[a-zA-Z][^>]{0,500}>/g;
const DANGEROUS_SCHEME = /(?<![A-Za-z0-9])(?:javascript|vbscript|data)\s*:/gi;
const EVENT_HANDLER = /(?<![A-Za-z0-9])on[a-z]{3,}\s*=/gi;
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

export const NEWSLETTER_STUDIO_MAX_INTRO = 300;
export const NEWSLETTER_STUDIO_MAX_TITLE = 200;

/** Replaces every known credential shape with the redaction placeholder. */
export function redactNewsletterStudioSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, NEWSLETTER_STUDIO_REDACTION);
  return out;
}

/**
 * One safe line of public text: no markup, no credential, no control
 * character, no dangerous scheme, and not longer than `maxLength`.
 */
export function sanitizeNewsletterStudioText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = value.replace(INVISIBLE, "");
  text = text.replace(HTML_TAG, "");
  text = redactNewsletterStudioSecrets(text);
  text = text.replace(DANGEROUS_SCHEME, NEWSLETTER_STUDIO_REDACTION);
  text = text.replace(EVENT_HANDLER, `${NEWSLETTER_STUDIO_REDACTION}=`);
  text = text.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const limit = Math.max(1, Math.floor(maxLength));
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const head = chars.slice(0, limit - 1).join("");
  const cut = head.lastIndexOf(" ");
  const body = cut > limit * 0.6 ? head.slice(0, cut) : head;
  return `${body.replace(/\s+$/, "")}…`;
}

/** Escapes every character that could start markup, in HTML and in attributes. */
export function escapeNewsletterStudioHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Untrusted text as literal Markdown. */
function mdText(text: string): string {
  return text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]{}#|~]/g, "\\$&")
    // The redaction placeholder is not markup, so it stays readable as written.
    .replace(/\\\[REDACTED\\\]/g, NEWSLETTER_STUDIO_REDACTION);
}

/**
 * Reads the issue number field. Only a positive whole number is an issue
 * number: a negative value, a zero, a decimal or anything that is not a number
 * is not published at all.
 */
export function parseNewsletterStudioIssueNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) return undefined;
    return value;
  }
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw)) return undefined;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined;
  return parsed;
}

/** Caps the intro note at the published limit. */
export function sanitizeNewsletterStudioIntro(value: unknown): string {
  return sanitizeNewsletterStudioText(value, NEWSLETTER_STUDIO_MAX_INTRO);
}

/* -------------------------------------------------------------------------- */
/* Default builder                                                            */
/* -------------------------------------------------------------------------- */

const FULL_NAME = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

interface StudioEntry {
  fullName: string;
  url: string;
  description: string;
  language: string;
  stars: number | null;
  curators: string[];
  whyTrending: string;
  highlights: string[];
  topics: string[];
}

function toStrings(value: unknown, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const text = sanitizeNewsletterStudioText(item, maxLength);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

function toStudioEntry(input: NewsletterStudioEntry): StudioEntry | null {
  if (!input || typeof input !== "object") return null;
  const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
  if (!FULL_NAME.test(fullName)) return null;
  const stars =
    typeof input.stars === "number" && Number.isFinite(input.stars) && input.stars >= 0
      ? Math.floor(input.stars)
      : null;
  return {
    fullName,
    url: `https://github.com/${fullName}`,
    description: sanitizeNewsletterStudioText(input.description, 280),
    language: sanitizeNewsletterStudioText(input.language, 40),
    stars,
    curators: toStrings(input.curators, 60),
    whyTrending: sanitizeNewsletterStudioText(input.whyTrending, 320),
    highlights: toStrings(input.highlights, 200).slice(0, 3),
    topics: toStrings(input.topics, 60).slice(0, 4),
  };
}

interface StudioContext {
  copy: NewsletterStudioStrings;
  locale: NewsletterStudioLocale;
  title: string;
  issueLabel: string;
  dateRange: string;
  intro: string;
  entries: StudioEntry[];
  languageRows: { language: string; count: number }[];
  curatorHandle: string;
}

/** Thousands separators, without depending on the machine locale. */
function formatNumber(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function renderMarkdown(ctx: StudioContext): string {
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
    ctx.languageRows.map((row) => `- ${mdText(row.language)}: ${row.count}`).join("\n"),
  );

  if (ctx.curatorHandle) blocks.push(`*${mdText(`${t.curatedBy} @${ctx.curatorHandle}`)}*`);

  return `${blocks.join("\n\n")}\n`;
}

function renderMarkdownEntry(entry: StudioEntry, index: number, t: NewsletterStudioStrings): string {
  const head = [`**[${mdText(entry.fullName)}](${entry.url})**`];
  if (entry.language) head.push(mdText(entry.language));
  if (entry.stars !== null) head.push(`${t.stars} ${formatNumber(entry.stars)}`);
  const body: string[] = [];
  if (entry.description) body.push(mdText(entry.description));
  if (entry.whyTrending) body.push(`**${mdText(t.ai)}**: ${mdText(entry.whyTrending)}`);
  if (entry.highlights.length > 0) {
    body.push(`**${mdText(t.highlights)}**`);
    for (const highlight of entry.highlights) body.push(`- ${mdText(highlight)}`);
  }
  if (entry.curators.length > 0) {
    body.push(
      `**${mdText(t.curators)}**: ${entry.curators.map((c) => mdText(`@${c}`)).join(", ")}`,
    );
  }
  if (entry.topics.length > 0) {
    body.push(`**${mdText(t.topics)}**: ${entry.topics.map((topic) => mdText(topic)).join(", ")}`);
  }
  return [`${index + 1}. ${head.join(" · ")}`, ...body.map((line) => `   ${line}`)].join("\n");
}

function renderHtml(ctx: StudioContext): string {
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
    `<h1 style="margin:0 0 6px 0;font-size:22px;line-height:1.35;font-weight:700;color:#0d1117;">${escapeNewsletterStudioHtml(ctx.title)}</h1>`,
  );
  const meta = [ctx.issueLabel, ctx.dateRange].filter(Boolean);
  if (meta.length > 0) {
    parts.push(
      `<p style="margin:0 0 12px 0;font-size:13px;line-height:1.5;color:#57606a;">${escapeNewsletterStudioHtml(meta.join(" · "))}</p>`,
    );
  }
  if (ctx.intro) {
    parts.push(
      `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#24292f;">${escapeNewsletterStudioHtml(ctx.intro)}</p>`,
    );
  }
  parts.push("</td></tr>");
  parts.push(
    `<tr><td style="padding:8px 24px 0 24px;"><h2 style="margin:0 0 8px 0;font-size:17px;line-height:1.4;font-weight:700;color:#0d1117;">${escapeNewsletterStudioHtml(t.picks)}</h2></td></tr>`,
  );
  if (ctx.entries.length === 0) {
    parts.push(
      `<tr><td style="padding:0 24px 16px 24px;"><p style="margin:0;font-size:14px;line-height:1.6;color:#57606a;">${escapeNewsletterStudioHtml(t.empty)}</p></td></tr>`,
    );
  }
  for (const entry of ctx.entries) {
    parts.push('<tr><td style="padding:16px 24px;border-top:1px solid #eaeef2;">');
    parts.push(
      `<p style="margin:0;font-size:16px;line-height:1.45;font-weight:700;"><a href="${escapeNewsletterStudioHtml(entry.url)}" style="color:#0969da;text-decoration:none;">${escapeNewsletterStudioHtml(entry.fullName)}</a></p>`,
    );
    const metaBits: string[] = [];
    if (entry.language) metaBits.push(escapeNewsletterStudioHtml(entry.language));
    if (entry.stars !== null) {
      metaBits.push(escapeNewsletterStudioHtml(`${t.stars} ${formatNumber(entry.stars)}`));
    }
    if (metaBits.length > 0) {
      parts.push(
        `<p style="margin:4px 0 0 0;font-size:12px;line-height:1.5;color:#57606a;">${metaBits.join(" &middot; ")}</p>`,
      );
    }
    if (entry.description) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:14px;line-height:1.6;color:#24292f;">${escapeNewsletterStudioHtml(entry.description)}</p>`,
      );
    }
    if (entry.whyTrending) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:13px;line-height:1.6;color:#24292f;"><strong style="color:#0d1117;">${escapeNewsletterStudioHtml(t.ai)}</strong> ${escapeNewsletterStudioHtml(entry.whyTrending)}</p>`,
      );
    }
    if (entry.highlights.length > 0) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:13px;line-height:1.6;color:#24292f;"><strong style="color:#0d1117;">${escapeNewsletterStudioHtml(t.highlights)}</strong></p>`,
      );
      parts.push(
        '<ul style="margin:4px 0 0 0;padding-left:20px;font-size:13px;line-height:1.6;color:#24292f;">',
      );
      for (const highlight of entry.highlights) {
        parts.push(`<li style="margin:0 0 4px 0;">${escapeNewsletterStudioHtml(highlight)}</li>`);
      }
      parts.push("</ul>");
    }
    if (entry.curators.length > 0) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:13px;line-height:1.6;color:#24292f;"><strong style="color:#0d1117;">${escapeNewsletterStudioHtml(t.curators)}</strong> ${entry.curators.map((c) => escapeNewsletterStudioHtml(`@${c}`)).join(", ")}</p>`,
      );
    }
    if (entry.topics.length > 0) {
      parts.push(
        `<p style="margin:8px 0 0 0;font-size:12px;line-height:1.6;color:#57606a;"><strong style="color:#24292f;">${escapeNewsletterStudioHtml(t.topics)}</strong> ${escapeNewsletterStudioHtml(entry.topics.join(", "))}</p>`,
      );
    }
    parts.push("</td></tr>");
  }

  parts.push(
    `<tr><td style="padding:16px 24px;border-top:1px solid #eaeef2;"><h2 style="margin:0 0 8px 0;font-size:17px;line-height:1.4;font-weight:700;color:#0d1117;">${escapeNewsletterStudioHtml(t.languages)}</h2>`,
  );
  parts.push(
    '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">',
  );
  for (const row of ctx.languageRows) {
    parts.push(
      `<tr><td style="padding:3px 0;font-size:13px;line-height:1.5;color:#24292f;">${escapeNewsletterStudioHtml(row.language)}</td><td align="right" style="padding:3px 0;font-size:13px;line-height:1.5;color:#57606a;">${row.count}</td></tr>`,
    );
  }
  parts.push("</table></td></tr>");

  if (ctx.curatorHandle) {
    parts.push(
      `<tr><td style="padding:12px 24px 20px 24px;border-top:1px solid #eaeef2;"><p style="margin:0;font-size:12px;line-height:1.5;color:#8c959f;">${escapeNewsletterStudioHtml(`${t.curatedBy} @${ctx.curatorHandle}`)}</p></td></tr>`,
    );
  }

  parts.push("</table>");
  parts.push("</td></tr>");
  parts.push("</table>");
  parts.push("</div>");
  return parts.join("\n");
}

function renderPlainText(ctx: StudioContext): string {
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
  blocks.push(ctx.languageRows.map((row) => `${row.language}: ${row.count}`).join("\n"));

  if (ctx.curatorHandle) blocks.push(`${t.curatedBy} @${ctx.curatorHandle}`);

  return `${blocks.join("\n\n")}\n`;
}

/**
 * The safe default builder: the same three formats, built in the browser.
 *
 * It never throws. Entries without a usable name are dropped, duplicates are
 * dropped, credentials are masked, and every character that could start markup
 * is escaped in the HTML output.
 */
export function buildDefaultNewsletterDigest(
  entries: readonly NewsletterStudioEntry[],
  options: {
    issueTitle: string;
    issueNumber?: number;
    dateRangeLabel?: string;
    introNote: string;
    curatorHandle?: string;
    includeCuratorHandle: boolean;
    locale: string;
  },
): NewsletterStudioBuildOutput {
  const locale = resolveNewsletterStudioLocale(options?.locale);
  const copy = NEWSLETTER_STUDIO_STRINGS[locale];

  const title =
    sanitizeNewsletterStudioText(options?.issueTitle, NEWSLETTER_STUDIO_MAX_TITLE) ||
    copy.defaultTitle;
  const issueNumber = parseNewsletterStudioIssueNumber(options?.issueNumber);
  const issueLabel = issueNumber === undefined ? "" : copy.issue(formatNumber(issueNumber));
  const dateRange = sanitizeNewsletterStudioText(options?.dateRangeLabel, 80);
  const intro = sanitizeNewsletterStudioIntro(options?.introNote);

  const seen = new Set<string>();
  const kept: StudioEntry[] = [];
  const list = Array.isArray(entries) ? entries : [];
  for (const input of list) {
    const entry = toStudioEntry(input);
    if (!entry) continue;
    const key = entry.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(entry);
  }

  const languageCounts: Record<string, number> = {};
  const curators = new Set<string>();
  for (const entry of kept) {
    const language = entry.language || copy.unknownLanguage;
    languageCounts[language] = (languageCounts[language] ?? 0) + 1;
    for (const curator of entry.curators) curators.add(curator.toLowerCase());
  }
  const languageRows = Object.entries(languageCounts)
    .map(([language, count]) => ({ language, count }))
    .sort((a, b) => b.count - a.count || (a.language < b.language ? -1 : a.language > b.language ? 1 : 0));

  const handle = sanitizeNewsletterStudioText(options?.curatorHandle, 60);
  const curatorHandle =
    options?.includeCuratorHandle === true && GITHUB_LOGIN.test(handle) ? handle : "";

  const ctx: StudioContext = {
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
      languageCounts,
      uniqueCuratorCount: curators.size,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* File names                                                                 */
/* -------------------------------------------------------------------------- */

/** A safe, readable file name for the issue. */
export function newsletterStudioFilename(
  format: NewsletterStudioFormat,
  title: string,
): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "issue";
  return `newsletter-${slug}.${NEWSLETTER_STUDIO_FILE_EXTENSIONS[format]}`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";
const FORMAT_LABEL: Record<NewsletterStudioFormat, (s: NewsletterStudioStrings) => string> = {
  markdown: (s) => s.formatMarkdown,
  html: (s) => s.formatEmailHtml,
  plainText: (s) => s.formatPlainText,
};

export function NewsletterStudioDialog({
  open,
  entries,
  defaultTitle,
  defaultIssueNumber,
  dateRangeLabel,
  curatorHandle,
  locale,
  onBuildDigest,
  onClose,
}: NewsletterStudioDialogProps) {
  const activeLocale = resolveNewsletterStudioLocale(locale);
  const copy = NEWSLETTER_STUDIO_STRINGS[activeLocale];

  const [title, setTitle] = useState(() => defaultTitle ?? "");
  const [issueNumberInput, setIssueNumberInput] = useState(() =>
    typeof defaultIssueNumber === "number" ? String(defaultIssueNumber) : "",
  );
  const [intro, setIntro] = useState("");
  const [includeHandle, setIncludeHandle] = useState(false);
  const [format, setFormat] = useState<NewsletterStudioFormat>("markdown");
  const [status, setStatus] = useState<"copied" | "copyFailed" | "downloaded" | null>(null);

  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose });
  const formatRefs = useRef<Partial<Record<NewsletterStudioFormat, HTMLButtonElement | null>>>({});
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const issueNumber = parseNewsletterStudioIssueNumber(issueNumberInput);
  const safeIntro = sanitizeNewsletterStudioIntro(intro);

  const buildOptions = useMemo(
    () => ({
      issueTitle: title.trim() || copy.defaultTitle,
      issueNumber,
      dateRangeLabel,
      introNote: safeIntro,
      curatorHandle,
      includeCuratorHandle: includeHandle && Boolean(curatorHandle),
      locale: activeLocale,
    }),
    [title, copy.defaultTitle, issueNumber, dateRangeLabel, safeIntro, curatorHandle, includeHandle, activeLocale],
  );

  const output = useMemo<NewsletterStudioBuildOutput>(() => {
    if (onBuildDigest) return onBuildDigest(buildOptions);
    return buildDefaultNewsletterDigest(entries, buildOptions);
  }, [onBuildDigest, buildOptions, entries]);

  const preview = output[format];
  const isEmpty = entries.length === 0;
  const languageCount = Object.keys(output.stats.languageCounts).length;

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  if (!open) return null;

  const onFormatKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const count = NEWSLETTER_STUDIO_FORMATS.length;
    const currentIndex = NEWSLETTER_STUDIO_FORMATS.indexOf(format);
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
    const next = NEWSLETTER_STUDIO_FORMATS[nextIndex];
    setFormat(next);
    formatRefs.current[next]?.focus();
  };

  const copyCurrentFormat = async () => {
    if (isEmpty) return;
    try {
      await navigator.clipboard.writeText(preview);
      if (mountedRef.current) setStatus("copied");
    } catch {
      if (mountedRef.current) setStatus("copyFailed");
    }
  };

  const downloadCurrentFormat = () => {
    if (isEmpty) return;
    downloadTextFile({
      filename: newsletterStudioFilename(format, title.trim() || copy.defaultTitle),
      content: preview,
      mimeType:
        format === "html"
          ? "text/html;charset=utf-8"
          : format === "markdown"
            ? "text/markdown;charset=utf-8"
            : "text/plain;charset=utf-8",
    });
    setStatus("downloaded");
  };

  const formatButton = (id: NewsletterStudioFormat) => {
    const selected = id === format;
    return (
      <button
        key={id}
        ref={(element) => {
          formatRefs.current[id] = element;
        }}
        type="button"
        role="tab"
        id={`newsletter-studio-tab-${id}`}
        aria-selected={selected}
        aria-controls={`newsletter-studio-panel-${id}`}
        tabIndex={selected ? 0 : -1}
        onClick={() => setFormat(id)}
        className="tab-underline"
      >
        {FORMAT_LABEL[id](copy)}
      </button>
    );
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        data-testid="newsletter-studio-dialog"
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

          <dl className="m-0 mt-4 grid grid-cols-3 border-0 border-y border-solid border-[var(--divider)] py-3">
            {(
              [
                [copy.statEntries, output.stats.entryCount],
                [copy.statLanguages, languageCount],
                [copy.statCurators, output.stats.uniqueCuratorCount],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col gap-0.5 pr-3">
                <dt className="text-[11.5px] leading-[1.4]" style={{ color: "var(--ink-muted)" }}>
                  {label}
                </dt>
                <dd className="tabular m-0 text-[19px] font-semibold leading-[1.3]" style={{ color: "var(--ink)" }}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="newsletter-studio-title"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.issueTitleLabel}
              </label>
              <input
                id="newsletter-studio-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={copy.issueTitlePlaceholder}
                maxLength={NEWSLETTER_STUDIO_MAX_TITLE}
                className="field-input w-full text-[13px]"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="newsletter-studio-issue-number"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.issueNumberLabel}
              </label>
              <input
                id="newsletter-studio-issue-number"
                type="text"
                inputMode="numeric"
                value={issueNumberInput}
                onChange={(event) => setIssueNumberInput(event.target.value)}
                aria-describedby="newsletter-studio-issue-number-hint"
                className="field-input w-full text-[13px]"
              />
              <p
                id="newsletter-studio-issue-number-hint"
                className="m-0 text-[11.5px] leading-[1.5]"
                style={{ color: "var(--ink-faint)" }}
              >
                {copy.issueNumberHint}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-1.5">
            <label
              htmlFor="newsletter-studio-intro"
              className="text-[12.5px] font-medium"
              style={{ color: "var(--ink-secondary)" }}
            >
              {copy.introLabel}
            </label>
            <textarea
              id="newsletter-studio-intro"
              value={intro}
              onChange={(event) => setIntro(event.target.value)}
              placeholder={copy.introPlaceholder}
              aria-describedby="newsletter-studio-intro-hint"
              maxLength={NEWSLETTER_STUDIO_MAX_INTRO}
              rows={2}
              className="field-input w-full resize-y text-[13px]"
            />
            <p
              id="newsletter-studio-intro-hint"
              className="m-0 text-[11.5px] leading-[1.5]"
              style={{ color: "var(--ink-faint)" }}
            >
              {copy.introHint}
            </p>
          </div>

          <label
            className="mt-3 flex cursor-pointer items-start gap-2.5 text-[13px]"
            style={{ color: "var(--ink)" }}
          >
            <input
              type="checkbox"
              checked={includeHandle}
              onChange={(event) => setIncludeHandle(event.target.checked)}
              className="mt-0.5"
              style={{ accentColor: "var(--accent)" }}
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">{copy.showHandle}</span>
              <span className="block text-[11.5px] leading-[1.5]" style={{ color: "var(--ink-faint)" }}>
                {copy.signatureHint}
              </span>
            </span>
          </label>

          <div className="mt-4">
            <div
              role="tablist"
              aria-label={copy.formatLabel}
              onKeyDown={onFormatKeyDown}
              className="flex gap-1 border-0 border-b border-solid border-[var(--divider)]"
            >
              {NEWSLETTER_STUDIO_FORMATS.map(formatButton)}
            </div>
            <div
              role="tabpanel"
              id={`newsletter-studio-panel-${format}`}
              aria-labelledby={`newsletter-studio-tab-${format}`}
              className="mt-3"
            >
              <p className="sr-only">{copy.previewLabel}</p>
              {isEmpty ? (
                <p
                  data-testid="newsletter-studio-empty"
                  className="m-0 rounded-[var(--radius-md)] border px-3 py-6 text-center text-[13px] leading-[1.6]"
                  style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
                >
                  {copy.empty}
                </p>
              ) : (
                <pre
                  data-testid="newsletter-studio-preview"
                  tabIndex={0}
                  className="m-0 max-h-[46vh] overflow-auto rounded-[var(--radius-md)] border p-3 font-mono-code text-[12px] leading-[1.6]"
                  style={{
                    borderColor: "var(--border)",
                    background: "var(--surface-subtle)",
                    color: "var(--ink)",
                    overflowX: "auto",
                  }}
                >
                  <code data-testid="newsletter-studio-code">{preview}</code>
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
              className={`btn-secondary ${ACTION_CLASS}`}
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {copy.copyAction} {FORMAT_LABEL[format](copy)}
            </button>
            <button
              type="button"
              onClick={downloadCurrentFormat}
              disabled={isEmpty}
              className={`btn-primary ${ACTION_CLASS}`}
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {copy.downloadAction} .{NEWSLETTER_STUDIO_FILE_EXTENSIONS[format]}
            </button>
          </div>
          <p
            role="status"
            data-testid="newsletter-studio-status"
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
