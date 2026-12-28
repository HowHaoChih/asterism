/**
 * Finds the sync gists of the signed-in account. Reads only: nothing is linked, downloaded or
 * written here, that takes a comparison and a yes in the sync dialog.
 */
import {
  discoverPrivateSyncGists,
  GIST_SYNC_ERROR_CODES,
  type DiscoveredPrivateSyncGist,
} from "@asterism/core";
import { getGistStudioAccess } from "../store/gistStudioAccess";
import type { GistStudioErrorCode, GistStudioFailure } from "../store/gistStudio";

export type GistSearchResult = { ok: true; gists: DiscoveredPrivateSyncGist[] } | GistStudioFailure;

const PAGE_SIZE = 100;
/** GitHub lists at most 3,000 gists. */
const MAX_PAGES = 30;

const fail = (code: GistStudioErrorCode): GistStudioFailure => ({ ok: false, code });

/** True when GitHub names the scopes of the token and `gist` is not one of them. */
function lacksGistScope(token: string, scopes: string | null): boolean {
  // Other kinds of tokens have permissions instead, which this header does not describe.
  if (scopes === null || (token && !/^gh[op]_/.test(token))) return false;
  if (!token && !scopes.trim()) return false;
  return !scopes.split(",").some((scope) => scope.trim() === "gist");
}

/**
 * Remembers the account and the local data of this moment. The answer says whether both are still
 * in use: what was found or shown for one account must never be linked, read or written as another.
 */
export function captureGistSession(): () => boolean {
  const access = getGistStudioAccess();
  const token = access?.token.trim();
  const generation = access?.getGeneration();
  return () => {
    const current = getGistStudioAccess();
    return current?.token.trim() === token && current?.getGeneration() === generation;
  };
}

/** Answers that prove that no gist was created. After any other failure there may be one. */
const NOT_CREATED: ReadonlySet<GistStudioErrorCode> = new Set([
  "gist_sync.unauthorized",
  "gist_sync.missing_scope",
  "gist_sync.rate_limit",
  "gist_sync.secret_detected",
  "gist_sync.busy",
]);
export const mayHaveCreatedGist = (code: GistStudioErrorCode) => !NOT_CREATED.has(code);

/** The credential whose last creation has an unknown result. Outlives the dialog, not the page. */
let unsureToken: string | null = null;
export const isGistCreationUnsure = () => {
  const access = getGistStudioAccess();
  return access !== null && access.token.trim() === unsureToken;
};
export function rememberGistCreation(token: string, unsure: boolean): void {
  if (unsure) unsureToken = token.trim();
  else if (unsureToken === token.trim()) unsureToken = null;
}

/**
 * An empty list means that the account has no sync gist: every page was read, and the token was
 * allowed to see secret gists. Anything less is a failure, so that no second gist gets created.
 */
export async function findSyncGists(): Promise<GistSearchResult> {
  const access = getGistStudioAccess();
  if (!access?.hasAuth) return fail(GIST_SYNC_ERROR_CODES.unauthorized);
  const { http } = access;
  const token = access.token.trim();
  const isCurrent = captureGistSession();
  const found = new Map<string, DiscoveredPrivateSyncGist>();
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let rows = 0;
      let unscoped = false;
      const fetchImpl: typeof fetch = async (input, init) => {
        const headers = new Headers(init?.headers);
        // The bridge and the desktop shell add a token of their own when the request has none.
        if (!token) headers.delete("authorization");
        const response = await http.request({
          url: page === 1 ? String(input) : `${String(input)}&page=${page}`,
          method: "GET",
          headers: Object.fromEntries(headers.entries()),
          timeoutMs: 15_000,
        });
        const answer = new Response(response.text, { status: response.status, headers: response.headers });
        if (answer.ok) {
          const list: unknown = await answer.clone().json().catch(() => null);
          rows = Array.isArray(list) ? list.length : 0;
          unscoped = lacksGistScope(token, answer.headers.get("x-oauth-scopes"));
        }
        return answer;
      };
      const gists = await discoverPrivateSyncGists({ token: token || "added-by-the-bridge", fetchImpl });
      // Another account signed in meanwhile: these are not its gists.
      if (!isCurrent()) return fail("gist_sync.superseded");
      if (unscoped) return fail(GIST_SYNC_ERROR_CODES.missingScope);
      for (const gist of gists) found.set(gist.id, gist);
      if (rows < PAGE_SIZE) break;
    }
  } catch (error) {
    if (!isCurrent()) return fail("gist_sync.superseded");
    const code = (error as { code?: unknown } | null)?.code;
    const known = Object.values(GIST_SYNC_ERROR_CODES).find((value) => value === code);
    return fail(known ?? "unknown");
  }
  const time = ({ updatedAt }: DiscoveredPrivateSyncGist) => Date.parse(updatedAt) || 0;
  return { ok: true, gists: [...found.values()].sort((a, b) => time(b) - time(a)) };
}
