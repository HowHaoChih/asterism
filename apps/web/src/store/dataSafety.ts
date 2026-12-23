import {
  demoDecisionKey,
  demoEventKey,
  demoRepoKey,
  getDemoFingerprint,
  type AsterismState,
  type Decision,
} from "@asterism/core";

/**
 * helpers that decide how much *real* user data a destructive
 * action would remove.
 *
 * The demo snapshot is a shipped fixture, so "real data" means every row that
 * the demo fingerprint does not cover: extra star events, extra repos, and any
 * decision the user made (or annotated) themselves.
 */

/** Counts of the real (non-demo) data a reset would remove. */
export interface RealDataCounts {
  /** Star events that are not part of the demo snapshot. */
  events: number;
  /** Repos that are not part of the demo snapshot. */
  repos: number;
  /** Decisions the user made themselves (the demo seed decision is excluded). */
  decisions: number;
  /** Decisions that carry a user-written note. */
  notes: number;
  /** Sum of all counted rows. */
  total: number;
}

/** Same key shape the demo fingerprint uses for the seeded decision. */
function decisionSeedKey(repo: string, decision: Decision): string {
  return demoDecisionKey(
    decision.repo ?? repo,
    decision.decidedAt,
    decision.decision,
    decision.reason,
    decision.note,
    decision.tags,
    decision.actionId,
    decision.reasonCode,
  );
}

/**
 * Counts the real user data in a state.
 *
 * Demo snapshot rows (events, repos, the seeded decision) are never counted:
 * they are fixture data and are restored by the demo snapshot itself.
 */
export function countRealData(state: AsterismState): RealDataCounts {
  const fingerprint = getDemoFingerprint();
  let events = 0;
  for (const ev of state.events ?? []) {
    if (!fingerprint.eventKeys.has(demoEventKey(ev.login, ev.repo, ev.starredAt))) events++;
  }
  let repos = 0;
  for (const name of Object.keys(state.repos ?? {})) {
    if (!fingerprint.repoKeys.has(demoRepoKey(name))) repos++;
  }
  let decisions = 0;
  let notes = 0;
  for (const [repo, decision] of Object.entries(state.decisions ?? {})) {
    if (fingerprint.seedDecisionKeys.has(decisionSeedKey(repo, decision))) continue;
    decisions++;
    if ((decision.note ?? "").trim()) notes++;
  }
  // Annotations kept after an undo are user data too : a tag-only or
  // note-only undecided record must still force the destructive confirmation.
  for (const [repo, annotation] of Object.entries(state.decisionAnnotations ?? {})) {
    if (state.decisions?.[repo]) continue;
    const hasNote = Boolean((annotation.note ?? "").trim());
    const hasTags = Boolean((annotation.tags ?? []).some((tag) => tag.trim()));
    if (hasNote || hasTags) notes++;
  }
  return { events, repos, decisions, notes, total: events + repos + decisions + notes };
}

/** What a "restore demo snapshot" would do to the current state. */
export interface ResetToDemoPlan {
  /** True when the action destroys real data and therefore needs a confirmation. */
  needsConfirmation: boolean;
  /** How much real data would be removed. */
  counts: RealDataCounts;
}

/**
 * Decides whether resetting to the demo snapshot needs an explicit confirmation.
 *
 * A live mode state always needs one (it switches the user back to fixture
 * data), and any state that carries real rows needs one as well.
 */
export function planResetToDemo(state: AsterismState): ResetToDemoPlan {
  const counts = countRealData(state);
  const hasCurated =
    (state.starCollections ?? []).length > 0 ||
    (state.savedViews ?? []).length > 0 ||
    (state.curationRules ?? []).length > 0 ||
    Object.keys(state.repoUsageStatus ?? {}).length > 0;
  const needsConfirmation = state.config.mode === "live" || counts.total > 0 || hasCurated;
  return { needsConfirmation, counts };
}
