import { Star } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";

export interface ExploreThresholdsProps {
  locale: SupportedLocale;
  windowDays: number;
  onWindowDaysChange: (days: number) => void;
  minTastemakers: number;
  onMinTastemakersChange: (count: number) => void;
  maxGemStars: number;
  onMaxGemStarsChange: (stars: number) => void;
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
      <label className="flex items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
        {t(locale, "explore.threshold.window")}
        <input
          type="number"
          min={1}
          max={180}
          value={windowDays}
          onChange={(e) => onWindowDaysChange(Math.max(1, Number(e.target.value) || 14))}
          className="field-input tabular !w-16 py-1 px-2 text-center text-[12.5px]"
        />
        {t(locale, "explore.threshold.daysUnit")}
      </label>
      <label className="flex items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
        {t(locale, "explore.threshold.minTastemakers")}
        <input
          type="number"
          min={2}
          max={20}
          value={minTastemakers}
          onChange={(e) => onMinTastemakersChange(Math.max(2, Number(e.target.value) || 2))}
          className="field-input tabular !w-14 py-1 px-2 text-center text-[12.5px]"
        />
        {t(locale, "explore.threshold.peopleUnit")}
      </label>
      <label className="flex items-center gap-2" style={{ color: "var(--ink-secondary)" }}>
        {t(locale, "explore.threshold.maxGemStars")}
        <input
          type="number"
          min={50}
          max={50000}
          step={100}
          value={maxGemStars}
          onChange={(e) => onMaxGemStarsChange(Math.max(50, Number(e.target.value) || 1000))}
          className="field-input tabular !w-24 py-1 px-2 text-center text-[12.5px]"
        />
        <Star size={12} weight="regular" style={{ color: "var(--ink-muted)" }} />
      </label>
    </div>
  );
}
