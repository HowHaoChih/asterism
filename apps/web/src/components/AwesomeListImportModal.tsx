/**
 * Preview-and-import dialog for an Awesome List (or any Markdown list of GitHub
 * repositories).
 *
 * The dialog is deliberately self-contained: it owns its own props, its own
 * five-locale copy and a small fallback Markdown parser, so it can be dropped
 * next to any importer engine without touching the message catalogue. A host
 * that already has a parser passes `onParseMarkdown`; the built-in parser is
 * used otherwise.
 *
 * Safety rules that never bend:
 *  - only `https://github.com/` links become entries, so a list can never smuggle
 *    a `javascript:`, `data:` or `file:` URL into the library,
 *  - pasted or uploaded content is rendered as React nodes, never as HTML,
 *  - the file chooser refuses anything larger than 512 KiB.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { UploadSimple, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** One repository that the dialog can import. */
export interface AwesomeImportModalEntry {
  fullName: string;
  url: string;
  displayTitle: string;
  description: string;
  sections: readonly string[];
  suggestedTags: readonly string[];
  alreadyStarred: boolean;
}

/** One section of the parsed list, with the repositories it holds. */
export interface AwesomeImportModalSectionGroup {
  sectionPath: string;
  suggestedTag: string;
  count: number;
  repoFullNames: readonly string[];
}

/** Everything the dialog shows after parsing a list. */
export interface AwesomeImportModalPreview {
  listTitle: string | null;
  entries: readonly AwesomeImportModalEntry[];
  sectionGroups: readonly AwesomeImportModalSectionGroup[];
  totalLinksScanned: number;
  validCount: number;
  newCount: number;
  alreadyStarredCount: number;
  duplicateMergedCount: number;
  skippedCount: number;
  truncated: boolean;
  truncatedReason: "bytes" | "entries" | null;
  summaryText?: string;
}

/** Props of the dialog. */
export interface AwesomeListImportModalProps {
  open: boolean;
  locale?: string;
  /** Optional parser. Without it the built-in fallback parser is used. */
  onParseMarkdown?: (markdown: string) => AwesomeImportModalPreview;
  onImport: (
    selected: readonly AwesomeImportModalEntry[],
    applySuggestedTags: boolean,
  ) => void | Promise<void>;
  onClose: () => void;
}

// ---------------------------------------------------------------------------
// Limits and safe defaults
// ---------------------------------------------------------------------------

/** Largest file the chooser accepts, in bytes. */
export const AWESOME_IMPORT_MAX_BYTES = 512 * 1024;
/** Largest number of entries the fallback parser returns. */
export const AWESOME_IMPORT_MAX_ENTRIES = 1000;

/** The only host a repository link may point at. */
const GITHUB_PREFIX = "https://github.com/";
/** Section used for entries that appear before any heading. */
const GENERAL_SECTION = "General";

const OWNER_REPO = /^[A-Za-z0-9._-]+$/;

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

const EN_COPY = {
  title: "Import Awesome List",
  subtitle:
    "Paste the Markdown of any GitHub Awesome List and pick the repositories to star, section by section.",
  close: "Close",
  pasteLabel: "Awesome List Markdown",
  pasteHint: "Paste Markdown, or pick an .md / .txt file (up to 512 KiB).",
  fileButton: "Choose file",
  fileTooLarge: "This file is over the 512 KiB limit. Try a smaller list.",
  fileUnreadable: "The file could not be read. Try again.",
  fileLoaded: "Read {name}",
  parseFailed: "This content could not be parsed. Check that it is a Markdown list.",
  importFailed: "The import failed. Try again.",
  statsLabel: "Parsed result",
  statFound: "{count} repositories found",
  statNew: "{count} new",
  statStarred: "{count} already starred",
  statMerged: "{count} duplicates merged",
  statSkipped: "{count} skipped",
  truncatedBytes: "The content is over 512 KiB, so parsing was truncated.",
  truncatedEntries: "There are too many repositories, so parsing was truncated.",
  listTitleLabel: "List title",
  sectionsLabel: "Sections",
  sectionAll: "All",
  hideStarred: "Hide already starred",
  applyTags: "Also apply the suggested section tags",
  selectAll: "Select all",
  clearAll: "Clear all",
  importButton: "Add to starred",
  importing: "Importing\u2026",
  cancel: "Cancel",
  emptyState: "No repositories to import yet",
  emptyStateHint:
    "Paste Markdown or pick an .md / .txt file, and the repositories you can select will appear here.",
  alreadyStarred: "Starred",
  suggestedTagsLabel: "Suggested tags",
  selectedCount: "{count} repositories selected",
  selectLabel: "Select {repo}",
} as const;

type CopyKey = keyof typeof EN_COPY;

const COPY: Record<AwesomeLocale, Record<CopyKey, string>> = {
  "zh-TW": {
    title: "匯入 Awesome List",
    subtitle: "貼上任何 GitHub Awesome List 的 Markdown，依章節挑選要收藏的專案。",
    close: "關閉",
    pasteLabel: "Awesome List Markdown",
    pasteHint: "貼上 Markdown 內容，或選擇 .md / .txt 檔案（上限 512 KiB）。",
    fileButton: "選擇檔案",
    fileTooLarge: "檔案超過 512 KiB 上限，請改用較小的清單。",
    fileUnreadable: "無法讀取檔案內容，請再試一次。",
    fileLoaded: "已讀入 {name}",
    parseFailed: "無法解析這份內容，請確認它是 Markdown 清單。",
    importFailed: "匯入失敗，請稍後再試一次。",
    statsLabel: "解析結果",
    statFound: "找到 {count} 個專案",
    statNew: "全新 {count} 個",
    statStarred: "已收藏 {count} 個",
    statMerged: "合併重複 {count} 個",
    statSkipped: "略過 {count} 個",
    truncatedBytes: "內容超過 512 KiB，解析已截斷。",
    truncatedEntries: "專案數量過多，解析已截斷。",
    listTitleLabel: "清單標題",
    sectionsLabel: "章節",
    sectionAll: "全部",
    hideStarred: "隱藏已收藏",
    applyTags: "同時套用章節建議標籤",
    selectAll: "全選",
    clearAll: "全不選",
    importButton: "加入星標館藏",
    importing: "匯入中\u2026",
    cancel: "取消",
    emptyState: "還沒有可匯入的專案",
    emptyStateHint: "貼上 Markdown 或選擇 .md / .txt 檔案，這裡就會列出可勾選的專案。",
    alreadyStarred: "已收藏",
    suggestedTagsLabel: "建議標籤",
    selectedCount: "已選 {count} 個專案",
    selectLabel: "選取 {repo}",
  },
  "zh-CN": {
    title: "导入 Awesome List",
    subtitle: "粘贴任意 GitHub Awesome List 的 Markdown，按章节挑选要收藏的项目。",
    close: "关闭",
    pasteLabel: "Awesome List Markdown",
    pasteHint: "粘贴 Markdown 内容，或选择 .md / .txt 文件（上限 512 KiB）。",
    fileButton: "选择文件",
    fileTooLarge: "文件超过 512 KiB 上限，请改用更小的清单。",
    fileUnreadable: "无法读取文件内容，请重试。",
    fileLoaded: "已读入 {name}",
    parseFailed: "无法解析这份内容，请确认它是 Markdown 清单。",
    importFailed: "导入失败，请稍后重试。",
    statsLabel: "解析结果",
    statFound: "找到 {count} 个项目",
    statNew: "全新 {count} 个",
    statStarred: "已收藏 {count} 个",
    statMerged: "合并重复 {count} 个",
    statSkipped: "跳过 {count} 个",
    truncatedBytes: "内容超过 512 KiB，解析已截断。",
    truncatedEntries: "项目数量过多，解析已截断。",
    listTitleLabel: "清单标题",
    sectionsLabel: "章节",
    sectionAll: "全部",
    hideStarred: "隐藏已收藏",
    applyTags: "同时套用章节建议标签",
    selectAll: "全选",
    clearAll: "全不选",
    importButton: "加入星标收藏",
    importing: "导入中\u2026",
    cancel: "取消",
    emptyState: "还没有可导入的项目",
    emptyStateHint: "粘贴 Markdown 或选择 .md / .txt 文件，这里就会列出可勾选的项目。",
    alreadyStarred: "已收藏",
    suggestedTagsLabel: "建议标签",
    selectedCount: "已选 {count} 个项目",
    selectLabel: "选择 {repo}",
  },
  en: { ...EN_COPY },
  ja: {
    title: "Awesome List をインポート",
    subtitle:
      "GitHub の Awesome List の Markdown を貼り付けて、章ごとにスターするリポジトリを選びます。",
    close: "閉じる",
    pasteLabel: "Awesome List Markdown",
    pasteHint: "Markdown を貼り付けるか、.md / .txt ファイル（512 KiB まで）を選びます。",
    fileButton: "ファイルを選ぶ",
    fileTooLarge: "ファイルが 512 KiB の上限を超えています。小さいリストをお試しください。",
    fileUnreadable: "ファイルを読み込めませんでした。もう一度お試しください。",
    fileLoaded: "{name} を読み込みました",
    parseFailed: "この内容は解析できません。Markdown リストかどうか確認してください。",
    importFailed: "インポートに失敗しました。もう一度お試しください。",
    statsLabel: "解析結果",
    statFound: "{count} 件のリポジトリ",
    statNew: "新規 {count} 件",
    statStarred: "スター済み {count} 件",
    statMerged: "重複を統合 {count} 件",
    statSkipped: "スキップ {count} 件",
    truncatedBytes: "内容が 512 KiB を超えたため、解析を途中で打ち切りました。",
    truncatedEntries: "リポジトリが多すぎるため、解析を途中で打ち切りました。",
    listTitleLabel: "リストのタイトル",
    sectionsLabel: "セクション",
    sectionAll: "すべて",
    hideStarred: "スター済みを隠す",
    applyTags: "セクションの推奨タグも適用する",
    selectAll: "すべて選択",
    clearAll: "選択を解除",
    importButton: "スターに追加",
    importing: "インポート中\u2026",
    cancel: "キャンセル",
    emptyState: "インポートできるリポジトリがまだありません",
    emptyStateHint:
      "Markdown を貼り付けるか .md / .txt ファイルを選ぶと、選択できるリポジトリがここに表示されます。",
    alreadyStarred: "スター済み",
    suggestedTagsLabel: "推奨タグ",
    selectedCount: "{count} 件選択中",
    selectLabel: "{repo} を選択",
  },
  ko: {
    title: "Awesome List 가져오기",
    subtitle: "GitHub Awesome List의 Markdown을 붙여넣고 섹션별로 저장할 저장소를 고릅니다.",
    close: "닫기",
    pasteLabel: "Awesome List Markdown",
    pasteHint: "Markdown을 붙여넣거나 .md / .txt 파일을 선택하세요(최대 512 KiB).",
    fileButton: "파일 선택",
    fileTooLarge: "파일이 512 KiB 제한을 넘었습니다. 더 작은 목록을 사용해 보세요.",
    fileUnreadable: "파일을 읽을 수 없습니다. 다시 시도해 주세요.",
    fileLoaded: "{name} 읽음",
    parseFailed: "이 내용을 분석할 수 없습니다. Markdown 목록인지 확인해 주세요.",
    importFailed: "가져오지 못했습니다. 다시 시도해 주세요.",
    statsLabel: "분석 결과",
    statFound: "저장소 {count}개 찾음",
    statNew: "신규 {count}개",
    statStarred: "이미 저장됨 {count}개",
    statMerged: "중복 병합 {count}개",
    statSkipped: "건너뜀 {count}개",
    truncatedBytes: "내용이 512 KiB를 넘겨 분석이 중간에 끊겼습니다.",
    truncatedEntries: "저장소가 너무 많아 분석이 중간에 끊겼습니다.",
    listTitleLabel: "목록 제목",
    sectionsLabel: "섹션",
    sectionAll: "전체",
    hideStarred: "이미 저장한 항목 숨기기",
    applyTags: "섹션 추천 태그도 함께 적용",
    selectAll: "전체 선택",
    clearAll: "선택 해제",
    importButton: "저장 목록에 추가",
    importing: "가져오는 중\u2026",
    cancel: "취소",
    emptyState: "가져올 저장소가 아직 없습니다",
    emptyStateHint:
      "Markdown을 붙여넣거나 .md / .txt 파일을 선택하면 선택할 수 있는 저장소가 여기에 나타납니다.",
    alreadyStarred: "저장됨",
    suggestedTagsLabel: "추천 태그",
    selectedCount: "{count}개 선택됨",
    selectLabel: "{repo} 선택",
  },
};

/** The copy of every language, exported so the tests can compare the key sets. */
export const AWESOME_IMPORT_COPY = COPY;

// ---------------------------------------------------------------------------
// Locale resolution
// ---------------------------------------------------------------------------

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type AwesomeLocale = (typeof LOCALES)[number];

/**
 * Maps a BCP-47 tag to one of the five supported languages. Anything else
 * falls back to English, so an unknown locale never renders a blank dialog.
 */
export function resolveAwesomeLocale(locale?: string): AwesomeLocale {
  if (!locale) return "en";
  const [language, ...subtags] = locale.trim().toLowerCase().split(/[-_]/);
  if (language === "en" || language === "ja" || language === "ko") return language;
  if (language !== "zh") return "en";
  if (subtags.includes("hans")) return "zh-CN";
  return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
}

/** Fills `{name}` placeholders. */
function format(template: string, params: Record<string, string | number>): string {
  let out = template;
  for (const [key, value] of Object.entries(params)) {
    out = out.replaceAll(`{${key}}`, String(value));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Fallback parser
// ---------------------------------------------------------------------------

/** Turns a section heading into a tag: lowercase, hyphenated, ASCII-safe. */
function toTag(section: string): string {
  const slug = section
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return slug || section.trim();
}

/** Strips the Markdown emphasis and the list punctuation around a description. */
function cleanDescription(raw: string): string {
  return raw
    .replace(/^[\s\-–—:·•|]+/, "")
    .replace(/^\s+/, "")
    .replace(/\*\*|__/g, "")
    .trim();
}

/**
 * The only link a repository row may carry.
 *
 * A preview that comes from an injected parser is still checked here: the row
 * links to GitHub, or to nothing at all.
 */
export function awesomeRepoUrl(entry: AwesomeImportModalEntry): string | null {
  if (entry.url && entry.url.startsWith(GITHUB_PREFIX)) return entry.url;
  const [owner, repo] = entry.fullName.split("/");
  if (!owner || !repo) return null;
  if (!OWNER_REPO.test(owner) || !OWNER_REPO.test(repo)) return null;
  return `${GITHUB_PREFIX}${owner}/${repo}`;
}

/** Number of UTF-8 bytes in a string. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

interface MutableEntry {
  fullName: string;
  url: string;
  displayTitle: string;
  description: string;
  sections: string[];
  suggestedTags: string[];
  alreadyStarred: boolean;
}

/**
 * Minimal but safe Markdown parser for Awesome Lists.
 *
 * It understands `# Title`, `## Section` headings and
 * `[Name](https://github.com/owner/repo) - description` links. Every link that
 * does not point at `https://github.com/` is skipped, so a hostile list cannot
 * inject another scheme or another host. Repeated repositories are merged and
 * counted instead of being imported twice.
 */
export function parseAwesomeMarkdownFallback(markdown: string): AwesomeImportModalPreview {
  const text = markdown ?? "";
  let truncatedReason: "bytes" | "entries" | null = null;
  let body = text;
  const bytes = utf8Length(text);
  if (bytes > AWESOME_IMPORT_MAX_BYTES) {
    // Keep roughly the first 512 KiB of characters, so a huge paste cannot
    // lock the dialog up.
    body = text.slice(0, Math.max(1, Math.floor((text.length * AWESOME_IMPORT_MAX_BYTES) / bytes)));
    truncatedReason = "bytes";
  }

  const lines = body.split(/\r?\n/);
  const headings: { level: number; text: string }[] = [];
  const byKey = new Map<string, MutableEntry>();
  let listTitle: string | null = null;
  let totalLinksScanned = 0;
  let skippedCount = 0;
  let duplicateMergedCount = 0;

  const currentSection = (): string => {
    if (headings.length === 0) return GENERAL_SECTION;
    return headings.map((heading) => heading.text).join(" / ");
  };

  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1) {
        if (!listTitle) listTitle = text;
        headings.length = 0;
      } else {
        while (headings.length > 0 && headings[headings.length - 1].level >= level) {
          headings.pop();
        }
        headings.push({ level, text });
      }
      continue;
    }

    const links = /\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
    let match = links.exec(line);
    while (match) {
      totalLinksScanned += 1;
      const label = match[1].trim();
      const url = match[2].trim();
      const tail = line.slice(match.index + match[0].length);

      if (!url.startsWith(GITHUB_PREFIX)) {
        // `javascript:`, `data:`, `file:`, plain http and every other host
        // are refused here.
        skippedCount += 1;
        match = links.exec(line);
        continue;
      }
      const path = url.slice(GITHUB_PREFIX.length).split(/[?#]/)[0];
      const segments = path.split("/").filter(Boolean);
      if (segments.length < 2) {
        skippedCount += 1;
        match = links.exec(line);
        continue;
      }
      const owner = segments[0];
      const repo = segments[1].replace(/\.git$/i, "");
      if (!OWNER_REPO.test(owner) || !OWNER_REPO.test(repo)) {
        skippedCount += 1;
        match = links.exec(line);
        continue;
      }

      const fullName = `${owner}/${repo}`;
      const key = fullName.toLowerCase();
      const section = currentSection();
      const existing = byKey.get(key);
      if (existing) {
        duplicateMergedCount += 1;
        if (!existing.sections.includes(section)) existing.sections.push(section);
        const tag = toTag(section);
        if (!existing.suggestedTags.includes(tag)) existing.suggestedTags.push(tag);
        if (!existing.description && tail) existing.description = cleanDescription(tail);
        match = links.exec(line);
        continue;
      }

      if (byKey.size >= AWESOME_IMPORT_MAX_ENTRIES) {
        truncatedReason = truncatedReason === "bytes" ? "bytes" : "entries";
        break;
      }

      const displayTitle = label && label !== url ? label : fullName;
      byKey.set(key, {
        fullName,
        url: `${GITHUB_PREFIX}${fullName}`,
        displayTitle,
        description: cleanDescription(tail),
        sections: [section],
        suggestedTags: [toTag(section)],
        alreadyStarred: false,
      });
      match = links.exec(line);
    }
    if (truncatedReason === "entries") break;
  }

  const entries: AwesomeImportModalEntry[] = [...byKey.values()].map((entry) => ({
    fullName: entry.fullName,
    url: entry.url,
    displayTitle: entry.displayTitle,
    description: entry.description,
    sections: [...entry.sections],
    suggestedTags: [...entry.suggestedTags],
    alreadyStarred: entry.alreadyStarred,
  }));

  const groups = new Map<string, { tag: string; names: string[] }>();
  for (const entry of entries) {
    for (const section of entry.sections) {
      const group = groups.get(section) ?? { tag: toTag(section), names: [] };
      if (!group.names.includes(entry.fullName)) group.names.push(entry.fullName);
      groups.set(section, group);
    }
  }
  const sectionGroups: AwesomeImportModalSectionGroup[] = [...groups.entries()]
    .map(([sectionPath, group]) => ({
      sectionPath,
      suggestedTag: group.tag,
      count: group.names.length,
      repoFullNames: [...group.names],
    }))
    .sort((a, b) => b.count - a.count || a.sectionPath.localeCompare(b.sectionPath));

  const alreadyStarredCount = entries.filter((entry) => entry.alreadyStarred).length;
  return {
    listTitle,
    entries,
    sectionGroups,
    totalLinksScanned,
    validCount: entries.length,
    newCount: entries.length - alreadyStarredCount,
    alreadyStarredCount,
    duplicateMergedCount,
    skippedCount,
    truncated: truncatedReason !== null,
    truncatedReason,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

type NoticeKind = "info" | "warn" | "error";

interface Notice {
  kind: NoticeKind;
  text: string;
}

/**
 * Modal that previews an Awesome List before it becomes part of the library.
 *
 * The user pastes Markdown or picks a file, the list is parsed into sections,
 * and every repository can be ticked, filtered by section and tagged with the
 * section the list author put it in.
 */
export function AwesomeListImportModal({
  open,
  locale,
  onParseMarkdown,
  onImport,
  onClose,
}: AwesomeListImportModalProps) {
  const copy = COPY[resolveAwesomeLocale(locale)];
  const [markdown, setMarkdown] = useState("");
  const [preview, setPreview] = useState<AwesomeImportModalPreview | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [hideStarred, setHideStarred] = useState(false);
  const [applySuggestedTags, setApplySuggestedTags] = useState(true);
  const [busy, setBusy] = useState(false);

  const panelRef = useDialogFocus<HTMLDivElement>(open, { onClose });
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Every opening starts from an empty sheet.
  useEffect(() => {
    if (!open) return;
    setMarkdown("");
    setPreview(null);
    setNotice(null);
    setSelected(new Set<string>());
    setActiveSection(null);
    setHideStarred(false);
    setApplySuggestedTags(true);
    setBusy(false);
  }, [open]);

  const parse = useCallback(
    (text: string) => {
      if (!text.trim()) {
        setPreview(null);
        setSelected(new Set<string>());
        setActiveSection(null);
        return;
      }
      try {
        const result = onParseMarkdown
          ? onParseMarkdown(text)
          : parseAwesomeMarkdownFallback(text);
        setPreview(result);
        // Everything that is not starred yet comes pre-selected.
        setSelected(
          new Set(result.entries.filter((entry) => !entry.alreadyStarred).map((entry) => entry.fullName)),
        );
        setActiveSection(null);
      } catch {
        setPreview(null);
        setSelected(new Set<string>());
        setNotice({ kind: "error", text: copy.parseFailed });
      }
    },
    [copy.parseFailed, onParseMarkdown],
  );

  const entries = preview?.entries ?? [];

  const sectionGroups = useMemo<AwesomeImportModalSectionGroup[]>(() => {
    if (preview && preview.sectionGroups.length > 0) return [...preview.sectionGroups];
    const groups = new Map<string, { tag: string; names: string[] }>();
    for (const entry of entries) {
      for (const section of entry.sections) {
        const group = groups.get(section) ?? { tag: toTag(section), names: [] };
        if (!group.names.includes(entry.fullName)) group.names.push(entry.fullName);
        groups.set(section, group);
      }
    }
    return [...groups.entries()]
      .map(([sectionPath, group]) => ({
        sectionPath,
        suggestedTag: group.tag,
        count: group.names.length,
        repoFullNames: [...group.names],
      }))
      .sort((a, b) => b.count - a.count || a.sectionPath.localeCompare(b.sectionPath));
  }, [entries, preview]);

  const visibleEntries = useMemo(
    () =>
      entries.filter((entry) => {
        if (hideStarred && entry.alreadyStarred) return false;
        if (activeSection && !entry.sections.includes(activeSection)) return false;
        return true;
      }),
    [entries, hideStarred, activeSection],
  );

  const selectedEntries = useMemo(
    () => entries.filter((entry) => selected.has(entry.fullName)),
    [entries, selected],
  );

  const toggleEntry = (fullName: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(fullName)) next.delete(fullName);
      else next.add(fullName);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelected(new Set(visibleEntries.map((entry) => entry.fullName)));
  };

  const clearAll = () => {
    setSelected(new Set<string>());
  };

  const readFile = async (file: File) => {
    if (file.size > AWESOME_IMPORT_MAX_BYTES) {
      setNotice({ kind: "warn", text: copy.fileTooLarge });
      return;
    }
    try {
      const text = await file.text();
      setMarkdown(text);
      setNotice({ kind: "info", text: format(copy.fileLoaded, { name: file.name }) });
      parse(text);
    } catch {
      setNotice({ kind: "error", text: copy.fileUnreadable });
    }
  };

  const submit = async () => {
    if (selectedEntries.length === 0) return;
    setBusy(true);
    try {
      await onImport(selectedEntries, applySuggestedTags);
      onClose();
    } catch {
      setNotice({ kind: "error", text: copy.importFailed });
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const truncatedText = preview?.truncated
    ? preview.truncatedReason === "entries"
      ? copy.truncatedEntries
      : copy.truncatedBytes
    : null;

  const panel = (
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        data-testid="awesome-list-import-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-[calc(100dvh-32px)] w-full max-w-[760px] flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-5 pr-3"
        >
          <div className="min-w-0">
            <h2 className="heading-section m-0 truncate" style={{ fontSize: 15 }}>
              {copy.title}
            </h2>
            <p className="m-0 mt-0.5 text-[12px] leading-snug text-[var(--ink-secondary)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={copy.close}
          >
            <X size={15} weight="regular" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-[13px]">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label
              htmlFor="awesome-import-markdown"
              className="text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              {copy.pasteLabel}
            </label>
            <textarea
              id="awesome-import-markdown"
              data-testid="awesome-import-markdown"
              value={markdown}
              onChange={(event) => {
                const text = event.target.value;
                setMarkdown(text);
                setNotice(null);
                parse(text);
              }}
              spellCheck={false}
              className="field-input min-h-[120px] resize-y font-mono-code text-[12.5px]"
              placeholder={copy.pasteHint}
            />
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              data-testid="awesome-import-file"
              className="hidden"
              aria-label={copy.fileButton}
              onChange={(event) => {
                const input = event.target as HTMLInputElement;
                const file = input.files?.[0];
                input.value = "";
                if (file) void readFile(file);
              }}
            />
            <button
              type="button"
              className="btn-secondary"
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadSimple size={14} weight="regular" />
              {copy.fileButton}
            </button>
            <span className="min-w-0 text-[12px] text-[var(--ink-muted)]">{copy.pasteHint}</span>
          </div>

          {notice && (
            <p
              role="status"
              data-testid="awesome-import-notice"
              className="m-0 rounded-[var(--radius-sm)] border border-[var(--border)] px-3 py-2 text-[12.5px]"
              style={{
                background:
                  notice.kind === "error"
                    ? "var(--status-danger-soft)"
                    : notice.kind === "warn"
                      ? "var(--status-warn-soft)"
                      : "var(--well-bg)",
                color:
                  notice.kind === "error"
                    ? "var(--status-danger)"
                    : notice.kind === "warn"
                      ? "var(--status-warn)"
                      : "var(--ink-secondary)",
              }}
            >
              {notice.text}
            </p>
          )}

          {preview && (
            <>
              <section
                aria-label={copy.statsLabel}
                data-testid="awesome-import-stats"
                className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--ink-secondary)]"
              >
                <span data-testid="awesome-import-stat-found">
                  {format(copy.statFound, { count: preview.validCount })}
                </span>
                <span data-testid="awesome-import-stat-new">
                  {format(copy.statNew, { count: preview.newCount })}
                </span>
                <span data-testid="awesome-import-stat-starred">
                  {format(copy.statStarred, { count: preview.alreadyStarredCount })}
                </span>
                <span data-testid="awesome-import-stat-merged">
                  {format(copy.statMerged, { count: preview.duplicateMergedCount })}
                </span>
                <span data-testid="awesome-import-stat-skipped">
                  {format(copy.statSkipped, { count: preview.skippedCount })}
                </span>
              </section>

              {preview.summaryText && (
                <p
                  data-testid="awesome-import-summary"
                  className="m-0 text-[12.5px] leading-snug text-[var(--ink-secondary)]"
                >
                  {preview.summaryText}
                </p>
              )}

              {truncatedText && (
                <p
                  role="status"
                  data-testid="awesome-import-truncated"
                  className="m-0 rounded-[var(--radius-sm)] px-3 py-2 text-[12.5px]"
                  style={{ background: "var(--status-warn-soft)", color: "var(--status-warn)" }}
                >
                  {truncatedText}
                </p>
              )}

              {preview.listTitle && (
                <p className="m-0 text-[12.5px] text-[var(--ink-muted)]">
                  <span className="text-[var(--ink-secondary)]">{copy.listTitleLabel}:</span>{" "}
                  {preview.listTitle}
                </p>
              )}

              {sectionGroups.length > 0 && (
                <div
                  role="group"
                  aria-label={copy.sectionsLabel}
                  data-testid="awesome-import-sections"
                  className="flex min-w-0 flex-wrap gap-1.5"
                >
                  <button
                    type="button"
                    data-testid="awesome-import-section-all"
                    aria-pressed={activeSection === null}
                    onClick={() => setActiveSection(null)}
                    className={`rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                      activeSection === null
                        ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--ink)]"
                        : "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]"
                    }`}
                  >
                    {copy.sectionAll}
                    <span className="tabular ml-1.5 text-[11px] text-[var(--ink-muted)]">
                      {entries.length}
                    </span>
                  </button>
                  {sectionGroups.map((group) => {
                    const active = activeSection === group.sectionPath;
                    return (
                      <button
                        key={group.sectionPath}
                        type="button"
                        data-testid={`awesome-import-section-${group.sectionPath}`}
                        aria-pressed={active}
                        onClick={() => setActiveSection(active ? null : group.sectionPath)}
                        className={`max-w-full break-words rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                          active
                            ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--ink)]"
                            : "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)]"
                        }`}
                      >
                        {group.sectionPath}
                        <span className="tabular ml-1.5 text-[11px] text-[var(--ink-muted)]">
                          {group.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    data-testid="awesome-import-hide-starred"
                    checked={hideStarred}
                    onChange={(event) => setHideStarred(event.target.checked)}
                  />
                  {copy.hideStarred}
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    data-testid="awesome-import-apply-tags"
                    checked={applySuggestedTags}
                    onChange={(event) => setApplySuggestedTags(event.target.checked)}
                  />
                  {copy.applyTags}
                </label>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    className="btn-ghost"
                    data-testid="awesome-import-select-all"
                    onClick={selectAllVisible}
                  >
                    {copy.selectAll}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    data-testid="awesome-import-clear-all"
                    onClick={clearAll}
                  >
                    {copy.clearAll}
                  </button>
                </div>
              </div>

              {visibleEntries.length === 0 ? (
                <div
                  data-testid="awesome-import-empty"
                  className="flex min-w-0 flex-col items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border)] px-4 py-8 text-center"
                >
                  <p className="m-0 text-[13px] text-[var(--ink)]">{copy.emptyState}</p>
                  <p className="m-0 text-[12px] text-[var(--ink-muted)]">{copy.emptyStateHint}</p>
                </div>
              ) : (
                <ul
                  data-testid="awesome-import-list"
                  className="m-0 flex list-none flex-col gap-1.5 p-0"
                >
                  {visibleEntries.map((entry) => {
                    const checked = selected.has(entry.fullName);
                    const checkboxId = `awesome-import-entry-${entry.fullName.replace(/[^A-Za-z0-9_-]/g, "-")}`;
                    const repoUrl = awesomeRepoUrl(entry);
                    return (
                      <li
                        key={entry.fullName}
                        data-testid={`awesome-import-entry-${entry.fullName}`}
                        className="flex min-w-0 items-start gap-2.5 rounded-[var(--radius-sm)] border border-[var(--border)] px-2.5 py-2"
                        style={{ background: "var(--surface-subtle)" }}
                      >
                        <input
                          id={checkboxId}
                          type="checkbox"
                          className="mt-0.5 shrink-0"
                          checked={checked}
                          aria-label={format(copy.selectLabel, { repo: entry.fullName })}
                          onChange={() => toggleEntry(entry.fullName)}
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <label
                              htmlFor={checkboxId}
                              className="min-w-0 break-all text-[13px] text-[var(--ink)]"
                            >
                              {entry.fullName}
                            </label>
                            {repoUrl ? (
                              <a
                                href={repoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-w-0 break-words text-[12.5px] text-[var(--signal-accent)] underline"
                              >
                                {entry.displayTitle}
                              </a>
                            ) : (
                              <span className="min-w-0 break-words text-[12.5px] text-[var(--ink-secondary)]">
                                {entry.displayTitle}
                              </span>
                            )}
                            {entry.alreadyStarred && (
                              <span
                                data-testid={`awesome-import-starred-${entry.fullName}`}
                                className="rounded-full px-2 py-0.5 text-[11px]"
                                style={{ background: "var(--starlight-soft)", color: "var(--starlight-ink)" }}
                              >
                                {copy.alreadyStarred}
                              </span>
                            )}
                          </div>
                          {entry.description && (
                            <p className="m-0 break-words text-[12.5px] leading-snug text-[var(--ink-secondary)]">
                              {entry.description}
                            </p>
                          )}
                          {entry.suggestedTags.length > 0 && (
                            <ul
                              aria-label={copy.suggestedTagsLabel}
                              className="m-0 flex list-none flex-wrap gap-1 p-0"
                            >
                              {entry.suggestedTags.map((tag) => (
                                <li
                                  key={tag}
                                  data-testid={`awesome-import-tag-${entry.fullName}-${tag}`}
                                  className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)]"
                                >
                                  {tag}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          {!preview && (
            <div
              data-testid="awesome-import-empty"
              className="flex min-w-0 flex-col items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border)] px-4 py-8 text-center"
            >
              <p className="m-0 text-[13px] text-[var(--ink)]">{copy.emptyState}</p>
              <p className="m-0 text-[12px] text-[var(--ink-muted)]">{copy.emptyStateHint}</p>
            </div>
          )}
        </div>

        <div
          className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-5 py-3"
        >
          <span
            role="status"
            data-testid="awesome-import-selected-count"
            className="mr-auto text-[12px] text-[var(--ink-secondary)]"
          >
            {format(copy.selectedCount, { count: selectedEntries.length })}
          </span>
          <button type="button" className="btn-secondary" onClick={onClose}>
            {copy.cancel}
          </button>
          <button
            type="button"
            className="btn-primary"
            data-testid="awesome-import-confirm"
            disabled={selectedEntries.length === 0 || busy}
            onClick={() => void submit()}
          >
            {busy ? copy.importing : copy.importButton}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(panel, document.body);
}
