import {
  applyUsersMetadata,
  discoverPeople,
  type AsterismState,
  type DiscoveryBudget,
  type DiscoveryProgress,
  type DiscoverPeopleResult,
  type GitHubClient,
  type LibraryHydration,
  type SupportedLocale,
} from "@asterism/core";
import { isDemoSeedState, resolveLiveLogin } from "./demoCleanup";
import { t } from "../i18n";
import { translateCode } from "../i18n/coreErrors";
import {
  addTastemakerState,
  applyAutoFollowingImport,
  applySyncResult,
  clearDemoDataIfSeeded,
  dismissSuggestionState,
  isValidGithubLogin,
  MAX_AUTO_FOLLOWING_IMPORT,
  type AddTastemakerResult,
} from "./stateTransitions";

export const IDLE_DISCOVERY_PROGRESS: DiscoveryProgress = {
  phase: "idle",
  completed: 0,
  total: 0,
  candidatesFound: 0,
  requests: 0,
  cacheHits: 0,
  remaining: null,
  degraded: false,
  message: "",
};

/**
 * Resolves effective GitHub handle for live discovery, ensuring the built-in
 * demo placeholder handle is never queried against github.com.
 */
export function resolveDiscoveryMe(state: AsterismState): string {
  const me = state.config.me.trim();
  return resolveLiveLogin(state, me);
}

export function hasDiscoverySeeds(state: AsterismState): boolean {
  const me = resolveDiscoveryMe(state);
  if (me) return true;
  if (state.config.tastemakers.length > 0) return true;
  return Object.values(state.decisions).some((d) => d.decision === "keep");
}

/**
 * Pulls the user's GitHub following before a star sync so newly followed accounts
 * are synced in the same run. Best effort: any failure (quota, network, unknown
 * account) yields an empty list and the sync carries on.
 */
export async function fetchAutoFollowing(client: GitHubClient, me: string): Promise<string[]> {
  if (!isValidGithubLogin(me)) return [];
  try {
    const logins = await client.fetchFollowing(me, 1);
    return logins.slice(0, MAX_AUTO_FOLLOWING_IMPORT);
  } catch {
    return [];
  }
}

/**
 * The accounts one sync run should cover. When the import applies to a demo
 * session, the sample accounts are left out so demo data never mixes into it.
 */
export function resolveSyncTastemakers(
  latest: AsterismState,
  me: string,
  following: string[],
  override?: AsterismState["config"]["tastemakers"],
): AsterismState["config"]["tastemakers"] {
  const realAccount = isValidGithubLogin(me);
  const base = realAccount && isDemoSeedState(latest) ? clearDemoDataIfSeeded(latest) : latest;
  const tracked = override ?? base.config.tastemakers;
  return applyAutoFollowingImport(
    { ...base, config: { ...base.config, tastemakers: tracked } },
    me,
    following,
  ).config.tastemakers;
}

/**
 * Applies a sync result together with the following import that fed it, and the profile
 * metadata (avatar, display name, bio) when the sync hydrated it.
 */
export function applySyncWithFollowing(
  latest: AsterismState,
  me: string,
  following: string[],
  result: Parameters<typeof applySyncResult>[1] & { hydration?: LibraryHydration },
): AsterismState {
  // Re-planned against the latest state: a removal made mid-sync still wins.
  const base =
    following.length > 0
      ? applyAutoFollowingImport(clearDemoDataIfSeeded(latest), me, following)
      : latest;
  const next = applySyncResult(base, result);
  const users = result.hydration?.users?.users;
  if (!users || Object.keys(users).length === 0) return next;
  return {
    ...next,
    config: { ...next.config, tastemakers: applyUsersMetadata(next.config.tastemakers, users) },
  };
}

/**
 * Applies a discovery run result onto the latest AsterismState while re-filtering
 * against any tastemaker/dismiss mutations that occurred while the scan was in flight.
 * On fatal error with zero candidates, existing suggestions are preserved.
 */
export function applyDiscoveryResult(
  state: AsterismState,
  result: DiscoverPeopleResult,
): AsterismState {
  if (result.progress.phase === "error" && result.suggestions.length === 0) {
    return state;
  }

  const meLower = resolveDiscoveryMe(state).toLowerCase();
  const excludedLower = new Set<string>();
  if (meLower) excludedLower.add(meLower);
  for (const tm of state.config.tastemakers) {
    excludedLower.add(tm.login.trim().toLowerCase());
  }
  for (const login of [
    ...Object.keys(state.config.excludedPeople),
    ...(state.config.excludedTastemakers ?? []),
  ]) {
    excludedLower.add(login.trim().toLowerCase());
  }

  const filtered = result.suggestions.filter(
    (item) => !excludedLower.has(item.login.trim().toLowerCase()),
  );

  return {
    ...state,
    suggestions: filtered,
    lastDiscoveryAt: result.meta.lastDiscoveryAt,
    discoveryMeta: result.meta,
  };
}

/**
 * Promotes a suggested candidate into the user's tracked tastemakers list,
 * removing them from suggestions and any prior excluded entry.
 */
export function followSuggestionState(
  state: AsterismState,
  login: string,
  note = "",
  weight = 1.0,
): AddTastemakerResult {
  return addTastemakerState(state, login, note, weight);
}

/**
 * Dismisses a suggested candidate and persists them in `config.excludedPeople`
 * (deduplicating case-insensitively) so future discovery runs never resurface them.
 */
export function dismissSuggestionPersistentState(
  state: AsterismState,
  login: string,
  reason = "Dismissed",
): AsterismState {
  const clean = login.trim();
  if (!clean) return state;
  const lower = clean.toLowerCase();
  const nextExcluded: Record<string, string> = {};
  for (const [k, v] of Object.entries(state.config.excludedPeople)) {
    if (k.toLowerCase() !== lower) nextExcluded[k] = v;
  }
  const normalizedState: AsterismState = {
    ...state,
    config: {
      ...state.config,
      excludedPeople: nextExcluded,
    },
  };
  return dismissSuggestionState(normalizedState, clean, reason);
}

export interface RunDiscoveryRefreshOptions {
  state: AsterismState;
  client: GitHubClient;
  hasAuth: boolean;
  budget?: Partial<DiscoveryBudget>;
  now?: Date;
  onProgress?: (progress: DiscoveryProgress) => void;
}

export async function runDiscoveryRefresh(opts: RunDiscoveryRefreshOptions): Promise<{
  result: DiscoverPeopleResult;
  applyToState: (latest: AsterismState) => AsterismState;
}> {
  const me = resolveDiscoveryMe(opts.state);
  const result = await discoverPeople({
    client: opts.client,
    me,
    tastemakers: opts.state.config.tastemakers,
    excludedPeople: opts.state.config.excludedPeople,
    excludedTastemakers: opts.state.config.excludedTastemakers,
    events: opts.state.events,
    repos: opts.state.repos,
    decisions: opts.state.decisions,
    excludeCuratedLists: opts.state.config.gems.excludeCuratedLists ?? true,
    hasAuth: opts.hasAuth,
    budget: opts.budget,
    now: opts.now,
    onProgress: opts.onProgress,
  });

  return {
    result,
    applyToState: (latest) => applyDiscoveryResult(latest, result),
  };
}

export function formatDiscoveryToast(
  locale: SupportedLocale,
  result: DiscoverPeopleResult,
): string {
  if (result.progress.phase === "error") {
    // core reports a code + params; fall back to the plain message.
    const message = translateCode(
      locale,
      result.progress.messageCode,
      result.progress.messageParams,
      result.progress.message,
    );
    return t(locale, "toast.discoveryFailed", { message });
  }
  const count = result.suggestions.length;
  if (count === 0) {
    return t(locale, "toast.discoveryEmpty");
  }
  if (result.meta.degraded) {
    return t(locale, "toast.discoveryDoneDegraded", { count });
  }
  return t(locale, "toast.discoveryDone", { count });
}
