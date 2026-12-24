/**
 * Awesome List README studio.
 *
 * Turns a starred list into a publishable `README.md`: a title, an optional
 * GitHub anchor table of contents and one section per group, written so that
 * `awesome-lint` accepts it.
 *
 * The dialog is deliberately self-contained. It owns its props, its own
 * five-locale copy and its own safe fallback generator, so it can sit next to
 * the core engine without importing it: a host that already has a generator
 * passes `onBuildReadme`; without one the built-in fallback is used.
 *
 * Safety rules that never bend:
 *  - the fallback only ever writes `https://github.com/<owner>/<repo>`, built
 *    from a strictly validated `owner/repo` pair, so a hostile URL, a
 *    `javascript:` link or a path traversal never reaches the document,
 *  - private notes stay out of the document unless the reader asks for them,
 *  - every text is stripped of credential-shaped content before it is written,
 *  - the Markdown preview is rendered as text nodes, never as HTML.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, Warning, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";

/* -------------------------------------------------------------------------- */
/* Public types                                                              */
/* -------------------------------------------------------------------------- */

export const AWESOME_README_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type AwesomeReadmeLocale = (typeof AWESOME_README_LOCALES)[number];

/** How the repositories are split into sections. */
export type AwesomeReadmeGroupBy = "topic" | "language" | "list" | "flat";

/** How the repositories are ordered inside a section. */
export type AwesomeReadmeSort = "stars_desc" | "name_asc" | "recent_push";

/**
 * One repository the studio can publish.
 *
 * The shape is compatible with the core `Repo` record and with the core
 * awesome export item, so a host can pass its library straight through.
 */
export interface AwesomeReadmeStudioRepo {
  /** `owner/name`. Anything else is refused by the fallback generator. */
  fullName: string;
  description?: string;
  language?: string;
  stars?: number | null;
  topics?: readonly string[];
  /** SPDX identifier. */
  license?: string;
  archived?: boolean;
  /** ISO date of the last push; drives the `recent_push` ordering. */
  pushedAt?: string;
  /** The lists (collections) the repository belongs to. */
  collections?: readonly string[];
  /** The reader's own note. Private until it is asked for. */
  personalNote?: string;
}

/** Everything the dialog tells the generator to do. */
export interface AwesomeReadmeStudioOptions {
  title: string;
  subtitle: string;
  groupBy: AwesomeReadmeGroupBy;
  sort: AwesomeReadmeSort;
  includeToc: boolean;
  includeStarsAndLicense: boolean;
  excludeArchived: boolean;
  includePersonalNotes: boolean;
  locale: string;
}

/** One section of the generated document. */
export interface AwesomeReadmeStudioSection {
  label: string;
  /** The GitHub anchor of the section heading. */
  anchor: string;
  /** How many entries the section holds. */
  count: number;
}

/** The generated document and its counters. */
export interface AwesomeReadmeStudioResult {
  markdown: string;
  sections: AwesomeReadmeStudioSection[];
  repoCount: number;
  sectionCount: number;
  /** Archived repositories left out of the document. */
  excludedArchivedCount: number;
  /** Suspected credentials that were masked. */
  maskedSecretCount: number;
  /** Size of `markdown` in UTF-8 bytes. */
  byteLength: number;
}

/** Props of the dialog. */
export interface AwesomeReadmeStudioModalProps {
  open: boolean;
  locale?: string;
  /** The repositories to publish. */
  repos: readonly AwesomeReadmeStudioRepo[];
  /** Optional generator. Without it the built-in fallback is used. */
  onBuildReadme?: (options: AwesomeReadmeStudioOptions) => AwesomeReadmeStudioResult;
  /** Optional copy handler. Without it the clipboard is used. */
  onCopy?: (markdown: string) => void | Promise<void>;
  /** Optional download handler. Without it a Blob download is used. */
  onDownload?: (filename: string, markdown: string) => void | Promise<void>;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                      */
/* -------------------------------------------------------------------------- */

export interface AwesomeReadmeStrings {
  title: string;
  subtitle: string;
  close: string;
  defaultTitle: string;
  titleLabel: string;
  titlePlaceholder: string;
  subtitleLabel: string;
  subtitlePlaceholder: string;
  groupByLabel: string;
  groupTopic: string;
  groupLanguage: string;
  groupList: string;
  groupFlat: string;
  sortLabel: string;
  sortStars: string;
  sortName: string;
  sortRecent: string;
  includeToc: string;
  includeTocHint: string;
  includeStarsLicense: string;
  includeStarsLicenseHint: string;
  excludeArchived: string;
  excludeArchivedHint: string;
  includeNotes: string;
  includeNotesHint: string;
  includeNotesWarning: string;
  statRepos: string;
  statSections: string;
  statSize: string;
  statArchived: string;
  statMasked: string;
  maskedWarning: string;
  tabsLabel: string;
  tabOutline: string;
  tabMarkdown: string;
  outlineLabel: string;
  outlineEmpty: string;
  outlineCount: string;
  copyButton: string;
  downloadButton: string;
  copied: string;
  copyFailed: string;
  downloaded: string;
  downloadFailed: string;
  emptyTitle: string;
  emptyHint: string;
  emptyArchivedHint: string;
  buildFailed: string;
  statusLabel: string;
  filenameLabel: string;
  anchorLabel: string;
  contentsSection: string;
  otherSection: string;
  allSection: string;
}

const EN_STRINGS: AwesomeReadmeStrings = {
  title: "Awesome README studio",
  subtitle:
    "Turn your starred repositories into an awesome-lint friendly README.md, with a GitHub anchor table of contents and one section per group.",
  close: "Close",
  defaultTitle: "Awesome starred projects",
  titleLabel: "List title",
  titlePlaceholder: "Awesome starred projects",
  subtitleLabel: "Subtitle",
  subtitlePlaceholder: "One line about this list",
  groupByLabel: "Grouping",
  groupTopic: "By topic",
  groupLanguage: "By language",
  groupList: "By list",
  groupFlat: "No grouping",
  sortLabel: "Ordering",
  sortStars: "Most stars",
  sortName: "By name",
  sortRecent: "Recently pushed",
  includeToc: "Include a table of contents",
  includeTocHint: "Adds a Contents section with GitHub anchors.",
  includeStarsLicense: "Show stars and license",
  includeStarsLicenseHint: "Adds the star count and the SPDX license to every entry.",
  excludeArchived: "Skip archived projects",
  excludeArchivedHint: "Archived repositories are left out of the list.",
  includeNotes: "Include private notes",
  includeNotesHint: "Your own notes are added below each entry.",
  includeNotesWarning: "Private notes become public as soon as the list is published.",
  statRepos: "Entries",
  statSections: "Sections",
  statSize: "Size",
  statArchived: "Archived skipped",
  statMasked: "Secrets masked",
  maskedWarning: "{count} suspected credentials were masked before the preview.",
  tabsLabel: "Preview",
  tabOutline: "Outline",
  tabMarkdown: "Markdown",
  outlineLabel: "Section outline",
  outlineEmpty: "No section yet",
  outlineCount: "{count} entries",
  copyButton: "Copy README.md",
  downloadButton: "Download README.md",
  copied: "README.md copied to the clipboard.",
  copyFailed: "Could not copy. Select the Markdown preview and copy it by hand.",
  downloaded: "Download started.",
  downloadFailed: "The download failed. Try again.",
  emptyTitle: "No project to publish yet",
  emptyHint: "Star a few repositories or import an Awesome List, then come back to publish your README.",
  emptyArchivedHint: "Every project in this view is archived. Turn off \"Skip archived projects\" to list them.",
  buildFailed: "The README could not be built. Change an option and try again.",
  statusLabel: "Status",
  filenameLabel: "File name",
  anchorLabel: "Anchor",
  contentsSection: "Contents",
  otherSection: "Other",
  allSection: "All projects",
};

export const AWESOME_README_STRINGS: Record<AwesomeReadmeLocale, AwesomeReadmeStrings> = {
  "zh-TW": {
    title: "Awesome README 工作室",
    subtitle:
      "把你收藏的專案整理成符合 awesome-lint 的 README.md，含 GitHub 錨點目錄與分組章節。",
    close: "關閉",
    defaultTitle: "Awesome 收藏專案",
    titleLabel: "清單標題",
    titlePlaceholder: "Awesome 收藏專案",
    subtitleLabel: "副標題",
    subtitlePlaceholder: "用一句話介紹這份清單",
    groupByLabel: "分組方式",
    groupTopic: "依主題",
    groupLanguage: "依語言",
    groupList: "依清單",
    groupFlat: "不分組",
    sortLabel: "排序方式",
    sortStars: "星數由高到低",
    sortName: "名稱排序",
    sortRecent: "最近推送",
    includeToc: "包含目錄",
    includeTocHint: "加上含有 GitHub 錨點的目錄章節。",
    includeStarsLicense: "顯示星數與授權",
    includeStarsLicenseHint: "在每筆資料加上星數與 SPDX 授權。",
    excludeArchived: "排除已封存專案",
    excludeArchivedHint: "已封存的儲存庫不會進入清單。",
    includeNotes: "包含私人筆記",
    includeNotesHint: "你寫的筆記會加在每筆資料下方。",
    includeNotesWarning: "清單一發布，私人筆記就會變成公開資訊。",
    statRepos: "收錄專案",
    statSections: "章節數",
    statSize: "估算大小",
    statArchived: "已排除封存",
    statMasked: "已遮罩憑證",
    maskedWarning: "預覽前已遮罩 {count} 處疑似憑證。",
    tabsLabel: "預覽",
    tabOutline: "章節大綱",
    tabMarkdown: "Markdown",
    outlineLabel: "章節大綱",
    outlineEmpty: "還沒有章節",
    outlineCount: "{count} 筆",
    copyButton: "複製 README.md",
    downloadButton: "下載 README.md",
    copied: "README.md 已複製到剪貼簿。",
    copyFailed: "無法複製，請在預覽中手動選取文字。",
    downloaded: "已開始下載。",
    downloadFailed: "下載失敗，請再試一次。",
    emptyTitle: "還沒有可發布的專案",
    emptyHint: "先收藏幾個專案或匯入一份 Awesome List，再回來發布你的 README。",
    emptyArchivedHint: "這個檢視中的專案都已封存。關閉「排除已封存專案」即可列出。",
    buildFailed: "無法建立 README，請調整選項後再試一次。",
    statusLabel: "狀態",
    filenameLabel: "檔名",
    anchorLabel: "錨點",
    contentsSection: "目錄",
    otherSection: "其他",
    allSection: "全部專案",
  },
  "zh-CN": {
    title: "Awesome README 工作室",
    subtitle: "把你收藏的项目整理成符合 awesome-lint 的 README.md，含 GitHub 锚点目录与分组章节。",
    close: "关闭",
    defaultTitle: "Awesome 收藏项目",
    titleLabel: "清单标题",
    titlePlaceholder: "Awesome 收藏项目",
    subtitleLabel: "副标题",
    subtitlePlaceholder: "用一句话介绍这份清单",
    groupByLabel: "分组方式",
    groupTopic: "按主题",
    groupLanguage: "按语言",
    groupList: "按清单",
    groupFlat: "不分组",
    sortLabel: "排序方式",
    sortStars: "星数由高到低",
    sortName: "名称排序",
    sortRecent: "最近推送",
    includeToc: "包含目录",
    includeTocHint: "加上含有 GitHub 锚点的目录章节。",
    includeStarsLicense: "显示星数与许可证",
    includeStarsLicenseHint: "在每条数据加上星数与 SPDX 许可证。",
    excludeArchived: "排除已归档项目",
    excludeArchivedHint: "已归档的仓库不会进入清单。",
    includeNotes: "包含私人笔记",
    includeNotesHint: "你写的笔记会加在每条数据下方。",
    includeNotesWarning: "清单一发布，私人笔记就会变成公开信息。",
    statRepos: "收录项目",
    statSections: "章节数",
    statSize: "估算大小",
    statArchived: "已排除归档",
    statMasked: "已遮蔽凭证",
    maskedWarning: "预览前已遮蔽 {count} 处疑似凭证。",
    tabsLabel: "预览",
    tabOutline: "章节大纲",
    tabMarkdown: "Markdown",
    outlineLabel: "章节大纲",
    outlineEmpty: "还没有章节",
    outlineCount: "{count} 条",
    copyButton: "复制 README.md",
    downloadButton: "下载 README.md",
    copied: "README.md 已复制到剪贴板。",
    copyFailed: "无法复制，请在预览中手动选中文字。",
    downloaded: "已开始下载。",
    downloadFailed: "下载失败，请再试一次。",
    emptyTitle: "还没有可发布的项目",
    emptyHint: "先收藏几个项目或导入一份 Awesome List，再回来发布你的 README。",
    emptyArchivedHint: "此视图中的项目都已归档。关闭“排除已归档项目”即可列出。",
    buildFailed: "无法生成 README，请调整选项后再试一次。",
    statusLabel: "状态",
    filenameLabel: "文件名",
    anchorLabel: "锚点",
    contentsSection: "目录",
    otherSection: "其他",
    allSection: "全部项目",
  },
  en: { ...EN_STRINGS },
  ja: {
    title: "Awesome README スタジオ",
    subtitle:
      "スターしたリポジトリを awesome-lint 対応の README.md に。GitHub アンカーの目次とセクションつき。",
    close: "閉じる",
    defaultTitle: "Awesome スター一覧",
    titleLabel: "リストのタイトル",
    titlePlaceholder: "Awesome スター一覧",
    subtitleLabel: "サブタイトル",
    subtitlePlaceholder: "このリストを一言で説明",
    groupByLabel: "グループ分け",
    groupTopic: "トピック別",
    groupLanguage: "言語別",
    groupList: "リスト別",
    groupFlat: "グループなし",
    sortLabel: "並び順",
    sortStars: "スター数順",
    sortName: "名前順",
    sortRecent: "最近のプッシュ順",
    includeToc: "目次を含める",
    includeTocHint: "GitHub アンカー付きの目次セクションを追加します。",
    includeStarsLicense: "スター数とライセンスを表示",
    includeStarsLicenseHint: "各項目にスター数と SPDX ライセンスを追加します。",
    excludeArchived: "アーカイブ済みを除外",
    excludeArchivedHint: "アーカイブ済みリポジトリはリストに入りません。",
    includeNotes: "プライベートメモを含める",
    includeNotesHint: "自分で書いたメモを各項目の下に追加します。",
    includeNotesWarning: "リストを公開すると、プライベートメモも公開されます。",
    statRepos: "収録リポジトリ",
    statSections: "セクション数",
    statSize: "推定サイズ",
    statArchived: "除外したアーカイブ",
    statMasked: "マスクした鍵",
    maskedWarning: "プレビュー前に、鍵らしき {count} 件をマスクしました。",
    tabsLabel: "プレビュー",
    tabOutline: "アウトライン",
    tabMarkdown: "Markdown",
    outlineLabel: "セクションアウトライン",
    outlineEmpty: "セクションはまだありません",
    outlineCount: "{count} 件",
    copyButton: "README.md をコピー",
    downloadButton: "README.md をダウンロード",
    copied: "README.md をクリップボードにコピーしました。",
    copyFailed: "コピーできませんでした。プレビューでテキストを手動でコピーしてください。",
    downloaded: "ダウンロードを開始しました。",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
    emptyTitle: "公開できるリポジトリがまだありません",
    emptyHint: "リポジトリをスターするか Awesome List をインポートしてから戻ってください。",
    emptyArchivedHint: "この表示のリポジトリはすべてアーカイブ済みです。「アーカイブ済みを除外」をオフにすると一覧に入ります。",
    buildFailed: "README を生成できませんでした。オプションを変えてお試しください。",
    statusLabel: "状態",
    filenameLabel: "ファイル名",
    anchorLabel: "アンカー",
    contentsSection: "目次",
    otherSection: "その他",
    allSection: "すべてのリポジトリ",
  },
  ko: {
    title: "Awesome README 스튜디오",
    subtitle:
      "스타한 저장소를 awesome-lint 규격의 README.md로 정리합니다. GitHub 앵커 목차와 섹션이 들어갑니다.",
    close: "닫기",
    defaultTitle: "Awesome 스타 목록",
    titleLabel: "리스트 제목",
    titlePlaceholder: "Awesome 스타 목록",
    subtitleLabel: "부제",
    subtitlePlaceholder: "이 리스트를 한 문장으로 소개",
    groupByLabel: "그룹 기준",
    groupTopic: "주제별",
    groupLanguage: "언어별",
    groupList: "리스트별",
    groupFlat: "그룹 없음",
    sortLabel: "정렬 기준",
    sortStars: "별 수 많은 순",
    sortName: "이름순",
    sortRecent: "최근 푸시순",
    includeToc: "목차 포함",
    includeTocHint: "GitHub 앵커가 있는 목차 섹션을 추가합니다.",
    includeStarsLicense: "별 수와 라이선스 표시",
    includeStarsLicenseHint: "각 항목에 별 수와 SPDX 라이선스를 붙입니다.",
    excludeArchived: "보관된 저장소 제외",
    excludeArchivedHint: "보관된 저장소는 목록에 넣지 않습니다.",
    includeNotes: "개인 노트 포함",
    includeNotesHint: "직접 쓴 노트를 각 항목 아래에 붙입니다.",
    includeNotesWarning: "목록을 공개하면 개인 노트도 공개됩니다.",
    statRepos: "수록 저장소",
    statSections: "섹션 수",
    statSize: "예상 크기",
    statArchived: "제외한 보관 저장소",
    statMasked: "마스킹한 키",
    maskedWarning: "미리보기 전에 의심스러운 키 {count}개를 마스킹했습니다.",
    tabsLabel: "미리보기",
    tabOutline: "개요",
    tabMarkdown: "Markdown",
    outlineLabel: "섹션 개요",
    outlineEmpty: "아직 섹션이 없습니다",
    outlineCount: "{count}개",
    copyButton: "README.md 복사",
    downloadButton: "README.md 다운로드",
    copied: "README.md를 클립보드에 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 미리보기에서 직접 복사해 주세요.",
    downloaded: "다운로드를 시작했습니다.",
    downloadFailed: "다운로드에 실패했습니다. 다시 시도해 주세요.",
    emptyTitle: "아직 공개할 저장소가 없습니다",
    emptyHint: "저장소를 스타하거나 Awesome List를 가져온 뒤 다시 오세요.",
    emptyArchivedHint: "이 보기의 저장소는 모두 보관되었습니다. \"보관된 저장소 제외\"를 끄면 목록에 들어갑니다.",
    buildFailed: "README를 만들지 못했습니다. 옵션을 바꿔 다시 시도해 주세요.",
    statusLabel: "상태",
    filenameLabel: "파일 이름",
    anchorLabel: "앵커",
    contentsSection: "목차",
    otherSection: "기타",
    allSection: "전체 저장소",
  },
};

/* -------------------------------------------------------------------------- */
/* Locale resolution                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Maps a BCP-47 tag to one of the five supported languages. Anything else
 * falls back to English, so an unknown locale never renders a blank dialog.
 */
export function resolveAwesomeReadmeLocale(locale?: string): AwesomeReadmeLocale {
  if (!locale) return "en";
  const [language, ...subtags] = locale.trim().toLowerCase().split(/[-_]/);
  if (language === "en" || language === "ja" || language === "ko") return language;
  if (language !== "zh") return "en";
  if (subtags.includes("hans")) return "zh-CN";
  return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
}

/* -------------------------------------------------------------------------- */
/* Credential masking                                                        */
/* -------------------------------------------------------------------------- */

/** What replaces a suspected credential. */
export const AWESOME_README_REDACTION = "[redacted]";

/**
 * Token shapes that are replaced whatever their surroundings are. The private
 * key block runs first, so that no tail of a longer key survives.
 */
const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,120}\d)[A-Za-z0-9_-]{16,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g,
  /hooks\.slack\.com\/services\/[^\s)>\]"']+/g,
  /discord(?:app)?\.com\/api\/webhooks\/[^\s)>\]"']+/g,
];

/** A value introduced as a secret. */
const SECRET_ASSIGNMENT =
  /((?:api[_-]?key|access[_-]?key|private[_-]?key|secret|token|password|passwd|pwd)["']?\s{0,4}[:=]\s{0,4})(?:"[^"]{8,}"|'[^']{8,}'|[^\s"',;]{8,})/gi;

/** A long opaque run, only masked when it mixes letters and digits. */
const OPAQUE_RUN = /(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/=_-]{32,}(?![A-Za-z0-9+/=_-])/g;

export interface AwesomeRedaction {
  text: string;
  /** How many suspected credentials were replaced. */
  masked: number;
}

/**
 * Replaces every known credential shape with a placeholder.
 *
 * The count is reported so that the dialog can tell the reader that something
 * was masked, instead of quietly shipping a half-redacted document.
 */
export function redactAwesomeSecrets(value: string): AwesomeRedaction {
  if (typeof value !== "string" || value === "") return { text: "", masked: 0 };
  let masked = 0;
  let text = value;
  for (const shape of SECRET_SHAPES) {
    text = text.replace(shape, () => {
      masked += 1;
      return AWESOME_README_REDACTION;
    });
  }
  text = text.replace(SECRET_ASSIGNMENT, (_match, prefix: string) => {
    masked += 1;
    return `${prefix}${AWESOME_README_REDACTION}`;
  });
  text = text.replace(OPAQUE_RUN, (run) => {
    if (!/[a-z]/i.test(run) || !/\d/.test(run)) return run;
    masked += 1;
    return AWESOME_README_REDACTION;
  });
  return { text, masked };
}

/* -------------------------------------------------------------------------- */
/* Text helpers                                                              */
/* -------------------------------------------------------------------------- */

/** Control characters, bidi overrides and zero-width joiners. */
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

const MAX_TITLE = 120;
const MAX_SUBTITLE = 240;
const MAX_DESCRIPTION = 240;
const MAX_LABEL = 60;
const MAX_NOTE = 400;

/** One safe line of text: masked, single spaced and shortened. */
export function cleanAwesomeText(value: unknown, maxLength: number): AwesomeRedaction {
  if (typeof value !== "string" || value === "") return { text: "", masked: 0 };
  const { text: masked, masked: count } = redactAwesomeSecrets(value.replace(INVISIBLE, " "));
  const collapsed = masked.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLength) return { text: collapsed, masked: count };
  return { text: `${collapsed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`, masked: count };
}

/** Escapes only what GitHub would interpret inside a line. */
export function escapeAwesomeInline(text: string): string {
  return text
    .replace(/[\\`*[\]<>|~$]/g, "\\$&")
    .replace(/&(?=#?\w+;)/g, "\\&")
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, "\\_");
}

/** Also neutralizes a heading that would open a block. */
export function escapeAwesomeHeading(text: string): string {
  return escapeAwesomeInline(text).replace(/(^| )#/g, "$1\\#");
}

/** Code units rather than `localeCompare`, which depends on the machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Unlike a subtraction, it holds for two infinite values. */
function compareNumbersDesc(a: number, b: number): number {
  return a === b ? 0 : a < b ? 1 : -1;
}

/**
 * The anchor GitHub gives to a heading with this rendered text, before it
 * numbers the repeated ones.
 */
export function awesomeHeadingSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** Numbers repeated anchors like GitHub does: `c`, `c-1`, `c-2`. */
export function createAwesomeSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base = awesomeHeadingSlug(text);
    let slug = base;
    while (seen.has(slug)) {
      const next = (seen.get(base) ?? 0) + 1;
      seen.set(base, next);
      slug = `${base}-${next}`;
    }
    seen.set(slug, 0);
    return slug;
  };
}

/** Counts UTF-8 bytes without depending on `TextEncoder`. */
export function awesomeByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/* -------------------------------------------------------------------------- */
/* Repositories                                                              */
/* -------------------------------------------------------------------------- */

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * True only for a plain `owner/repo` pair. A URL, a path, a second slash or
 * a traversal never passes, so the document can only ever point at
 * `https://github.com/<owner>/<repo>`.
 */
export function isValidAwesomeFullName(value: string): boolean {
  if (typeof value !== "string") return false;
  const fullName = value.trim();
  if (fullName.length === 0 || fullName.length > 140) return false;
  if (fullName.includes("..")) return false;
  const parts = fullName.split("/");
  if (parts.length !== 2) return false;
  return OWNER.test(parts[0] ?? "") && REPO_NAME.test(parts[1] ?? "");
}

interface Entry {
  fullName: string;
  key: string;
  stars: number | null;
  pushedAt: number;
  description: string;
  license: string;
  note: string;
  labels: string[];
  masked: number;
}

function normalizeRepo(
  repo: AwesomeReadmeStudioRepo,
  includePersonalNotes: boolean,
): Entry | null {
  if (!repo || typeof repo !== "object") return null;
  const fullName = typeof repo.fullName === "string" ? repo.fullName.trim() : "";
  if (!isValidAwesomeFullName(fullName)) return null;
  // A name that looks like a credential is refused outright.
  if (redactAwesomeSecrets(fullName).masked > 0) return null;

  const description = cleanAwesomeText(repo.description, MAX_DESCRIPTION);
  const license = cleanAwesomeText(repo.license, 60).text.replace(/`/g, "");
  const note = includePersonalNotes
    ? cleanAwesomeText(repo.personalNote, MAX_NOTE)
    : { text: "", masked: 0 };
  const pushedAt = Date.parse(typeof repo.pushedAt === "string" ? repo.pushedAt : "");
  const stars =
    typeof repo.stars === "number" && Number.isFinite(repo.stars) && repo.stars >= 0
      ? Math.floor(repo.stars)
      : null;

  return {
    fullName,
    key: fullName.toLowerCase(),
    stars,
    pushedAt: Number.isNaN(pushedAt) ? -Infinity : pushedAt,
    description: description.text,
    license: license === "NOASSERTION" ? "" : license,
    note: note.text,
    labels: [],
    masked: description.masked + note.masked,
  };
}

function topicOf(repo: AwesomeReadmeStudioRepo): string {
  if (!Array.isArray(repo.topics)) return "";
  for (const topic of repo.topics) {
    const cleaned = cleanAwesomeText(topic, MAX_LABEL).text.toLowerCase();
    if (cleaned) return cleaned;
  }
  return "";
}

function labelsOf(repo: AwesomeReadmeStudioRepo, groupBy: AwesomeReadmeGroupBy): string[] {
  if (groupBy === "language") {
    const language = cleanAwesomeText(repo.language, MAX_LABEL).text;
    return language ? [language] : [];
  }
  if (groupBy === "list") {
    if (!Array.isArray(repo.collections)) return [];
    const labels: string[] = [];
    for (const collection of repo.collections) {
      const cleaned = cleanAwesomeText(collection, MAX_LABEL).text;
      if (cleaned) labels.push(cleaned);
    }
    return labels;
  }
  if (groupBy === "topic") {
    const topic = topicOf(repo);
    return topic ? [topic] : [];
  }
  return [];
}

interface Section {
  label: string;
  entries: Entry[];
}

function groupEntries(
  entries: readonly { entry: Entry; repo: AwesomeReadmeStudioRepo }[],
  groupBy: AwesomeReadmeGroupBy,
  copy: AwesomeReadmeStrings,
): Section[] {
  if (groupBy === "flat") {
    return [{ label: copy.allSection, entries: entries.map(({ entry }) => entry) }];
  }
  // A Map keeps a topic named "__proto__" an ordinary key.
  const groups = new Map<string, Section>();
  const add = (label: string, entry: Entry): void => {
    const key = label.toLowerCase();
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { label, entries: [entry] });
      return;
    }
    if (existing.entries.at(-1) !== entry) existing.entries.push(entry);
  };
  for (const { entry, repo } of entries) {
    const labels = labelsOf(repo, groupBy);
    if (labels.length === 0) add(copy.otherSection, entry);
    for (const label of labels) add(label, entry);
  }
  const otherKey = copy.otherSection.toLowerCase();
  return [...groups.values()].sort((a, b) => {
    const aOther = a.label.toLowerCase() === otherKey ? 1 : 0;
    const bOther = b.label.toLowerCase() === otherKey ? 1 : 0;
    return aOther - bOther || compare(a.label, b.label);
  });
}

function sortEntries(entries: readonly Entry[], sort: AwesomeReadmeSort): Entry[] {
  const byName = (a: Entry, b: Entry): number => compare(a.key, b.key);
  const sorted = [...entries];
  if (sort === "stars_desc") {
    sorted.sort((a, b) => (b.stars ?? -1) - (a.stars ?? -1) || byName(a, b));
  } else if (sort === "recent_push") {
    sorted.sort((a, b) => compareNumbersDesc(a.pushedAt, b.pushedAt) || byName(a, b));
  } else {
    sorted.sort(byName);
  }
  return sorted;
}

/** Rounds down, so that `999950` becomes `999.9k`. */
function formatStars(stars: number): string {
  if (stars < 1000) return String(stars);
  const [unit, suffix] = stars < 1_000_000 ? [1000, "k"] : [1_000_000, "M"];
  return `${Math.floor((stars * 10) / unit) / 10}${suffix}`;
}

/* -------------------------------------------------------------------------- */
/* The fallback generator                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Builds the README without any dependency.
 *
 * The rules are strict on purpose: only validated `owner/repo` pairs are
 * written, only `https://github.com/owner/repo` links are emitted, private
 * notes stay out unless they are asked for, and every text is masked first.
 */
export function buildAwesomeReadme(
  repos: readonly AwesomeReadmeStudioRepo[],
  options: AwesomeReadmeStudioOptions,
): AwesomeReadmeStudioResult {
  const copy = AWESOME_README_STRINGS[resolveAwesomeReadmeLocale(options.locale)];
  const source = Array.isArray(repos) ? repos : [];

  const title = cleanAwesomeText(options.title, MAX_TITLE);
  const subtitle = cleanAwesomeText(options.subtitle, MAX_SUBTITLE);
  const heading = title.text || copy.defaultTitle;

  // A Map keeps the entries and a Set keeps the names, so a repository called
  // "__proto__" stays an ordinary value and never reaches an object prototype.
  const unique = new Map<string, { entry: Entry; repo: AwesomeReadmeStudioRepo }>();
  const seen = new Set<string>();
  let excludedArchivedCount = 0;
  let maskedSecretCount = title.masked + subtitle.masked;

  for (const repo of source) {
    const entry = normalizeRepo(repo, options.includePersonalNotes === true);
    if (!entry) continue;
    if (options.excludeArchived === true && repo.archived === true) {
      excludedArchivedCount += 1;
      continue;
    }
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    unique.set(entry.key, { entry, repo });
    maskedSecretCount += entry.masked;
  }

  const entries = [...unique.values()];
  const sections = groupEntries(entries, options.groupBy, copy).map((section) => ({
    label: section.label,
    entries: sortEntries(section.entries, options.sort),
  }));

  const slug = createAwesomeSlugger();
  // The title takes part in the numbering, exactly like on GitHub.
  slug(heading);
  const blocks: string[] = [`# ${escapeAwesomeHeading(heading)}`];
  if (subtitle.text) blocks.push(escapeAwesomeInline(subtitle.text));

  const withToc = options.includeToc !== false && sections.length > 0;
  if (withToc) {
    // The table of contents heading is numbered before the section headings.
    slug(copy.contentsSection);
  }

  const sectionMeta: AwesomeReadmeStudioSection[] = sections.map((section) => ({
    label: section.label,
    anchor: slug(section.label),
    count: section.entries.length,
  }));

  if (withToc) {
    const links = sectionMeta.map((section) =>
      section.anchor
        ? `- [${escapeAwesomeInline(section.label)}](#${section.anchor})`
        : `- ${escapeAwesomeInline(section.label)}`,
    );
    blocks.push(`## ${escapeAwesomeHeading(copy.contentsSection)}`, links.join("\n"));
  }

  for (const section of sections) {
    const list = section.entries
      .map((entry) => {
        let line = `- [${escapeAwesomeInline(entry.fullName)}](https://github.com/${entry.fullName})`;
        if (entry.description) line += ` - ${escapeAwesomeInline(entry.description)}`;
        if (options.includeStarsAndLicense !== false) {
          if (entry.stars !== null) line += ` ★ ${formatStars(entry.stars)}`;
          if (entry.license) line += ` \`${entry.license}\``;
        }
        if (options.includePersonalNotes === true && entry.note) {
          line += `\n  > ${escapeAwesomeInline(entry.note)}`;
        }
        return line;
      })
      .join("\n");
    blocks.push(`## ${escapeAwesomeHeading(section.label)}`, list);
  }

  const markdown = `${blocks.join("\n\n")}\n`;
  return {
    markdown,
    sections: sectionMeta,
    repoCount: entries.length,
    sectionCount: sections.length,
    excludedArchivedCount,
    maskedSecretCount,
    byteLength: awesomeByteLength(markdown),
  };
}

/** The safe file name of the exported document. It is as public as the document itself. */
export function awesomeReadmeFilename(title: string): string {
  const cleaned = redactAwesomeSecrets(title).text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^awesome(?:-|$)/, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `awesome-${cleaned || "readme"}.md`;
}

/* -------------------------------------------------------------------------- */
/* The dialog                                                                */
/* -------------------------------------------------------------------------- */

const GROUP_OPTIONS = [
  { id: "topic", labelKey: "groupTopic" },
  { id: "language", labelKey: "groupLanguage" },
  { id: "list", labelKey: "groupList" },
  { id: "flat", labelKey: "groupFlat" },
] as const satisfies ReadonlyArray<{ id: AwesomeReadmeGroupBy; labelKey: keyof AwesomeReadmeStrings }>;

const SORT_OPTIONS = [
  { id: "stars_desc", labelKey: "sortStars" },
  { id: "name_asc", labelKey: "sortName" },
  { id: "recent_push", labelKey: "sortRecent" },
] as const satisfies ReadonlyArray<{ id: AwesomeReadmeSort; labelKey: keyof AwesomeReadmeStrings }>;

type AwesomeReadmeTab = "outline" | "markdown";

/** Replaces `{name}` placeholders. */
function formatCopy(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : match,
  );
}

/** A finite, non negative counter, whatever the generator returned. */
function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Normalizes whatever a caller returned, so the dialog never shows NaN. */
export function normalizeAwesomeReadmeResult(value: unknown): AwesomeReadmeStudioResult | null {
  if (!value || typeof value !== "object") return null;
  const result = value as Partial<AwesomeReadmeStudioResult>;
  if (typeof result.markdown !== "string") return null;
  const sections = Array.isArray(result.sections)
    ? result.sections
        .filter(
          (section): section is AwesomeReadmeStudioSection =>
            Boolean(section) &&
            typeof section === "object" &&
            typeof (section as AwesomeReadmeStudioSection).label === "string",
        )
        .map((section) => ({
          label: section.label,
          anchor: typeof section.anchor === "string" ? section.anchor : "",
          count: safeCount(section.count),
        }))
    : [];
  return {
    markdown: result.markdown,
    sections,
    repoCount: safeCount(result.repoCount),
    sectionCount: safeCount(result.sectionCount),
    excludedArchivedCount: safeCount(result.excludedArchivedCount),
    maskedSecretCount: safeCount(result.maskedSecretCount),
    byteLength: safeCount(result.byteLength),
  };
}

/** A readable size that is never NaN and never Infinity. */
export function formatAwesomeSize(bytes: number): string {
  const safe = safeCount(bytes);
  if (safe < 1024) return `${safe} B`;
  return `${(safe / 1024).toFixed(1)} KB (${safe} B)`;
}

export function AwesomeReadmeStudioModal({
  open,
  locale,
  repos,
  onBuildReadme,
  onCopy,
  onDownload,
  onClose,
}: AwesomeReadmeStudioModalProps) {
  const id = useId();
  const activeLocale = resolveAwesomeReadmeLocale(locale);
  const copy = AWESOME_README_STRINGS[activeLocale];
  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose });

  const [titleInput, setTitleInput] = useState("");
  const [subtitleInput, setSubtitleInput] = useState("");
  const [groupBy, setGroupBy] = useState<AwesomeReadmeGroupBy>("topic");
  const [sort, setSort] = useState<AwesomeReadmeSort>("stars_desc");
  const [includeToc, setIncludeToc] = useState(true);
  const [includeStarsLicense, setIncludeStarsLicense] = useState(true);
  const [excludeArchived, setExcludeArchived] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [activeTab, setActiveTab] = useState<AwesomeReadmeTab>("outline");
  const [status, setStatus] = useState<"copied" | "copyFailed" | "downloaded" | "downloadFailed" | null>(
    null,
  );

  // Every opening starts from the safe defaults.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setTitleInput("");
      setSubtitleInput("");
      setGroupBy("topic");
      setSort("stars_desc");
      setIncludeToc(true);
      setIncludeStarsLicense(true);
      setExcludeArchived(true);
      setIncludeNotes(false);
      setActiveTab("outline");
      setStatus(null);
    }
    wasOpen.current = open;
  }, [open]);

  const title = titleInput.trim() || copy.defaultTitle;
  const subtitle = subtitleInput.trim();

  const options = useMemo<AwesomeReadmeStudioOptions>(
    () => ({
      title,
      subtitle,
      groupBy,
      sort,
      includeToc,
      includeStarsAndLicense: includeStarsLicense,
      excludeArchived,
      includePersonalNotes: includeNotes,
      locale: activeLocale,
    }),
    [
      title,
      subtitle,
      groupBy,
      sort,
      includeToc,
      includeStarsLicense,
      excludeArchived,
      includeNotes,
      activeLocale,
    ],
  );

  const built = useMemo(() => {
    try {
      const raw = onBuildReadme
        ? onBuildReadme(options)
        : buildAwesomeReadme(repos, options);
      const result = normalizeAwesomeReadmeResult(raw);
      return result ? { failed: false as const, result } : { failed: true as const, result: null };
    } catch {
      return { failed: true as const, result: null };
    }
  }, [onBuildReadme, options, repos]);

  const result = built.result;
  const markdown = result?.markdown ?? "";
  const repoCount = result?.repoCount ?? 0;
  const hasContent = repoCount > 0 && markdown.trim().length > 0;
  const filename = awesomeReadmeFilename(title);

  // "Copied" is no longer true once an option changed the document.
  useEffect(() => setStatus(null), [markdown]);

  const copyReadme = async (): Promise<void> => {
    if (!hasContent) return;
    try {
      if (onCopy) {
        await onCopy(markdown);
      } else {
        const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
        if (!clipboard || typeof clipboard.writeText !== "function") {
          throw new Error("clipboard_unavailable");
        }
        await clipboard.writeText(markdown);
      }
      setStatus("copied");
    } catch {
      setStatus("copyFailed");
    }
  };

  const downloadReadme = async (): Promise<void> => {
    if (!hasContent) return;
    try {
      if (onDownload) {
        await onDownload(filename, markdown);
      } else {
        downloadTextFile({
          filename,
          content: markdown,
          mimeType: "text/markdown;charset=utf-8",
        });
      }
      setStatus("downloaded");
    } catch {
      setStatus("downloadFailed");
    }
  };

  if (!open) return null;

  const stats: ReadonlyArray<[string, string]> = [
    [copy.statRepos, String(repoCount)],
    [copy.statSections, String(result?.sectionCount ?? 0)],
    [copy.statSize, formatAwesomeSize(result?.byteLength ?? 0)],
    [copy.statArchived, String(result?.excludedArchivedCount ?? 0)],
    [copy.statMasked, String(result?.maskedSecretCount ?? 0)],
  ];

  const tabs = [
    { id: "outline" as const, label: copy.tabOutline },
    { id: "markdown" as const, label: copy.tabMarkdown },
  ];

  const pillClass = (active: boolean): string =>
    `max-w-full break-words rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
      active
        ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--ink)]"
        : "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]"
    }`;

  const panel = (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={activeLocale}
        data-testid="awesome-readme-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-[92vh] w-full max-w-[880px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3">
          <h2
            id={`${id}-heading`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden px-4 py-4">
          <p
            className="m-0 text-[12.5px] leading-[1.6]"
            style={{ color: "var(--ink-muted)" }}
          >
            {copy.subtitle}
          </p>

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
              placeholder={copy.titlePlaceholder}
              maxLength={MAX_TITLE}
              data-testid="awesome-readme-title-input"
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
              placeholder={copy.subtitlePlaceholder}
              maxLength={MAX_SUBTITLE}
              data-testid="awesome-readme-subtitle-input"
              className="field-input w-full min-w-0 text-[13px]"
            />
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <span
              className="text-[12.5px] font-medium"
              style={{ color: "var(--ink-secondary)" }}
            >
              {copy.groupByLabel}
            </span>
            <div
              role="group"
              aria-label={copy.groupByLabel}
              data-testid="awesome-readme-group-options"
              className="flex min-w-0 flex-wrap gap-1.5"
            >
              {GROUP_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={groupBy === option.id}
                  onClick={() => setGroupBy(option.id)}
                  data-testid={`awesome-readme-group-${option.id}`}
                  className={pillClass(groupBy === option.id)}
                >
                  {copy[option.labelKey]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <span
              className="text-[12.5px] font-medium"
              style={{ color: "var(--ink-secondary)" }}
            >
              {copy.sortLabel}
            </span>
            <div
              role="group"
              aria-label={copy.sortLabel}
              data-testid="awesome-readme-sort-options"
              className="flex min-w-0 flex-wrap gap-1.5"
            >
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={sort === option.id}
                  onClick={() => setSort(option.id)}
                  data-testid={`awesome-readme-sort-${option.id}`}
                  className={pillClass(sort === option.id)}
                >
                  {copy[option.labelKey]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
            {[
              {
                key: "toc",
                label: copy.includeToc,
                hint: copy.includeTocHint,
                checked: includeToc,
                warn: false,
                onChange: setIncludeToc,
              },
              {
                key: "stars",
                label: copy.includeStarsLicense,
                hint: copy.includeStarsLicenseHint,
                checked: includeStarsLicense,
                warn: false,
                onChange: setIncludeStarsLicense,
              },
              {
                key: "archived",
                label: copy.excludeArchived,
                hint: copy.excludeArchivedHint,
                checked: excludeArchived,
                warn: false,
                onChange: setExcludeArchived,
              },
              {
                key: "notes",
                label: copy.includeNotes,
                hint: copy.includeNotesWarning,
                checked: includeNotes,
                warn: true,
                onChange: setIncludeNotes,
              },
            ].map((option) => (
              <div key={option.key} className="flex min-w-0 items-start gap-2.5">
                <input
                  id={`${id}-${option.key}`}
                  type="checkbox"
                  checked={option.checked}
                  onChange={(event) => option.onChange(event.target.checked)}
                  aria-describedby={`${id}-${option.key}-hint`}
                  data-testid={`awesome-readme-option-${option.key}`}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
                  style={{ accentColor: "var(--accent)" }}
                />
                <div className="min-w-0">
                  <label
                    htmlFor={`${id}-${option.key}`}
                    className="block cursor-pointer text-[13px] font-medium"
                    style={{ color: "var(--ink)" }}
                  >
                    {option.label}
                  </label>
                  <p
                    id={`${id}-${option.key}-hint`}
                    className="m-0 text-[11.5px] leading-[1.5]"
                    style={{ color: option.warn ? "var(--status-warn)" : "var(--ink-faint)" }}
                  >
                    {option.warn && (
                      <Warning size={13} aria-hidden="true" className="mr-1 inline align-[-2px]" />
                    )}
                    {option.hint}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <dl
            className="m-0 flex min-w-0 flex-wrap gap-2"
            data-testid="awesome-readme-stats"
            aria-live="polite"
          >
            {stats.map(([label, value]) => (
              <div
                key={label}
                className="flex min-w-0 items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                style={{ background: "var(--surface-active)" }}
              >
                <dt style={{ color: "var(--ink-muted)" }}>{label}</dt>
                <dd className="tabular m-0 font-semibold" style={{ color: "var(--ink)" }}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>

          {(result?.maskedSecretCount ?? 0) > 0 && (
            <p
              role="status"
              data-testid="awesome-readme-mask-warning"
              className="m-0 flex min-w-0 items-start gap-1.5 text-[12px] leading-[1.5]"
              style={{ color: "var(--status-warn)" }}
            >
              <Warning size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">
                {formatCopy(copy.maskedWarning, { count: result?.maskedSecretCount ?? 0 })}
              </span>
            </p>
          )}

          {built.failed ? (
            <div
              role="alert"
              data-testid="awesome-readme-error"
              className="rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-4 py-6 text-center text-[13px]"
              style={{ color: "var(--ink-muted)" }}
            >
              {copy.buildFailed}
            </div>
          ) : !hasContent ? (
            <div
              data-testid="awesome-readme-empty"
              className="flex min-w-0 flex-col items-center gap-1 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-4 py-8 text-center"
            >
              <p className="m-0 text-[13px]" style={{ color: "var(--ink)" }}>
                {copy.emptyTitle}
              </p>
              <p className="m-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {(result?.excludedArchivedCount ?? 0) > 0 ? copy.emptyArchivedHint : copy.emptyHint}
              </p>
            </div>
          ) : (
            <div className="flex min-w-0 flex-col gap-2">
              <div data-testid="awesome-readme-tabs">
                <TabList<AwesomeReadmeTab>
                  ariaLabel={copy.tabsLabel}
                  items={tabs}
                  activeId={activeTab}
                  onSelect={setActiveTab}
                  panelIdPrefix={id}
                />
              </div>
              <div
                {...tabPanelProps(id, activeTab)}
                data-testid={`awesome-readme-panel-${activeTab}`}
                className="min-w-0"
              >
                {activeTab === "outline" ? (
                  result && result.sections.length > 0 ? (
                    <ul
                      aria-label={copy.outlineLabel}
                      data-testid="awesome-readme-outline"
                      className="m-0 flex list-none flex-col gap-1 p-0"
                    >
                      {result.sections.map((section) => (
                        <li
                          key={`${section.label}-${section.anchor}`}
                          data-testid={`awesome-readme-outline-${section.anchor}`}
                          className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-[12.5px]"
                          style={{ background: "var(--surface-subtle)" }}
                        >
                          <span className="min-w-0 break-words font-medium" style={{ color: "var(--ink)" }}>
                            {section.label}
                          </span>
                          <code
                            className="min-w-0 break-all font-mono-code text-[11.5px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {section.anchor}
                          </code>
                          <span className="tabular ml-auto" style={{ color: "var(--ink-muted)" }}>
                            {formatCopy(copy.outlineCount, { count: section.count })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="m-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                      {copy.outlineEmpty}
                    </p>
                  )
                ) : (
                  <pre
                    role="region"
                    aria-label={copy.tabMarkdown}
                    tabIndex={0}
                    data-testid="awesome-readme-markdown"
                    className="m-0 max-h-[38vh] min-w-0 overflow-auto rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3 font-mono-code text-[12px] leading-[1.6]"
                    style={{ background: "var(--surface-subtle)", color: "var(--ink)" }}
                  >
                    <code data-testid="awesome-readme-code">{markdown}</code>
                  </pre>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyReadme()}
              disabled={!hasContent}
              data-testid="awesome-readme-copy"
              className="btn-secondary"
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {copy.copyButton}
            </button>
            <button
              type="button"
              onClick={() => void downloadReadme()}
              disabled={!hasContent}
              data-testid="awesome-readme-download"
              className="btn-primary"
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {copy.downloadButton}
            </button>
            <span
              className="min-w-0 break-all text-[11.5px]"
              style={{ color: "var(--ink-faint)" }}
              data-testid="awesome-readme-filename"
            >
              {copy.filenameLabel}: {filename}
            </span>
          </div>
          <p
            role="status"
            data-testid="awesome-readme-status"
            className="m-0 min-h-[18px] min-w-0 text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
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
    </div>
  );

  return createPortal(panel, document.body);
}
