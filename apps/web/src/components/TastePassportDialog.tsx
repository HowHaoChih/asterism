import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CircleNotch, Copy, DownloadSimple, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import {
  TASTE_PASSPORT_HEIGHT,
  TASTE_PASSPORT_WIDTH,
  buildTastePassportMarkdown,
  buildTastePassportSvg,
  deriveTasteArchetype,
  renderSvgToPngBlob,
  resolveTastePassportLocale,
  type TastePassportData,
  type TastePassportLocale,
  type TastePassportTheme,
} from "../lib/tastePassportSvg";

export interface TastePassportDialogProps {
  open: boolean;
  data: TastePassportData;
  locale?: string;
  onClose: () => void;
}

interface DialogCopy {
  title: string;
  close: string;
  theme: string;
  themes: Record<TastePassportTheme, string>;
  hideHandle: string;
  hideHandleHint: string;
  previewAlt: (archetype: string) => string;
  downloadSvg: string;
  downloadPng: string;
  exportingPng: string;
  copyMarkdown: string;
  copied: string;
  svgSaved: string;
  pngSaved: string;
  svgFailed: string;
  pngFailed: string;
  copyFailed: string;
}

const COPY: Record<TastePassportLocale, DialogCopy> = {
  "zh-TW": {
    title: "開源品味護照",
    close: "關閉",
    theme: "卡片主題",
    themes: { "obsidian-observatory": "黑曜天文台", "warm-editorial": "暖紙誌面" },
    hideHandle: "隱藏帳號名稱",
    hideHandleHint: "卡片、檔案與摘要都不會出現你的帳號。",
    previewAlt: (archetype) => `品味護照預覽：${archetype}`,
    downloadSvg: "下載 SVG",
    downloadPng: "下載 2× PNG",
    exportingPng: "正在匯出 PNG…",
    copyMarkdown: "複製 Markdown 摘要",
    copied: "已複製",
    svgSaved: "已下載 SVG。",
    pngSaved: "已下載 PNG（2400×1350）。",
    svgFailed: "無法下載 SVG，請再試一次。",
    pngFailed: "無法匯出 PNG，請再試一次，或改為下載 SVG。",
    copyFailed: "無法寫入剪貼簿，請確認瀏覽器權限後再試一次。",
  },
  "zh-CN": {
    title: "开源品味护照",
    close: "关闭",
    theme: "卡片主题",
    themes: { "obsidian-observatory": "黑曜天文台", "warm-editorial": "暖纸刊物" },
    hideHandle: "隐藏账号名称",
    hideHandleHint: "卡片、文件与摘要都不会出现你的账号。",
    previewAlt: (archetype) => `品味护照预览：${archetype}`,
    downloadSvg: "下载 SVG",
    downloadPng: "下载 2× PNG",
    exportingPng: "正在导出 PNG…",
    copyMarkdown: "复制 Markdown 摘要",
    copied: "已复制",
    svgSaved: "已下载 SVG。",
    pngSaved: "已下载 PNG（2400×1350）。",
    svgFailed: "无法下载 SVG，请重试。",
    pngFailed: "无法导出 PNG，请重试，或改为下载 SVG。",
    copyFailed: "无法写入剪贴板，请确认浏览器权限后重试。",
  },
  en: {
    title: "Open-Source Taste Passport",
    close: "Close",
    theme: "Card theme",
    themes: { "obsidian-observatory": "Obsidian Observatory", "warm-editorial": "Warm Editorial" },
    hideHandle: "Hide account name",
    hideHandleHint: "Your account stays out of the card, the files and the summary.",
    previewAlt: (archetype) => `Taste passport preview: ${archetype}`,
    downloadSvg: "Download SVG",
    downloadPng: "Download 2× PNG",
    exportingPng: "Exporting PNG…",
    copyMarkdown: "Copy Markdown summary",
    copied: "Copied",
    svgSaved: "SVG downloaded.",
    pngSaved: "PNG downloaded (2400×1350).",
    svgFailed: "The SVG could not be downloaded. Try again.",
    pngFailed: "The PNG could not be exported. Try again, or download the SVG.",
    copyFailed: "The clipboard is not available. Check the browser permission and try again.",
  },
  ja: {
    title: "オープンソース・テイストパスポート",
    close: "閉じる",
    theme: "カードのテーマ",
    themes: { "obsidian-observatory": "黒曜の天文台", "warm-editorial": "温かな紙面" },
    hideHandle: "アカウント名を隠す",
    hideHandleHint: "カード、ファイル、要約のどこにもアカウント名は載りません。",
    previewAlt: (archetype) => `テイストパスポートのプレビュー：${archetype}`,
    downloadSvg: "SVG をダウンロード",
    downloadPng: "2× PNG をダウンロード",
    exportingPng: "PNG を書き出し中…",
    copyMarkdown: "Markdown の要約をコピー",
    copied: "コピーしました",
    svgSaved: "SVG をダウンロードしました。",
    pngSaved: "PNG をダウンロードしました（2400×1350）。",
    svgFailed: "SVG をダウンロードできませんでした。もう一度お試しください。",
    pngFailed: "PNG を書き出せませんでした。もう一度試すか、SVG をダウンロードしてください。",
    copyFailed: "クリップボードに書き込めません。ブラウザの権限を確認してください。",
  },
  ko: {
    title: "오픈소스 취향 여권",
    close: "닫기",
    theme: "카드 테마",
    themes: { "obsidian-observatory": "흑요석 천문대", "warm-editorial": "따뜻한 지면" },
    hideHandle: "계정 이름 숨기기",
    hideHandleHint: "카드, 파일, 요약 어디에도 계정 이름이 나오지 않습니다.",
    previewAlt: (archetype) => `취향 여권 미리보기: ${archetype}`,
    downloadSvg: "SVG 다운로드",
    downloadPng: "2× PNG 다운로드",
    exportingPng: "PNG 내보내는 중…",
    copyMarkdown: "Markdown 요약 복사",
    copied: "복사됨",
    svgSaved: "SVG를 다운로드했습니다.",
    pngSaved: "PNG를 다운로드했습니다(2400×1350).",
    svgFailed: "SVG를 다운로드하지 못했습니다. 다시 시도하세요.",
    pngFailed: "PNG를 내보내지 못했습니다. 다시 시도하거나 SVG를 다운로드하세요.",
    copyFailed: "클립보드에 쓸 수 없습니다. 브라우저 권한을 확인하고 다시 시도하세요.",
  },
};

/** Mirrors the card palettes: background, ink, accent. */
const THEMES: ReadonlyArray<{ id: TastePassportTheme; swatch: readonly [string, string, string] }> = [
  { id: "obsidian-observatory", swatch: ["#090c14", "#f8fafc", "#f59e0b"] },
  { id: "warm-editorial", swatch: ["#faf7f2", "#18181b", "#b45309"] },
];

const COPIED_RESET_MS = 2000;
const TOUCH_HEIGHT = "min-h-9 [@media(hover:none)]:min-h-11";

function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  // The browser needs a moment to pick the blob up.
  setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, 1000);
}

export function TastePassportDialog({ open, ...props }: TastePassportDialogProps) {
  // Mounting on open starts every visit from the caller's data, with no stale feedback.
  return open ? <TastePassportPanel {...props} /> : null;
}

function TastePassportPanel({ data, locale, onClose }: Omit<TastePassportDialogProps, "open">) {
  const lang = resolveTastePassportLocale(locale ?? data.locale);
  const copy = COPY[lang];
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const [theme, setTheme] = useState<TastePassportTheme>("obsidian-observatory");
  const [redactHandle, setRedactHandle] = useState(data.redactHandle === true);
  const [today] = useState(localToday);
  const [exporting, setExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const passport = useMemo<TastePassportData>(
    () => ({ ...data, locale: lang, redactHandle, generatedAt: data.generatedAt || today }),
    [data, lang, redactHandle, today],
  );
  const svg = useMemo(() => buildTastePassportSvg(passport, theme), [passport, theme]);
  const previewUrl = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, [svg]);
  const archetype = useMemo(() => deriveTasteArchetype(passport), [passport]);
  const filename = `asterism-taste-passport-${theme}`;

  const saveSvg = () => {
    try {
      downloadTextFile({
        filename: `${filename}.svg`,
        content: svg,
        mimeType: "image/svg+xml;charset=utf-8",
      });
      setFeedback({ ok: true, text: copy.svgSaved });
    } catch {
      setFeedback({ ok: false, text: copy.svgFailed });
    }
  };

  const savePng = async () => {
    if (exporting) return;
    setExporting(true);
    setFeedback(null);
    try {
      const blob = await renderSvgToPngBlob(svg);
      if (!mounted.current) return;
      downloadBlob(`${filename}@2x.png`, blob);
      setFeedback({ ok: true, text: copy.pngSaved });
    } catch {
      if (mounted.current) setFeedback({ ok: false, text: copy.pngFailed });
    } finally {
      if (mounted.current) setExporting(false);
    }
  };

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(buildTastePassportMarkdown(passport));
      if (!mounted.current) return;
      setCopied(true);
      setFeedback(null);
    } catch {
      if (!mounted.current) return;
      setCopied(false);
      setFeedback({ ok: false, text: copy.copyFailed });
    }
  };

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      data-testid="taste-passport-backdrop"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        lang={lang}
        data-testid="taste-passport-dialog"
        tabIndex={-1}
        className="dialog-surface flex max-h-full w-full min-w-0 max-w-[880px] flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3 sm:pl-5">
          <h2 className="heading-section m-0 min-w-0 truncate" style={{ fontSize: 15 }}>
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-8 w-8 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={copy.close}
          >
            <X size={15} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 text-[13px] sm:px-5">
          <img
            src={previewUrl}
            alt={copy.previewAlt(archetype.title)}
            width={TASTE_PASSPORT_WIDTH}
            height={TASTE_PASSPORT_HEIGHT}
            data-testid="taste-passport-preview"
            className="block h-auto w-full max-w-full shrink-0 rounded-[var(--radius-md)]"
            style={{ boxShadow: "0 0 0 1px var(--border-strong)" }}
          />

          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div role="group" aria-label={copy.theme} className="flex min-w-0 flex-wrap gap-2">
              {THEMES.map(({ id, swatch: [background, ink, accent] }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={theme === id}
                  onClick={() => setTheme(id)}
                  className={`btn-secondary ${TOUCH_HEIGHT}`}
                  // Inline, because the unlayered .btn-secondary rules beat utility classes.
                  style={
                    theme === id
                      ? { background: "var(--surface-active)", boxShadow: "inset 0 0 0 1.5px var(--ink)" }
                      : undefined
                  }
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-4 w-6 shrink-0 items-center justify-center gap-[3px] rounded-[3px]"
                    style={{ background, boxShadow: "0 0 0 1px var(--border-strong)" }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: ink }} />
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: accent }} />
                  </span>
                  {copy.themes[id]}
                </button>
              ))}
            </div>
            <label
              className={`flex min-w-0 cursor-pointer items-start gap-2.5 py-1.5 ${TOUCH_HEIGHT}`}
            >
              <input
                type="checkbox"
                checked={redactHandle}
                onChange={(event) => setRedactHandle(event.target.checked)}
                aria-describedby="taste-passport-privacy-hint"
                aria-label={copy.hideHandle}
                className="m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block font-medium text-[var(--ink)]">{copy.hideHandle}</span>
                <span
                  id="taste-passport-privacy-hint"
                  className="block text-[12.5px] text-[var(--ink-muted)]"
                >
                  {copy.hideHandleHint}
                </span>
              </span>
            </label>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-5">
          <div className="min-w-0 basis-full text-[12.5px] empty:hidden sm:mr-auto sm:flex-1 sm:basis-0">
            {feedback && (
              <p
                role={feedback.ok ? "status" : "alert"}
                className="m-0"
                style={{ color: feedback.ok ? "var(--ink-secondary)" : "var(--status-danger)" }}
              >
                {feedback.text}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void copyMarkdown()}
            className={`btn-secondary ${TOUCH_HEIGHT} max-sm:w-full`}
          >
            {copied ? (
              <Check size={15} weight="bold" aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            <span aria-live="polite">{copied ? copy.copied : copy.copyMarkdown}</span>
          </button>
          <button
            type="button"
            onClick={saveSvg}
            className={`btn-secondary ${TOUCH_HEIGHT} max-sm:flex-1`}
          >
            <DownloadSimple size={15} aria-hidden="true" />
            {copy.downloadSvg}
          </button>
          {/* aria-disabled, not disabled: a disabled button would drop the keyboard focus. */}
          <button
            type="button"
            onClick={() => void savePng()}
            aria-disabled={exporting}
            aria-busy={exporting}
            className={`btn-primary ${TOUCH_HEIGHT} aria-disabled:cursor-progress aria-disabled:opacity-60 max-sm:flex-1`}
          >
            {exporting ? (
              <CircleNotch size={15} aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <DownloadSimple size={15} aria-hidden="true" />
            )}
            {exporting ? copy.exportingPng : copy.downloadPng}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
