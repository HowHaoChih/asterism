import { useEffect, useState, type ReactNode } from "react";
import { Star } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";
import { EXPLORE_MOBILE_COPY } from "./mobileCopy";
import { THRESHOLD_LIMITS, parseThreshold, type ThresholdKey } from "./thresholds";

export interface ExploreThresholdsProps {
  locale: SupportedLocale;
  windowDays: number;
  onWindowDaysChange: (days: number) => void;
  minTastemakers: number;
  onMinTastemakersChange: (count: number) => void;
  maxGemStars: number;
  onMaxGemStarsChange: (stars: number) => void;
}

/**
 * A number that is only read once it is finished: Enter or leaving the field confirms it, and
 * Escape brings the old one back.
 */
function ThresholdField({
  locale,
  field,
  label,
  value,
  onCommit,
  step,
  widthClass,
  children,
}: {
  locale: SupportedLocale;
  field: ThresholdKey;
  label: string;
  value: number;
  onCommit: (value: number) => void;
  step?: number;
  widthClass: string;
  children: ReactNode;
}) {
  const [text, setText] = useState(String(value));
  const [wrong, setWrong] = useState(false);
  useEffect(() => {
    setText(String(value));
    setWrong(false);
  }, [value]);

  const { min, max } = THRESHOLD_LIMITS[field];
  const revert = () => {
    setText(String(value));
    setWrong(false);
  };
  const commit = (): boolean => {
    if (text === String(value)) return true;
    const next = parseThreshold(field, text);
    if (next === null) return false;
    setText(String(next));
    if (next !== value) onCommit(next);
    return true;
  };
  const range = EXPLORE_MOBILE_COPY[locale].range
    .replace("{min}", String(min))
    .replace("{max}", String(max));

  return (
    <label className="flex items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={text}
        aria-invalid={wrong || undefined}
        title={range}
        onChange={(ev) => {
          setText(ev.target.value);
          setWrong(false);
        }}
        onBlur={() => {
          if (!commit()) revert();
        }}
        onKeyDown={(ev) => {
          if (ev.nativeEvent.isComposing) return;
          if (ev.key === "Enter") setWrong(!commit());
          else if (ev.key === "Escape") {
            ev.preventDefault();
            revert();
          }
        }}
        className={`field-input tabular ${widthClass} py-1 px-2 text-center text-[12.5px]`}
      />
      {children}
      {wrong && (
        <span role="alert" style={{ color: "var(--status-danger)" }}>
          {range}
        </span>
      )}
    </label>
  );
}

export function ExploreThresholds({
  locale,
  windowDays,
  onWindowDaysChange,
  minTastemakers,
  onMinTastemakersChange,
  maxGemStars,
  onMaxGemStarsChange,
}: ExploreThresholdsProps) {
  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[var(--radius-md)] px-4 py-2.5 text-[12.5px]"
      style={{ background: "var(--surface-subtle)" }}
    >
      <ThresholdField
        locale={locale}
        field="windowDays"
        label={t(locale, "explore.threshold.window")}
        value={windowDays}
        onCommit={onWindowDaysChange}
        widthClass="!w-16"
      >
        {t(locale, "explore.threshold.daysUnit")}
      </ThresholdField>
      <ThresholdField
        locale={locale}
        field="minTastemakers"
        label={t(locale, "explore.threshold.minTastemakers")}
        value={minTastemakers}
        onCommit={onMinTastemakersChange}
        widthClass="!w-14"
      >
        {t(locale, "explore.threshold.peopleUnit")}
      </ThresholdField>
      <ThresholdField
        locale={locale}
        field="maxGemStars"
        label={t(locale, "explore.threshold.maxGemStars")}
        value={maxGemStars}
        onCommit={onMaxGemStarsChange}
        // Steps count from the minimum, so 100 would never reach a round number.
        step={50}
        widthClass="!w-24"
      >
        <Star size={12} weight="regular" style={{ color: "var(--ink-muted)" }} />
      </ThresholdField>
    </div>
  );
}
