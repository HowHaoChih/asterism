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
  /** One gist request chain at a time, shared by manual and background sync. */
  runExclusive: <T>(
    direction: "push" | "pull",
    task: (generation: number) => Promise<T>,
  ) => Promise<T | Extract<GistSyncActionResult, { ok: false }>>;
}

let access: GistStudioAccess | null = null;

/** Called by the store. Returns a function that unregisters it. */
export function registerGistStudio(next: GistStudioAccess): () => void {
  access = next;
  return () => {
    if (access === next) access = null;
  };
}

export function getGistStudioAccess(): GistStudioAccess | null {
  return access;
}


export interface GistDiscoveryResult {
  gists: DiscoveredPrivateSyncGist[];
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
  const originalLink = options.replacingLink ? undefined : current.getState().config.gistSync?.gistId;
  const canSelect = () => current.getGeneration() === generation &&
    !signal?.aborted && (!registered || getGistStudioAccess() === registered);
  if (options.onlyUnlinked && originalLink) return { gists: [], select: () => false };

  const gists = await discoverPrivateSyncGists({
    token: current.token, http: current.http, signal,
  });
  if (!canSelect()) throw { code: "gist_sync.superseded" };

  // Snapshot the eligible IDs so changing the returned rows cannot authorize another ID.
  const candidates = new Set(gists.map(({ id }) => id));
  return {
    gists,
    select: (id) => {
      if (!canSelect() || !candidates.has(id)) return false;
      const linkedId = current.getState().config.gistSync?.gistId;
      if (!options.replacingLink && linkedId !== originalLink) return false;
      if (linkedId === id && !options.replacingLink) return true;
      rememberGistAutoPending();
      rememberGistAutoHistoryReview();
      current.setState((previous) => {
        if (!canSelect() || previous.config.gistSync?.gistId !== originalLink) return previous;
        const next = withoutGist(previous);
        return { ...next, config: { ...next.config, gistSync: { gistId: id } } };
      });
      return true;
    },
  };
}
