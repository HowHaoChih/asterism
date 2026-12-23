import { GITHUB_ERROR_CODES } from "@asterism/core";

/** Classification of sync failures so the Explore banner can explain rate limits and retry time. */
export interface SyncErrorState {
  message: string;
  rateLimited: boolean;
  retryAt: string | null;
  /** Optional banner heading override (e.g. "3 位同步失敗"). */
  title?: string;
}

const RATE_LIMIT_PATTERN =
  /額度(?:受限|已用完)|rate[\s_-]?limit|too many requests|HTTP\s*429\b/i;

/** Core codes that always mean "the GitHub budget is exhausted". */
const RATE_LIMIT_CODES = new Set<string>([
  GITHUB_ERROR_CODES.rateLimitExhausted,
  GITHUB_ERROR_CODES.rateLimitExhaustedNoToken,
  GITHUB_ERROR_CODES.rateLimited,
]);

export function isRateLimitMessage(message: string): boolean {
  return RATE_LIMIT_PATTERN.test(message);
}

/** GitHub sends `X-RateLimit-Reset` as Unix epoch seconds; accepts epoch ms or ISO too. */
export function resetAtToIso(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n)) return null;
    const date = new Date(n > 1e12 ? n : n * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/**
 * Returns the first rate-limit error code among the failures, so a run where
 * every login failed is still classified as a rate limit regardless of the
 * wording of the localized message.
 */
export function rateLimitCodeOf(
  failures: Array<{ code?: string | null }> | undefined | null,
): string | null {
  if (!failures) return null;
  for (const failure of failures) {
    if (failure.code && RATE_LIMIT_CODES.has(failure.code)) return failure.code;
  }
  return null;
}

export function classifySyncError(params: {
  message: string;
  kind?: string | null;
  /** Core error code, when the failure carries one. */
  code?: string | null;
  remaining?: number | null;
  resetAt?: string | number | null;
}): SyncErrorState {
  const message = params.message;
  const rateLimited =
    params.kind === "rate_limit" ||
    (params.code ? RATE_LIMIT_CODES.has(params.code) : false) ||
    isRateLimitMessage(message) ||
    (params.remaining === 0 && /額度|quota|rate|HTTP\s*(?:403|429)/i.test(message));
  return {
    message,
    rateLimited,
    retryAt: rateLimited ? resetAtToIso(params.resetAt) : null,
  };
}
