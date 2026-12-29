import {
  GIST_SYNC_ERROR_CODES, pushToPrivateGist, readGistAccount, type GistAccountResult,
  type AsterismState, type GistSyncError, type GistSyncHttpPort, type GistSyncPayload, type GistSyncPushResult,
} from "@asterism/core";

export const GIST_CREATE_PENDING_KEY = "asterism:gist-create-pending";
/** Per account, the last creation it began in spite of an old upload of an unknown account. */
export const GIST_CREATE_RECOVERED_KEY = "asterism:gist-create-recovered";
export const GIST_CREATE_UNKNOWN = "gist_sync.create_unknown" as const;
/** GitHub does not say whose sign-in this is, so nothing is created with it. */
export const GIST_ACCOUNT_UNKNOWN = "gist_sync.account_unknown" as const;
export const GIST_REVIEW_REQUIRED = "gist_sync.review_required" as const;

/** A native request may outlive the page that sent it. It has timed out long before this. */
const IN_FLIGHT_MS = 60_000;

/** A complete empty search, and what was stored then about unclear creations. */
type Grant = {
  /** This search. A yes to an old upload is only good for the search it was given after. */
  id: string;
  account: string;
  /** The unclear creation of this account. */
  marker: string | null;
  /** The old uploads of an unknown account, and what this account last created in spite of them. */
  legacy: string | null;
  recovered: string | null;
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
const keyOf = (account: string) => `${GIST_CREATE_PENDING_KEY}:${account}`;
const recoveredKeyOf = (account: string) => `${GIST_CREATE_RECOVERED_KEY}:${account}`;
/**
 * What the queue of an earlier version leaves in the entry without an account: one part per queued
 * upload, so that another one makes it another record. It is never removed, as nobody knows whose it is.
 */
const LEGACY = "legacy";
const isLegacy = (marker: string) => marker === LEGACY || marker.startsWith(LEGACY + ":");

/** The unclear creations on this device by account. One that cannot be read may be of any account. */
function readAttempts(): Map<string, string> {
  const attempts = new Map<string, string>();
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (key !== GIST_CREATE_PENDING_KEY && !key?.startsWith(GIST_CREATE_PENDING_KEY + ":")) continue;
    const marker = localStorage.getItem(key) ?? "";
    if (key === GIST_CREATE_PENDING_KEY && isLegacy(marker)) {
      attempts.set(LEGACY, marker);
      continue;
    }
    const account = key.slice(GIST_CREATE_PENDING_KEY.length + 1);
    const readable = /^[1-9]\d*$/.test(account) && isSettled(marker) !== null;
    attempts.set(readable ? account : UNKNOWN_ACCOUNT, marker);
  }
  return attempts;
}

const idOf = (marker: string) => marker.split(":")[1];

type Stored = Pick<Grant, "marker" | "legacy" | "recovered">;
const storedFor = (account: string, attempts: Map<string, string>): Stored => ({
  marker: attempts.get(account) ?? null,
  legacy: attempts.get(LEGACY) ?? null,
  recovered: localStorage.getItem(recoveredKeyOf(account)),
});
const isSame = (a: Stored, b: Stored) =>
  a.marker === b.marker && a.legacy === b.legacy && a.recovered === b.recovered;

const holds = (given: Grant | undefined, attempts: Map<string, string>, session: AbortSignal | undefined): given is Grant =>
  given !== undefined && !attempts.has(UNKNOWN_ACCOUNT) && isSame(given, storedFor(given.account, attempts)) &&
  given.session === session && !session?.aborted && given.isCurrent();

/** What the reader has to agree to before this grant is good for a creation. */
const consentFor = ({ id, marker, legacy }: Grant): string | null => legacy ? id : marker && idOf(marker);

/**
 * Earlier versions queued an upload that was limited or got no answer. Without a linked Gist it may
 * have created one, for an account the queue does not name. Returns whether the state has such an upload.
 */
export function rememberUncertainGistCreate({ config, syncQueue }: Pick<AsterismState, "config" | "syncQueue">): boolean {
  const uploads = config.gistSync?.gistId ? [] : syncQueue?.items.filter((item) => item.kind === "push_gist") ?? [];
  if (uploads.length === 0) return false;
  try {
    const marker = localStorage.getItem(GIST_CREATE_PENDING_KEY);
    if (!marker || isLegacy(marker)) {
      // The queue kept one item per kind, whose id stayed the same when it was queued or tried again.
      const parts = uploads.map(({ id, enqueuedAt, attempts }) =>
        [id.replace(/[^\w-]/g, "_"), Date.parse(enqueuedAt), attempts].join("."));
      const next = [LEGACY, ...new Set([...(marker?.split(":").slice(1) ?? []), ...parts])].join(":");
      if (next !== marker) localStorage.setItem(GIST_CREATE_PENDING_KEY, next);
    }
  } catch { /* Starting a POST requires writable storage. */ }
  return true;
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
 * An account check that failed cannot establish permission to retry a creation.
 *
 * `accepted`: this is the check right before a creation the reader said yes to. The yes stays good
 * if nothing it was about has changed; any other search needs a new one.
 */
export async function beginGistRecoverySearch(
  accountCheck: Promise<GistAccountResult>,
  session: AbortSignal | undefined,
  isCurrent: () => boolean,
  accepted?: string,
): Promise<() => void> {
  const previous = grant;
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
  const account = await accountCheck;
  if (!account.ok) return nothing;
  const accountId = account.id;
  const stored = storedFor(accountId, attempts);
  if (isCreating(accountId) || (stored.marker && !isSettled(stored.marker))) return nothing;
  const checked = previous?.id === accepted && holds(previous, attempts, session) && previous.account === accountId;
  const id = checked ? previous.id : crypto.randomUUID();
  return () => {
    if (searchRevision === revision && !isCreating(accountId) && isCurrent()) {
      grant = { id, account: accountId, ...stored, session, isCurrent };
    }
  };
}

/** A failed account check can explain a blocked retry without restoring its consent. */
export function rememberUnverifiedGistAccount(
  error: GistSyncError, session: AbortSignal | undefined, isCurrent: () => boolean,
): void {
  if (!UNNAMED.has(error.code) || !isCurrent()) return;
  try {
    const attempts = readAttempts();
    if (attempts.size > 0 && !attempts.has(UNKNOWN_ACCOUNT)) unnamed = { session, isCurrent };
  } catch {
    // The read failure is reported as locked by getGistCreateStatus.
  }
}

/**
 * `clear`: this account may create. `search`: it has to search first, because of an unclear creation.
 * `retry`: that creation was its own, and the search was complete and empty. `legacy`: the same
 * after an old upload that may have been for any account. `locked`: an entry cannot be read, so no
 * search can tell. `unnamed`: GitHub does not say whose sign-in this is, so another one is needed.
 * Nothing here says that another account has an unclear creation.
 */
export type GistCreateStatus = "clear" | "search" | "retry" | "legacy" | "locked" | "unnamed";

export function getGistCreateStatus(session: AbortSignal | undefined): GistCreateStatus {
  try {
    const attempts = readAttempts();
    if (attempts.size === 0) return "clear";
    if (attempts.has(UNKNOWN_ACCOUNT)) return "locked";
    if (holds(grant, attempts, session)) return grant.legacy ? "legacy" : grant.marker ? "retry" : "clear";
    return unnamed && unnamed.session === session && unnamed.isCurrent() ? "unnamed" : "search";
  } catch {
    return "locked";
  }
}

/** What the reader may agree to now: to repeat this attempt, or to create after this search. */
export function getGistCreateAttempt(session: AbortSignal | undefined): string | null {
  try {
    return holds(grant, readAttempts(), session) ? consentFor(grant) : null;
  } catch {
    return null;
  }
}

/** These leave open who the account is, but not whether the token works. */
const UNNAMED: ReadonlySet<string> = new Set([
  GIST_SYNC_ERROR_CODES.missingScope, GIST_SYNC_ERROR_CODES.notFound, GIST_SYNC_ERROR_CODES.invalidPayload,
]);

/** `acceptedAttempt`: from `getGistCreateAttempt`. The reader knows that the earlier Gist may still show up. */
export async function createPrivateGist(
  http: GistSyncHttpPort,
  payload: GistSyncPayload,
  token: string,
  session?: AbortSignal,
  isCurrent: () => boolean = () => true,
  acceptedAttempt?: string,
): Promise<GistSyncPushResult | typeof blocked | { ok: false; error: GistSyncError | { code: typeof GIST_ACCOUNT_UNKNOWN; message: string; status?: undefined } }> {
  if (inFlight || session?.aborted || !isCurrent()) return blocked;
  let given: Grant | undefined;
  try {
    const attempts = readAttempts();
    if (attempts.size > 0) {
      if (!holds(grant, attempts, session)) return blocked;
      const consent = consentFor(grant);
      if (consent && consent !== acceptedAttempt) return blocked;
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
    if (!owner.ok) {
      // An answer lost now could never be told apart from the ones of other accounts.
      return UNNAMED.has(owner.error.code)
        ? { ok: false, error: { code: GIST_ACCOUNT_UNKNOWN, message: "GitHub did not say which account this is." } } : owner;
    }
    const account = owner.id;
    if (given && given.account !== account) return blocked;
    creating = account;
    const expected: Stored = given ?? storedFor(account, new Map());
    const previous = expected.marker;
    const key = keyOf(account);
    const id = crypto.randomUUID();
    const startedAt = Date.now();
    const pending = markerOf("pending", id, startedAt);
    let attempted = false;
    const result = await pushToPrivateGist({
      async request(request) {
        // Another window may have started one since, or a newer search may know better.
        const attempts = readAttempts();
        if (attempts.has(UNKNOWN_ACCOUNT) || !isSame(expected, storedFor(account, attempts)) ||
          (given && searchRevision !== revision) || !isCurrent()) {
          throw new Error("The Gist create attempt was superseded.");
        }
        // The old record stays, so this is what tells another window that its search is out of date.
        if (expected.legacy) localStorage.setItem(recoveredKeyOf(account), id);
        // Across reloads, keep only this ID, the public number of the account, the phase and the time.
        localStorage.setItem(key, pending);
        attempted = true;
        return http.request(request);
      },
    }, payload, { token, ownerId: Number(account) });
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
