/**
 * Connects the Preferences Pack with the places that keep each preference. Everything goes through
 * the helpers of those features, which validate on their own; no storage key is named here.
 */
import {
  normalizePreferenceSnapshot,
  PREFERENCE_KEYS,
  type PreferenceSnapshot,
  type SupportedLocale,
} from "@asterism/core";
import { readListDensity } from "../../components/ListDensityToggle";
import type { PreferencesPackResult } from "../../components/PreferencesPackModal";
import { readAppearancePreferences, type AppearancePreferences } from "../../lib/appearancePreferences";
import { readCurationHabitTargets, writeCurationHabitTargets } from "../../lib/curationHabitStorage";
import { getOnboardingSnapshot, readOnboardingState, updateOnboarding } from "../../lib/onboarding";
import { readThemePreference } from "../../lib/themePreference";
import { readStoredUiLanguage } from "../../store/uiLanguageStorage";
import type { DisplayPreferences } from "./types";

export interface PreferenceHandlers {
  onSetUiLanguage: (lang: SupportedLocale) => void;
  onAppearanceChange: (next: AppearancePreferences) => void;
  display: DisplayPreferences;
}

function snapshot(
  locale: SupportedLocale | null,
  appearance: AppearancePreferences,
  { theme, density }: Pick<DisplayPreferences, "theme" | "density">,
  checklist: { collapsed: boolean; dismissed: boolean } | null,
): PreferenceSnapshot {
  const goals = readCurationHabitTargets();
  return normalizePreferenceSnapshot({
    "general.language": locale,
    "appearance.theme": theme,
    "appearance.accent": appearance.accent,
    "appearance.readingSize": appearance.fontScale,
    "appearance.motion": appearance.motion,
    "lists.density": density,
    "goals.newStars": goals.newStars,
    "goals.notesWritten": goals.notesWritten,
    "goals.queueReviews": goals.queueReviews,
    "checklist.collapsed": checklist?.collapsed,
    "checklist.dismissed": checklist?.dismissed,
  });
}

/** What the reader sees now. A checklist nobody has used yet is not set. */
export function readPreferences(
  locale: SupportedLocale,
  appearance: AppearancePreferences,
  display: Pick<DisplayPreferences, "theme" | "density">,
): PreferenceSnapshot {
  return snapshot(locale, appearance, display, getOnboardingSnapshot());
}

/**
 * Applies the given preferences, on screen at once and in the storage, then reads the storage back:
 * the helpers do not report a failure.
 */
export function applyPreferences(
  changes: PreferenceSnapshot,
  appearance: AppearancePreferences,
  { onSetUiLanguage, onAppearanceChange, display }: PreferenceHandlers,
): PreferencesPackResult {
  // Undefined for a preference that stays as it is.
  const next = normalizePreferenceSnapshot(changes);
  const wanted = PREFERENCE_KEYS.filter((key) => next[key] !== undefined);
  const wants = (group: string) => wanted.some((key) => key.startsWith(`${group}.`));

  const theme = next["appearance.theme"];
  if (theme !== undefined) display.onThemeChange(theme);
  const accent = next["appearance.accent"] ?? appearance.accent;
  const fontScale = next["appearance.readingSize"] ?? appearance.fontScale;
  const motion = next["appearance.motion"] ?? appearance.motion;
  if (accent !== appearance.accent || fontScale !== appearance.fontScale || motion !== appearance.motion) {
    onAppearanceChange({ accent, fontScale, motion });
  }
  const density = next["lists.density"];
  if (density !== undefined) display.onDensityChange(density);
  if (wants("goals")) {
    const goals = readCurationHabitTargets();
    writeCurationHabitTargets({
      newStars: next["goals.newStars"] ?? goals.newStars,
      notesWritten: next["goals.notesWritten"] ?? goals.notesWritten,
      queueReviews: next["goals.queueReviews"] ?? goals.queueReviews,
    });
  }
  if (wants("checklist")) {
    updateOnboarding((state) => ({
      ...state,
      collapsed: next["checklist.collapsed"] ?? state.collapsed,
      dismissed: next["checklist.dismissed"] ?? state.dismissed,
    }));
  }
  // Last, because it can load a dictionary and shows its own message.
  const language = next["general.language"];
  if (language !== undefined) onSetUiLanguage(language);

  const stored = snapshot(
    readStoredUiLanguage(),
    readAppearancePreferences(),
    { theme: readThemePreference(), density: readListDensity() },
    readOnboardingState(),
  );
  const saved = wanted.filter((key) => stored[key] === next[key]);
  return { saved, failed: wanted.filter((key) => !saved.includes(key)) };
}
