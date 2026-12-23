/**
 * Collection pack studio dialog: export a curated collection as a shareable
 * `asterism.pack.v1` bundle, and import somebody else's bundle.
 *
 * The component is deliberately self contained: it declares the same public
 * shapes as the core bundle engine (`packages/core/src/collectionBundle.ts`)
 * but never imports it; `CollectionPackHost` connects the two. Nothing here reaches the network and nothing is rendered as
 * markup: every preview is plain text inside a code element.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, Info, Paperclip, Warning, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

/** One repository inside a pack. Only these fields are ever shared. */
export interface PackRepoItem {
  fullName: string;
  description?: string;
  language?: string;
  topics?: string[];
  curatorPitch?: string;
}

/** What an import tells the reader before anything is written. */
export interface PackPreviewSuccess {
  ok: true;
  bundle: {
    schema: "asterism.pack.v1";
    title: string;
    summary?: string;
    curatorHandle?: string;
    createdAt: string;
    items: PackRepoItem[];
  };
  stats: {
    totalValid: number;
    newCount: number;
    alreadyOwnedCount: number;
    droppedInvalidCount: number;
    duplicateCount: number;
  };
  newItems: PackRepoItem[];
  alreadyOwnedItems: PackRepoItem[];
}

/** Why an import was refused. */
export interface PackPreviewFailure {
  ok: false;
  code: "too_large" | "invalid_json" | "unsupported_schema" | "empty_items" | "invalid_structure";
  message: string;
}

export type PackPreviewResult = PackPreviewSuccess | PackPreviewFailure;

export type PackDialogLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export type PackDialogTab = "export" | "import";

export type PackExportFormat = "json" | "markdown";

export interface CollectionPackDialogProps {
  open: boolean;
  initialTab?: PackDialogTab;
  defaultTitle?: string;
  curatorHandle?: string;
  exportItems: readonly PackRepoItem[];
  locale?: string;
  onBuildExport?: (options: {
    title: string;
    summary: string;
    includeCuratorHandle: boolean;
    format: PackExportFormat;
  }) => string;
  onPreviewImport: (rawJson: string) => PackPreviewResult;
  onConfirmImport: (preview: PackPreviewSuccess) => void | Promise<void>;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Limits                                                                     */
/* -------------------------------------------------------------------------- */

/** The schema this dialog writes and reads. */
export const PACK_SCHEMA = "asterism.pack.v1";

/** Largest accepted payload: 2 MiB, the same cap the core engine uses. */
export const PACK_MAX_BYTES = 2 * 1024 * 1024;

/** Largest number of repositories one pack may carry. */
export const PACK_MAX_ITEMS = 500;

const MAX_TITLE_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 500;

export const PACK_LOCALES: readonly PackDialogLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

/* -------------------------------------------------------------------------- */
/* Localised copy                                                             */
/* -------------------------------------------------------------------------- */

export interface PackDialogStrings {
  title: string;
  close: string;
  exportTab: string;
  importTab: string;
  titleLabel: string;
  titlePlaceholder: string;
  summaryLabel: string;
  summaryPlaceholder: string;
  anonymous: string;
  anonymousHint: string;
  formatLabel: string;
  formatJson: string;
  formatMarkdown: string;
  previewLabel: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  emptyExport: string;
  /** Shown when the pack cannot hold everything; takes {exported} and {total}. */
  exportLimit: string;
  pasteLabel: string;
  pastePlaceholder: string;
  fileLabel: string;
  fileTooLarge: string;
  fileReadFailed: string;
  statsLabel: string;
  newCount: string;
  alreadyOwnedCount: string;
  droppedCount: string;
  duplicateCount: string;
  newItemsLabel: string;
  noNewItems: string;
  confirmImport: string;
  importing: string;
  errors: Record<PackPreviewFailure["code"], string>;
}

export const PACK_STRINGS: Record<PackDialogLocale, PackDialogStrings> = {
  "zh-TW": {
    title: "策展合集分享包",
    close: "關閉策展合集分享包",
    exportTab: "匯出",
    importTab: "匯入",
    titleLabel: "合集標題",
    titlePlaceholder: "例：2026 年必備 CLI 工具",
    summaryLabel: "合集簡介",
    summaryPlaceholder: "用一兩句話說明這份合集的主題。",
    anonymous: "匿名匯出",
    anonymousHint: "匿名後不會在分享包內留下你的 GitHub 帳號。",
    formatLabel: "輸出格式",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    previewLabel: "分享包預覽",
    copy: "複製分享包",
    copied: "已複製到剪貼簿",
    copyFailed: "複製失敗，請允許使用剪貼簿。",
    download: "下載分享包",
    emptyExport: "尚未選取任何專案，先挑幾個再匯出。",
    exportLimit: "每份分享包有數量上限：本次匯出前 {exported} 筆，總計 {total} 筆。",
    pasteLabel: "貼上分享包 JSON",
    pastePlaceholder: "把別人分享的 asterism.pack.v1 JSON 貼在這裡。",
    fileLabel: "選擇 .json 檔案",
    fileTooLarge: "檔案超過 2 MiB 上限，請改用較小的分享包。",
    fileReadFailed: "讀取檔案失敗，請再試一次。",
    statsLabel: "匯入差異預覽",
    newCount: "將新增",
    alreadyOwnedCount: "已在星標庫",
    droppedCount: "略過無效",
    duplicateCount: "略過重複",
    newItemsLabel: "將新增的專案",
    noNewItems: "這個分享包的專案都已經在你的星標庫裡了。",
    confirmImport: "確認匯入",
    importing: "匯入中…",
    errors: {
      too_large: "分享包超過 2 MiB 上限，無法匯入。",
      invalid_json: "這不是有效的 JSON 內容。",
      unsupported_schema: "這個分享包使用了不支援的格式版本。",
      empty_items: "這個分享包沒有可匯入的專案。",
      invalid_structure: "這個分享包的內容結構不正確。",
    },
  },
  "zh-CN": {
    title: "策展合集分享包",
    close: "关闭策展合集分享包",
    exportTab: "导出",
    importTab: "导入",
    titleLabel: "合集标题",
    titlePlaceholder: "例如：2026 年必备 CLI 工具",
    summaryLabel: "合集简介",
    summaryPlaceholder: "用一两句话说明这份合集的主题。",
    anonymous: "匿名导出",
    anonymousHint: "匿名后不会在分享包里留下你的 GitHub 账号。",
    formatLabel: "输出格式",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    previewLabel: "分享包预览",
    copy: "复制分享包",
    copied: "已复制到剪贴板",
    copyFailed: "复制失败，请允许使用剪贴板。",
    download: "下载分享包",
    emptyExport: "还没有选取任何项目，先挑几个再导出。",
    exportLimit: "每份分享包有数量上限：本次导出前 {exported} 个，总计 {total} 个。",
    pasteLabel: "粘贴分享包 JSON",
    pastePlaceholder: "把别人分享的 asterism.pack.v1 JSON 粘贴到这里。",
    fileLabel: "选择 .json 文件",
    fileTooLarge: "文件超过 2 MiB 上限，请改用更小的分享包。",
    fileReadFailed: "读取文件失败，请再试一次。",
    statsLabel: "导入差异预览",
    newCount: "将新增",
    alreadyOwnedCount: "已在星标库",
    droppedCount: "跳过无效",
    duplicateCount: "跳过重复",
    newItemsLabel: "将新增的项目",
    noNewItems: "这个分享包的项目都已经在你的星标库里了。",
    confirmImport: "确认导入",
    importing: "导入中…",
    errors: {
      too_large: "分享包超过 2 MiB 上限，无法导入。",
      invalid_json: "这不是有效的 JSON 内容。",
      unsupported_schema: "这个分享包使用了不支持的格式版本。",
      empty_items: "这个分享包没有可导入的项目。",
      invalid_structure: "这个分享包的内容结构不正确。",
    },
  },
  en: {
    title: "Collection pack studio",
    close: "Close collection pack studio",
    exportTab: "Export",
    importTab: "Import",
    titleLabel: "Collection title",
    titlePlaceholder: "e.g. The CLI tools I need in 2026",
    summaryLabel: "Collection summary",
    summaryPlaceholder: "One or two sentences about what this pack collects.",
    anonymous: "Publish anonymously",
    anonymousHint: "An anonymous pack carries no GitHub handle.",
    formatLabel: "Output format",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    previewLabel: "Pack preview",
    copy: "Copy pack",
    copied: "Copied to the clipboard",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
    download: "Download pack",
    emptyExport: "No repository selected yet. Pick a few before exporting.",
    exportLimit: "A pack has a size limit: this one exports the first {exported} of {total} repositories.",
    pasteLabel: "Paste a pack JSON",
    pastePlaceholder: "Paste somebody else's asterism.pack.v1 JSON here.",
    fileLabel: "Choose a .json file",
    fileTooLarge: "The file is larger than the 2 MiB limit. Try a smaller pack.",
    fileReadFailed: "The file could not be read. Try again.",
    statsLabel: "Import difference",
    newCount: "New",
    alreadyOwnedCount: "Already owned",
    droppedCount: "Skipped invalid",
    duplicateCount: "Skipped duplicate",
    newItemsLabel: "Repositories to be added",
    noNewItems: "Every repository in this pack is already in your library.",
    confirmImport: "Confirm import",
    importing: "Importing…",
    errors: {
      too_large: "This pack is larger than the 2 MiB limit and cannot be imported.",
      invalid_json: "That is not valid JSON.",
      unsupported_schema: "This pack uses an unsupported format version.",
      empty_items: "This pack carries no repository to import.",
      invalid_structure: "This pack has an invalid structure.",
    },
  },
  ja: {
    title: "キュレーション・パック工房",
    close: "キュレーション・パック工房を閉じる",
    exportTab: "エクスポート",
    importTab: "インポート",
    titleLabel: "パックのタイトル",
    titlePlaceholder: "例：2026年に必須の CLI ツール",
    summaryLabel: "パックの概要",
    summaryPlaceholder: "このパックの内容を 1〜2 文で説明してください。",
    anonymous: "匿名で公開する",
    anonymousHint: "匿名のパックには GitHub ユーザー名が入りません。",
    formatLabel: "出力形式",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    previewLabel: "パックのプレビュー",
    copy: "パックをコピー",
    copied: "クリップボードにコピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください。",
    download: "パックをダウンロード",
    emptyExport: "まだプロジェクトが選ばれていません。いくつか選んでから出力してください。",
    exportLimit: "パックには件数の上限があります。全 {total} 件のうち先頭の {exported} 件を出力します。",
    pasteLabel: "パックの JSON を貼り付け",
    pastePlaceholder: "他の人が共有した asterism.pack.v1 JSON をここに貼り付けます。",
    fileLabel: ".json ファイルを選ぶ",
    fileTooLarge: "ファイルが 2 MiB の上限を超えています。更に小さいパックをお試しください。",
    fileReadFailed: "ファイルを読み込めませんでした。もう一度お試しください。",
    statsLabel: "インポート差分",
    newCount: "新規",
    alreadyOwnedCount: "所持済み",
    droppedCount: "無効をスキップ",
    duplicateCount: "重複をスキップ",
    newItemsLabel: "追加されるリポジトリ",
    noNewItems: "このパックのすべてのリポジトリは既にライブラリにあります。",
    confirmImport: "インポートを確定",
    importing: "インポート中…",
    errors: {
      too_large: "このパックは 2 MiB の上限を超えるためインポートできません。",
      invalid_json: "有効な JSON ではありません。",
      unsupported_schema: "このパックは未対応の形式バージョンです。",
      empty_items: "このパックにインポートできるリポジトリはありません。",
      invalid_structure: "このパックの構造が不正です。",
    },
  },
  ko: {
    title: "큐레이션 팩 스튜디오",
    close: "큐레이션 팩 스튜디오 닫기",
    exportTab: "내보내기",
    importTab: "가져오기",
    titleLabel: "팩 제목",
    titlePlaceholder: "예: 2026년에 꼭 필요한 CLI 도구",
    summaryLabel: "팩 소개",
    summaryPlaceholder: "이 팩의 주제를 한두 문장으로 적어 주세요.",
    anonymous: "익명으로 공개",
    anonymousHint: "익명 팩에는 GitHub 계정이 담기지 않습니다.",
    formatLabel: "출력 형식",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    previewLabel: "팩 미리보기",
    copy: "팩 복사",
    copied: "클립보드에 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요.",
    download: "팩 다운로드",
    emptyExport: "아직 선택한 프로젝트가 없습니다. 몇 개 고른 뒤 내보내세요.",
    exportLimit: "팩에 담을 수 있는 수에는 제한이 있습니다. 전체 {total}개 중 처음 {exported}개를 내보냅니다.",
    pasteLabel: "팩 JSON 붙여넣기",
    pastePlaceholder: "다른 사람이 공유한 asterism.pack.v1 JSON을 붙여넣으세요.",
    fileLabel: ".json 파일 선택",
    fileTooLarge: "파일이 2 MiB 제한을 넘었습니다. 더 작은 팩을 사용해 주세요.",
    fileReadFailed: "파일을 읽지 못했습니다. 다시 시도해 주세요.",
    statsLabel: "가져오기 차이",
    newCount: "추가",
    alreadyOwnedCount: "이미 보유",
    droppedCount: "잘못된 항목 제외",
    duplicateCount: "중복 항목 제외",
    newItemsLabel: "추가될 저장소",
    noNewItems: "이 팩의 저장소는 모두 이미 라이브러리에 있습니다.",
    confirmImport: "가져오기 확인",
    importing: "가져오는 중…",
    errors: {
      too_large: "이 팩은 2 MiB 제한을 넘어 가져올 수 없습니다.",
      invalid_json: "유효한 JSON이 아닙니다.",
      unsupported_schema: "이 팩은 지원하지 않는 형식 버전입니다.",
      empty_items: "가져올 수 있는 저장소가 없습니다.",
      invalid_structure: "이 팩의 구조가 올바르지 않습니다.",
    },
  },
};

/** Unknown locales fall back to English. */
export function resolvePackLocale(locale: string | undefined): PackDialogLocale {
  if (locale && (PACK_LOCALES as readonly string[]).includes(locale)) {
    return locale as PackDialogLocale;
  }
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Safe building blocks                                                       */
/* -------------------------------------------------------------------------- */

const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
];

const INVISIBLE_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

const INVISIBLE_CHARS_TEST =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

/** Whether a string is a usable `owner/repo`. */
export function isValidPackFullName(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 140) return false;
  if (value !== value.trim()) return false;
  if (INVISIBLE_CHARS_TEST.test(value)) return false;
  const slash = value.indexOf("/");
  if (slash <= 0 || slash !== value.lastIndexOf("/")) return false;
  const owner = value.slice(0, slash);
  const repo = value.slice(slash + 1);
  if (!OWNER_PATTERN.test(owner)) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  if (repo === "." || repo === ".." || repo.includes("..")) return false;
  return true;
}

/** Masks credential shapes and drops invisible characters. */
export function sanitizePackText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = value;
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "[REDACTED]");
  text = text.replace(INVISIBLE_CHARS, "");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length === 0) return "";
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  return `${chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd()}…`;
}

/** A GitHub-shaped login, or nothing. */
function sanitizeHandle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = sanitizePackText(value, 39);
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]*)$/.test(text) ? text : undefined;
}

/** UTF-8 size of a string, without allocating the buffer twice. */
export function packByteLength(text: string): number {
  if (text.length > PACK_MAX_BYTES) return text.length;
  return new TextEncoder().encode(text).length;
}

/** Whether a payload is over the 2 MiB limit. */
export function isPackTooLarge(text: string): boolean {
  return packByteLength(text) > PACK_MAX_BYTES;
}

function escapeMarkdownInline(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\*`[\]_~|])/g, "\\$1")
    .replace(/^(\s*)(#{1,6}\s)/gm, "$1\\$2")
    .replace(/^(\s*)([-+*]\s)/gm, "$1\\$2")
    .replace(/^(\s*)(\d+)([.)])/gm, "$1$2\\$3")
    .replace(/^(\s*)>/gm, "$1\\>")
    .replace(/\\\[REDACTED\\\]/g, "[REDACTED]");
}

function neutralizeSchemes(text: string): string {
  return text.replace(/\b(javascript|data|vbscript|file):/gi, "$1&#58;");
}

function safeItem(raw: PackRepoItem): PackRepoItem | null {
  if (!raw || !isValidPackFullName(raw.fullName)) return null;
  const item: PackRepoItem = { fullName: raw.fullName };
  const description = sanitizePackText(raw.description, 300);
  if (description) item.description = description;
  const language = sanitizePackText(raw.language, 50);
  if (language) item.language = language;
  const pitch = sanitizePackText(raw.curatorPitch, 280);
  if (pitch) item.curatorPitch = pitch;
  if (Array.isArray(raw.topics)) {
    const seen = new Set<string>();
    const topics: string[] = [];
    for (const topic of raw.topics) {
      if (topics.length >= 10) break;
      const text = sanitizePackText(topic, 50);
      if (!text) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      topics.push(text);
    }
    if (topics.length > 0) item.topics = topics;
  }
  return item;
}

/** De-duplicates and caps the exported repositories. */
export function normalizePackItems(items: readonly PackRepoItem[]): PackRepoItem[] {
  const out: PackRepoItem[] = [];
  const seen = new Set<string>();
  for (const raw of items ?? []) {
    const item = safeItem(raw);
    if (!item) continue;
    const key = item.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (out.length >= PACK_MAX_ITEMS) break;
    out.push(item);
  }
  return out;
}

/** How many distinct, valid repositories were offered, before the cap. */
export function countPackItems(items: readonly PackRepoItem[]): number {
  const seen = new Set<string>();
  for (const item of items ?? []) {
    if (isValidPackFullName(item?.fullName)) seen.add(item.fullName.toLowerCase());
  }
  return seen.size;
}

/** The canonical JSON form: two-space indent, one trailing newline. */
export function serializePackJson(bundle: PackPreviewSuccess["bundle"]): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/** The Markdown form: a title, a summary, a curator line and one entry per repo. */
export function serializePackMarkdown(bundle: PackPreviewSuccess["bundle"]): string {
  const lines: string[] = [];
  lines.push(`# ${neutralizeSchemes(escapeMarkdownInline(bundle.title))}`);
  lines.push("");
  if (bundle.summary) {
    lines.push(neutralizeSchemes(escapeMarkdownInline(bundle.summary)));
    lines.push("");
  }
  const meta: string[] = [];
  if (bundle.curatorHandle) meta.push(`Curated by @${escapeMarkdownInline(bundle.curatorHandle)}`);
  meta.push(`${bundle.items.length} ${bundle.items.length === 1 ? "repository" : "repositories"}`);
  meta.push(bundle.createdAt.slice(0, 10));
  lines.push(meta.join(" · "));
  lines.push("");
  for (const item of bundle.items) {
    lines.push(
      `- [${escapeMarkdownInline(item.fullName)}](https://github.com/${item.fullName})${
        item.description ? ` - ${neutralizeSchemes(escapeMarkdownInline(item.description))}` : ""
      }`,
    );
    if (item.curatorPitch) {
      lines.push(`  > ${neutralizeSchemes(escapeMarkdownInline(item.curatorPitch))}`);
    }
    if (item.topics && item.topics.length > 0) {
      lines.push(`  Topics: ${item.topics.map((topic) => escapeMarkdownInline(topic)).join(", ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** A file-system friendly slug for the downloaded pack. */
export function packFilename(title: string, format: PackExportFormat): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "collection";
  return format === "json" ? `${slug}.asterism-pack.json` : `${slug}.md`;
}

/* -------------------------------------------------------------------------- */
/* Default builder (used when the caller does not pass `onBuildExport`)      */
/* -------------------------------------------------------------------------- */

export interface PackBuildOptions {
  title: string;
  summary: string;
  includeCuratorHandle: boolean;
  format: PackExportFormat;
}

export interface PackBuildContext extends PackBuildOptions {
  curatorHandle?: string;
  items: readonly PackRepoItem[];
  createdAt: string;
}

/** Builds the shareable document from the current options. */
export function buildPackBundle(context: PackBuildContext): PackPreviewSuccess["bundle"] {
  const title = sanitizePackText(context.title, MAX_TITLE_LENGTH) || "Untitled Collection";
  const summary = sanitizePackText(context.summary, MAX_SUMMARY_LENGTH);
  const handle = sanitizeHandle(context.curatorHandle);
  const includeHandle = context.includeCuratorHandle !== false;
  return {
    schema: PACK_SCHEMA,
    title,
    ...(summary ? { summary } : {}),
    ...(includeHandle && handle ? { curatorHandle: handle } : {}),
    createdAt: context.createdAt,
    items: normalizePackItems(context.items),
  };
}

/** Serializes a bundle with the requested format. */
export function renderPackExport(context: PackBuildContext): string {
  const bundle = buildPackBundle(context);
  return context.format === "markdown" ? serializePackMarkdown(bundle) : serializePackJson(bundle);
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

type CopyStatus = "idle" | "copied" | "failed";

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsText(file);
  });
}

export function CollectionPackDialog({
  open,
  initialTab = "export",
  defaultTitle = "",
  curatorHandle,
  exportItems,
  locale,
  onBuildExport,
  onPreviewImport,
  onConfirmImport,
  onClose,
}: CollectionPackDialogProps) {
  const packLocale = resolvePackLocale(locale);
  const strings = PACK_STRINGS[packLocale];
  const [tab, setTab] = useState<PackDialogTab>(initialTab);
  const [title, setTitle] = useState(defaultTitle);
  const [summary, setSummary] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [format, setFormat] = useState<PackExportFormat>("json");
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");
  const [rawImport, setRawImport] = useState("");
  const [localError, setLocalError] = useState<PackPreviewFailure | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Partial<Record<PackDialogTab, HTMLButtonElement | null>>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // A reopened dialog starts from the requested tab and a clean form.
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setTitle(defaultTitle);
    setSummary("");
    setAnonymous(false);
    setFormat("json");
    setCopyStatus("idle");
    setRawImport("");
    setLocalError(null);
    setImporting(false);
  }, [open, initialTab, defaultTitle]);

  useEffect(() => {
    if (copyStatus === "idle") return;
    const timer = window.setTimeout(() => setCopyStatus("idle"), 4000);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  const panelRef = useDialogFocus<HTMLDivElement>(open);

  const createdAt = useMemo(() => new Date().toISOString(), []);

  const exportOptions: PackBuildOptions = useMemo(
    () => ({
      title,
      summary,
      includeCuratorHandle: !anonymous,
      format,
    }),
    [title, summary, anonymous, format],
  );

  const exportText = useMemo(() => {
    if (onBuildExport) {
      try {
        return onBuildExport(exportOptions);
      } catch {
        return "";
      }
    }
    return renderPackExport({
      ...exportOptions,
      curatorHandle,
      items: exportItems,
      createdAt,
    });
  }, [onBuildExport, exportOptions, curatorHandle, exportItems, createdAt]);

  const items = useMemo(() => exportItems ?? [], [exportItems]);
  const isEmpty = items.length === 0;
  const limitNotice = useMemo(() => {
    const total = countPackItems(items);
    if (total <= PACK_MAX_ITEMS) return null;
    return strings.exportLimit
      .replace("{exported}", PACK_MAX_ITEMS.toLocaleString(packLocale))
      .replace("{total}", total.toLocaleString(packLocale));
  }, [items, packLocale, strings.exportLimit]);

  const preview: PackPreviewResult | null = useMemo(() => {
    const text = rawImport.trim();
    if (!text) return null;
    if (isPackTooLarge(text)) {
      return { ok: false, code: "too_large", message: strings.errors.too_large };
    }
    try {
      const result = onPreviewImport(text);
      return result && typeof result === "object" ? result : null;
    } catch {
      return { ok: false, code: "invalid_structure", message: strings.errors.invalid_structure };
    }
  }, [rawImport, onPreviewImport, strings.errors.invalid_structure, strings.errors.too_large]);

  const failure = localError ?? (preview && !preview.ok ? preview : null);
  const success = preview && preview.ok ? preview : null;
  const canConfirm = Boolean(success && success.stats.newCount > 0) && !importing;

  const switchTab = useCallback((next: PackDialogTab) => {
    setTab(next);
    tabRefs.current[next]?.focus();
  }, []);

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      switchTab(tab === "export" ? "import" : "export");
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      switchTab(tab === "export" ? "import" : "export");
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      switchTab("export");
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      switchTab("import");
    }
  };

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const copyExport = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      if (mountedRef.current) setCopyStatus("copied");
    } catch {
      if (mountedRef.current) setCopyStatus("failed");
    }
  };

  const downloadExport = () => {
    downloadTextFile({
      filename: packFilename(title, format),
      content: exportText,
      mimeType: format === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8",
    });
  };

  const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > PACK_MAX_BYTES) {
      setLocalError({ ok: false, code: "too_large", message: strings.errors.too_large });
      return;
    }
    let text: string;
    try {
      text = await readFileText(file);
    } catch {
      setLocalError({ ok: false, code: "invalid_structure", message: strings.fileReadFailed });
      return;
    }
    if (!mountedRef.current) return;
    if (isPackTooLarge(text)) {
      setLocalError({ ok: false, code: "too_large", message: strings.errors.too_large });
      return;
    }
    setLocalError(null);
    setRawImport(text);
  };

  const confirmImport = async () => {
    if (!success || success.stats.newCount <= 0 || importing) return;
    setImporting(true);
    try {
      await onConfirmImport(success);
    } finally {
      if (mountedRef.current) setImporting(false);
    }
  };

  if (!open) return null;

  const tabListId = "collection-pack-tablist";
  const exportPanelId = "collection-pack-panel-export";
  const importPanelId = "collection-pack-panel-import";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={strings.title}
        data-testid="collection-pack-dialog"
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
        className="dialog-surface relative flex max-h-full w-full max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2 className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {strings.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={strings.close}
            title={strings.close}
          >
            <X size={15} />
          </button>
        </div>

        <div
          role="tablist"
          id={tabListId}
          aria-label={strings.title}
          onKeyDown={onTabKeyDown}
          className="flex shrink-0 gap-1 border-0 border-b border-solid border-[var(--divider)] px-3 py-2 sm:px-5"
        >
          {(["export", "import"] as const).map((id) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                type="button"
                role="tab"
                id={`collection-pack-tab-${id}`}
                aria-selected={selected}
                aria-controls={id === "export" ? exportPanelId : importPanelId}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(id)}
                className="btn-ghost h-8 px-3 text-[12.5px] font-medium"
                style={{
                  borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                  color: selected ? "var(--ink)" : undefined,
                }}
              >
                {id === "export" ? strings.exportTab : strings.importTab}
              </button>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <div
            role="tabpanel"
            id={exportPanelId}
            aria-labelledby="collection-pack-tab-export"
            hidden={tab !== "export"}
            style={tab === "export" ? undefined : { display: "none" }}
            className="flex flex-col gap-4"
          >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="collection-pack-title"
                  className="text-[12.5px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {strings.titleLabel}
                </label>
                <input
                  id="collection-pack-title"
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={strings.titlePlaceholder}
                  className="field-input w-full text-[13px]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="collection-pack-summary"
                  className="text-[12.5px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {strings.summaryLabel}
                </label>
                <textarea
                  id="collection-pack-summary"
                  value={summary}
                  onChange={(event) => setSummary(event.target.value)}
                  placeholder={strings.summaryPlaceholder}
                  rows={3}
                  className="field-input w-full resize-y text-[13px]"
                />
              </div>

              <div className="flex items-start gap-2.5">
                <input
                  id="collection-pack-anonymous"
                  type="checkbox"
                  checked={anonymous}
                  onChange={(event) => setAnonymous(event.target.checked)}
                  className="mt-0.5"
                  style={{ accentColor: "var(--accent)" }}
                  aria-describedby="collection-pack-anonymous-hint"
                />
                <span className="min-w-0">
                  <label
                    htmlFor="collection-pack-anonymous"
                    className="block text-[13px] font-medium"
                    style={{ color: "var(--ink)" }}
                  >
                    {strings.anonymous}
                  </label>
                  <span
                    id="collection-pack-anonymous-hint"
                    className="block text-[11.5px] leading-[1.5]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {strings.anonymousHint}
                  </span>
                </span>
              </div>

              <fieldset className="m-0 border-0 p-0">
                <legend
                  id="collection-pack-format-label"
                  className="mb-2 text-[12.5px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {strings.formatLabel}
                </legend>
                <div
                  role="radiogroup"
                  aria-labelledby="collection-pack-format-label"
                  className="flex flex-wrap gap-2"
                >
                  {(["json", "markdown"] as const).map((id) => {
                    const selected = format === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setFormat(id)}
                        className="btn-secondary h-8 px-3 text-[12.5px]"
                        style={{
                          borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                          color: selected ? "var(--ink)" : undefined,
                        }}
                      >
                        {id === "json" ? strings.formatJson : strings.formatMarkdown}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {limitNotice ? (
                <p
                  id="collection-pack-export-limit"
                  data-testid="collection-pack-export-limit"
                  className="m-0 flex items-start gap-2 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-2.5 text-[12.5px] leading-[1.5]"
                  style={{ background: "var(--surface-subtle)", color: "var(--ink-secondary)" }}
                >
                  <Info size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 tabular">{limitNotice}</span>
                </p>
              ) : null}

              {isEmpty ? (
                <p
                  className="m-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-3 text-[12.5px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {strings.emptyExport}
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <span
                    className="text-[12.5px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    {strings.previewLabel}
                  </span>
                  <pre
                    role="region"
                    aria-label={strings.previewLabel}
                    tabIndex={0}
                    data-testid="collection-pack-export-preview"
                    className="m-0 max-w-full overflow-x-auto rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3 text-[12px] leading-[1.6]"
                    style={{ background: "var(--surface-subtle)", color: "var(--ink)" }}
                  >
                    <code className="font-mono-code">{exportText}</code>
                  </pre>
                </div>
              )}
          </div>
          <div
            role="tabpanel"
            id={importPanelId}
            aria-labelledby="collection-pack-tab-import"
            hidden={tab !== "import"}
            style={tab === "import" ? undefined : { display: "none" }}
            className="flex flex-col gap-4"
          >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="collection-pack-import-input"
                  className="text-[12.5px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {strings.pasteLabel}
                </label>
                <textarea
                  id="collection-pack-import-input"
                  value={rawImport}
                  onChange={(event) => {
                    setLocalError(null);
                    setRawImport(event.target.value);
                  }}
                  placeholder={strings.pastePlaceholder}
                  rows={5}
                  spellCheck={false}
                  className="field-input w-full resize-y font-mono-code text-[13px]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    id="collection-pack-import-file"
                    type="file"
                    accept=".json,application/json"
                    onChange={(event) => void onFileChange(event)}
                    className="sr-only"
                  />
                  <label
                    htmlFor="collection-pack-import-file"
                    className="btn-secondary h-8 px-3 text-[12.5px]"
                  >
                    <Paperclip size={13} aria-hidden="true" />
                    {strings.fileLabel}
                  </label>
                </div>
              </div>

              {failure ? (
                <div
                  role="alert"
                  data-testid="collection-pack-import-error"
                  className="flex items-start gap-2 rounded-[var(--radius-md)] border border-solid px-3 py-2.5 text-[12.5px]"
                  style={{
                    borderColor: "var(--status-danger)",
                    background: "var(--status-danger-soft)",
                    color: "var(--status-danger)",
                  }}
                >
                  <Warning size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words">
                    {strings.errors[failure.code] ?? failure.message}
                  </span>
                </div>
              ) : null}

              {success ? (
                <div className="flex flex-col gap-3">
                  <div
                    role="group"
                    aria-label={strings.statsLabel}
                    className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                  >
                    {(
                      [
                        [strings.newCount, success.stats.newCount],
                        [strings.alreadyOwnedCount, success.stats.alreadyOwnedCount],
                        [strings.droppedCount, success.stats.droppedInvalidCount],
                        [strings.duplicateCount, success.stats.duplicateCount],
                      ] as const
                    ).map(([label, value]) => (
                      <div
                        key={label}
                        className="rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-2.5 py-2"
                        style={{ background: "var(--surface-subtle)" }}
                      >
                        <span className="block text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                          {label}
                        </span>
                        <span
                          className="block text-[15px] font-semibold tabular"
                          style={{ color: "var(--ink)" }}
                        >
                          {value}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span
                      className="text-[12.5px] font-medium"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      {strings.newItemsLabel}
                    </span>
                    {success.newItems.length === 0 ? (
                      <p className="m-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                        {strings.noNewItems}
                      </p>
                    ) : (
                      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                        {success.newItems.map((item) => (
                          <li
                            key={item.fullName}
                            title={item.fullName}
                            className="min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-2.5 py-2"
                            style={{ background: "var(--surface-subtle)" }}
                          >
                            <span
                              className="block truncate text-[12.5px] font-medium"
                              style={{ color: "var(--ink)" }}
                            >
                              {item.fullName}
                            </span>
                            {item.description ? (
                              <span
                                className="block truncate text-[11.5px]"
                                style={{ color: "var(--ink-muted)" }}
                              >
                                {item.description}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ) : null}
          </div>
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-3 pt-3 sm:px-6">
          {tab === "export" ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => void copyExport()}
                disabled={isEmpty}
                aria-describedby={limitNotice ? "collection-pack-export-limit" : undefined}
                className={`btn-secondary ${ACTION_CLASS}`}
              >
                {copyStatus === "copied" ? (
                  <Check size={15} weight="bold" aria-hidden="true" />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                {strings.copy}
              </button>
              <button
                type="button"
                onClick={downloadExport}
                disabled={isEmpty}
                aria-describedby={limitNotice ? "collection-pack-export-limit" : undefined}
                className={`btn-primary ${ACTION_CLASS}`}
              >
                <DownloadSimple size={15} aria-hidden="true" />
                {strings.download}
              </button>
              <p
                role="status"
                aria-live="polite"
                className="m-0 min-h-[18px] text-[12px] leading-[1.5] sm:ml-auto sm:self-center"
                style={{
                  color: copyStatus === "failed" ? "var(--status-danger)" : "var(--ink-muted)",
                }}
              >
                {copyStatus === "copied"
                  ? strings.copied
                  : copyStatus === "failed"
                    ? strings.copyFailed
                    : ""}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => void confirmImport()}
                disabled={!canConfirm}
                className={`btn-primary ${ACTION_CLASS} sm:ml-auto`}
              >
                {importing ? strings.importing : strings.confirmImport}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default CollectionPackDialog;
