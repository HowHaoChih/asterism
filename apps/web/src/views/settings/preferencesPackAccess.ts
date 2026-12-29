/**
 * Connects the Preferences Pack with the places that keep each preference. Everything goes through
 * the helpers of those features, which validate on their own; no storage key is named here.
 */
import {
  normalizePreferenceSnapshot,
  PREFERENCE_KEYS,
  type PreferenceKey,
  type PreferenceSnapshot,
  type SupportedLocale,
} from "@asterism/core";
import { readListDensity } from "../../components/ListDensityToggle";
import type { PreferencesPackResult } from "../../components/PreferencesPackModal";
import { readAppearancePreferences, type AppearancePreferences } from "../../lib/appearancePreferences";
import { readCurationHabitTargets, writeCurationHabitTargets } from "../../lib/curationHabitStorage";
import { getOnboardingSnapshot, readOnboardingState, updateOnboarding } from "../../lib/onboarding";
import { noteSyncedPreference, observedStorage, refusedPreference, writeAsSync } from "../../lib/preferenceWrites";
import { readThemePreference } from "../../lib/themePreference";
import type { GistPreferenceAccess } from "../../store/gistStudio";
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
  goals = readCurationHabitTargets(),
): PreferenceSnapshot {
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

type PreferenceStore = "language" | "theme" | "appearance" | "density" | "goals" | "checklist";
const storeOf = (key: PreferenceKey): PreferenceStore =>
  key === "general.language" ? "language" : key === "appearance.theme" ? "theme" :
  key === "lists.density" ? "density" : key.startsWith("goals.") ? "goals" :
  key.startsWith("checklist.") ? "checklist" : "appearance";

/** What the storage holds, and what it did not let us read: the helpers answer with a default then. */
function readStored(): { values: PreferenceSnapshot; unread: Set<PreferenceKey>; checklistUsed: boolean } {
  const blocked = new Set<PreferenceStore>();
  let checklistUsed = false;
  const from = (store: PreferenceStore) => observedStorage((raw) => {
    if (raw === undefined) blocked.add(store);
    else if (store === "checklist") checklistUsed = raw !== null;
  });
  const values = snapshot(
    readStoredUiLanguage(from("language")),
    readAppearancePreferences(from("appearance")),
    { theme: readThemePreference(from("theme")), density: readListDensity(from("density")) },
    readOnboardingState(from("checklist")),
    readCurationHabitTargets(from("goals")),
  );
  return { values, unread: new Set(PREFERENCE_KEYS.filter((key) => blocked.has(storeOf(key)))), checklistUsed };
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
  const kept = readAppearancePreferences();
  // Also when the screen shows it already, but the storage refused it before.
  const again = (next["appearance.accent"] ?? kept.accent) !== kept.accent ||
    (next["appearance.readingSize"] ?? kept.fontScale) !== kept.fontScale ||
    (next["appearance.motion"] ?? kept.motion) !== kept.motion;
  if (again || accent !== appearance.accent || fontScale !== appearance.fontScale || motion !== appearance.motion) {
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

  const stored = readStored();
  const saved = wanted.filter((key) => !stored.unread.has(key) && stored.values[key] === next[key]);
  const unread = wanted.filter((key) => stored.unread.has(key));
  return {
    saved,
    failed: wanted.filter((key) => !saved.includes(key)),
    ...(unread.length > 0 && { unread }),
  };
}

/**
 * The preferences as a sync has to see them. A value the browser refused holds on screen until the
 * next start and is then gone, so what counts is the storage, also when another tab wrote it; an edit
 * of the reader that was refused still counts as one until another tab has stored something newer.
 */
export function syncedPreferences(
  latest: () => PreferenceHandlers & { locale: SupportedLocale; appearance: AppearancePreferences },
): GistPreferenceAccess {
  const look = () => {
    const { locale, appearance, display } = latest();
    const shown = readPreferences(locale, appearance, display);
    const { values, unread, checklistUsed } = readStored();
    const local: Record<string, unknown> = {};
    const differ: PreferenceKey[] = [];
    const unsaved: PreferenceKey[] = [];
    for (const key of PREFERENCE_KEYS) {
      if (unread.has(key)) continue;
      const screen = shown[key];
      const store = storeOf(key);
      const refused = refusedPreference(key, screen, values[key]);
      const bySync = refused === "sync";
      const edited = refused === "edit";
      if (store === "checklist" && !checklistUsed) delete values[key];
      const stored = values[key];
      // Never chosen: the app follows its defaults.
      if (screen === stored || (stored === undefined && !bySync && !edited)) {
        local[key] = screen;
        continue;
      }
      local[key] = edited ? screen : stored;
      // A new language is stored first and shown when its dictionary is there.
      if (store !== "language" || edited || bySync) differ.push(key);
      if (edited) unsaved.push(key);
    }
    return { local: normalizePreferenceSnapshot(local), stored: values, differ, unsaved, unread: [...unread] };
  };
  return {
    read: () => look().local,
    unsettled: look,
    apply: (changes) => {
      const { local, unsaved } = look();
      const { appearance, ...handlers } = latest();
      const result = writeAsSync(() => applyPreferences(changes, appearance, handlers));
      const refused: PreferenceSnapshot = {};
      for (const key of result.saved) noteSyncedPreference(key, null);
      for (const key of result.failed) {
        if (unsaved.includes(key) && changes[key] === local[key]) continue;
        noteSyncedPreference(key, { value: changes[key] });
        Object.assign(refused, { [key]: changes[key] });
      }
      return { ...result, refused };
    },
  };
}
