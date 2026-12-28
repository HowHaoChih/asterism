import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { prefersReducedMotion } from "../../lib/motion";
import { focusSetting, searchSettings, unfoldSetting, type SettingMatch } from "../../lib/settingsSearch";
import type { SettingsNavItem } from "./SettingsNav";

interface FinderCopy {
  label: string;
  results: string;
  clear: string;
  none: string;
  count: (n: number) => string;
}

export const SETTINGS_FINDER_COPY: Record<SupportedLocale, FinderCopy> = {
  "zh-TW": {
    label: "尋找設定項目",
    results: "符合的設定項目",
    clear: "清除搜尋文字",
    none: "找不到符合的設定項目，換個字詞試試。",
    count: (n) => `找到 ${n} 個項目`,
  },
  "zh-CN": {
    label: "查找设置项",
    results: "符合的设置项",
    clear: "清除搜索文字",
    none: "找不到符合的设置项，换个词试试。",
    count: (n) => `找到 ${n} 个项目`,
  },
  en: {
    label: "Find a setting",
    results: "Matching settings",
    clear: "Clear the search",
    none: "No setting matches. Try another word.",
    count: (n) => (n === 1 ? "1 setting found" : `${n} settings found`),
  },
  ja: {
    label: "設定項目を検索",
    results: "一致する設定項目",
    clear: "検索語を消去",
    none: "一致する設定項目がありません。別の言葉をお試しください。",
    count: (n) => `${n} 件見つかりました`,
  },
  ko: {
    label: "설정 항목 찾기",
    results: "일치하는 설정 항목",
    clear: "검색어 지우기",
    none: "일치하는 설정 항목이 없습니다. 다른 단어로 찾아보세요.",
    count: (n) => `${n}개 항목을 찾았습니다`,
  },
};

/** Jumps to a single setting by its name, also inside a folded section. */
export function SettingsFinder({
  locale,
  sections,
  rootRef,
  onChoose,
  restoringFocus,
}: {
  locale: SupportedLocale;
  sections: readonly SettingsNavItem[];
  /** The sections that are searched. */
  rootRef: RefObject<HTMLElement | null>;
  onChoose?: (match: SettingMatch) => void;
  restoringFocus?: RefObject<boolean>;
}) {
  const copy = SETTINGS_FINDER_COPY[locale] ?? SETTINGS_FINDER_COPY.en;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [matches, setMatches] = useState<SettingMatch[]>([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const sectionLabel = (id: string) => sections.find((item) => item.id === id)?.label ?? "";

  const shown = open && query.trim() !== "";
  const hasMatches = shown && matches.length > 0;

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.defaultPrevented || event.repeat) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!hasMatches) return;
    const panel = listRef.current;
    const option = panel?.querySelector('[aria-selected="true"]');
    if (!panel || !option) return;
    // An active result can move the search panel's scroll area without shifting the settings page.
    const frame = panel.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    const top = frame.top + panel.clientTop;
    const bottom = top + panel.clientHeight;
    if (row.top < top) panel.scrollTop += row.top - top;
    else if (row.bottom > bottom) panel.scrollTop += row.bottom - bottom;
  }, [active, hasMatches]);

  /** Reads the page anew each time: rows come and go with the settings. */
  const search = (value: string) => {
    setQuery(value);
    setMatches(rootRef.current ? searchSettings(rootRef.current, value, sectionLabel) : []);
    setActive(0);
    setOpen(true);
  };

  const go = (match: SettingMatch) => {
    setOpen(false);
    if (onChoose) {
      onChoose(match);
      return;
    }
    const { element } = match;
    unfoldSetting(element);
    // The fold opens with the next render.
    requestAnimationFrame(() => {
      if (!element.isConnected) return;
      focusSetting(element);
      element.scrollIntoView({
        // A group starts at the top, a single row reads better with its neighbours around it.
        block: element.tagName === "SECTION" ? "start" : "center",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // An input method uses these keys for its candidates.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query) search("");
      else inputRef.current?.blur();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (query.trim() === "") return;
      event.preventDefault();
      if (!shown) search(query);
      else if (hasMatches) {
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((at) => (at + step + matches.length) % matches.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (hasMatches) go(matches[active] ?? matches[0]);
      else search(query);
    }
  };

  return (
    <div className="settings-finder" data-testid="settings-finder">
      <MagnifyingGlass size={14} aria-hidden className="settings-finder-icon" />
      <input
        id="settings-finder-input"
        ref={inputRef}
        type="text"
        role="combobox"
        value={query}
        aria-label={copy.label}
        aria-autocomplete="list"
        aria-expanded={hasMatches}
        aria-controls={hasMatches ? listId : undefined}
        aria-activedescendant={hasMatches ? optionId(active) : undefined}
        aria-keyshortcuts="/"
        placeholder={copy.label}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="go"
        data-testid="settings-finder-input"
        className="field-input h-8 py-0 pl-8 pr-8 text-[13px]"
        onChange={(event) => search(event.target.value)}
        onFocus={() => {
          if (!restoringFocus?.current) search(query);
        }}
        onClick={() => {
          // The phone's Back action may have already focused this field.
          if (onChoose && !open) search(query);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {query && (
        <button
          type="button"
          aria-label={copy.clear}
          title={copy.clear}
          data-testid="settings-finder-clear"
          className="btn-press settings-finder-clear"
          // The field keeps the focus, and with it the keyboard of a phone.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            search("");
            inputRef.current?.focus();
          }}
        >
          <X size={12} weight="bold" aria-hidden />
        </button>
      )}
      {shown && (
        <div
          ref={listRef}
          className="dialog-surface settings-finder-panel"
          onMouseDown={(event) => event.preventDefault()}
        >
          {hasMatches ? (
            <div id={listId} role="listbox" aria-label={copy.results}>
              {matches.map((match, index) => (
                <div
                  key={`${match.section}-${match.label}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  className="settings-finder-option"
                  data-testid="settings-finder-option"
                  // Not mouseenter: a list that opens under a resting pointer must not pick a row.
                  onMouseMove={() => setActive(index)}
                  onClick={() => go(match)}
                >
                  <span className="settings-finder-label">{match.label}</span>{" "}
                  <span className="settings-finder-section">{sectionLabel(match.section)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="settings-finder-none" data-testid="settings-finder-none">
              {copy.none}
            </p>
          )}
        </div>
      )}
      <span role="status" className="sr-only">
        {shown && (hasMatches ? copy.count(matches.length) : copy.none)}
      </span>
    </div>
  );
}
