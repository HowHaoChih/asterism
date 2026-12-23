import { useMemo } from "react";
import {
  createCuratorPreviewLookup,
  type CuratorPreviewLookup,
  type CuratorPreviewState,
} from "../lib/curatorPreview";
import { useStableCallback } from "./useStableCallback";

/**
 * Curator previews of the current state. The function never changes, so a decision does not
 * re-render the memoised rows that hold it.
 */
export function useCuratorPreview(
  { events, repos, decisions, config }: CuratorPreviewState,
  now: Date,
): CuratorPreviewLookup {
  const lookup = useMemo(
    () => createCuratorPreviewLookup({ events, repos, decisions, config }, now),
    [events, repos, decisions, config, now],
  );
  return useStableCallback(lookup);
}
