import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";

/**
 * SearchQueryBar: a search field for `lang:rust stars:>1000` style queries.
 *
 * Fully controlled. The parent parses the query, then hands back the applied
 * filters as chips and the completions for the caret position. The shapes mirror
 * the core query DSL without importing it.
 *
 * Chips sit on their own row, so the field keeps its whole width on a phone.
 * Everything is rendered as plain text.
 */

export type SearchBarChipKind =
  | "lang"
  | "stars"
  | "tag"
  | "topic"
  | "curator"
  | "license"
  | "has"
  | "is";

export interface SearchBarChip {
  id: string;
  kind: SearchBarChipKind;
  value: string;
  negated: boolean;
}

export interface SearchBarSuggestion {
  insertText: string;
  displayLabel: string;
  description: string;
  category: "operator" | "value";
  /** Range of `value` that `insertText` replaces, end exclusive. */
  replaceStart: number;
  replaceEnd: number;
}

export interface SearchQueryBarProps {
  value: string;
  chips: readonly SearchBarChip[];
  suggestions?: readonly SearchBarSuggestion[];
  placeholder?: string;
  locale?: string;
  ariaLabel?: string;
  /**
   * Called for every edit, and with an unchanged value when only the caret moves,
   * so completions can follow the caret.
   */
  onChange: (nextValue: string, cursorOffset: number) => void;
  onRemoveChip: (chipId: string) => void;
  /** Without it, the clear button empties the query through `onChange("", 0)`. */
  onClearAll?: () => void;
  className?: string;
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                       */
/* -------------------------------------------------------------------------- */

export type SearchBarLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const SEARCH_BAR_LOCALES: readonly SearchBarLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

export interface SearchBarCopy {
  placeholder: string;
  clear: string;
  /** Accessible name of the clear button; contains `clear` (WCAG 2.5.3). */
  clearLabel: string;
  filters: string;
  suggestions: string;
  excluded: string;
  /** `term` is the chip as shown, such as `lang:rust` or `-lang:rust`. */
  remove: (term: string, negated: boolean) => string;
  count: (total: number) => string;
}

export const SEARCH_BAR_COPY: Record<SearchBarLocale, SearchBarCopy> = {
  "zh-TW": {
    placeholder: "搜尋，或輸入 lang:rust",
    clear: "清除",
    clearLabel: "清除搜尋與篩選條件",
    filters: "已套用的篩選條件",
    suggestions: "搜尋建議",
    excluded: "排除",
    remove: (term, negated) => (negated ? `移除排除條件 ${term}` : `移除 ${term}`),
    count: (total) => `有 ${total} 個建議`,
  },
  "zh-CN": {
    placeholder: "搜索，或输入 lang:rust",
    clear: "清除",
    clearLabel: "清除搜索和筛选条件",
    filters: "已应用的筛选条件",
    suggestions: "搜索建议",
    excluded: "排除",
    remove: (term, negated) => (negated ? `移除排除条件 ${term}` : `移除 ${term}`),
    count: (total) => `有 ${total} 条建议`,
  },
  en: {
    placeholder: "Search, or try lang:rust",
    clear: "Clear",
    clearLabel: "Clear search and filters",
    filters: "Applied filters",
    suggestions: "Search suggestions",
    excluded: "Exclude",
    remove: (term, negated) => (negated ? `Remove exclusion ${term}` : `Remove ${term}`),
    count: (total) => (total === 1 ? "1 suggestion" : `${total} suggestions`),
  },
  ja: {
    placeholder: "検索、または lang:rust",
    clear: "クリア",
    clearLabel: "クリア：検索語と絞り込み条件",
    filters: "適用中の絞り込み条件",
    suggestions: "検索候補",
    excluded: "除外",
    remove: (term, negated) => (negated ? `除外条件 ${term} を削除` : `${term} を削除`),
    count: (total) => `候補が ${total} 件あります`,
  },
  ko: {
    placeholder: "검색 또는 lang:rust 입력",
    clear: "지우기",
    clearLabel: "지우기: 검색어와 필터",
    filters: "적용된 필터",
    suggestions: "검색 제안",
    excluded: "제외",
    remove: (term, negated) => (negated ? `제외 조건 ${term} 제거` : `${term} 제거`),
    count: (total) => `제안 ${total}개`,
  },
};

/** Unknown locales fall back to English. */
export function resolveSearchBarLocale(locale?: string | null): SearchBarLocale {
  return SEARCH_BAR_LOCALES.find((known) => known === locale) ?? "en";
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/** The chip in query syntax, as the reader would type it. */
export function formatSearchChip(chip: SearchBarChip): string {
  return `${chip.negated ? "-" : ""}${chip.kind}:${chip.value}`;
}

/** Replaces the suggestion's range; a range outside the value is clamped to it. */
export function applySearchSuggestion(
  value: string,
  suggestion: SearchBarSuggestion,
): { value: string; cursor: number } {
  const start = Math.min(Math.max(0, suggestion.replaceStart), value.length);
  const end = Math.min(Math.max(start, suggestion.replaceEnd), value.length);
  return {
    value: value.slice(0, start) + suggestion.insertText + value.slice(end),
    cursor: start + suggestion.insertText.length,
  };
}

/**
 * Whether typing alone may highlight the suggestion, which hands it Enter and Tab.
 * It must finish what is being typed and change something; otherwise Enter should
 * still submit the search and Tab should still leave the field.
 */
function completesTyping(value: string, suggestion: SearchBarSuggestion): boolean {
  return (
    (suggestion.category === "value" || suggestion.replaceEnd > suggestion.replaceStart) &&
    applySearchSuggestion(value, suggestion).value !== value
  );
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

const NO_SUGGESTIONS: readonly SearchBarSuggestion[] = [];

export interface SearchCompletionOptions {
  value: string;
  suggestions?: readonly SearchBarSuggestion[];
  onChange: SearchQueryBarProps["onChange"];
  inputRef: RefObject<HTMLInputElement | null>;
}

/**
 * The completion behaviour of a query field: which row is active, the keys that move and apply
 * it, and where the caret goes afterwards. The field and the list around it are the caller's:
 * spread `inputProps` on the input and hand `listProps` to `SearchSuggestionList`. `fieldRef`
 * goes on the element holding both; a press outside it closes the list.
 */
export function useSearchCompletions({
  value,
  suggestions = NO_SUGGESTIONS,
  onChange,
  inputRef,
}: SearchCompletionOptions) {
  const listId = useId();
  const fieldRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const reported = useRef<{ value: string; cursor: number } | null>(null);
  const pendingCaret = useRef<{ value: string; cursor: number } | null>(null);
  /** The key press that applied a completion; React may raise `select` from it as well. */
  const appliedBy = useRef<Event | null>(null);

  const [open, setOpen] = useState(false);
  /** The row picked with the arrows or the pointer; null leaves the choice to `typing`. */
  const [picked, setPicked] = useState<number | null>(null);
  const [typing, setTyping] = useState(false);

  const expanded = open && suggestions.length > 0;
  const first = suggestions[0];
  let active = -1;
  if (expanded) {
    if (picked !== null) active = Math.min(picked, suggestions.length - 1);
    else if (typing && first && completesTyping(value, first)) active = 0;
  }
  const optionId = (index: number) => `${listId}-option-${index}`;

  // A controlled value moves the caret to the end; put it back after the inserted text.
  useLayoutEffect(() => {
    const pending = pendingCaret.current;
    if (!pending || pending.value !== value) return;
    pendingCaret.current = null;
    inputRef.current?.setSelectionRange(pending.cursor, pending.cursor);
  }, [inputRef, value]);

  useEffect(() => {
    if (active < 0) return;
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (!fieldRef.current?.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const report = (nextValue: string, cursor: number) => {
    reported.current = { value: nextValue, cursor };
    onChange(nextValue, cursor);
  };

  const show = (index: number | null, byTyping: boolean) => {
    setOpen(true);
    setPicked(index);
    setTyping(byTyping);
  };

  const apply = (suggestion: SearchBarSuggestion) => {
    const next = applySearchSuggestion(value, suggestion);
    pendingCaret.current = next.value === value ? null : next;
    inputRef.current?.focus();
    if (next.value === value) inputRef.current?.setSelectionRange(next.cursor, next.cursor);
    // An operator still needs its value, so its completions follow straight away.
    if (suggestion.category === "operator") show(null, true);
    else setOpen(false);
    report(next.value, next.cursor);
  };

  const onInputChange = (ev: ChangeEvent<HTMLInputElement>) => {
    pendingCaret.current = null;
    show(null, true);
    report(ev.target.value, ev.target.selectionStart ?? ev.target.value.length);
  };

  const onSelect = (ev: SyntheticEvent<HTMLInputElement>) => {
    const { selectionStart, selectionEnd, value: current } = ev.currentTarget;
    if (selectionStart === null || selectionStart !== selectionEnd || current !== value) return;
    if ((ev.nativeEvent as KeyboardEvent).isComposing) return;
    // The field still holds the old text here; reporting it would undo the completion.
    if (ev.nativeEvent === appliedBy.current) return;
    const last = reported.current;
    if (last?.value === current && last.cursor === selectionStart) return;
    // The first report after focus only says where the caret already was. It can arrive
    // with the very arrow key that picked a row, so it must not undo that choice.
    if (last) {
      setPicked(null);
      setTyping(false);
    }
    report(current, selectionStart);
  };

  const onKeyDown = (ev: ReactKeyboardEvent<HTMLInputElement>) => {
    // Enter, arrows and Escape belong to the IME while a CJK composition is open.
    if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;

    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      if (suggestions.length === 0) return;
      ev.preventDefault();
      const down = ev.key === "ArrowDown";
      if (active < 0) show(down ? 0 : suggestions.length - 1, false);
      else show((active + (down ? 1 : -1) + suggestions.length) % suggestions.length, false);
    } else if (ev.key === "Enter" || ev.key === "Tab") {
      const suggestion = suggestions[active];
      if (!suggestion) return;
      ev.preventDefault();
      if (ev.repeat) return;
      appliedBy.current = ev.nativeEvent;
      apply(suggestion);
    } else if (ev.key === "Escape") {
      setOpen(false);
      if (!expanded) return;
      // Only the list closes; a surrounding dialog waits for the next press.
      ev.preventDefault();
      ev.stopPropagation();
    }
  };

  return {
    fieldRef,
    expanded,
    activeId: active >= 0 ? optionId(active) : undefined,
    listId,
    /** Opens the list for a query that was changed by something other than typing. */
    show: () => show(null, true),
    /** Closes the list and forgets a caret that was still to be placed. */
    dismiss: () => {
      pendingCaret.current = null;
      setOpen(false);
    },
    report,
    inputProps: {
      onChange: onInputChange,
      onSelect,
      onKeyDown,
      onClick: () => {
        if (!expanded) show(null, false);
      },
      onBlur: () => {
        setOpen(false);
        reported.current = null;
      },
    },
    listProps: {
      listRef,
      id: listId,
      suggestions,
      active,
      optionId,
      onPick: (index: number) => setPicked(index),
      onApply: apply,
    },
  };
}

type SearchSuggestionListProps = ReturnType<typeof useSearchCompletions>["listProps"] & {
  label: string;
};

/** The completions below the field. Render it only while the list is expanded. */
export function SearchSuggestionList({
  listRef,
  id,
  label,
  suggestions,
  active,
  optionId,
  onPick,
  onApply,
}: SearchSuggestionListProps) {
  return (
    <div
      ref={listRef}
      id={id}
      role="listbox"
      aria-label={label}
      // Keeps focus, and the caret, in the field.
      onMouseDown={(ev) => ev.preventDefault()}
      className="dialog-surface absolute inset-x-0 top-full z-30 mt-1.5 max-h-[min(340px,50vh)] overflow-y-auto overscroll-contain p-1"
    >
      {suggestions.map((suggestion, index) => (
        <div
          key={`${index}:${suggestion.insertText}`}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          data-category={suggestion.category}
          // mousemove, not mouseenter: scrolling under a resting pointer must not pick a row.
          onMouseMove={() => {
            if (index !== active) onPick(index);
          }}
          onClick={() => onApply(suggestion)}
          className={`flex min-h-8 cursor-pointer flex-col justify-center gap-x-3 px-2.5 py-1.5 sm:flex-row sm:items-center sm:justify-between pointer-coarse:min-h-11 ${
            index === active ? "row-selected" : ""
          }`}
          style={{ borderRadius: "var(--radius-sm)" }}
        >
          <span
            className="font-mono-code min-w-0 max-w-full truncate text-[12.5px]"
            style={{ color: "var(--ink)" }}
          >
            {suggestion.displayLabel}
          </span>{" "}
          <span
            className="min-w-0 max-w-full truncate text-[12px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {suggestion.description}
          </span>
        </div>
      ))}
    </div>
  );
}

export function SearchQueryBar({
  value,
  chips,
  suggestions = NO_SUGGESTIONS,
  placeholder,
  locale,
  ariaLabel,
  onChange,
  onRemoveChip,
  onClearAll,
  className,
}: SearchQueryBarProps) {
  const copy = SEARCH_BAR_COPY[resolveSearchBarLocale(locale)];
  const hint = placeholder ?? copy.placeholder;
  const inputRef = useRef<HTMLInputElement>(null);
  const chipsRef = useRef<HTMLUListElement>(null);
  const pendingRemoval = useRef<{ index: number; count: number } | null>(null);
  const { fieldRef, expanded, activeId, listId, dismiss, report, inputProps, listProps } =
    useSearchCompletions({ value, suggestions, onChange, inputRef });

  // Removing a chip unmounts the focused button; hand focus to its neighbour, then the field.
  useLayoutEffect(() => {
    const removal = pendingRemoval.current;
    if (!removal || chips.length >= removal.count) return;
    pendingRemoval.current = null;
    const buttons = chipsRef.current?.querySelectorAll("button");
    const next = buttons?.[Math.min(removal.index, buttons.length - 1)];
    (next ?? inputRef.current)?.focus();
  }, [chips]);

  const clear = () => {
    dismiss();
    inputRef.current?.focus();
    if (onClearAll) onClearAll();
    else report("", 0);
  };

  return (
    <div data-testid="search-query-bar" className={`min-w-0 w-full${className ? ` ${className}` : ""}`}>
      <div ref={fieldRef} className="relative">
        <div className="flex h-9 items-center gap-2 rounded-[var(--radius-sm)] border border-solid border-[var(--border-strong)] bg-[var(--field-bg)] pl-2.5 pr-1 transition-[border-color,box-shadow] duration-[var(--dur-ui)] has-[input:focus]:border-[var(--accent)] has-[input:focus]:shadow-[0_0_0_3px_var(--accent-soft)] motion-reduce:transition-none pointer-coarse:h-11">
          <MagnifyingGlass
            size={14}
            aria-hidden="true"
            className="shrink-0"
            style={{ color: "var(--ink-muted)" }}
          />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-label={ariaLabel ?? hint}
            placeholder={hint}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            value={value}
            {...inputProps}
            // 16px on touch screens, or iOS zooms the page when the field takes focus.
            className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13.5px] text-ellipsis placeholder:text-[var(--ink-muted)] pointer-coarse:text-[16px]"
            style={{ color: "var(--ink)", outline: "none" }}
          />
          {value.length > 0 || chips.length > 0 ? (
            <button
              type="button"
              onClick={clear}
              aria-label={copy.clearLabel}
              className="btn-ghost min-h-6 shrink-0 whitespace-nowrap pointer-coarse:min-h-9"
              style={{ padding: "4px 8px", fontSize: 12 }}
            >
              {copy.clear}
            </button>
          ) : null}
        </div>

        {expanded ? <SearchSuggestionList {...listProps} label={copy.suggestions} /> : null}
      </div>

      <div role="status" className="sr-only">
        {expanded ? copy.count(suggestions.length) : ""}
      </div>

      {chips.length > 0 ? (
        <ul
          ref={chipsRef}
          // Safari drops the list semantics of an unstyled list without the role.
          role="list"
          aria-label={copy.filters}
          className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0"
        >
          {chips.map((chip, index) => {
            const term = formatSearchChip(chip);
            const label = copy.remove(term, chip.negated);
            return (
              <li
                key={chip.id}
                data-testid="search-chip"
                data-negated={chip.negated}
                title={term}
                className={`inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-xs)] border pl-2 pr-0.5 text-[12px] pointer-coarse:h-9 ${
                  chip.negated
                    ? "border-dashed border-[var(--ink-muted)]"
                    : "border-solid border-[var(--border)] bg-[var(--surface-active)]"
                }`}
              >
                {chip.negated ? (
                  <span className="shrink-0 font-medium" style={{ color: "var(--ink-secondary)" }}>
                    {copy.excluded}
                  </span>
                ) : null}
                <span className="font-mono-code min-w-0 truncate" style={{ color: "var(--ink)" }}>
                  <span style={{ color: "var(--ink-muted)" }}>
                    {chip.negated ? "-" : ""}
                    {chip.kind}:
                  </span>
                  {chip.value}
                </span>
                <button
                  type="button"
                  aria-label={label}
                  title={label}
                  onClick={() => {
                    pendingRemoval.current = { index, count: chips.length };
                    onRemoveChip(chip.id);
                  }}
                  className="btn-ghost inline-flex size-6 shrink-0 items-center justify-center pointer-coarse:size-8"
                  style={{ padding: 0 }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export default SearchQueryBar;
