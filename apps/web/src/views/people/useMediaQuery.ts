import { useEffect, useState } from "react";

const read = (query: string) => window.matchMedia?.(query)?.matches ?? false;

/** A phone held in the hand: a finger, and a narrow window. */
export const PHONE_QUERY = "(hover: none) and (max-width: 639.98px)";

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => read(query));
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener?.("change", onChange);
    return () => list.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}
