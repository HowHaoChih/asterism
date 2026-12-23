/** Shared HTTP header helpers used by the GitHub client, LLM client and desktop adapter. */

const AUTH_HEADER_NAMES = new Set(["authorization", "x-api-key", "x-goog-api-key"]);

/**
 * Longest server-requested delay that is honored. GitHub's secondary limits commonly ask for
 * 60 seconds; the cap only keeps an absurd header from stalling the client.
 */
const MAX_RETRY_AFTER_MS = 120_000;

/** Looks up a response header name case-insensitively. */
export function headerValue(
  headers: Record<string, string> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === low) return v;
  }
  return undefined;
}

/**
 * Parses `Retry-After` as either seconds or an HTTP-date, capped at 120 seconds.
 * Returns null when the header is absent, blank or unparseable.
 */
export function parseRetryAfterMs(headers: Record<string, string> | undefined): number | null {
  const raw = headerValue(headers, "retry-after");
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.round(sec * 1000));
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

/** True when the caller supplied a non-blank authentication header. */
export function hasAuthHeader(headers?: Record<string, string>): boolean {
  if (!headers) return false;
  for (const [k, v] of Object.entries(headers)) {
    if (AUTH_HEADER_NAMES.has(k.toLowerCase()) && Boolean(v.trim())) {
      return true;
    }
  }
  return false;
}
