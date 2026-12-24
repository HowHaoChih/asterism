import type { SupportedLocale } from "@asterism/core";
import { isApplePlatform } from "./CommandPalette";
import { KeyboardShortcutsStudioModal } from "./KeyboardShortcutsStudioModal";

export interface KeyboardShortcutsStudioHostProps {
  locale: SupportedLocale;
  onClose: () => void;
}

/** Opens the studio with the keys the app listens to on this device. */
export function KeyboardShortcutsStudioHost({ locale, onClose }: KeyboardShortcutsStudioHostProps) {
  return (
    <KeyboardShortcutsStudioModal
      open
      locale={locale}
      platform={isApplePlatform() ? "mac" : "other"}
      onClose={onClose}
    />
  );
}
