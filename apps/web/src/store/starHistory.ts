import {
  DEFAULT_REPO_USAGE_STATUS,
  recordStarSnapshots,
  type AsterismState,
  type Repo,
  type StarHistoryMap,
} from "@asterism/core";

/** Repos with a stored star history: at most 500 x 30 points, about 420 KB of the saved state. */
export const MAX_STORED_HISTORY_REPOS = 500;

const keyOf = (fullName: string) => fullName.trim().toLowerCase();

/** The repos worth a history: saved or in use first, then those starred most recently. */
function activeRepoKeys(state: AsterismState): ReadonlySet<string> {
  const saved = new Set<string>();
  for (const decision of Object.values(state.decisions)) {
    if (decision.decision === "keep") saved.add(keyOf(decision.repo));
  }
  for (const [repo, status] of Object.entries(state.repoUsageStatus ?? {})) {
    if (status !== DEFAULT_REPO_USAGE_STATUS) saved.add(keyOf(repo));
  }
  const starredAt = new Map<string, string>();
  for (const event of state.events) {
    const key = keyOf(event.repo);
    if (event.starredAt > (starredAt.get(key) ?? "")) starredAt.set(key, event.starredAt);
  }
  const ranked = Object.keys(state.repos)
    .map((name) => {
      const key = keyOf(name);
      return { key, saved: saved.has(key) ? 1 : 0, at: starredAt.get(key) ?? "" };
    })
    .sort((a, b) => {
      if (a.saved !== b.saved) return b.saved - a.saved;
      if (a.at !== b.at) return a.at > b.at ? -1 : 1;
      return a.key < b.key ? -1 : 1;
    });
  return new Set(ranked.slice(0, MAX_STORED_HISTORY_REPOS).map(({ key }) => key));
}

/** Stores a history merged from several devices, cut to the repos that matter most here. */
export function replaceStarHistory(state: AsterismState, merged: StarHistoryMap): AsterismState {
  const starHistory = recordStarSnapshots(merged, {}, {
    keepKeys: activeRepoKeys(state),
    maxRepos: MAX_STORED_HISTORY_REPOS,
  });
  return { ...state, starHistory };
}

/**
 * Adds today's star count of every active repo in `synced` to the history. `synced` must hold
 * only repos GitHub returned in this sync: the rest of the catalog may be days old, and writing
 * it down as today's count would invent an observation.
 */
export function recordSyncedStars(
  state: AsterismState,
  synced: Record<string, Repo>,
  now?: number,
): AsterismState {
  const active = activeRepoKeys(state);
  const observed = Object.fromEntries(
    Object.entries(synced).filter(([, repo]) => active.has(keyOf(repo.fullName))),
  );
  const before = state.starHistory ?? {};
  const starHistory = recordStarSnapshots(before, observed, {
    now,
    keepKeys: active,
    maxRepos: MAX_STORED_HISTORY_REPOS,
  });
  return starHistory === before ? state : { ...state, starHistory };
}
