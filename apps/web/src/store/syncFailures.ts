import type { SupportedLocale } from "@asterism/core";
import { t } from "../i18n";
import { translateCode } from "../i18n/coreErrors";

/** Minimal shape of a failed login, compatible with core's `SyncFailure`. */
export interface SyncFailureLike {
  login: string;
  reason?: string;
  kind?: string;
  /** Stable error code from core; the UI translates it per locale. */
  code?: string;
  /** Interpolation params for `code`. */
  params?: Record<string, string | number>;
}

/** How many failed logins are listed in the toast / banner. */
export const MAX_LISTED_SYNC_FAILURES = 3;

export interface SyncFailureSummary {
  /** Number of logins that failed during the run. */
  failedCount: number;
  /** The failed logins (at most `MAX_LISTED_SYNC_FAILURES`). */
  listedLogins: string[];
  /** One human readable line per listed login. */
  lines: string[];
  /** Toast text: "N 位同步失敗：@a、@b". */
  toastText: string;
  /** Banner title: "N 位同步失敗". */
  bannerTitle: string;
  /** Banner body: "@a（帳號不存在或已改名）、@b（HTTP 500）". */
  bannerBody: string;
  /** True when every login failed, so the whole sync produced nothing new. */
  allFailed: boolean;
}

/** `@login` plus a short reason. not_found means the account is gone or renamed. */
export function formatSyncFailureLine(
  locale: SupportedLocale,
  failure: SyncFailureLike,
): string {
  const handle = `@${failure.login}`;
  if (failure.kind === "not_found") {
    return `${handle}（${t(locale, "toast.syncFailedLoginNotFound")}）`;
  }
  // Prefer the localized code from core; fall back to the raw reason so
  // legacy persisted failures (string-only) still render.
  const localized = failure.code
    ? translateCode(locale, failure.code, failure.params, failure.reason)
    : "";
  const reason = localized || failure.reason?.trim();
  return reason ? `${handle}（${reason}）` : handle;
}

/**
 * Summarize per-login sync failures for the toast and the persistent Explore banner.
 */
export function summarizeSyncFailures(params: {
  locale: SupportedLocale;
  failures: SyncFailureLike[];
  failedCount?: number;
  /** Total number of logins the sync attempted. */
  totalLogins?: number;
}): SyncFailureSummary {
  const failures = params.failures ?? [];
  const failedCount = params.failedCount ?? failures.length;
  const listed = failures.slice(0, MAX_LISTED_SYNC_FAILURES);
  const lines = listed.map((f) => formatSyncFailureLine(params.locale, f));
  const listedLogins = listed.map((f) => f.login);
  const countText = t(params.locale, "toast.syncFailedCount", { count: failedCount });
  const bannerTitle = t(params.locale, "explore.syncError.failedCountTitle", {
    count: failedCount,
  });
  const total = params.totalLogins ?? 0;
  return {
    failedCount,
    listedLogins,
    lines,
    toastText: lines.length > 0 ? `${countText}：${lines.join("、")}` : countText,
    bannerTitle,
    bannerBody: lines.join("、"),
    allFailed: total > 0 && failedCount >= total,
  };
}

export interface SyncOutcomeBanner {
  /** Banner heading (null keeps the generic sync failure wording). */
  title: string | null;
  /** Banner body text. */
  message: string;
}

export interface SyncOutcome {
  /** "error" toasts stay on screen until the user dismisses them. */
  kind: "info" | "error";
  /** Toast text. */
  toastText: string;
  /** Persistent Explore banner, or null when nothing should stay on screen. */
  banner: SyncOutcomeBanner | null;
  /** The failure summary (null when nothing failed). */
  failures: SyncFailureSummary | null;
}

/**
 * Short toast text used whenever the persistent Explore banner already carries
 * the full failure details: the toast only points at the banner
 * instead of repeating the whole sentence without the retry time.
 */
export function syncFailureBannerToastText(locale: SupportedLocale, failedCount = 0): string {
  return failedCount > 0
    ? t(locale, "toast.syncFailedSeeBanner", { count: failedCount })
    : t(locale, "toast.syncFailedSeeBannerGeneric");
}

/**
 * Decide what the user sees after a sync run.
 *
 * - Any per-login failure is reported through an error toast that lists the failed
 *   accounts (not_found means the account was deleted or renamed).
 * - The persistent Explore banner stays up when every login failed, or when the run
 *   was aborted (rate limit / auth / network), so the failure is not silently lost.
 */
export function resolveSyncOutcome(params: {
  locale: SupportedLocale;
  phase: "idle" | "running" | "done" | "error";
  /** Progress message produced by the sync run. */
  message: string;
  failures: SyncFailureLike[];
  failedCount?: number;
  /** Total number of logins the sync attempted. */
  totalLogins?: number;
  /** Optional extra detail appended to a successful sync toast. */
  successDetail?: string | null;
}): SyncOutcome {
  const summary = summarizeSyncFailures({
    locale: params.locale,
    failures: params.failures ?? [],
    failedCount: params.failedCount,
    totalLogins: params.totalLogins,
  });
  const hasFailures = summary.failedCount > 0;

  if (params.phase === "error") {
    // The run was aborted (rate limit / auth / network): keep the banner up and
    // append the accounts that already failed. The persistent banner is the
    // detailed view (including the retry clock), so the toast only points to it.
    const bannerMessage = hasFailures
      ? `${params.message} ${summary.bannerBody}`
      : params.message;
    return {
      kind: "error",
      toastText: syncFailureBannerToastText(params.locale, hasFailures ? summary.failedCount : 0),
      banner: { title: hasFailures ? summary.bannerTitle : null, message: bannerMessage },
      failures: hasFailures ? summary : null,
    };
  }

  if (hasFailures) {
    const detailedToast = params.successDetail
      ? `${summary.toastText} ${params.successDetail}`
      : summary.toastText;
    // When the banner already carries the full failure list, keep the toast to
    // a single pointer sentence so the same long text is not shown twice.
    const toastText = summary.allFailed
      ? syncFailureBannerToastText(params.locale, summary.failedCount)
      : detailedToast;
    return {
      kind: "error",
      toastText,
      // Only a total failure keeps the banner; partial failures are a toast only.
      banner: summary.allFailed
        ? { title: summary.bannerTitle, message: summary.bannerBody }
        : null,
      failures: summary,
    };
  }

  return {
    kind: "info",
    toastText: params.successDetail
      ? `${params.message} ${params.successDetail}`
      : params.message,
    banner: null,
    failures: null,
  };
}
