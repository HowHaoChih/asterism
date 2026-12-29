/**
 * What the Gist sync studio needs from the running store. The studio loads on demand from Settings;
 * registering here spares the app shell a set of props for a dialog that is rarely open.
 */
import type { Dispatch, SetStateAction } from "react";
import { flushSync } from "react-dom";
import {
  discoverPrivateSyncGists,
  GIST_SYNC_ERROR_CODES,
  readGistAccount,
  type AsterismState,
  type DiscoveredPrivateSyncGist,
  type GistSyncError,
  type GistSyncHttpPort,
} from "@asterism/core";
import { GIST_AUTO_QUEUE, gistAutoPending, hasVerifiedGistWrite, rememberGistAutoHistoryReview, rememberGistAutoPending } from "./gistAutoStatus";
import { beginGistRecoverySearch, invalidateGistCreateRetry, rememberUncertainGistCreate, rememberUnverifiedGistAccount } from "./gistCreateRecovery";
import { clearGistSyncJournal, readGistSyncJournal } from "./gistSyncJournal";
import { listenForPreferenceChoices } from "../lib/preferenceWrites";
import { keepDevicePreferences, removeLegacyGistPushes, requireGistReview, withoutGist, withPreferenceChoices } from "./gistSyncMeta";
import { isSyncKeepToGithubEnabled, type StarSyncConfig } from "./githubStarSync";
import type { GistSyncActionResult } from "./useStarManager";

export interface GistStudioAccess {
  /** Reads bypass the HTTP cache. */
  http: GistSyncHttpPort;
  /** Empty when the local bridge or the desktop shell adds the token itself. */
  token: string;
  hasAuth: boolean;
  credentialSignal?: AbortSignal;
  credentialRevision?: string | null;
  getState: () => AsterismState;
  setState: Dispatch<SetStateAction<AsterismState>>;
  /** Changes when the data is reset or replaced; results from before are then discarded. */
  getGeneration: () => number;
  getLinkGeneration?: () => number;
  /** One gist request chain at a time, shared by manual and background sync. */
  runExclusive: <T>(
    direction: "push" | "pull",
    task: (generation: number) => Promise<T>,
  ) => Promise<T | Extract<GistSyncActionResult, { ok: false }>>;
}

let access: GistStudioAccess | null = null;
const listeners = new Set<() => void>();
let discoveryRevision = 0;
let authorizationRevision = 0;
export const getGistDiscoveryRevision = () => discoveryRevision;
export const getGistAuthorizationRevision = () => authorizationRevision;

function notifyStudio(): void {
  discoveryRevision++;
  listeners.forEach((listener) => listener());
}

export function invalidateGistDiscovery(): void {
  authorizationRevision++;
  invalidateGistCreateRetry();
  notifyStudio();
}

export function subscribeGistStudio(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

listenForPreferenceChoices(() => {
  const state = access?.getState();
  // The content may be what it was before the merge, which does not look like an edit.
  if (state && withPreferenceChoices(state, "gist") !== state) window.dispatchEvent(new Event(GIST_AUTO_QUEUE));
});

/** Called by the store. Returns a function that unregisters it. */
export function registerGistStudio(next: GistStudioAccess): () => void {
  access = next;
  notifyStudio();
  return () => {
    if (access !== next) return;
    access = null;
    notifyStudio();
  };
}

export function getGistStudioAccess(): GistStudioAccess | null {
  return access;
}


export interface GistDiscoveryResult {
  gists: DiscoveredPrivateSyncGist[];
  isCurrent: () => boolean;
  /** Returns false if the result belongs to a previous session or the link changed. */
  select: (id: string) => boolean;
}

type DiscoveryAccess = Pick<GistStudioAccess, "http" | "token" | "getState" | "setState" | "getGeneration" | "getLinkGeneration"> & {
  signal?: AbortSignal;
};

// A preview can exist before there is a link to supply the expected owner.
const observedOwners = new WeakMap<object, number>();

function observeGistOwner(
  access: Pick<DiscoveryAccess, "http" | "getState">,
  signal: AbortSignal | undefined,
  ownerId: number,
  allowUnbound: boolean,
) {
  const key = signal ?? access.http;
  const previous = observedOwners.get(key);
  const link = access.getState().config.gistSync;
  if ((previous !== undefined && ownerId !== previous) ||
    (link?.gistId && link.ownerId !== ownerId && (!allowUnbound || link.ownerId !== undefined))) {
    observedOwners.delete(key);
    return {
      ok: false as const,
      error: { code: GIST_SYNC_ERROR_CODES.wrongOwner, message: "Find a Gist owned by this GitHub account." },
    };
  }
  observedOwners.set(key, ownerId);
  return { ok: true as const, ownerId };
}

/** A fresh identity check also covers credentials managed outside this window. */
export async function verifyGistAccount(
  access: Pick<DiscoveryAccess, "http" | "token" | "getState">,
  signal: AbortSignal | undefined,
  isCurrent: () => boolean,
  allowUnbound = false,
) {
  const result = await readGistAccount(access.http, { token: access.token, signal });
  if (!isCurrent()) {
    return {
      ok: false as const,
      error: { code: GIST_SYNC_ERROR_CODES.networkError, message: "The Gist request was superseded." },
    };
  }
  if (!result.ok) return result.error.code === GIST_SYNC_ERROR_CODES.invalidPayload
    ? { ok: false as const, error: { ...result.error, code: GIST_SYNC_ERROR_CODES.wrongOwner } }
    : result;
  return observeGistOwner(access, signal, Number(result.id), allowUnbound);
}

/** Revoke only the authorization and link that produced the refusal. */
function revokeGistWrite(
  access: Pick<DiscoveryAccess, "getState" | "setState">,
  gistId: string | undefined,
  current: () => boolean,
  detach: boolean,
): boolean {
  if (!current()) return false;
  // Object identity confirms that the guarded update was committed, including when there
  // was no link yet. Do not clear pending work for a newer link that won a pending update.
  let source: AsterismState | undefined;
  let revoked: AsterismState | undefined;
  flushSync(() => access.setState((prev) => {
    if (!current() || prev.config.gistSync?.gistId !== gistId) return prev;
    // React may call this again for the same state and still commit the first result, as strict
    // mode does in development. Another object would then hide that the refusal was committed.
    if (revoked && prev === source) return revoked;
    source = prev;
    const next = detach ? withoutGist(prev) : requireGistReview(removeLegacyGistPushes(prev));
    revoked = { ...next, config: { ...next.config } };
    return revoked;
  }));
  if (!revoked || access.getState().config !== revoked.config) return false;
  invalidateGistDiscovery();
  if (detach) clearGistSyncJournal();
  rememberGistAutoPending();
  rememberGistAutoHistoryReview();
  return true;
}

/**
 * For a saved state or a backup, before the app uses it. Waiting Gist work does not prove which
 * credential authorized it, so it is dropped, and a linked Gist stays only to be compared: nothing
 * is written and no automatic sync runs until the reader confirms a new preview.
 */
export function retireRestoredGistWork(state: AsterismState): {
  state: AsterismState;
  retired: boolean;
  /** An old upload may have created a Gist that is not linked. */
  uncertainCreate: boolean;
} {
  const gistId = state.config.gistSync?.gistId;
  const retired = state.syncQueue?.items.some((item) => item.kind === "push_gist") ||
    readGistSyncJournal().queue !== null || Boolean(gistId && gistAutoPending(gistId));
  if (!retired) return { state, retired, uncertainCreate: false };
  const uncertainCreate = rememberUncertainGistCreate(state);
  return { state: requireGistReview(removeLegacyGistPushes(state)), retired, uncertainCreate };
}

/**
 * A backup brings data, never a permission. Its link may be used only as far as `running` allows it
 * at this moment: the same account and Gist, signed in, and nothing withdrawn. Otherwise it stays
 * only to be compared.
 */
export function limitToRunningGistPermission(backup: AsterismState, running: AsterismState, hasAuth: boolean): AsterismState {
  const imported = keepDevicePreferences(backup, running);
  const { gistSync: link, autoGistSync } = imported.config;
  if (!link?.gistId) return imported;
  const here = running.config;
  const same = hasAuth && link.ownerId !== undefined &&
    here.gistSync?.gistId === link.gistId && here.gistSync.ownerId === link.ownerId;
  if (!same) return withoutGist(imported);
  if (here.gistSync?.reviewRequired || link.reviewRequired) return requireGistReview(imported);
  const writeVerified = hasVerifiedGistWrite(here.gistSync) && hasVerifiedGistWrite(link);
  return {
    ...imported,
    config: {
      ...imported.config,
      autoGistSync: writeVerified && here.autoGistSync === true && autoGistSync === true,
      gistSync: { ...link, writeVerified, credentialRevision: here.gistSync?.credentialRevision },
    },
  };
}

/** The data from before an import, and what became of the sign-in it was used with. */
export interface PreImportSnapshot {
  state: AsterismState;
  /**
   * `getGistAuthorizationRevision()` then, or null after a new sign-in or another link. A refusal
   * by GitHub changes it too.
   */
  authorization: number | null;
  /** Signed out, or a sign-in that is not known to be of the same account. */
  accountChanged: boolean;
  /** Automatic sync was turned off after the import. */
  autoTurnedOff: boolean;
}

/** Records what was withdrawn after the import, so that undoing it does not allow it again. */
export function noteWithdrawnGistPermission(
  snapshot: PreImportSnapshot,
  before: AsterismState["config"],
  after: AsterismState["config"],
): void {
  if (before.gistSync?.gistId !== after.gistSync?.gistId ||
      (hasVerifiedGistWrite(before.gistSync) && !hasVerifiedGistWrite(after.gistSync))) snapshot.authorization = null;
  if (before.autoGistSync !== after.autoGistSync) snapshot.autoTurnedOff = !after.autoGistSync;
}

/**
 * What undoing an import may bring back. The data returns as it was, but not what was allowed or
 * still waiting for a sign-in that has changed since: the running app decides about that.
 */
export function restoreAfterImport(
  { state, authorization, accountChanged, autoTurnedOff }: PreImportSnapshot,
  running: AsterismState,
  verifiedLogin: string | undefined,
): AsterismState {
  if (accountChanged) {
    const { syncQueue: _syncQueue, ...rest } = withoutGist(state);
    const both = (enabled: (config: AsterismState["config"]) => boolean) => enabled(state.config) && enabled(running.config);
    return {
      ...rest,
      config: {
        ...rest.config,
        // A demo stays one, so that it is never written to GitHub.
        ...(verifiedLogin && state.config.mode === "live" && { me: verifiedLogin }),
        syncKeepToGithub: both(isSyncKeepToGithubEnabled),
        syncFollowToGithub: both((config) => config.syncFollowToGithub !== false),
        syncListsToGithub: both((config) => config.syncListsToGithub === true),
      } as StarSyncConfig,
    };
  }
  if (authorization !== authorizationRevision) return requireGistReview(removeLegacyGistPushes(state));
  return autoTurnedOff ? { ...state, config: { ...state.config, autoGistSync: false } } : state;
}

/** An upload that went out may have changed the Gist, unless GitHub clearly refused it. */
export const mayHaveWrittenGist = ({ ok, error }: { ok: boolean; error?: { code: string } }): boolean =>
  ok || error?.code === GIST_SYNC_ERROR_CODES.networkError || error?.code === GIST_SYNC_ERROR_CODES.publicGist ||
  error?.code === GIST_SYNC_ERROR_CODES.wrongOwner;

/** Link identity and credential generation outlive mutable ETags and auto-sync preferences. */
export function captureGistWriteAuthorization(
  access: Pick<GistStudioAccess, "getState" | "setState" | "getGeneration" | "getLinkGeneration" | "credentialSignal">,
  sessionIsActive: () => boolean = () => true,
) {
  const gistId = access.getState().config.gistSync?.gistId;
  const generation = access.getGeneration();
  const linkGeneration = access.getLinkGeneration?.();
  const authorization = getGistAuthorizationRevision();
  const isCurrent = () => sessionIsActive() && !access.credentialSignal?.aborted &&
    access.getGeneration() === generation && access.getLinkGeneration?.() === linkGeneration &&
    getGistAuthorizationRevision() === authorization && access.getState().config.gistSync?.gistId === gistId;

  return {
    isCurrent,
    invalidatePreview() {
      if (isCurrent()) invalidateGistDiscovery();
    },
    revokeIfRefused(error?: { code?: string; status?: number } | null): boolean {
      const denied = (error?.code === GIST_SYNC_ERROR_CODES.unauthorized && error.status === 401) ||
        error?.code === GIST_SYNC_ERROR_CODES.missingScope || error?.code === GIST_SYNC_ERROR_CODES.wrongOwner;
      return denied && revokeGistWrite(access, gistId, isCurrent, error?.code === GIST_SYNC_ERROR_CODES.wrongOwner);
    },
  };
}

/**
 * Returns candidates with a selection bound to the account and local data used for the search.
 * `accepted`: the yes this search checks right before the creation.
 */
export async function discoverSyncGists(
  source?: DiscoveryAccess,
  options: { onlyUnlinked?: boolean; accepted?: string } = {},
): Promise<GistDiscoveryResult> {
  const registered = source ? null : getGistStudioAccess();
  const current: DiscoveryAccess | null = source ?? registered;
  if (!current || (registered && !registered.hasAuth)) {
    throw { code: GIST_SYNC_ERROR_CODES.unauthorized };
  }
  const signal = current.signal ?? registered?.credentialSignal;
  const generation = current.getGeneration();
  const authorization = authorizationRevision;
  const original = current.getState().config.gistSync;
  const sessionIsActive = () => current.getGeneration() === generation &&
    !signal?.aborted && (!registered || (getGistStudioAccess() === registered && registered.hasAuth));
  const sameSession = () => sessionIsActive() && authorizationRevision === authorization;
  const writeAuthorization = captureGistWriteAuthorization({ ...current, credentialSignal: signal }, sameSession);
  const isCurrent = () => writeAuthorization.isCurrent() && current.getState().config.gistSync === original;
  if (options.onlyUnlinked && original?.gistId) return { gists: [], isCurrent, select: () => false };

  let completeEmptySearch: () => void;
  let ownerId: number;
  let gists: DiscoveredPrivateSyncGist[];
  let accountFailure: GistSyncError | undefined;
  try {
    const accountCheck = readGistAccount(current.http, { token: current.token, signal });
    completeEmptySearch = await beginGistRecoverySearch(accountCheck, signal, isCurrent, options.accepted);
    const account = await accountCheck;
    if (!isCurrent()) throw { code: "gist_sync.superseded" };
    if (!account.ok) {
      accountFailure = account.error;
      throw account.error;
    }
    ownerId = Number(account.id);
    const observed = observeGistOwner(current, signal, ownerId, true);
    if (!observed.ok) throw observed.error;
    gists = await discoverPrivateSyncGists({ token: current.token, http: current.http, signal, ownerId });
  } catch (error) {
    if (!writeAuthorization.isCurrent()) throw { code: "gist_sync.superseded" };
    const refusal = error as { code?: string; status?: number } | null;
    if (!writeAuthorization.revokeIfRefused(refusal)) writeAuthorization.invalidatePreview();
    if (accountFailure) {
      const revision = authorizationRevision;
      const link = current.getState().config.gistSync;
      rememberUnverifiedGistAccount(accountFailure, signal, () => sessionIsActive() &&
        authorizationRevision === revision && current.getState().config.gistSync === link);
    }
    throw error;
  }
  if (!isCurrent()) throw { code: "gist_sync.superseded" };
  if (gists.length === 0) completeEmptySearch();

  const candidates = new Set(gists.map(({ id }) => id));
  return {
    gists, isCurrent,
    select: (id) => {
      if (!isCurrent() || !candidates.has(id)) return false;
      const linked = original?.gistId === id && original.ownerId === ownerId
        ? original : { gistId: id, ownerId, writeVerified: false, reviewRequired: true };
      flushSync(() => current.setState((previous) => {
        if (!isCurrent() || previous.config.gistSync !== original || linked === original) return previous;
        const next = withoutGist(previous);
        return { ...next, config: { ...next.config, gistSync: linked } };
      }));
      if (!sameSession() || current.getState().config.gistSync !== linked) return false;
      if (linked !== original) {
        rememberGistAutoPending();
        rememberGistAutoHistoryReview();
        notifyStudio();
      }
      return true;
    },
  };
}
