/**
 * Notes vault studio: browse a whole Obsidian / Logseq / Notion vault before
 * exporting it.
 *
 * The dialog is presentation only. The caller builds the vault through
 * `onBuildVault`; the dialog shows the folder tree, previews one file at a time
 * and copies or downloads the result. It mirrors the shapes of the core vault
 * engine without importing it, and keeps its own five-locale copy.
 *
 * File content is untrusted: it is only ever rendered as text in a read-only
 * code element. A library can hold thousands of notes, so only the rows near
 * the visible part of the list are mounted.
 */

import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowSquareOut,
  Check,
  Copy,
  DownloadSimple,
  FileText,
  FolderOpen,
  Warning,
  X,
} from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

export interface VaultPreviewFile {
  relativePath: string;
  content: string;
}

export interface VaultBuildResultView {
  files: readonly VaultPreviewFile[];
  stats: {
    repoPageCount: number;
    topicMocCount: number;
    totalFiles: number;
    skippedCount: number;
  };
}

export interface NotesVaultExportModalProps {
  open: boolean;
  defaultVaultTitle?: string;
  locale?: string;
  /** Synchronous and pure; called again whenever an option or its identity changes. */
  onBuildVault: (options: {
    vaultTitle: string;
    /** Off until the reader asks for it: notes are private. */
    includeNotes: boolean;
    includeUnannotated: boolean;
    redactSecrets: boolean;
    locale: string;
  }) => VaultBuildResultView;
  /** Without it, the dialog downloads every file merged into one Markdown file. */
  onDownloadAll?: (result: VaultBuildResultView, vaultTitle: string) => void | Promise<void>;
  /**
   * Writes the vault to a local folder and resolves to where it went. Desktop only: without it, the
   * dialog has no button for it.
   */
  onSaveToFolder?: (
    result: VaultBuildResultView,
    vaultTitle: string,
  ) => Promise<{ folderName: string; fileCount: number }>;
  /** Shows a saved folder in the file manager. Desktop only, like `onSaveToFolder`. */
  onOpenFolder?: (folderName: string) => Promise<void>;
  onClose: () => void;
}

export const NOTES_VAULT_MAX_TITLE = 120;

/* -------------------------------------------------------------------------- */
/* Copy                                                                       */
/* -------------------------------------------------------------------------- */

export const NOTES_VAULT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type NotesVaultLocale = (typeof NOTES_VAULT_LOCALES)[number];

export interface NotesVaultStrings {
  title: string;
  subtitle: string;
  close: string;
  vaultTitleLabel: string;
  defaultVaultTitle: string;
  includeNotes: string;
  includeNotesHint: string;
  notesOffHint: string;
  notesOffEmptyHint: string;
  includeUnannotated: string;
  includeUnannotatedHint: string;
  redactSecrets: string;
  redactSecretsHint: string;
  redactOffWarning: string;
  statRepoPages: string;
  statTopicMocs: string;
  statTotalFiles: string;
  statSkipped: string;
  filesLabel: string;
  previewLabel: string;
  empty: string;
  emptyHint: string;
  buildFailed: string;
  copyFile: string;
  copyAll: string;
  copied: string;
  copyFailed: string;
  downloadAll: string;
  downloaded: string;
  downloadFailed: string;
  mergedHint: string;
  saveToFolder: string;
  savingToFolder: string;
  /** Holds `{count}` and `{folder}`. */
  savedToFolder: string;
  saveToFolderFailed: string;
  openFolder: string;
  /** Holds `{folder}`. */
  openFolderFailed: string;
}

export const NOTES_VAULT_STRINGS: Record<NotesVaultLocale, NotesVaultStrings> = {
  "zh-TW": {
    title: "知識庫匯出工作室",
    subtitle: "先逐一預覽每個檔案，再匯出到 Obsidian、Logseq 或 Notion。",
    close: "關閉",
    vaultTitleLabel: "知識庫標題",
    defaultVaultTitle: "Asterism 知識庫",
    includeNotes: "納入私人筆記",
    includeNotesHint: "把你寫的筆記放進匯出檔。",
    notesOffHint: "私人筆記不會匯出。",
    notesOffEmptyHint: "可以開啟「納入私人筆記」或「納入未寫筆記的星標」。",
    includeUnannotated: "納入未寫筆記的星標",
    includeUnannotatedHint: "也為還沒有筆記的專案建立頁面。",
    redactSecrets: "自動遮罩疑似金鑰",
    redactSecretsHint: "匯出前先遮住看起來像權杖或密碼的文字。",
    redactOffWarning: "遮罩已關閉，筆記中的金鑰會原樣匯出。",
    statRepoPages: "專案頁數",
    statTopicMocs: "主題 MOC 數",
    statTotalFiles: "總檔數",
    statSkipped: "略過",
    filesLabel: "知識庫檔案",
    previewLabel: "檔案預覽",
    empty: "目前沒有可匯出的檔案",
    emptyHint: "先為星標寫下筆記，或開啟「納入未寫筆記的星標」。",
    buildFailed: "無法建立知識庫，請調整選項後再試一次。",
    copyFile: "複製此檔案",
    copyAll: "複製全部（合併）",
    copied: "已複製",
    copyFailed: "無法複製，請在預覽中手動選取文字。",
    downloadAll: "下載整包知識庫",
    downloaded: "已開始下載",
    downloadFailed: "下載失敗，請再試一次。",
    mergedHint: "會下載成一個合併的 Markdown 檔。",
    saveToFolder: "存到本機資料夾",
    savingToFolder: "正在儲存…",
    savedToFolder: "已將 {count} 個檔案存到本機資料目錄的 exports/{folder}",
    saveToFolderFailed: "無法存到本機資料夾。請再試一次，或改用下載。",
    openFolder: "開啟資料夾",
    openFolderFailed: "無法開啟資料夾。檔案仍在本機資料目錄的 exports/{folder}",
  },
  "zh-CN": {
    title: "知识库导出工作室",
    subtitle: "先逐一预览每个文件，再导出到 Obsidian、Logseq 或 Notion。",
    close: "关闭",
    vaultTitleLabel: "知识库标题",
    defaultVaultTitle: "Asterism 知识库",
    includeNotes: "包含私人笔记",
    includeNotesHint: "把你写的笔记放进导出文件。",
    notesOffHint: "私人笔记不会导出。",
    notesOffEmptyHint: "可以开启“包含私人笔记”或“包含未写笔记的星标”。",
    includeUnannotated: "包含未写笔记的星标",
    includeUnannotatedHint: "也为还没有笔记的项目创建页面。",
    redactSecrets: "自动遮盖疑似密钥",
    redactSecretsHint: "导出前先遮住看起来像令牌或密码的文字。",
    redactOffWarning: "遮盖已关闭，笔记中的密钥会原样导出。",
    statRepoPages: "项目页数",
    statTopicMocs: "主题 MOC 数",
    statTotalFiles: "文件总数",
    statSkipped: "跳过",
    filesLabel: "知识库文件",
    previewLabel: "文件预览",
    empty: "目前没有可导出的文件",
    emptyHint: "先为星标写下笔记，或开启“包含未写笔记的星标”。",
    buildFailed: "无法创建知识库，请调整选项后重试。",
    copyFile: "复制此文件",
    copyAll: "复制全部（合并）",
    copied: "已复制",
    copyFailed: "无法复制，请在预览中手动选择文字。",
    downloadAll: "下载整个知识库",
    downloaded: "已开始下载",
    downloadFailed: "下载失败，请重试。",
    mergedHint: "会下载为一个合并的 Markdown 文件。",
    saveToFolder: "保存到本地文件夹",
    savingToFolder: "正在保存…",
    savedToFolder: "已将 {count} 个文件保存到本地数据目录的 exports/{folder}",
    saveToFolderFailed: "无法保存到本地文件夹。请重试，或改用下载。",
    openFolder: "打开文件夹",
    openFolderFailed: "无法打开文件夹。文件仍在本地数据目录的 exports/{folder}",
  },
  en: {
    title: "Notes vault studio",
    subtitle: "Preview every file before you export to Obsidian, Logseq or Notion.",
    close: "Close",
    vaultTitleLabel: "Vault title",
    defaultVaultTitle: "Asterism vault",
    includeNotes: "Include private notes",
    includeNotesHint: "The notes you wrote are part of the export.",
    notesOffHint: "Your private notes stay out of the export.",
    notesOffEmptyHint: "Turn on “Include private notes” or “Include stars without notes”.",
    includeUnannotated: "Include stars without notes",
    includeUnannotatedHint: "Also create pages for projects you have not written about.",
    redactSecrets: "Mask suspected secrets",
    redactSecretsHint: "Hide text that looks like a token or password before exporting.",
    redactOffWarning: "Masking is off. Secrets in your notes will be exported as written.",
    statRepoPages: "Project pages",
    statTopicMocs: "Topic MOCs",
    statTotalFiles: "Total files",
    statSkipped: "Skipped",
    filesLabel: "Vault files",
    previewLabel: "File preview",
    empty: "There are no files to export yet",
    emptyHint: "Write a note on a star, or turn on “Include stars without notes”.",
    buildFailed: "The vault could not be built. Change an option and try again.",
    copyFile: "Copy this file",
    copyAll: "Copy all as one file",
    copied: "Copied",
    copyFailed: "Could not copy. Select the text in the preview instead.",
    downloadAll: "Download whole vault",
    downloaded: "Download started",
    downloadFailed: "The download failed. Try again.",
    mergedHint: "Downloads as one merged Markdown file.",
    saveToFolder: "Save to local folder",
    savingToFolder: "Saving…",
    savedToFolder: "Files saved: {count}. Location: exports/{folder} in the local data folder",
    saveToFolderFailed: "Could not save to the local folder. Try again, or download the vault instead.",
    openFolder: "Open folder",
    openFolderFailed: "Could not open the folder. The files are still in exports/{folder} in the local data folder",
  },
  ja: {
    title: "ノート保管庫スタジオ",
    subtitle: "Obsidian、Logseq、Notion へ書き出す前に、すべてのファイルを確認できます。",
    close: "閉じる",
    vaultTitleLabel: "保管庫のタイトル",
    defaultVaultTitle: "Asterism 保管庫",
    includeNotes: "個人メモを含める",
    includeNotesHint: "自分で書いたメモも書き出します。",
    notesOffHint: "個人メモは書き出されません。",
    notesOffEmptyHint: "「個人メモを含める」または「ノートのないスターも含める」をオンにしてください。",
    includeUnannotated: "ノートのないスターも含める",
    includeUnannotatedHint: "まだノートを書いていないプロジェクトのページも作成します。",
    redactSecrets: "秘密情報らしき文字列を伏せる",
    redactSecretsHint: "トークンやパスワードに見える文字列を、書き出す前に隠します。",
    redactOffWarning: "伏せ字はオフです。ノート内の秘密情報がそのまま書き出されます。",
    statRepoPages: "プロジェクト",
    statTopicMocs: "トピック MOC",
    statTotalFiles: "ファイル総数",
    statSkipped: "スキップ",
    filesLabel: "保管庫のファイル",
    previewLabel: "ファイルのプレビュー",
    empty: "書き出せるファイルがまだありません",
    emptyHint: "スターにノートを書くか、「ノートのないスターも含める」をオンにしてください。",
    buildFailed: "保管庫を作成できませんでした。設定を変えてもう一度お試しください。",
    copyFile: "このファイルをコピー",
    copyAll: "すべてを 1 つにまとめてコピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした。プレビューの文字を選択してください。",
    downloadAll: "保管庫をまとめてダウンロード",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
    mergedHint: "1 つにまとめた Markdown ファイルとして保存します。",
    saveToFolder: "ローカルフォルダーに保存",
    savingToFolder: "保存しています…",
    savedToFolder: "{count} 件のファイルをローカルデータフォルダー内の exports/{folder} に保存しました",
    saveToFolderFailed: "ローカルフォルダーに保存できませんでした。もう一度試すか、ダウンロードをご利用ください。",
    openFolder: "フォルダーを開く",
    openFolderFailed: "フォルダーを開けませんでした。ファイルはローカルデータフォルダー内の exports/{folder} にあります",
  },
  ko: {
    title: "노트 보관함 스튜디오",
    subtitle: "Obsidian, Logseq, Notion으로 내보내기 전에 모든 파일을 미리 확인하세요.",
    close: "닫기",
    vaultTitleLabel: "보관함 제목",
    defaultVaultTitle: "Asterism 보관함",
    includeNotes: "개인 메모 포함",
    includeNotesHint: "직접 쓴 메모도 함께 내보냅니다.",
    notesOffHint: "개인 메모는 내보내지 않습니다.",
    notesOffEmptyHint: "‘개인 메모 포함’ 또는 ‘노트가 없는 스타 포함’을 켜세요.",
    includeUnannotated: "노트가 없는 스타 포함",
    includeUnannotatedHint: "아직 노트를 쓰지 않은 프로젝트의 페이지도 만듭니다.",
    redactSecrets: "비밀 정보로 보이는 텍스트 가리기",
    redactSecretsHint: "토큰이나 비밀번호로 보이는 텍스트를 내보내기 전에 가립니다.",
    redactOffWarning: "가리기가 꺼져 있어 노트의 비밀 정보가 그대로 내보내집니다.",
    statRepoPages: "프로젝트 페이지",
    statTopicMocs: "주제 MOC",
    statTotalFiles: "전체 파일",
    statSkipped: "건너뜀",
    filesLabel: "보관함 파일",
    previewLabel: "파일 미리보기",
    empty: "아직 내보낼 파일이 없습니다",
    emptyHint: "스타에 노트를 쓰거나 ‘노트가 없는 스타 포함’을 켜세요.",
    buildFailed: "보관함을 만들지 못했습니다. 옵션을 바꾼 뒤 다시 시도하세요.",
    copyFile: "이 파일 복사",
    copyAll: "모두 하나로 복사",
    copied: "복사됨",
    copyFailed: "복사하지 못했습니다. 미리보기에서 텍스트를 직접 선택하세요.",
    downloadAll: "보관함 전체 다운로드",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요.",
    mergedHint: "하나로 합친 Markdown 파일로 저장합니다.",
    saveToFolder: "로컬 폴더에 저장",
    savingToFolder: "저장하는 중…",
    savedToFolder: "로컬 데이터 폴더의 exports/{folder}에 파일 {count}개를 저장했습니다",
    saveToFolderFailed: "로컬 폴더에 저장하지 못했습니다. 다시 시도하거나 다운로드를 이용하세요.",
    openFolder: "폴더 열기",
    openFolderFailed: "폴더를 열지 못했습니다. 파일은 로컬 데이터 폴더의 exports/{folder}에 있습니다",
  },
};

/** Unknown and malformed locales fall back to English. */
export function resolveNotesVaultLocale(input: unknown): NotesVaultLocale {
  if (typeof input !== "string") return "en";
  const tag = input.trim().replace(/_/g, "-").toLowerCase();
  const [language, ...subtags] = tag.split("-");
  if (language === "zh") {
    if (subtags.includes("hans")) return "zh-CN";
    return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
  }
  return language === "ja" || language === "ko" ? language : "en";
}

/* -------------------------------------------------------------------------- */
/* Built-in download                                                          */
/* -------------------------------------------------------------------------- */

/** A file name that is valid on every desktop system and keeps CJK titles readable. */
export function notesVaultFilename(vaultTitle: string): string {
  const slug = Array.from(
    vaultTitle
      .replace(/[\p{Cc}\p{Cf}\p{Cs}<>:"/\\|?*]+/gu, " ")
      .trim()
      .replace(/[\s.]+/g, "-")
      .replace(/^-+/, ""),
  )
    .slice(0, 60)
    .join("")
    .replace(/-+$/, "");
  return `${slug || "asterism"}-vault.md`;
}

/** Every file in one Markdown document, each preceded by a comment naming its path. */
export function mergeVaultFiles(files: readonly VaultPreviewFile[]): string {
  return files
    .map(({ relativePath, content }) => {
      // A path must not be able to end the comment or start a new line. Dashes are harmless
      // without the ">", and the core engine writes "owner--repo.md".
      const path = relativePath.replace(/[\p{Cc}<>]/gu, " ");
      return `<!-- file: ${path} -->\n\n${content.trimEnd()}\n`;
    })
    .join("\n");
}

/* -------------------------------------------------------------------------- */
/* File tree                                                                  */
/* -------------------------------------------------------------------------- */

type TreeRow =
  | { kind: "folder"; folder: string; count: number }
  | { kind: "file"; name: string; path: string; nested: boolean; fileIndex: number };

interface VaultTree {
  /** Files in display order: root files first, then folder by folder. */
  files: VaultPreviewFile[];
  rows: TreeRow[];
  /** Row position of each entry in `files`. */
  rowOfFile: number[];
}

function buildTree(files: readonly VaultPreviewFile[]): VaultTree {
  const folders = new Map<string, VaultPreviewFile[]>([["", []]]);
  for (const file of files) {
    const folder = file.relativePath.slice(0, Math.max(0, file.relativePath.lastIndexOf("/")));
    const siblings = folders.get(folder);
    if (siblings) siblings.push(file);
    else folders.set(folder, [file]);
  }

  const tree: VaultTree = { files: [], rows: [], rowOfFile: [] };
  for (const [folder, siblings] of folders) {
    if (folder) tree.rows.push({ kind: "folder", folder, count: siblings.length });
    for (const file of siblings) {
      tree.rowOfFile.push(tree.rows.length);
      tree.rows.push({
        kind: "file",
        name: file.relativePath.slice(file.relativePath.lastIndexOf("/") + 1) || file.relativePath,
        path: file.relativePath,
        nested: folder !== "",
        fileIndex: tree.files.length,
      });
      tree.files.push(file);
    }
  }
  return tree;
}

/** The dialog is at most 760px high, so this always covers the visible rows. */
const MOUNTED_ROWS = 48;
const OVERSCAN_ROWS = 10;

function FileList({
  tree,
  selectedIndex,
  label,
  onSelect,
}: {
  tree: VaultTree;
  selectedIndex: number;
  label: string;
  onSelect: (index: number) => void;
}) {
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [topRow, setTopRow] = useState(0);
  const [rowHeight] = useState(() =>
    window.matchMedia?.("(hover: none)")?.matches ? 44 : 32,
  );

  const selectedRow = tree.rowOfFile[selectedIndex];

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // Bring the folder name along when the first file of a folder is selected.
    const firstRow = tree.rows[selectedRow - 1]?.kind === "folder" ? selectedRow - 1 : selectedRow;
    const top = firstRow * rowHeight;
    const bottom = (selectedRow + 1) * rowHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    // Only a moved selection may scroll the list, never a rebuild that left it in place.
  }, [selectedRow, rowHeight]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const last = tree.files.length - 1;
    let next: number;
    if (event.key === "ArrowDown") next = Math.min(selectedIndex + 1, last);
    else if (event.key === "ArrowUp") next = Math.max(selectedIndex - 1, 0);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    if (next !== selectedIndex) onSelect(next);
  };

  const start = Math.max(0, Math.min(topRow - OVERSCAN_ROWS, tree.rows.length - MOUNTED_ROWS));
  const end = Math.min(tree.rows.length, start + MOUNTED_ROWS);
  const mounted = Array.from({ length: end - start }, (_, offset) => start + offset);
  // aria-activedescendant needs the selected row, even when it is scrolled away.
  if (selectedRow < start) mounted.unshift(selectedRow);
  else if (selectedRow >= end) mounted.push(selectedRow);

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${baseId}-${selectedIndex}`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(event) => setTopRow(Math.floor(event.currentTarget.scrollTop / rowHeight))}
      data-testid="notes-vault-files"
      className="h-44 min-w-0 overflow-y-auto overflow-x-hidden rounded-[var(--radius-md)] border border-solid border-[var(--border)] sm:h-auto sm:min-h-0"
      style={{ background: "var(--surface-subtle)", outlineOffset: -2 }}
    >
      <div role="presentation" className="relative" style={{ height: tree.rows.length * rowHeight }}>
        {mounted.map((rowIndex) => {
          const row = tree.rows[rowIndex];
          const position = { top: rowIndex * rowHeight, height: rowHeight };
          if (row.kind === "folder") {
            return (
              <div
                key={`folder-${row.folder}`}
                aria-hidden="true"
                title={row.folder}
                data-testid="notes-vault-folder"
                className="absolute inset-x-0 flex items-center gap-2 px-3 text-[12px] font-medium"
                style={{ ...position, color: "var(--ink-muted)" }}
              >
                <FolderOpen size={14} className="shrink-0" />
                <span className="min-w-0 truncate">{row.folder}/</span>
                <span className="tabular ml-auto shrink-0">{row.count}</span>
              </div>
            );
          }
          const selected = row.fileIndex === selectedIndex;
          return (
            <div
              key={`file-${row.fileIndex}`}
              id={`${baseId}-${row.fileIndex}`}
              role="option"
              aria-selected={selected}
              aria-label={row.path}
              aria-posinset={row.fileIndex + 1}
              aria-setsize={tree.files.length}
              title={row.path}
              onClick={() => onSelect(row.fileIndex)}
              className={`absolute inset-x-0 flex cursor-pointer items-center gap-2 pr-3 text-[12.5px] ${
                row.nested ? "pl-7" : "pl-3"
              } ${selected ? "font-medium" : "hover:bg-[var(--surface-active)]"}`}
              style={{
                ...position,
                color: selected ? "var(--ink)" : "var(--ink-secondary)",
                background: selected ? "var(--accent-soft)" : undefined,
                boxShadow: selected ? "inset 2px 0 0 var(--accent)" : undefined,
              }}
            >
              <FileText size={14} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate">{row.name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

const EMPTY_RESULT: VaultBuildResultView = {
  files: [],
  stats: { repoPageCount: 0, topicMocCount: 0, totalFiles: 0, skippedCount: 0 },
};

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

type Status = "copied" | "copyFailed" | "downloaded" | "downloadFailed";

type FolderSave =
  | { state: "saving" | "failed" }
  | { state: "saved"; fileCount: number; folderName: string; open?: "opening" | "failed" };

export function NotesVaultExportModal({ open, ...props }: NotesVaultExportModalProps) {
  // Mounting per opening restores the safe defaults (no notes, masking on) every time.
  return open ? <NotesVaultDialog {...props} /> : null;
}

function NotesVaultDialog({
  defaultVaultTitle,
  locale,
  onBuildVault,
  onDownloadAll,
  onSaveToFolder,
  onOpenFolder,
  onClose,
}: Omit<NotesVaultExportModalProps, "open">) {
  const activeLocale = resolveNotesVaultLocale(locale);
  const copy = NOTES_VAULT_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const [titleInput, setTitleInput] = useState(defaultVaultTitle ?? copy.defaultVaultTitle);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeUnannotated, setIncludeUnannotated] = useState(false);
  const [redactSecrets, setRedactSecrets] = useState(true);
  const [selection, setSelection] = useState({ index: 0, path: "" });
  const [status, setStatus] = useState<Status | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [folderSave, setFolderSave] = useState<FolderSave | null>(null);
  const saving = folderSave?.state === "saving";
  /** Bumped whenever the preview changes, so a late clipboard answer is ignored. */
  const previewVersion = useRef(0);

  // Deferred: a large library must not slow down typing.
  const vaultTitle =
    useDeferredValue(titleInput).trim() || defaultVaultTitle?.trim() || copy.defaultVaultTitle;

  const { result, failed } = useMemo(() => {
    try {
      const built = onBuildVault({
        vaultTitle,
        includeNotes,
        includeUnannotated,
        redactSecrets,
        locale: activeLocale,
      });
      return { result: built, failed: false };
    } catch {
      return { result: EMPTY_RESULT, failed: true };
    }
  }, [onBuildVault, vaultTitle, includeNotes, includeUnannotated, redactSecrets, activeLocale]);

  const tree = useMemo(() => buildTree(result.files), [result.files]);
  const isEmpty = tree.files.length === 0;

  // Keep the same file open across rebuilds; fall back to the first one.
  const selectedIndex =
    tree.files[selection.index]?.relativePath === selection.path
      ? selection.index
      : Math.max(0, tree.files.findIndex((file) => file.relativePath === selection.path));
  const selectedFile: VaultPreviewFile | undefined = tree.files[selectedIndex];

  useEffect(() => {
    previewVersion.current += 1;
    setStatus(null);
  }, [selectedFile?.relativePath, selectedFile?.content]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  const copyText = async (text: string) => {
    const version = previewVersion.current;
    let outcome: Status = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      outcome = "copyFailed";
    }
    if (version === previewVersion.current) setStatus(outcome);
  };

  const downloadVault = async () => {
    if (isEmpty || downloading) return;
    setDownloading(true);
    try {
      if (onDownloadAll) {
        await onDownloadAll(result, vaultTitle);
      } else {
        downloadTextFile({
          filename: notesVaultFilename(vaultTitle),
          content: mergeVaultFiles(tree.files),
          mimeType: "text/markdown;charset=utf-8",
        });
      }
      setStatus("downloaded");
    } catch {
      setStatus("downloadFailed");
    } finally {
      setDownloading(false);
    }
  };

  const saveToFolder = async () => {
    if (!onSaveToFolder || isEmpty || saving) return;
    setStatus(null);
    setFolderSave({ state: "saving" });
    try {
      const { fileCount, folderName } = await onSaveToFolder(result, vaultTitle);
      setFolderSave({ state: "saved", fileCount, folderName });
    } catch {
      setFolderSave({ state: "failed" });
    }
  };
  const openFolder = async (saved: Extract<FolderSave, { state: "saved" }>) => {
    if (!onOpenFolder || saved.open === "opening") return;
    const opening: FolderSave = { ...saved, open: "opening" };
    // A newer export may have replaced this one by the time the answer arrives.
    const finish = (open?: "failed") =>
      setFolderSave((current) => (current === opening ? { ...saved, open } : current));
    setStatus(null);
    setFolderSave(opening);
    try {
      await onOpenFolder(saved.folderName);
      finish();
    } catch {
      finish("failed");
    }
  };
  const folderError =
    folderSave?.state === "failed" || (folderSave?.state === "saved" && folderSave.open === "failed");
  const folderText =
    folderSave?.state === "saved"
      ? (folderSave.open === "failed" ? copy.openFolderFailed : copy.savedToFolder)
          .replace("{count}", String(folderSave.fileCount))
          .replace("{folder}", folderSave.folderName)
      : folderSave && (saving ? copy.savingToFolder : copy.saveToFolderFailed);

  const stats: [label: string, value: number][] = [
    [copy.statRepoPages, result.stats.repoPageCount],
    [copy.statTopicMocs, result.stats.topicMocCount],
    [copy.statTotalFiles, result.stats.totalFiles],
  ];
  if (result.stats.skippedCount > 0) stats.push([copy.statSkipped, result.stats.skippedCount]);

  const toggles = [
    {
      key: "notes",
      label: copy.includeNotes,
      hint: includeNotes ? copy.includeNotesHint : copy.notesOffHint,
      checked: includeNotes,
      onChange: setIncludeNotes,
      warn: false,
    },
    {
      key: "unannotated",
      label: copy.includeUnannotated,
      hint: copy.includeUnannotatedHint,
      checked: includeUnannotated,
      onChange: setIncludeUnannotated,
      warn: false,
    },
    {
      key: "redact",
      label: copy.redactSecrets,
      hint: redactSecrets ? copy.redactSecretsHint : copy.redactOffWarning,
      checked: redactSecrets,
      onChange: setRedactSecrets,
      warn: !redactSecrets,
    },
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
        data-testid="notes-vault-dialog"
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

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`${id}-title`}
              className="text-[12.5px] font-medium"
              style={{ color: "var(--ink-secondary)" }}
            >
              {copy.vaultTitleLabel}
            </label>
            <input
              id={`${id}-title`}
              type="text"
              value={titleInput}
              onChange={(event) => setTitleInput(event.target.value)}
              placeholder={copy.defaultVaultTitle}
              maxLength={NOTES_VAULT_MAX_TITLE}
              className="field-input w-full text-[13px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {toggles.map((toggle) => (
              <div key={toggle.key} className="flex min-w-0 items-start gap-2.5">
                <input
                  id={`${id}-${toggle.key}`}
                  type="checkbox"
                  checked={toggle.checked}
                  onChange={(event) => toggle.onChange(event.target.checked)}
                  aria-describedby={`${id}-${toggle.key}-hint`}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
                  style={{ accentColor: "var(--accent)" }}
                />
                <div className="min-w-0">
                  <label
                    htmlFor={`${id}-${toggle.key}`}
                    className="block cursor-pointer text-[13px] font-medium"
                    style={{ color: "var(--ink)" }}
                  >
                    {toggle.label}
                  </label>
                  <p
                    id={`${id}-${toggle.key}-hint`}
                    className="m-0 text-[11.5px] leading-[1.5]"
                    style={{ color: toggle.warn ? "var(--status-warn)" : "var(--ink-faint)" }}
                  >
                    {toggle.warn && (
                      <Warning size={13} aria-hidden="true" className="mr-1 inline align-[-2px]" />
                    )}
                    {toggle.hint}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div aria-live="polite" aria-atomic="true" data-testid="notes-vault-stats">
            <dl className="m-0 flex flex-wrap gap-2">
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
            </dl>
          </div>

          {selectedFile ? (
            <div className="grid min-w-0 shrink-0 grid-cols-1 gap-3 sm:min-h-[260px] sm:flex-1 sm:grid-cols-[minmax(0,260px)_minmax(0,1fr)] sm:grid-rows-[minmax(0,1fr)]">
              <FileList
                tree={tree}
                selectedIndex={selectedIndex}
                label={copy.filesLabel}
                onSelect={(index) =>
                  setSelection({ index, path: tree.files[index].relativePath })
                }
              />
              <div className="flex min-h-0 min-w-0 flex-col gap-1.5">
                <p
                  title={selectedFile.relativePath}
                  data-testid="notes-vault-current-path"
                  className="m-0 shrink-0 truncate font-mono-code text-[12px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {selectedFile.relativePath}
                </p>
                <pre
                  key={selectedFile.relativePath}
                  role="region"
                  aria-label={`${copy.previewLabel}: ${selectedFile.relativePath}`}
                  tabIndex={0}
                  data-testid="notes-vault-preview"
                  className="m-0 h-[40vh] min-h-0 min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3 font-mono-code text-[12px] leading-[1.6] sm:h-auto sm:flex-1"
                  style={{
                    background: "var(--surface-subtle)",
                    color: "var(--ink)",
                    overflowX: "auto",
                    overflowY: "auto",
                    outlineOffset: -2,
                  }}
                >
                  <code data-testid="notes-vault-code">{selectedFile.content}</code>
                </pre>
              </div>
            </div>
          ) : (
            <div
              role={failed ? "alert" : undefined}
              data-testid="notes-vault-empty"
              className="rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-4 py-8 text-center text-[13px] leading-[1.6]"
              style={{ color: "var(--ink-muted)" }}
            >
              {failed ? (
                <p className="m-0">{copy.buildFailed}</p>
              ) : (
                <>
                  <p className="m-0 font-medium" style={{ color: "var(--ink)" }}>
                    {copy.empty}
                  </p>
                  {!includeUnannotated && (
                    <p className="m-0 mt-1">
                      {includeNotes ? copy.emptyHint : copy.notesOffEmptyHint}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button
              type="button"
              onClick={() => selectedFile && void copyText(selectedFile.content)}
              disabled={isEmpty}
              className={`btn-secondary ${ACTION_CLASS}`}
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {status === "copied" ? copy.copied : copy.copyFile}
            </button>
            <button
              type="button"
              onClick={() => void copyText(mergeVaultFiles(tree.files))}
              disabled={isEmpty}
              className={`btn-secondary ${ACTION_CLASS}`}
            >
              <Copy size={15} aria-hidden="true" />
              {copy.copyAll}
            </button>
            <button
              type="button"
              onClick={() => void downloadVault()}
              disabled={isEmpty}
              aria-busy={downloading}
              className={`btn-primary ${ACTION_CLASS}`}
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {copy.downloadAll}
            </button>
            {onSaveToFolder && (
              <button
                type="button"
                onClick={() => void saveToFolder()}
                disabled={isEmpty}
                aria-busy={saving}
                data-testid="notes-vault-save-folder"
                className={`btn-secondary ${ACTION_CLASS}`}
              >
                <FolderOpen size={15} aria-hidden="true" />
                {copy.saveToFolder}
              </button>
            )}
          </div>
          <div className="mt-1.5 min-h-[18px] text-[12px] leading-[1.5]">
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
              <p
                role="status"
                data-testid="notes-vault-status"
                className="m-0 min-w-0 [overflow-wrap:anywhere]"
                style={{
                  color:
                    status === "copyFailed" ||
                    status === "downloadFailed" ||
                    (!status && folderError)
                      ? "var(--status-danger)"
                      : "var(--ink-muted)",
                }}
              >
                {status ? copy[status] : folderText}
              </p>
              {onOpenFolder && folderSave?.state === "saved" && folderSave.folderName && (
                <button
                  type="button"
                  onClick={() => void openFolder(folderSave)}
                  aria-busy={folderSave.open === "opening"}
                  data-testid="notes-vault-open-folder"
                  className={`btn-secondary shrink-0 ${ACTION_CLASS}`}
                >
                  <ArrowSquareOut size={15} aria-hidden="true" />
                  {copy.openFolder}
                </button>
              )}
            </div>
            {!status && !folderText && !onDownloadAll && !isEmpty && (
              <p className="m-0" style={{ color: "var(--ink-faint)" }}>
                {copy.mergedHint}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
