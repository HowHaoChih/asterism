import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, FileHtml, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useProgressiveWindow } from "../lib/useProgressiveWindow";

/**
 * BookmarkImportModal: turns a browser's exported `bookmarks.html` into Library entries.
 *
 * Parsing and importing belong to the caller (`onParseHtml`, `onConfirmImport`). The types
 * below mirror the output of the bookmark importer, so this file depends on no other package.
 * Its copy lives here too, which keeps the global five-locale bundle unchanged.
 */

export interface BookmarkImportRepoView {
  fullName: string;
  normalizedUrl: string;
  bookmarkTitle?: string;
  folderPath: readonly string[];
  suggestedTags: readonly string[];
  alreadyOwned?: boolean;
}

export interface BookmarkImportPreviewSuccess {
  ok: true;
  repos: readonly BookmarkImportRepoView[];
  stats: {
    totalLinksScanned: number;
    githubReposFound: number;
    newCount: number;
    alreadyOwnedCount: number;
    duplicateLinksMerged: number;
    nonGitHubLinksSkipped: number;
    truncated: boolean;
  };
  folderGroups: readonly { folder: string; count: number }[];
}

export interface BookmarkImportPreviewFailure {
  ok: false;
  code: "too_large" | "empty_input" | "no_github_repos";
  message: string;
}

export type BookmarkImportPreviewResult =
  | BookmarkImportPreviewSuccess
  | BookmarkImportPreviewFailure;

export interface BookmarkImportSubmission {
  repos: BookmarkImportRepoView[];
  applyFolderTags: boolean;
}

export interface BookmarkImportModalProps {
  open: boolean;
  locale?: string;
  isImporting?: boolean;
  onParseHtml: (rawHtml: string) => BookmarkImportPreviewResult;
  onConfirmImport: (submission: BookmarkImportSubmission) => void | Promise<void>;
  onClose: () => void;
}

/** Larger input is refused before it is read, so a wrong file cannot freeze the page. */
export const BOOKMARK_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const BOOKMARK_IMPORT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type BookmarkImportLocale = (typeof BOOKMARK_IMPORT_LOCALES)[number];

type ErrorKey =
  | BookmarkImportPreviewFailure["code"]
  | "wrong_type"
  | "read_failed"
  | "parse_failed"
  | "import_failed";

export interface BookmarkImportStrings {
  title: string;
  subtitle: string;
  close: string;
  dropHint: string;
  chooseFile: string;
  fileLimit: string;
  pasteLabel: string;
  pastePlaceholder: string;
  preview: string;
  reading: string;
  pastedSource: string;
  changeSource: string;
  previewLabel: string;
  statFound: string;
  statNew: string;
  statOwned: string;
  statSkipped: string;
  scanned: (links: string, merged: string) => string;
  truncated: string;
  applyTags: string;
  applyTagsHint: string;
  folders: string;
  allFolders: string;
  noFolder: string;
  selectAll: string;
  selectNew: string;
  deselectAll: string;
  selected: (n: string) => string;
  hiddenSelected: (n: string) => string;
  repoList: string;
  selectRepo: (name: string) => string;
  openRepo: (name: string) => string;
  badgeNew: string;
  badgeOwned: string;
  tags: string;
  showMore: (n: string) => string;
  cancel: string;
  importWithTags: (n: string) => string;
  importPlain: (n: string) => string;
  importing: string;
  imported: (n: string) => string;
  errors: Record<ErrorKey, string>;
}

export const BOOKMARK_IMPORT_STRINGS: Record<BookmarkImportLocale, BookmarkImportStrings> = {
  "zh-TW": {
    title: "匯入瀏覽器書籤",
    subtitle: "從 Chrome、Arc、Firefox 或 Safari 匯出的書籤檔找出 GitHub 專案，並以資料夾名稱建議標籤。",
    close: "關閉",
    dropHint: "將 bookmarks.html 拖到這裡，或",
    chooseFile: "選擇書籤檔",
    fileLimit: "支援 .html 與 .htm，上限 10 MiB",
    pasteLabel: "或貼上書籤 HTML",
    pastePlaceholder: "在此貼上書籤檔的內容…",
    preview: "預覽",
    reading: "正在讀取書籤檔…",
    pastedSource: "貼上的內容",
    changeSource: "更換來源",
    previewLabel: "匯入預覽",
    statFound: "發現 GitHub 專案",
    statNew: "新收錄",
    statOwned: "已有",
    statSkipped: "略過非 GitHub",
    scanned: (links, merged) => `掃描 ${links} 個連結，合併 ${merged} 個重複`,
    truncated: "書籤數量過多，只列出前面的部分專案。",
    applyTags: "將書籤資料夾自動套用為標籤",
    applyTagsHint: "關閉後只匯入專案，不加標籤。",
    folders: "依資料夾篩選",
    allFolders: "全部資料夾",
    noFolder: "未分類",
    selectAll: "全選",
    selectNew: "僅選新專案",
    deselectAll: "取消全選",
    selected: (n) => `已選 ${n} 個`,
    hiddenSelected: (n) => `其中 ${n} 個在其他資料夾`,
    repoList: "找到的專案",
    selectRepo: (name) => `選取 ${name}`,
    openRepo: (name) => `在 GitHub 開啟 ${name}`,
    badgeNew: "新專案",
    badgeOwned: "已收錄",
    tags: "建議標籤",
    showMore: (n) => `顯示其餘 ${n} 個`,
    cancel: "取消",
    importWithTags: (n) => `以資料夾當標籤匯入 ${n} 個`,
    importPlain: (n) => `匯入 ${n} 個`,
    importing: "匯入中…",
    imported: (n) => `已匯入 ${n} 個專案。`,
    errors: {
      too_large: "內容超過 10 MiB 上限。請只匯出需要的書籤資料夾再試一次。",
      empty_input: "內容是空的。請選擇書籤檔，或貼上書籤 HTML。",
      no_github_repos: "找不到 GitHub 專案連結。請確認這是瀏覽器匯出的書籤檔。",
      wrong_type: "只支援 .html 或 .htm 檔案。",
      read_failed: "無法讀取這個檔案，請再試一次。",
      parse_failed: "無法解析這份書籤，請重新匯出後再試一次。",
      import_failed: "匯入失敗。你的選取仍保留，請再試一次。",
    },
  },
  "zh-CN": {
    title: "导入浏览器书签",
    subtitle: "从 Chrome、Arc、Firefox 或 Safari 导出的书签文件中找出 GitHub 项目，并用文件夹名称建议标签。",
    close: "关闭",
    dropHint: "将 bookmarks.html 拖到这里，或",
    chooseFile: "选择书签文件",
    fileLimit: "支持 .html 和 .htm，上限 10 MiB",
    pasteLabel: "或粘贴书签 HTML",
    pastePlaceholder: "在此粘贴书签文件的内容…",
    preview: "预览",
    reading: "正在读取书签文件…",
    pastedSource: "粘贴的内容",
    changeSource: "更换来源",
    previewLabel: "导入预览",
    statFound: "发现 GitHub 项目",
    statNew: "新收录",
    statOwned: "已有",
    statSkipped: "跳过非 GitHub",
    scanned: (links, merged) => `扫描 ${links} 个链接，合并 ${merged} 个重复`,
    truncated: "书签数量过多，只列出前面的部分项目。",
    applyTags: "将书签文件夹自动应用为标签",
    applyTagsHint: "关闭后只导入项目，不加标签。",
    folders: "按文件夹筛选",
    allFolders: "全部文件夹",
    noFolder: "未分类",
    selectAll: "全选",
    selectNew: "仅选新项目",
    deselectAll: "取消全选",
    selected: (n) => `已选 ${n} 个`,
    hiddenSelected: (n) => `其中 ${n} 个在其他文件夹`,
    repoList: "找到的项目",
    selectRepo: (name) => `选择 ${name}`,
    openRepo: (name) => `在 GitHub 打开 ${name}`,
    badgeNew: "新项目",
    badgeOwned: "已收录",
    tags: "建议标签",
    showMore: (n) => `显示其余 ${n} 个`,
    cancel: "取消",
    importWithTags: (n) => `用文件夹作标签导入 ${n} 个`,
    importPlain: (n) => `导入 ${n} 个`,
    importing: "导入中…",
    imported: (n) => `已导入 ${n} 个项目。`,
    errors: {
      too_large: "内容超过 10 MiB 上限。请只导出需要的书签文件夹再试一次。",
      empty_input: "内容是空的。请选择书签文件，或粘贴书签 HTML。",
      no_github_repos: "找不到 GitHub 项目链接。请确认这是浏览器导出的书签文件。",
      wrong_type: "只支持 .html 或 .htm 文件。",
      read_failed: "无法读取这个文件，请再试一次。",
      parse_failed: "无法解析这份书签，请重新导出后再试一次。",
      import_failed: "导入失败。你的选择仍然保留，请再试一次。",
    },
  },
  en: {
    title: "Import browser bookmarks",
    subtitle: "Find the GitHub projects in a bookmarks file from Chrome, Arc, Firefox or Safari, with tags suggested from your folders.",
    close: "Close",
    dropHint: "Drop bookmarks.html here, or",
    chooseFile: "Choose bookmarks file",
    fileLimit: ".html or .htm, up to 10 MiB",
    pasteLabel: "Or paste bookmarks HTML",
    pastePlaceholder: "Paste the contents of the bookmarks file here…",
    preview: "Preview",
    reading: "Reading the bookmarks file…",
    pastedSource: "Pasted content",
    changeSource: "Change source",
    previewLabel: "Import preview",
    statFound: "GitHub projects found",
    statNew: "New",
    statOwned: "Already in Library",
    statSkipped: "Non-GitHub skipped",
    scanned: (links, merged) => `Links scanned: ${links}. Duplicates merged: ${merged}.`,
    truncated: "There are too many bookmarks, so only the first projects are listed.",
    applyTags: "Apply bookmark folders as tags",
    applyTagsHint: "When off, projects are imported without tags.",
    folders: "Filter by folder",
    allFolders: "All folders",
    noFolder: "No folder",
    selectAll: "Select all",
    selectNew: "Select new only",
    deselectAll: "Deselect all",
    selected: (n) => `${n} selected`,
    hiddenSelected: (n) => `${n} in other folders`,
    repoList: "Projects found",
    selectRepo: (name) => `Select ${name}`,
    openRepo: (name) => `Open ${name} on GitHub`,
    badgeNew: "New",
    badgeOwned: "In Library",
    tags: "Suggested tags",
    showMore: (n) => `Show ${n} more`,
    cancel: "Cancel",
    importWithTags: (n) => `Import ${n} with folder tags`,
    importPlain: (n) => `Import ${n}`,
    importing: "Importing…",
    imported: (n) => `Projects imported: ${n}.`,
    errors: {
      too_large: "This is over the 10 MiB limit. Export only the bookmark folders you need and try again.",
      empty_input: "There is nothing to read. Choose a bookmarks file or paste bookmarks HTML.",
      no_github_repos: "No GitHub project links found. Check that this is a bookmarks file exported by a browser.",
      wrong_type: "Only .html and .htm files are supported.",
      read_failed: "This file could not be read. Try again.",
      parse_failed: "These bookmarks could not be parsed. Export them again and retry.",
      import_failed: "The import failed. Your selection is still here, so you can try again.",
    },
  },
  ja: {
    title: "ブラウザのブックマークを取り込む",
    subtitle: "Chrome、Arc、Firefox、Safari から書き出したブックマークで GitHub プロジェクトを探し、フォルダ名をタグとして提案します。",
    close: "閉じる",
    dropHint: "bookmarks.html をここにドロップ、または",
    chooseFile: "ファイルを選択",
    fileLimit: ".html と .htm に対応、最大 10 MiB",
    pasteLabel: "またはブックマークの HTML を貼り付け",
    pastePlaceholder: "ブックマークファイルの内容をここに貼り付け…",
    preview: "プレビュー",
    reading: "ブックマークを読み込んでいます…",
    pastedSource: "貼り付けた内容",
    changeSource: "別のファイルにする",
    previewLabel: "取り込みのプレビュー",
    statFound: "GitHub プロジェクト",
    statNew: "新規",
    statOwned: "登録済み",
    statSkipped: "GitHub 以外を除外",
    scanned: (links, merged) => `リンク ${links} 件を確認、重複 ${merged} 件を統合`,
    truncated: "ブックマークが多すぎるため、先頭のプロジェクトだけを表示しています。",
    applyTags: "ブックマークのフォルダをタグとして付ける",
    applyTagsHint: "オフにすると、タグを付けずに取り込みます。",
    folders: "フォルダで絞り込む",
    allFolders: "すべてのフォルダ",
    noFolder: "フォルダなし",
    selectAll: "すべて選択",
    selectNew: "新規のみ選択",
    deselectAll: "選択を解除",
    selected: (n) => `${n} 件を選択中`,
    hiddenSelected: (n) => `うち ${n} 件は別のフォルダ`,
    repoList: "見つかったプロジェクト",
    selectRepo: (name) => `${name} を選択`,
    openRepo: (name) => `${name} を GitHub で開く`,
    badgeNew: "新規",
    badgeOwned: "登録済み",
    tags: "提案タグ",
    showMore: (n) => `残り ${n} 件を表示`,
    cancel: "キャンセル",
    importWithTags: (n) => `フォルダをタグにして ${n} 件を取り込む`,
    importPlain: (n) => `${n} 件を取り込む`,
    importing: "取り込み中…",
    imported: (n) => `${n} 件のプロジェクトを取り込みました。`,
    errors: {
      too_large: "上限の 10 MiB を超えています。必要なフォルダだけを書き出して、もう一度お試しください。",
      empty_input: "内容が空です。ブックマークファイルを選ぶか、HTML を貼り付けてください。",
      no_github_repos: "GitHub プロジェクトのリンクが見つかりません。ブラウザから書き出したブックマークか確認してください。",
      wrong_type: "対応しているのは .html と .htm のファイルだけです。",
      read_failed: "ファイルを読み込めませんでした。もう一度お試しください。",
      parse_failed: "ブックマークを解析できませんでした。書き出し直してからお試しください。",
      import_failed: "取り込めませんでした。選択内容は残っているので、もう一度お試しください。",
    },
  },
  ko: {
    title: "브라우저 북마크 가져오기",
    subtitle: "Chrome, Arc, Firefox, Safari에서 내보낸 북마크에서 GitHub 프로젝트를 찾고 폴더 이름을 태그로 제안합니다.",
    close: "닫기",
    dropHint: "bookmarks.html을 여기에 놓거나",
    chooseFile: "북마크 파일 선택",
    fileLimit: ".html, .htm 지원, 최대 10 MiB",
    pasteLabel: "또는 북마크 HTML 붙여넣기",
    pastePlaceholder: "북마크 파일의 내용을 여기에 붙여넣으세요…",
    preview: "미리 보기",
    reading: "북마크 파일을 읽는 중…",
    pastedSource: "붙여넣은 내용",
    changeSource: "다른 파일 사용",
    previewLabel: "가져오기 미리 보기",
    statFound: "찾은 GitHub 프로젝트",
    statNew: "신규",
    statOwned: "이미 있음",
    statSkipped: "GitHub 외 제외",
    scanned: (links, merged) => `링크 ${links}개 확인, 중복 ${merged}개 병합`,
    truncated: "북마크가 너무 많아 앞부분의 프로젝트만 표시합니다.",
    applyTags: "북마크 폴더를 태그로 적용",
    applyTagsHint: "끄면 태그 없이 프로젝트만 가져옵니다.",
    folders: "폴더로 필터링",
    allFolders: "모든 폴더",
    noFolder: "폴더 없음",
    selectAll: "모두 선택",
    selectNew: "신규만 선택",
    deselectAll: "선택 해제",
    selected: (n) => `${n}개 선택됨`,
    hiddenSelected: (n) => `그중 ${n}개는 다른 폴더에 있음`,
    repoList: "찾은 프로젝트",
    selectRepo: (name) => `${name} 선택`,
    openRepo: (name) => `GitHub에서 ${name} 열기`,
    badgeNew: "신규",
    badgeOwned: "보관됨",
    tags: "제안 태그",
    showMore: (n) => `나머지 ${n}개 표시`,
    cancel: "취소",
    importWithTags: (n) => `폴더를 태그로 ${n}개 가져오기`,
    importPlain: (n) => `${n}개 가져오기`,
    importing: "가져오는 중…",
    imported: (n) => `프로젝트 ${n}개를 가져왔습니다.`,
    errors: {
      too_large: "10 MiB 제한을 넘었습니다. 필요한 북마크 폴더만 내보낸 뒤 다시 시도하세요.",
      empty_input: "내용이 비어 있습니다. 북마크 파일을 선택하거나 HTML을 붙여넣으세요.",
      no_github_repos: "GitHub 프로젝트 링크가 없습니다. 브라우저에서 내보낸 북마크 파일인지 확인하세요.",
      wrong_type: ".html과 .htm 파일만 지원합니다.",
      read_failed: "파일을 읽지 못했습니다. 다시 시도하세요.",
      parse_failed: "북마크를 분석하지 못했습니다. 다시 내보낸 뒤 시도하세요.",
      import_failed: "가져오지 못했습니다. 선택은 그대로 있으니 다시 시도하세요.",
    },
  },
};

/** Unknown and missing locales fall back to English. */
export function resolveBookmarkImportLocale(locale: string | undefined): BookmarkImportLocale {
  return BOOKMARK_IMPORT_LOCALES.find((candidate) => candidate === locale) ?? "en";
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const FULL_NAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

/** A link only when the URL is exactly this repository's GitHub page; otherwise plain text. */
function safeRepoUrl(repo: BookmarkImportRepoView): string | null {
  if (!FULL_NAME_PATTERN.test(repo.fullName) || typeof repo.normalizedUrl !== "string") return null;
  const expected = `https://github.com/${repo.fullName}`;
  const actual = repo.normalizedUrl.replace(/\/$/, "");
  return actual.toLowerCase() === expected.toLowerCase() ? expected : null;
}

function exceedsLimit(text: string): boolean {
  if (text.length > BOOKMARK_IMPORT_MAX_BYTES) return true;
  // UTF-8 needs at most three bytes per UTF-16 unit, so most text needs no exact count.
  if (text.length * 3 <= BOOKMARK_IMPORT_MAX_BYTES) return false;
  return new Blob([text]).size > BOOKMARK_IMPORT_MAX_BYTES;
}

const repoKey = (repo: BookmarkImportRepoView) => repo.fullName.toLowerCase();

const foldPath = (path: string) => path.split(/\s*[/>›]\s*/).filter(Boolean).join("/");

/** `folder` may be one folder's name or a whole path; an empty one means "outside any folder". */
function isInFolder(repo: BookmarkImportRepoView, folder: string): boolean {
  const path = repo.folderPath ?? [];
  if (folder.trim() === "") return path.length === 0;
  return path.includes(folder) || foldPath(path.join("/")) === foldPath(folder);
}

const TOUCH_HEIGHT = "min-h-9 [@media(hover:none)]:min-h-11";
const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

interface Preview {
  /** File name, or null for pasted content. */
  source: string | null;
  repos: BookmarkImportRepoView[];
  stats: BookmarkImportPreviewSuccess["stats"];
  folders: { folder: string; count: number }[];
}

function buildPreview(result: BookmarkImportPreviewSuccess, source: string | null): Preview {
  const seen = new Set<string>();
  const repos = result.repos.filter((repo) => {
    const key = repoKey(repo);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Counted here, so the number on a chip is always the number of rows it shows.
  const folders = [...new Set(result.folderGroups.map((group) => group.folder))]
    .map((folder) => ({ folder, count: repos.filter((repo) => isInFolder(repo, folder)).length }))
    .filter((group) => group.count > 0);
  return { source, repos, stats: result.stats, folders };
}

export function BookmarkImportModal(props: BookmarkImportModalProps) {
  // Mounting on open starts every visit from a clean slate.
  return props.open ? <BookmarkImportPanel {...props} /> : null;
}

function BookmarkImportPanel({
  locale,
  isImporting = false,
  onParseHtml,
  onConfirmImport,
  onClose,
}: BookmarkImportModalProps) {
  const lang = resolveBookmarkImportLocale(locale);
  const copy = BOOKMARK_IMPORT_STRINGS[lang];
  const number = useMemo(() => new Intl.NumberFormat(lang), [lang]);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const [text, setText] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [folder, setFolder] = useState<string | null>(null);
  const [applyFolderTags, setApplyFolderTags] = useState(true);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [importedCount, setImportedCount] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseButtonRef = useRef<HTMLButtonElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  /** Only the newest source may show its result; a slow older file is ignored. */
  const readToken = useRef(0);
  const submittingRef = useRef(false);
  const pressedBackdrop = useRef(false);

  const busy = isImporting || submitting;

  // The control that had focus is gone after a step change, so focus follows to the new step.
  const hasPreview = preview !== null;
  const hadPreview = useRef(false);
  useEffect(() => {
    if (hasPreview === hadPreview.current) return;
    hadPreview.current = hasPreview;
    (hasPreview ? previewRef.current : chooseButtonRef.current)?.focus({ preventScroll: true });
  }, [hasPreview]);

  /** Returns whether a preview could be shown. */
  const parse = (html: string, source: string | null): boolean => {
    if (html.trim() === "") {
      setError("empty_input");
      return false;
    }
    if (exceedsLimit(html)) {
      setError("too_large");
      return false;
    }
    let result: BookmarkImportPreviewResult;
    let next: Preview;
    try {
      result = onParseHtml(html);
      if (!result.ok) {
        setError(result.code in copy.errors ? result.code : "parse_failed");
        return false;
      }
      next = buildPreview(result, source);
    } catch {
      setError("parse_failed");
      return false;
    }
    if (next.repos.length === 0) {
      setError("no_github_repos");
      return false;
    }
    setPreview(next);
    setSelected(new Set(next.repos.filter((repo) => !repo.alreadyOwned).map(repoKey)));
    setFolder(null);
    setImportedCount(null);
    setError(null);
    setText("");
    return true;
  };

  const readFile = async (file: File) => {
    const token = ++readToken.current;
    setReading(false);
    if (!/\.html?$/i.test(file.name)) return setError("wrong_type");
    if (file.size > BOOKMARK_IMPORT_MAX_BYTES) return setError("too_large");
    setError(null);
    setReading(true);
    let html: string | null = null;
    try {
      html = await file.text();
    } catch {
      // Reported below, unless a newer source has taken over.
    }
    if (token !== readToken.current) return;
    setReading(false);
    if (html === null) setError("read_failed");
    else parse(html, file.name);
  };

  const parsePasted = (html: string) => {
    readToken.current++;
    setReading(false);
    return parse(html, null);
  };

  /** A paste is previewed at once and never enters the field, which a large one would freeze. */
  const handlePaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData("text/plain");
    if (!pasted) return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    const html = text.slice(0, selectionStart) + pasted + text.slice(selectionEnd);
    if (parsePasted(html) || exceedsLimit(html)) event.preventDefault();
  };

  const handleDrop = (event: ReactDragEvent) => {
    // Without this the browser would leave the app and open the dropped file.
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !preview && !busy) void readFile(file);
  };

  const changeSource = () => {
    setPreview(null);
    setError(null);
    setImportedCount(null);
  };

  const repos = preview?.repos ?? [];
  const visible = useMemo(() => {
    const all = preview?.repos ?? [];
    return folder === null ? all : all.filter((repo) => isInFolder(repo, folder));
  }, [preview, folder]);
  const visibleSelected = visible.filter((repo) => selected.has(repoKey(repo))).length;
  const hiddenSelected = selected.size - visibleSelected;
  const rows = useProgressiveWindow<HTMLLIElement>({
    total: visible.length,
    resetKey: folder === null ? "all" : `folder:${folder}`,
  });

  /** Applies to the rows of the current folder; the choices made in other folders stay. */
  const selectVisible = (wanted: (repo: BookmarkImportRepoView) => boolean) => {
    const next = new Set(selected);
    for (const repo of visible) {
      if (wanted(repo)) next.add(repoKey(repo));
      else next.delete(repoKey(repo));
    }
    setSelected(next);
    setImportedCount(null);
  };

  const toggleRepo = (key: string) => {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    setSelected(next);
    setImportedCount(null);
  };

  const confirm = async () => {
    const chosen = repos.filter((repo) => selected.has(repoKey(repo)));
    if (chosen.length === 0 || busy || submittingRef.current) return;
    submittingRef.current = true;
    setError(null);
    setImportedCount(null);
    try {
      const pending = onConfirmImport({ repos: chosen, applyFolderTags });
      // Without a promise the caller reports progress through `isImporting` instead.
      if (pending) {
        setSubmitting(true);
        await pending;
        setImportedCount(chosen.length);
      }
    } catch {
      setError("import_failed");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const chipClass = (active: boolean) =>
    `btn-press inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-solid px-3 text-[12.5px] disabled:cursor-not-allowed disabled:opacity-50 ${TOUCH_HEIGHT} ${FOCUS_RING} ${
      active
        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]"
        : "border-[var(--border-strong)] bg-transparent text-[var(--ink-secondary)]"
    }`;

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="bookmark-import-backdrop"
      // Selecting text and releasing outside the panel is not a request to close.
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedBackdrop.current) onClose();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (!preview) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-subtitle`}
        lang={lang}
        data-testid="bookmark-import-dialog"
        tabIndex={-1}
        className="dialog-surface flex max-h-full w-full min-w-0 max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3">
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="heading-section m-0" style={{ fontSize: 15 }}>
              {copy.title}
            </h2>
            <p id={`${id}-subtitle`} className="m-0 mt-1 text-[12.5px] text-[var(--ink-muted)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            data-testid="bookmark-import-close"
            className={`btn-ghost w-9 shrink-0 [@media(hover:none)]:w-11 ${TOUCH_HEIGHT} ${FOCUS_RING}`}
            style={{ padding: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 text-[13px]">
          {preview === null ? (
            <>
              <div
                data-testid="bookmark-import-dropzone"
                data-dragging={dragging}
                className={`flex min-w-0 flex-col items-center gap-2 rounded-[var(--radius-md)] border border-dashed px-3 py-6 text-center ${
                  dragging
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border-strong)] bg-[var(--surface-subtle)]"
                }`}
              >
                <FileHtml size={24} aria-hidden="true" className="text-[var(--ink-muted)]" />
                <p className="m-0 max-w-full break-words text-[var(--ink-secondary)]">{copy.dropHint}</p>
                <button
                  ref={chooseButtonRef}
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-describedby={`${id}-limit`}
                  data-testid="bookmark-import-choose"
                  className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  {copy.chooseFile}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".html,.htm,text/html"
                  hidden
                  data-testid="bookmark-import-file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void readFile(file);
                    // Lets the same file be chosen again after an error.
                    event.target.value = "";
                  }}
                />
                <p id={`${id}-limit`} className="m-0 text-[12px] text-[var(--ink-muted)]">
                  {copy.fileLimit}
                </p>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <label htmlFor={`${id}-paste`} className="font-medium text-[var(--ink-secondary)]">
                  {copy.pasteLabel}
                </label>
                <textarea
                  id={`${id}-paste`}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onPaste={handlePaste}
                  placeholder={copy.pastePlaceholder}
                  spellCheck={false}
                  rows={5}
                  data-testid="bookmark-import-paste"
                  className="field-input font-mono-code min-w-0 max-w-full resize-y px-2.5 py-2"
                />
                <button
                  type="button"
                  onClick={() => parsePasted(text)}
                  disabled={text.trim() === ""}
                  data-testid="bookmark-import-parse"
                  className={`btn-secondary self-end ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  {copy.preview}
                </button>
              </div>
            </>
          ) : (
            <section
              ref={previewRef}
              tabIndex={-1}
              aria-label={copy.previewLabel}
              data-testid="bookmark-import-preview"
              className="flex min-w-0 flex-col gap-3"
              // Focused by code only. Inline, because the global focus ring outranks utilities.
              style={{ outline: "none" }}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span
                  title={preview.source ?? undefined}
                  data-testid="bookmark-import-source"
                  className="min-w-0 truncate font-medium"
                >
                  {preview.source ?? copy.pastedSource}
                </span>
                <button
                  type="button"
                  onClick={changeSource}
                  disabled={busy}
                  data-testid="bookmark-import-change"
                  className={`btn-ghost shrink-0 ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  {copy.changeSource}
                </button>
              </div>

              <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ["found", copy.statFound, preview.stats.githubReposFound],
                    ["new", copy.statNew, preview.stats.newCount],
                    ["owned", copy.statOwned, preview.stats.alreadyOwnedCount],
                    ["skipped", copy.statSkipped, preview.stats.nonGitHubLinksSkipped],
                  ] as const
                ).map(([key, label, value]) => (
                  <div
                    key={key}
                    data-testid={`bookmark-import-stat-${key}`}
                    className="flex min-w-0 flex-col-reverse justify-end gap-0.5 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3 py-2"
                  >
                    <dt className="break-words text-[12px] text-[var(--ink-muted)]">{label}</dt>
                    <dd className="tabular m-0 text-[18px] font-semibold">{number.format(value)}</dd>
                  </div>
                ))}
              </dl>
              <p className="tabular m-0 text-[12px] text-[var(--ink-muted)]" data-testid="bookmark-import-scanned">
                {copy.scanned(
                  number.format(preview.stats.totalLinksScanned),
                  number.format(preview.stats.duplicateLinksMerged),
                )}
              </p>
              {preview.stats.truncated && (
                <p className="m-0 text-[12.5px] text-[var(--status-warn)]" data-testid="bookmark-import-truncated">
                  {copy.truncated}
                </p>
              )}

              <div className="flex min-w-0 flex-col">
                <label className={`flex min-w-0 cursor-pointer items-center gap-2 ${TOUCH_HEIGHT}`}>
                  <input
                    type="checkbox"
                    checked={applyFolderTags}
                    disabled={busy}
                    onChange={(event) => {
                      setApplyFolderTags(event.target.checked);
                      setImportedCount(null);
                    }}
                    aria-describedby={`${id}-tags-hint`}
                    data-testid="bookmark-import-apply-tags"
                    className={`m-0 h-4 w-4 shrink-0 accent-[var(--accent)] ${FOCUS_RING}`}
                  />
                  <span className="min-w-0 font-medium">{copy.applyTags}</span>
                </label>
                <p id={`${id}-tags-hint`} className="m-0 pl-6 text-[12px] text-[var(--ink-muted)]">
                  {copy.applyTagsHint}
                </p>
              </div>

              {preview.folders.length > 0 && (
                <div role="group" aria-label={copy.folders} className="flex min-w-0 flex-wrap gap-1.5">
                  {[{ folder: null, count: repos.length }, ...preview.folders].map((group) => {
                    const label =
                      group.folder === null ? copy.allFolders : group.folder.trim() || copy.noFolder;
                    return (
                      <button
                        key={group.folder === null ? "all" : `folder:${group.folder}`}
                        type="button"
                        aria-pressed={folder === group.folder}
                        title={label}
                        onClick={() => setFolder(group.folder)}
                        data-testid="bookmark-import-folder"
                        className={chipClass(folder === group.folder)}
                      >
                        <span className="min-w-0 max-w-[220px] truncate">{label}</span>{" "}
                        <span className="tabular shrink-0">{number.format(group.count)}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectVisible(() => true)}
                  disabled={busy}
                  data-testid="bookmark-import-select-all"
                  className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  {copy.selectAll}
                </button>
                <button
                  type="button"
                  onClick={() => selectVisible((repo) => !repo.alreadyOwned)}
                  disabled={busy}
                  data-testid="bookmark-import-select-new"
                  className={`btn-secondary ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  {copy.selectNew}
                </button>
                <button
                  type="button"
                  onClick={() => selectVisible(() => false)}
                  disabled={busy}
                  data-testid="bookmark-import-deselect-all"
                  className={`btn-ghost ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                >
                  {copy.deselectAll}
                </button>
                <span
                  role="status"
                  data-testid="bookmark-import-selected"
                  className="tabular min-w-0 text-[12.5px] text-[var(--ink-secondary)]"
                >
                  {copy.selected(number.format(selected.size))}
                  {hiddenSelected > 0 && ` · ${copy.hiddenSelected(number.format(hiddenSelected))}`}
                </span>
              </div>

              <ul aria-label={copy.repoList} className="m-0 flex min-w-0 list-none flex-col p-0">
                {visible.slice(0, rows.mounted).map((repo) => {
                  const key = repoKey(repo);
                  const href = safeRepoUrl(repo);
                  const path = (repo.folderPath ?? []).join(" / ");
                  const detail = [repo.bookmarkTitle, path].filter(Boolean).join(" · ");
                  const tags = applyFolderTags ? [...new Set(repo.suggestedTags ?? [])] : [];
                  return (
                    <li
                      key={key}
                      data-testid="bookmark-import-row"
                      data-repo={repo.fullName}
                      className="flex min-w-0 items-start gap-1 border-0 border-t border-solid border-[var(--divider)] py-1.5"
                    >
                      {/* The label only enlarges the tap target; the name comes from aria-label. */}
                      <label className="-ml-1.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center [@media(hover:none)]:h-11 [@media(hover:none)]:w-11">
                        <input
                          type="checkbox"
                          checked={selected.has(key)}
                          disabled={busy}
                          onChange={() => toggleRepo(key)}
                          aria-label={copy.selectRepo(repo.fullName)}
                          className={`m-0 h-4 w-4 accent-[var(--accent)] ${FOCUS_RING}`}
                        />
                      </label>
                      <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
                        <div className="flex min-w-0 items-center gap-2">
                          {href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={repo.fullName}
                              aria-label={copy.openRepo(repo.fullName)}
                              className={`min-w-0 truncate font-medium text-[var(--accent)] underline ${FOCUS_RING}`}
                            >
                              {repo.fullName}
                            </a>
                          ) : (
                            <span title={repo.fullName} className="min-w-0 truncate font-medium">
                              {repo.fullName}
                            </span>
                          )}
                          <span className={`ml-auto shrink-0 ${repo.alreadyOwned ? "badge-subtle" : "badge-starlight"}`}>
                            {repo.alreadyOwned ? copy.badgeOwned : copy.badgeNew}
                          </span>
                        </div>
                        {detail && (
                          <span title={detail} className="min-w-0 truncate text-[12px] text-[var(--ink-muted)]">
                            {detail}
                          </span>
                        )}
                        {tags.length > 0 && (
                          <ul
                            aria-label={copy.tags}
                            data-testid="bookmark-import-tags"
                            className="m-0 flex min-w-0 list-none flex-wrap gap-1 p-0"
                          >
                            {tags.map((tag) => (
                              <li
                                key={tag}
                                title={tag}
                                className="font-mono-code max-w-full truncate rounded-[var(--radius-xs)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11.5px] text-[var(--ink-secondary)]"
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
                {rows.mounted < visible.length && (
                  <li ref={rows.endRef} className="flex justify-center py-2">
                    <button
                      type="button"
                      onClick={rows.showMore}
                      data-testid="bookmark-import-more"
                      className={`btn-ghost ${TOUCH_HEIGHT} ${FOCUS_RING}`}
                    >
                      {copy.showMore(number.format(visible.length - rows.mounted))}
                    </button>
                  </li>
                )}
              </ul>
            </section>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3">
          <div className="min-w-0 flex-1 basis-full text-[12.5px] empty:hidden sm:basis-0">
            {error !== null && (
              <p role="alert" data-testid="bookmark-import-error" className="m-0 text-[var(--status-danger)]">
                {copy.errors[error]}
              </p>
            )}
            {(reading || importedCount !== null) && (
              <p role="status" data-testid="bookmark-import-status" className="m-0 text-[var(--ink-secondary)]">
                {reading ? copy.reading : copy.imported(number.format(importedCount ?? 0))}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="bookmark-import-cancel"
            className={`btn-ghost ${TOUCH_HEIGHT} ${FOCUS_RING}`}
          >
            {importedCount === null ? copy.cancel : copy.close}
          </button>
          {preview !== null && (
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={selected.size === 0 || busy || importedCount !== null}
              aria-busy={busy}
              data-testid="bookmark-import-confirm"
              className={`btn-primary max-w-full ${TOUCH_HEIGHT} ${FOCUS_RING}`}
              style={{ whiteSpace: "normal" }}
            >
              <Check size={15} weight="bold" aria-hidden="true" className="shrink-0" />
              {busy
                ? copy.importing
                : (applyFolderTags ? copy.importWithTags : copy.importPlain)(number.format(selected.size))}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
