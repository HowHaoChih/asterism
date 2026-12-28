import {
  GIST_SYNC_ERROR_CODES, pushToPrivateGist, readGistAccount,
  type GistSyncError, type GistSyncHttpPort, type GistSyncPayload, type GistSyncPushResult,
} from "@asterism/core";

export const GIST_CREATE_PENDING_KEY = "asterism:gist-create-pending";
export const GIST_CREATE_UNKNOWN = "gist_sync.create_unknown" as const;
export const GIST_REVIEW_REQUIRED = "gist_sync.review_required" as const;

/** A native request may outlive the page that sent it. It has timed out long before this. */
const IN_FLIGHT_MS = 60_000;

/** A complete empty search, and what was stored about an unclear creation of its account then. */
type Grant = {
  account: string;
  marker: string | null;
  session: AbortSignal | undefined;
  isCurrent: () => boolean;
};
let grant: Grant | undefined;
/** The last complete empty search was made with a credential GitHub names no account for. */
let unnamed: Pick<Grant, "session" | "isCurrent"> | undefined;
let inFlight = false;
/** The account of the creation in flight, once GitHub has named it. */
let creating: string | undefined;
/** The outcome of this account's creation is still open. Another account need not wait for it. */
const isCreating = (account: string) => inFlight && (creating === undefined || creating === account);
let searchRevision = 0;

const blocked = {
  ok: false,
  error: { code: GIST_CREATE_UNKNOWN, message: "Search for the private Gist before creating another one." },
} as const;

/** `pending`: no answer yet. `unknown`: the request is over without a clear one. */
const markerOf = (phase: "pending" | "unknown", id: string, startedAt: number) => [phase, id, startedAt].join(":");

/** Whether the request can no longer arrive; null for a marker this version did not write. */
function isSettled(marker: string): boolean | null {
  const [, phase, startedAt] = /^(pending|unknown):[0-9a-f-]+:(\d+)$/.exec(marker) ?? [];
  if (!phase) return null;
  return phase === "unknown" || Math.abs(Date.now() - Number(startedAt)) > IN_FLIGHT_MS;
}

/** Each account has its own entry, named by its public number. The one without is for an unknown account. */
const UNKNOWN_ACCOUNT = "";
const keyOf = (account: string) => account ? `${GIST_CREATE_PENDING_KEY}:${account}` : GIST_CREATE_PENDING_KEY;

/** The unclear creations on this device by account. One that cannot be read may be of any account. */
function readAttempts(): Map<string, string> {
  const attempts = new Map<string, string>();
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (key !== GIST_CREATE_PENDING_KEY && !key?.startsWith(GIST_CREATE_PENDING_KEY + ":")) continue;
    const marker = localStorage.getItem(key) ?? "";
    const account = key.slice(GIST_CREATE_PENDING_KEY.length + 1);
    const readable = /^[1-9]\d*$/.test(account) && isSettled(marker) !== null;
    attempts.set(readable ? account : UNKNOWN_ACCOUNT, marker);
  }
  return attempts;
}

const idOf = (marker: string) => marker.split(":")[1];

const holds = (given: Grant | undefined, attempts: Map<string, string>, session: AbortSignal | undefined): given is Grant =>
  given !== undefined && !attempts.has(UNKNOWN_ACCOUNT) && given.marker === (attempts.get(given.account) ?? null) &&
  given.session === session && !session?.aborted && given.isCurrent();

export function rememberUncertainGistCreate(): void {
  try {
    if (!localStorage.getItem(GIST_CREATE_PENDING_KEY)) {
      localStorage.setItem(GIST_CREATE_PENDING_KEY, "legacy");
    }
  } catch { /* Starting a POST requires writable storage. */ }
}

export function invalidateGistCreateRetry(): void {
  grant = undefined;
  unnamed = undefined;
  searchRevision++;
}

/**
 * Call before the first GET of a search, and the result once that search was complete and empty.
 * While this device has an unclear creation, only that lets the account of the search create.
 *
 * A refused sign-in throws at once. When the account could not be checked for another reason, the
 * search may still find something, but the callback throws: without the account, empty is no answer.
 */
export async function beginGistRecoverySearch(
  { http, token, signal: session }: { http: GistSyncHttpPort; token: string; signal?: AbortSignal },
  isCurrent: () => boolean,
): Promise<() => void> {
  invalidateGistCreateRetry();
  const revision = searchRevision;
  const nothing = () => {};
  let attempts: Map<string, string>;
  try {
    attempts = readAttempts();
  } catch {
    return nothing;
  }
  if (attempts.size === 0 || attempts.has(UNKNOWN_ACCOUNT)) return nothing;
  const account = await readGistAccount(http, { token, signal: session });
  if (!account.ok) {
    const { error } = account;
    if (error.status === 401) throw error;
    return () => {
      if (!UNNAMED.has(error.code)) throw error;
      if (searchRevision === revision) unnamed = { session, isCurrent };
    };
  }
  const marker = attempts.get(account.id) ?? null;
  if (isCreating(account.id) || (marker && !isSettled(marker))) return nothing;
  return () => {
    if (searchRevision === revision && !isCreating(account.id) && isCurrent()) {
      grant = { account: account.id, marker, session, isCurrent };
    }
  };
}

/**
 * `clear`: this account may create. `search`: it has to search first, because of an unclear creation.
 * `retry`: that creation was its own, and the search was complete and empty. `locked`: nobody knows
 * whose creation it was, so no search can tell. `unnamed`: GitHub does not say whose sign-in this is,
 * so another one is needed. Nothing here says that another account has an unclear creation.
 */
export type GistCreateStatus = "clear" | "search" | "retry" | "locked" | "unnamed";

export function getGistCreateStatus(session: AbortSignal | undefined): GistCreateStatus {
  try {
    const attempts = readAttempts();
    if (attempts.size === 0) return "clear";
    if (attempts.has(UNKNOWN_ACCOUNT)) return "locked";
    if (holds(grant, attempts, session)) return grant.marker ? "retry" : "clear";
    return unnamed && unnamed.session === session && unnamed.isCurrent() ? "unnamed" : "search";
  } catch {
    return "locked";
  }
}

/** The attempt that may be repeated now. The reader's yes is for this one only. */
export function getGistCreateAttempt(session: AbortSignal | undefined): string | null {
  try {
    return holds(grant, readAttempts(), session) && grant.marker ? idOf(grant.marker) : null;
  } catch {
    return null;
  }
}

/** These leave open who the account is, but not whether the token works. */
const UNNAMED: ReadonlySet<string> = new Set([
  GIST_SYNC_ERROR_CODES.missingScope, GIST_SYNC_ERROR_CODES.notFound, GIST_SYNC_ERROR_CODES.invalidPayload,
]);

/** `acceptedAttempt`: the reader was told that this earlier one may still show up, and said yes. */
export async function createPrivateGist(
  http: GistSyncHttpPort,
  payload: GistSyncPayload,
  token: string,
  session?: AbortSignal,
  isCurrent: () => boolean = () => true,
  acceptedAttempt?: string,
): Promise<GistSyncPushResult | typeof blocked | { ok: false; error: GistSyncError }> {
  if (inFlight || session?.aborted || !isCurrent()) return blocked;
  let given: Grant | undefined;
  try {
    const attempts = readAttempts();
    if (attempts.size > 0) {
      if (!holds(grant, attempts, session) || (grant.marker && idOf(grant.marker) !== acceptedAttempt)) return blocked;
      given = grant;
    }
  } catch {
    return blocked;
  }
  // Consume consent at entry. The next search must follow the outcome of this attempt.
  invalidateGistCreateRetry();
  const revision = searchRevision;
  inFlight = true;
  try {
    const owner = await readGistAccount(http, { token, signal: session });
    if (session?.aborted || !isCurrent()) return blocked;
    if (!owner.ok && !UNNAMED.has(owner.error.code)) return owner;
    const account = owner.ok ? owner.id : UNKNOWN_ACCOUNT;
    if (given && given.account !== account) return blocked;
    creating = account;
    const previous = given?.marker ?? null;
    const key = keyOf(account);
    // Without a named account this attempt cannot be repeated from here if its answer gets lost.
    const id = crypto.randomUUID();
    const startedAt = Date.now();
    const pending = markerOf("pending", id, startedAt);
    let attempted = false;
    const result = await pushToPrivateGist({
      async request(request) {
        // Another window may have started one since, or a newer search may know better. An account without a number could be any of them.
        const attempts = readAttempts();
        if (attempts.has(UNKNOWN_ACCOUNT) || (!account && attempts.size > 0) ||
          (attempts.get(account) ?? null) !== previous || (given && searchRevision !== revision) || !isCurrent()) {
          throw new Error("The Gist create attempt was superseded.");
        }
        // Across reloads, keep only this ID, the public number of the account, the phase and the time.
        localStorage.setItem(key, pending);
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
      if (localStorage.getItem(key) !== pending) return blocked;
      if ((result.ok || refused) && current) {
        // After a refusal the earlier request is still uncertain. Require another search for it.
        if (refused && previous) localStorage.setItem(key, previous);
        else localStorage.removeItem(key);
        return result;
      }
      // A request that was only given up on here may still arrive, so it stays pending.
      if (!session?.aborted) {
        localStorage.setItem(key, markerOf("unknown", id, startedAt));
      }
    } catch {
      // A storage failure leaves the durable pending marker in place.
    }
    return blocked;
  } catch {
    return blocked;
  } finally {
    inFlight = false;
    creating = undefined;
  }
}
