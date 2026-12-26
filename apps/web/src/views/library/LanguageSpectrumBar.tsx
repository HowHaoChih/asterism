import { memo, useMemo, useState, type ReactNode } from "react";
import { parseLibraryQuery, type SupportedLocale } from "@asterism/core";
import { languageColor } from "../../lib/format";
import { appendToQuery, queryChips, type LibraryEntry } from "./model";

const TOP_LANGUAGES = 6;
/** With fewer repositories there is no proportion to show. */
export const MIN_SPECTRUM_REPOS = 2;

interface Copy {
  label: string;
  other: string;
  /** Appended to the tooltip of a language. */
  repos: (count: string) => string;
}

const COPY: Record<SupportedLocale, Copy> = {
  en: { label: "Filter by language", other: "Other", repos: (n) => `${n} repositories` },
  "zh-TW": { label: "依程式語言篩選", other: "其他", repos: (n) => `${n} 個專案` },
  "zh-CN": { label: "按编程语言筛选", other: "其他", repos: (n) => `${n} 个项目` },
  ja: { label: "言語で絞り込む", other: "その他", repos: (n) => `${n} 件のリポジトリ` },
  ko: { label: "언어로 필터링", other: "기타", repos: (n) => `저장소 ${n}개` },
};

export interface LanguageShare {
  /** Null for everything outside the top languages, including repositories without one. */
  language: string | null;
  count: number;
  /** 0 to 1. */
  share: number;
}

/** The most used languages, largest first, then the rest. Empty when no language is known. */
export function languageShares(
  entries: ReadonlyArray<{ language?: string }>,
  limit = TOP_LANGUAGES,
): LanguageShare[] {
  // Counted without regard to case, as the `lang:` filter matches.
  const counts = new Map<string, { language: string; count: number }>();
  for (const { language: raw } of entries) {
    const language = raw?.trim();
    if (!language) continue;
    const known = counts.get(language.toLowerCase());
    if (known) known.count += 1;
    else counts.set(language.toLowerCase(), { language, count: 1 });
  }
  if (counts.size === 0) return [];
  const top: Array<Omit<LanguageShare, "share">> = Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.language.localeCompare(b.language))
    .slice(0, limit);
  const rest = entries.length - top.reduce((sum, { count }) => sum + count, 0);
  if (rest > 0) top.push({ language: null, count: rest });
  return top.map((item) => ({ ...item, share: item.count / entries.length }));
}

function langFilters(query: string) {
  return parseLibraryQuery(query).filters.flatMap((filter) =>
    filter.kind === "lang" ? [filter] : [],
  );
}

function withoutLangFilters(query: string): string {
  const chip = queryChips(query).find(({ label }) => langFilters(label).length > 0);
  return chip ? withoutLangFilters(chip.rest) : query.trim();
}

export const langToken = (language: string) =>
  /\s/.test(language) ? `lang:"${language}"` : `lang:${language}`;

/** True while the query shows this share of the library and no other language. */
export function isShareActive(
  query: string,
  language: string | null,
  shares: readonly LanguageShare[],
): boolean {
  const filters = langFilters(query);
  if (language !== null) {
    return filters.length === 1 && !filters[0].negated && filters[0].value === language.toLowerCase();
  }
  // "Other" has no name to search for: it is what is left without the top languages.
  const named = shares.flatMap((item) => (item.language ? [item.language.toLowerCase()] : []));
  return (
    filters.length === named.length &&
    filters.every((filter) => filter.negated && named.includes(filter.value))
  );
}

/** Switches the query to one language, or back to all of them. Other filters and words stay. */
export function toggleLanguage(
  query: string,
  language: string | null,
  shares: readonly LanguageShare[],
): string {
  const rest = withoutLangFilters(query);
  if (isShareActive(query, language, shares)) return rest;
  const filter =
    language !== null
      ? langToken(language)
      : shares.flatMap((item) => (item.language ? [`-${langToken(item.language)}`] : [])).join(" ");
  return appendToQuery(rest, filter);
}

function formatShare(share: number, locale: SupportedLocale): string {
  const percent = (value: number) =>
    value.toLocaleString(locale, { style: "percent", maximumFractionDigits: 0 });
  return share < 0.01 ? `<${percent(0.01)}` : percent(share);
}

export interface LanguageSpectrumBarProps {
  locale: SupportedLocale;
  /** The whole library, so the proportions hold still while the list is filtered. */
  entries: readonly LibraryEntry[];
  query: string;
  onQueryChange: (query: string) => void;
  /** Sits at the end of the legend. */
  action?: ReactNode;
}

/** The languages of the library as one proportional bar. The legend below it filters the list. */
export const LanguageSpectrumBar = memo(function LanguageSpectrumBar({
  locale,
  entries,
  query,
  onQueryChange,
  action,
}: LanguageSpectrumBarProps) {
  const copy = COPY[locale];
  const shares = useMemo(() => languageShares(entries), [entries]);
  /** Index of the language under the pointer or the keyboard focus. */
  const [hinted, setHinted] = useState<number | null>(null);
  if (entries.length < MIN_SPECTRUM_REPOS) return null;

  const active = shares.findIndex(({ language }) => isShareActive(query, language, shares));
  const lit = hinted ?? (active >= 0 ? active : null);
  const toggle = (language: string | null) =>
    onQueryChange(toggleLanguage(query, language, shares));
  const color = (language: string | null) =>
    language ? languageColor(language) : "var(--ink-faint)";

  return (
    // Uses part of the page padding: the first screen keeps its number of rows.
    <div data-testid="library-spectrum" className="-mt-3 mb-2.5 min-w-0">
      {shares.length > 0 && (
        // A larger pointer target for the legend, which has the same actions with names.
        <div aria-hidden="true" className="flex h-3.5 gap-[2px]" onPointerLeave={() => setHinted(null)}>
          {shares.map(({ language, count, share }, index) => (
            <span
              key={language ?? ""}
              data-segment={language ?? "other"}
              data-lit={lit === index}
              data-muted={lit !== index}
              title={`${language ?? copy.other} ${formatShare(share, locale)}`}
              onPointerEnter={() => setHinted(index)}
              onClick={() => toggle(language)}
              className="flex min-w-[6px] cursor-pointer items-center"
              style={{ flexGrow: count, flexBasis: 0 }}
            >
              <span
                className="block w-full rounded-[3px]"
                style={{
                  height: lit === index ? 8 : 4,
                  background:
                    lit === index
                      ? color(language)
                      : `color-mix(in oklab, ${color(language)} 62%, var(--surface-hover, var(--surface)))`,
                  // An edge for colours that are close to the page, such as C on dark.
                  boxShadow: "inset 0 0 0 1px var(--border-strong)",
                  opacity: lit === null || lit === index ? 1 : 0.35,
                  transition: "opacity 120ms var(--ease-out)",
                }}
              />
            </span>
          ))}
        </div>
      )}
      <div className="flex min-w-0 items-center gap-2">
        <div
          role="group"
          aria-label={copy.label}
          className="library-scroll-x flex-1 gap-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {shares.map(({ language, count, share }, index) => (
            <button
              key={language ?? ""}
              type="button"
              data-language={language ?? "other"}
              data-lit={lit === index}
              aria-pressed={active === index}
              title={copy.repos(count.toLocaleString(locale))}
              onPointerEnter={() => setHinted(index)}
              onPointerLeave={() => setHinted(null)}
              onFocus={() => setHinted(index)}
              onBlur={() => setHinted(null)}
              onClick={() => toggle(language)}
              className="library-chip flex h-6 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-0 px-2 text-[12px]"
              style={{
                background: lit === index ? "var(--surface-active)" : "transparent",
                color: active === index ? "var(--ink)" : "var(--ink-secondary)",
                boxShadow: active === index ? "inset 0 0 0 1px var(--border-strong)" : undefined,
                // The scrolling row would cut off an outer focus ring.
                outlineOffset: -2,
              }}
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: color(language), boxShadow: "inset 0 0 0 1px var(--border-strong)" }}
              />
              <span>
                {language ?? copy.other}{" "}
                <span className="tabular text-[var(--ink-muted)]">{formatShare(share, locale)}</span>
              </span>
            </button>
          ))}
        </div>
        {action}
      </div>
    </div>
  );
});
