import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  applyAppearancePreferences,
  readAppearancePreferences,
  writeAppearancePreferences,
  type AppearancePreferences,
  type AppearanceTheme,
} from "../lib/appearancePreferences";

/** Owns the appearance preferences: read once, applied before paint, stored on every change. */
export function useAppearance(theme: AppearanceTheme) {
  const [appearance, setAppearance] = useState(() => readAppearancePreferences());
  // The accent differs per theme, so a theme switch applies it again.
  useLayoutEffect(() => {
    applyAppearancePreferences(appearance, undefined, theme);
  }, [appearance, theme]);
  const shown = useRef(appearance);
  const changeAppearance = useCallback((next: AppearancePreferences) => {
    setAppearance(next);
    writeAppearancePreferences(next, undefined, shown.current);
    shown.current = next;
  }, []);
  return [appearance, changeAppearance] as const;
}
