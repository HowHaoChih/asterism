import { describe, expect, it } from "vitest";
import {
  GITHUB_ERROR_CODES,
  SUPPORTED_LOCALES,
  SYNC_PROGRESS_CODES,
} from "@asterism/core";
import { MESSAGES } from "../src/i18n/messages";
import {
  translateCode,
  translateSyncProgress,
} from "../src/i18n/coreErrors";

/**
 * The core error code catalogue and the web message catalogue are linked only
 * by string keys. This test pins every core code to its message key so a code
 * added to core without a 5-locale web translation fails here.
 */
const EXPECTED_MESSAGE_KEYS: Record<string, string> = {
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
  [SYNC_PROGRESS_CODES.running]: "sync.progress.running",
  [SYNC_PROGRESS_CODES.completed]: "sync.progress.completed",
};

const ALL_CORE_CODES = [
  ...Object.values(GITHUB_ERROR_CODES),
  ...Object.values(SYNC_PROGRESS_CODES),
];

describe("core error codes", () => {
  it("defines unique, non-empty codes with a stable namespace", () => {
    expect(new Set(ALL_CORE_CODES).size).toBe(ALL_CORE_CODES.length);
    for (const code of ALL_CORE_CODES) {
      expect(code).toMatch(/^(github|sync)\./);
      expect(EXPECTED_MESSAGE_KEYS[code], `${code} has no expected message key`).toBeTruthy();
    }
    expect(new Set(Object.values(EXPECTED_MESSAGE_KEYS)).size).toBe(ALL_CORE_CODES.length);
  });

  it("recognises every core code as localized", () => {
    for (const code of ALL_CORE_CODES) {
      expect(translateCode("en", code, {}), `${code} is not recognized`).not.toBe(code);
    }
    expect(translateCode("en", "", {})).toBe("");
    expect(translateCode("en", null, {})).toBe("");
    expect(translateCode("en", undefined, {})).toBe("");
    expect(translateCode("en", "github.not.a.real.code", {})).toBe("github.not.a.real.code");
  });

  it("has a non-empty, locale-specific string for every code in all 5 locales", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const dict = MESSAGES[locale];
      for (const code of ALL_CORE_CODES) {
        const key = EXPECTED_MESSAGE_KEYS[code];
        const raw = dict[key as keyof typeof dict];
        expect(raw, `${locale} is missing ${key}`).toBeTypeOf("string");
        expect(raw, `${locale} has an empty ${key}`).toBeTruthy();
        // A raw catalogue value must still contain its own key's namespace, not
        // a leaked English fallback or the key itself.
        expect(raw, `${locale} did not translate ${key}`).not.toBe(key);
        expect(raw, `${locale} leaked the raw code for ${key}`).not.toBe(code);
      }
    }
  });

  it("keeps all locale variants distinct from each other for every code", () => {
    for (const code of ALL_CORE_CODES) {
      const key = EXPECTED_MESSAGE_KEYS[code] as keyof (typeof MESSAGES)["zh-TW"];
      const values = new Set(SUPPORTED_LOCALES.map((locale) => MESSAGES[locale][key]));
      expect(values.size, `${code} has duplicated translations across locales`).toBe(
        SUPPORTED_LOCALES.length,
      );
    }
  });

  it("translates each code through translateCode using the locale dictionary", () => {
    const params = {
      status: 418,
      detail: "teapot",
      login: "alice",
      newEvents: 3,
      requests: 5,
      cacheHits: 1,
      failedCount: 0,
    };
    for (const locale of SUPPORTED_LOCALES) {
      for (const code of ALL_CORE_CODES) {
        const key = EXPECTED_MESSAGE_KEYS[code] as keyof (typeof MESSAGES)["zh-TW"];
        const translated = translateCode(locale, code, params);
        expect(translated).not.toBe(code);
        expect(translated).not.toContain("{");
        // Interpolate the raw template the same way and compare, ensuring the
        // mapping does not silently fall back to zh-TW.
        let expected = MESSAGES[locale][key];
        for (const [k, v] of Object.entries(params)) {
          expected = expected.replaceAll(`{${k}}`, String(v));
        }
        expect(translated, `${locale}/${code}`).toBe(expected);
      }
    }
  });

  it("falls back to the developer message for unknown codes, never a raw key", () => {
    expect(translateCode("en", "github.unknown.from.future", undefined, "legacy")).toBe(
      "legacy",
    );
    expect(translateCode("en", "github.unknown.from.future", undefined, undefined)).toBe(
      "github.unknown.from.future",
    );
  });

  it("has a localized completedWithFailures variant in all 5 locales", () => {
    const params = {
      newEvents: 1,
      requests: 2,
      cacheHits: 3,
      failedCount: 2,
      failedLogins: "@alice, @bob",
    };
    for (const locale of SUPPORTED_LOCALES) {
      const raw = MESSAGES[locale]["sync.progress.completedWithFailures"];
      expect(raw, `${locale} is missing completedWithFailures`).toBeTruthy();
      const translated = translateSyncProgress(
        locale,
        SYNC_PROGRESS_CODES.completed,
        params,
      );
      expect(translated).toContain("@alice, @bob");
      expect(translated).not.toContain("{");
      expect(translated, `${locale} fell back to the no-failure message`).not.toBe(
        translateCode(locale, SYNC_PROGRESS_CODES.completed, params),
      );
    }
  });
});
