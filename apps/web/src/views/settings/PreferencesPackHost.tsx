import type { SupportedLocale } from "@asterism/core";
import { PreferencesPackModal, type PreferencesPackResult } from "../../components/PreferencesPackModal";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import { localDay } from "../../lib/dailyBriefStorage";
import { flushAutosave } from "../../store/backupRestoreFlow";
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
  return (
    <PreferencesPackModal
      open
      locale={locale}
      // Read on every render, so a change made in another window shows up at the next step.
      current={readPreferences(locale, appearance)}
      day={localDay()}
      onApply={(changes) => {
        const result = applyPreferences(changes, appearance, handlers);
        onApplied(result);
        return result;
      }}
      onReload={() => {
        // Changes of the last half second are still on their way to the storage.
        void flushAutosave()
          .catch(() => {})
          .then(() => window.location.reload());
      }}
      onClose={onClose}
    />
  );
}
