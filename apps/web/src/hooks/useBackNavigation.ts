import { useEffect, useRef } from "react";
import { connectBackHistory, registerBackLayer, type BackLayerTier } from "../lib/backNavigation";

/** Holds a place on the back stack while `active`; `onBack` must undo whatever made it active. */
export function useBackLayer(active: boolean, onBack: () => void, tier?: BackLayerTier): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    if (!active) return;
    return registerBackLayer(() => onBackRef.current(), tier);
  }, [active, tier]);
}

/** Connects the back stack to the browser history. Used once, by the app shell. */
export function useBackHistory(): void {
  useEffect(() => connectBackHistory(window), []);
}
