/** Star Manager store actions; `useAsterism` spreads the returned object into its API. */
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  autoTagReposBatchHeuristic,
  autoTagReposWithLlm,
  applyRepoFreshness,
  createSavedView,
  deleteSavedView,
  fetchReposFreshnessBatch,
  GitHubClient,
  GIST_ID_RE,
  normalizeStarListName,
  syncStarListsBidirectional,
  GIST_SYNC_ERROR_CODES,
  normalizeCurationRules,
  pullFromPrivateGist,
  pushToPrivateGist,
  scanReleaseRadar,
  updateSavedView,
  type AsterismState,
  type CurationRule,
  type GistSyncDiff,
  type GistSyncHttpPort,
  type GistSyncPayload,
  type GithubListsSyncPlan,
  type GithubListsSyncResult,
  type GithubListsSyncSummary,
  type GistSyncErrorCode,
  type HttpPort,
  type LlmClient,
  type ReleaseRadarItem,
  type ReleaseRadarResult,
  type RepoUsageStatus,
  type SavedLibraryView,
  type SavedViewInput,
  type StarCollection,
  type StarImportFormat,
  type StoragePort,
} from "@asterism/core";
import {
  bulkAssignCollection,
  createCollection,
  createCollectionId,
  deleteCollection,
  renameCollection,
  repoKey,
  toggleRepoInCollection,
} from "./starCollections";
import {
  applyCurationBatch,
  undoCurationBatch,
  type CurationAddition,
  type CurationRun,
} from "./curationBatch";
import {
  applyBookmarkImport,
  type BookmarkImportEntry,
  type CollectionImportEntry,
} from "./bookmarkImport";
import { isDemoSession } from "./demoCleanup";
import { isGithubMutation, linkWriteSignal, listWritePlan, type GithubWriteLease } from "./githubWriteAuthorization";
import { applyQuickCapture, blankRepo, isBlankRepo, type QuickCaptureInput } from "./quickCapture";
import { captureGistWriteAuthorization, mayHaveWrittenGist, registerGistStudio, verifyGistAccount } from "./gistStudioAccess";
import { isGistCredentialPending, readGistCredentialRevision } from "./gistAutoStatus";
import { createPrivateGist, GIST_ACCOUNT_UNKNOWN, GIST_CREATE_UNKNOWN, GIST_REVIEW_REQUIRED } from "./gistCreateRecovery";
import { forgetOtherGist, recordRemovedRow, rememberGistContent, removeLegacyGistPushes, requireGistReview } from "./gistSyncMeta";
import {
  applyAutoTags,
  applyGistPull,
  applyReleaseScan,
  applyRepoUsageStatus,
  applyStarImport,
  buildGistPushPayload,
  collectTagVocabulary,
  planReleaseScan,
  planStarImport,
  recordGistSync,
  RELEASE_RADAR_WINDOW_DAYS,
  RELEASE_SCAN_LIMIT,
  selectAutoTagRepos,
  selectNotableReleases,
  updateStarCollections,
  type StarImportPlan,
  type StarImportStats,
} from "./starManager";

export interface CreateStarCollectionOptions {
  icon?: string;
  color?: string;
  repoFullNames?: readonly string[];
}

export interface AutoTagResult {
  /** Repositories that received at least one new tag. */
  taggedRepos: number;
  /** New tags over all repositories. */
  addedTags: number;
}

export interface AutoTagAiResult extends AutoTagResult {
  /** Repositories tagged by the model; the others fell back to the instant rules. */
  aiTaggedRepos: number;
  /** True when some or all repositories fell back to the instant rules. */
  degraded: boolean;
  aborted: boolean;
}

export interface AutoTagProgressState {
  active: boolean;
  completed: number;
  total: number;
}

export interface ReleaseScanOutcome {
  /** Releases found by this scan, newest first. */
  items: ReleaseRadarItem[];
  /** The new major or breaking releases among them. */
  notable: ReleaseRadarItem[];
  /** Repositories the scan got an answer for. */
  checkedRepos: number;
  stopped: ReleaseRadarResult["stopped"];
  errors: ReleaseRadarResult["errors"];
  /** Repositories left for the next scan. */
  skippedRepos: number;
}

export type GistSyncActionErrorCode =
  | GistSyncErrorCode
  /** Pull without a stored gist id. */
  | "gist_sync.not_configured"
  | "gist_sync.invalid_gist_id"
  /** Another push or pull is still running. */
  | "gist_sync.busy"
  /** The state was reset or replaced meanwhile; nothing was applied. */
  | "gist_sync.superseded"
  /** As above, but the upload was on its way already and may have changed the gist. */
  | "gist_sync.write_unconfirmed"
  | typeof GIST_CREATE_UNKNOWN
  | typeof GIST_ACCOUNT_UNKNOWN
  | typeof GIST_REVIEW_REQUIRED;

export type GistSyncActionResult =
  | {
      ok: true;
      direction: "push" | "pull";
      gistId: string;
      syncedAt: string;
      url?: string;
      /** What merging the gist changed locally. */
      diff?: GistSyncDiff;
    }
  | { ok: false; code: GistSyncActionErrorCode; message: string; status?: number };

export type StarImportOutcome =
  | ({ ok: true; format: StarImportFormat } & StarImportStats)
  | { ok: false; code: string };

const IDLE_AUTO_TAG: AutoTagProgressState = { active: false, completed: 0, total: 0 };

/** An empty plan, used when a Star Lists sync is refused. */
function emptyListsPlan(): GithubListsSyncPlan {
  return {
    mergedCollections: [],
    listsToCreateOnGithub: [],
    repoListAssignmentsToPush: [],
    summary: emptyListsSummary(),
    warnings: [],
  };
}

function emptyListsSummary(): GithubListsSyncSummary {
  return { importedLists: 0, createdRemoteLists: 0, updatedRepos: 0, totalLists: 0 };
}

/** The answer to a sync that never started: no request was sent and nothing changed. */
export function refusedListsSync(state: AsterismState, message: string): GithubListsSyncResult {
  return {
    ok: false,
    partial: false,
    cancelled: false,
    mergedCollections: state.starCollections ?? [],
    plan: emptyListsPlan(),
    summary: emptyListsSummary(),
    warnings: [],
    error: { code: "not_supported", message },
  };
}

/**
 * Replays what a Star Lists sync added onto the current collections. The sync worked on a
 * snapshot, so storing its result as it is would drop every edit made while it ran.
 */
function applyListsSync(
  state: AsterismState,
  snapshot: readonly StarCollection[],
  merged: StarCollection[],
): AsterismState {
  const current = state.starCollections ?? [];
  if (current === snapshot) {
    const changed = merged.length !== current.length || merged.some((c, i) => c !== current[i]);
    return changed ? { ...state, starCollections: merged } : state;
  }
  const before = new Map(snapshot.map((c) => [c.id, c]));
  let next = current;
  for (const collection of merged) {
    const old = before.get(collection.id);
    if (old === collection) continue;
    const known = new Set((old?.repoFullNames ?? []).map(repoKey));
    const added = collection.repoFullNames.filter((repo) => !known.has(repoKey(repo)));
    const name = normalizeStarListName(collection.name);
    const target =
      next.find((c) => c.id === collection.id) ??
      // Imported while the user created a collection of the same name.
      (old ? undefined : next.find((c) => normalizeStarListName(c.name) === name));
    if (target) {
      const grown = bulkAssignCollection(next, target.id, added);
      if (grown !== next) {
        const { updatedAt } = collection;
        next = grown.map((c) => (c.id === target.id ? { ...c, updatedAt } : c));
      }
    } else if (!old) {
      next = [...next, collection];
    }
    // Otherwise the user deleted it meanwhile, and it stays deleted.
  }
  return next === current ? state : { ...state, starCollections: next };
}

const GIST_SUPERSEDED = {
    ok: false, code: "gist_sync.superseded", message: "The GitHub credential or local data changed.",
  } as const;

export interface StarManagerDeps {
  http: HttpPort;
  storage: StoragePort;
  stateRef: { readonly current: AsterismState };
  setState: Dispatch<SetStateAction<AsterismState>>;
  /** Bumped by reset and import; results that started before are discarded. */
  generationRef: { readonly current: number };
  githubToken: string;
  /** The local bridge or desktop shell adds a GitHub token itself. */
  hasInjectedGithubAuth: boolean;
  /** Aborted at credential replacement, including when a previous token is used again. */
  gistCredentialSignal?: AbortSignal;
  gistCredentialRevision?: string | null;
  gistAllowsInjectedAuth?: boolean;
  llmClient: LlmClient;
  /**
   * Called when a remote write failed for a temporary reason, so it can be scheduled again.
   */
  captureListsWrite?: () => GithubWriteLease | undefined;
  onListsSyncDeferred?: (lease: GithubWriteLease, collections: StarCollection[]) => void;
  publishListsPlan?: (plan: string) => Promise<string | undefined>;
  captureListsPlan?: (plan: string) => Promise<() => boolean>;
}

export function useStarManager(deps: StarManagerDeps) {
  const { http, storage, stateRef, setState, generationRef } = deps;
  const { captureListsWrite, onListsSyncDeferred, publishListsPlan, captureListsPlan } = deps;
  const { githubToken, hasInjectedGithubAuth, llmClient } = deps;
  const hasGithubAuth = Boolean(githubToken.trim()) || hasInjectedGithubAuth;
  const { gistCredentialSignal, gistCredentialRevision, gistAllowsInjectedAuth = true } = deps;
  const gistSessionIsCurrent = useCallback(() => !gistCredentialSignal?.aborted && !isGistCredentialPending(gistCredentialRevision) &&
    (gistCredentialRevision === undefined || gistCredentialRevision === readGistCredentialRevision()),
  [gistCredentialRevision, gistCredentialSignal]);
  const hasGistAuth = Boolean(githubToken.trim()) || (gistAllowsInjectedAuth && hasInjectedGithubAuth);

  const [autoTagProgress, setAutoTagProgress] = useState(IDLE_AUTO_TAG);
  const [scanningReleases, setScanningReleases] = useState(false);
  const [gistSyncing, setGistSyncing] = useState<"push" | "pull" | null>(null);
  const [syncingStarLists, setSyncingStarLists] = useState(false);
  const autoTagAbortRef = useRef<AbortController | null>(null);
  const scanInFlightRef = useRef(false);
  const gistInFlightRef = useRef(false);
  const listsInFlightRef = useRef<AbortSignal | null>(null);

  // Collections ------------------------------------------------------------

  const createStarCollection = useCallback(
    (name: string, opts: CreateStarCollectionOptions = {}): string | null => {
      const now = new Date().toISOString();
      const id = createCollectionId();
      const create = (state: AsterismState) =>
        updateStarCollections(
          state,
          (list) => createCollection(list, { ...opts, name, id, createdAt: now }),
          now,
        );
      if (create(stateRef.current) === stateRef.current) return null;
      setState(create);
      return id;
    },
    [setState, stateRef],
  );

  const renameStarCollection = useCallback(
    (id: string, name: string): boolean => {
      const now = new Date().toISOString();
      const rename = (state: AsterismState) =>
        updateStarCollections(state, (list) => renameCollection(list, id, name), now);
      setState(rename);
      return rename(stateRef.current) !== stateRef.current;
    },
    [setState, stateRef],
  );

  const deleteStarCollection = useCallback(
    (id: string): void => {
      const now = new Date().toISOString();
      setState((prev) => {
        const next = updateStarCollections(prev, (list) => deleteCollection(list, id), now);
        const removed = prev.starCollections?.find((c) => c.id === id);
        if (next === prev || !removed) return next;
        const changedAt = removed.updatedAt ?? removed.createdAt;
        return recordRemovedRow(next, "removedCollections", id, changedAt, now);
      });
    },
    [setState],
  );

  const toggleRepoCollection = useCallback(
    (collectionId: string, repoKey: string): void => {
      const now = new Date().toISOString();
      setState((prev) =>
        updateStarCollections(prev, (list) => toggleRepoInCollection(list, collectionId, repoKey), now),
      );
    },
    [setState],
  );

  const bulkAssignStarCollection = useCallback(
    (collectionId: string, repoKeys: readonly string[], mode: "add" | "remove"): void => {
      const now = new Date().toISOString();
      setState((prev) =>
        updateStarCollections(
          prev,
          (list) => bulkAssignCollection(list, collectionId, repoKeys, mode),
          now,
        ),
      );
    },
    [setState],
  );

  const setRepoUsageStatus = useCallback(
    (repoKey: string, status: RepoUsageStatus | null): void => {
      const now = new Date().toISOString();
      setState((prev) => applyRepoUsageStatus(prev, repoKey, status, now));
    },
    [setState],
  );

  // Saved views --------------------------------------------------------------

  /** On error, `created` is null and nothing changes. */
  const createSavedLibraryView = useCallback(
    (input: SavedViewInput): Omit<ReturnType<typeof createSavedView>, "views"> => {
      const now = Date.now();
      const { views: _views, ...outcome } = createSavedView(
        stateRef.current.savedViews ?? [],
        input,
        now,
      );
      if (outcome.created) {
        setState((prev) => {
          const { views, created } = createSavedView(prev.savedViews ?? [], input, now);
          return created ? { ...prev, savedViews: views } : prev;
        });
      }
      return outcome;
    },
    [setState, stateRef],
  );

  /** Changes the given fields only. On error, `updated` is null and nothing changes. */
  const updateSavedLibraryView = useCallback(
    (
      id: string,
      patch: Partial<SavedViewInput>,
    ): Omit<ReturnType<typeof updateSavedView>, "views"> => {
      const now = Date.now();
      const { views: _views, ...outcome } = updateSavedView(
        stateRef.current.savedViews ?? [],
        id,
        patch,
        now,
      );
      if (outcome.updated) {
        setState((prev) => {
          const before = prev.savedViews ?? [];
          const { views, updated } = updateSavedView(before, id, patch, now);
          return updated && !before.includes(updated) ? { ...prev, savedViews: views } : prev;
        });
      }
      return outcome;
    },
    [setState, stateRef],
  );

  /** Returns the deleted view, or null when the id is unknown. */
  const deleteSavedLibraryView = useCallback(
    (id: string): SavedLibraryView | null => {
      const { deleted } = deleteSavedView(stateRef.current.savedViews ?? [], id);
      if (deleted) {
        const now = new Date().toISOString();
        setState((prev) => {
          const { views, deleted: removed } = deleteSavedView(prev.savedViews ?? [], id);
          if (!removed) return prev;
          const next = { ...prev, savedViews: views };
          return recordRemovedRow(next, "removedSavedViews", id, removed.updatedAt, now);
        });
      }
      return deleted;
    },
    [setState, stateRef],
  );

  // Auto-curation rules ------------------------------------------------------

  const setCurationRules = useCallback(
    (rules: readonly CurationRule[]): void => {
      const curationRules = normalizeCurationRules(rules);
      setState((prev) => ({ ...prev, curationRules }));
    },
    [setState],
  );

  /** Adds all tags and list entries in one state write. The result is what `undoCuration` takes. */
  const applyCuration = useCallback(
    (additions: readonly CurationAddition[]): CurationRun => {
      const now = new Date().toISOString();
      const ids = new Map<string, string>();
      const idFor = (list: string) => {
        const id = ids.get(list) ?? createCollectionId();
        ids.set(list, id);
        return id;
      };
      const base = stateRef.current;
      const result = applyCurationBatch(base, additions, now, idFor);
      setState((prev) =>
        prev === base ? result.state : applyCurationBatch(prev, additions, now, idFor).state,
      );
      return result.run;
    },
    [setState, stateRef],
  );

  /** Takes a whole batch back in one state write; later edits of the user stay. */
  const undoCuration = useCallback(
    (run: CurationRun): void => {
      const now = new Date().toISOString();
      setState((prev) => undoCurationBatch(prev, run, now));
    },
    [setState],
  );

  // Import from other tools ------------------------------------------------

  /** What `importExternalStars` would do with this text; changes nothing. */
  const previewExternalStars = useCallback(
    (raw: string): StarImportPlan => planStarImport(stateRef.current, raw),
    [stateRef],
  );

  /** Merges an export of another tool into the library. Local only: nothing is starred on GitHub. */
  const importExternalStars = useCallback(
    (raw: string): StarImportOutcome => {
      const { result } = planStarImport(stateRef.current, raw);
      if (result.error) return { ok: false, code: result.error };
      const now = new Date().toISOString();
      const ids = result.collections.map(() => createCollectionId());
      const { stats } = applyStarImport(stateRef.current, result, now, ids);
      setState((prev) => applyStarImport(prev, result, now, ids).state);
      return { ok: true, format: result.format, ...stats };
    },
    [setState, stateRef],
  );

  /** Saves the bookmarks the user picked, and fills collections. Local only, in one state write. */
  const importBookmarks = useCallback(
    (
      entries: readonly BookmarkImportEntry[],
      collections: readonly CollectionImportEntry[] = [],
    ): StarImportStats => {
      const now = new Date().toISOString();
      const ids = collections.map(() => createCollectionId());
      const apply = (state: AsterismState) =>
        applyBookmarkImport(state, entries, now, collections, ids);
      const { stats } = apply(stateRef.current);
      setState((prev) => apply(prev).state);
      return stats;
    },
    [setState, stateRef],
  );

  // Quick Capture ----------------------------------------------------------

  /** Asks GitHub for the metadata of captured repos, over an existing connection only. */
  const hydrateCaptured = useCallback(
    async (names: readonly string[]) => {
      if (!hasGithubAuth || isDemoSession(stateRef.current)) return;
      const epoch = generationRef.current;
      const { repos } = stateRef.current;
      const blank = Object.fromEntries(
        names
          .filter((name) => !repos[name] || isBlankRepo(repos[name]))
          .map((name) => [name, blankRepo(name)]),
      );
      if (Object.keys(blank).length === 0) return;
      try {
        const client = new GitHubClient({ http, storage, token: githubToken });
        const { patches } = await fetchReposFreshnessBatch(client, Object.keys(blank), {
          authenticated: true,
        });
        if (generationRef.current !== epoch || Object.keys(patches).length === 0) return;
        setState((prev) => {
          const found = Object.fromEntries(
            Object.keys(patches).map((name) => [name, prev.repos[name] ?? blank[name]]),
          );
          return { ...prev, repos: { ...prev.repos, ...applyRepoFreshness(found, patches) } };
        });
      } catch {
        // The next sync asks again; until then the row shows its name and note.
      }
    },
    [generationRef, githubToken, hasGithubAuth, http, setState, stateRef, storage],
  );

  /** Saves pasted repositories locally. Nothing is starred on GitHub. */
  const quickCapture = useCallback(
    (input: QuickCaptureInput): { added: string[]; existing: string[] } => {
      const now = new Date().toISOString();
      const { added, existing } = applyQuickCapture(stateRef.current, input, now);
      setState((prev) => applyQuickCapture(prev, input, now).state);
      if (added.length > 0) void hydrateCaptured(added);
      return { added, existing };
    },
    [hydrateCaptured, setState, stateRef],
  );

  // Auto-tagging -----------------------------------------------------------

  const commitTags = useCallback(
    (tagsByRepo: Record<string, string[]>): AutoTagResult => {
      const { taggedRepos, addedTags } = applyAutoTags(stateRef.current, tagsByRepo);
      if (taggedRepos > 0) setState((prev) => applyAutoTags(prev, tagsByRepo).state);
      return { taggedRepos, addedTags };
    },
    [setState, stateRef],
  );

  const autoTagReposInstant = useCallback(
    (repoKeys?: string[]): AutoTagResult => {
      const state = stateRef.current;
      const { tagsByRepo } = autoTagReposBatchHeuristic(selectAutoTagRepos(state, repoKeys), {
        existingVocabulary: collectTagVocabulary(state),
      });
      return commitTags(tagsByRepo);
    },
    [commitTags, stateRef],
  );

  const autoTagReposWithAi = useCallback(
    async (repoKeys?: string[]): Promise<AutoTagAiResult> => {
      const nothing = { taggedRepos: 0, addedTags: 0, aiTaggedRepos: 0, degraded: false };
      if (autoTagAbortRef.current) return { ...nothing, aborted: true };
      const state = stateRef.current;
      const repos = selectAutoTagRepos(state, repoKeys);
      if (repos.length === 0) return { ...nothing, aborted: false };
      if (!llmClient.enabled) {
        return { ...nothing, ...autoTagReposInstant(repoKeys), degraded: true, aborted: false };
      }

      const controller = new AbortController();
      autoTagAbortRef.current = controller;
      const epoch = generationRef.current;
      setAutoTagProgress({ active: true, completed: 0, total: repos.length });
      try {
        const result = await autoTagReposWithLlm(repos, llmClient, {
          existingVocabulary: collectTagVocabulary(state),
          signal: controller.signal,
          onProgress: ({ completed, total }) => {
            if (generationRef.current !== epoch) controller.abort();
            else setAutoTagProgress({ active: true, completed, total });
          },
        });
        if (generationRef.current !== epoch) return { ...nothing, aborted: true };
        // An aborted run still returns the batches that were already paid for.
        return {
          ...commitTags(result.tagsByRepo),
          aiTaggedRepos: result.llmTaggedCount,
          degraded: result.heuristicTaggedCount > 0,
          aborted: result.aborted,
        };
      } finally {
        autoTagAbortRef.current = null;
        setAutoTagProgress(IDLE_AUTO_TAG);
      }
    },
    [autoTagReposInstant, commitTags, generationRef, llmClient, stateRef],
  );

  const cancelAutoTag = useCallback((): void => autoTagAbortRef.current?.abort(), []);

  // Release Radar ----------------------------------------------------------

  /** Resolves to null when a scan is already running or the state was replaced meanwhile. */
  const scanStarReleases = useCallback(async (): Promise<ReleaseScanOutcome | null> => {
    if (scanInFlightRef.current) return null;
    scanInFlightRef.current = true;
    setScanningReleases(true);
    const epoch = generationRef.current;
    try {
      const state = stateRef.current;
      const limit = hasGithubAuth ? RELEASE_SCAN_LIMIT.authenticated : RELEASE_SCAN_LIMIT.anonymous;
      const result = await scanReleaseRadar(planReleaseScan(state, limit), {
        http,
        storage,
        token: githubToken,
        hasInjectedAuth: hasInjectedGithubAuth,
        sinceDays: RELEASE_RADAR_WINDOW_DAYS,
        lastCheckedAt: state.releaseRadar?.lastCheckedAt,
      });
      if (generationRef.current !== epoch) return null;
      const now = new Date().toISOString();
      setState((prev) => applyReleaseScan(prev, result, now));
      return {
        items: result.items,
        notable: selectNotableReleases(result.items),
        checkedRepos: Object.keys(result.seen).length + result.noRelease.length,
        stopped: result.stopped,
        errors: result.errors,
        skippedRepos: result.skipped.length,
      };
    } finally {
      scanInFlightRef.current = false;
      setScanningReleases(false);
    }
  }, [generationRef, githubToken, hasGithubAuth, hasInjectedGithubAuth, http, setState, stateRef, storage]);

  // GitHub native Star Lists ------------------------------------------------

  /**
   * Two-way sync between the local collections and the native GitHub Star Lists.
   *
   * The merged result is written back to the local collections, so an imported list shows up
   * in the library right away. A failure never throws: the error code travels in the result.
   *
   * Every caller passes through here (Settings, Library, the offline queue), so this is where
   * the user's switch is enforced: while it is off, only an explicit `pull_only` may run. The
   * switch, the mode and the generation are read again before every request, so turning the
   * sync off, entering demo mode or replacing the data also stops a run halfway.
   */
  const syncGithubStarLists = useCallback(
    async (opts: {
      mode?: "bidirectional" | "pull_only";
      queued?: { lease: GithubWriteLease; collections: StarCollection[]; setRetryPlan: (plan: StarCollection[], intent?: string) => void };
    } = {}): Promise<GithubListsSyncResult> => {
      const mode = opts.mode ?? "bidirectional";
      if (mode !== "pull_only" && stateRef.current.config.syncListsToGithub !== true) {
        return refusedListsSync(stateRef.current, "Star Lists sync is switched off in Settings.");
      }
      if (mode !== "pull_only" && stateRef.current.config.mode !== "live") {
        return refusedListsSync(stateRef.current, "Demo data is never written to GitHub.");
      }
      const lease = mode === "bidirectional" ? (opts.queued?.lease ?? captureListsWrite?.()) : undefined;
      if (mode === "bidirectional" && !lease?.isCurrent()) {
        return refusedListsSync(stateRef.current, "GitHub write authorization is unavailable.");
      }
      if (listsInFlightRef.current && !listsInFlightRef.current.aborted) {
        return refusedListsSync(stateRef.current, "Another Star Lists sync is still running.");
      }
      const snapshot = opts.queued?.collections ?? stateRef.current.starCollections ?? [];
      const plan = listWritePlan(snapshot);
      let sharedPlanCurrent: (() => boolean) | undefined;
      const epoch = generationRef.current;
      const controller = new AbortController();
      const linked = linkWriteSignal(controller.signal, lease?.signal);
      const { signal } = linked;
      listsInFlightRef.current = signal;
      setSyncingStarLists(true);
      let staleMutation = false;
      const stillPlanned = () => plan === listWritePlan(stateRef.current.starCollections) && sharedPlanCurrent?.() !== false;
      const mayContinue = () => {
        const { config } = stateRef.current;
        return (
          generationRef.current === epoch &&
          (mode === "pull_only" || (lease?.isCurrent() && config.syncListsToGithub === true && config.mode === "live"))
        );
      };
      const guardedHttp: HttpPort = {
        request: async (req) => {
          if (!mayContinue()) controller.abort();
          signal.throwIfAborted();
          if (!lease) return http.request(req);
          const stillWanted = () => {
            staleMutation = isGithubMutation(req) && !stillPlanned();
            return !staleMutation;
          };
          return lease.http.request(req, stillWanted);
        },
      };
      try {
        if (lease && captureListsPlan) sharedPlanCurrent = await captureListsPlan(plan);
        if (lease && !stillPlanned()) return refusedListsSync(stateRef.current, "The Star Lists plan changed. Reload before syncing.");
        const token = lease?.token ?? githubToken.trim();
        const result = await syncStarListsBidirectional(
          guardedHttp,
          snapshot,
          {
            mode,
            signal,
            ...(token ? { token } : {}),
            authenticated: !lease && hasInjectedGithubAuth,
          },
        );
        const planStillLocal = !lease || sharedPlanCurrent?.() !== false
          || (await captureListsPlan?.(listWritePlan(stateRef.current.starCollections)))?.() !== false;
        if (!mayContinue() || !planStillLocal) {
          // Reset or replaced meanwhile: the result belongs to data that is gone.
          return {
            ...result,
            ok: false,
            cancelled: true,
            mergedCollections: stateRef.current.starCollections ?? [],
          };
        }
        const shouldRetry = !staleMutation && stillPlanned();
        const merged = applyListsSync(stateRef.current, snapshot, result.mergedCollections).starCollections ?? [];
        const failure = result.error?.code;
        const deferred = lease && shouldRetry && (failure === "network_error" || failure === "rate_limit");
        if (lease && shouldRetry && (result.ok || deferred)) {
          const mergedPlan = listWritePlan(merged);
          const intent = plan === mergedPlan ? undefined : await publishListsPlan?.(mergedPlan);
          opts.queued?.setRetryPlan(merged, intent);
        }
        setState((prev) => mayContinue() ? applyListsSync(prev, snapshot, result.mergedCollections) : prev);
        if (lease && deferred && !opts.queued) {
          onListsSyncDeferred?.(lease, merged);
        }
        return staleMutation ? { ...result, ok: false, cancelled: true } : result;
      } finally {
        linked.detach();
        if (listsInFlightRef.current === signal) {
          listsInFlightRef.current = null;
          setSyncingStarLists(false);
        }
      }
    },
    [captureListsWrite, generationRef, githubToken, hasInjectedGithubAuth, http,
      captureListsPlan, onListsSyncDeferred, publishListsPlan, setState, stateRef],
  );

  // Private gist sync ------------------------------------------------------

  const runGistSync = useCallback(
    async <T,>(
      direction: "push" | "pull",
      task: (epoch: number) => Promise<T>,
    ): Promise<T | Extract<GistSyncActionResult, { ok: false }>> => {
      if (gistInFlightRef.current) {
        return { ok: false, code: "gist_sync.busy", message: "Another gist sync is still running." };
      }
      gistInFlightRef.current = true;
      setGistSyncing(direction);
      try {
        return await task(generationRef.current);
      } finally {
        gistInFlightRef.current = false;
        setGistSyncing(null);
      }
    },
    [generationRef],
  );

  /**
   * Reads bypass the browser's HTTP cache, where GitHub lets a gist live for a minute: merging an
   * old copy would hide what another device has just written. `fetch` skips the cache when the
   * caller sets a condition, and this one never matches.
   */
  const linkedId = stateRef.current.config.gistSync?.gistId;
  const gistLinkRef = useRef({ id: linkedId, generation: 0 });
  if (gistLinkRef.current.id !== linkedId) {
    gistLinkRef.current = { id: linkedId, generation: gistLinkRef.current.generation + 1 };
  }

  const gistHttp = useMemo<GistSyncHttpPort>(
    () => ({
      async request(req) {
        if (!gistSessionIsCurrent()) throw new Error("The GitHub credential changed.");
        if (!hasGistAuth) throw new Error("No active GitHub credential.");
        const signal = gistCredentialSignal ?? req.signal;
        const response = await http.request({
          ...req,
          signal,
          headers: req.method === "GET" && req.url.startsWith("https://api.github.com/")
            ? { "if-none-match": '"asterism-fresh"', ...req.headers }
            : req.headers,
        });
        signal?.throwIfAborted();
        if (!gistSessionIsCurrent()) throw new Error("The GitHub credential changed.");
        return response;
      },
    }),
    [gistCredentialSignal, gistSessionIsCurrent, hasGistAuth, http],
  );

  const captureWriteAuthorization = useCallback(() => captureGistWriteAuthorization({
    credentialSignal: gistCredentialSignal,
    getState: () => stateRef.current,
    setState,
    getGeneration: () => generationRef.current,
    getLinkGeneration: () => gistLinkRef.current.generation,
  }, gistSessionIsCurrent), [generationRef, gistCredentialSignal, gistSessionIsCurrent, setState, stateRef]);

  const verifyAccount = useCallback((isCurrent: () => boolean) => verifyGistAccount({
    http: gistHttp, token: githubToken, getState: () => stateRef.current,
  }, gistCredentialSignal, isCurrent), [gistCredentialSignal, gistHttp, githubToken, stateRef]);

  /**
   * Uploads to the private gist. An existing gist is first downloaded and merged into the local
   * data, so that nothing another device wrote is overwritten; if that fails, nothing is uploaded.
   */
  const pushGistSync = useCallback(
    () =>
      runGistSync<GistSyncActionResult>("push", async (epoch) => {
        if (!gistSessionIsCurrent()) return GIST_SUPERSEDED;
        if (!hasGistAuth) {
          return {
            ok: false,
            code: GIST_SYNC_ERROR_CODES.unauthorized,
            message: "Writing a private gist needs a GitHub token with the gist scope.",
          };
        }
        const now = new Date().toISOString();
        const initialLink = stateRef.current.config.gistSync;
        const storedId = initialLink?.gistId;
        const authorization = captureWriteAuthorization();
        const current = () => authorization.isCurrent() && generationRef.current === epoch &&
          stateRef.current.config.gistSync === initialLink;
        if (initialLink?.reviewRequired) {
          return { ok: false, code: GIST_REVIEW_REQUIRED, message: "Preview and confirm the current Gist before uploading." };
        }
        const failed = (error: { code: GistSyncActionErrorCode; message: string; status?: number } | undefined, fallback: string) => {
          const code = error?.code ?? GIST_SYNC_ERROR_CODES.invalidPayload;
          return {
            ok: false as const,
            // GitHub answers 404, not 403, when a classic token without the scope creates a gist.
            code:
              !storedId && code === GIST_SYNC_ERROR_CODES.notFound
                ? GIST_SYNC_ERROR_CODES.missingScope
                : code,
            message: error?.message ?? fallback,
            ...(error?.status !== undefined ? { status: error.status } : {}),
          };
        };

        let local = stateRef.current;
        let remote: GistSyncPayload | null = null;
        let diff: GistSyncDiff | undefined;
        let ownerId: number | undefined;
        if (storedId) {
          const account = await verifyAccount(current);
          if (!current()) return GIST_SUPERSEDED;
          if (!account.ok) {
            if (!authorization.revokeIfRefused(account.error)) authorization.invalidatePreview();
            return failed(account.error, "The GitHub account could not be verified.");
          }
          ownerId = account.ownerId;
          const pulled = await pullFromPrivateGist(gistHttp, { gistId: storedId, token: githubToken, ownerId });
          if (authorization.revokeIfRefused(pulled.error)) return failed(pulled.error, "The gist could not be read.");
          if (!current()) return GIST_SUPERSEDED;
          const { payload } = pulled;
          if (!pulled.ok || !payload) return failed(pulled.error, "The gist could not be read.");
          const merge = (state: AsterismState) =>
            applyGistPull(state, payload, now, { keepLocalRemovals: true });
          ({ state: local, diff } = merge(stateRef.current));
          remote = payload;
          // Kept even if the upload fails.
          setState((prev) => current() && prev.config.gistSync === initialLink ? merge(prev).state : prev);
        }

        const uploaded = buildGistPushPayload(local, remote, now);
        if (!current()) return GIST_SUPERSEDED;
        const res = storedId
          ? await pushToPrivateGist(gistHttp, uploaded, { gistId: storedId, token: githubToken, knownPrivate: true, ownerId })
          : await createPrivateGist(gistHttp, uploaded, githubToken, gistCredentialSignal, current);
        const fallback = "GitHub did not return the id of the new gist.";
        if (authorization.revokeIfRefused(res.error)) return failed(res.error, fallback);
        if (!current()) {
          return storedId && mayHaveWrittenGist(res)
            ? { ...GIST_SUPERSEDED, code: "gist_sync.write_unconfirmed" as const } : GIST_SUPERSEDED;
        }
        if (!res.ok || !res.gistId) return failed(res.error, fallback);
        const { gistId, url } = res;
        setState((prev) => current() && prev.config.gistSync === initialLink
          ? recordGistSync(rememberGistContent(prev, uploaded), gistId, "push", now, undefined, res.ownerId, gistCredentialRevision) : prev);
        return {
          ok: true,
          direction: "push",
          gistId,
          syncedAt: now,
          ...(url ? { url } : {}),
          ...(diff ? { diff } : {}),
        };
      }),
    [captureWriteAuthorization, generationRef, gistCredentialRevision, gistCredentialSignal, gistHttp, gistSessionIsCurrent, githubToken, hasGistAuth, runGistSync, setState, stateRef, verifyAccount],
  );

  const pullGistSync = useCallback(
    (gistIdOverride?: string) =>
      runGistSync<GistSyncActionResult>("pull", async (epoch) => {
        if (!gistSessionIsCurrent()) return GIST_SUPERSEDED;
        const initialLink = stateRef.current.config.gistSync;
        const authorization = captureWriteAuthorization();
        const current = () => authorization.isCurrent() && generationRef.current === epoch &&
          stateRef.current.config.gistSync === initialLink;
        const gistId = gistIdOverride?.trim() || initialLink?.gistId;
        if (!gistId) {
          return { ok: false, code: "gist_sync.not_configured", message: "No gist id is configured." };
        }
        if (!GIST_ID_RE.test(gistId)) {
          return { ok: false, code: "gist_sync.invalid_gist_id", message: "The gist id is malformed." };
        }
        if (!hasGistAuth) {
          return { ok: false, code: GIST_SYNC_ERROR_CODES.unauthorized, message: "A GitHub credential is required." };
        }
        const account = await verifyAccount(current);
        if (!current()) return GIST_SUPERSEDED;
        if (!account.ok) {
          if (!authorization.revokeIfRefused(account.error)) authorization.invalidatePreview();
          return { ok: false, ...account.error };
        }
        const { ownerId } = account;
        const res = await pullFromPrivateGist(gistHttp, { gistId, token: githubToken, ownerId });
        const revoked = (gistId === initialLink?.gistId || res.error?.code !== GIST_SYNC_ERROR_CODES.wrongOwner) &&
          authorization.revokeIfRefused(res.error);
        if (!revoked && !current()) return GIST_SUPERSEDED;
        const { payload } = res;
        if (!res.ok || !payload) {
          return {
            ok: false,
            code: res.error?.code ?? GIST_SYNC_ERROR_CODES.invalidPayload,
            message: res.error?.message ?? "The gist could not be read.",
            ...(res.error?.status !== undefined ? { status: res.error.status } : {}),
          };
        }
        const now = new Date().toISOString();
        const merge = (state: AsterismState) =>
          applyGistPull(forgetOtherGist(state, gistId), payload, now);
        const { diff } = merge(stateRef.current);
        setState((prev) => {
          if (!current() || prev.config.gistSync !== initialLink) return prev;
          const next = recordGistSync(merge(prev).state, gistId, "pull", now, undefined, ownerId);
          return initialLink?.gistId && initialLink.gistId !== gistId
            ? requireGistReview(removeLegacyGistPushes(next)) : next;
        });
        return { ok: true, direction: "pull", gistId, syncedAt: now, diff };
      }),
    [captureWriteAuthorization, generationRef, gistHttp, gistSessionIsCurrent, githubToken, hasGistAuth, runGistSync, setState, stateRef, verifyAccount],
  );

  useEffect(
    () =>
      registerGistStudio({
        http: gistHttp,
        token: githubToken,
        credentialSignal: gistCredentialSignal,
        credentialRevision: gistCredentialRevision,
        get hasAuth() { return hasGistAuth && gistSessionIsCurrent(); },
        getState: () => stateRef.current,
        setState,
        getGeneration: () => generationRef.current,
        getLinkGeneration: () => gistLinkRef.current.generation,
        runExclusive: runGistSync,
      }),
    [generationRef, gistCredentialRevision, gistCredentialSignal, gistHttp, gistSessionIsCurrent, githubToken, hasGistAuth, runGistSync, setState, stateRef],
  );

  return {
    createStarCollection,
    renameStarCollection,
    deleteStarCollection,
    toggleRepoCollection,
    bulkAssignStarCollection,
    setRepoUsageStatus,
    createSavedLibraryView,
    updateSavedLibraryView,
    deleteSavedLibraryView,
    setCurationRules,
    applyCuration,
    undoCuration,
    previewExternalStars,
    importExternalStars,
    importBookmarks,
    quickCapture,
    autoTagReposInstant,
    autoTagReposWithAi,
    cancelAutoTag,
    autoTagProgress,
    scanStarReleases,
    scanningReleases,
    pushGistSync,
    pullGistSync,
    gistSyncing,
    syncGithubStarLists,
    syncingStarLists,
  };
}
