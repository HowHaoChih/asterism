import { useEffect, useMemo, useReducer, useRef } from "react";
import type { AsterismState } from "@asterism/core";
import {
  computeTasteSignal,
  resolveSharedTasteProfile,
  type ExploreSignalBaseParams,
  type SharedTasteProfile,
  type TasteDiffResult,
} from "./derive";

/** Saves come in runs, so the ranking waits for a pause before it learns from them. */
const DECISION_PAUSE_MS = 1000;
/** A busy page still gets its number within this time. */
const IDLE_TIMEOUT_MS = 1500;

/** Runs `task` when the browser is idle (or in the next task) and returns its cancel function. */
export function whenIdle(task: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(task, 0);
  return () => window.clearTimeout(id);
}

type TasteInputs = Pick<
  ExploreSignalBaseParams,
  "state" | "analysis" | "settings" | "anchorDate" | "sinceIso"
>;

export interface TasteSignalParams extends TasteInputs {
  /** False until the saved state has been read. */
  ready: boolean;
  decisions: AsterismState["decisions"];
  profileCache: { current: SharedTasteProfile | null };
  /** The view on screen needs the result in this very render (For You, People). */
  needed: boolean;
  /** For You is on screen: its list holds still while the reader decides. */
  forYouOpen: boolean;
}

/**
 * The For You ranking, computed once for every tab. It is ready before anybody opens the tab,
 * and moving between tabs never recomputes it, so its count cannot change on the way.
 *
 * Returns null until the first result; after that the last result stays while a newer one waits
 * for an idle moment.
 */
export function useTasteSignal({
  ready,
  state,
  analysis,
  settings,
  anchorDate,
  sinceIso,
  decisions,
  profileCache,
  needed,
  forYouOpen,
}: TasteSignalParams): TasteDiffResult | null {
  const inputs = useMemo<TasteInputs>(
    () => ({ state, analysis, settings, anchorDate, sinceIso }),
    // Only what the ranking reads: any other store write keeps the result.
    [analysis, anchorDate, sinceIso, state.events, state.repos, state.config, state.tasteMemory],
  );
  const kept = useMemo(
    () =>
      Object.values(decisions)
        .filter((decision) => decision.decision === "keep")
        .map((decision) => decision.repo)
        .sort()
        .join("\n"),
    [decisions],
  );
  const cache = useRef<{ inputs: TasteInputs; kept: string; result: TasteDiffResult | null } | null>(
    null,
  );
  const [, showResult] = useReducer((count: number) => count + 1, 0);

  const compute = () => {
    const shared = resolveSharedTasteProfile(profileCache, { state, analysis, decisions });
    const { tasteDiff } = computeTasteSignal(
      { ...inputs, decisions, profile: shared.profile, profileVersion: shared.version },
      true,
    );
    cache.current = { inputs, kept, result: tasteDiff };
  };
  if (ready && needed && cache.current?.inputs !== inputs) compute();

  const computeRef = useRef(compute);
  computeRef.current = compute;
  useEffect(() => {
    if (!ready) return;
    const current = cache.current;
    const stale = current?.inputs !== inputs;
    if (!stale && current.kept === kept) return;
    if (!stale && forYouOpen) {
      // Accepted without a new ranking: leaving the tab must not change its count either.
      current.kept = kept;
      return;
    }
    const run = () => {
      computeRef.current();
      showResult();
    };
    if (stale) return whenIdle(run);
    let cancelIdle: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      cancelIdle = whenIdle(run);
    }, DECISION_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      cancelIdle?.();
    };
  }, [ready, inputs, kept, forYouOpen]);

  return cache.current?.result ?? null;
}
