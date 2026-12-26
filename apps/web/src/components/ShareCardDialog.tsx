import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, CircleNotch, Copy, DownloadSimple, ShareNetwork, X } from "@phosphor-icons/react";
import type { Repo, SupportedLocale, TriageBrief } from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { t } from "../i18n";
import { downloadTextFile } from "../lib/download";
import { canShareFileOnMobile, canShareOnMobile, shareOrCopyText, shareOrDownloadFile } from "../lib/mobileShare";
import { ghostExit } from "../lib/motion";
import { formatRepoShareMarkdown } from "../views/explore/shareCard";
import {
  SHARE_CARD_HEIGHT,
  SHARE_CARD_THEMES,
  SHARE_CARD_WIDTH,
  buildShareCardSvg,
  redactShareText,
  shareCardFilename,
  type ShareCardTheme,
} from "./shareCardSvg";

export interface ShareCardDialogProps {
  repo: Repo;
  brief: TriageBrief | null;
  starredBy: Array<{ login: string }>;
  locale: SupportedLocale;
  onClose: () => void;
}

interface DialogCopy {
  title: string;
  close: string;
  preview: (repo: string, theme: string) => string;
  theme: string;
  themes: Record<ShareCardTheme, string>;
  png: string;
  svg: string;
  markdown: string;
  pngBusy: string;
  pngDone: string;
  pngFailed: string;
  svgDone: string;
  copied: string;
  copyFailed: string;
}

/** Kept here rather than in the shared catalogue, so it loads with this lazy chunk only. */
const COPY: Record<SupportedLocale, DialogCopy> = {
  "zh-TW": {
    title: "視覺分享卡",
    close: "關閉視覺分享卡",
    preview: (repo, theme) => `${repo} 的分享卡預覽，${theme}主題`,
    theme: "卡片主題",
    themes: { observatory: "觀測台暗黑", paper: "暖白紙感", constellation: "琥珀星群" },
    png: "下載 2× PNG",
    svg: "下載 SVG",
    markdown: "複製 Markdown",
    pngBusy: "正在產生 PNG",
    pngDone: "PNG 已開始下載",
    pngFailed: "無法產生 PNG，請改下載 SVG",
    svgDone: "SVG 已開始下載",
    copied: "已複製 Markdown",
    copyFailed: "複製失敗，請允許使用剪貼簿",
  },
  "zh-CN": {
    title: "视觉分享卡",
    close: "关闭视觉分享卡",
    preview: (repo, theme) => `${repo} 的分享卡预览，${theme}主题`,
    theme: "卡片主题",
    themes: { observatory: "观测台暗黑", paper: "暖白纸感", constellation: "琥珀星群" },
    png: "下载 2× PNG",
    svg: "下载 SVG",
    markdown: "复制 Markdown",
    pngBusy: "正在生成 PNG",
    pngDone: "PNG 已开始下载",
    pngFailed: "无法生成 PNG，请改为下载 SVG",
    svgDone: "SVG 已开始下载",
    copied: "已复制 Markdown",
    copyFailed: "复制失败，请允许使用剪贴板",
  },
  en: {
    title: "Visual share card",
    close: "Close visual share card",
    preview: (repo, theme) => `Share card preview for ${repo}, ${theme} theme`,
    theme: "Card theme",
    themes: {
      observatory: "Observatory Dark",
      paper: "Warm Paper",
      constellation: "Amber Constellation",
    },
    png: "Download 2× PNG",
    svg: "Download SVG",
    markdown: "Copy Markdown",
    pngBusy: "Creating the PNG",
    pngDone: "PNG download started",
    pngFailed: "Could not create the PNG. Download the SVG instead.",
    svgDone: "SVG download started",
    copied: "Markdown copied",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
  },
  ja: {
    title: "ビジュアル共有カード",
    close: "ビジュアル共有カードを閉じる",
    preview: (repo, theme) => `${repo} の共有カードのプレビュー、テーマ: ${theme}`,
    theme: "カードのテーマ",
    themes: { observatory: "観測台ダーク", paper: "ウォームペーパー", constellation: "琥珀の星群" },
    png: "2× PNG を保存",
    svg: "SVG を保存",
    markdown: "Markdown をコピー",
    pngBusy: "PNG を作成しています",
    pngDone: "PNG のダウンロードを開始しました",
    pngFailed: "PNG を作成できませんでした。SVG を保存してください",
    svgDone: "SVG のダウンロードを開始しました",
    copied: "Markdown をコピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください",
  },
  ko: {
    title: "비주얼 공유 카드",
    close: "비주얼 공유 카드 닫기",
    preview: (repo, theme) => `${repo} 공유 카드 미리보기, ${theme} 테마`,
    theme: "카드 테마",
    themes: { observatory: "관측소 다크", paper: "따뜻한 종이", constellation: "호박빛 별무리" },
    png: "2× PNG 다운로드",
    svg: "SVG 다운로드",
    markdown: "Markdown 복사",
    pngBusy: "PNG를 만드는 중",
    pngDone: "PNG 다운로드를 시작했습니다",
    pngFailed: "PNG를 만들지 못했습니다. SVG를 다운로드하세요",
    svgDone: "SVG 다운로드를 시작했습니다",
    copied: "Markdown을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요",
  },
};

/** A miniature of each background: canvas, then the accent of its star. */
const SWATCHES: Record<ShareCardTheme, { background: string; star: string }> = {
  observatory: { background: "#0a0b0f", star: "#f5b041" },
  paper: { background: "#f8f4eb", star: "#9a4508" },
  constellation: { background: "linear-gradient(135deg, #0d1233, #573650 70%, #93511f)", star: "#ffc766" },
};

const PNG_SCALE = 2;

/** Draws an SVG made at `PNG_SCALE` on a canvas of the same size; nothing leaves the browser. */
async function renderPng(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The card could not be drawn"));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = SHARE_CARD_WIDTH * PNG_SCALE;
    canvas.height = SHARE_CARD_HEIGHT * PNG_SCALE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No 2D canvas");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Empty PNG"))), "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Status = "pngBusy" | "pngDone" | "pngFailed" | "svgDone" | "copied" | "copyFailed" | "shared";

const ARROW_STEPS: Record<string, -1 | 1> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

const ACTION_CLASS = "h-9 max-sm:w-full [@media(hover:none)]:h-11";

export function ShareCardDialog({ repo, brief, starredBy, locale, onClose }: ShareCardDialogProps) {
  const copy = COPY[locale];
  const nativeShare = canShareOnMobile();
  const nativeFileShare = canShareFileOnMobile();
  const [theme, setTheme] = useState<ShareCardTheme>("observatory");
  const [status, setStatus] = useState<Status | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const themeRefs = useRef<Partial<Record<ShareCardTheme, HTMLButtonElement | null>>>({});
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!status || status === "pngBusy") return;
    const timer = window.setTimeout(() => setStatus(null), 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  const close = () => {
    ghostExit(backdropRef.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
    ghostExit(panelRef.current, [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translateY(6px) scale(0.985)" },
    ]);
    onClose();
  };
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: close });

  const card = { repo, brief, starredBy, locale };
  const svg = useMemo(
    () => buildShareCardSvg({ repo, brief, starredBy, locale }, { theme }),
    [repo, brief, starredBy, locale, theme],
  );
  // Shown as an image, like the PNG export: same fonts, and nothing in it can run.
  const previewSrc = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    [svg],
  );

  const onThemeKeyDown = (ev: KeyboardEvent) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const count = SHARE_CARD_THEMES.length;
    const step = ARROW_STEPS[ev.key];
    let index: number;
    if (step) index = (SHARE_CARD_THEMES.indexOf(theme) + step + count) % count;
    else if (ev.key === "Home") index = 0;
    else if (ev.key === "End") index = count - 1;
    else return;
    ev.preventDefault();
    const next = SHARE_CARD_THEMES[index];
    setTheme(next);
    themeRefs.current[next]?.focus();
  };

  const downloadPng = async () => {
    if (status === "pngBusy") return;
    setStatus("pngBusy");
    let result: Status = "pngDone";
    try {
      const png = await renderPng(buildShareCardSvg(card, { theme, scale: PNG_SCALE }));
      // Closing the dialog cancels a download that has not started yet.
      if (!mountedRef.current) return;
      const exportResult = await shareOrDownloadFile({
        blob: png,
        filename: shareCardFilename(repo.fullName, theme, "png"),
      });
      if (exportResult === "shared") result = "shared";
      if (exportResult === "cancelled") {
        if (mountedRef.current) setStatus(null);
        return;
      }
    } catch {
      result = "pngFailed";
    }
    if (mountedRef.current) setStatus(result);
  };

  const downloadSvg = () => {
    downloadTextFile({
      filename: shareCardFilename(repo.fullName, theme, "svg"),
      content: svg,
      mimeType: "image/svg+xml;charset=utf-8",
    });
    setStatus("svgDone");
  };

  const copyMarkdown = async () => {
    const markdown = formatRepoShareMarkdown({
      repo: { ...repo, description: redactShareText(repo.description) },
      brief: brief && {
        ...brief,
        oneLiner: redactShareText(brief.oneLiner),
        highlights: brief.highlights.map(redactShareText),
      },
      starredBy,
      locale,
    });
    let result: Status = "copied";
    try {
      const shared = await shareOrCopyText(markdown);
      if (shared === "cancelled") return;
      if (shared === "shared") result = "shared";
    } catch {
      result = "copyFailed";
    }
    if (mountedRef.current) setStatus(result);
  };

  const busy = status === "pngBusy";
  const failed = status === "pngFailed" || status === "copyFailed";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div
        ref={backdropRef}
        className="drawer-backdrop fixed inset-0"
        onClick={close}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        data-testid="share-card-dialog"
        data-theme-choice={theme}
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[760px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2 className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={close}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <img
            data-testid="share-card-preview"
            src={previewSrc}
            width={SHARE_CARD_WIDTH}
            height={SHARE_CARD_HEIGHT}
            alt={copy.preview(repo.fullName, copy.themes[theme])}
            className="block h-auto w-full rounded-[var(--radius-md)]"
            style={{ boxShadow: "0 0 0 1px var(--border-strong)" }}
          />

          <div
            role="radiogroup"
            aria-label={copy.theme}
            onKeyDown={onThemeKeyDown}
            className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            {SHARE_CARD_THEMES.map((id) => {
              const checked = id === theme;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    themeRefs.current[id] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  tabIndex={checked ? 0 : -1}
                  data-theme-option={id}
                  onClick={() => setTheme(id)}
                  className="btn-ghost h-11 min-w-0"
                  style={{
                    justifyContent: "flex-start",
                    gap: 10,
                    borderColor: checked ? "var(--ink)" : "var(--border-strong)",
                    color: checked ? "var(--ink)" : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-[21px] w-10 shrink-0 items-center justify-center rounded-[4px]"
                    style={{
                      background: SWATCHES[id].background,
                      boxShadow: "0 0 0 1px var(--border-strong)",
                    }}
                  >
                    <svg width="11" height="11" viewBox="-8 -8 16 16">
                      <path
                        d="M0-8L1.6-1.6L8 0L1.6 1.6L0 8L-1.6 1.6L-8 0L-1.6-1.6Z"
                        fill={SWATCHES[id].star}
                      />
                    </svg>
                  </span>
                  <span className="min-w-0 truncate leading-[1.4]">{copy.themes[id]}</span>
                  {checked && (
                    <Check size={14} weight="bold" aria-hidden="true" className="ml-auto shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              aria-disabled={busy}
              onClick={() => void downloadPng()}
              className={`btn-primary ${ACTION_CLASS}`}
            >
              {busy ? (
                <CircleNotch size={15} aria-hidden="true" className="motion-safe:animate-spin" />
              ) : (
                <DownloadSimple size={15} aria-hidden="true" />
              )}
              {nativeFileShare ? t(locale, "mobile.share.png") : copy.png}
            </button>
            <button type="button" onClick={downloadSvg} className={`btn-secondary ${ACTION_CLASS}`}>
              <DownloadSimple size={15} aria-hidden="true" />
              {copy.svg}
            </button>
            <button
              type="button"
              onClick={() => void copyMarkdown()}
              className={`btn-secondary ${ACTION_CLASS} sm:ml-auto`}
            >
              {status === "copied" || status === "shared" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : nativeShare ? (
                <ShareNetwork size={15} aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {nativeShare ? t(locale, "mobile.share.markdown") : copy.markdown}
            </button>
          </div>
          {/* Always takes its line, so a message never moves the buttons */}
          <p
            role="status"
            className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5]"
            style={{ color: failed ? "var(--status-danger)" : "var(--ink-muted)" }}
          >
            {status === "shared" ? t(locale, "mobile.share.done") : status ? copy[status] : ""}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
