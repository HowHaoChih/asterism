// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";
import { ColdStartCard } from "../src/views/coldstart/ColdStartCard";
import { MESSAGES } from "../src/i18n/messages";
import { t } from "../src/i18n";
import { localizeImportError } from "../src/i18n/importErrors";
import { resolveSyncOutcome } from "../src/store/syncFailures";

afterEach(() => {
  cleanup();
});

const OLD_SUBTITLE: Record<SupportedLocale, string> = {
  "zh-TW": "還沒追蹤任何人？",
  "zh-CN": "还没有追踪任何人？",
  en: "Not tracking anyone yet?",
  ja: "まだ誰も追跡",
  ko: "아직 아무도 추적하지 않았다면",
};

describe("cold-start demo / live copy split", () => {
  it("defines demo-specific copy for all 5 locales", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const demoTitle = t(locale, "coldstart.demoTitle");
      const demoSubtitle = t(locale, "coldstart.demoSubtitle");
      expect(demoTitle).toBeTruthy();
      expect(demoSubtitle).toBeTruthy();
      expect(demoSubtitle).not.toContain(OLD_SUBTITLE[locale]);
      expect(demoSubtitle).not.toBe(t(locale, "coldstart.subtitle"));
    }
  });

  it("uses sample-aware copy in demo mode instead of the empty-list wording", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const { container, unmount } = render(
        <ColdStartCard
          locale={locale}
          githubLogin=""
          demoMode
          onGoToSettings={() => undefined}
        />,
      );
      const text = container.textContent ?? "";
      expect(text).toContain(t(locale, "coldstart.demoTitle"));
      expect(text).toContain(t(locale, "coldstart.demoSubtitle"));
      expect(text).not.toContain(t(locale, "coldstart.subtitle"));
      expect(text).not.toContain(OLD_SUBTITLE[locale]);
      unmount();
    }
  });

  it("keeps the empty-list wording in live mode with no tastemakers", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const { container, unmount } = render(
        <ColdStartCard
          locale={locale}
          githubLogin=""
          demoMode={false}
          onGoToSettings={() => undefined}
        />,
      );
      const text = container.textContent ?? "";
      expect(text).toContain(t(locale, "coldstart.title"));
      expect(text).toContain(t(locale, "coldstart.subtitle"));
      expect(text).not.toContain(t(locale, "coldstart.demoSubtitle"));
      unmount();
    }
  });
});

describe("localized import errors", () => {
  const rawErrors = [
    "匯入內容為空",
    "匯入檔案超過 64 MB 上限",
    "JSON 語法錯誤：Expected property name or '}' in JSON at position 2 (line 1 column 3)",
    "匯入資料最外層必須是 JSON 物件",
    "備份資料最外層必須是 JSON 物件",
    "備份資料 version 必須是 2",
    "備份資料格式錯誤：events[0] 必須是物件；config.mode 必須是 demo 或 live",
    "無法辨識的 JSON 格式，請提供 Asterism 備份或 follow.json。",
  ];

  it("never leaks Chinese source text or raw English parser details", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const raw of rawErrors) {
        const message = localizeImportError(locale, raw);
        expect(message).toBeTruthy();
        expect(message).not.toContain("Expected property name");
        expect(message).not.toContain("must be demo or live");
        if (locale === "en") {
          expect(message).not.toMatch(/[\u3000-\u303f\u4e00-\u9fff]/);
        }
        if (locale !== "zh-TW" && locale !== "zh-CN") {
          expect(message).not.toContain("匯入內容為空");
          expect(message).not.toContain("備份資料");
          expect(message).not.toContain("無法辨識");
          expect(message).not.toContain("必須是");
        }
      }
    }
  });

  it("localizes syntax errors with distinct copy in every locale", () => {
    const raw = "JSON 語法錯誤：Unexpected end of JSON input";
    const messages = SUPPORTED_LOCALES.map((locale) => localizeImportError(locale, raw));
    expect(new Set(messages).size).toBe(SUPPORTED_LOCALES.length);
    for (const message of messages) {
      expect(message).not.toContain("Unexpected end of JSON input");
    }
  });

  it("has keys for every import error variant in all 5 locales", () => {
    const keys = [
      "importError.empty",
      "importError.tooLarge",
      "importError.syntax",
      "importError.notObject",
      "importError.backupVersion",
      "importError.backupInvalid",
      "importError.unrecognized",
    ] as const;
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(MESSAGES[locale][key], `${locale} missing ${key}`).toBeTruthy();
      }
    }
  });
});

describe("concise sync failure toast pointing at the banner", () => {
  it("does not repeat the full error message in both toast and banner", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const fullError = t(locale, "error.github.rateLimited", { status: 403 });
      const outcome = resolveSyncOutcome({
        locale,
        phase: "error",
        message: fullError,
        failures: [{ login: "alice", kind: "other", reason: "rate limit" }],
        failedCount: 1,
        totalLogins: 3,
      });
      expect(outcome.kind).toBe("error");
      expect(outcome.banner?.message).toContain(fullError);
      expect(outcome.toastText).not.toContain(fullError);
      expect(outcome.toastText).not.toBe(outcome.banner?.message);
      expect(outcome.toastText).toContain("1");
      expect(outcome.toastText).toBe(
        t(locale, "toast.syncFailedSeeBanner", { count: 1 }),
      );
    }
  });

  it("uses a concise pointer toast without failures too", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "error",
      message: "無法連線至 GitHub（network down）。",
      failures: [],
      failedCount: 0,
      totalLogins: 2,
    });
    expect(outcome.toastText).toBe(t("zh-TW", "toast.syncFailedSeeBannerGeneric"));
    expect(outcome.toastText).not.toContain("network down");
    expect(outcome.banner?.message).toContain("network down");
  });

  it("points to the banner when every login failed", () => {
    const outcome = resolveSyncOutcome({
      locale: "zh-TW",
      phase: "done",
      message: "同步完成：新增 0 筆星標。",
      failures: [{ login: "ghost", kind: "not_found" }],
      failedCount: 1,
      totalLogins: 1,
    });
    expect(outcome.toastText).toBe(t("zh-TW", "toast.syncFailedSeeBanner", { count: 1 }));
    expect(outcome.banner?.message).toContain("@ghost");
  });

  it("defines the banner-pointer toast keys in all 5 locales", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const withCount = t(locale, "toast.syncFailedSeeBanner", { count: 2 });
      const generic = t(locale, "toast.syncFailedSeeBannerGeneric");
      expect(withCount).toContain("2");
      expect(withCount).not.toContain("{");
      expect(generic).toBeTruthy();
      expect(generic).not.toContain("{");
    }
  });
});
