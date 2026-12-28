import {
  GIST_SYNC_ERROR_CODES, pushToPrivateGist,
  type GistSyncHttpPort, type GistSyncPayload, type GistSyncPushResult,
} from "@asterism/core";

export const GIST_CREATE_PENDING_KEY = "asterism:gist-create-pending";
export const GIST_CREATE_UNKNOWN = "gist_sync.create_unknown" as const;
export const GIST_REVIEW_REQUIRED = "gist_sync.review_required" as const;

let inFlight = false;
const emptySearches = new WeakMap<AbortSignal, () => boolean>();
const blocked = {
  ok: false,
  error: { code: GIST_CREATE_UNKNOWN, message: "Search for the private Gist before creating another one." },
} as const;

export const gistCreateInFlight = () => inFlight;

export function rememberUncertainGistCreate(): void {
  try { localStorage.setItem(GIST_CREATE_PENDING_KEY, "pending"); }
  catch { /* Starting a POST requires writable storage. */ }
}

export function clearGistCreateRetry(signal: AbortSignal | undefined): void {
  if (signal) emptySearches.delete(signal);
}

/** An empty, complete search permits a deliberate retry in this credential session. */
export function noteEmptyGistSearch(signal: AbortSignal | undefined, isCurrent: () => boolean): void {
  if (signal && isCurrent() && !inFlight) emptySearches.set(signal, isCurrent);
}

export async function createPrivateGist(
  http: GistSyncHttpPort,
  payload: GistSyncPayload,
  token: string,
  session?: AbortSignal,
  isCurrent: () => boolean = () => true,
): Promise<GistSyncPushResult | typeof blocked> {
  if (inFlight || session?.aborted) return blocked;
  let previous: string | null;
  try {
    previous = localStorage.getItem(GIST_CREATE_PENDING_KEY);
  } catch {
    return blocked;
  }
  if (previous && (!session || !emptySearches.get(session)?.())) return blocked;
  inFlight = true;
  let attempted = false;
  try {
    const result = await pushToPrivateGist({
      async request(request) {
        // Write before dispatch so a crash or reload during POST cannot silently repeat it.
        localStorage.setItem(GIST_CREATE_PENDING_KEY, "pending");
        attempted = true;
        clearGistCreateRetry(session);
        return http.request(request);
      },
    }, payload, { token });
    if (!attempted) {
      return result.error?.code === GIST_SYNC_ERROR_CODES.networkError ? blocked : result;
    }
    const status = result.error?.status;
    const refused = status !== undefined && [400, 401, 403, 404, 405, 413, 422, 429].includes(status);
    if ((result.ok || refused) && !session?.aborted && isCurrent()) {
      // An older unresolved create may belong to another account. Only a fresh search in
      // the current session authorizes a retry, even after another account writes a Gist.
      try {
        if (!previous) localStorage.removeItem(GIST_CREATE_PENDING_KEY);
      } catch {
        // Keep the conservative barrier if local storage cannot be changed.
      }
      return result;
    }
    return blocked;
  } finally {
    inFlight = false;
  }
}
