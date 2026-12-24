/**
 * Library data export: the current library view as a CSV or JSON file, to copy or download.
 *
 * The file comes from the core engine; this dialog only chooses what goes into it. Personal notes stay
 * out until the reader turns them on, and the choice is forgotten when the dialog closes. The preview is
 * plain text in a `<pre>`, so nothing in a description can become markup.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, Warning, X } from "@phosphor-icons/react";
import {
  buildLibraryDataExport,
  formatLibraryDataExport,
  LIBRARY_DATA_CSV_BOM,
  LIBRARY_DATA_FIELDS,
  LIBRARY_DATA_FORMATS,
  LIBRARY_DATA_PRESETS,
  libraryDataFields,
  libraryDataFilename,
  libraryDataLabels,
  libraryDataSummaryLines,
  type LibraryDataField,
  type LibraryDataFormat,
  type LibraryDataPreset,
  type LibraryDataRecord,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";

/** Lines shown on screen. Copying and downloading always take the whole file. */
export const LIBRARY_DATA_PREVIEW_LINES = 100;

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
type LibraryDataLocale = (typeof LOCALES)[number];

const PRESETS = Object.keys(LIBRARY_DATA_PRESETS) as LibraryDataPreset[];

interface LibraryDataStrings {
  close: string;
  intro: string;
  presets: string;
  fields: string;
  fieldsHint: string;
  includeNotes: string;
  notesWarning: string;
  notesFound: (count: number) => string;
  formats: string;
  preview: string;
  previewCut: (shown: number, total: number) => string;
  copy: (format: string) => string;
  download: (format: string) => string;
  copied: string;
  copyFailed: string;
  downloaded: (file: string) => string;
  empty: string;
}

export const LIBRARY_DATA_STRINGS: Record<LibraryDataLocale, LibraryDataStrings> = {
  "zh-TW": {
    close: "關閉匯出收藏資料",
    intro: "把目前檢視的專案匯出成表格，供試算表或程式使用。檔案只在這台裝置上產生。",
    presets: "欄位組合",
    fields: "欄位",
    fieldsHint: "專案名稱一定會包含在內。檔案中的欄位名稱固定為英文，方便程式讀取。",
    includeNotes: "包含私人筆記",
    notesWarning: "開啟後，你寫的筆記會寫入檔案，拿到檔案的人都能閱讀。分享前請先確認內容。",
    notesFound: (count) => `目前檢視有 ${count} 則筆記。`,
    formats: "檔案格式",
    preview: "檔案預覽",
    previewCut: (shown, total) => `預覽只顯示前 ${shown} 行，共 ${total} 行；複製與下載都是完整內容。`,
    copy: (format) => `複製 ${format}`,
    download: (format) => `下載 ${format}`,
    copied: "已複製到剪貼簿。",
    copyFailed: "無法複製，請允許剪貼簿權限或改用下載。",
    downloaded: (file) => `已下載 ${file}。`,
    empty: "目前檢視沒有可匯出的專案。換一個清單或清除搜尋後再試。",
  },
  "zh-CN": {
    close: "关闭导出收藏数据",
    intro: "把当前视图的项目导出成表格，供电子表格或程序使用。文件只在这台设备上生成。",
    presets: "字段组合",
    fields: "字段",
    fieldsHint: "项目名称一定会包含在内。文件中的字段名称固定为英文，方便程序读取。",
    includeNotes: "包含私人笔记",
    notesWarning: "开启后，你写的笔记会写入文件，拿到文件的人都能阅读。分享前请先确认内容。",
    notesFound: (count) => `当前视图有 ${count} 条笔记。`,
    formats: "文件格式",
    preview: "文件预览",
    previewCut: (shown, total) => `预览只显示前 ${shown} 行，共 ${total} 行；复制与下载都是完整内容。`,
    copy: (format) => `复制 ${format}`,
    download: (format) => `下载 ${format}`,
    copied: "已复制到剪贴板。",
    copyFailed: "无法复制，请允许剪贴板权限或改用下载。",
    downloaded: (file) => `已下载 ${file}。`,
    empty: "当前视图没有可导出的项目。换一个列表或清除搜索后再试。",
  },
  en: {
    close: "Close library data export",
    intro:
      "The projects in this view as a table, for spreadsheets and scripts. The file is written on this device only.",
    presets: "Field presets",
    fields: "Fields",
    fieldsHint: "The name is always included. Column names in the file stay in English, so that scripts can rely on them.",
    includeNotes: "Include personal notes",
    notesWarning:
      "When this is on, your notes are written into the file, and anyone who gets the file can read them. Check them before you share it.",
    notesFound: (count) => `This view has ${count} ${count === 1 ? "note" : "notes"}.`,
    formats: "File format",
    preview: "File preview",
    previewCut: (shown, total) =>
      `The preview shows the first ${shown} of ${total} lines. Copy and download take the whole file.`,
    copy: (format) => `Copy ${format}`,
    download: (format) => `Download ${format}`,
    copied: "Copied to the clipboard.",
    copyFailed: "Could not copy. Allow clipboard access or download the file instead.",
    downloaded: (file) => `Downloaded ${file}.`,
    empty: "This view has no projects to export. Try another list or clear the search.",
  },
  ja: {
    close: "ライブラリのデータの書き出しを閉じる",
    intro:
      "表示中のプロジェクトを、表計算ソフトやスクリプトで使える表として書き出します。ファイルはこの端末の中だけで作成します。",
    presets: "項目の組み合わせ",
    fields: "項目",
    fieldsHint: "リポジトリ名は必ず含まれます。スクリプトで扱いやすいよう、ファイル内の列名は常に英語です。",
    includeNotes: "個人のメモを含める",
    notesWarning:
      "オンにすると、あなたのメモがファイルに書き込まれ、受け取った人は誰でも読めます。共有する前に内容を確認してください。",
    notesFound: (count) => `表示中の一覧にメモが ${count} 件あります。`,
    formats: "ファイル形式",
    preview: "ファイルのプレビュー",
    previewCut: (shown, total) =>
      `プレビューは全 ${total} 行のうち先頭 ${shown} 行です。コピーとダウンロードは全文が対象です。`,
    copy: (format) => `${format} をコピー`,
    download: (format) => `${format} をダウンロード`,
    copied: "クリップボードにコピーしました。",
    copyFailed: "コピーできませんでした。クリップボードを許可するか、ダウンロードしてください。",
    downloaded: (file) => `${file} をダウンロードしました。`,
    empty: "書き出せるプロジェクトがありません。別のリストを選ぶか、検索を消してお試しください。",
  },
  ko: {
    close: "라이브러리 데이터 내보내기 닫기",
    intro:
      "현재 보기의 프로젝트를 스프레드시트나 스크립트에서 쓸 수 있는 표로 내보냅니다. 파일은 이 기기에서만 만들어집니다.",
    presets: "항목 조합",
    fields: "항목",
    fieldsHint: "저장소 이름은 항상 포함됩니다. 스크립트에서 쓰기 쉽도록 파일의 열 이름은 항상 영어입니다.",
    includeNotes: "개인 메모 포함",
    notesWarning:
      "켜면 직접 쓴 메모가 파일에 기록되며, 파일을 받은 사람은 누구나 읽을 수 있습니다. 공유하기 전에 내용을 확인하세요.",
    notesFound: (count) => `현재 보기에 메모가 ${count}개 있습니다.`,
    formats: "파일 형식",
    preview: "파일 미리보기",
    previewCut: (shown, total) =>
      `미리보기는 전체 ${total}줄 중 처음 ${shown}줄만 표시합니다. 복사와 다운로드에는 전체 내용이 담깁니다.`,
    copy: (format) => `${format} 복사`,
    download: (format) => `${format} 다운로드`,
    copied: "클립보드에 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 클립보드 접근을 허용하거나 다운로드하세요.",
    downloaded: (file) => `${file} 파일을 다운로드했습니다.`,
    empty: "현재 보기에는 내보낼 프로젝트가 없습니다. 다른 목록을 고르거나 검색을 지워 보세요.",
  },
};

const FORMAT: Record<LibraryDataFormat, { name: string; mimeType: string }> = {
  csv: { name: "CSV", mimeType: "text/csv;charset=utf-8" },
  json: { name: "JSON", mimeType: "application/json;charset=utf-8" },
};

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
const CHECKBOX_CLASS = `m-0 h-4 w-4 shrink-0 accent-[var(--accent)] ${FOCUS_RING}`;
const HEADING_CLASS = "m-0 p-0 text-[12.5px] font-medium text-[var(--ink-secondary)]";
const HINT_CLASS = "m-0 text-[12px] leading-[1.6] text-[var(--ink-muted)]";
const ACTION_CLASS = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";

export interface LibraryDataExportModalProps {
  open: boolean;
  /** Unknown languages fall back to English. */
  locale?: string;
  /** The whole view, with the notes; the engine reads them only on request. */
  records: readonly LibraryDataRecord[];
  onClose: () => void;
}

export function LibraryDataExportModal({ open, ...rest }: LibraryDataExportModalProps) {
  return open ? <LibraryDataExportPanel {...rest} /> : null;
}

function LibraryDataExportPanel({ locale, records, onClose }: Omit<LibraryDataExportModalProps, "open">) {
  const lang = LOCALES.find((known) => known === locale) ?? "en";
  const t = LIBRARY_DATA_STRINGS[lang];
  const labels = libraryDataLabels(lang);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const mounted = useRef(true);
  const [format, setFormat] = useState<LibraryDataFormat>("csv");
  const [fields, setFields] = useState<readonly LibraryDataField[]>(LIBRARY_DATA_FIELDS);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [status, setStatus] = useState<{ text: string; kind: "copied" | "saved" | "failed" } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!status || status.kind === "failed") return;
    const timer = window.setTimeout(() => setStatus(null), 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const data = useMemo(
    () => buildLibraryDataExport(records, { fields, includeNotes }),
    [records, fields, includeNotes],
  );
  const text = useMemo(() => formatLibraryDataExport(data, format), [data, format]);
  const lines = useMemo(() => text.trimEnd().split(/\r?\n/), [text]);
  const notesFound = useMemo(() => records.filter((record) => record.note?.trim()).length, [records]);

  // The message was about another file.
  const change = <Value,>(set: (value: Value) => void, value: Value) => {
    set(value);
    setStatus(null);
  };
  const toggleField = (field: LibraryDataField) =>
    change(
      setFields,
      libraryDataFields(fields.includes(field) ? fields.filter((item) => item !== field) : [...fields, field]),
    );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      if (mounted.current) setStatus({ text: t.copied, kind: "copied" });
    } catch {
      if (mounted.current) setStatus({ text: t.copyFailed, kind: "failed" });
    }
  };
  const download = () => {
    const filename = libraryDataFilename(format, new Date());
    // Without the mark, Excel misreads everything that is not English.
    const content = format === "csv" ? LIBRARY_DATA_CSV_BOM + text : text;
    downloadTextFile({ filename, content, mimeType: FORMAT[format].mimeType });
    setStatus({ text: t.downloaded(filename), kind: "saved" });
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={lang}>
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="library-data-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[760px] flex-col overflow-hidden"
      >
        <div className="flex min-h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {labels.title}
          </h2>
          <button
            type="button"
            data-testid="library-data-close"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {data.rows.length === 0 ? (
          <p
            data-testid="library-data-empty"
            className="m-0 px-4 py-10 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)] sm:px-6"
          >
            {t.empty}
          </p>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
              <p className="m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{t.intro}</p>

              <div role="group" aria-label={t.presets} className="mt-4 flex min-w-0 flex-wrap gap-1.5">
                {PRESETS.map((preset) => {
                  const selected = LIBRARY_DATA_PRESETS[preset].join() === fields.join();
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`library-data-preset-${preset}`}
                      onClick={() => change(setFields, LIBRARY_DATA_PRESETS[preset])}
                      className={`inline-flex min-h-7 max-w-full items-center rounded-[var(--radius-sm)] border border-solid px-2.5 py-1 text-[12.5px] ${FOCUS_RING} [@media(hover:none)]:min-h-11 ${
                        selected
                          ? "border-[var(--border-strong)] bg-[var(--surface-active)] text-[var(--ink)]"
                          : "border-[var(--border)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      {labels.presets[preset]}
                    </button>
                  );
                })}
              </div>

              <fieldset aria-describedby={`${id}-fields-hint`} className="m-0 mt-3 min-w-0 border-0 p-0">
                <legend className={HEADING_CLASS}>{t.fields}</legend>
                <div className="mt-1 grid min-w-0 grid-cols-2 gap-x-4 sm:grid-cols-3">
                  {LIBRARY_DATA_FIELDS.map((field) => {
                    const required = field === "fullName";
                    return (
                      <label
                        key={field}
                        className={`flex min-h-7 min-w-0 items-center gap-2 text-[12.5px] leading-[1.4] text-[var(--ink)] [@media(hover:none)]:min-h-11 ${required ? "" : "cursor-pointer"}`}
                      >
                        <input
                          type="checkbox"
                          data-testid={`library-data-field-${field}`}
                          checked={fields.includes(field)}
                          disabled={required}
                          onChange={() => toggleField(field)}
                          className={`${CHECKBOX_CLASS} ${required ? "" : "cursor-pointer"}`}
                        />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{labels.columns[field]}</span>
                      </label>
                    );
                  })}
                </div>
                <p id={`${id}-fields-hint`} className={`${HINT_CLASS} mt-1`}>
                  {t.fieldsHint}
                </p>
              </fieldset>

              <div className="mt-4 min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-2.5">
                <label className="flex min-h-6 cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--ink)] [@media(hover:none)]:min-h-11">
                  <input
                    type="checkbox"
                    data-testid="library-data-notes"
                    checked={includeNotes}
                    aria-describedby={`${id}-notes-warning ${id}-notes-found`}
                    onChange={(event) => change(setIncludeNotes, event.target.checked)}
                    className={`${CHECKBOX_CLASS} cursor-pointer`}
                  />
                  {t.includeNotes}
                </label>
                <p
                  id={`${id}-notes-warning`}
                  data-testid="library-data-notes-warning"
                  className="m-0 mt-1 text-[12px] leading-[1.6] text-[var(--status-warn)]"
                >
                  <Warning size={13} aria-hidden="true" className="mr-1 inline align-[-2px]" />
                  {t.notesWarning}
                </p>
                <p id={`${id}-notes-found`} className={HINT_CLASS}>
                  {t.notesFound(notesFound)}
                </p>
              </div>

              <TabList
                ariaLabel={t.formats}
                items={LIBRARY_DATA_FORMATS.map((item) => ({ id: item, label: FORMAT[item].name }))}
                activeId={format}
                onSelect={(next) => change(setFormat, next)}
                panelIdPrefix={id}
                className="mt-3 flex flex-wrap gap-x-5 border-0 border-b border-solid border-[var(--divider)]"
              />
              <div {...tabPanelProps(id, format)} className="mt-3 min-w-0">
                <ul data-testid="library-data-summary" className={`${HINT_CLASS} mb-2 list-none p-0`}>
                  {libraryDataSummaryLines(data, lang).map((line, index) => (
                    <li key={line} className={index === 0 ? "tabular text-[var(--ink)]" : "tabular"}>
                      {line}
                    </li>
                  ))}
                </ul>
                <pre
                  // A new file starts at its first line.
                  key={`${format}-${data.columns.join()}`}
                  data-testid="library-data-preview"
                  role="region"
                  aria-label={`${t.preview} — ${FORMAT[format].name}`}
                  tabIndex={0}
                  className="m-0 max-h-[36vh] overflow-y-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]"
                >
                  <code>{lines.slice(0, LIBRARY_DATA_PREVIEW_LINES).join("\n")}</code>
                </pre>
                {lines.length > LIBRARY_DATA_PREVIEW_LINES && (
                  <p data-testid="library-data-cut" className={`${HINT_CLASS} mt-1.5`}>
                    {t.previewCut(LIBRARY_DATA_PREVIEW_LINES, lines.length)}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  data-testid="library-data-copy"
                  onClick={() => void copy()}
                  className={`btn-secondary ${ACTION_CLASS}`}
                >
                  {status?.kind === "copied" ? (
                    <Check size={15} weight="bold" aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                  {t.copy(FORMAT[format].name)}
                </button>
                <button
                  type="button"
                  data-testid="library-data-download"
                  onClick={download}
                  className={`btn-primary ${ACTION_CLASS}`}
                >
                  <DownloadSimple size={15} aria-hidden="true" />
                  {t.download(FORMAT[format].name)}
                </button>
              </div>
              <p
                role="status"
                data-testid="library-data-status"
                className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
                style={{ color: status?.kind === "failed" ? "var(--status-danger)" : "var(--ink-muted)" }}
              >
                {status?.text}
              </p>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
