import { GITHUB_ERROR_CODES, STORAGE_ERROR_CODES, SYNC_PROGRESS_CODES } from "@asterism/core";
import type { SupportedLocale } from "@asterism/core";
import { t, type MessageKey } from "./index";

/**
 * core emits error / progress *codes* plus interpolation params;
 * the web layer owns the localized copy.
 *
 * Every code below has a matching `error.github.*` / `sync.progress.*` key in
 * the 5-locale message catalogue.
 */
const CODE_TO_MESSAGE_KEY: Record<string, MessageKey> = {
  [GITHUB_ERROR_CODES.rateLimitExhausted]: "error.github.rateLimit.exhausted",
  [GITHUB_ERROR_CODES.rateLimitExhaustedNoToken]:
    "error.github.rateLimit.exhausted.noToken",
  [GITHUB_ERROR_CODES.rateLimited]: "error.github.rateLimited",
  [GITHUB_ERROR_CODES.networkUnreachable]: "error.github.networkUnreachable",
  [GITHUB_ERROR_CODES.notModifiedNoCache]: "error.github.notModifiedNoCache",
  [GITHUB_ERROR_CODES.invalidToken]: "error.github.invalidToken",
  [GITHUB_ERROR_CODES.forbidden]: "error.github.forbidden",
  [GITHUB_ERROR_CODES.notFound]: "error.github.notFound",
  [GITHUB_ERROR_CODES.apiError]: "error.github.apiError",
  [GITHUB_ERROR_CODES.invalidResponse]: "error.github.invalidResponse",
  [GITHUB_ERROR_CODES.unknownError]: "error.github.unknownError",
  [STORAGE_ERROR_CODES.conflict]: "error.storage.conflict",
  [SYNC_PROGRESS_CODES.running]: "sync.progress.running",
  [SYNC_PROGRESS_CODES.completed]: "sync.progress.completed",
};

/**
 * Translates a core error / progress code into the localized text.
 *
 * Falls back to `fallback` (the developer-facing English message core sends
 * alongside the code) so legacy persisted errors and unknown codes still show
 * something useful instead of leaking a raw code to the user.
 */
export function translateCode(
  locale: SupportedLocale,
  code: string | null | undefined,
  params: Record<string, string | number> | undefined,
  fallback?: string | null,
): string {
  if (!code) return fallback ?? "";
  const key = CODE_TO_MESSAGE_KEY[code];
  if (!key) return fallback ?? code;
  return t(locale, key, params);
}

/**
 * Translates a thrown error. Core errors carry `code` + `params`; anything
 * else (including legacy persisted string errors) falls back to its message.
 */
export function translateError(
  locale: SupportedLocale,
  err: unknown,
): string {
  if (err && typeof err === "object") {
    const candidate = err as {
      code?: unknown;
      params?: unknown;
      message?: unknown;
    };
    const code = typeof candidate.code === "string" ? candidate.code : "";
    const params =
      candidate.params && typeof candidate.params === "object"
        ? (candidate.params as Record<string, string | number>)
        : undefined;
    const message = typeof candidate.message === "string" ? candidate.message : "";
    if (code) return translateCode(locale, code, params, message);
    if (message) return message;
  }
  if (typeof err === "string") return err;
  return "";
}

/**
 * Translates a sync-progress message code. The "completed" message has two
 * variants depending on whether any login failed.
 */
export function translateSyncProgress(
  locale: SupportedLocale,
  code: string | null | undefined,
  params: Record<string, string | number> | undefined,
  fallback?: string | null,
): string {
  if (code === SYNC_PROGRESS_CODES.completed && params) {
    const failedCount = Number(params.failedCount ?? 0);
    if (failedCount > 0) {
      return t(locale, "sync.progress.completedWithFailures", params);
    }
  }
  return translateCode(locale, code, params, fallback);
}
