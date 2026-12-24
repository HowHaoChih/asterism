import { useState, type ReactNode } from "react";
import { ArrowsClockwise, CheckCircle, Copy, DownloadSimple, Info, Warning } from "@phosphor-icons/react";
import {
  describeFootprint,
  describeFootprintGuarantee,
  footprintCopy,
  footprintFilename,
  formatFootprintBytes,
  formatFootprintCount,
  formatFootprintShare,
  formatFootprintSummary,
  normalizeLocale,
  type FootprintGuaranteeStatus,
  type FootprintReport,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";

/**
 * PrivacyFootprintPanel: what is stored on this device, how much room it takes, and which privacy
 * promises hold.
 *
 * A pure view that only reads. It gets a finished report of counts and sizes, and there is no
 * control that deletes or changes anything.
 */

export interface PrivacyFootprintPanelProps {
  /** Null until the first measurement is there. */
  report: FootprintReport | null;
  /** While measuring again, the last figures stay visible. */
  measuring?: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  onRefresh?: () => void;
}

interface PanelCopy {
  panel: string;
  refresh: string;
  measuring: string;
  updated: string;
  storage: string;
  breakdown: string;
  guarantees: string;
  copy: string;
  download: string;
  copied: string;
  copyFailed: string;
  measuredAt: (time: string) => string;
  note: string;
}

export const PRIVACY_FOOTPRINT_PANEL_COPY: Record<SupportedLocale, PanelCopy> = {
  "zh-TW": {
    panel: "本機資料用量報告",
    refresh: "重新測量",
    measuring: "正在測量…",
    updated: "測量完成。",
    storage: "瀏覽器儲存空間",
    breakdown: "資料分類",
    guarantees: "隱私檢查",
    copy: "複製摘要",
    download: "下載摘要",
    copied: "已複製摘要。",
    copyFailed: "無法寫入剪貼簿，請改用下載。",
    measuredAt: (t) => `測量時間 ${t}。`,
    note: "大小是估計值，實際占用的空間可能不同。這裡只讀取資料，不會更動或傳送任何內容。",
  },
  "zh-CN": {
    panel: "本地数据用量报告",
    refresh: "重新测量",
    measuring: "正在测量…",
    updated: "测量完成。",
    storage: "浏览器存储空间",
    breakdown: "数据分类",
    guarantees: "隐私检查",
    copy: "复制摘要",
    download: "下载摘要",
    copied: "已复制摘要。",
    copyFailed: "无法写入剪贴板，请改用下载。",
    measuredAt: (t) => `测量时间 ${t}。`,
    note: "大小是估计值，实际占用的空间可能不同。这里只读取数据，不会更改或发送任何内容。",
  },
  en: {
    panel: "Local data report",
    refresh: "Measure again",
    measuring: "Measuring…",
    updated: "Measurement finished.",
    storage: "Browser storage",
    breakdown: "What is stored",
    guarantees: "Privacy checklist",
    copy: "Copy summary",
    download: "Download summary",
    copied: "Summary copied.",
    copyFailed: "Could not write to the clipboard. Download the summary instead.",
    measuredAt: (t) => `Measured at ${t}.`,
    note: "Sizes are estimates, so the space in use can differ. This report only reads your data and neither changes nor sends anything.",
  },
  ja: {
    panel: "ローカルデータのレポート",
    refresh: "再測定",
    measuring: "測定しています…",
    updated: "測定が完了しました。",
    storage: "ブラウザの保存容量",
    breakdown: "データの内訳",
    guarantees: "プライバシーの確認",
    copy: "要約をコピー",
    download: "要約をダウンロード",
    copied: "要約をコピーしました。",
    copyFailed: "クリップボードに書き込めませんでした。ダウンロードをお使いください。",
    measuredAt: (t) => `${t} に測定。`,
    note: "サイズは推定値で、実際の使用量とは異なる場合があります。データは読み取るだけで、変更も送信もしません。",
  },
  ko: {
    panel: "로컬 데이터 보고서",
    refresh: "다시 측정",
    measuring: "측정하는 중…",
    updated: "측정을 마쳤습니다.",
    storage: "브라우저 저장 공간",
    breakdown: "데이터 분류",
    guarantees: "개인정보 점검",
    copy: "요약 복사",
    download: "요약 다운로드",
    copied: "요약을 복사했습니다.",
    copyFailed: "클립보드에 쓸 수 없습니다. 다운로드를 이용하세요.",
    measuredAt: (t) => `${t}에 측정.`,
    note: "크기는 추정치라 실제 사용 공간과 다를 수 있습니다. 데이터를 읽기만 하며 바꾸거나 전송하지 않습니다.",
  },
};

const MUTED = { color: "var(--ink-muted)" } as const;
const SECONDARY = { color: "var(--ink-secondary)" } as const;
const TRACK = { background: "var(--surface-active)", boxShadow: "inset 0 0 0 1px var(--border)" } as const;

const STATUS_COLOR: Record<FootprintGuaranteeStatus, string> = {
  kept: "var(--status-ok)",
  notice: "var(--status-warn)",
  unknown: "var(--ink-secondary)",
};
const STATUS_ICON = { kept: CheckCircle, notice: Warning, unknown: Info } as const;

function clock(iso: string, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <h3 className="m-0 text-[13px] font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function StorageBlock({ report, locale }: { report: FootprintReport; locale: SupportedLocale }) {
  const copy = PRIVACY_FOOTPRINT_PANEL_COPY[locale];
  const core = footprintCopy(locale);
  const { storage, persisted } = report;
  const used = storage && core.storageUsed(formatFootprintBytes(storage.usage), formatFootprintBytes(storage.quota));
  const share = storage && formatFootprintShare(storage.usedPercent, storage.usage);
  return (
    <Block title={copy.storage}>
      {storage ? (
        <>
          <div className="tabular mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[12.5px]" style={SECONDARY}>
            <span>{used}</span>
            <span>{share}</span>
          </div>
          <div
            role="progressbar"
            aria-label={copy.storage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={storage.usedPercent}
            aria-valuetext={`${share}, ${used}`}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full"
            style={TRACK}
            data-testid="privacy-footprint-storage"
            data-level={storage.level}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${storage.usedPercent}%`,
                background: storage.level === "high" ? "var(--status-warn)" : "var(--accent)",
              }}
            />
          </div>
        </>
      ) : (
        <p className="m-0 mt-1 text-[12.5px] leading-[1.55]" style={SECONDARY} data-testid="privacy-footprint-unsupported">
          {core.storageUnsupported}
        </p>
      )}
      {(storage?.level === "high" || persisted !== null) && (
        <p className="m-0 mt-1.5 text-[12px] leading-[1.5]" style={MUTED} data-testid="privacy-footprint-persistence">
          {storage?.level === "high" ? core.storageHigh : persisted ? core.persisted : core.notPersisted}
        </p>
      )}
    </Block>
  );
}

function BreakdownTable({ report, locale }: { report: FootprintReport; locale: SupportedLocale }) {
  const core = footprintCopy(locale);
  const [category, items, size, share] = core.summary.columns;
  const number = "tabular whitespace-nowrap py-2 pl-3 text-right align-top";
  return (
    <table
      className="mt-1 w-full border-collapse text-[12.5px]"
      aria-label={PRIVACY_FOOTPRINT_PANEL_COPY[locale].breakdown}
      data-testid="privacy-footprint-table"
    >
      <thead>
        <tr className="text-[12px]" style={MUTED}>
          <th scope="col" className="py-1 text-left font-normal">
            {category}
          </th>
          {[items, size, share].map((label) => (
            <th key={label} scope="col" className="whitespace-nowrap py-1 pl-3 text-right font-normal">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {report.categories.map(({ id, items: count, bytes, sharePercent }) => (
          <tr key={id} className="border-t border-[var(--divider)]" data-testid={`privacy-footprint-${id}`}>
            <th scope="row" className="w-full min-w-0 py-2 text-left align-top font-normal">
              <span className="font-medium">{core.category[id].label}</span>
              <span className="hidden text-[12px] leading-[1.5] sm:block" style={MUTED}>
                {core.category[id].detail}
              </span>
              {/* The share stands next to it as a number. */}
              <span aria-hidden className="mt-1.5 block h-1 overflow-hidden rounded-full" style={TRACK}>
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${sharePercent ?? 0}%`, background: "var(--accent)" }}
                />
              </span>
            </th>
            <td className={number}>{formatFootprintCount(count)}</td>
            <td className={number}>{bytes === null ? core.notMeasured : formatFootprintBytes(bytes)}</td>
            <td className={number}>{formatFootprintShare(sharePercent, bytes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PrivacyFootprintPanel({ report, measuring = false, locale, onRefresh }: PrivacyFootprintPanelProps) {
  const lang = normalizeLocale(locale, "en");
  const copy = PRIVACY_FOOTPRINT_PANEL_COPY[lang];
  const core = footprintCopy(lang);
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | null>(null);

  const handleCopy = async (current: FootprintReport) => {
    try {
      await navigator.clipboard.writeText(formatFootprintSummary(current, lang));
      setFeedback("copied");
    } catch {
      setFeedback("copyFailed");
    }
  };

  const handleDownload = (current: FootprintReport) => {
    setFeedback(null);
    downloadTextFile({
      filename: footprintFilename(current),
      content: formatFootprintSummary(current, lang),
      mimeType: "text/markdown;charset=utf-8",
    });
  };

  return (
    <section
      lang={lang}
      aria-label={copy.panel}
      aria-busy={measuring}
      data-testid="privacy-footprint-panel"
      data-reason={report?.reason}
      className="min-w-0 divide-y divide-[var(--divider)] break-words"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3">
        <div className="min-w-0 grow basis-[220px] text-[13px] leading-[1.5]">
          {report && (
            <p className="m-0" data-testid="privacy-footprint-headline">
              {describeFootprint(report, lang)}
            </p>
          )}
          <p role="status" className={report ? "sr-only" : "m-0"} style={MUTED} data-testid="privacy-footprint-status">
            {measuring ? copy.measuring : copy.updated}
          </p>
        </div>
        {onRefresh && (
          // Not `disabled`: that would drop the keyboard focus on every measurement.
          <button
            type="button"
            aria-disabled={measuring}
            onClick={() => !measuring && onRefresh()}
            className={`btn-secondary shrink-0 ${measuring ? "cursor-default opacity-60" : ""}`}
            style={{ height: 32 }}
            data-testid="privacy-footprint-refresh"
          >
            <ArrowsClockwise
              size={14}
              aria-hidden
              className={measuring ? "animate-spin motion-reduce:animate-none" : ""}
            />
            {copy.refresh}
          </button>
        )}
      </div>

      {!report && measuring && (
        <div aria-hidden className="min-h-[340px] space-y-4 px-4 py-4" data-testid="privacy-footprint-skeleton">
          {[0, 1, 2].map((row) => (
            <div key={row} className="space-y-2">
              <div className="skeleton-line w-2/5" />
              <div className="skeleton-line w-full" />
            </div>
          ))}
        </div>
      )}

      {report && (
        <>
          <StorageBlock report={report} locale={lang} />

          {report.reason === "measured" && (
            <Block title={copy.breakdown}>
              <BreakdownTable report={report} locale={lang} />
            </Block>
          )}

          <Block title={copy.guarantees}>
            <ul className="m-0 mt-1 list-none space-y-2.5 p-0" data-testid="privacy-footprint-guarantees">
              {report.guarantees.map(({ id, status }) => {
                const Icon = STATUS_ICON[status];
                return (
                  <li key={id} className="flex min-w-0 gap-2 text-[12.5px] leading-[1.55]" data-guarantee={id} data-status={status}>
                    <Icon size={16} weight="fill" aria-hidden className="mt-0.5 shrink-0" style={{ color: STATUS_COLOR[status] }} />
                    <div className="min-w-0 grow">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-medium">{core.guarantee[id]}</span>
                        <span className="text-[12px]" style={{ color: STATUS_COLOR[status] }}>
                          {core.status[status]}
                        </span>
                      </div>
                      <p className="m-0" style={SECONDARY}>
                        {describeFootprintGuarantee(id, report, lang)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Block>

          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            <button
              type="button"
              className="btn-secondary"
              style={{ height: 32 }}
              onClick={() => void handleCopy(report)}
              data-testid="privacy-footprint-copy"
            >
              <Copy size={14} aria-hidden />
              {copy.copy}
            </button>
            <button
              type="button"
              className="btn-ghost"
              style={{ height: 32 }}
              onClick={() => handleDownload(report)}
              data-testid="privacy-footprint-download"
            >
              <DownloadSimple size={14} aria-hidden />
              {copy.download}
            </button>
            <span role="status" className="min-w-0 text-[12px]" style={SECONDARY} data-testid="privacy-footprint-feedback">
              {feedback && copy[feedback]}
            </span>
          </div>
        </>
      )}

      <p className="m-0 px-4 py-2.5 text-[12px] leading-[1.5]" style={MUTED} data-testid="privacy-footprint-note">
        {report && `${copy.measuredAt(clock(report.measuredAt, lang))} `}
        {copy.note}
      </p>
    </section>
  );
}
