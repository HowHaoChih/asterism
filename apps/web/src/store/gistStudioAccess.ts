/**
 * What the Gist sync studio needs from the running store. The studio loads on demand from Settings;
 * registering here spares the app shell a set of props for a dialog that is rarely open.
 */
import type { Dispatch, SetStateAction } from "react";
import {
  discoverPrivateSyncGists,
  GIST_SYNC_ERROR_CODES,
  type AsterismState,
  type DiscoveredPrivateSyncGist,
  type GistSyncHttpPort,
} from "@asterism/core";
import { rememberGistAutoHistoryReview, rememberGistAutoPending } from "./gistAutoStatus";
import { clearGistCreateRetry, gistCreateInFlight, noteEmptyGistSearch } from "./gistCreateRecovery";
import { withoutGist } from "./gistSyncMeta";
import type { GistSyncActionResult } from "./useStarManager";

export interface GistStudioAccess {
  /** Reads bypass the HTTP cache. */
  http: GistSyncHttpPort;
  /** Empty when the local bridge or the desktop shell adds the token itself. */
  token: string;
  hasAuth: boolean;
  credentialSignal?: AbortSignal;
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

function notifyStudio(): void {
  discoveryRevision++;
  listeners.forEach((listener) => listener());
}

export function invalidateGistDiscovery(): void {
  authorizationRevision++;
  notifyStudio();
}

export function subscribeGistStudio(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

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

type DiscoveryAccess = Pick<GistStudioAccess, "http" | "token" | "getState" | "setState" | "getGeneration"> & {
  signal?: AbortSignal;
};

/** Returns candidates with a selection bound to the account and local data used for the search. */
export async function discoverSyncGists(
  source?: DiscoveryAccess,
  options: { onlyUnlinked?: boolean; replacingLink?: boolean } = {},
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
  const originalLink = options.replacingLink ? undefined : original?.gistId;
  const sameSession = () => current.getGeneration() === generation && authorizationRevision === authorization &&
    !signal?.aborted && (!registered || (getGistStudioAccess() === registered && registered.hasAuth));
  const isCurrent = () => sameSession() && current.getState().config.gistSync === original;
  if (options.onlyUnlinked && originalLink) return { gists: [], isCurrent, select: () => false };

  const recovering = !gistCreateInFlight();
  clearGistCreateRetry(signal);
  const gists = await discoverPrivateSyncGists({
    token: current.token, http: current.http, signal,
  });
  if (!sameSession() || (!options.replacingLink && !isCurrent())) throw { code: "gist_sync.superseded" };
  if (recovering && !gists.length && isCurrent()) noteEmptyGistSearch(signal, isCurrent);

  // Snapshot the eligible IDs so changing the returned rows cannot authorize another ID.
  const candidates = new Set(gists.map(({ id }) => id));
  return {
    gists, isCurrent,
    select: (id) => {
      if (!sameSession() || !candidates.has(id) || (!options.replacingLink && !isCurrent())) return false;
      const linkedId = current.getState().config.gistSync?.gistId;
      if (!options.replacingLink && linkedId !== originalLink) return false;
      if (linkedId === id && !options.replacingLink) return true;
      rememberGistAutoPending();
      rememberGistAutoHistoryReview();
      current.setState((previous) => {
        if (!sameSession() || (options.replacingLink ? previous.config.gistSync?.gistId !== undefined
          : previous.config.gistSync !== original)) return previous;
        const next = withoutGist(previous);
        return { ...next, config: { ...next.config, gistSync: { gistId: id, writeVerified: false, reviewRequired: true } } };
      });
      return true;
    },
  };
}
