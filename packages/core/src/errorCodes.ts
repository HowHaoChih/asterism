/**
 * Stable, locale-independent error / progress codes emitted by core.
 *
 * Core never ships user-facing copy: it reports a code plus interpolation
 * params, and the web layer (apps/web) translates them per locale. The
 * English `message` stays on the error object as a developer-facing
 * fallback (logs, and older clients that only understand plain strings).
 */
export type ErrorParams = Record<string, string | number>;

/** Error codes raised by the GitHub client. */
export const GITHUB_ERROR_CODES = {
  /** The API budget is exhausted (a token would raise the ceiling). */
  rateLimitExhausted: "github.rateLimit.exhausted",
  /** Same as above, but the UI should suggest adding a token. */
  rateLimitExhaustedNoToken: "github.rateLimit.exhausted.noToken",
  /** The response was throttled (secondary limit or 403/429 with no budget). */
  rateLimited: "github.rateLimited",
  /** The request never reached GitHub. */
  networkUnreachable: "github.networkUnreachable",
  /** GitHub answered 304 but no cached body was available to revalidate. */
  notModifiedNoCache: "github.notModifiedNoCache",
  /** The configured token is invalid or expired (HTTP 401). */
  invalidToken: "github.invalidToken",
  /** GitHub refused the request (HTTP 403). */
  forbidden: "github.forbidden",
  /** The account or repository does not exist (HTTP 404). */
  notFound: "github.notFound",
  /** Any other upstream API failure (HTTP >= 400). */
  apiError: "github.apiError",
  /** The response body could not be parsed. */
  invalidResponse: "github.invalidResponse",
  /** Fallback for errors that carry no specific code. */
  unknownError: "github.unknownError",
} as const;

export type GithubErrorCode = (typeof GITHUB_ERROR_CODES)[keyof typeof GITHUB_ERROR_CODES];

/** Progress message codes emitted while a star sync runs. */
export const SYNC_PROGRESS_CODES = {
  /** A login is currently being synced. */
  running: "sync.progress.running",
  /** The sync finished; carries the run counters. */
  completed: "sync.progress.completed",
} as const;

/** Error codes raised by the storage layer. */
export const STORAGE_ERROR_CODES = {
  /** Another tab/window committed a newer state; this write was refused. */
  conflict: "storage_conflict",
} as const;

export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[keyof typeof STORAGE_ERROR_CODES];
