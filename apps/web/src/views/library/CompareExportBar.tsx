import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, DownloadSimple } from "@phosphor-icons/react";
import {
  buildComparisonExport,
  normalizeLocale,
  type ComparisonExportRepo,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../../lib/download";
import type { Translate } from "./model";

const FORMATS = [
  { id: "markdown", label: "Markdown", extension: "md", mimeType: "text/markdown;charset=utf-8" },
  { id: "csv", label: "CSV", extension: "csv", mimeType: "text/csv;charset=utf-8" },
  { id: "json", label: "JSON", extension: "json", mimeType: "application/json;charset=utf-8" },
] as const;

const COPY: Record<SupportedLocale, { export: string; copy: string; download: string }> = {
  "zh-TW": { export: "匯出", copy: "複製", download: "下載" },
  "zh-CN": { export: "导出", copy: "复制", download: "下载" },
  en: { export: "Export", copy: "Copy", download: "Download" },
  ja: { export: "書き出し", copy: "コピー", download: "ダウンロード" },
  ko: { export: "내보내기", copy: "복사", download: "다운로드" },
};

const BUTTON_CLASS = "btn-secondary h-7 [@media(hover:none)]:h-10";
const BUTTON_STYLE = { padding: "0 9px", fontSize: 12 } as const;

interface CompareExportBarProps {
  tr: Translate;
  title: string;
  /** Public facts only: a personal note must not be handed over. */
  repos: readonly ComparisonExportRepo[];
}

/** Copies or downloads the comparison as Markdown, CSV or JSON. */
export function CompareExportBar({ tr, title, repos }: CompareExportBarProps) {
  // The store keeps the document language in step with the UI language.
  const locale = normalizeLocale(document.documentElement.lang, "en");
  const copy = COPY[locale];
  const [formatId, setFormatId] = useState<(typeof FORMATS)[number]["id"]>("markdown");
  const [generatedAt] = useState(() => new Date().toISOString());
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const output = useMemo(
    () => buildComparisonExport(repos, { title, locale, generatedAt, maxRepos: repos.length }),
    [repos, title, locale, generatedAt],
  );
  const format = FORMATS.find(({ id }) => id === formatId)!;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(output[formatId]);
      setFeedback("copied");
    } catch {
      setFeedback("copyFailed");
    }
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setFeedback(null), 2000);
  };

  const handleDownload = () =>
    downloadTextFile({
      filename: `asterism-comparison-${generatedAt.slice(0, 10)}.${format.extension}`,
      // Without the mark, Excel misreads Chinese, Japanese and Korean text in a CSV file.
      content: formatId === "csv" ? `\uFEFF${output.csv}` : output[formatId],
      mimeType: format.mimeType,
    });

  return (
    <div data-testid="compare-export" className="mb-3 flex flex-wrap items-center gap-2">
      <div role="group" aria-label={copy.export} className="flex items-center gap-1">
        <span aria-hidden="true" className="mr-1 text-[12px] text-[var(--ink-muted)]">
          {copy.export}
        </span>
        {FORMATS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === formatId}
            onClick={() => setFormatId(id)}
            className={BUTTON_CLASS}
            style={{
              ...BUTTON_STYLE,
              borderColor: id === formatId ? "var(--ink)" : undefined,
              color: id === formatId ? "var(--ink)" : undefined,
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={`${copy.copy} ${format.label}`}
          onClick={() => void handleCopy()}
          className={BUTTON_CLASS}
          style={BUTTON_STYLE}
        >
          <Copy size={13} weight="regular" aria-hidden="true" />
          {copy.copy}
        </button>
        <button
          type="button"
          aria-label={`${copy.download} ${format.label}`}
          onClick={handleDownload}
          className={BUTTON_CLASS}
          style={BUTTON_STYLE}
        >
          <DownloadSimple size={13} weight="regular" aria-hidden="true" />
          {copy.download}
        </button>
      </div>
      <span role="status" className="text-[12px] text-[var(--ink-secondary)]">
        {feedback && tr(`library.${feedback}`)}
      </span>
    </div>
  );
}
