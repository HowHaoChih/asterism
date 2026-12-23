import { describe, expect, it } from "vitest";
import { GITHUB_ERROR_CODES } from "@asterism/core";
import {
  classifySyncError,
  isRateLimitMessage,
  rateLimitCodeOf,
  resetAtToIso,
} from "../src/store/syncError";

describe("sync error classification", () => {
  it("recognises GitHub rate limit phrases in all supported message styles", () => {
    expect(isRateLimitMessage("GitHub API 額度受限（HTTP 403）。已抓到的資料會保留。")).toBe(true);
    expect(isRateLimitMessage("GitHub API 額度已用完，請稍候再試。")).toBe(true);
    expect(isRateLimitMessage("API rate limit exceeded")).toBe(true);
    expect(isRateLimitMessage("Too Many Requests (HTTP 429)")).toBe(true);
    expect(isRateLimitMessage("GitHub Token 無效或已過期（HTTP 401）")).toBe(false);
    expect(isRateLimitMessage("GitHub 拒絕存取（HTTP 403）：Resource not accessible")).toBe(false);
    expect(isRateLimitMessage("無法連線至 GitHub（timeout）。")).toBe(false);
  });

  it("converts reset headers (epoch seconds, ms, ISO) to ISO and rejects junk", () => {
    expect(resetAtToIso("1770000000")).toBe("2026-02-02T02:40:00.000Z");
    expect(resetAtToIso("1770000000000")).toBe("2026-02-02T02:40:00.000Z");
    expect(resetAtToIso("2026-02-02T02:40:00.000Z")).toBe("2026-02-02T02:40:00.000Z");
    expect(resetAtToIso("")).toBeNull();
    expect(resetAtToIso(null)).toBeNull();
    expect(resetAtToIso("not-a-date")).toBeNull();
  });

  it("classifies rate-limit failures and attaches the retry time", () => {
    const rate = classifySyncError({
      message: "GitHub API 額度受限（HTTP 403）。已抓到的資料會保留，稍後可從斷點接續。",
      remaining: 0,
      resetAt: "1770000000",
    });
    expect(rate.rateLimited).toBe(true);
    expect(rate.retryAt).toBe("2026-02-02T02:40:00.000Z");
    expect(rate.message).toContain("額度受限");

    const byKind = classifySyncError({
      message: "upstream asked us to slow down",
      kind: "rate_limit",
      resetAt: "1770000000",
    });
    expect(byKind.rateLimited).toBe(true);

    const byZeroRemaining = classifySyncError({
      message: "HTTP 403 quota exhausted",
      remaining: 0,
    });
    expect(byZeroRemaining.rateLimited).toBe(true);
  });

  it("classifies rate limits by core code, independent of the message wording", () => {
    const byCode = classifySyncError({
      message: "GitHub API rate limit reached (HTTP 403).",
      code: GITHUB_ERROR_CODES.rateLimited,
      resetAt: "1770000000",
    });
    expect(byCode.rateLimited).toBe(true);
    expect(byCode.retryAt).toBe("2026-02-02T02:40:00.000Z");

    const exhausted = classifySyncError({
      message: "GitHub API rate limit exhausted.",
      code: GITHUB_ERROR_CODES.rateLimitExhausted,
    });
    expect(exhausted.rateLimited).toBe(true);

    const notRateLimited = classifySyncError({
      message: "The requested account was not found.",
      code: GITHUB_ERROR_CODES.notFound,
    });
    expect(notRateLimited.rateLimited).toBe(false);
    expect(notRateLimited.retryAt).toBeNull();
  });

  it("finds the rate-limit code among per-login failures", () => {
    expect(
      rateLimitCodeOf([
        { code: GITHUB_ERROR_CODES.forbidden },
        { code: GITHUB_ERROR_CODES.rateLimited },
      ]),
    ).toBe(GITHUB_ERROR_CODES.rateLimited);
    expect(rateLimitCodeOf([{ code: GITHUB_ERROR_CODES.forbidden }])).toBeNull();
    expect(rateLimitCodeOf([])).toBeNull();
    expect(rateLimitCodeOf(undefined)).toBeNull();
  });

  it("keeps generic failures distinct and never shows a retry clock for them", () => {
    const generic = classifySyncError({
      message: "無法連線至 GitHub（network down）。",
      remaining: 42,
      resetAt: "1770000000",
    });
    expect(generic).toEqual({
      message: "無法連線至 GitHub（network down）。",
      rateLimited: false,
      retryAt: null,
    });
  });
});
