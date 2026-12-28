import {
  GIST_SYNC_ERROR_CODES, pushToPrivateGist,
  type GistSyncHttpPort, type GistSyncPayload, type GistSyncPushResult,
} from "@asterism/core";

export const GIST_CREATE_PENDING_KEY = "asterism:gist-create-pending";
export const GIST_CREATE_UNKNOWN = "gist_sync.create_unknown" as const;
export const GIST_REVIEW_REQUIRED = "gist_sync.review_required" as const;

type UnknownAttempt = { id: string; session: AbortSignal; isCurrent: () => boolean };
let unknownAttempt: UnknownAttempt | undefined;
let inFlight = false;
let searchRevision = 0;
let authorizationRevision = 0;
let retry: { attempt: UnknownAttempt; isCurrent: () => boolean } | undefined;

const blocked = {
  ok: false,
  error: { code: GIST_CREATE_UNKNOWN, message: "Search for the private Gist before creating another one." },
} as const;

const pendingMarker = (id: string) => "pending:" + id;
const unknownMarker = (id: string) => "unknown:" + id;

export function rememberUncertainGistCreate(): void {
  try {
    if (!localStorage.getItem(GIST_CREATE_PENDING_KEY)) {
      localStorage.setItem(GIST_CREATE_PENDING_KEY, "legacy");
    }
  } catch { /* Starting a POST requires writable storage. */ }
}

export function invalidateGistCreateRetry(): void {
  retry = undefined;
  unknownAttempt = undefined;
  searchRevision++;
  authorizationRevision++;
}

/** Capture an already-unknown attempt before issuing the first GET. */
export function beginGistRecoverySearch(session: AbortSignal | undefined, isCurrent: () => boolean): () => void {
  retry = undefined;
  const revision = ++searchRevision;
  const attempt = unknownAttempt;
  if (!attempt || inFlight || attempt.session !== session || !attempt.isCurrent()) return () => {};
  try {
    if (localStorage.getItem(GIST_CREATE_PENDING_KEY) !== unknownMarker(attempt.id)) return () => {};
  } catch {
    return () => {};
  }
  return () => {
    if (searchRevision === revision && unknownAttempt === attempt && !inFlight &&
      !session?.aborted && isCurrent() && attempt.isCurrent()) {
      retry = { attempt, isCurrent };
    }
  };
}

/**
 * `search`: the last creation has no clear answer, and only a search from now on may allow another.
 * `retry`: that search was complete and empty. `locked`: a reload or another sign-in came between,
 * so no search of this device can tell any more.
 */
export type GistCreateStatus = "clear" | "search" | "retry" | "locked";

export function getGistCreateStatus(session: AbortSignal | undefined): GistCreateStatus {
  let marker: string | null;
  try {
    marker = localStorage.getItem(GIST_CREATE_PENDING_KEY);
  } catch {
    return "locked";
  }
  if (!marker) return "clear";
  const live = (attempt: UnknownAttempt | undefined) =>
    attempt !== undefined && attempt.session === session && marker === unknownMarker(attempt.id) && attempt.isCurrent();
  if (retry && live(retry.attempt) && retry.isCurrent()) return "retry";
  return inFlight || live(unknownAttempt) ? "search" : "locked";
}

export async function createPrivateGist(
  http: GistSyncHttpPort,
  payload: GistSyncPayload,
  token: string,
  session?: AbortSignal,
  isCurrent: () => boolean = () => true,
): Promise<GistSyncPushResult | typeof blocked> {
  if (inFlight || session?.aborted || !isCurrent()) return blocked;
  let previous: string | null;
  let id: string;
  try {
    previous = localStorage.getItem(GIST_CREATE_PENDING_KEY);
    if (previous && (!retry || retry.attempt.session !== session ||
      previous !== unknownMarker(retry.attempt.id) || !retry.isCurrent() || !retry.attempt.isCurrent())) return blocked;
    id = crypto.randomUUID();
  } catch {
    return blocked;
  }
  const priorAttempt = retry?.attempt;
  // Consume consent at entry. The next scan must follow the outcome of this new ID.
  invalidateGistCreateRetry();
  const authorization = authorizationRevision;
  inFlight = true;
  let attempted = false;
  try {
    const result = await pushToPrivateGist({
      async request(request) {
        if (localStorage.getItem(GIST_CREATE_PENDING_KEY) !== previous || !isCurrent()) {
          throw new Error("The Gist create attempt was superseded.");
        }
        // Keep only this non-secret ID and its phase across reloads.
        localStorage.setItem(GIST_CREATE_PENDING_KEY, pendingMarker(id));
        attempted = true;
        return http.request(request);
      },
    }, payload, { token });
    if (!attempted) {
      if (authorization === authorizationRevision && priorAttempt?.isCurrent()) unknownAttempt = priorAttempt;
      return result.error?.code === GIST_SYNC_ERROR_CODES.networkError ? blocked : result;
    }

    const status = result.error?.status;
    const refused = status !== undefined && [400, 401, 403, 404, 405, 413, 422, 429].includes(status);
    const current = !session?.aborted && isCurrent();
    try {
      if (localStorage.getItem(GIST_CREATE_PENDING_KEY) !== pendingMarker(id)) return blocked;
      if ((result.ok || refused) && current) {
        if (refused && previous && priorAttempt) {
          // The earlier request is still uncertain. Require another search for it.
          localStorage.setItem(GIST_CREATE_PENDING_KEY, previous);
          if (authorization === authorizationRevision) unknownAttempt = priorAttempt;
        } else {
          localStorage.removeItem(GIST_CREATE_PENDING_KEY);
        }
        return result;
      }
      localStorage.setItem(GIST_CREATE_PENDING_KEY, unknownMarker(id));
      // A newer search may have started during POST. It cannot authorize recovery,
      // but it also must not prevent a fresh search after this outcome.
      if (session && current && authorization === authorizationRevision) unknownAttempt = { id, session, isCurrent };
    } catch {
      // A storage failure leaves the durable pending marker in place.
    }
    return blocked;
  } finally {
    inFlight = false;
  }
}
