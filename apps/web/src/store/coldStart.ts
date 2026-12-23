import type { AsterismState, Tastemaker } from "@asterism/core";
import { loginKey } from "./demoCleanup";
import { buildStarterPackTastemakers, type StarterPack } from "./starterPacks";

/**
 * Cold-start planning helpers.
 *
 * These functions are pure so the UI can preview exactly what an import will
 * change before the user confirms it, and so the "never override manual data"
 * rules are unit-testable without touching the network.
 */

export interface ColdStartPlan {
  /** Tastemakers that will actually be added. */
  added: Tastemaker[];
  /** Logins already tracked by the user (weights stay untouched). */
  skippedExisting: string[];
  /** Logins the user explicitly excluded (they stay excluded). */
  skippedExcluded: string[];
}

/**
 * Decides which candidates may be added.
 *
 * Rules:
 * - A login already tracked by the user is skipped, so manually adjusted
 *   weights are never overwritten.
 * - A login the user excluded stays excluded and is not re-imported.
 * - In demo mode the snapshot tastemakers/exclusions are throwaway data, so
 *   they do not block the import (the demo snapshot is dropped anyway).
 */
export function planColdStartAdd(
  state: AsterismState,
  candidates: Tastemaker[],
): ColdStartPlan {
  const isDemo = state.config.mode === "demo";
  const existing = new Set(
    isDemo ? [] : state.config.tastemakers.map((tm) => loginKey(tm.login)),
  );
  const excluded = new Set(
    isDemo ? [] : Object.keys(state.config.excludedPeople ?? {}).map(loginKey),
  );

  const added: Tastemaker[] = [];
  const skippedExisting: string[] = [];
  const skippedExcluded: string[] = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const key = loginKey(candidate.login);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (excluded.has(key)) {
      skippedExcluded.push(candidate.login);
      continue;
    }
    if (existing.has(key)) {
      skippedExisting.push(candidate.login);
      continue;
    }
    added.push(candidate);
  }

  return { added, skippedExisting, skippedExcluded };
}

/** Plans a Starter Pack application against the current state. */
export function planStarterPack(
  state: AsterismState,
  pack: StarterPack,
  locale: string,
): ColdStartPlan {
  return planColdStartAdd(state, buildStarterPackTastemakers(pack, locale));
}

/** Plans a GitHub following import against the current state. */
export function planFollowingImport(
  state: AsterismState,
  logins: string[],
): ColdStartPlan {
  const candidates: Tastemaker[] = (logins ?? []).map((login) => ({
    login,
    note: "",
    weight: 1,
  }));
  return planColdStartAdd(state, candidates);
}

/** Total number of logins a plan will skip (already tracked or excluded). */
export function planSkippedCount(plan: ColdStartPlan): number {
  return plan.skippedExisting.length + plan.skippedExcluded.length;
}
