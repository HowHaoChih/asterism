/**
 * Follow pack studio dialog: export the GitHub tastemakers you follow as a
 * shareable `asterism.followpack.v1` bundle, and import somebody else's.
 *
 * The component is deliberately self contained: it declares the same public
 * shapes as the core engine (`packages/core/src/followPack.ts`) but never
 * imports it. A host component wires the two together. Nothing here reaches
 * the network and nothing is rendered as markup: every preview is plain text
 * inside a code element.
 *
 * Three export formats are offered, because a follow pack has three readers:
 * JSON for machines, OPML 2.0 for feed readers, Markdown for a README.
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

/** One tastemaker inside a pack. Only these fields are ever shared. */
export interface FollowPackCuratorView {
  login: string;
  displayName?: string;
  focusAreas?: string[];
  pitch?: string;
}

/** What an import tells the reader before anything is written. */
export interface FollowPackPreviewSuccess {
  ok: true;
  pack: {
    schema: "asterism.followpack.v1";
    title: string;
    summary?: string;
    authorHandle?: string;
    createdAt: string;
    curators: FollowPackCuratorView[];
  };
  stats: {
    totalValid: number;
    newCount: number;
    alreadyFollowingCount: number;
    droppedInvalidCount: number;
    duplicateCount: number;
    /** People the reader exempted. Shown only when there are some. */
    excludedCount?: number;
  };
  newCurators: FollowPackCuratorView[];
  alreadyFollowing: FollowPackCuratorView[];
}

/** Why an import was refused. */
export interface FollowPackPreviewFailure {
  ok: false;
  code: "too_large" | "invalid_json" | "unsupported_schema" | "empty_curators" | "invalid_structure";
  message: string;
}

export type FollowPackPreviewResult = FollowPackPreviewSuccess | FollowPackPreviewFailure;

export type FollowPackDialogLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export type FollowPackDialogTab = "export" | "import";

export type FollowPackExportFormat = "json" | "markdown" | "opml";

export interface FollowPackDialogProps {
  open: boolean;
  initialTab?: FollowPackDialogTab;
  defaultTitle?: string;
  authorHandle?: string;
  curators: readonly FollowPackCuratorView[];
  locale?: string;
  onBuildExport?: (options: {
    title: string;
    summary: string;
    includeAuthorHandle: boolean;
    format: FollowPackExportFormat;
  }) => string;
  onPreviewImport: (rawJson: string) => FollowPackPreviewResult;
  onConfirmImport: (preview: FollowPackPreviewSuccess) => void | Promise<void>;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Limits                                                                     */
/* -------------------------------------------------------------------------- */

/** The schema this dialog writes and reads. */
export const FOLLOW_PACK_SCHEMA = "asterism.followpack.v1";

/** Largest accepted payload: 2 MiB, the same cap the core engine uses. */
export const FOLLOW_PACK_MAX_BYTES = 2 * 1024 * 1024;

/** Largest number of tastemakers one pack may carry. */
export const FOLLOW_PACK_MAX_CURATORS = 500;

const MAX_TITLE_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 500;
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_PITCH_LENGTH = 240;
const MAX_FOCUS_AREAS = 8;
const MAX_FOCUS_AREA_LENGTH = 40;
const MAX_HANDLE_LENGTH = 39;

export const FOLLOW_PACK_LOCALES: readonly FollowPackDialogLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

/* -------------------------------------------------------------------------- */
/* Localised copy                                                             */
/* -------------------------------------------------------------------------- */

export interface FollowPackDialogStrings {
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
  formatOpml: string;
  previewLabel: string;
  curatorCount: string;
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
  alreadyFollowingCount: string;
  droppedCount: string;
  duplicateCount: string;
  /** Dismissed or removed people a pack does not bring back. */
  excludedCount: string;
  noneLeft: string;
  newCuratorsLabel: string;
  noNewCurators: string;
  confirmImport: string;
  importing: string;
  errors: Record<FollowPackPreviewFailure["code"], string>;
}

export const FOLLOW_PACK_STRINGS: Record<FollowPackDialogLocale, FollowPackDialogStrings> = {
  "zh-TW": {
    title: "開源伯樂包工作室",
    close: "關閉開源伯樂包工作室",
    exportTab: "匯出",
    importTab: "匯入",
    titleLabel: "伯樂包標題",
    titlePlaceholder: "例：我信服的 GitHub 伯樂",
    summaryLabel: "伯樂包簡介",
    summaryPlaceholder: "用一兩句話說明這份伯樂包在追蹤誰。",
    anonymous: "匿名匯出",
    anonymousHint: "匿名後不會在伯樂包內留下你的 GitHub 帳號。",
    formatLabel: "輸出格式",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    formatOpml: "OPML",
    previewLabel: "伯樂包預覽",
    curatorCount: "這份伯樂包有 {count} 位伯樂",
    copy: "複製伯樂包",
    copied: "已複製到剪貼簿",
    copyFailed: "複製失敗，請允許使用剪貼簿。",
    download: "下載伯樂包",
    emptyExport: "尚未追蹤任何伯樂，先追蹤幾位再匯出。",
    exportLimit: "每份伯樂包有數量上限：本次匯出前 {exported} 位，總計 {total} 位。",
    pasteLabel: "貼上伯樂包 JSON",
    pastePlaceholder: "把別人分享的 asterism.followpack.v1 JSON 貼在這裡。",
    fileLabel: "選擇 .json 檔案",
    fileTooLarge: "檔案超過 2 MiB 上限，請改用較小的伯樂包。",
    fileReadFailed: "讀取檔案失敗，請再試一次。",
    statsLabel: "匯入差異預覽",
    newCount: "將新增",
    alreadyFollowingCount: "已追蹤",
    droppedCount: "略過無效",
    duplicateCount: "略過重複",
    excludedCount: "已豁免",
    noneLeft: "沒有可新增的伯樂：其餘的人已在追蹤，或已被你豁免。",
    newCuratorsLabel: "將新增的伯樂",
    noNewCurators: "這份伯樂包的伯樂都已經在你的追蹤名單裡了。",
    confirmImport: "確認匯入",
    importing: "匯入中…",
    errors: {
      too_large: "這份伯樂包超過 2 MiB 上限，無法匯入。",
      invalid_json: "這不是有效的 JSON 內容。",
      unsupported_schema: "這份伯樂包使用了不支援的格式版本。",
      empty_curators: "這份伯樂包沒有可匯入的伯樂。",
      invalid_structure: "這份伯樂包的內容結構不正確。",
    },
  },
  "zh-CN": {
    title: "开源伯乐包工作室",
    close: "关闭开源伯乐包工作室",
    exportTab: "导出",
    importTab: "导入",
    titleLabel: "伯乐包标题",
    titlePlaceholder: "例：我信服的 GitHub 伯乐",
    summaryLabel: "伯乐包简介",
    summaryPlaceholder: "用一两句话说明这份伯乐包在关注谁。",
    anonymous: "匿名导出",
    anonymousHint: "匿名后不会在伯乐包里留下你的 GitHub 账号。",
    formatLabel: "输出格式",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    formatOpml: "OPML",
    previewLabel: "伯乐包预览",
    curatorCount: "这份伯乐包有 {count} 位伯乐",
    copy: "复制伯乐包",
    copied: "已复制到剪贴板",
    copyFailed: "复制失败，请允许使用剪贴板。",
    download: "下载伯乐包",
    emptyExport: "还没有关注任何伯乐，先关注几位再导出。",
    exportLimit: "每份伯乐包有数量上限：本次导出前 {exported} 个，总计 {total} 个。",
    pasteLabel: "粘贴伯乐包 JSON",
    pastePlaceholder: "把别人分享的 asterism.followpack.v1 JSON 粘贴在这里。",
    fileLabel: "选择 .json 文件",
    fileTooLarge: "文件超过 2 MiB 上限，请改用更小的伯乐包。",
    fileReadFailed: "读取文件失败，请再试一次。",
    statsLabel: "导入差异预览",
    newCount: "将新增",
    alreadyFollowingCount: "已关注",
    droppedCount: "跳过无效",
    duplicateCount: "跳过重复",
    excludedCount: "已豁免",
    noneLeft: "没有可新增的伯乐：其余的人已在关注，或已被你豁免。",
    newCuratorsLabel: "将新增的伯乐",
    noNewCurators: "这个伯乐包的伯乐都已经在你的关注名单里了。",
    confirmImport: "确认导入",
    importing: "导入中…",
    errors: {
      too_large: "这份伯乐包超过 2 MiB 上限，无法导入。",
      invalid_json: "这不是有效的 JSON 内容。",
      unsupported_schema: "这份伯乐包使用了不支持的格式版本。",
      empty_curators: "这份伯乐包没有可导入的伯乐。",
      invalid_structure: "这份伯乐包的内容结构不正确。",
    },
  },
  en: {
    title: "Follow pack studio",
    close: "Close follow pack studio",
    exportTab: "Export",
    importTab: "Import",
    titleLabel: "Follow pack title",
    titlePlaceholder: "e.g. The GitHub tastemakers I trust",
    summaryLabel: "Follow pack summary",
    summaryPlaceholder: "One or two sentences about who this pack follows.",
    anonymous: "Publish anonymously",
    anonymousHint: "An anonymous pack carries no GitHub handle.",
    formatLabel: "Output format",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    formatOpml: "OPML",
    previewLabel: "Follow pack preview",
    curatorCount: "This pack carries {count} tastemakers",
    copy: "Copy pack",
    copied: "Copied to the clipboard",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
    download: "Download pack",
    emptyExport: "No tastemaker selected yet. Follow a few before exporting.",
    exportLimit:
      "A follow pack has a size limit: this one exports the first {exported} of {total} tastemakers.",
    pasteLabel: "Paste a follow pack JSON",
    pastePlaceholder: "Paste somebody else's asterism.followpack.v1 JSON here.",
    fileLabel: "Choose a .json file",
    fileTooLarge: "The file is larger than the 2 MiB limit. Try a smaller pack.",
    fileReadFailed: "The file could not be read. Try again.",
    statsLabel: "Import difference",
    newCount: "New",
    alreadyFollowingCount: "Already following",
    droppedCount: "Skipped invalid",
    duplicateCount: "Skipped duplicate",
    excludedCount: "Exempted by you",
    noneLeft: "Nobody to add: everyone here is followed already or exempted by you.",
    newCuratorsLabel: "Tastemakers to be added",
    noNewCurators: "Every tastemaker in this pack is already on your following list.",
    confirmImport: "Confirm import",
    importing: "Importing…",
    errors: {
      too_large: "This follow pack is larger than the 2 MiB limit and cannot be imported.",
      invalid_json: "That is not valid JSON.",
      unsupported_schema: "This follow pack uses an unsupported format version.",
      empty_curators: "This follow pack carries no tastemaker to import.",
      invalid_structure: "This follow pack has an invalid structure.",
    },
  },
  ja: {
    title: "フォローパック工房",
    close: "フォローパック工房を閉じる",
    exportTab: "エクスポート",
    importTab: "インポート",
    titleLabel: "パックのタイトル",
    titlePlaceholder: "例：信頼している GitHub の tastemaker",
    summaryLabel: "パックの概要",
    summaryPlaceholder: "このパックが誰をフォローしているか 1〜2 文で説明してください。",
    anonymous: "匿名で公開する",
    anonymousHint: "匿名のパックには GitHub ユーザー名が入りません。",
    formatLabel: "出力形式",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    formatOpml: "OPML",
    previewLabel: "パックのプレビュー",
    curatorCount: "このパックには {count} 人の tastemaker が含まれます",
    copy: "パックをコピー",
    copied: "クリップボードにコピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください。",
    download: "パックをダウンロード",
    emptyExport: "まだ tastemaker をフォローしていません。何人かフォローしてから出力してください。",
    exportLimit: "パックには件数の上限があります。全 {total} 件のうち先頭の {exported} 件を出力します。",
    pasteLabel: "パックの JSON を貼り付け",
    pastePlaceholder: "他の人が共有した asterism.followpack.v1 JSON をここに貼り付けます。",
    fileLabel: ".json ファイルを選ぶ",
    fileTooLarge: "ファイルが 2 MiB の上限を超えています。更に小さいパックをお試しください。",
    fileReadFailed: "ファイルを読み込めませんでした。もう一度お試しください。",
    statsLabel: "インポート差分",
    newCount: "新規",
    alreadyFollowingCount: "フォロー済み",
    droppedCount: "無効をスキップ",
    duplicateCount: "重複をスキップ",
    excludedCount: "除外済み",
    noneLeft: "追加できる人はいません。全員がフォロー済みか、除外済みです。",
    newCuratorsLabel: "追加される tastemaker",
    noNewCurators: "このパックの tastemaker は既にすべてフォローしています。",
    confirmImport: "インポートを確定",
    importing: "インポート中…",
    errors: {
      too_large: "このパックは 2 MiB の上限を超えるためインポートできません。",
      invalid_json: "有効な JSON ではありません。",
      unsupported_schema: "このパックは未対応の形式バージョンです。",
      empty_curators: "このパックにインポートできる tastemaker はありません。",
      invalid_structure: "このパックの構造が不正です。",
    },
  },
  ko: {
    title: "팔로우 팩 스튜디오",
    close: "팔로우 팩 스튜디오 닫기",
    exportTab: "내보내기",
    importTab: "가져오기",
    titleLabel: "팩 제목",
    titlePlaceholder: "예: 내가 신뢰하는 GitHub 테이스트메이커",
    summaryLabel: "팩 소개",
    summaryPlaceholder: "이 팩이 누구를 팔로우하는지 한두 문장으로 적어 주세요.",
    anonymous: "익명으로 공개",
    anonymousHint: "익명 팩에는 GitHub 계정이 담기지 않습니다.",
    formatLabel: "출력 형식",
    formatJson: "JSON",
    formatMarkdown: "Markdown",
    formatOpml: "OPML",
    previewLabel: "팩 미리보기",
    curatorCount: "이 팩에는 테이스트메이커 {count}명이 담겨 있습니다",
    copy: "팩 복사",
    copied: "클립보드에 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요.",
    download: "팩 다운로드",
    emptyExport: "아직 팔로우한 테이스트메이커가 없습니다. 몇 명 팔로우한 뒤 내보내세요.",
    exportLimit: "팩에 담을 수 있는 수에는 제한이 있습니다. 전체 {total}개 중 처음 {exported}개를 내보냅니다.",
    pasteLabel: "팩 JSON 붙여넣기",
    pastePlaceholder: "다른 사람이 공유한 asterism.followpack.v1 JSON을 붙여넣으세요.",
    fileLabel: ".json 파일 선택",
    fileTooLarge: "파일이 2 MiB 제한을 넘었습니다. 더 작은 팩을 사용해 주세요.",
    fileReadFailed: "파일을 읽지 못했습니다. 다시 시도해 주세요.",
    statsLabel: "가져오기 차이",
    newCount: "추가",
    alreadyFollowingCount: "이미 팔로우",
    droppedCount: "잘못된 항목 제외",
    duplicateCount: "중복 항목 제외",
    excludedCount: "제외한 사람",
    noneLeft: "추가할 사람이 없습니다. 모두 이미 팔로우 중이거나 제외한 사람입니다.",
    newCuratorsLabel: "추가될 테이스트메이커",
    noNewCurators: "이 팩의 테이스트메이커는 모두 이미 팔로우하고 있습니다.",
    confirmImport: "가져오기 확인",
    importing: "가져오는 중…",
    errors: {
      too_large: "이 팩은 2 MiB 제한을 넘어 가져올 수 없습니다.",
      invalid_json: "유효한 JSON이 아닙니다.",
      unsupported_schema: "이 팩은 지원하지 않는 형식 버전입니다.",
      empty_curators: "가져올 수 있는 테이스트메이커가 없습니다.",
      invalid_structure: "이 팩의 구조가 올바르지 않습니다.",
    },
  },
};

/** Unknown locales fall back to English. */
export function resolveFollowPackLocale(locale: string | undefined): FollowPackDialogLocale {
  if (locale && (FOLLOW_PACK_LOCALES as readonly string[]).includes(locale)) {
    return locale as FollowPackDialogLocale;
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
  /Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi,
];

const INVISIBLE_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

const INVISIBLE_CHARS_TEST =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/;

/** GitHub usernames: letters, digits and single hyphens, never leading or trailing. */
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/**
 * GitHub paths that are site features, never accounts. A pack carrying one of
 * them would build a link that lands on the site, not on a person.
 */
const RESERVED_LOGINS: ReadonlySet<string> = new Set([
  "about",
  "account",
  "admin",
  "api",
  "apps",
  "blog",
  "careers",
  "codespaces",
  "collections",
  "contact",
  "customer-stories",
  "dashboard",
  "developer",
  "discussions",
  "downloads",
  "enterprise",
  "events",
  "explore",
  "features",
  "gist",
  "help",
  "home",
  "issues",
  "jobs",
  "join",
  "login",
  "logout",
  "marketplace",
  "new",
  "news",
  "notifications",
  "open-source",
  "organizations",
  "orgs",
  "pages",
  "pricing",
  "pulls",
  "readme",
  "search",
  "security",
  "session",
  "sessions",
  "settings",
  "site",
  "sponsors",
  "stars",
  "team",
  "teams",
  "topics",
  "trending",
  "users",
  "watching",
]);

/** Whether a string is a usable GitHub login. */
export function isValidFollowPackLogin(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_HANDLE_LENGTH) return false;
  if (value !== value.trim()) return false;
  if (INVISIBLE_CHARS_TEST.test(value)) return false;
  if (value.includes("--")) return false;
  if (!LOGIN_PATTERN.test(value)) return false;
  return !RESERVED_LOGINS.has(value.toLowerCase());
}

/**
 * Turns any value into safe public text: credential shapes masked, invisible
 * characters dropped, newlines folded to spaces, length capped.
 */
export function sanitizeFollowPackText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = value;
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "[REDACTED]");
  text = text.replace(INVISIBLE_CHARS, "");
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, "[REDACTED]");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length === 0) return "";
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  return `${chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd()}…`;
}

/** De-duplicates and caps the exported tastemakers. */
export function normalizeFollowPackCurators(
  curators: readonly FollowPackCuratorView[],
): FollowPackCuratorView[] {
  const out: FollowPackCuratorView[] = [];
  const seen = new Set<string>();
  for (const raw of curators ?? []) {
    if (!raw || !isValidFollowPackLogin(raw.login)) continue;
    const curator: FollowPackCuratorView = { login: raw.login };
    const displayName = sanitizeFollowPackText(raw.displayName, MAX_DISPLAY_NAME_LENGTH);
    if (displayName) curator.displayName = displayName;
    const pitch = sanitizeFollowPackText(raw.pitch, MAX_PITCH_LENGTH);
    if (pitch) curator.pitch = pitch;
    if (Array.isArray(raw.focusAreas)) {
      const seenAreas = new Set<string>();
      const areas: string[] = [];
      for (const area of raw.focusAreas) {
        if (areas.length >= MAX_FOCUS_AREAS) break;
        const text = sanitizeFollowPackText(area, MAX_FOCUS_AREA_LENGTH);
        if (!text) continue;
        const key = text.toLowerCase();
        if (seenAreas.has(key)) continue;
        seenAreas.add(key);
        areas.push(text);
      }
      if (areas.length > 0) curator.focusAreas = areas;
    }
    const key = curator.login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (out.length >= FOLLOW_PACK_MAX_CURATORS) break;
    out.push(curator);
  }
  return out;
}

/** How many distinct, valid tastemakers were offered, before the cap. */
export function countFollowPackCurators(curators: readonly FollowPackCuratorView[]): number {
  const seen = new Set<string>();
  for (const curator of curators ?? []) {
    if (isValidFollowPackLogin(curator?.login)) seen.add(curator.login.toLowerCase());
  }
  return seen.size;
}

/** UTF-8 size of a string, without allocating the buffer twice. */
export function followPackByteLength(text: string): number {
  if (text.length > FOLLOW_PACK_MAX_BYTES) return text.length;
  return new TextEncoder().encode(text).length;
}

/** Whether a payload is over the 2 MiB limit. */
export function isFollowPackTooLarge(text: string): boolean {
  return followPackByteLength(text) > FOLLOW_PACK_MAX_BYTES;
}

/** Escapes text for a Markdown paragraph. */
function escapeMarkdownInline(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*[\]_~|])/g, "\\$1")
    .replace(/^(\s*)(#{1,6}\s)/gm, "$1\\$2")
    .replace(/^(\s*)([-+*]\s)/gm, "$1\\$2")
    .replace(/^(\s*)(\d+)([.)])/gm, "$1$2\\$3")
    .replace(/^(\s*)>/gm, "$1\\>")
    .replace(/\\\[REDACTED\\\]/g, "[REDACTED]");
}

/** Neutralizes a dangerous URL scheme so no link parser can pick it up. */
function neutralizeSchemes(text: string): string {
  return text.replace(/\b(javascript|data|vbscript|file):/gi, "$1&#58;");
}

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Text for element content and attribute values alike. */
function escapeXml(text: string): string {
  return text
    .replace(INVISIBLE_CHARS, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/[&<>"']/g, (char) => XML_ENTITIES[char] ?? char);
}

/** The public page of a tastemaker. Built from a validated login, never from input. */
function curatorUrl(login: string): string {
  return `https://github.com/${login}`;
}

/* -------------------------------------------------------------------------- */
/* The pack and its three serializations                                        */
/* -------------------------------------------------------------------------- */

/** The shareable document. */
export interface FollowPackDocument {
  schema: "asterism.followpack.v1";
  title: string;
  summary?: string;
  authorHandle?: string;
  createdAt: string;
  curators: FollowPackCuratorView[];
}

/** The canonical JSON form: two-space indent, one trailing newline. */
export function serializeFollowPackJson(pack: FollowPackDocument): string {
  return `${JSON.stringify(pack, null, 2)}\n`;
}

/**
 * The Markdown form: a title, a summary, an author line and one entry per
 * tastemaker. Ready to paste into a README or a Discussion.
 */
export function serializeFollowPackMarkdown(pack: FollowPackDocument): string {
  const lines: string[] = [];
  lines.push(`# ${neutralizeSchemes(escapeMarkdownInline(pack.title))}`);
  lines.push("");
  if (pack.summary) {
    lines.push(neutralizeSchemes(escapeMarkdownInline(pack.summary)));
    lines.push("");
  }
  const meta: string[] = [];
  if (pack.authorHandle) meta.push(`Shared by @${escapeMarkdownInline(pack.authorHandle)}`);
  meta.push(`${pack.curators.length} ${pack.curators.length === 1 ? "tastemaker" : "tastemakers"}`);
  meta.push(pack.createdAt.slice(0, 10));
  lines.push(meta.join(" · "));
  lines.push("");
  for (const curator of pack.curators) {
    const showName =
      curator.displayName && curator.displayName.toLowerCase() !== curator.login.toLowerCase();
    const label = showName
      ? `[${escapeMarkdownInline(curator.login)}](${curatorUrl(curator.login)}) (${neutralizeSchemes(
          escapeMarkdownInline(curator.displayName as string),
        )})`
      : `[${escapeMarkdownInline(curator.login)}](${curatorUrl(curator.login)})`;
    const pitch = curator.pitch
      ? ` - ${neutralizeSchemes(escapeMarkdownInline(curator.pitch))}`
      : "";
    lines.push(`- ${label}${pitch}`);
    if (curator.focusAreas && curator.focusAreas.length > 0) {
      const areas = curator.focusAreas
        .map((area) => neutralizeSchemes(escapeMarkdownInline(area)))
        .join(", ");
      lines.push(`  Focus: ${areas}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * OPML 2.0 with the public activity feed of every tastemaker, so the pack can
 * be subscribed to in any feed reader.
 */
export function serializeFollowPackOpml(pack: FollowPackDocument): string {
  const title = escapeXml(pack.title);
  const outlines = pack.curators.map((curator) => {
    const label = curator.displayName ? `${curator.displayName} (@${curator.login})` : curator.login;
    const text = escapeXml(label);
    const about = curator.pitch ? escapeXml(curator.pitch) : "";
    const home = curatorUrl(curator.login);
    return (
      `      <outline type="rss" text="${text}" title="${text}"` +
      `${about && ` description="${about}"`} xmlUrl="${home}.atom" htmlUrl="${home}"/>`
    );
  });
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${title}</title>`,
    `    <dateCreated>${escapeXml(pack.createdAt)}</dateCreated>`,
    "  </head>",
    "  <body>",
    `    <outline text="${title}" title="${title}">`,
    ...outlines,
    "    </outline>",
    "  </body>",
    "</opml>",
  ];
  return `${lines.join("\n")}\n`;
}

/* -------------------------------------------------------------------------- */
/* Default builder (used when the caller does not pass `onBuildExport`)      */
/* -------------------------------------------------------------------------- */

export interface FollowPackBuildOptions {
  title: string;
  summary: string;
  includeAuthorHandle: boolean;
  format: FollowPackExportFormat;
}

export interface FollowPackBuildContext extends FollowPackBuildOptions {
  authorHandle?: string;
  curators: readonly FollowPackCuratorView[];
  createdAt: string;
}

/** Builds the shareable document from the current options. */
export function buildFollowPackDocument(context: FollowPackBuildContext): FollowPackDocument {
  const title = sanitizeFollowPackText(context.title, MAX_TITLE_LENGTH) || "Untitled Follow Pack";
  const summary = sanitizeFollowPackText(context.summary, MAX_SUMMARY_LENGTH);
  const handle = context.authorHandle;
  const includeHandle = context.includeAuthorHandle === true;
  const pack: FollowPackDocument = {
    schema: FOLLOW_PACK_SCHEMA,
    title,
    ...(summary ? { summary } : {}),
    ...(includeHandle && isValidFollowPackLogin(handle) ? { authorHandle: handle } : {}),
    createdAt: context.createdAt,
    curators: normalizeFollowPackCurators(context.curators),
  };
  return pack;
}

/** Serializes a pack with the requested format. */
export function renderFollowPackExport(context: FollowPackBuildContext): string {
  const pack = buildFollowPackDocument(context);
  if (context.format === "markdown") return serializeFollowPackMarkdown(pack);
  if (context.format === "opml") return serializeFollowPackOpml(pack);
  return serializeFollowPackJson(pack);
}

/** A file-system friendly slug for the downloaded pack. */
export function followPackFilename(title: string, format: FollowPackExportFormat): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "follow-pack";
  if (format === "markdown") return `${slug}.md`;
  if (format === "opml") return `${slug}.opml`;
  return `${slug}.asterism-followpack.json`;
}

/** The MIME type of a downloaded pack. */
export function followPackMimeType(format: FollowPackExportFormat): string {
  if (format === "markdown") return "text/markdown;charset=utf-8";
  if (format === "opml") return "application/xml;charset=utf-8";
  return "application/json;charset=utf-8";
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

type CopyStatus = "idle" | "copied" | "failed";

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

const FORMAT_ORDER: readonly FollowPackExportFormat[] = ["json", "markdown", "opml"];

const TAB_ORDER: readonly FollowPackDialogTab[] = ["export", "import"];

function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsText(file);
  });
}

export function FollowPackDialog({
  open,
  initialTab = "export",
  defaultTitle = "",
  authorHandle,
  curators,
  locale,
  onBuildExport,
  onPreviewImport,
  onConfirmImport,
  onClose,
}: FollowPackDialogProps) {
  const packLocale = resolveFollowPackLocale(locale);
  const strings = FOLLOW_PACK_STRINGS[packLocale];
  const [tab, setTab] = useState<FollowPackDialogTab>(initialTab);
  const [title, setTitle] = useState(defaultTitle);
  const [summary, setSummary] = useState("");
  // A follow pack is anonymous unless the curator says otherwise.
  const [anonymous, setAnonymous] = useState(true);
  const [format, setFormat] = useState<FollowPackExportFormat>("json");
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle");
  const [rawImport, setRawImport] = useState("");
  const [localError, setLocalError] = useState<FollowPackPreviewFailure | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Partial<Record<FollowPackDialogTab, HTMLButtonElement | null>>>({});
  const formatRefs = useRef<Partial<Record<FollowPackExportFormat, HTMLButtonElement | null>>>({});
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
    setAnonymous(true);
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

  const exportOptions: FollowPackBuildOptions = useMemo(
    () => ({
      title,
      summary,
      includeAuthorHandle: !anonymous,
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
    return renderFollowPackExport({
      ...exportOptions,
      authorHandle,
      curators: curators ?? [],
      createdAt,
    });
  }, [onBuildExport, exportOptions, authorHandle, curators, createdAt]);

  const isEmpty = (curators ?? []).length === 0;
  const curatorCount = (curators ?? []).length;

  const limitNotice = useMemo(() => {
    const total = countFollowPackCurators(curators ?? []);
    if (total <= FOLLOW_PACK_MAX_CURATORS) return null;
    return strings.exportLimit
      .replace("{exported}", FOLLOW_PACK_MAX_CURATORS.toLocaleString(packLocale))
      .replace("{total}", total.toLocaleString(packLocale));
  }, [curators, packLocale, strings.exportLimit]);

  const preview: FollowPackPreviewResult | null = useMemo(() => {
    const text = rawImport.trim();
    if (!text) return null;
    if (isFollowPackTooLarge(text)) {
      return { ok: false, code: "too_large", message: strings.errors.too_large };
    }
    try {
      const result = onPreviewImport(text);
      return result && typeof result === "object" ? result : null;
    } catch {
      return { ok: false, code: "invalid_structure", message: strings.errors.invalid_structure };
    }
  }, [rawImport, onPreviewImport, strings.errors.too_large, strings.errors.invalid_structure]);

  const failure = localError ?? (preview && !preview.ok ? preview : null);
  const success = preview && preview.ok ? preview : null;
  const canConfirm = Boolean(success && success.stats.newCount > 0) && !importing;

  const switchTab = useCallback((next: FollowPackDialogTab) => {
    setTab(next);
    tabRefs.current[next]?.focus();
  }, []);

  const switchFormat = useCallback((next: FollowPackExportFormat) => {
    setFormat(next);
    formatRefs.current[next]?.focus();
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

  const onFormatKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const index = FORMAT_ORDER.indexOf(format);
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      switchFormat(FORMAT_ORDER[(index + 1) % FORMAT_ORDER.length]);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      switchFormat(FORMAT_ORDER[(index - 1 + FORMAT_ORDER.length) % FORMAT_ORDER.length]);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      switchFormat(FORMAT_ORDER[0]);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      switchFormat(FORMAT_ORDER[FORMAT_ORDER.length - 1]);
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
      filename: followPackFilename(title, format),
      content: exportText,
      mimeType: followPackMimeType(format),
    });
  };

  const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > FOLLOW_PACK_MAX_BYTES) {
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
    if (isFollowPackTooLarge(text)) {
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

  const exportPanelId = "follow-pack-panel-export";
  const importPanelId = "follow-pack-panel-import";
  const formatPanelId = "follow-pack-format-panel";
  const formatLabelId = "follow-pack-format-label";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={strings.title}
        data-testid="follow-pack-dialog"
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
          aria-label={strings.title}
          onKeyDown={onTabKeyDown}
          className="flex shrink-0 gap-1 border-0 border-b border-solid border-[var(--divider)] px-3 py-2 sm:px-5"
        >
          {TAB_ORDER.map((id) => {
            const selected = tab === id;
            return (
              <button
                key={id}
                ref={(el) => {
                  tabRefs.current[id] = el;
                }}
                type="button"
                role="tab"
                id={`follow-pack-tab-${id}`}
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
            aria-labelledby="follow-pack-tab-export"
            hidden={tab !== "export"}
            style={tab === "export" ? undefined : { display: "none" }}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="follow-pack-title"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.titleLabel}
              </label>
              <input
                id="follow-pack-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={strings.titlePlaceholder}
                className="field-input w-full text-[13px]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="follow-pack-summary"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.summaryLabel}
              </label>
              <textarea
                id="follow-pack-summary"
                value={summary}
                onChange={(event) => setSummary(event.target.value)}
                placeholder={strings.summaryPlaceholder}
                rows={3}
                className="field-input w-full resize-y text-[13px]"
              />
            </div>

            <div className="flex items-start gap-2.5">
              <input
                id="follow-pack-anonymous"
                type="checkbox"
                checked={anonymous}
                onChange={(event) => setAnonymous(event.target.checked)}
                className="mt-0.5"
                style={{ accentColor: "var(--accent)" }}
                aria-describedby="follow-pack-anonymous-hint"
              />
              <span className="min-w-0">
                <label
                  htmlFor="follow-pack-anonymous"
                  className="block text-[13px] font-medium"
                  style={{ color: "var(--ink)" }}
                >
                  {strings.anonymous}
                </label>
                <span
                  id="follow-pack-anonymous-hint"
                  className="block text-[11.5px] leading-[1.5]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {strings.anonymousHint}
                </span>
              </span>
            </div>

            <fieldset className="m-0 border-0 p-0">
              <legend
                id={formatLabelId}
                className="mb-2 text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.formatLabel}
              </legend>
              <div
                role="tablist"
                aria-labelledby={formatLabelId}
                onKeyDown={onFormatKeyDown}
                className="flex flex-wrap gap-2"
              >
                {FORMAT_ORDER.map((id) => {
                  const selected = format === id;
                  return (
                    <button
                      key={id}
                      ref={(el) => {
                        formatRefs.current[id] = el;
                      }}
                      type="button"
                      role="tab"
                      id={`follow-pack-format-tab-${id}`}
                      aria-selected={selected}
                      aria-controls={formatPanelId}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setFormat(id)}
                      className="btn-secondary h-8 px-3 text-[12.5px]"
                      style={{
                        borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                        color: selected ? "var(--ink)" : undefined,
                      }}
                    >
                      {id === "json"
                        ? strings.formatJson
                        : id === "markdown"
                          ? strings.formatMarkdown
                          : strings.formatOpml}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {limitNotice ? (
              <p
                id="follow-pack-export-limit"
                data-testid="follow-pack-export-limit"
                className="m-0 flex items-start gap-2 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-2.5 text-[12.5px] leading-[1.5]"
                style={{ background: "var(--surface-subtle)", color: "var(--ink-secondary)" }}
              >
                <Info size={15} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="min-w-0 tabular">{limitNotice}</span>
              </p>
            ) : null}

            {/* The format panel stays mounted even when the list is empty, so
                every format tab keeps a live \"aria-controls\" target. */}
            <div
              role="tabpanel"
              id={formatPanelId}
              aria-labelledby={`follow-pack-format-tab-${format}`}
              className="flex flex-col gap-1.5"
            >
              {isEmpty ? (
                <p
                  className="m-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-3 text-[12.5px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {strings.emptyExport}
                </p>
              ) : (
                <>
                  <span
                    className="text-[12.5px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    {strings.previewLabel}
                  </span>
                  <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    {strings.curatorCount.replace(
                      "{count}",
                      curatorCount.toLocaleString(packLocale),
                    )}
                  </span>
                  <pre
                    role="region"
                    aria-label={strings.previewLabel}
                    tabIndex={0}
                    data-testid="follow-pack-export-preview"
                    className="m-0 max-w-full overflow-x-auto rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3 text-[12px] leading-[1.6]"
                    style={{ background: "var(--surface-subtle)", color: "var(--ink)" }}
                  >
                    <code className="font-mono-code">{exportText}</code>
                  </pre>
                </>
              )}
            </div>
          </div>
          <div
            role="tabpanel"
            id={importPanelId}
            aria-labelledby="follow-pack-tab-import"
            hidden={tab !== "import"}
            style={tab === "import" ? undefined : { display: "none" }}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="follow-pack-import-input"
                className="text-[12.5px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {strings.pasteLabel}
              </label>
              <textarea
                id="follow-pack-import-input"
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
                  id="follow-pack-import-file"
                  type="file"
                  accept=".json,application/json"
                  onChange={(event) => void onFileChange(event)}
                  className="sr-only"
                />
                <label
                  htmlFor="follow-pack-import-file"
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
                data-testid="follow-pack-import-error"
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
                      [strings.alreadyFollowingCount, success.stats.alreadyFollowingCount],
                      [strings.droppedCount, success.stats.droppedInvalidCount],
                      [strings.duplicateCount, success.stats.duplicateCount],
                      ...(success.stats.excludedCount
                        ? [[strings.excludedCount, success.stats.excludedCount] as const]
                        : []),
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
                  <span className="text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                    {strings.newCuratorsLabel}
                  </span>
                  {success.newCurators.length === 0 ? (
                    <p className="m-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                      {success.stats.excludedCount ? strings.noneLeft : strings.noNewCurators}
                    </p>
                  ) : (
                    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                      {success.newCurators.map((curator) => (
                        <li
                          key={curator.login}
                          title={curator.login}
                          className="min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-2.5 py-2"
                          style={{ background: "var(--surface-subtle)" }}
                        >
                          <span
                            className="block truncate text-[12.5px] font-medium"
                            style={{ color: "var(--ink)" }}
                          >
                            {curator.login}
                          </span>
                          {curator.displayName ? (
                            <span
                              className="block truncate text-[11.5px]"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {curator.displayName}
                            </span>
                          ) : null}
                          {curator.focusAreas && curator.focusAreas.length > 0 ? (
                            <span
                              className="block truncate text-[11.5px]"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {curator.focusAreas.join(" · ")}
                            </span>
                          ) : null}
                          {curator.pitch ? (
                            <span
                              className="block text-[11.5px] leading-[1.5]"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {curator.pitch}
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
                aria-describedby={limitNotice ? "follow-pack-export-limit" : undefined}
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
                aria-describedby={limitNotice ? "follow-pack-export-limit" : undefined}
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

export default FollowPackDialog;
