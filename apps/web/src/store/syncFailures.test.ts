import { describe, expect, it } from "vitest";
import { GITHUB_ERROR_CODES } from "@asterism/core";
import {
  formatSyncFailureLine,
  MAX_LISTED_SYNC_FAILURES,
  resolveSyncOutcome,
  summarizeSyncFailures,
  syncFailureBannerToastText,
} from "./syncFailures";

describe("summarizeSyncFailures", () => {
  it("reports the failed count and lists the failed logins", () => {
    const summary = summarizeSyncFailures({
      locale: "zh-TW",
      failures: [
        { login: "alice", reason: "HTTP 403", kind: "forbidden" },
        { login: "bob", reason: "not found", kind: "not_found" },
      ],
      failedCount: 2,
      totalLogins: 4,
    });

    expect(summary.failedCount).toBe(2);
    expect(summary.toastText).toContain("2 位同步失敗");
    expect(summary.toastText).toContain("@alice");
    expect(summary.toastText).toContain("@bob");
    expect(summary.allFailed).toBe(false);
  });

  it("explains not_found logins as missing or renamed accounts", () => {
    const line = formatSyncFailureLine("zh-TW", {
      login: "ghost",
      reason: "HTTP 404",
      kind: "not_found",
    });
    expect(line).toContain("@ghost");
    expect(line).toContain("帳號不存在或已改名");
  });

  it("keeps the raw reason for other failure kinds", () => {
    const line = formatSyncFailureLine("en", {
      login: "alice",
      reason: "HTTP 500",
      kind: "other",
    });
    expect(line).toBe("@alice（HTTP 500）");
  });

  it("translates a coded failure per locale", () => {
    const failure = {
      login: "alice",
      reason: "GitHub denied access (HTTP 403): forbidden",
      kind: "forbidden",
      code: GITHUB_ERROR_CODES.forbidden,
      params: { status: 403, detail: "forbidden" },
    };
    expect(formatSyncFailureLine("zh-TW", failure)).toContain("GitHub 拒絕存取");
    expect(formatSyncFailureLine("en", failure)).toContain("GitHub denied access");
    expect(formatSyncFailureLine("ja", failure)).toContain("GitHub がアクセスを拒否");
  });

  it("keeps legacy string-only failures displayable", () => {
    const line = formatSyncFailureLine("zh-TW", {
      login: "alice",
      reason: "舊的錯誤字串",
      kind: "other",
    });
    expect(line).toBe("@alice（舊的錯誤字串）");
  });

  it("falls back to the raw reason when the code has no translation", () => {
    const line = formatSyncFailureLine("en", {
      login: "alice",
      reason: "raw fallback",
      kind: "other",
      code: "some.unknown.code",
    });
    expect(line).toBe("@alice（raw fallback）");
  });

  it("lists at most the first few logins", () => {
    const failures = Array.from({ length: 6 }, (_, i) => ({
      login: `user${i}`,
      reason: "boom",
      kind: "other",
    }));
    const summary = summarizeSyncFailures({
      locale: "en",
      failures,
      failedCount: 6,
      totalLogins: 6,
    });

    expect(summary.listedLogins).toHaveLength(MAX_LISTED_SYNC_FAILURES);
    expect(summary.lines).toHaveLength(MAX_LISTED_SYNC_FAILURES);
    expect(summary.toastText).not.toContain("user3");
  });

  it("flags allFailed when every login failed", () => {
    const summary = summarizeSyncFailures({
      locale: "zh-TW",
      failures: [{ login: "alice", kind: "other" }],
      failedCount: 1,
      totalLogins: 1,
    });
    expect(summary.allFailed).toBe(true);
    expect(summary.bannerTitle).toContain("1 位同步失敗");
    expect(summary.bannerBody).toContain("@alice");
  });

  it("does not flag allFailed when no login was attempted", () => {
    const summary = summarizeSyncFailures({
      locale: "zh-TW",
      failures: [],
      failedCount: 0,
      totalLogins: 0,
    });
    expect(summary.failedCount).toBe(0);
    expect(summary.allFailed).toBe(false);
    expect(summary.toastText).toContain("0 位同步失敗");
  });
});

describe("resolveSyncOutcome", () => {
  it("shows an error toast listing the failed logins", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "done",
      message: "同步完成：新增 3 筆星標。",
      failures: [{ login: "ghost", kind: "not_found" }],
      failedCount: 1,
      totalLogins: 3,
    });

    expect(outcome.kind).toBe("error");
    expect(outcome.toastText).toContain("1 位同步失敗");
    expect(outcome.toastText).toContain("@ghost");
    expect(outcome.toastText).toContain("帳號不存在或已改名");
    // A partial failure must not pin the Explore banner.
    expect(outcome.banner).toBeNull();
  });

  it("keeps the persistent banner when every login failed", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "done",
      message: "同步完成：新增 0 筆星標。",
      failures: [{ login: "ghost", kind: "not_found" }],
      failedCount: 1,
      totalLogins: 1,
    });

    expect(outcome.banner).not.toBeNull();
    expect(outcome.banner?.title).toContain("1 位同步失敗");
    expect(outcome.banner?.message).toContain("@ghost");
  });

  it("keeps the banner when the run was aborted and reports the failures", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "error",
      message: "GitHub API 額度受限（HTTP 403）。",
      failures: [{ login: "alice", kind: "other", reason: "rate limit" }],
      failedCount: 1,
      totalLogins: 5,
    });

    expect(outcome.kind).toBe("error");
    expect(outcome.banner).not.toBeNull();
    expect(outcome.banner?.title).toContain("1 位同步失敗");
    expect(outcome.banner?.message).toContain("額度受限");
    expect(outcome.banner?.message).toContain("@alice");
  });

  it("keeps the generic banner wording when the run aborted without per-login failures", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "error",
      message: "無法連線至 GitHub（network down）。",
      failures: [],
      failedCount: 0,
      totalLogins: 3,
    });

    expect(outcome.kind).toBe("error");
    expect(outcome.banner?.title).toBeNull();
    expect(outcome.banner?.message).toBe("無法連線至 GitHub（network down）。");
    expect(outcome.failures).toBeNull();
  });

  it("keeps the toast short and pointing at the banner while the banner carries the error ", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "error",
      message: "GitHub API 限流中，預計 11:18 後可重試",
      failures: [],
      failedCount: 0,
      totalLogins: 3,
    });

    expect(outcome.banner?.message).toBe("GitHub API 限流中，預計 11:18 後可重試");
    expect(outcome.toastText).toContain("橫幅");
    expect(outcome.toastText).not.toContain("11:18");
    expect(outcome.toastText).not.toBe(outcome.banner?.message);
  });

  it("points at the banner with the failed account count when the run aborted with failures", () => {
    const outcome = resolveSyncOutcome({
      locale: "en",
      phase: "error",
      message: "GitHub rate limit",
      failures: [{ login: "alice", kind: "other", reason: "rate limit" }],
      failedCount: 1,
      totalLogins: 2,
    });
    expect(outcome.banner?.message).toContain("GitHub rate limit");
    expect(outcome.toastText).toBe(syncFailureBannerToastText("en", 1));
    expect(outcome.toastText).toContain("1");
    expect(outcome.toastText).toContain("banner");
    expect(outcome.toastText).not.toContain("rate limit");
  });

  it("localizes the banner pointer toast in all 5 locales", () => {
    const expected: Record<string, string> = {
      "zh-TW": "橫幅",
      "zh-CN": "横幅",
      en: "banner",
      ja: "バナー",
      ko: "배너",
    };
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
      expect(syncFailureBannerToastText(locale)).toContain(expected[locale]);
      expect(syncFailureBannerToastText(locale, 2)).toContain("2");
      expect(syncFailureBannerToastText(locale, 2)).toContain(expected[locale]);
    }
    expect(syncFailureBannerToastText("zh-TW", 2)).toContain("2 位同步失敗");
  });

  it("shows a normal success toast when nothing failed", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "done",
      message: "同步完成：新增 3 筆星標。",
      failures: [],
      failedCount: 0,
      totalLogins: 3,
      successDetail: "新 repo 1 個。",
    });

    expect(outcome.kind).toBe("info");
    expect(outcome.toastText).toBe("同步完成：新增 3 筆星標。 新 repo 1 個。");
    expect(outcome.banner).toBeNull();
  });

  it("appends the success detail to the failure toast", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "done",
      message: "同步完成：新增 3 筆星標。",
      failures: [{ login: "alice", kind: "other", reason: "HTTP 500" }],
      failedCount: 1,
      totalLogins: 3,
      successDetail: "新 repo 1 個。",
    });

    expect(outcome.toastText).toContain("1 位同步失敗");
    expect(outcome.toastText).toContain("新 repo 1 個。");
  });
});
