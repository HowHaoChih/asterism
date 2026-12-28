import { useMemo, useRef, useState, type RefObject } from "react";
import { BookmarkSimple, MagnifyingGlass, Question, X } from "@phosphor-icons/react";
import {
  parseSearchQueryToChips,
  removeSearchChip,
  type LibrarySearchItem,
  type SupportedLocale,
} from "@asterism/core";
import {
  SEARCH_BAR_COPY,
  SearchSuggestionList,
  useSearchCompletions,
} from "../../components/SearchQueryBar";
import type { MessageKey } from "../../i18n";
import { CollectionNameForm } from "./CollectionMenu";
import { appendToQuery, queryChips, type Translate } from "./model";
import { MENU_ITEM_CLASS, Popover } from "./Popover";
import { librarySuggestions, searchVocabulary } from "./searchSuggestions";

/** Snippets ending in ":" or a prefix are completed by the user. */
const HINTS: ReadonlyArray<[snippet: string, key: MessageKey]> = [
  ["is:untagged", "library.search.hint.untagged"],
  ["has:note", "library.search.hint.note"],
  ["is:stale", "library.search.hint.stale"],
  ["is:archived", "library.search.hint.archived"],
  ["stars:>5000", "library.search.hint.stars"],
  ["status:using", "library.search.hint.status"],
  ["lang:", "library.search.hint.lang"],
  ["#", "library.search.hint.tag"],
  ["list:", "library.search.hint.list"],
  ["curator:@", "library.search.hint.curator"],
  ["-", "library.search.hint.exclude"],
];

interface SearchProps {
  tr: Translate;
  query: string;
  onChange: (query: string) => void;
}

const NO_ITEMS: readonly LibrarySearchItem[] = [];

export function LibrarySearchBar({
  tr,
  locale,
  items,
  query,
  onChange,
  ariaLabel,
  inputRef: givenRef,
  onLeave,
  onSave,
}: SearchProps & {
  locale: SupportedLocale;
  /** What the search runs over; the completions offer its languages, tags and so on. */
  items: readonly LibrarySearchItem[];
  ariaLabel: string;
  /** Lets the `/` shortcut focus the field. */
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Runs after Escape cleared and left the field. */
  onLeave?: () => void;
  /**
   * Saves the query as a view with this name; returns an error message, or null once saved.
   * Omit when there is nothing to save.
   */
  onSave?: (name: string) => string | null;
}) {
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = givenRef ?? ownRef;
  /** For screen readers; others see the view open in the rail. */
  const [savedName, setSavedName] = useState("");
  const [cursor, setCursor] = useState(0);
  // Thousands of rows are only read once there is an operator to complete.
  const source = query.includes(":") ? items : NO_ITEMS;
  const vocabulary = useMemo(() => searchVocabulary(source), [source]);
  const suggestions = useMemo(
    () => librarySuggestions(query, cursor, vocabulary, locale),
    [cursor, locale, query, vocabulary],
  );
  const completions = useSearchCompletions({
    value: query,
    suggestions,
    inputRef,
    onChange: (next, offset) => {
      setCursor(offset);
      if (next !== query) onChange(next);
    },
  });
  const copy = SEARCH_BAR_COPY[locale];

  return (
    <div
      ref={completions.fieldRef}
      data-saving={Boolean(onSave)}
      className="library-search relative min-w-0 flex-1 sm:max-w-[400px]"
    >
      <MagnifyingGlass
        size={14}
        weight="regular"
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
      />
      <input
        ref={inputRef}
        // Not type="search": its native clear button would sit under the syntax button.
        type="text"
        role="searchbox"
        value={query}
        // No aria-expanded: a searchbox does not support it. The list is announced below.
        aria-autocomplete="list"
        aria-controls={completions.expanded ? completions.listId : undefined}
        aria-activedescendant={completions.activeId}
        {...completions.inputProps}
        onKeyDown={(event) => {
          completions.inputProps.onKeyDown(event);
          if (event.defaultPrevented) return;
          // An input method uses Escape to drop its candidates.
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          onChange("");
          event.currentTarget.blur();
          onLeave?.();
        }}
        aria-keyshortcuts="/"
        placeholder={tr("library.searchPlaceholder")}
        aria-label={ariaLabel}
        autoComplete="off"
        enterKeyHint="search"
        spellCheck={false}
        className={`field-input h-8 py-0 pl-8 text-[13px] ${onSave ? "pr-[60px] sm:pr-[86px]" : "pr-[62px]"}`}
      />
      {completions.expanded && (
        <SearchSuggestionList {...completions.listProps} label={copy.suggestions} />
      )}
      <span aria-live="polite" className="sr-only" data-testid="library-search-count">
        {completions.expanded ? copy.count(suggestions.length) : ""}
      </span>
      <span role="status" className="sr-only" data-testid="library-view-status">
        {savedName && tr("library.savedViews.saved", { name: savedName })}
      </span>
      {/* The transform makes a stacking context: without a z-index its panels open below the tabs. */}
      <span className="absolute right-1 top-1/2 z-20 flex -translate-y-1/2 items-center">
        {onSave && (
          <Popover
            label={tr("library.savedViews.save")}
            width={272}
            trigger={<BookmarkSimple size={14} weight="regular" />}
            triggerProps={{
              title: tr("library.savedViews.save"),
              className: "btn-ghost library-search-button",
              "data-testid": "library-save-view",
            }}
          >
            {(close) => (
              <div className="p-1">
                <CollectionNameForm
                  tr={tr}
                  label={tr("library.savedViews.name")}
                  placeholder={tr("library.savedViews.name")}
                  submitLabel={tr("library.collection.save")}
                  autoFocus
                  onSubmit={(name) => {
                    const error = onSave(name);
                    if (error) return error;
                    setSavedName(name.trim());
                    close();
                    // The button goes away with the unsaved query.
                    inputRef.current?.focus();
                    return true;
                  }}
                />
                <code className="mt-1.5 block truncate px-0.5 font-mono-code text-[11.5px] text-[var(--ink-muted)]">
                  {query.trim()}
                </code>
              </div>
            )}
          </Popover>
        )}
        {query && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
            aria-label={tr("library.search.clear")}
            title={tr("library.search.clear")}
            className="btn-ghost library-search-button"
          >
            <X size={12} weight="bold" />
          </button>
        )}
        {/* A narrow field has no room for three buttons, and a finished query needs no help. */}
        <span className={onSave ? "hidden sm:inline-flex" : "inline-flex"}>
          <Popover
            label={tr("library.search.help")}
            width={280}
            trigger={<Question size={15} weight="regular" />}
            triggerProps={{
              title: tr("library.search.help"),
              className: "btn-ghost library-search-button",
            }}
          >
            {(close) =>
              HINTS.map(([snippet, key]) => (
                <button
                  key={snippet}
                  type="button"
                  className={MENU_ITEM_CLASS}
                  onClick={() => {
                    const next = appendToQuery(query, snippet);
                    onChange(next);
                    close();
                    inputRef.current?.focus();
                    // `lang:` goes on with the languages of the library.
                    setCursor(next.length);
                    completions.show();
                  }}
                >
                  <code className="font-mono-code text-[12px]">{snippet}</code>
                  <span className="ml-auto truncate text-[12px] text-[var(--ink-muted)]">{tr(key)}</span>
                </button>
              ))
            }
          </Popover>
        </span>
      </span>
    </div>
  );
}

/** The structured filters of the query, each removable with one click. */
export function QueryChips({ tr, query, onChange }: SearchProps) {
  const seen = new Set<string>();
  const chips = queryChips(query).flatMap(({ label, rest }) => {
    // Filters without a chip of their own in the query language, like `list:`, use the plain text.
    const parsed = parseSearchQueryToChips(label).chips[0];
    if (!parsed) return [{ label, rest, negated: /^[-\uff0d]/.test(label) }];
    // The same filter typed twice is one filter, and goes away as one.
    if (seen.has(parsed.id)) return [];
    seen.add(parsed.id);
    const without = removeSearchChip(query, parsed.id);
    return [{ label, rest: without === query ? rest : without, negated: parsed.negated }];
  });
  if (chips.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={tr("library.search.filters")}
      className="library-filters-group"
    >
      {chips.map((chip, index) => (
        <button
          key={`${index}-${chip.label}`}
          type="button"
          onClick={() => onChange(chip.rest)}
          aria-label={tr("library.search.removeFilter", { filter: chip.label })}
          data-negated={chip.negated}
          title={chip.label}
          className={`btn-press library-chip inline-flex h-6 max-w-[280px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-xs)] border px-2 font-mono-code text-[12px] text-[var(--ink)] focus-visible:-outline-offset-2 ${
            chip.negated
              ? "border-dashed border-[var(--ink-muted)] bg-transparent"
              : "border-solid border-transparent bg-[var(--accent-soft)]"
          }`}
        >
          <span className="truncate">{chip.label}</span>
          <X size={10} weight="bold" className="shrink-0" />
        </button>
      ))}
    </div>
  );
}
