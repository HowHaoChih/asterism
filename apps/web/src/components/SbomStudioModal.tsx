/**
 * SBOM studio: the dependencies of one manifest as CycloneDX, SPDX or Markdown, to copy or download.
 *
 * The documents come from the core engine; this dialog only shows them. The preview is plain text in
 * a `<pre>`, so nothing in a manifest can become markup.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, X } from "@phosphor-icons/react";
import {
  formatSbom,
  SBOM_FORMATS,
  SBOM_SCOPES,
  sbomFilename,
  sbomLabels,
  sbomNotes,
  type SbomFormat,
  type SbomInventory,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";

/** Lines shown on screen. Copying and downloading always take the whole document. */
export const SBOM_PREVIEW_LINES = 400;
/** Licenses named in the summary; the others are only counted. */
const SHOWN_LICENSES = 6;

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
type SbomStudioLocale = (typeof LOCALES)[number];

interface SbomStudioStrings {
  title: string;
  close: string;
  intro: (project: string) => string;
  formats: string;
  preview: string;
  previewCut: (shown: number, total: number) => string;
  moreLicenses: (count: number) => string;
  copy: (format: string) => string;
  download: (format: string) => string;
  copied: string;
  copyFailed: string;
  downloaded: (file: string) => string;
  empty: string;
}

export const SBOM_STUDIO_STRINGS: Record<SbomStudioLocale, SbomStudioStrings> = {
  "zh-TW": {
    title: "SBOM 匯出",
    close: "關閉 SBOM 匯出",
    intro: (project) => `${project} 的直接依賴，內容只在這台裝置上產生。`,
    formats: "SBOM 格式",
    preview: "文件預覽",
    previewCut: (shown, total) => `預覽只顯示前 ${shown} 行，共 ${total} 行；複製與下載都是完整內容。`,
    moreLicenses: (count) => `另有 ${count} 種`,
    copy: (format) => `複製 ${format}`,
    download: (format) => `下載 ${format}`,
    copied: "已複製到剪貼簿。",
    copyFailed: "無法複製，請允許剪貼簿權限或改用下載。",
    downloaded: (file) => `已下載 ${file}。`,
    empty: "這份依賴檔沒有可列出的套件。回到比對視窗，換一份檔案再試。",
  },
  "zh-CN": {
    title: "SBOM 导出",
    close: "关闭 SBOM 导出",
    intro: (project) => `${project} 的直接依赖，内容只在这台设备上生成。`,
    formats: "SBOM 格式",
    preview: "文档预览",
    previewCut: (shown, total) => `预览只显示前 ${shown} 行，共 ${total} 行；复制与下载都是完整内容。`,
    moreLicenses: (count) => `另有 ${count} 种`,
    copy: (format) => `复制 ${format}`,
    download: (format) => `下载 ${format}`,
    copied: "已复制到剪贴板。",
    copyFailed: "无法复制，请允许剪贴板权限或改用下载。",
    downloaded: (file) => `已下载 ${file}。`,
    empty: "这份依赖文件没有可列出的包。回到比对窗口，换一份文件再试。",
  },
  en: {
    title: "SBOM export",
    close: "Close SBOM export",
    intro: (project) => `The direct dependencies of ${project}, written on this device only.`,
    formats: "SBOM format",
    preview: "Document preview",
    previewCut: (shown, total) =>
      `The preview shows the first ${shown} of ${total} lines. Copy and download take the whole document.`,
    moreLicenses: (count) => `${count} more`,
    copy: (format) => `Copy ${format}`,
    download: (format) => `Download ${format}`,
    copied: "Copied to the clipboard.",
    copyFailed: "Could not copy. Allow clipboard access or download the file instead.",
    downloaded: (file) => `Downloaded ${file}.`,
    empty: "This manifest has no packages to list. Go back to the matcher and try another file.",
  },
  ja: {
    title: "SBOM の書き出し",
    close: "SBOM の書き出しを閉じる",
    intro: (project) => `${project} の直接の依存関係です。この端末の中だけで作成します。`,
    formats: "SBOM の形式",
    preview: "文書のプレビュー",
    previewCut: (shown, total) =>
      `プレビューは全 ${total} 行のうち先頭 ${shown} 行です。コピーとダウンロードは全文が対象です。`,
    moreLicenses: (count) => `ほか ${count} 種類`,
    copy: (format) => `${format} をコピー`,
    download: (format) => `${format} をダウンロード`,
    copied: "クリップボードにコピーしました。",
    copyFailed: "コピーできませんでした。クリップボードを許可するか、ダウンロードしてください。",
    downloaded: (file) => `${file} をダウンロードしました。`,
    empty: "このマニフェストには一覧にできるパッケージがありません。照合に戻り、別のファイルをお試しください。",
  },
  ko: {
    title: "SBOM 내보내기",
    close: "SBOM 내보내기 닫기",
    intro: (project) => `${project}의 직접 의존성입니다. 이 기기에서만 만들어집니다.`,
    formats: "SBOM 형식",
    preview: "문서 미리보기",
    previewCut: (shown, total) =>
      `미리보기는 전체 ${total}줄 중 처음 ${shown}줄만 표시합니다. 복사와 다운로드에는 전체 내용이 담깁니다.`,
    moreLicenses: (count) => `외 ${count}종`,
    copy: (format) => `${format} 복사`,
    download: (format) => `${format} 다운로드`,
    copied: "클립보드에 복사했습니다.",
    copyFailed: "복사하지 못했습니다. 클립보드 접근을 허용하거나 다운로드하세요.",
    downloaded: (file) => `${file} 파일을 다운로드했습니다.`,
    empty: "이 매니페스트에는 나열할 패키지가 없습니다. 대조 창으로 돌아가 다른 파일을 사용해 보세요.",
  },
};

const FORMAT_NAME: Record<SbomFormat, string> = {
  cyclonedx: "CycloneDX",
  spdx: "SPDX",
  markdown: "Markdown",
};

const MIME_TYPE: Record<SbomFormat, string> = {
  cyclonedx: "application/json;charset=utf-8",
  spdx: "text/plain;charset=utf-8",
  markdown: "text/markdown;charset=utf-8",
};

const ACTION_CLASS = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";

export interface SbomStudioModalProps {
  open: boolean;
  /** Unknown languages fall back to English. */
  locale?: string;
  inventory: SbomInventory;
  onClose: () => void;
}

export function SbomStudioModal({ open, ...rest }: SbomStudioModalProps) {
  return open ? <SbomStudioPanel {...rest} /> : null;
}

function SbomStudioPanel({ locale, inventory, onClose }: Omit<SbomStudioModalProps, "open">) {
  const lang = LOCALES.find((known) => known === locale) ?? "en";
  const t = SBOM_STUDIO_STRINGS[lang];
  const labels = sbomLabels(lang);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const mounted = useRef(true);
  const [format, setFormat] = useState<SbomFormat>("cyclonedx");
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

  const text = useMemo(() => formatSbom(inventory, format, lang), [inventory, format, lang]);
  const lines = useMemo(() => text.trimEnd().split("\n"), [text]);

  const { summary, projectName } = inventory;
  const isEmpty = summary.total === 0;
  const hiddenLicenses = summary.licenses.length - SHOWN_LICENSES;

  const select = (next: SbomFormat) => {
    setFormat(next);
    // The message was about the other document.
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
    const filename = sbomFilename(inventory, format);
    downloadTextFile({ filename, content: text, mimeType: MIME_TYPE[format] });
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
        data-testid="sbom-studio-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[760px] flex-col overflow-hidden"
      >
        <div className="flex min-h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            data-testid="sbom-studio-close"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {isEmpty ? (
          <p
            data-testid="sbom-studio-empty"
            className="m-0 px-4 py-10 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)] sm:px-6"
          >
            {t.empty}
          </p>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
              <p
                data-testid="sbom-studio-intro"
                className="m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)] [overflow-wrap:anywhere]"
              >
                {t.intro(projectName)}
              </p>

              <dl data-testid="sbom-studio-stats" className="m-0 mt-3 flex flex-wrap gap-x-6 gap-y-2">
                {(
                  [
                    [labels.components, summary.total],
                    ...SBOM_SCOPES.filter((scope) => summary.scopes[scope] > 0).map(
                      (scope) => [labels.scopes[scope], summary.scopes[scope]] as const,
                    ),
                    [labels.pinned, summary.pinned],
                    [labels.archived, summary.archived],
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

              <h3 className="m-0 mt-4 text-[12.5px] font-medium text-[var(--ink-secondary)]">
                {labels.licenses}
              </h3>
              <ul data-testid="sbom-studio-licenses" className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
                {summary.licenses.slice(0, SHOWN_LICENSES).map(({ license, count }) => (
                  <li key={license} className="badge-subtle max-w-full">
                    <span className="min-w-0 truncate">{license}</span> {count}
                  </li>
                ))}
                {hiddenLicenses > 0 && <li className="badge-subtle">{t.moreLicenses(hiddenLicenses)}</li>}
                {summary.unknownLicense > 0 && (
                  <li className="badge-subtle">
                    {labels.unknown} {summary.unknownLicense}
                  </li>
                )}
              </ul>

              <ul
                data-testid="sbom-studio-notes"
                className="m-0 mt-3 flex list-none flex-col gap-1 p-0 text-[12px] leading-[1.6] text-[var(--ink-muted)]"
              >
                {sbomNotes(inventory, lang).map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>

              <TabList
                ariaLabel={t.formats}
                items={SBOM_FORMATS.map((item) => ({ id: item, label: FORMAT_NAME[item] }))}
                activeId={format}
                onSelect={select}
                panelIdPrefix={id}
                className="mt-4 flex flex-wrap gap-x-5 border-0 border-b border-solid border-[var(--divider)]"
              />
              <div {...tabPanelProps(id, format)} className="mt-3 min-w-0">
                <pre
                  key={format}
                  data-testid="sbom-studio-preview"
                  role="region"
                  aria-label={`${t.preview} — ${FORMAT_NAME[format]}`}
                  tabIndex={0}
                  className="m-0 max-h-[42vh] overflow-y-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]"
                >
                  <code>{lines.slice(0, SBOM_PREVIEW_LINES).join("\n")}</code>
                </pre>
                {lines.length > SBOM_PREVIEW_LINES && (
                  <p
                    data-testid="sbom-studio-cut"
                    className="m-0 mt-1.5 text-[12px] leading-[1.6] text-[var(--ink-muted)]"
                  >
                    {t.previewCut(SBOM_PREVIEW_LINES, lines.length)}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  data-testid="sbom-studio-copy"
                  onClick={() => void copy()}
                  className={`btn-secondary ${ACTION_CLASS}`}
                >
                  {status?.kind === "copied" ? (
                    <Check size={15} weight="bold" aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                  {t.copy(FORMAT_NAME[format])}
                </button>
                <button
                  type="button"
                  data-testid="sbom-studio-download"
                  onClick={download}
                  className={`btn-primary ${ACTION_CLASS}`}
                >
                  <DownloadSimple size={15} aria-hidden="true" />
                  {t.download(FORMAT_NAME[format])}
                </button>
              </div>
              <p
                role="status"
                data-testid="sbom-studio-status"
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
