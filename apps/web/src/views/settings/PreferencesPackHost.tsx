import { useEffect, useState } from "react";
import type { SupportedLocale } from "@asterism/core";
import { PreferencesPackModal, type PreferencesPackResult } from "../../components/PreferencesPackModal";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import { subscribeCurationHabitTargets } from "../../lib/curationHabitStorage";
import { localDay } from "../../lib/dailyBriefStorage";
import { applyPreferences, readPreferences, type PreferenceHandlers } from "./preferencesPackAccess";

export interface PreferencesPackHostProps extends PreferenceHandlers {
  locale: SupportedLocale;
  appearance: AppearancePreferences;
  onApplied: (result: PreferencesPackResult) => void;
  onClose: () => void;
}

/** Gives the dialog the preferences in use and writes back what the reader applies. */
export function PreferencesPackHost({
  locale,
  appearance,
  onApplied,
  onClose,
  ...handlers
}: PreferencesPackHostProps) {
  // Refresh the current summary when the weekly goals change in this page or another tab. The
  // dialog keeps its own pending import state because it stays mounted at the same position.
  const [, setRevision] = useState(0);
  useEffect(
    () => subscribeCurationHabitTargets(() => setRevision((revision) => revision + 1)),
    [],
  );
  return (
    <PreferencesPackModal
      open
      locale={locale}
      // Read on every render, so a change made in another window shows up at the next step.
      current={readPreferences(locale, appearance, handlers.display)}
      day={localDay()}
      onApply={(changes) => {
        const result = applyPreferences(changes, appearance, handlers);
        onApplied(result);
        return result;
      }}
      onClose={onClose}
    />
  );
}
