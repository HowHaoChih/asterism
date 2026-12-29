import { useMemo, useRef, type ReactNode } from "react";
import { notePreferenceWrite } from "../lib/preferenceWrites";

/* ============================================================================
 * ListDensityToggle — 列表閱讀密度切換器
 *
 *  - Zero external dependencies.
 *  - Storage access is fully guarded: private-mode QuotaExceeded / SecurityError
 *    never break the UI.
 *  - Full radiogroup semantics (role="radiogroup" + role="radio" + aria-checked)
 *    with roving tabindex and ArrowLeft / ArrowRight / Space / Enter support.
 * ========================================================================== */

export type ListDensity = "comfortable" | "compact";

export const LIST_DENSITY_STORAGE_KEY = "asterism:list-density";

export const LIST_DENSITY_ORDER: readonly ListDensity[] = ["comfortable", "compact"];

export const DEFAULT_LIST_DENSITY: ListDensity = "comfortable";

/* -------------------------------------------------------------------------- */
/* Persistence helpers                                                         */
/* -------------------------------------------------------------------------- */

function defaultStorage(): Storage | null {
  try {
    const candidate = (globalThis as { localStorage?: Storage }).localStorage;
    return candidate ?? null;
  } catch {
    // Accessing localStorage can throw SecurityError in hardened contexts.
    return null;
  }
}

function isListDensity(value: unknown): value is ListDensity {
  return value === "comfortable" || value === "compact";
}

/**
 * Reads the persisted density. Any failure (missing storage, throwing storage,
 * unknown value) safely falls back to "comfortable".
 */
export function readListDensity(
  storage?: Pick<Storage, "getItem"> | null,
): ListDensity {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return DEFAULT_LIST_DENSITY;
  try {
    const raw = target.getItem(LIST_DENSITY_STORAGE_KEY);
    return isListDensity(raw) ? raw : DEFAULT_LIST_DENSITY;
  } catch {
    return DEFAULT_LIST_DENSITY;
  }
}

const readForSync = (storage?: Pick<Storage, "getItem">) => ({ "lists.density": readListDensity(storage) });

/**
 * Persists the density. Storage failures (quota, private mode) are swallowed so
 * the interface never breaks.
 */
export function writeListDensity(
  density: ListDensity,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return;
  try {
    target.setItem(LIST_DENSITY_STORAGE_KEY, density);
    notePreferenceWrite(true, { "lists.density": density }, readForSync);
  } catch {
    // Persistence is best-effort; only a sync has to know.
    notePreferenceWrite(false, { "lists.density": density }, readForSync);
  }
}

/* -------------------------------------------------------------------------- */
/* Bundled i18n (zh-TW / zh-CN / en / ja / ko)                                 */
/* -------------------------------------------------------------------------- */

export type ListDensityLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const LIST_DENSITY_LOCALES: readonly ListDensityLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export type ListDensityMessageKey =
  | "toggle.groupLabel"
  | "toggle.comfortable"
  | "toggle.compact";

export const LIST_DENSITY_MESSAGES: Record<
  ListDensityLocale,
  Record<ListDensityMessageKey, string>
> = {
  "zh-TW": {
    "toggle.groupLabel": "列表閱讀密度",
    "toggle.comfortable": "舒適閱讀",
    "toggle.compact": "高密度掃描",
  },
  "zh-CN": {
    "toggle.groupLabel": "列表阅读密度",
    "toggle.comfortable": "舒适阅读",
    "toggle.compact": "高密度扫描",
  },
  en: {
    "toggle.groupLabel": "List reading density",
    "toggle.comfortable": "Comfortable",
    "toggle.compact": "Compact",
  },
  ja: {
    "toggle.groupLabel": "リストの読みやすさ",
    "toggle.comfortable": "ゆったり",
    "toggle.compact": "高密度",
  },
  ko: {
    "toggle.groupLabel": "리스트 읽기 밀도",
    "toggle.comfortable": "넓게",
    "toggle.compact": "조밀하게",
  },
};

export function normalizeListDensityLocale(locale?: string | null): ListDensityLocale {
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

export function translateListDensity(
  locale: string | undefined | null,
  key: ListDensityMessageKey,
): string {
  return LIST_DENSITY_MESSAGES[normalizeListDensityLocale(locale)][key];
}

/* -------------------------------------------------------------------------- */
/* Keyboard model                                                              */
/* -------------------------------------------------------------------------- */

export interface DensityKeyEventLike {
  key: string;
  preventDefault?: () => void;
}

/**
 * Arrow keys move the selection inside the two-item radiogroup (wrapping, so
 * next and previous are identical for a pair). Other keys return null.
 */
export function nextDensityForKey(
  key: string,
  current: ListDensity,
): ListDensity | null {
  if (key === "ArrowRight" || key === "ArrowDown" || key === "ArrowLeft" || key === "ArrowUp") {
    return current === "comfortable" ? "compact" : "comfortable";
  }
  return null;
}

export interface DensityRadioHandlersOptions {
  value: ListDensity;
  onChange: (next: ListDensity) => void;
  /** Called with the density that should receive focus after a keyboard move. */
  onMoveFocus?: (density: ListDensity) => void;
}

export interface DensityRadioHandlers {
  onClick: (density: ListDensity) => () => void;
  onKeyDown: (density: ListDensity) => (event: DensityKeyEventLike) => void;
}

export function createDensityRadioHandlers(
  options: DensityRadioHandlersOptions,
): DensityRadioHandlers {
  const { value, onChange, onMoveFocus } = options;
  const select = (next: ListDensity) => {
    if (next !== value) onChange(next);
  };
  return {
    onClick: (density) => () => select(density),
    onKeyDown: (density) => (event) => {
      const next = nextDensityForKey(event.key, value);
      if (next !== null) {
        event.preventDefault?.();
        select(next);
        onMoveFocus?.(next);
        return;
      }
      if (event.key === " " || event.key === "Spacebar" || event.key === "Enter") {
        event.preventDefault?.();
        select(density);
        onMoveFocus?.(density);
      }
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export interface ListDensityToggleProps {
  value: ListDensity;
  onChange: (next: ListDensity) => void;
  locale?: string;
  className?: string;
  /** Two compact icon segments for toolbars; the labels become accessible names and tooltips. */
  iconOnly?: boolean;
}

/** Rows of text: three with room between them, or five close together. */
function DensityGlyph({ density }: { density: ListDensity }) {
  const rows = density === "comfortable" ? [2, 6.25, 10.5] : [1, 3.75, 6.5, 9.25, 12];
  return (
    <svg
      aria-hidden="true"
      width={14}
      height={14}
      viewBox="0 0 14 14"
      style={{ display: "block", flexShrink: 0 }}
    >
      {rows.map((y) => (
        <rect key={y} x={1} y={y} width={12} height={1.25} rx={0.6} fill="currentColor" />
      ))}
    </svg>
  );
}

export function ListDensityToggle({
  value,
  onChange,
  locale,
  className,
  iconOnly = false,
}: ListDensityToggleProps) {
  const comfortableRef = useRef<HTMLButtonElement | null>(null);
  const compactRef = useRef<HTMLButtonElement | null>(null);

  const handlers = useMemo(
    () =>
      createDensityRadioHandlers({
        value,
        onChange,
        onMoveFocus: (density) => {
          if (density === "compact") compactRef.current?.focus();
          else comfortableRef.current?.focus();
        },
      }),
    [value, onChange],
  );

  const t = (key: ListDensityMessageKey) => translateListDensity(locale, key);

  const renderRadio = (density: ListDensity, label: ReactNode) => {
    const checked = value === density;
    if (iconOnly) {
      return (
        <button
          key={density}
          ref={density === "compact" ? compactRef : comfortableRef}
          type="button"
          role="radio"
          aria-checked={checked}
          aria-label={String(label)}
          title={String(label)}
          tabIndex={checked ? 0 : -1}
          onClick={handlers.onClick(density)}
          onKeyDown={(event) =>
            handlers.onKeyDown(density)({
              key: event.key,
              preventDefault: () => event.preventDefault(),
            })
          }
          className={`btn-press inline-flex h-6 w-7 cursor-pointer items-center justify-center rounded-[var(--radius-xs)] border-0 p-0 [@media(hover:none)]:h-[30px] [@media(hover:none)]:w-9 ${
            checked
              ? "bg-[var(--segment-active-bg)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
              : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]"
          }`}
        >
          <DensityGlyph density={density} />
        </button>
      );
    }
    return (
      <button
        key={density}
        ref={density === "compact" ? compactRef : comfortableRef}
        type="button"
        role="radio"
        aria-checked={checked}
        tabIndex={checked ? 0 : -1}
        onClick={handlers.onClick(density)}
        onKeyDown={(event) =>
          handlers.onKeyDown(density)({
            key: event.key,
            preventDefault: () => event.preventDefault(),
          })
        }
        className="btn-ghost"
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          minHeight: 32,
          minWidth: 88,
          padding: "6px 12px",
          borderRadius: "999px",
          border: `1px solid ${checked ? "var(--border-strong)" : "transparent"}`,
          backgroundColor: checked ? "var(--surface-active)" : "transparent",
          color: checked ? "var(--ink)" : "var(--ink-muted)",
          fontSize: 12.5,
          fontWeight: checked ? 560 : 400,
          cursor: "pointer",
        }}
      >
        <DensityGlyph density={density} />
        {label}
      </button>
    );
  };

  if (iconOnly) {
    const compact = value === "compact";
    return (
      <>
        {/* A phone header has no room for two segments: one switch for the compact rows instead */}
        <button
          type="button"
          data-testid="list-density-switch"
          aria-pressed={compact}
          aria-label={t("toggle.compact")}
          title={t("toggle.compact")}
          onClick={() => onChange(compact ? "comfortable" : "compact")}
          className="btn-secondary h-[30px] w-8 shrink-0 sm:!hidden"
          style={{ padding: 0, ...(compact && { background: "var(--surface-active)" }) }}
        >
          <DensityGlyph density="compact" />
        </button>
        <div
          role="radiogroup"
          data-testid="list-density"
          aria-label={t("toggle.groupLabel")}
          className={`inline-flex h-[30px] shrink-0 items-center gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-active)] p-[3px] max-sm:hidden [@media(hover:none)]:h-9 ${className ?? ""}`}
        >
          {renderRadio("comfortable", t("toggle.comfortable"))}
          {renderRadio("compact", t("toggle.compact"))}
        </div>
      </>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label={t("toggle.groupLabel")}
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: 3,
        borderRadius: 999,
        border: "1px solid var(--border)",
        backgroundColor: "var(--surface-subtle)",
      }}
    >
      {renderRadio("comfortable", t("toggle.comfortable"))}
      {renderRadio("compact", t("toggle.compact"))}
    </div>
  );
}

export default ListDensityToggle;
