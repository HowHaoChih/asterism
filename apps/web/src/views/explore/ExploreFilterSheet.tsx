import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SupportedLocale } from "@asterism/core";
import { t, type MessageKey } from "../../i18n";
import { ExploreSheet } from "./ExploreSheet";
import { TIME_PRESETS } from "./helpers";
import { EXPLORE_MOBILE_COPY } from "./mobileCopy";
import {
  DEFAULT_EXPLORE_FILTERS,
  THRESHOLD_LIMITS,
  parseThreshold,
  type ThresholdKey,
} from "./thresholds";
import type { ExploreSettings, TrendingScope } from "./types";

export interface SheetFilters extends ExploreSettings {
  trendingScope: TrendingScope;
  onlyNew: boolean;
  language: string;
}

interface ExploreFilterSheetProps {
  locale: SupportedLocale;
  /** The filters in use. They stay as they are until `onApply`. */
  value: SheetFilters;
  trending: boolean;
  defaultMaxGemStars: number;
  newSignalCount: number;
  availableLanguages: string[];
  /** Saved filters; choosing one is an answer of its own. */
  presets?: ReactNode;
  onApply: (next: SheetFilters) => void;
  onClose: () => void;
}

const THRESHOLDS: Array<{ key: ThresholdKey; label: MessageKey; unit?: MessageKey }> = [
  { key: "windowDays", label: "explore.threshold.window", unit: "explore.threshold.daysUnit" },
  {
    key: "minTastemakers",
    label: "explore.threshold.minTastemakers",
    unit: "explore.threshold.peopleUnit",
  },
  { key: "maxGemStars", label: "explore.threshold.maxGemStars" },
];
const SCOPES: Array<{ id: TrendingScope; label: MessageKey }> = [
  { id: "global", label: "explore.trending.global" },
  { id: "tailored", label: "explore.trending.tailored" },
];

type NumberDrafts = Record<ThresholdKey, string>;
const toDrafts = (value: Pick<ExploreSettings, ThresholdKey>): NumberDrafts => ({
  windowDays: String(value.windowDays),
  minTastemakers: String(value.minTastemakers),
  maxGemStars: String(value.maxGemStars),
});

function Choices<Id>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: Array<{ id: Id; label: string }>;
  value: Id;
  onChange: (id: Id) => void;
}) {
  return (
    <div className="explore-sheet-group" role="group" aria-label={label}>
      <span aria-hidden="true" className="explore-sheet-label">
        {label}
      </span>
      <div className="explore-sheet-choices">
        {items.map((item) => (
          <button
            key={String(item.id)}
            type="button"
            className="btn-press"
            aria-pressed={item.id === value}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The filters of the phone layout: a draft, which only "apply" hands over. */
export function ExploreFilterSheet({
  locale,
  value,
  trending,
  defaultMaxGemStars,
  newSignalCount,
  availableLanguages,
  presets,
  onApply,
  onClose,
}: ExploreFilterSheetProps) {
  const copy = EXPLORE_MOBILE_COPY[locale];
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(value);
  const [numbers, setNumbers] = useState<NumberDrafts>(() => toDrafts(value));
  const [invalid, setInvalid] = useState<ReadonlySet<ThresholdKey>>(new Set());
  const patch = (next: Partial<SheetFilters>) => setDraft((prev) => ({ ...prev, ...next }));

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    const next = { ...draft };
    const wrong = new Set<ThresholdKey>();
    if (!trending) {
      for (const { key } of THRESHOLDS) {
        // A value nobody touched is not up for checking.
        if (numbers[key] === String(value[key])) continue;
        const parsed = parseThreshold(key, numbers[key]);
        if (parsed === null) wrong.add(key);
        else next[key] = parsed;
      }
    }
    setInvalid(wrong);
    const [first] = wrong;
    if (first) formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    else onApply(next);
  };

  const reset = () => {
    const defaults = { ...DEFAULT_EXPLORE_FILTERS, maxGemStars: defaultMaxGemStars };
    // The hidden half keeps its values: nobody sees them change here.
    if (trending) patch({ trendingScope: "global", onlyNew: false, language: "" });
    else {
      patch({ sinceDays: defaults.sinceDays, onlyNew: false, language: "" });
      setNumbers(toDrafts(defaults));
    }
    setInvalid(new Set());
  };

  return (
    <ExploreSheet
      title={copy.filters}
      closeLabel={copy.cancel}
      testId="explore-filter-sheet"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={reset}>
            {copy.reset}
          </button>
          <button type="submit" form={`${id}-form`} className="btn-primary">
            {copy.apply}
          </button>
        </>
      }
    >
      {presets}
      <form ref={formRef} id={`${id}-form`} noValidate onSubmit={submit}>
        {trending ? (
          <Choices
            label={copy.scope}
            items={SCOPES.map((scope) => ({ id: scope.id, label: t(locale, scope.label) }))}
            value={draft.trendingScope}
            onChange={(trendingScope) => patch({ trendingScope })}
          />
        ) : (
          <Choices
            label={copy.time}
            items={TIME_PRESETS.map((preset) => ({
              id: preset.days,
              label: t(locale, preset.labelKey),
            }))}
            value={draft.sinceDays}
            onChange={(sinceDays) => patch({ sinceDays })}
          />
        )}

        <button
          type="button"
          role="switch"
          aria-checked={draft.onlyNew}
          disabled={newSignalCount === 0}
          className="explore-sheet-row"
          onClick={() => patch({ onlyNew: !draft.onlyNew })}
        >
          <span>{t(locale, "explore.onlyNew")}</span>
          {newSignalCount === 0 ? (
            <span className="explore-sheet-note">{copy.noNew}</span>
          ) : (
            <span aria-hidden="true" className="explore-switch" />
          )}
        </button>

        <label className="explore-sheet-row">
          <span>{copy.language}</span>
          <select
            className="field-input"
            value={draft.language}
            onChange={(ev) => patch({ language: ev.target.value })}
          >
            <option value="">{t(locale, "explore.allLanguages")}</option>
            {draft.language && !availableLanguages.includes(draft.language) && (
              <option value={draft.language}>{draft.language}</option>
            )}
            {availableLanguages.map((language) => (
              <option key={language} value={language}>
                {language}
              </option>
            ))}
          </select>
        </label>

        {!trending &&
          THRESHOLDS.map(({ key, label, unit }) => {
            const wrong = invalid.has(key);
            const { min, max } = THRESHOLD_LIMITS[key];
            return (
              <div key={key}>
                <div className="explore-sheet-row">
                  <label htmlFor={`${id}-${key}`}>{t(locale, label)}</label>
                  <span className="explore-sheet-number">
                    <input
                      id={`${id}-${key}`}
                      name={key}
                      type="text"
                      inputMode="numeric"
                      enterKeyHint="done"
                      autoComplete="off"
                      className="field-input tabular"
                      value={numbers[key]}
                      aria-invalid={wrong || undefined}
                      aria-describedby={wrong ? `${id}-${key}-error` : undefined}
                      onChange={(ev) => {
                        const text = ev.target.value;
                        setNumbers((prev) => ({ ...prev, [key]: text }));
                        if (wrong) {
                          setInvalid((prev) => new Set([...prev].filter((item) => item !== key)));
                        }
                      }}
                    />
                    <span aria-hidden={!unit}>{unit ? t(locale, unit) : "★"}</span>
                  </span>
                </div>
                {wrong && (
                  <p id={`${id}-${key}-error`} role="alert" className="explore-sheet-error">
                    {copy.range.replace("{min}", String(min)).replace("{max}", String(max))}
                  </p>
                )}
              </div>
            );
          })}
      </form>
    </ExploreSheet>
  );
}
