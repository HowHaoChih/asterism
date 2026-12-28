/**
 * The shared search for the sync gists of the account, with its failure as a value. A result keeps
 * its `isCurrent` and `select`: it is only good for the account and the link it was found with.
 */
import { GIST_SYNC_ERROR_CODES } from "@asterism/core";
import { discoverSyncGists, type GistDiscoveryResult } from "../store/gistStudioAccess";
import type { GistStudioErrorCode, GistStudioFailure } from "../store/gistStudio";

export type GistSearchResult = ({ ok: true } & GistDiscoveryResult) | GistStudioFailure;

const CODES: readonly GistStudioErrorCode[] = [...Object.values(GIST_SYNC_ERROR_CODES), "gist_sync.superseded"];
export const SUPERSEDED: GistStudioFailure = { ok: false, code: "gist_sync.superseded" };

export async function searchSyncGists(accepted?: string): Promise<GistSearchResult> {
  try {
    return { ok: true, ...(await discoverSyncGists(undefined, { accepted })) };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { ok: false, code: CODES.find((known) => known === code) ?? "unknown" };
  }
}

/** Nothing found for an earlier account, data or link is shown or used any more. */
export const currentSearch = (result: GistSearchResult | null): GistSearchResult | null =>
  result?.ok && !result.isCurrent() ? SUPERSEDED : result;
