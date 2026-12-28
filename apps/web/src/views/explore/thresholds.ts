import type { ExploreSettings } from "./types";

export type ThresholdKey = "windowDays" | "minTastemakers" | "maxGemStars";

export const THRESHOLD_LIMITS: Record<ThresholdKey, { min: number; max: number }> = {
  windowDays: { min: 1, max: 180 },
  minTastemakers: { min: 2, max: 20 },
  maxGemStars: { min: 50, max: 50_000 },
};

/** What a fresh start uses; the star ceiling comes from the user's own configuration. */
export const DEFAULT_EXPLORE_FILTERS = {
  sinceDays: 90,
  windowDays: 14,
  minTastemakers: 2,
} satisfies Partial<ExploreSettings>;

/**
 * The number that was typed, or null when it is none or out of range. Only for a finished text:
 * "1" on the way to "15" must never be corrected.
 */
export function parseThreshold(key: ThresholdKey, text: string): number | null {
  // Full-width digits come from CJK keyboards.
  const digits = text.normalize("NFKC").trim();
  if (!/^\d+$/.test(digits)) return null;
  const value = Number(digits);
  const { min, max } = THRESHOLD_LIMITS[key];
  return value >= min && value <= max ? value : null;
}
