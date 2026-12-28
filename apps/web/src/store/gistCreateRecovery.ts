import {
  GIST_SYNC_ERROR_CODES, pushToPrivateGist, readGistAccount,
  type GistSyncError, type GistSyncHttpPort, type GistSyncPayload, type GistSyncPushResult,
} from "@asterism/core";

export const GIST_CREATE_PENDING_KEY = "asterism:gist-create-pending";
export const GIST_CREATE_UNKNOWN = "gist_sync.create_unknown" as const;
export const GIST_REVIEW_REQUIRED = "gist_sync.review_required" as const;

/** A native request may outlive the page that sent it. It has timed out long before this. */
const IN_FLIGHT_MS = 60_000;

/** The stored attempt this holds for, and the sign-in and data it was found out with. */
type Finding = { marker: string; session: AbortSignal | undefined; isCurrent: () => boolean };
/** A complete empty search of the same account came after the attempt. */
let retry: Finding | undefined;
/** The attempt belongs to another account. */
let foreign: Finding | undefined;
let inFlight = false;
let searchRevision = 0;

const blocked = {
  ok: false,
  error: { code: GIST_CREATE_UNKNOWN, message: "Search for the private Gist before creating another one." },
} as const;

/** `pending`: no answer yet. `unknown`: the request is over without a clear one. */
type Phase = "pending" | "unknown";
const markerOf = (phase: Phase, id: string, account: string, startedAt: number) =>
  [phase, id, account, startedAt].join(":");

/** Null for a marker that does not say whose attempt it was. */
function readMarker(marker: string): { account: string; settled: boolean } | null {
  const [, phase, account, startedAt] = /^(pending|unknown):[0-9a-f-]+:([1-9]\d*):(\d+)$/.exec(marker) ?? [];
  if (!phase) return null;
  return { account, settled: phase === "unknown" || Math.abs(Date.now() - Number(startedAt)) > IN_FLIGHT_MS };
}

const holds = (finding: Finding | undefined, marker: string, session: AbortSignal | undefined) =>
  finding !== undefined && finding.marker === marker && finding.session === session &&
  !session?.aborted && finding.isCurrent();

export function rememberUncertainGistCreate(): void {
  try {
    if (!localStorage.getItem(GIST_CREATE_PENDING_KEY)) {
      localStorage.setItem(GIST_CREATE_PENDING_KEY, "legacy");
    }
  } catch { /* Starting a POST requires writable storage. */ }
}

export function invalidateGistCreateRetry(): void {
  retry = undefined;
  foreign = undefined;
  searchRevision++;
}

/**
 * Call before the first GET of a search, and the result once that search was complete and empty.
 * Only then, and only for the account that made the attempt, may it be repeated.
 */
export async function beginGistRecoverySearch(
  { http, token, signal: session }: { http: GistSyncHttpPort; token: string; signal?: AbortSignal },
  isCurrent: () => boolean,
): Promise<() => void> {
  invalidateGistCreateRetry();
  const revision = searchRevision;
  const nothing = () => {};
  let marker: string | null;
  try {
    marker = localStorage.getItem(GIST_CREATE_PENDING_KEY);
  } catch {
    return nothing;
  }
  const attempt = marker && !inFlight ? readMarker(marker) : null;
  if (!marker || !attempt) return nothing;
  const account = await readGistAccount(http, { token, signal: session });
  const finding: Finding = { marker, session, isCurrent };
  if (!account.ok || searchRevision !== revision || !isCurrent()) return nothing;
  if (account.id !== attempt.account) {
    foreign = finding;
    return nothing;
  }
  if (!attempt.settled) return nothing;
  return () => {
    if (searchRevision === revision && !inFlight && isCurrent()) retry = finding;
  };
}

/**
 * `search`: the last creation has no clear answer, and only a search from now on may allow another.
 * `retry`: that search was complete and empty. `locked`: the attempt is not known to be one of this
 * account, so no search with it can tell.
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
  if (holds(retry, marker, session)) return "retry";
  return !readMarker(marker) || holds(foreign, marker, session) ? "locked" : "search";
}

/** These leave open who the account is, but not whether the token works. */
const UNNAMED: ReadonlySet<string> = new Set([
  GIST_SYNC_ERROR_CODES.missingScope, GIST_SYNC_ERROR_CODES.notFound, GIST_SYNC_ERROR_CODES.invalidPayload,
]);

/** `acceptDuplicate`: the reader was told that an earlier attempt may still show up, and said yes. */
export async function createPrivateGist(
  http: GistSyncHttpPort,
  payload: GistSyncPayload,
  token: string,
  session?: AbortSignal,
  isCurrent: () => boolean = () => true,
  acceptDuplicate = false,
): Promise<GistSyncPushResult | typeof blocked | { ok: false; error: GistSyncError }> {
  if (inFlight || session?.aborted || !isCurrent()) return blocked;
  let previous: string | null;
  try {
    previous = localStorage.getItem(GIST_CREATE_PENDING_KEY);
  } catch {
    return blocked;
  }
  if (previous && !(acceptDuplicate && holds(retry, previous, session))) return blocked;
  // Consume consent at entry. The next search must follow the outcome of this attempt.
  invalidateGistCreateRetry();
  inFlight = true;
  try {
    const owner = await readGistAccount(http, { token, signal: session });
    if (session?.aborted || !isCurrent()) return blocked;
    if (!owner.ok && !UNNAMED.has(owner.error.code)) return owner;
    const account = owner.ok ? owner.id : "";
    if (previous && readMarker(previous)?.account !== account) return blocked;
    // Without a named account this attempt cannot be repeated from here if its answer gets lost.
    const id = crypto.randomUUID();
    const startedAt = Date.now();
    const pending = markerOf("pending", id, account, startedAt);
    let attempted = false;
    const result = await pushToPrivateGist({
      async request(request) {
        if (localStorage.getItem(GIST_CREATE_PENDING_KEY) !== previous || !isCurrent()) {
          throw new Error("The Gist create attempt was superseded.");
        }
        // Across reloads, keep only this ID, the public number of the account, the phase and the time.
        localStorage.setItem(GIST_CREATE_PENDING_KEY, pending);
        attempted = true;
        return http.request(request);
      },
    }, payload, { token });
    if (!attempted) {
      return result.error?.code === GIST_SYNC_ERROR_CODES.networkError ? blocked : result;
    }

    const status = result.error?.status;
    const refused = status !== undefined && [400, 401, 403, 404, 405, 413, 422, 429].includes(status);
    const current = !session?.aborted && isCurrent();
    try {
      if (localStorage.getItem(GIST_CREATE_PENDING_KEY) !== pending) return blocked;
      if ((result.ok || refused) && current) {
        // After a refusal the earlier request is still uncertain. Require another search for it.
        if (refused && previous) localStorage.setItem(GIST_CREATE_PENDING_KEY, previous);
        else localStorage.removeItem(GIST_CREATE_PENDING_KEY);
        return result;
      }
      // A request that was only given up on here may still arrive, so it stays pending.
      if (!session?.aborted) {
        localStorage.setItem(GIST_CREATE_PENDING_KEY, markerOf("unknown", id, account, startedAt));
      }
    } catch {
      // A storage failure leaves the durable pending marker in place.
    }
    return blocked;
  } catch {
    return blocked;
  } finally {
    inFlight = false;
  }
}
