/**
 * Collection showcase HTML studio: preview and export a zero-script static
 * showcase page before it is published.
 *
 * The dialog is presentation only. It never reads a repository note, it never
 * injects untrusted text as markup, and it hands the built page to the caller
 * as a string. When the caller does not supply an engine, a self contained
 * fallback generator renders the page: strict CSP, no script, escaped text,
 * masked credentials and github.com links only.
 *
 * The preview lives inside an empty sandbox. An empty sandbox denies scripts,
 * forms, popups and same origin access, so hostile text in a description can
 * never run inside the app.
 *
 * The component owns its own five-locale copy so that it stays independent
 * from the shared dictionary and can be mounted before that one is loaded.
 */

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, ShieldCheck, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

/** One repository of the curated collection. Mirrors the core showcase input. */
export interface ShowcaseModalRepoItem {
  fullName: string;
  description?: string | null;
  whySelected?: string | null;
  language?: string | null;
  stars?: number | null;
  licenseSpdx?: string | null;
  topics?: readonly string[];
  archived?: boolean;
}

/** What the dialog asks the engine for. */
export interface ShowcaseHtmlBuildRequest {
  title: string;
  subtitle: string;
  groupBy: "language" | "flat";
  includeCuratorHandle: boolean;
  curatorHandle: string;
}

/** What the engine produced. */
export interface ShowcaseHtmlBuildOutput {
  html: string;
  repoCount: number;
  groupCount: number;
  truncated: boolean;
  byteLength: number;
  suggestedFilename: string;
}

export interface CollectionShowcaseHtmlModalProps {
  open: boolean;
  locale?: string;
  repos: readonly ShowcaseModalRepoItem[];
  defaultTitle?: string;
  defaultSubtitle?: string;
  defaultCuratorHandle?: string;
  /** Without it the dialog renders the page with its own safe fallback engine. */
  onBuildHtml?: (req: ShowcaseHtmlBuildRequest) => ShowcaseHtmlBuildOutput;
  onCopyHtml?: (html: string) => void | Promise<void>;
  onDownloadHtml?: (html: string, filename: string) => void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locales                                                                    */
/* -------------------------------------------------------------------------- */

export const SHOWCASE_MODAL_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type ShowcaseModalLocale = (typeof SHOWCASE_MODAL_LOCALES)[number];

export interface ShowcaseModalStrings {
  title: string;
  subtitle: string;
  close: string;
  defaultTitle: string;
  titleLabel: string;
  subtitleLabel: string;
  groupByLabel: string;
  groupByLanguage: string;
  groupByFlat: string;
  includeCurator: string;
  curatorHandleLabel: string;
  curatorHandleHint: string;
  curatorAnonymous: string;
  securityBadge: string;
  tabsLabel: string;
  previewTab: string;
  sourceTab: string;
  previewTitle: string;
  sourceLabel: string;
  statRepos: string;
  statGroups: string;
  statBytes: string;
  truncated: string;
  copyHtml: string;
  copied: string;
  copyFailed: string;
  downloadHtml: string;
  downloaded: string;
  downloadFailed: string;
  empty: string;
  emptyHint: string;
  buildFailed: string;
}

export const SHOWCASE_MODAL_STRINGS: Record<ShowcaseModalLocale, ShowcaseModalStrings> = {
  "zh-TW": {
    title: "策展網頁預覽工作室",
    subtitle: "編輯標題、副標題與分組方式，即時預覽零腳本靜態策展網頁，再匯出成單一 HTML 檔。",
    close: "關閉",
    defaultTitle: "我的策展合集",
    titleLabel: "頁面標題",
    subtitleLabel: "頁面副標題",
    groupByLabel: "分組方式",
    groupByLanguage: "依語言分組",
    groupByFlat: "扁平列表",
    includeCurator: "顯示策展人帳號",
    curatorHandleLabel: "策展人帳號",
    curatorHandleHint: "公開你的 GitHub 帳號。未勾選時保持匿名。",
    curatorAnonymous: "預設匿名：匯出頁面不會出現任何帳號。",
    securityBadge: "零腳本・嚴格 CSP・私人筆記絕不匯出",
    tabsLabel: "預覽方式",
    previewTab: "預覽",
    sourceTab: "原始碼",
    previewTitle: "策展網頁預覽",
    sourceLabel: "匯出原始碼",
    statRepos: "專案數",
    statGroups: "分組數",
    statBytes: "位元組",
    truncated: "已截斷：部分專案沒有放進這個頁面。",
    copyHtml: "複製 HTML",
    copied: "已複製 HTML",
    copyFailed: "無法複製，請改用下載。",
    downloadHtml: "下載 .html",
    downloaded: "已開始下載",
    downloadFailed: "下載失敗，請再試一次。",
    empty: "目前沒有可匯出的專案",
    emptyHint: "先收藏幾個專案，再回來匯出你的策展頁面。",
    buildFailed: "無法建立策展網頁，請調整設定後再試一次。",
  },
  "zh-CN": {
    title: "策展网页预览工作室",
    subtitle: "编辑标题、副标题与分组方式，实时预览零脚本静态策展网页，再导出成单个 HTML 文件。",
    close: "关闭",
    defaultTitle: "我的策展合集",
    titleLabel: "页面标题",
    subtitleLabel: "页面副标题",
    groupByLabel: "分组方式",
    groupByLanguage: "按语言分组",
    groupByFlat: "扁平列表",
    includeCurator: "显示策展人账号",
    curatorHandleLabel: "策展人账号",
    curatorHandleHint: "公开你的 GitHub 账号。未勾选时保持匿名。",
    curatorAnonymous: "默认匿名：导出的页面不会出现任何账号。",
    securityBadge: "零脚本・严格 CSP・私人笔记绝不导出",
    tabsLabel: "预览方式",
    previewTab: "预览",
    sourceTab: "源代码",
    previewTitle: "策展网页预览",
    sourceLabel: "导出源代码",
    statRepos: "项目数",
    statGroups: "分组数",
    statBytes: "字节",
    truncated: "已截断：部分项目没有放进这个页面。",
    copyHtml: "复制 HTML",
    copied: "已复制 HTML",
    copyFailed: "无法复制，请改用下载。",
    downloadHtml: "下载 .html",
    downloaded: "已开始下载",
    downloadFailed: "下载失败，请再试一次。",
    empty: "目前没有可导出的项目",
    emptyHint: "先收藏几个项目，再回来导出你的策展页面。",
    buildFailed: "无法创建策展网页，请调整设置后再试一次。",
  },
  en: {
    title: "Collection showcase studio",
    subtitle: "Edit the title, subtitle and grouping, preview the zero-script static page, then export one HTML file.",
    close: "Close",
    defaultTitle: "My curated collection",
    titleLabel: "Page title",
    subtitleLabel: "Page subtitle",
    groupByLabel: "Grouping",
    groupByLanguage: "Group by language",
    groupByFlat: "Flat list",
    includeCurator: "Show the curator handle",
    curatorHandleLabel: "Curator handle",
    curatorHandleHint: "Publishes your GitHub login. The collection stays anonymous while this is off.",
    curatorAnonymous: "Anonymous by default: no handle reaches the exported page.",
    securityBadge: "Zero script - strict CSP - private notes never exported",
    tabsLabel: "Preview mode",
    previewTab: "Preview",
    sourceTab: "Source",
    previewTitle: "Collection showcase preview",
    sourceLabel: "Exported source",
    statRepos: "Repositories",
    statGroups: "Groups",
    statBytes: "Bytes",
    truncated: "Truncated: some repositories did not fit on this page.",
    copyHtml: "Copy HTML",
    copied: "HTML copied",
    copyFailed: "Could not copy. Download the file instead.",
    downloadHtml: "Download .html",
    downloaded: "Download started",
    downloadFailed: "The download failed. Try again.",
    empty: "There is nothing to export yet",
    emptyHint: "Star a few repositories first, then come back to export your showcase.",
    buildFailed: "The showcase could not be built. Change an option and try again.",
  },
  ja: {
    title: "コレクション・ショーケーススタジオ",
    subtitle: "タイトル、サブタイトル、並び順を編集し、スクリプトなしの静的ページをプレビューして 1 つの HTML ファイルに書き出せます。",
    close: "閉じる",
    defaultTitle: "マイ厳選コレクション",
    titleLabel: "ページタイトル",
    subtitleLabel: "ページサブタイトル",
    groupByLabel: "並び方",
    groupByLanguage: "言語ごとに分ける",
    groupByFlat: "フラットな一覧",
    includeCurator: "キュレーター名を表示する",
    curatorHandleLabel: "キュレーター名",
    curatorHandleHint: "GitHub のアカウントを公開します。オフのときは匿名のままです。",
    curatorAnonymous: "初期設定は匿名：書き出したページにアカウントは現れません。",
    securityBadge: "スクリプトなし - 厳格な CSP - 個人メモは書き出しません",
    tabsLabel: "プレビューの種類",
    previewTab: "プレビュー",
    sourceTab: "ソース",
    previewTitle: "コレクションのプレビュー",
    sourceLabel: "書き出し用のソース",
    statRepos: "リポジトリ数",
    statGroups: "グループ数",
    statBytes: "バイト数",
    truncated: "省略されました：一部のリポジトリはこのページに載っていません。",
    copyHtml: "HTML をコピー",
    copied: "HTML をコピーしました",
    copyFailed: "コピーできませんでした。ダウンロードしてください。",
    downloadHtml: ".html をダウンロード",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
    empty: "まだ書き出すリポジトリがありません",
    emptyHint: "まずいくつかのリポジトリをスターして、そして戻ってきてください。",
    buildFailed: "ページを生成できませんでした。設定を変えてもう一度お試しください。",
  },
  ko: {
    title: "컬렉션 쇼케이스 스튜디오",
    subtitle: "제목, 부제, 묶는 방식을 고르고 스크립트 없는 정적 페이지를 미리 본 뒤 HTML 파일 하나로 저장하세요.",
    close: "닫기",
    defaultTitle: "내 큐레이션 컬렉션",
    titleLabel: "페이지 제목",
    subtitleLabel: "페이지 부제",
    groupByLabel: "묶는 방식",
    groupByLanguage: "언어별로 묶기",
    groupByFlat: "평평한 목록",
    includeCurator: "큐레이터 계정 표시",
    curatorHandleLabel: "큐레이터 계정",
    curatorHandleHint: "GitHub 계정을 공개합니다. 꺼 두면 익명으로 유지됩니다.",
    curatorAnonymous: "기본은 익명입니다: 내보낸 페이지에 계정이 나타나지 않습니다.",
    securityBadge: "스크립트 없음 - 엄격한 CSP - 개인 노트는 내보내지 않음",
    tabsLabel: "미리 보기 방식",
    previewTab: "미리 보기",
    sourceTab: "소스",
    previewTitle: "컬렉션 쇼케이스 미리 보기",
    sourceLabel: "내보낼 소스",
    statRepos: "저장소 수",
    statGroups: "그룹 수",
    statBytes: "바이트 수",
    truncated: "잘렸습니다: 일부 저장소는 이 페이지에 들어가지 않았습니다.",
    copyHtml: "HTML 복사",
    copied: "HTML을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 파일을 내려받으세요.",
    downloadHtml: ".html 내려받기",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요.",
    empty: "아직 내보낼 저장소가 없습니다",
    emptyHint: "먼저 저장소를 몇 개 스타한 뒤 다시 오세요.",
    buildFailed: "페이지를 만들지 못했습니다. 옵션을 바꾼 뒤 다시 시도하세요.",
  },
};

/** Unknown and malformed locales fall back to English. */
export function resolveShowcaseModalLocale(input: unknown): ShowcaseModalLocale {
  if (typeof input !== "string") return "en";
  const tag = input.trim().replace(/_/g, "-").toLowerCase();
  const [language = "", ...subtags] = tag.split("-");
  if (language === "zh") {
    if (subtags.includes("hans")) return "zh-CN";
    return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
  }
  return language === "ja" || language === "ko" ? language : "en";
}

/* -------------------------------------------------------------------------- */
/* Fallback engine                                                            */
/* -------------------------------------------------------------------------- */

/** Hard ceiling on the number of repositories one fallback page renders. */
export const SHOWCASE_MODAL_MAX_REPOS = 500;

/** File name used when the title holds nothing sluggable. */
export const SHOWCASE_MODAL_FALLBACK_FILENAME = "collection-showcase.html";

/** What a masked credential looks like in the generated page. */
export const SHOWCASE_MODAL_REDACTED = "[REDACTED]";

/**
 * Credential shapes that must never reach a public page. The bounds are
 * deliberately loose: a false positive costs one word, a miss costs a key.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /gh[pousr]_[A-Za-z0-9]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{6,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8}/g,
];

/** Replaces credential-shaped text with the redaction placeholder. */
export function redactShowcaseModalSecrets(text: string): string {
  if (typeof text !== "string" || !text) return "";
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SHOWCASE_MODAL_REDACTED);
  return out;
}

/** Control characters, zero-width characters and bidi overrides. */
const INVISIBLE_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

/** Event handler look-alikes. */
const EVENT_HANDLER_RE =
  /\b(?:onclick|ondblclick|onmousedown|onmouseup|onmouseover|onmouseout|onkeydown|onkeyup|oninput|onchange|onsubmit|onfocus|onblur|onload|onerror|onerror|onanimationstart|ontransitionend|onpointerdown|onpointerup|ontouchstart|ontouchend)\s*=/gi;

/** URL schemes that must not appear as a literal sequence in the source. */
const SCHEME_RE = /(javascript|vbscript|data):/gi;

/** Escapes the five HTML entities and neutralises residual markup shapes. */
export function escapeShowcaseModalHtml(value: string): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(SCHEME_RE, (match) => match.slice(0, -1) + "&#58;")
    .replace(EVENT_HANDLER_RE, (match) => match.replace("=", "&#61;"));
}

/** Turns any value into safe public text. */
function sanitizeShowcaseModalText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = redactShowcaseModalSecrets(value);
  text = text.replace(INVISIBLE_CHARS, "");
  text = redactShowcaseModalSecrets(text);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLength) text = text.slice(0, maxLength).trim();
  return text;
}

/** GitHub owners: alphanumerics and dashes, at most 39 characters. */
const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

/** GitHub repositories: alphanumerics, dots, dashes and underscores. */
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** Validates an "owner/repo" pair, or returns null. */
function normalizeShowcaseModalFullName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 140) return null;
  if (trimmed.includes("\\") || /\s/.test(trimmed)) return null;
  const parts = trimmed.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0] ?? "";
  const repo = parts[1] ?? "";
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
  if (repo === "." || repo === ".." || repo.startsWith(".") || repo.endsWith(".git")) return null;
  if (owner.startsWith("-") || owner.endsWith("-")) return null;
  return owner + "/" + repo;
}

/** A repository after validation and sanitation. */
interface NormalizedModalRepo {
  fullName: string;
  url: string;
  description: string;
  whySelected: string;
  language: string;
  stars: number | null;
  licenseSpdx: string;
  topics: string[];
  archived: boolean;
}

/** Reads an own property, so a payload cannot inject a field through its prototype. */
function readOwn(source: unknown, key: string): unknown {
  if (!source || typeof source !== "object") return undefined;
  if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
  return (source as Record<string, unknown>)[key];
}

/** Normalises a star count: unknown, broken and negative numbers are dropped. */
function normalizeModalStars(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.floor(value);
}

/** Sanitises one input repository, or returns null. */
function normalizeModalRepo(input: unknown): NormalizedModalRepo | null {
  const fullName = normalizeShowcaseModalFullName(readOwn(input, "fullName"));
  if (!fullName) return null;
  const [owner = "", repo = ""] = fullName.split("/");
  const topicsRaw = readOwn(input, "topics");
  const topics: string[] = [];
  if (Array.isArray(topicsRaw)) {
    for (const topic of topicsRaw) {
      if (typeof topic !== "string") continue;
      const clean = sanitizeShowcaseModalText(topic, 50);
      if (!clean) continue;
      if (topics.some((existing) => existing.toLowerCase() === clean.toLowerCase())) continue;
      topics.push(clean);
      if (topics.length >= 8) break;
    }
  }
  return {
    fullName,
    url: "https://github.com/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo),
    description: sanitizeShowcaseModalText(readOwn(input, "description"), 600),
    whySelected: sanitizeShowcaseModalText(readOwn(input, "whySelected"), 400),
    language: sanitizeShowcaseModalText(readOwn(input, "language"), 60),
    stars: normalizeModalStars(readOwn(input, "stars")),
    licenseSpdx: sanitizeShowcaseModalText(readOwn(input, "licenseSpdx"), 60),
    topics,
    archived: readOwn(input, "archived") === true,
  };
}

/** One rendered section of the fallback page. */
interface ModalGroup {
  id: string;
  label: string;
  repos: NormalizedModalRepo[];
}

/** Labels of the generated page, in one locale. */
interface FallbackLabels {
  repositories: string;
  groups: string;
  other: string;
  all: string;
  stars: string;
  archived: string;
  license: string;
  topics: string;
  why: string;
  curatedBy: string;
  untitled: string;
  empty: string;
  footer: string;
}

const FALLBACK_LABELS: Record<ShowcaseModalLocale, FallbackLabels> = {
  "zh-TW": {
    repositories: "專案數",
    groups: "分組數",
    other: "其他",
    all: "全部專案",
    stars: "星數",
    archived: "已封存",
    license: "授權",
    topics: "主題",
    why: "精選理由",
    curatedBy: "策展人",
    untitled: "未命名策展合集",
    empty: "這個合集目前還沒有任何專案。",
    footer: "以單一靜態頁面發布，內容可自由閱讀與分享。",
  },
  "zh-CN": {
    repositories: "项目数",
    groups: "分组数",
    other: "其他",
    all: "全部项目",
    stars: "星数",
    archived: "已归档",
    license: "许可证",
    topics: "主题",
    why: "精选理由",
    curatedBy: "策展人",
    untitled: "未命名策展合集",
    empty: "这个合集目前还没有任何项目。",
    footer: "以单一静态页面发布，内容可自由阅读与分享。",
  },
  en: {
    repositories: "Repositories",
    groups: "Groups",
    other: "Other",
    all: "All repositories",
    stars: "Stars",
    archived: "Archived",
    license: "License",
    topics: "Topics",
    why: "Why this pick",
    curatedBy: "Curated by",
    untitled: "Untitled collection",
    empty: "This collection does not hold any repository yet.",
    footer: "Published as a single static page. Read it, share it, keep it.",
  },
  ja: {
    repositories: "リポジトリ数",
    groups: "グループ数",
    other: "その他",
    all: "すべてのリポジトリ",
    stars: "スター数",
    archived: "アーカイブ済み",
    license: "ライセンス",
    topics: "トピック",
    why: "選定理由",
    curatedBy: "選定者",
    untitled: "無題のコレクション",
    empty: "このコレクションにはまだリポジトリがありません。",
    footer: "単一の静的ページとして公開しました。読んで、共有して、残してください。",
  },
  ko: {
    repositories: "저장소 수",
    groups: "그룹 수",
    other: "기타",
    all: "모든 저장소",
    stars: "스타 수",
    archived: "보관됨",
    license: "라이선스",
    topics: "토픽",
    why: "선정 이유",
    curatedBy: "큐레이터",
    untitled: "제목 없는 컬렉션",
    empty: "이 컬렉션에는 아직 저장소가 없습니다.",
    footer: "단일 정적 페이지로 공개했습니다. 읽고, 공유하고, 보관하세요.",
  },
};

/**
 * The stylesheet of the generated page. It holds no colour literal: the page
 * inherits the reader's own colours, so it stays readable in every theme and
 * the file keeps a single visual language.
 */
const FALLBACK_STYLESHEET = [
  ":root{color-scheme:light dark}",
  "*,*::before,*::after{box-sizing:border-box}",
  "html{-webkit-text-size-adjust:100%}",
  "body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue','Noto Sans','Noto Sans TC','Noto Sans JP','Noto Sans KR',sans-serif;font-size:16px;line-height:1.65}",
  "a{color:inherit}",
  ".wrap{width:100%;max-width:72rem;margin-inline:auto;padding-inline:clamp(1rem,4vw,2.5rem)}",
  ".skip-link{position:absolute;left:-9999px;top:0;padding:.75rem 1.1rem;border:2px solid currentColor;border-radius:0 0 10px 0;text-decoration:none;font-weight:600}",
  ".skip-link:focus{left:0}",
  ":focus-visible{outline:2px solid currentColor;outline-offset:3px}",
  ".site-header{padding:clamp(2.5rem,7vw,5rem) 0 clamp(1.5rem,4vw,2.5rem);border-bottom:1px solid currentColor}",
  ".eyebrow{margin:0 0 .75rem;text-transform:uppercase;letter-spacing:.14em;font-size:.72rem;font-weight:700;opacity:.72}",
  "h1{margin:0;font-size:clamp(1.9rem,5vw,3rem);line-height:1.15;letter-spacing:-.02em;font-weight:700}",
  ".subtitle{margin:.9rem 0 0;max-width:60ch;opacity:.78}",
  ".curator{margin:.85rem 0 0;opacity:.78}",
  ".curator b{font-weight:700}",
  ".stats{display:flex;flex-wrap:wrap;gap:.75rem;margin:1.75rem 0 0;padding:0}",
  ".stats>div{border:1px solid currentColor;border-radius:14px;padding:.7rem 1rem;min-width:8.5rem}",
  ".stats dt{margin:0;font-size:.72rem;letter-spacing:.09em;text-transform:uppercase;opacity:.7}",
  ".stats dd{margin:.15rem 0 0;font-size:1.3rem;font-weight:700;font-variant-numeric:tabular-nums}",
  "main{padding:2.5rem 0 1rem}",
  ".group{margin:0 0 3rem}",
  ".group-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:.6rem;margin:0 0 1.1rem;padding-bottom:.6rem;border-bottom:2px solid currentColor}",
  ".group-head h2{margin:0;font-size:1.35rem}",
  ".group-head .count{opacity:.7;font-size:.9rem;font-variant-numeric:tabular-nums}",
  ".cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr));gap:1.1rem}",
  ".card{border:1px solid currentColor;border-radius:14px;padding:1.15rem 1.25rem;display:flex;flex-direction:column;gap:.55rem;min-width:0}",
  ".card h3{margin:0;font-size:1.05rem;line-height:1.35;overflow-wrap:anywhere}",
  ".card h3 a{text-decoration:none}",
  ".card h3 a:hover{text-decoration:underline}",
  ".card .desc{margin:0;opacity:.78;overflow-wrap:anywhere}",
  ".card .why{margin:0;padding:.65rem .8rem;border:1px solid currentColor;border-radius:10px;font-size:.92rem;overflow-wrap:anywhere}",
  ".card .why .label{display:block;font-size:.68rem;letter-spacing:.11em;text-transform:uppercase;font-weight:700;margin-bottom:.2rem;opacity:.72}",
  ".meta{display:flex;flex-wrap:wrap;gap:.4rem;margin:0;padding:0;list-style:none}",
  ".meta li{display:inline-flex;align-items:center;gap:.3rem;border:1px solid currentColor;border-radius:999px;padding:.18rem .6rem;font-size:.76rem;opacity:.8;white-space:nowrap}",
  ".meta li.lang{opacity:1;font-weight:600}",
  ".topics{display:flex;flex-wrap:wrap;gap:.35rem;margin:0;padding:0;list-style:none}",
  ".topics li{border:1px solid currentColor;border-radius:999px;padding:.12rem .55rem;font-size:.72rem;opacity:.8;overflow-wrap:anywhere}",
  ".empty{margin:2rem 0;padding:2rem 1.5rem;border:1px dashed currentColor;border-radius:14px;text-align:center;opacity:.78}",
  ".site-footer{margin-top:3rem;padding:1.75rem 0 2.75rem;border-top:1px solid currentColor;opacity:.78;font-size:.9rem;display:flex;flex-wrap:wrap;gap:.6rem 1.5rem;align-items:center;justify-content:space-between}",
  "@media (max-width:640px){.cards{grid-template-columns:1fr}.stats>div{flex:1 1 8rem}.site-footer{flex-direction:column;align-items:flex-start}}",
  "@media print{.skip-link{display:none}.card{break-inside:avoid}}",
].join("");

/** Groups a number with commas, without depending on the machine locale. */
function formatShowcaseCount(value: number): string {
  const digits = Math.abs(Math.floor(value)).toString();
  let out = "";
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ",";
    out += digits[i];
  }
  return value < 0 ? "-" + out : out;
}

/** Builds the section headings of the fallback page. */
function buildModalGroups(
  repos: readonly NormalizedModalRepo[],
  groupBy: "language" | "flat",
  labels: FallbackLabels,
): ModalGroup[] {
  if (groupBy === "flat") {
    if (repos.length === 0) return [];
    return [{ id: "group-all", label: labels.all, repos: [...repos] }];
  }
  const buckets = new Map<string, NormalizedModalRepo[]>();
  for (const repo of repos) {
    const key = repo.language.toLowerCase();
    const bucket = buckets.get(key);
    if (bucket) bucket.push(repo);
    else buckets.set(key, [repo]);
  }
  const groups: ModalGroup[] = [];
  const usedIds = new Set<string>();
  const entries = Array.from(buckets.entries()).sort((a, b) => {
    if (a[0] === "") return 1;
    if (b[0] === "") return -1;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  for (const [key, bucket] of entries) {
    const first = bucket[0];
    const label = first && first.language ? first.language : labels.other;
    const base = key.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "other";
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

/** Renders one repository card of the fallback page. */
function renderModalCard(repo: NormalizedModalRepo, labels: FallbackLabels): string {
  const parts: string[] = [];
  parts.push(
    '<article class="card"><h3><a href="' +
      escapeShowcaseModalHtml(repo.url) +
      '" target="_blank" rel="noopener noreferrer">' +
      escapeShowcaseModalHtml(repo.fullName) +
      "</a></h3>",
  );
  if (repo.description) {
    parts.push('<p class="desc">' + escapeShowcaseModalHtml(repo.description) + "</p>");
  }
  if (repo.whySelected) {
    parts.push(
      '<p class="why"><span class="label">' +
        escapeShowcaseModalHtml(labels.why) +
        "</span>" +
        escapeShowcaseModalHtml(repo.whySelected) +
        "</p>",
    );
  }
  const meta: string[] = [];
  if (repo.language) {
    meta.push('<li class="lang">' + escapeShowcaseModalHtml(repo.language) + "</li>");
  }
  if (repo.stars !== null) {
    meta.push(
      "<li>" +
        escapeShowcaseModalHtml(labels.stars) +
        " " +
        escapeShowcaseModalHtml(formatShowcaseCount(repo.stars)) +
        "</li>",
    );
  }
  if (repo.licenseSpdx) {
    meta.push(
      "<li>" +
        escapeShowcaseModalHtml(labels.license) +
        " " +
        escapeShowcaseModalHtml(repo.licenseSpdx) +
        "</li>",
    );
  }
  if (repo.archived) {
    meta.push("<li>" + escapeShowcaseModalHtml(labels.archived) + "</li>");
  }
  if (meta.length > 0) parts.push('<ul class="meta">' + meta.join("") + "</ul>");
  if (repo.topics.length > 0) {
    parts.push(
      '<ul class="topics">' +
        repo.topics.map((topic) => "<li>" + escapeShowcaseModalHtml(topic) + "</li>").join("") +
        "</ul>",
    );
  }
  parts.push("</article>");
  return parts.join("");
}

/** Renders the whole fallback page. */
function renderModalPage(input: {
  locale: ShowcaseModalLocale;
  labels: FallbackLabels;
  title: string;
  subtitle: string;
  curator: string;
  groups: ModalGroup[];
  repoCount: number;
  groupBy: "language" | "flat";
}): string {
  const { labels } = input;
  const lines: string[] = [];

  lines.push("<!DOCTYPE html>");
  lines.push('<html lang="' + escapeShowcaseModalHtml(input.locale) + '">');
  lines.push("<head>");
  lines.push('<meta charset="utf-8">');
  lines.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  lines.push('<meta name="referrer" content="no-referrer">');
  lines.push(
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
  );
  lines.push("<title>" + escapeShowcaseModalHtml(input.title) + "</title>");
  lines.push("<style>" + FALLBACK_STYLESHEET + "</style>");
  lines.push("</head>");
  lines.push("<body>");
  lines.push('<a class="skip-link" href="#main">Skip to main content</a>');

  lines.push('<header class="site-header"><div class="wrap">');
  lines.push('<p class="eyebrow">Curated Collection</p>');
  lines.push("<h1>" + escapeShowcaseModalHtml(input.title) + "</h1>");
  if (input.subtitle) {
    lines.push('<p class="subtitle">' + escapeShowcaseModalHtml(input.subtitle) + "</p>");
  }
  if (input.curator) {
    lines.push(
      '<p class="curator">' +
        escapeShowcaseModalHtml(labels.curatedBy) +
        " <b>" +
        escapeShowcaseModalHtml(input.curator) +
        "</b></p>",
    );
  }
  lines.push('<dl class="stats">');
  lines.push(
    "<div><dt>" +
      escapeShowcaseModalHtml(labels.repositories) +
      "</dt><dd>" +
      escapeShowcaseModalHtml(formatShowcaseCount(input.repoCount)) +
      "</dd></div>",
  );
  if (input.groupBy === "language") {
    lines.push(
      "<div><dt>" +
        escapeShowcaseModalHtml(labels.groups) +
        "</dt><dd>" +
        escapeShowcaseModalHtml(formatShowcaseCount(input.groups.length)) +
        "</dd></div>",
    );
  }
  lines.push("</dl>");
  lines.push("</div></header>");

  lines.push('<main id="main"><div class="wrap">');
  if (input.groups.length === 0) {
    lines.push('<p class="empty">' + escapeShowcaseModalHtml(labels.empty) + "</p>");
  }
  for (const group of input.groups) {
    lines.push('<section class="group" id="' + escapeShowcaseModalHtml(group.id) + '">');
    lines.push(
      '<div class="group-head"><h2>' +
        escapeShowcaseModalHtml(group.label) +
        '</h2><span class="count">' +
        escapeShowcaseModalHtml(formatShowcaseCount(group.repos.length)) +
        "</span></div>",
    );
    lines.push('<div class="cards">');
    for (const repo of group.repos) lines.push(renderModalCard(repo, labels));
    lines.push("</div></section>");
  }
  lines.push("</div></main>");

  lines.push('<footer class="site-footer"><div class="wrap">');
  lines.push("<span>" + escapeShowcaseModalHtml(labels.footer) + "</span>");
  lines.push("</div></footer>");

  lines.push("</body>");
  lines.push("</html>");

  return lines.join("\n");
}

/** Builds a safe ASCII file name out of a page title. */
export function toShowcaseModalFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug ? slug + ".html" : SHOWCASE_MODAL_FALLBACK_FILENAME;
}

/**
 * Renders a curated collection as one self contained, script free HTML page.
 *
 * The function is total: it never throws, whatever the input is. Repositories
 * that are not legal "owner/repo" pairs are ignored, duplicates are dropped
 * case-insensitively and only github.com links are written.
 */
export function buildFallbackShowcaseHtml(
  repos: readonly ShowcaseModalRepoItem[],
  request: ShowcaseHtmlBuildRequest,
  locale?: string,
): ShowcaseHtmlBuildOutput {
  const activeLocale = resolveShowcaseModalLocale(locale);
  const labels = FALLBACK_LABELS[activeLocale];

  const title = sanitizeShowcaseModalText(request?.title, 160) || labels.untitled;
  const subtitle = sanitizeShowcaseModalText(request?.subtitle, 400);
  const curator =
    request?.includeCuratorHandle === true
      ? sanitizeShowcaseModalText(request?.curatorHandle, 39)
      : "";
  const groupBy = request?.groupBy === "flat" ? "flat" : "language";

  const seen = new Set<string>();
  const valid: NormalizedModalRepo[] = [];
  const inputList = Array.isArray(repos) ? repos : [];
  for (const entry of inputList) {
    const normalized = normalizeModalRepo(entry);
    if (!normalized) continue;
    const key = normalized.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push(normalized);
  }

  const truncated = valid.length > SHOWCASE_MODAL_MAX_REPOS;
  const selected = valid.slice(0, SHOWCASE_MODAL_MAX_REPOS);
  const groups = buildModalGroups(selected, groupBy, labels);

  const html = renderModalPage({
    locale: activeLocale,
    labels,
    title,
    subtitle,
    curator,
    groups,
    repoCount: selected.length,
    groupBy,
  });

  return {
    html,
    repoCount: selected.length,
    groupCount: groups.length,
    truncated,
    byteLength: new TextEncoder().encode(html).length,
    suggestedFilename: toShowcaseModalFilename(title),
  };
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

type ShowcaseModalTab = "preview" | "source";
type Status = "copied" | "copyFailed" | "downloaded" | "downloadFailed";

const EMPTY_OUTPUT: ShowcaseHtmlBuildOutput = {
  html: "",
  repoCount: 0,
  groupCount: 0,
  truncated: false,
  byteLength: 0,
  suggestedFilename: SHOWCASE_MODAL_FALLBACK_FILENAME,
};

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

export function CollectionShowcaseHtmlModal({
  open,
  ...props
}: CollectionShowcaseHtmlModalProps) {
  // Mounting per opening restores the safe defaults every time.
  return open ? <ShowcaseHtmlDialog {...props} /> : null;
}

function ShowcaseHtmlDialog({
  locale,
  repos,
  defaultTitle,
  defaultSubtitle,
  defaultCuratorHandle,
  onBuildHtml,
  onCopyHtml,
  onDownloadHtml,
  onClose,
}: Omit<CollectionShowcaseHtmlModalProps, "open">) {
  const activeLocale = resolveShowcaseModalLocale(locale);
  const copy = SHOWCASE_MODAL_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const tablistRef = useRef<HTMLDivElement>(null);

  const [titleInput, setTitleInput] = useState(defaultTitle ?? copy.defaultTitle);
  const [subtitleInput, setSubtitleInput] = useState(defaultSubtitle ?? "");
  const [groupBy, setGroupBy] = useState<"language" | "flat">("language");
  // Anonymous by default: a handle is public information.
  const [includeCuratorHandle, setIncludeCuratorHandle] = useState(false);
  const [curatorHandleInput, setCuratorHandleInput] = useState(defaultCuratorHandle ?? "");
  const [activeTab, setActiveTab] = useState<ShowcaseModalTab>("preview");
  const [status, setStatus] = useState<Status | null>(null);
  const [downloading, setDownloading] = useState(false);
  /** Bumped whenever the page changes, so a late clipboard answer is ignored. */
  const previewVersion = useRef(0);

  const request = useMemo<ShowcaseHtmlBuildRequest>(
    () => ({
      title: titleInput.trim(),
      subtitle: subtitleInput.trim(),
      groupBy,
      includeCuratorHandle,
      curatorHandle: includeCuratorHandle ? curatorHandleInput.trim() : "",
    }),
    [titleInput, subtitleInput, groupBy, includeCuratorHandle, curatorHandleInput],
  );

  const { output, failed } = useMemo(() => {
    try {
      const built = onBuildHtml
        ? onBuildHtml(request)
        : buildFallbackShowcaseHtml(repos, request, activeLocale);
      return { output: built, failed: false };
    } catch {
      return { output: EMPTY_OUTPUT, failed: true };
    }
  }, [onBuildHtml, repos, request, activeLocale]);

  useEffect(() => {
    previewVersion.current += 1;
    setStatus(null);
  }, [output.html]);

  const isEmpty = repos.length === 0;
  const canExport = !isEmpty && !failed;
  const filename = output.suggestedFilename || toShowcaseModalFilename(request.title);

  const tabs: { id: ShowcaseModalTab; label: string }[] = [
    { id: "preview", label: copy.previewTab },
    { id: "source", label: copy.sourceTab },
  ];

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = tabs.length - 1;
    let next: number;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    setActiveTab(tabs[next]?.id ?? "preview");
    const buttons = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
  };

  const copyHtml = async () => {
    if (!canExport) return;
    const version = previewVersion.current;
    let outcome: Status = "copied";
    try {
      if (onCopyHtml) await onCopyHtml(output.html);
      else await navigator.clipboard.writeText(output.html);
    } catch {
      outcome = "copyFailed";
    }
    if (version === previewVersion.current) setStatus(outcome);
  };

  const downloadHtml = async () => {
    if (!canExport || downloading) return;
    setDownloading(true);
    try {
      if (onDownloadHtml) onDownloadHtml(output.html, filename);
      else {
        downloadTextFile({
          filename,
          content: output.html,
          mimeType: "text/html;charset=utf-8",
        });
      }
      setStatus("downloaded");
    } catch {
      setStatus("downloadFailed");
    } finally {
      setDownloading(false);
    }
  };

  const stats: [label: string, value: number][] = [
    [copy.statRepos, output.repoCount],
    [copy.statGroups, output.groupCount],
  ];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={activeLocale}
        data-testid="showcase-html-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[960px] flex-col overflow-hidden sm:h-[760px]"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-heading`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-6">
          <p className="m-0 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>

          <p
            data-testid="showcase-html-security"
            className="m-0 flex items-center gap-1.5 text-[11.5px] leading-[1.5]"
            style={{ color: "var(--ink-muted)" }}
          >
            <ShieldCheck size={14} aria-hidden="true" className="shrink-0" />
            {copy.securityBadge}
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor={`${id}-title`}
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.titleLabel}
              </label>
              <input
                id={`${id}-title`}
                type="text"
                value={titleInput}
                onChange={(event) => setTitleInput(event.target.value)}
                maxLength={160}
                className="field-input w-full min-w-0 text-[13px]"
              />
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <label
                htmlFor={`${id}-subtitle`}
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.subtitleLabel}
              </label>
              <input
                id={`${id}-subtitle`}
                type="text"
                value={subtitleInput}
                onChange={(event) => setSubtitleInput(event.target.value)}
                maxLength={400}
                className="field-input w-full min-w-0 text-[13px]"
              />
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <span
                id={`${id}-group-label`}
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.groupByLabel}
              </span>
              <div
                role="group"
                aria-labelledby={`${id}-group-label`}
                className="flex flex-wrap gap-2"
              >
                {(["language", "flat"] as const).map((mode) => {
                  const active = groupBy === mode;
                  const label =
                    mode === "language" ? copy.groupByLanguage : copy.groupByFlat;
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      aria-label={`${copy.groupByLabel}: ${label}`}
                      data-testid={`showcase-group-${mode}`}
                      onClick={() => setGroupBy(mode)}
                      className="rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[12.5px]"
                      style={{
                        background: active ? "var(--surface-active)" : "transparent",
                        color: active ? "var(--ink)" : "var(--ink-muted)",
                        boxShadow: active ? "inset 0 0 0 1px var(--divider)" : "none",
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex min-w-0 items-start gap-2.5">
              <input
                id={`${id}-curator`}
                type="checkbox"
                checked={includeCuratorHandle}
                onChange={(event) => setIncludeCuratorHandle(event.target.checked)}
                aria-describedby={`${id}-curator-hint`}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
                style={{ accentColor: "var(--accent)" }}
              />
              <div className="min-w-0">
                <label
                  htmlFor={`${id}-curator`}
                  className="block cursor-pointer text-[13px] font-medium"
                  style={{ color: "var(--ink)" }}
                >
                  {copy.includeCurator}
                </label>
                <p
                  id={`${id}-curator-hint`}
                  className="m-0 text-[11.5px] leading-[1.5]"
                  style={{ color: "var(--ink-faint)" }}
                >
                  {includeCuratorHandle ? copy.curatorHandleHint : copy.curatorAnonymous}
                </p>
              </div>
            </div>

            {includeCuratorHandle && (
              <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                <label
                  htmlFor={`${id}-handle`}
                  className="text-[12.5px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {copy.curatorHandleLabel}
                </label>
                <input
                  id={`${id}-handle`}
                  type="text"
                  value={curatorHandleInput}
                  onChange={(event) => setCuratorHandleInput(event.target.value)}
                  maxLength={39}
                  className="field-input w-full min-w-0 text-[13px]"
                />
              </div>
            )}
          </div>

          {failed && (
            <p
              role="alert"
              data-testid="showcase-html-failed"
              className="m-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-2 text-[12.5px]"
              style={{ color: "var(--status-danger)" }}
            >
              {copy.buildFailed}
            </p>
          )}

          {isEmpty && (
            <div
              data-testid="showcase-html-empty"
              className="rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-4 py-6 text-center text-[13px] leading-[1.6]"
              style={{ color: "var(--ink-muted)" }}
            >
              <p className="m-0 font-medium" style={{ color: "var(--ink)" }}>
                {copy.empty}
              </p>
              <p className="m-0 mt-1">{copy.emptyHint}</p>
            </div>
          )}

          <div className="flex min-w-0 flex-col gap-2">
            <div
              ref={tablistRef}
              role="tablist"
              aria-label={copy.tabsLabel}
              className="flex gap-1 border-0 border-b border-solid border-[var(--divider)]"
            >
              {tabs.map((tab, index) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`${id}-tab-${tab.id}`}
                    aria-selected={active}
                    aria-controls={`${id}-panel-${tab.id}`}
                    tabIndex={active ? 0 : -1}
                    data-testid={`showcase-tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(event) => onTabKeyDown(event, index)}
                    className="tab-underline"
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div
              role="tabpanel"
              id={`${id}-panel-preview`}
              aria-labelledby={`${id}-tab-preview`}
              hidden={activeTab !== "preview"}
              className="min-w-0"
            >
              <iframe
                title={copy.previewTitle}
                sandbox=""
                srcDoc={output.html}
                data-testid="showcase-html-frame"
                className="h-[44vh] min-h-[200px] w-full min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)]"
                style={{ background: "var(--surface-subtle)" }}
              />
            </div>

            <div
              role="tabpanel"
              id={`${id}-panel-source`}
              aria-labelledby={`${id}-tab-source`}
              hidden={activeTab !== "source"}
              className="flex min-w-0 flex-col gap-2"
            >
              <p
                className="m-0 text-[12px] font-medium"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.sourceLabel}
              </p>
              <pre
                tabIndex={0}
                data-testid="showcase-html-source"
                className="m-0 max-h-[44vh] min-h-[200px] min-w-0 overflow-auto rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3 font-mono-code text-[12px] leading-[1.6]"
                style={{ background: "var(--surface-subtle)", color: "var(--ink)" }}
              >
                <code data-testid="showcase-html-code">{output.html}</code>
              </pre>

              <dl
                data-testid="showcase-html-stats"
                className="m-0 flex flex-wrap gap-2"
                aria-live="polite"
              >
                {stats.map(([label, value]) => (
                  <div
                    key={label}
                    className="flex items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                    style={{ background: "var(--surface-active)" }}
                  >
                    <dt style={{ color: "var(--ink-muted)" }}>{label}</dt>
                    <dd className="tabular m-0 font-semibold" style={{ color: "var(--ink)" }}>
                      {value}
                    </dd>
                  </div>
                ))}
                <div
                  className="flex items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                  style={{ background: "var(--surface-active)" }}
                >
                  <dt style={{ color: "var(--ink-muted)" }}>{copy.statBytes}</dt>
                  <dd
                    data-testid="showcase-html-bytes"
                    className="tabular m-0 font-semibold"
                    style={{ color: "var(--ink)" }}
                  >
                    {output.byteLength}
                  </dd>
                </div>
              </dl>

              {output.truncated && (
                <p
                  data-testid="showcase-html-truncated"
                  className="m-0 text-[12px] leading-[1.5]"
                  style={{ color: "var(--status-warn)" }}
                >
                  {copy.truncated}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => void copyHtml()}
              disabled={!canExport}
              className={`btn-secondary ${ACTION_CLASS}`}
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {status === "copied" ? copy.copied : copy.copyHtml}
            </button>
            <button
              type="button"
              onClick={() => void downloadHtml()}
              disabled={!canExport}
              aria-busy={downloading}
              className={`btn-primary ${ACTION_CLASS}`}
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {copy.downloadHtml}
            </button>
          </div>
          <p
            role="status"
            data-testid="showcase-html-status"
            className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5]"
            style={{
              color:
                status === "copyFailed" || status === "downloadFailed"
                  ? "var(--status-danger)"
                  : "var(--ink-muted)",
            }}
          >
            {status ? copy[status] : ""}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}