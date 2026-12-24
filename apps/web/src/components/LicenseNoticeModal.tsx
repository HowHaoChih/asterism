/**
 * Third-party notices: the current library view as one `THIRD_PARTY_NOTICES` file, to copy or download.
 *
 * The file comes from the core engine; this dialog only shows it. The preview is plain text in a
 * `<pre>`, so nothing in a description can become markup.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, X } from "@phosphor-icons/react";
import {
  filterLicenseNotices,
  formatLicenseNotices,
  LICENSE_NOTICE_CATEGORIES,
  LICENSE_NOTICE_FILENAMES,
  LICENSE_NOTICE_FORMATS,
  licenseNoticeCautions,
  licenseNoticeLabels,
  type LicenseNoticeFilter,
  type LicenseNoticeFormat,
  type LicenseNoticeInventory,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";

/** Lines shown on screen. Copying and downloading always take the whole file. */
export const LICENSE_NOTICE_PREVIEW_LINES = 400;
/** Licenses named in the summary; the others are only counted. */
const SHOWN_LICENSES = 6;

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
type LicenseNoticeLocale = (typeof LOCALES)[number];

const FILTERS: readonly LicenseNoticeFilter[] = ["all", ...LICENSE_NOTICE_CATEGORIES];

interface LicenseNoticeStrings {
  close: string;
  intro: string;
  licenses: string;
  moreLicenses: (count: number) => string;
  filter: string;
  all: string;
  formats: string;
  plainText: string;
  preview: string;
  previewCut: (shown: number, total: number) => string;
  copy: (format: string) => string;
  download: (extension: string) => string;
  copied: string;
  copyFailed: string;
  downloaded: (file: string) => string;
  empty: string;
  emptyFilter: string;
}

export const LICENSE_NOTICE_STRINGS: Record<LicenseNoticeLocale, LicenseNoticeStrings> = {
  "zh-TW": {
    close: "關閉第三方授權聲明",
    intro: "把目前檢視的專案依授權整理成聲明草稿。內容只在這台裝置上產生，不含私人筆記。",
    licenses: "授權種類",
    moreLicenses: (count) => `另有 ${count} 種`,
    filter: "依授權類型篩選",
    all: "全部",
    formats: "檔案格式",
    plainText: "純文字",
    preview: "檔案預覽",
    previewCut: (shown, total) => `預覽只顯示前 ${shown} 行，共 ${total} 行；複製與下載都是完整內容。`,
    copy: (format) => `複製 ${format}`,
    download: (extension) => `下載 ${extension}`,
    copied: "已複製到剪貼簿。",
    copyFailed: "無法複製，請允許剪貼簿權限或改用下載。",
    downloaded: (file) => `已下載 ${file}。`,
    empty: "目前檢視沒有可列出的專案。換一個清單或清除搜尋後再試。",
    emptyFilter: "這個類型沒有專案。",
  },
  "zh-CN": {
    close: "关闭第三方许可声明",
    intro: "把当前视图的项目按许可证整理成声明草稿。内容只在这台设备上生成，不含私人笔记。",
    licenses: "许可证种类",
    moreLicenses: (count) => `另有 ${count} 种`,
    filter: "按许可证类型筛选",
    all: "全部",
    formats: "文件格式",
    plainText: "纯文本",
    preview: "文件预览",
    previewCut: (shown, total) => `预览只显示前 ${shown} 行，共 ${total} 行；复制与下载都是完整内容。`,
    copy: (format) => `复制 ${format}`,
    download: (extension) => `下载 ${extension}`,
    copied: "已复制到剪贴板。",
    copyFailed: "无法复制，请允许剪贴板权限或改用下载。",
    downloaded: (file) => `已下载 ${file}。`,
    empty: "当前视图没有可列出的项目。换一个列表或清除搜索后再试。",
    emptyFilter: "这个类型没有项目。",
  },
  en: {
    close: "Close third-party notices",
    intro:
      "A draft of the notices for the projects in this view, grouped by license. It is written on this device only and leaves out your notes.",
    licenses: "Licenses",
    moreLicenses: (count) => `${count} more`,
    filter: "Filter by license type",
    all: "All",
    formats: "File format",
    plainText: "Plain text",
    preview: "File preview",
    previewCut: (shown, total) =>
      `The preview shows the first ${shown} of ${total} lines. Copy and download take the whole file.`,
    copy: (format) => `Copy ${format}`,
    download: (extension) => `Download ${extension}`,
    copied: "Copied to the clipboard.",
    copyFailed: "Could not copy. Allow clipboard access or download the file instead.",
    downloaded: (file) => `Downloaded ${file}.`,
    empty: "This view has no projects to list. Try another list or clear the search.",
    emptyFilter: "No projects of this type.",
  },
  ja: {
    close: "サードパーティーライセンス表記を閉じる",
    intro:
      "表示中のプロジェクトをライセンスごとにまとめた下書きです。この端末の中だけで作成し、個人のメモは含みません。",
    licenses: "ライセンスの種類",
    moreLicenses: (count) => `ほか ${count} 種類`,
    filter: "ライセンスの種類で絞り込む",
    all: "すべて",
    formats: "ファイル形式",
    plainText: "テキスト",
    preview: "ファイルのプレビュー",
    previewCut: (shown, total) =>
      `プレビューは全 ${total} 行のうち先頭 ${shown} 行です。コピーとダウンロードは全文が対象です。`,
    copy: (format) => `${format} をコピー`,
    download: (extension) => `${extension} をダウンロード`,
    copied: "クリップボードにコピーしました。",
    copyFailed: "コピーできませんでした。クリップボードを許可するか、ダウンロードしてください。",
    downloaded: (file) => `${file} をダウンロードしました。`,
    empty: "表示中の一覧にプロジェクトがありません。別のリストを選ぶか、検索を消してお試しください。",
    emptyFilter: "この種類のプロジェクトはありません。",
  },
  ko: {
    close: "서드파티 라이선스 고지 닫기",
    intro:
      "현재 보기의 프로젝트를 라이선스별로 묶은 고지 초안입니다. 이 기기에서만 만들어지며 개인 메모는 포함하지 않습니다.",
    licenses: "라이선스 종류",
    moreLicenses: (count) => `외 ${count}종`,
    filter: "라이선스 유형으로 필터링",
    all: "전체",
    formats: "파일 형식",
    plainText: "일반 텍스트",
    preview: "파일 미리보기",
    previewCut: (shown, total) =>
      `미리보기는 전체 ${total}줄 중 처음 ${shown}줄만 표시합니다. 복사와 다운로드에는 전체 내용이 담깁니다.`,
    copy: (format) => `${format} 복사`,
    download: (extension) => `${extension} 다운로드`,
    copied: "클립보드에 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 클립보드 접근을 허용하거나 다운로드하세요.",
    downloaded: (file) => `${file} 파일을 다운로드했습니다.`,
    empty: "현재 보기에는 나열할 프로젝트가 없습니다. 다른 목록을 고르거나 검색을 지워 보세요.",
    emptyFilter: "이 유형의 프로젝트가 없습니다.",
  },
};

const FILE: Record<LicenseNoticeFormat, { extension: string; mimeType: string }> = {
  markdown: { extension: ".md", mimeType: "text/markdown;charset=utf-8" },
  text: { extension: ".txt", mimeType: "text/plain;charset=utf-8" },
};

const ACTION_CLASS = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";

export interface LicenseNoticeModalProps {
  open: boolean;
  /** Unknown languages fall back to English. */
  locale?: string;
  /** The whole view; the dialog filters it. */
  inventory: LicenseNoticeInventory;
  onClose: () => void;
}

export function LicenseNoticeModal({ open, ...rest }: LicenseNoticeModalProps) {
  return open ? <LicenseNoticePanel {...rest} /> : null;
}

function LicenseNoticePanel({ locale, inventory, onClose }: Omit<LicenseNoticeModalProps, "open">) {
  const lang = LOCALES.find((known) => known === locale) ?? "en";
  const t = LICENSE_NOTICE_STRINGS[lang];
  const labels = licenseNoticeLabels(lang);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const mounted = useRef(true);
  const [format, setFormat] = useState<LicenseNoticeFormat>("markdown");
  const [filter, setFilter] = useState<LicenseNoticeFilter>("all");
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

  const shown = useMemo(() => filterLicenseNotices(inventory, filter), [inventory, filter]);
  const text = useMemo(() => formatLicenseNotices(shown, format, lang), [shown, format, lang]);
  const lines = useMemo(() => text.trimEnd().split("\n"), [text]);
  const cautions = useMemo(() => licenseNoticeCautions(inventory, lang), [inventory, lang]);

  const { summary, groups } = inventory;
  const licenses = groups.filter((group) => group.id !== null);
  const unknownCount = groups.find((group) => group.id === null)?.projects.length ?? 0;
  const formatName: Record<LicenseNoticeFormat, string> = { markdown: "Markdown", text: t.plainText };
  const nothingShown = shown.groups.length === 0;

  // The message was about another file.
  const selectFormat = (next: LicenseNoticeFormat) => {
    setFormat(next);
    setStatus(null);
  };
  const selectFilter = (next: LicenseNoticeFilter) => {
    setFilter(next);
    setStatus(null);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      if (mounted.current) setStatus({ text: t.copied, kind: "copied" });
    } catch {
      if (mounted.current) setStatus({ text: t.copyFailed, kind: "failed" });
    }
  };
  const download = () => {
    const filename = LICENSE_NOTICE_FILENAMES[format];
    downloadTextFile({ filename, content: text, mimeType: FILE[format].mimeType });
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
        data-testid="license-notice-modal"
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
            data-testid="license-notice-close"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {summary.total === 0 ? (
          <p
            data-testid="license-notice-empty"
            className="m-0 px-4 py-10 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)] sm:px-6"
          >
            {t.empty}
          </p>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
              <p className="m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{t.intro}</p>

              <dl data-testid="license-notice-stats" className="m-0 mt-3 flex flex-wrap gap-x-6 gap-y-2">
                {(
                  [
                    [labels.projects, summary.total],
                    [t.licenses, summary.licenses],
                    ...LICENSE_NOTICE_CATEGORIES.map(
                      (category) => [labels.categories[category], summary.categories[category]] as const,
                    ),
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex min-w-0 flex-col gap-0.5">
                    <dt className="text-[11.5px] leading-[1.4] text-[var(--ink-muted)]">{label}</dt>
                    <dd className="tabular m-0 text-[17px] font-semibold leading-[1.3] text-[var(--ink)]">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>

              <ul data-testid="license-notice-licenses" className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0">
                {licenses.slice(0, SHOWN_LICENSES).map(({ id: license, name, projects }) => (
                  <li key={license} className="badge-subtle max-w-full" title={name}>
                    <span className="min-w-0 truncate">{license}</span> {projects.length}
                  </li>
                ))}
                {licenses.length > SHOWN_LICENSES && (
                  <li className="badge-subtle">{t.moreLicenses(licenses.length - SHOWN_LICENSES)}</li>
                )}
                {unknownCount > 0 && (
                  <li className="badge-subtle">
                    {labels.unknownGroup} {unknownCount}
                  </li>
                )}
              </ul>

              <h3 className="m-0 mt-4 text-[12.5px] font-medium text-[var(--ink-secondary)]">
                {labels.caution}
              </h3>
              <ul
                data-testid="license-notice-cautions"
                className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-[12px] leading-[1.6] text-[var(--ink-muted)]"
              >
                {[...(cautions.length > 0 ? cautions : [labels.noCaution]), labels.copyright].map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>

              <div role="group" aria-label={t.filter} className="mt-4 flex min-w-0 flex-wrap gap-1.5">
                {FILTERS.map((item) => {
                  const selected = item === filter;
                  return (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`license-notice-filter-${item}`}
                      onClick={() => selectFilter(item)}
                      className={`inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] border border-solid px-2.5 py-1 text-[12.5px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] [@media(hover:none)]:min-h-11 ${
                        selected
                          ? "border-[var(--border-strong)] bg-[var(--surface-active)] text-[var(--ink)]"
                          : "border-[var(--border)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span>{item === "all" ? t.all : labels.categories[item]}</span>
                      <span className="tabular">
                        {item === "all" ? summary.total : summary.categories[item]}
                      </span>
                    </button>
                  );
                })}
              </div>

              <TabList
                ariaLabel={t.formats}
                items={LICENSE_NOTICE_FORMATS.map((item) => ({ id: item, label: formatName[item] }))}
                activeId={format}
                onSelect={selectFormat}
                panelIdPrefix={id}
                className="mt-3 flex flex-wrap gap-x-5 border-0 border-b border-solid border-[var(--divider)]"
              />
              <div {...tabPanelProps(id, format)} className="mt-3 min-w-0">
                {nothingShown ? (
                  <p
                    data-testid="license-notice-empty-filter"
                    className="m-0 py-8 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)]"
                  >
                    {t.emptyFilter}
                  </p>
                ) : (
                  <pre
                    // A new file starts at its first line.
                    key={`${format}-${filter}`}
                    data-testid="license-notice-preview"
                    role="region"
                    aria-label={`${t.preview} — ${formatName[format]}`}
                    tabIndex={0}
                    className="m-0 max-h-[42vh] overflow-y-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]"
                  >
                    <code>{lines.slice(0, LICENSE_NOTICE_PREVIEW_LINES).join("\n")}</code>
                  </pre>
                )}
                {!nothingShown && lines.length > LICENSE_NOTICE_PREVIEW_LINES && (
                  <p
                    data-testid="license-notice-cut"
                    className="m-0 mt-1.5 text-[12px] leading-[1.6] text-[var(--ink-muted)]"
                  >
                    {t.previewCut(LICENSE_NOTICE_PREVIEW_LINES, lines.length)}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  data-testid="license-notice-copy"
                  disabled={nothingShown}
                  onClick={() => void copy()}
                  className={`btn-secondary ${ACTION_CLASS}`}
                >
                  {status?.kind === "copied" ? (
                    <Check size={15} weight="bold" aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                  {t.copy(formatName[format])}
                </button>
                <button
                  type="button"
                  data-testid="license-notice-download"
                  disabled={nothingShown}
                  onClick={download}
                  className={`btn-primary ${ACTION_CLASS}`}
                >
                  <DownloadSimple size={15} aria-hidden="true" />
                  {t.download(FILE[format].extension)}
                </button>
              </div>
              <p
                role="status"
                data-testid="license-notice-status"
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
