/** The rows both sides changed, side by side (stacked on a phone), each with its own choice. */
import { useId } from "react";
import {
  gistConflictId,
  PREFERENCE_KEYS,
  preferenceLabel,
  type GistConflictChoice,
  type PreferenceKey,
  type SupportedLocale,
} from "@asterism/core";
import type { GistStudioPreview } from "../store/gistStudio";
import { GIST_JOURNAL_STRINGS, type GistJournalStrings } from "./gistJournalStrings";
import { GIST_SYNC_STRINGS } from "./gistSyncStrings";

const CHOICES: readonly GistConflictChoice[] = ["both", "local", "remote"];
const PAGE = 100;

/** Translates the fixed words that lead a decision or a reading-queue row. */
function readable(value: string, section: string, t: GistJournalStrings): string {
  if (!value) return t.empty;
  if (section !== "decisions" && section !== "readingQueue") return value;
  const [first, ...rest] = value.split(" · ");
  return [t.words[first as keyof typeof t.words] ?? first, ...rest].join(" · ");
}

export function GistConflictList({
  locale,
  conflicts,
  choices,
  disabled,
  onChange,
}: {
  locale: SupportedLocale;
  conflicts: GistStudioPreview["conflicts"];
  choices: Record<string, GistConflictChoice>;
  disabled: boolean;
  onChange: (choices: Record<string, GistConflictChoice>) => void;
}) {
  const id = useId();
  const t = GIST_JOURNAL_STRINGS[locale];
  const sections = GIST_SYNC_STRINGS[locale].sections;
  const all = (choice: GistConflictChoice) =>
    onChange(Object.fromEntries(conflicts.map((row) => [gistConflictId(row), choice])));
  return (
    <section data-testid="gist-sync-conflicts" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="m-0 text-[13px] font-semibold text-[var(--ink)]">
        {t.conflictTitle(conflicts.length)}
      </h3>
      <p className="m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{t.conflictIntro}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={t.applyAll}>
        <span className="text-[12px] text-[var(--ink-secondary)]">{t.applyAll}</span>
        {CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            data-testid={`gist-conflict-all-${choice}`}
            disabled={disabled}
            onClick={() => all(choice)}
            className="btn-secondary h-8 max-w-full [@media(hover:none)]:h-11"
          >
            {t.choices[choice]}
          </button>
        ))}
      </div>
      <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
        {conflicts.slice(0, PAGE).map((row) => {
          const key = gistConflictId(row);
          const choice = choices[key] ?? "both";
          const label =
            row.section === "preferences" && (PREFERENCE_KEYS as readonly string[]).includes(row.key)
              ? preferenceLabel(row.key as PreferenceKey, locale)
              : row.label || sections[row.section];
          return (
            <li
              key={key}
              data-testid="gist-conflict"
              data-section={row.section}
              className="min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3"
            >
              <p className="m-0 text-[12.5px] [overflow-wrap:anywhere]">
                <span className="font-medium text-[var(--ink)]">{label}</span>{" "}
                <span className="text-[var(--ink-muted)]">{sections[row.section]}</span>
              </p>
              <dl className="m-0 mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(["local", "remote"] as const).map((side) => (
                  <div
                    key={side}
                    data-side={side}
                    className="min-w-0 rounded-[var(--radius-md)] border border-solid px-2.5 py-2"
                    style={{
                      borderColor: choice === side ? "var(--accent)" : "var(--divider)",
                      opacity: choice !== "both" && choice !== side ? 0.6 : 1,
                    }}
                  >
                    <dt className="text-[11.5px] text-[var(--ink-muted)]">
                      {side === "local" ? t.thisDevice : t.inGist}
                    </dt>
                    <dd className="m-0 max-h-32 overflow-y-auto whitespace-pre-wrap text-[12.5px] leading-[1.5] text-[var(--ink)] [overflow-wrap:anywhere]">
                      {readable(row[side], row.section, t)}
                    </dd>
                  </div>
                ))}
              </dl>
              {choice === "both" && (
                <p className="m-0 mt-1.5 line-clamp-3 text-[12px] leading-[1.5] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                  {t.merged(readable(row.merged, row.section, t))}
                </p>
              )}
              <fieldset className="m-0 mt-2 flex min-w-0 flex-col gap-x-4 gap-y-1 border-0 p-0 sm:flex-row sm:flex-wrap" disabled={disabled}>
                <legend className="sr-only">{label}</legend>
                {CHOICES.map((option) => (
                  <label
                    key={option}
                    data-testid={`gist-conflict-${option}`}
                    className="flex min-w-0 cursor-pointer items-center gap-2 text-[12.5px] [@media(hover:none)]:min-h-11"
                  >
                    <input
                      type="radio"
                      name={`${id}-${key}`}
                      checked={choice === option}
                      onChange={() => onChange({ ...choices, [key]: option })}
                      className="m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                    />
                    {t.choices[option]}
                  </label>
                ))}
              </fieldset>
            </li>
          );
        })}
      </ul>
      {conflicts.length > PAGE && (
        <p className="m-0 mt-1 text-[12.5px] text-[var(--ink-muted)]">
          {GIST_SYNC_STRINGS[locale].more(conflicts.length - PAGE)}
        </p>
      )}
    </section>
  );
}
