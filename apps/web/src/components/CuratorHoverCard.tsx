import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useBackLayer } from "../hooks/useBackNavigation";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useTouchUi } from "../hooks/useTouchUi";
import { t as translate } from "../i18n";
import { formatStars, languageColor } from "../lib/format";

/* ============================================================================
 * CuratorHoverCard — 策展人（伯樂）即時迷你檔案卡
 *
 * Design contract:
 *  - Zero external dependencies (React + the in-repo format helpers only).
 *  - Every visual value resolves to an existing Asterism design token
 *    (--surface-elevated / --border-strong / --shadow-dialog / --radius-lg ...).
 *  - All timing/state transitions live in a framework-agnostic machine
 *    (createCuratorHoverMachine) so the behaviour is deterministic and
 *    testable without a DOM.
 *  - All user-facing copy is bundled for the five supported locales.
 * ========================================================================== */

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export interface CuratorPreviewInfo {
  login: string;
  name?: string | null;
  avatarUrl?: string | null;
  bio?: string | null;
  topLanguages?: readonly string[];
  sharedStarsCount?: number;
  recentSignalCount?: number;
  affinityPercent?: number | null;
}

export interface CuratorHoverCardProps {
  /** A function is only called while the card is open, so closed cards cost nothing. */
  curator: CuratorPreviewInfo | (() => CuratorPreviewInfo);
  locale?: string;
  /** Roving tab index of the trigger. Defaults to 0. */
  tabIndex?: 0 | -1;
  /** Extra controls at the end of the card's header. */
  pager?: ReactNode;
  /** Hover-intent delay before the card expands. Defaults to 180ms. */
  hoverDelayMs?: number;
  /** Ignore mouse entry when a surface moves under a stationary pointer. */
  requirePointerMovement?: boolean;
  /** Grace period before the card collapses. Defaults to 140ms. */
  closeDelayMs?: number;
  onFilterByCurator?: (login: string) => void;
  children: ReactNode;
}

/* -------------------------------------------------------------------------- */
/* Bundled i18n (zh-TW / zh-CN / en / ja / ko)                                 */
/* -------------------------------------------------------------------------- */

export type CuratorCardLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const CURATOR_CARD_LOCALES: readonly CuratorCardLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export type CuratorCardMessageKey =
  | "card.title"
  | "card.affinity"
  | "card.languages"
  | "card.sharedStars"
  | "card.recentSignals"
  | "card.filterAction"
  | "card.githubAction"
  | "card.triggerTitle"
  | "card.noLanguages"
  | "card.noAffinity";

export const CURATOR_CARD_MESSAGES: Record<
  CuratorCardLocale,
  Record<CuratorCardMessageKey, string>
> = {
  "zh-TW": {
    "card.title": "伯樂速寫",
    "card.affinity": "品味契合度",
    "card.languages": "核心擅長語言",
    "card.sharedStars": "近期共同星標",
    "card.recentSignals": "近期訊號",
    "card.filterAction": "僅看此伯樂推薦",
    "card.githubAction": "開啟 GitHub 檔案",
    "card.triggerTitle": "查看策展人速寫",
    "card.noLanguages": "尚未標記語言",
    "card.noAffinity": "尚未計算契合度",
  },
  "zh-CN": {
    "card.title": "伯乐速写",
    "card.affinity": "品味契合度",
    "card.languages": "核心擅长语言",
    "card.sharedStars": "近期共同标星",
    "card.recentSignals": "近期信号",
    "card.filterAction": "仅看此伯乐推荐",
    "card.githubAction": "打开 GitHub 档案",
    "card.triggerTitle": "查看策展人速写",
    "card.noLanguages": "尚未标记语言",
    "card.noAffinity": "尚未计算契合度",
  },
  en: {
    "card.title": "Tastemaker profile",
    "card.affinity": "Taste affinity",
    "card.languages": "Top languages",
    "card.sharedStars": "Shared stars (recent)",
    "card.recentSignals": "Recent signals",
    "card.filterAction": "Show only this curator's picks",
    "card.githubAction": "Open GitHub profile",
    "card.triggerTitle": "View tastemaker profile",
    "card.noLanguages": "No languages tagged yet",
    "card.noAffinity": "Affinity not measured yet",
  },
  ja: {
    "card.title": "キュレーターのプロフィール",
    "card.affinity": "味の相性",
    "card.languages": "主な言語",
    "card.sharedStars": "最近の共同スター",
    "card.recentSignals": "最近のシグナル",
    "card.filterAction": "このキュレーターのおすすめだけ表示",
    "card.githubAction": "GitHub プロフィールを開く",
    "card.triggerTitle": "キュレーターのプロフィールを見る",
    "card.noLanguages": "言語タグはまだありません",
    "card.noAffinity": "相性はまだ計算されていません",
  },
  ko: {
    "card.title": "큐레이터 프로필",
    "card.affinity": "취향 궁합",
    "card.languages": "주요 사용 언어",
    "card.sharedStars": "최근 공동 스타",
    "card.recentSignals": "최근 시그널",
    "card.filterAction": "이 큐레이터 추천만 보기",
    "card.githubAction": "GitHub 프로필 열기",
    "card.triggerTitle": "큐레이터 프로필 보기",
    "card.noLanguages": "아직 등록된 언어가 없습니다",
    "card.noAffinity": "취향 궁합을 아직 계산하지 않았습니다",
  },
};

/** Normalizes any locale string onto one of the five supported locales. */
export function normalizeCuratorCardLocale(locale?: string | null): CuratorCardLocale {
  const raw = typeof locale === "string" ? locale.trim().toLowerCase() : "";
  if (!raw) return "en";
  if (raw.startsWith("zh")) {
    if (
      raw.includes("hant") ||
      raw.includes("tw") ||
      raw.includes("hk") ||
      raw.includes("mo")
    ) {
      return "zh-TW";
    }
    if (
      raw.includes("hans") ||
      raw.includes("cn") ||
      raw.includes("sg") ||
      raw.includes("my")
    ) {
      return "zh-CN";
    }
    return "zh-TW";
  }
  if (raw.startsWith("ja")) return "ja";
  if (raw.startsWith("ko")) return "ko";
  return "en";
}

/** Locale-aware copy lookup; unknown locales fall back to English. */
export function translateCuratorCard(
  locale: string | undefined | null,
  key: CuratorCardMessageKey,
): string {
  return CURATOR_CARD_MESSAGES[normalizeCuratorCardLocale(locale)][key];
}

/* -------------------------------------------------------------------------- */
/* Sanitizers / safe derivations                                               */
/* -------------------------------------------------------------------------- */

/** GitHub login grammar: 1–39 chars, alphanumerics and inner hyphens only. */
const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/** Returns the trimmed login when it is a valid GitHub handle, else null. */
export function sanitizeGitHubLogin(login: string | null | undefined): string | null {
  if (typeof login !== "string") return null;
  const trimmed = login.trim();
  if (!trimmed || trimmed.length > 39) return null;
  if (!GITHUB_LOGIN_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/** Builds the GitHub profile URL, or null when the login is not trustworthy. */
export function buildGitHubProfileUrl(login: string | null | undefined): string | null {
  const safe = sanitizeGitHubLogin(login);
  return safe ? `https://github.com/${safe}` : null;
}

/** Accepts https:// avatar URLs only; everything else falls back to initials. */
export function resolveAvatarSrc(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Clamps affinity into 0..100 and rejects NaN / Infinity. */
export function clampAffinityPercent(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return 0;
  if (value > 100) return 100;
  return Math.round(value);
}

/** Two-letter fallback badge (kept aria-hidden so it never pollutes names). */
export function getInitials(
  name?: string | null,
  login?: string | null,
): string {
  const source = (typeof name === "string" ? name.trim() : "") ||
    (typeof login === "string" ? login.trim() : "");
  if (!source) return "?";
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const first = [...words[0]][0] ?? "";
    const second = [...words[1]][0] ?? "";
    return (first + second).toUpperCase();
  }
  const chars = [...source];
  if (chars.length === 1) return chars[0].toUpperCase();
  return chars.slice(0, 2).join("").toUpperCase();
}

/* -------------------------------------------------------------------------- */
/* Hover-intent machine (framework agnostic, fully testable)                   */
/* -------------------------------------------------------------------------- */

export interface CuratorHoverMachineOptions {
  hoverDelayMs?: number;
  closeDelayMs?: number;
}

export interface CuratorHoverMachine {
  isOpen(): boolean;
  /** Expand immediately (keyboard focus / click). */
  openNow(): void;
  /** Collapse immediately (Escape). */
  closeNow(): void;
  /** Expand after the hover-intent delay. */
  scheduleOpen(): void;
  /** Collapse after the grace delay. */
  scheduleClose(): void;
  /** Drop every pending timer without changing the open state. */
  cancelPending(): void;
  /** Drop every pending timer and every listener. */
  destroy(): void;
  subscribe(listener: () => void): () => void;
}

export const DEFAULT_CURATOR_HOVER_DELAY_MS = 180;
export const DEFAULT_CURATOR_CLOSE_DELAY_MS = 140;

export function createCuratorHoverMachine(
  options: CuratorHoverMachineOptions = {},
): CuratorHoverMachine {
  const hoverDelayMs = Math.max(
    0,
    options.hoverDelayMs ?? DEFAULT_CURATOR_HOVER_DELAY_MS,
  );
  const closeDelayMs = Math.max(
    0,
    options.closeDelayMs ?? DEFAULT_CURATOR_CLOSE_DELAY_MS,
  );

  let open = false;
  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  const clearOpenTimer = () => {
    if (openTimer !== null) {
      clearTimeout(openTimer);
      openTimer = null;
    }
  };
  const clearCloseTimer = () => {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };
  const setOpen = (next: boolean) => {
    if (open === next) return;
    open = next;
    emit();
  };

  return {
    isOpen: () => open,
    openNow() {
      clearOpenTimer();
      clearCloseTimer();
      setOpen(true);
    },
    closeNow() {
      clearOpenTimer();
      clearCloseTimer();
      setOpen(false);
    },
    scheduleOpen() {
      clearCloseTimer();
      if (open) return;
      clearOpenTimer();
      openTimer = setTimeout(() => {
        openTimer = null;
        setOpen(true);
      }, hoverDelayMs);
    },
    scheduleClose() {
      clearOpenTimer();
      if (!open) return;
      clearCloseTimer();
      closeTimer = setTimeout(() => {
        closeTimer = null;
        setOpen(false);
      }, closeDelayMs);
    },
    cancelPending() {
      clearOpenTimer();
      clearCloseTimer();
    },
    destroy() {
      clearOpenTimer();
      clearCloseTimer();
      listeners.clear();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Handler factories (shared by the JSX and by the DOM-free test suite)         */
/* -------------------------------------------------------------------------- */

export interface CuratorKeyEventLike {
  key: string;
  preventDefault?: () => void;
}

export interface CuratorTriggerHandlers {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onClick: () => void;
  onKeyDown: (event: CuratorKeyEventLike) => void;
}

export interface CuratorCardHandlers {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onKeyDown: (event: CuratorKeyEventLike) => void;
}

const ACTIVATION_KEYS = new Set(["Enter", " ", "Spacebar"]);

export function createCuratorTriggerHandlers(
  machine: CuratorHoverMachine,
): CuratorTriggerHandlers {
  return {
    onMouseEnter: () => machine.scheduleOpen(),
    onMouseLeave: () => machine.scheduleClose(),
    onFocus: () => machine.openNow(),
    onBlur: () => machine.scheduleClose(),
    onClick: () => machine.openNow(),
    onKeyDown: (event) => {
      if (ACTIVATION_KEYS.has(event.key)) {
        event.preventDefault?.();
        machine.openNow();
        return;
      }
      // A closed card leaves Escape to whatever is around it, such as the drawer.
      if (event.key === "Escape" && machine.isOpen()) {
        event.preventDefault?.();
        machine.closeNow();
      }
    },
  };
}

export function createCuratorCardHandlers(
  machine: CuratorHoverMachine,
  options: { onEscape?: () => void } = {},
): CuratorCardHandlers {
  return {
    onMouseEnter: () => machine.cancelPending(),
    onMouseLeave: () => machine.scheduleClose(),
    onFocus: () => machine.cancelPending(),
    onBlur: () => machine.scheduleClose(),
    onKeyDown: (event) => {
      if (event.key === "Escape") {
        event.preventDefault?.();
        machine.closeNow();
        options.onEscape?.();
      }
    },
  };
}

/** Builds the "only this curator" action handler. */
export function createCuratorFilterHandler(
  login: string,
  onFilterByCurator?: (login: string) => void,
): () => void {
  return () => {
    onFilterByCurator?.(login);
  };
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const MAX_LANGUAGES = 3;
const CARD_WIDTH = 288;
const CARD_GAP = 8;

interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where the card goes, relative to its trigger: below and left-aligned by default, moved
 * sideways to stay inside `bounds`, and above when only that side has room.
 */
export function placeCuratorCard(anchor: Edges, bounds: Edges, height: number): CSSProperties {
  const width = Math.min(CARD_WIDTH, bounds.right - bounds.left - CARD_GAP * 2);
  const left = Math.max(
    bounds.left + CARD_GAP,
    Math.min(anchor.left, bounds.right - CARD_GAP - width),
  );
  const below = bounds.bottom - anchor.bottom - CARD_GAP * 2;
  const above = anchor.top - bounds.top - CARD_GAP * 2;
  const offset = `calc(100% + ${CARD_GAP}px)`;
  return {
    width,
    left: left - anchor.left,
    ...(height > below && above > below
      ? { top: "auto", bottom: offset }
      : { top: offset, bottom: "auto" }),
  };
}

/** The visible part of the nearest scroll container: anything beyond it would be cut off. */
function visibleBounds(element: Element): Edges {
  const view = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(node).overflowY)) continue;
    const box = node.getBoundingClientRect();
    return {
      left: Math.max(view.left, box.left),
      top: Math.max(view.top, box.top),
      right: Math.min(view.right, box.left + node.clientLeft + node.clientWidth),
      bottom: Math.min(view.bottom, box.bottom),
    };
  }
  return view;
}

/** The picture, or the initials when there is none or it does not load. */
function CardAvatar({ src, initials }: { src: string | null; initials: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) {
    return (
      <img
        src={src}
        alt=""
        width={36}
        height={36}
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
        style={{
          width: 36,
          height: 36,
          flexShrink: 0,
          borderRadius: "50%",
          objectFit: "cover",
          border: "1px solid var(--border-strong)",
          backgroundColor: "var(--surface-subtle)",
        }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      style={{
        width: 36,
        height: 36,
        flexShrink: 0,
        borderRadius: "50%",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "var(--accent-soft)",
        color: "var(--accent)",
        border: "1px solid var(--border)",
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: "0.02em",
      }}
    >
      {initials}
    </span>
  );
}

export interface CuratorHoverCardPanelProps {
  curator: CuratorPreviewInfo;
  locale?: string;
  onFilterByCurator?: (login: string) => void;
  /** Invoked after the "only this curator" action runs. */
  onClose?: () => void;
  /** Interaction handlers (hover intent / keyboard) attached to the surface. */
  handlers?: CuratorCardHandlers;
  pager?: ReactNode;
  /** Position measured by the trigger. */
  placement?: CSSProperties;
  panelRef?: Ref<HTMLDivElement>;
  modal?: boolean;
}

/**
 * Presentational surface of the curator card. Exported so it can be rendered
 * and asserted in isolation (no DOM required).
 */
export function CuratorHoverCardPanel({
  curator,
  locale,
  onFilterByCurator,
  onClose,
  handlers,
  pager,
  placement,
  panelRef,
  modal,
}: CuratorHoverCardPanelProps) {
  const t = (key: CuratorCardMessageKey) => translateCuratorCard(locale, key);

  const safeLogin = sanitizeGitHubLogin(curator.login);
  const displayLogin = safeLogin ?? (curator.login ?? "");
  const displayName = curator.name?.trim() || displayLogin;
  const avatarSrc = resolveAvatarSrc(curator.avatarUrl);
  const initials = getInitials(curator.name, curator.login);
  const affinity = clampAffinityPercent(curator.affinityPercent);
  const languages = (curator.topLanguages ?? []).filter(
    (lang): lang is string => typeof lang === "string" && lang.trim().length > 0,
  );
  const visibleLanguages = languages.slice(0, MAX_LANGUAGES);
  const sharedStars =
    typeof curator.sharedStarsCount === "number" &&
    Number.isFinite(curator.sharedStarsCount) &&
    curator.sharedStarsCount > 0
      ? curator.sharedStarsCount
      : null;
  const recentSignals =
    typeof curator.recentSignalCount === "number" &&
    Number.isFinite(curator.recentSignalCount) &&
    curator.recentSignalCount > 0
      ? curator.recentSignalCount
      : null;
  const githubUrl = buildGitHubProfileUrl(curator.login);
  const filterHandler = createCuratorFilterHandler(displayLogin, onFilterByCurator);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal={modal || undefined}
      // A click on plain text keeps the focus, and so the card, in here.
      tabIndex={-1}
      data-testid="curator-card"
      className={modal ? "dialog-surface" : "modal-enter"}
      aria-label={`${t("card.title")} @${displayLogin}`}
      onMouseEnter={handlers?.onMouseEnter}
      onMouseLeave={handlers?.onMouseLeave}
      onFocus={handlers?.onFocus}
      onBlur={handlers?.onBlur}
      onKeyDown={(event) =>
        handlers?.onKeyDown({
          key: event.key,
          preventDefault: () => event.preventDefault(),
        })
      }
      style={{
        position: "absolute",
        top: "calc(100% + 8px)",
        left: 0,
        zIndex: 60,
        width: CARD_WIDTH,
        boxSizing: "border-box",
        padding: 12,
        borderRadius: "var(--radius-lg)",
        border: "1px solid var(--border-strong)",
        borderTop: "2px solid var(--accent)",
        backgroundColor: "var(--surface-elevated)",
        boxShadow: "var(--shadow-dialog)",
        color: "var(--ink)",
        fontSize: 12.5,
        lineHeight: 1.5,
        textAlign: "left",
        // The trigger may sit in a one-line row.
        whiteSpace: "normal",
        cursor: "auto",
        ...placement,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          marginBottom: 8,
        }}
      >
        <CardAvatar src={avatarSrc} initials={initials} />

        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 560,
              letterSpacing: "-0.01em",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {displayName}
          </span>
          <span
            className="font-mono-code"
            style={{ fontSize: 11.5, color: "var(--ink-muted)", overflowWrap: "anywhere" }}
          >
            @{displayLogin}
          </span>
        </span>
        {pager}
        {modal && (
          <button
            type="button"
            className="btn-ghost ml-auto h-11 w-11 shrink-0 p-0"
            aria-label={translate(normalizeCuratorCardLocale(locale), "app.close")}
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {curator.bio?.trim() ? (
        <p
          style={{
            margin: "0 0 8px",
            color: "var(--ink-secondary)",
            fontSize: 12,
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {curator.bio.trim()}
        </p>
      ) : null}

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          marginBottom: 8,
        }}
      >
        {affinity !== null ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "3px 8px",
              borderRadius: "999px",
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent)",
              border: "1px solid var(--border)",
              fontSize: 11.5,
              fontWeight: 500,
            }}
          >
            <span className="tabular">{affinity}%</span>
            {t("card.affinity")}
          </span>
        ) : (
          <span
            style={{
              padding: "3px 8px",
              borderRadius: "999px",
              border: "1px solid var(--border)",
              color: "var(--ink-muted)",
              fontSize: 11.5,
            }}
          >
            {t("card.noAffinity")}
          </span>
        )}
      </div>

      <div style={{ marginBottom: 8 }}>
        <div
          style={{
            fontSize: 11,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            color: "var(--ink-faint)",
            marginBottom: 5,
          }}
        >
          {t("card.languages")}
        </div>
        {visibleLanguages.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {visibleLanguages.map((lang) => (
              <span
                key={lang}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "2px 8px",
                  borderRadius: "var(--radius-xs)",
                  border: "1px solid var(--border)",
                  backgroundColor: "var(--surface-subtle)",
                  fontSize: 11.5,
                  color: "var(--ink-secondary)",
                }}
              >
                <span
                  aria-hidden="true"
                  className="status-dot"
                  style={{ backgroundColor: languageColor(lang) }}
                />
                {lang}
              </span>
            ))}
          </div>
        ) : (
          <span style={{ fontSize: 11.5, color: "var(--ink-faint)" }}>
            {t("card.noLanguages")}
          </span>
        )}
      </div>

      {(sharedStars !== null || recentSignals !== null) && (
        <div
          style={{
            display: "flex",
            gap: 14,
            paddingTop: 8,
            borderTop: "1px solid var(--border-subtle)",
            marginBottom: 10,
          }}
        >
          {sharedStars !== null ? (
            <span style={{ display: "inline-flex", flexDirection: "column" }}>
              <span
                className="tabular"
                style={{ fontSize: 13, fontWeight: 560 }}
              >
                {formatStars(sharedStars)}
              </span>
              <span style={{ fontSize: 10.5, color: "var(--ink-muted)" }}>
                {t("card.sharedStars")}
              </span>
            </span>
          ) : null}
          {recentSignals !== null ? (
            <span style={{ display: "inline-flex", flexDirection: "column" }}>
              <span
                className="tabular"
                style={{ fontSize: 13, fontWeight: 560 }}
              >
                {formatStars(recentSignals)}
              </span>
              <span style={{ fontSize: 10.5, color: "var(--ink-muted)" }}>
                {t("card.recentSignals")}
              </span>
            </span>
          ) : null}
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            onClose?.();
            filterHandler();
          }}
          style={{ flex: "1 1 auto", padding: "7px 10px", fontSize: 12.5 }}
        >
          {t("card.filterAction")}
        </button>
        {githubUrl ? (
          <a
            className="btn-secondary"
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ flex: "1 1 auto", padding: "7px 10px", fontSize: 12.5 }}
          >
            {t("card.githubAction")}
          </a>
        ) : null}
      </div>
    </div>
  );
}

const PHONE = "(max-width: 47.99rem) and (pointer: coarse)";

function CuratorSheet(props: CuratorHoverCardPanelProps) {
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: props.onClose });
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="drawer-backdrop fixed inset-0" onClick={props.onClose} aria-hidden="true" />
      <CuratorHoverCardPanel
        {...props}
        modal
        panelRef={panelRef}
        placement={{
          position: "relative", inset: "auto", width: "100%",
          maxHeight: "min(70dvh, 100%)", overflowY: "auto", overscrollBehavior: "contain",
          borderRadius: "var(--radius-lg) var(--radius-lg) 0 0",
        }}
      />
    </div>,
    document.body,
  );
}

export function CuratorHoverCard({
  curator,
  locale,
  hoverDelayMs = DEFAULT_CURATOR_HOVER_DELAY_MS,
  requirePointerMovement = false,
  closeDelayMs = DEFAULT_CURATOR_CLOSE_DELAY_MS,
  onFilterByCurator,
  tabIndex = 0,
  pager,
  children,
}: CuratorHoverCardProps) {
  const machine = useMemo(
    () => createCuratorHoverMachine({ hoverDelayMs, closeDelayMs }),
    [hoverDelayMs, closeDelayMs],
  );
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [placement, setPlacement] = useState<CSSProperties>();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  /** The pointer is over the trigger and has already asked for the card. */
  const hoveringRef = useRef(false);
  /** Set while focus goes back to the trigger, which must not open the card again. */
  const returningRef = useRef(false);
  /** What pressed the trigger last. */
  const pressRef = useRef("");
  /** The card was asked for with a finger or a pen. */
  const [tapped, setTapped] = useState(false);

  useEffect(() => {
    setOpen(machine.isOpen());
    return machine.subscribe(() => {
      setOpen(machine.isOpen());
      if (!machine.isOpen()) setTapped(false);
    });
  }, [machine]);

  // Every timer owned by this card dies with the component.
  useEffect(() => () => machine.destroy(), [machine]);

  const returnToTrigger = () => {
    returningRef.current = true;
    triggerRef.current?.focus({ preventScroll: true });
    returningRef.current = false;
  };

  const triggerHandlers = useMemo(
    () => createCuratorTriggerHandlers(machine),
    [machine],
  );
  const cardHandlers = useMemo(
    () =>
      createCuratorCardHandlers(machine, {
        onEscape: () => returnToTrigger(),
      }),
    [machine],
  );

  /** In a list driven by the keyboard, rows scroll under a resting pointer: that is no hover. */
  const handlePointer = () => {
    if (hoveringRef.current) return;
    if (window.matchMedia(PHONE).matches) return;
    if (rootRef.current?.closest('[data-input="keyboard"]')) return;
    hoveringRef.current = true;
    triggerHandlers.onMouseEnter();
  };

  const preview = open ? (typeof curator === "function" ? curator() : curator) : null;
  const openFromTrigger = (event?: ReactMouseEvent) => {
    const mobile = window.matchMedia(PHONE).matches;
    setSheet(mobile);
    // detail 0: the keyboard, whatever a press that became a scroll has left behind.
    setTapped(Boolean(event?.detail) && (pressRef.current === "touch" || pressRef.current === "pen"));
    pressRef.current = "";
    if (mobile) triggerRef.current?.focus({ preventScroll: true });
    machine.openNow();
  };

  // Before paint, and again when another person makes the card taller or shorter.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = panelRef.current;
    if (!open || sheet || !root || !panel) return;
    setPlacement(
      placeCuratorCard(root.getBoundingClientRect(), visibleBounds(root), panel.offsetHeight),
    );
  }, [open, sheet, preview?.login]);

  useEffect(() => {
    if (!open || sheet) return;
    const isInside = (target: EventTarget | null) =>
      target instanceof Node && Boolean(rootRef.current?.contains(target));
    // Capture phase: Escape closes the card alone, not the drawer around it as well.
    const onKeyDown = (ev: KeyboardEvent) => {
      const modal = ev.target instanceof Element ? ev.target.closest('[aria-modal="true"]') : null;
      if (modal && !modal.contains(rootRef.current)) {
        // A separate dialog (for example, external-link recovery) owns its own Escape.
        machine.closeNow();
        return;
      }
      if (ev.key === "Escape") {
        if (ev.defaultPrevented) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (panelRef.current?.contains(document.activeElement)) {
          cardHandlers.onKeyDown({ key: "Escape" });
        } else {
          machine.closeNow();
        }
      } else if (!isInside(ev.target) && !["Shift", "Control", "Alt", "Meta"].includes(ev.key)) {
        // Working on with the keyboard: a hovered card would only cover the list.
        machine.closeNow();
      }
    };
    const onPointerDown = (ev: PointerEvent) => {
      if (!isInside(ev.target)) machine.closeNow();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, sheet, machine, cardHandlers]);

  // A card that was tapped, or any card where there is only a finger, was opened on purpose: back
  // closes it and leads to what opened it. The sheet is a dialog and has a layer of its own; a card
  // that comes and goes with the mouse or the focus is no step in the history.
  const touchOnly = useTouchUi();
  useBackLayer(open && !sheet && (tapped || touchOnly), () => {
    const lost = document.activeElement === document.body;
    const inside = lost || Boolean(panelRef.current?.contains(document.activeElement));
    machine.closeNow();
    if (inside) returnToTrigger();
  });

  const t = (key: CuratorCardMessageKey) => translateCuratorCard(locale, key);

  return (
    <span
      ref={rootRef}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        maxWidth: "100%",
      }}
    >
      <span
        ref={triggerRef}
        role="button"
        tabIndex={tabIndex}
        aria-haspopup="dialog"
        aria-expanded={open}
        // The native tooltip would lie on top of the card.
        title={open ? undefined : t("card.triggerTitle")}
        onMouseEnter={requirePointerMovement ? undefined : handlePointer}
        onMouseMove={handlePointer}
        onMouseLeave={() => {
          if (window.matchMedia(PHONE).matches) return;
          hoveringRef.current = false;
          triggerHandlers.onMouseLeave();
        }}
        onFocus={() => {
          if (!returningRef.current && !window.matchMedia(PHONE).matches) {
            setSheet(false);
            triggerHandlers.onFocus();
          }
        }}
        onBlur={() => {
          if (!window.matchMedia(PHONE).matches) triggerHandlers.onBlur();
        }}
        onPointerDown={(event) => {
          pressRef.current = event.pointerType;
        }}
        onClick={openFromTrigger}
        onKeyDown={(event) => {
          if (window.matchMedia(PHONE).matches && ACTIVATION_KEYS.has(event.key)) {
            event.preventDefault();
            openFromTrigger();
            return;
          }
          triggerHandlers.onKeyDown({
            key: event.key,
            preventDefault: () => event.preventDefault(),
          });
        }}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          cursor: "pointer",
          borderRadius: "var(--radius-sm)",
        }}
      >
        {children}
      </span>

      {preview && sheet ? (
        <CuratorSheet
          pager={pager}
          curator={preview}
          locale={locale}
          onFilterByCurator={onFilterByCurator}
          onClose={() => machine.closeNow()}
        />
      ) : preview ? (
        <CuratorHoverCardPanel
          panelRef={panelRef}
          placement={placement}
          pager={pager}
          curator={preview}
          locale={locale}
          onFilterByCurator={onFilterByCurator}
          onClose={() => machine.closeNow()}
          handlers={cardHandlers}
        />
      ) : null}
    </span>
  );
}

export default CuratorHoverCard;
