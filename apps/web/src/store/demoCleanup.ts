import {
  demoDecisionKey,
  demoEventKey,
  demoRepoKey,
  demoSuggestionKey,
  demoTastemakerKey,
  getDemoFingerprint,
  type AsterismState,
  type Decision,
  type Repo,
  type StarEvent,
} from "@asterism/core";

export interface DemoCleanupOptions {
  /** Keep the demo tastemakers instead of dropping the ones without real events. */
  keepDemoTastemakers?: boolean;
}

interface DemoAwareState extends AsterismState {
  newRepoKeys?: string[];
  newSignalRepos?: string[];
  demoSeed?: boolean;
}

export function loginKey(login: string): string {
  return login.trim().toLowerCase();
}

/**
 * True when the login is the built-in demo account.
 *
 * The demo account name is only a *placeholder* while the state still carries
 * the demo seed; in a live state a user may legitimately own that login, so the
 * name alone must never be used to decide that data is demo data.
 */
export function isDemoAccountLogin(login: string | undefined | null): boolean {
  if (!login) return false;
  return loginKey(login) === loginKey(getDemoFingerprint().me);
}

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

export function isDemoSeedState(state: AsterismState): boolean {
  const raw = state as DemoAwareState;
  if (typeof raw.demoSeed === "boolean") return raw.demoSeed;
  return state.config.mode === "demo";
}

/**
 * True while the state still is the built-in demo session (demo seed + demo
 * mode).
 *
 * Only inside the demo session may the demo account name be treated as a
 * placeholder: a live state may legitimately belong to a user whose GitHub
 * login is the demo account name, so the login name alone is never a demo
 * marker (same rule as isPureDemoState / hasDemoResidue).
 */
export function isDemoSession(state: AsterismState): boolean {
  return state.config.mode === "demo" && isDemoSeedState(state);
}

/**
 * Resolves the login a live transition may keep.
 *
 * The demo placeholder is dropped only inside the demo session. A live user's
 * own login is never cleared, not even when it equals the demo account name.
 */
export function resolveLiveLogin(state: AsterismState, login: string | undefined | null): string {
  if (!login) return "";
  if (isDemoSession(state) && isDemoAccountLogin(login)) return "";
  return login;
}

/**
 * A state is a clearly pure demo state only when:
 * - it is still marked as seeded demo data,
 * - it has no real sync record (no event/repo outside the demo snapshot, no
 *   user orgs, no real lastSyncedAt), and
 * - it still contains the complete demo event snapshot rather than a subset
 *   that a real user could have synced by coincidence.
 *
 * Everything else is treated as a legacy mixed state where anything that might
 * be user data is kept.
 */
function isPureDemoState(state: AsterismState): boolean {
  if (!isDemoSeedState(state)) return false;
  const fingerprint = getDemoFingerprint();
  // In live mode a login equal to the demo account name is not proof that the
  // data is the demo snapshot; treat it as mixed unless mode is explicitly demo.
  if (
    state.config.mode !== "demo" &&
    loginKey(state.config.me) === loginKey(fingerprint.me)
  ) {
    return false;
  }

  if (
    state.config.lastSyncedAt &&
    state.config.lastSyncedAt !== fingerprint.lastSyncedAt
  ) {
    return false;
  }
  if (Object.keys(state.userOrgs ?? {}).length > 0) return false;

  let hasRealEvent = false;
  const seenDemoEventKeys = new Set<string>();
  for (const ev of state.events ?? []) {
    const key = demoEventKey(ev.login, ev.repo, ev.starredAt);
    if (!fingerprint.eventKeys.has(key)) {
      hasRealEvent = true;
      break;
    }
    seenDemoEventKeys.add(key);
  }
  if (hasRealEvent) return false;
  if (seenDemoEventKeys.size !== fingerprint.eventKeys.size) return false;

  for (const name of Object.keys(state.repos ?? {})) {
    if (!fingerprint.repoKeys.has(demoRepoKey(name))) return false;
  }

  return true;
}

/**
 * True when the state still carries rows that only the built-in demo snapshot
 * could have produced.
 *
 * The markers are deliberately unambiguous: demo mode, the seeded demo
 * decision, demo tastemakers (login + note + weight) and demo suggestions. A
 * login equal to the demo account name is NOT a marker because a real GitHub
 * user could have that login, and matching a demo event is not a marker because
 * the same star event is reproducible through the real GitHub API.
 */
export function hasDemoResidue(state: AsterismState): boolean {
  const fingerprint = getDemoFingerprint();
  if (state.config.mode === "demo") return true;
  for (const [repo, decision] of Object.entries(state.decisions ?? {})) {
    if (fingerprint.seedDecisionKeys.has(decisionSeedKey(repo, decision))) {
      return true;
    }
  }
  if (
    (state.config.tastemakers ?? []).some((tm) =>
      fingerprint.tastemakerKeys.has(demoTastemakerKey(tm.login, tm.note, tm.weight)),
    )
  ) {
    return true;
  }
  if (
    (state.suggestions ?? []).some((s) =>
      fingerprint.suggestionKeys.has(demoSuggestionKey(s.login, s.shared)),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Events that must not contribute to the `since` cursor of the first real sync.
 * Kept demo snapshot events are older rows from the snapshot and must not make
 * GitHub return only a truncated slice of a user's real stars.
 */
export function filterDemoEventsForSync(events: StarEvent[]): StarEvent[] {
  const fingerprint = getDemoFingerprint();
  return events.filter(
    (ev) => !fingerprint.eventKeys.has(demoEventKey(ev.login, ev.repo, ev.starredAt)),
  );
}

/**
 * Removes demo-only rows from a state without ever deleting data that could be
 * the user's own. In legacy mixed states demo tastemakers and their events are
 * intentionally left in place; they can be removed by the user later, whereas
 * deleted real data cannot be recovered.
 */
export function clearDemoDataForLive(
  state: AsterismState,
  opts: DemoCleanupOptions = {},
): AsterismState {
  const fingerprint = getDemoFingerprint();
  const demoAware = state as DemoAwareState;
  const pureDemo = isPureDemoState(state);
  const keepDemoTastemakers = opts.keepDemoTastemakers === true;

  // 1. Tastemakers: only a clearly pure demo state removes the demo entries.
  //    The user may have re-added the same person with the same note/weight in
  //    a legacy mixed state, so those entries are never dropped there.
  const removedTastemakerLogins = new Set<string>();
  const tastemakers = (state.config.tastemakers ?? []).filter((tm) => {
    if (!pureDemo || keepDemoTastemakers) return true;
    const isDemo = fingerprint.tastemakerKeys.has(
      demoTastemakerKey(tm.login, tm.note, tm.weight),
    );
    if (!isDemo) return true;
    removedTastemakerLogins.add(loginKey(tm.login));
    return false;
  });

  // 2. Events: a demo-identical event is removed only when its tastemaker is
  //    being removed (or it is the demo account's own event in a pure demo
  //    state). If the tastemaker stays, its events stay too.
  const events = (state.events ?? []).filter((ev) => {
    if (!fingerprint.eventKeys.has(demoEventKey(ev.login, ev.repo, ev.starredAt))) {
      return true;
    }
    if (!pureDemo) return true;
    const login = loginKey(ev.login);
    if (login === loginKey(fingerprint.me)) return false;
    return !removedTastemakerLogins.has(login);
  });
  // 3. Decisions: only a decision completely identical to the shipped seed
  //    decision is removed. Any difference in reason, note, tags, decidedAt,
  //    status or actionId means it is user data.
  const decisions: Record<string, Decision> = {};
  for (const [repo, decision] of Object.entries(state.decisions ?? {})) {
    if (fingerprint.seedDecisionKeys.has(decisionSeedKey(repo, decision))) continue;
    decisions[repo] = decision;
  }

  // 4. Repos: only pure demo states drop unreferenced demo repos. In mixed
  //    states the repo catalog is kept as-is to avoid dropping metadata the
  //    user may have collected.
  const referenced = new Set<string>();
  for (const ev of events) referenced.add(demoRepoKey(ev.repo));
  for (const repo of Object.keys(decisions)) referenced.add(demoRepoKey(repo));
  const repos: Record<string, Repo> = {};
  for (const [name, repo] of Object.entries(state.repos ?? {})) {
    const key = demoRepoKey(name);
    if (pureDemo && fingerprint.repoKeys.has(key) && !referenced.has(key)) continue;
    repos[name] = repo;
  }

  // 5. Suggestions: only the exact demo snapshot suggestions go.
  const suggestions = (state.suggestions ?? []).filter(
    (s) => !fingerprint.suggestionKeys.has(demoSuggestionKey(s.login, s.shared)),
  );

  // 6. Trending: never filter a real trending list with the demo repo names.
  //    Clear it only when the whole list is exactly the shipped demo seed.
  const trendingRepoNames = state.trending?.repoNames ?? [];
  const trendingKeys = new Set(trendingRepoNames.map(demoRepoKey));
  const isDemoTrending =
    state.trending?.updatedAt === fingerprint.trendingUpdatedAt &&
    trendingRepoNames.length === fingerprint.trendingRepoKeys.size &&
    trendingKeys.size === fingerprint.trendingRepoKeys.size &&
    [...trendingKeys].every((key) => fingerprint.trendingRepoKeys.has(key));
  const trending = isDemoTrending
    ? { repoNames: [], updatedAt: null }
    : {
        repoNames: [...trendingRepoNames],
        updatedAt: state.trending?.updatedAt ?? null,
      };

  // 7. Summaries / briefs of the repos that were actually removed.
  const removedRepos = new Set(
    Object.keys(state.repos ?? {})
      .filter((name) => !(name in repos))
      .map(demoRepoKey),
  );
  const pruneMap = <T,>(map: Record<string, T> | undefined): Record<string, T> | undefined => {
    if (!map) return map;
    if (removedRepos.size === 0) return map;
    const out: Record<string, T> = {};
    for (const [key, value] of Object.entries(map)) {
      if (removedRepos.has(demoRepoKey(key))) continue;
      out[key] = value;
    }
    return out;
  };

  // 8. NEW markers: keep only the ones that still point at a surviving repo.
  const newRepoKeys = (demoAware.newRepoKeys ?? []).filter((key) => key in repos);
  const newSignalRepos = (demoAware.newSignalRepos ?? []).filter((key) => key in repos);

  const lastSyncedAt =
    state.config.lastSyncedAt === fingerprint.lastSyncedAt
      ? null
      : (state.config.lastSyncedAt ?? null);

  // Leaving the demo session also drops the demo account placeholder login.
  // Only the demo session may clear it: a live user's own login is kept even
  // when it equals the demo account name.
  const me = isDemoSession(state) && isDemoAccountLogin(state.config.me) ? "" : state.config.me;

  return {
    ...state,
    demoSeed: false,
    config: {
      ...state.config,
      mode: "live",
      me,
      tastemakers,
      lastSyncedAt,
    },
    repos,
    events,
    decisions,
    suggestions,
    trending,
    summariesByLang: pruneMap(state.summariesByLang),
    briefsByLang: pruneMap(state.briefsByLang),
    summaries: pruneMap(state.summaries),
    briefs: pruneMap(state.briefs),
    newRepoKeys,
    newSignalRepos,
    syncDiffSummary: null,
  } as AsterismState;
}
