import { useRef, useState, type KeyboardEvent } from "react";
import { BookmarkSimple, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { sanitizeGitHubLogin } from "../../components/CuratorHoverCard";

/* -------------------------------------------------------------------------- */
/* Data                                                                        */
/* -------------------------------------------------------------------------- */

export const FILTER_PRESETS_STORAGE_KEY = "asterism:explore-filter-presets";
export const MAX_FILTER_PRESETS = 8;
export const MAX_PRESET_NAME_LENGTH = 32;
const MAX_LANGUAGE_LENGTH = 40;
const MAX_QUERY_LENGTH = 120;
/** Same range as the threshold field. */
export const DEFAULT_MIN_TASTEMAKERS = 2;
const MAX_MIN_TASTEMAKERS = 20;

/** The Explore filters a preset remembers; an empty string means "any". */
export interface ExploreFilters {
  language: string;
  query: string;
  minTastemakers: number;
  onlyNew: boolean;
  curator: string;
}

export interface FilterPreset {
  name: string;
  filters: ExploreFilters;
}

export const NO_FILTERS: ExploreFilters = {
  language: "",
  query: "",
  minTastemakers: DEFAULT_MIN_TASTEMAKERS,
  onlyNew: false,
  curator: "",
};

export function hasActiveFilters(filters: ExploreFilters): boolean {
  return !sameFilters(filters, NO_FILTERS);
}

export function sameFilters(a: ExploreFilters, b: ExploreFilters): boolean {
  return (
    a.language === b.language &&
    a.query.trim().toLowerCase() === b.query.trim().toLowerCase() &&
    a.minTastemakers === b.minTastemakers &&
    a.onlyNew === b.onlyNew &&
    a.curator.toLowerCase() === b.curator.toLowerCase()
  );
}

/** Control, zero-width and text-direction characters: invisible, or able to disguise a name. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** A clean name of 1 to 32 characters, or null when nothing readable is left. */
export function sanitizePresetName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.replace(UNSAFE_CHARS, " ").replace(/\s+/g, " ").trim();
  // By code point, so an emoji is never cut in half.
  return Array.from(clean).slice(0, MAX_PRESET_NAME_LENGTH).join("").trim() || null;
}

function isPlainText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && value.search(UNSAFE_CHARS) < 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Null for anything that is not exactly a usable preset. */
export function parsePreset(value: unknown): FilterPreset | null {
  if (!isRecord(value) || !isRecord(value.filters)) return null;
  const name = sanitizePresetName(value.name);
  const { language, query, minTastemakers, onlyNew, curator } = value.filters;
  if (
    !name ||
    !isPlainText(language, MAX_LANGUAGE_LENGTH) ||
    !isPlainText(query, MAX_QUERY_LENGTH) ||
    typeof minTastemakers !== "number" ||
    !Number.isInteger(minTastemakers) ||
    minTastemakers < DEFAULT_MIN_TASTEMAKERS ||
    minTastemakers > MAX_MIN_TASTEMAKERS ||
    typeof onlyNew !== "boolean" ||
    typeof curator !== "string" ||
    (curator !== "" && sanitizeGitHubLogin(curator) !== curator)
  ) {
    return null;
  }
  const filters = { language, query, minTastemakers, onlyNew, curator };
  return hasActiveFilters(filters) ? { name, filters } : null;
}

const nameKey = (name: string) => name.toLowerCase();

/** Adds a preset, or replaces the one of the same name. Null when the list is full. */
export function upsertPreset(
  presets: readonly FilterPreset[],
  preset: FilterPreset,
): FilterPreset[] | null {
  const at = presets.findIndex((item) => nameKey(item.name) === nameKey(preset.name));
  if (at >= 0) return presets.map((item, i) => (i === at ? preset : item));
  return presets.length < MAX_FILTER_PRESETS ? [...presets, preset] : null;
}

/** Broken entries are dropped one by one; the rest of the list survives. */
export function parsePresets(raw: string | null | undefined): FilterPreset[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.presets)) return [];
  let presets: FilterPreset[] = [];
  for (const item of data.presets) {
    const preset = parsePreset(item);
    if (!preset || presets.some(({ name }) => nameKey(name) === nameKey(preset.name))) continue;
    presets = upsertPreset(presets, preset) ?? presets;
  }
  return presets;
}

/** Reading `localStorage` itself throws where storage is blocked. */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readFilterPresets(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): FilterPreset[] {
  try {
    return parsePresets(storage?.getItem(FILTER_PRESETS_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Best effort: in private mode or with a full disk the presets last until the page closes. */
export function writeFilterPresets(
  presets: readonly FilterPreset[],
  storage: Pick<Storage, "setItem"> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(FILTER_PRESETS_STORAGE_KEY, JSON.stringify({ version: 1, presets }));
  } catch {
    // Kept in memory only.
  }
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                        */
/* -------------------------------------------------------------------------- */

interface PresetCopy {
  group: string;
  save: string;
  full: string;
  name: string;
  confirm: string;
  cancel: string;
  remove: string;
  clearCurator: string;
  atLeast: string;
  onlyNew: string;
  noneNew: string;
}

export const FILTER_PRESET_COPY: Record<SupportedLocale, PresetCopy> = {
  "zh-TW": {
    group: "常用篩選",
    save: "儲存篩選",
    full: "最多儲存 8 組，請先刪除一組",
    name: "篩選名稱",
    confirm: "儲存",
    cancel: "取消",
    remove: "刪除篩選：{name}",
    clearCurator: "取消只看 @{login}",
    atLeast: "≥{count} 伯樂",
    onlyNew: "新訊號",
    noneNew: "目前沒有新訊號",
  },
  "zh-CN": {
    group: "常用筛选",
    save: "保存筛选",
    full: "最多保存 8 组，请先删除一组",
    name: "筛选名称",
    confirm: "保存",
    cancel: "取消",
    remove: "删除筛选：{name}",
    clearCurator: "取消只看 @{login}",
    atLeast: "≥{count} 伯乐",
    onlyNew: "新信号",
    noneNew: "目前没有新信号",
  },
  en: {
    group: "Saved filters",
    save: "Save filter",
    full: "8 filters is the limit. Delete one first.",
    name: "Filter name",
    confirm: "Save",
    cancel: "Cancel",
    remove: "Delete filter: {name}",
    clearCurator: "Stop showing only @{login}",
    atLeast: "≥{count} curators",
    onlyNew: "New",
    noneNew: "No new signals right now",
  },
  ja: {
    group: "保存したフィルター",
    save: "フィルターを保存",
    full: "保存できるのは 8 件までです。先に 1 件削除してください",
    name: "フィルター名",
    confirm: "保存",
    cancel: "キャンセル",
    remove: "フィルターを削除：{name}",
    clearCurator: "@{login} だけの表示をやめる",
    atLeast: "≥{count} 人",
    onlyNew: "新着",
    noneNew: "新しいシグナルはありません",
  },
  ko: {
    group: "저장한 필터",
    save: "필터 저장",
    full: "최대 8개까지 저장할 수 있습니다. 먼저 하나를 삭제하세요",
    name: "필터 이름",
    confirm: "저장",
    cancel: "취소",
    remove: "필터 삭제: {name}",
    clearCurator: "@{login}만 보기 해제",
    atLeast: "큐레이터 {count}명 이상",
    onlyNew: "새 시그널",
    noneNew: "지금은 새 시그널이 없습니다",
  },
};

/** "Rust · ≥3 curators · New": the proposed name, and the tooltip of a saved one. */
export function describeFilters(locale: SupportedLocale, filters: ExploreFilters): string {
  const copy = FILTER_PRESET_COPY[locale];
  return [
    filters.language,
    filters.query.trim(),
    filters.minTastemakers > DEFAULT_MIN_TASTEMAKERS &&
      copy.atLeast.replace("{count}", String(filters.minTastemakers)),
    filters.onlyNew && copy.onlyNew,
    filters.curator && `@${filters.curator}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export interface ExploreFilterPresetsProps {
  locale: SupportedLocale;
  filters: ExploreFilters;
  /** Without new signals, presets that ask for them cannot be applied (like the toggle). */
  hasNewSignals: boolean;
  onApply: (filters: ExploreFilters) => void;
}

const CAPSULE_CLASS =
  "inline-flex h-[26px] min-w-0 max-w-full items-center overflow-hidden rounded-full";
const REMOVE_CLASS =
  "btn-press inline-flex h-[26px] w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--ink-muted)] hover:text-[var(--ink)]";
const ACTION_STYLE = { height: 26, padding: "0 9px", fontSize: 12, borderRadius: 9999 } as const;

/** Saved filter combinations below the filter bar. Renders nothing until there is a use for it. */
export function ExploreFilterPresets({
  locale,
  filters,
  hasNewSignals,
  onApply,
}: ExploreFilterPresetsProps) {
  const [presets, setPresets] = useState(() => readFilterPresets());
  /** The name being typed, or null while the form is closed. */
  const [draft, setDraft] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const copy = FILTER_PRESET_COPY[locale];

  const active = hasActiveFilters(filters);
  if (!active && presets.length === 0) return null;

  const isSaved = presets.some((preset) => sameFilters(preset.filters, filters));
  const isFull = presets.length >= MAX_FILTER_PRESETS;
  const canSave = active && !isSaved;
  const naming = canSave && draft !== null;

  const store = (next: FilterPreset[]) => {
    setPresets(next);
    writeFilterPresets(next);
  };

  /** After this render, because the focused control is about to leave. */
  const focusSoon = (find: (root: HTMLElement) => HTMLElement | null | undefined) =>
    requestAnimationFrame(() => {
      const root = rootRef.current;
      const target = root && find(root);
      (target ?? document.querySelector<HTMLElement>("[data-dialog-return-fallback]"))?.focus({
        preventScroll: true,
      });
    });
  const presetButtons = (root: HTMLElement) =>
    root.querySelectorAll<HTMLElement>("[data-preset-apply]");
  const saveButton = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-preset-save]");

  const save = () => {
    const preset = parsePreset({
      name: draft,
      filters: { ...filters, query: filters.query.trim().slice(0, MAX_QUERY_LENGTH) },
    });
    const next = preset && upsertPreset(presets, preset);
    if (!next) return;
    store(next);
    setDraft(null);
    focusSoon((root) => root.querySelector<HTMLElement>('[data-preset-apply][aria-pressed="true"]'));
  };

  const cancel = () => {
    setDraft(null);
    focusSoon(saveButton);
  };

  const remove = (index: number) => {
    store(presets.filter((_, i) => i !== index));
    focusSoon((root) => {
      const buttons = presetButtons(root);
      return buttons[Math.min(index, buttons.length - 1)] ?? saveButton(root);
    });
  };

  const onPresetKeyDown = (ev: KeyboardEvent, index: number) => {
    if (ev.key !== "Delete" && ev.key !== "Backspace") return;
    ev.preventDefault();
    if (!ev.repeat) remove(index);
  };

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={copy.group}
      data-testid="explore-filter-presets"
      className="flex min-w-0 flex-wrap items-center gap-1.5 pt-2.5"
    >
      {filters.curator && (
        <span
          data-testid="curator-filter"
          className={CAPSULE_CLASS}
          style={{ background: "var(--signal-accent-soft)", color: "var(--signal-accent)" }}
        >
          <span className="font-mono-code min-w-0 truncate pl-2.5 text-[12px]">
            @{filters.curator}
          </span>
          <button
            type="button"
            className={REMOVE_CLASS}
            aria-label={copy.clearCurator.replace("{login}", filters.curator)}
            onClick={() => {
              onApply({ ...filters, curator: "" });
              focusSoon((root) => saveButton(root) ?? presetButtons(root)[0]);
            }}
          >
            <X size={11} weight="bold" aria-hidden="true" />
          </button>
        </span>
      )}

      {presets.map((preset, index) => {
        const pressed = active && sameFilters(preset.filters, filters);
        const unavailable = preset.filters.onlyNew && !hasNewSignals;
        return (
          <span
            key={preset.name}
            data-testid="filter-preset"
            className={CAPSULE_CLASS}
            style={{
              background: pressed ? "var(--segment-active-bg)" : "transparent",
              boxShadow: `inset 0 0 0 1px ${pressed ? "var(--accent)" : "var(--border-strong)"}`,
            }}
          >
            <button
              type="button"
              data-preset-apply
              aria-pressed={pressed}
              aria-disabled={unavailable || undefined}
              aria-keyshortcuts="Delete"
              title={unavailable ? copy.noneNew : describeFilters(locale, preset.filters)}
              onClick={() => {
                if (!unavailable) onApply(pressed ? NO_FILTERS : preset.filters);
              }}
              onKeyDown={(ev) => onPresetKeyDown(ev, index)}
              className={`btn-press h-[26px] min-w-0 truncate rounded-full border-0 bg-transparent py-0 pl-2.5 pr-0.5 text-[12px] font-medium ${
                unavailable ? "cursor-not-allowed" : "cursor-pointer hover:text-[var(--ink)]"
              }`}
              style={{
                color: pressed ? "var(--ink)" : unavailable ? "var(--ink-muted)" : "var(--ink-secondary)",
              }}
            >
              {preset.name}
            </button>
            <button
              type="button"
              className={REMOVE_CLASS}
              aria-label={copy.remove.replace("{name}", () => preset.name)}
              onClick={() => remove(index)}
            >
              <X size={11} weight="bold" aria-hidden="true" />
            </button>
          </span>
        );
      })}

      {canSave && !naming && (
        <button
          type="button"
          data-preset-save
          aria-disabled={isFull || undefined}
          title={isFull ? copy.full : undefined}
          onClick={() => {
            if (!isFull) setDraft(sanitizePresetName(describeFilters(locale, filters)) ?? "");
          }}
          className="btn-ghost"
          style={{ ...ACTION_STYLE, ...(isFull && { color: "var(--ink-muted)", cursor: "not-allowed" }) }}
        >
          <BookmarkSimple size={13} aria-hidden="true" />
          {copy.save}
        </button>
      )}

      {naming && (
        <form
          className="flex min-w-0 max-w-full items-center gap-1"
          onSubmit={(ev) => {
            ev.preventDefault();
            save();
          }}
          onKeyDown={(ev) => {
            if (ev.key !== "Escape") return;
            ev.preventDefault();
            ev.stopPropagation();
            cancel();
          }}
        >
          <input
            autoFocus
            type="text"
            value={draft}
            maxLength={MAX_PRESET_NAME_LENGTH}
            aria-label={copy.name}
            placeholder={copy.name}
            autoComplete="off"
            onFocus={(ev) => ev.currentTarget.select()}
            onChange={(ev) => setDraft(ev.target.value)}
            className="field-input h-[26px] min-w-0 py-0 text-[12px]"
            style={{ width: 200 }}
          />
          <button
            type="submit"
            disabled={!sanitizePresetName(draft)}
            className="btn-secondary shrink-0"
            style={ACTION_STYLE}
          >
            {copy.confirm}
          </button>
          <button type="button" onClick={cancel} className="btn-ghost shrink-0" style={ACTION_STYLE}>
            {copy.cancel}
          </button>
        </form>
      )}
    </div>
  );
}
