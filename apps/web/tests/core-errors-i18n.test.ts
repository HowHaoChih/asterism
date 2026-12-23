import { describe, expect, it } from "vitest";
import {
  GITHUB_ERROR_CODES,
  STORAGE_ERROR_CODES,
  SUPPORTED_LOCALES,
  SYNC_PROGRESS_CODES,
  type SupportedLocale,
} from "@asterism/core";
import { MESSAGES } from "../src/i18n/messages";
import {
  translateCode,
  translateError,
  translateSyncProgress,
} from "../src/i18n/coreErrors";
import { formatRelativeTime } from "../src/lib/format";

const CORE_ERROR_KEYS = [
  "error.github.rateLimit.exhausted",
  "error.github.rateLimit.exhausted.noToken",
  "error.github.rateLimited",
  "error.github.networkUnreachable",
  "error.github.notModifiedNoCache",
  "error.github.invalidToken",
  "error.github.forbidden",
  "error.github.notFound",
  "error.github.apiError",
  "error.github.invalidResponse",
  "error.github.unknownError",
  "sync.progress.running",
  "sync.progress.completed",
  "sync.progress.completedWithFailures",
  "time.relative.notSynced",
  "time.relative.justNow",
  "time.relative.minutesAgo",
  "time.relative.hoursAgo",
  "time.relative.daysAgo",
] as const;

describe("core-error message catalogue", () => {
  it("covers every core-error key in all 5 locales", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of CORE_ERROR_KEYS) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale} is missing ${key}`).toBeTruthy();
        expect(value, `${locale} has an empty ${key}`).not.toBe(key);
      }
    }
  });

  it("interpolates the core-error error params in every locale", () => {
    const expected: Record<SupportedLocale, string> = {
      "zh-TW": "GitHub API 額度受限（HTTP 429）。已抓到的資料會保留，稍後可從斷點接續。",
      "zh-CN": "GitHub API 额度受限（HTTP 429）。已抓到的数据会保留，稍后可从断点接续。",
      en: "GitHub API rate limit reached (HTTP 429). Already fetched data is kept, so the sync can resume later.",
      ja: "GitHub API のレート制限（HTTP 429）。取得済みのデータは保持されるため、続きから再開できます。",
      ko: "GitHub API 속도 제한에 걸렸습니다(HTTP 429). 이미 가져온 데이터는 유지되므로 나중에 이어서 진행할 수 있습니다.",
    };
    for (const locale of SUPPORTED_LOCALES) {
      expect(
        translateCode(locale, GITHUB_ERROR_CODES.rateLimited, { status: 429 }),
      ).toBe(expected[locale]);
    }
  });
});

describe("translateCode", () => {
  it("translates every core GitHub error code in every locale", () => {
    const codes: string[] = [
      ...Object.values(GITHUB_ERROR_CODES),
      ...Object.values(STORAGE_ERROR_CODES),
    ];
    for (const locale of SUPPORTED_LOCALES) {
      for (const code of codes) {
        const text = translateCode(locale, code, { status: 403, detail: "boom" });
        expect(text, `${locale}/${code}`).not.toBe(code);
        expect(text.length).toBeGreaterThan(0);
      }
    }
  });

  it("falls back to the developer message for unknown codes", () => {
    expect(translateCode("zh-TW", "some.unknown.code", undefined, "raw message")).toBe(
      "raw message",
    );
  });

  it("falls back to the code itself when there is no message at all", () => {
    expect(translateCode("zh-TW", "some.unknown.code", undefined, null)).toBe(
      "some.unknown.code",
    );
  });

  it("returns an empty string when there is neither a code nor a fallback", () => {
    expect(translateCode("zh-TW", undefined, undefined, undefined)).toBe("");
  });
});

describe("translateError", () => {
  it("translates a core error that carries a code", () => {
    const err = Object.assign(new Error("GitHub token is invalid or expired."), {
      code: GITHUB_ERROR_CODES.invalidToken,
      params: { status: 401 },
    });
    expect(translateError("zh-TW", err)).toContain("Token 無效");
    expect(translateError("en", err)).toContain("token is invalid");
  });

  it("keeps legacy string errors displayable", () => {
    expect(translateError("zh-TW", new Error("舊的錯誤字串"))).toBe("舊的錯誤字串");
    expect(translateError("zh-TW", "another legacy string")).toBe("another legacy string");
  });

  it("returns an empty string for values without any text", () => {
    expect(translateError("zh-TW", null)).toBe("");
    expect(translateError("zh-TW", undefined)).toBe("");
  });
});

describe("translateSyncProgress", () => {
  it("translates the running progress with the login name", () => {
    expect(
      translateSyncProgress("zh-TW", SYNC_PROGRESS_CODES.running, { login: "alice" }),
    ).toBe("正在同步 @alice 的星標…");
    expect(
      translateSyncProgress("en", SYNC_PROGRESS_CODES.running, { login: "alice" }),
    ).toBe("Syncing @alice's stars…");
  });

  it("uses the plain completion message when nothing failed", () => {
    const params = { newEvents: 3, requests: 5, cacheHits: 1, failedCount: 0 };
    expect(
      translateSyncProgress("zh-TW", SYNC_PROGRESS_CODES.completed, params),
    ).toBe("同步完成：新增 3 筆星標（API 5 次，快取命中 1 次）。");
  });

  it("lists the failed accounts when the run had failures", () => {
    const params = {
      newEvents: 3,
      requests: 5,
      cacheHits: 1,
      failedCount: 2,
      failedLogins: "@alice, @bob",
    };
    expect(
      translateSyncProgress("zh-TW", SYNC_PROGRESS_CODES.completed, params),
    ).toContain("@alice, @bob");
    expect(
      translateSyncProgress("en", SYNC_PROGRESS_CODES.completed, params),
    ).toContain("@alice, @bob");
  });
});

describe("relative time copy now lives in the message catalogue", () => {
  it("renders the not-synced label per locale", () => {
    expect(formatRelativeTime(null, "zh-TW")).toBe("尚未同步");
    expect(formatRelativeTime(null, "en")).toBe("Not synced");
    expect(formatRelativeTime(null, "ja")).toBe("未同期");
    expect(formatRelativeTime(null, "ko")).toBe("동기화 안 됨");
  });

  it("renders the just-now label per locale", () => {
    const now = new Date().toISOString();
    expect(formatRelativeTime(now, "zh-TW")).toBe("剛剛");
    expect(formatRelativeTime(now, "en")).toBe("Just now");
  });

  it("renders the elapsed buckets per locale", () => {
    const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    expect(formatRelativeTime(minutes(5), "zh-TW")).toBe("5 分鐘前");
    expect(formatRelativeTime(minutes(5), "en")).toBe("5m ago");
    expect(formatRelativeTime(hours(2), "zh-TW")).toBe("2 小時前");
    expect(formatRelativeTime(hours(2), "en")).toBe("2h ago");
    expect(formatRelativeTime(days(3), "zh-TW")).toBe("3 天前");
    expect(formatRelativeTime(days(3), "en")).toBe("3d ago");
  });
});
