import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";
import { t } from "../src/i18n";
import { MESSAGES } from "../src/i18n/messages";

describe("Web message dictionaries", () => {
  it("defines every locale's keys with matching coverage", () => {
    const baseKeys = Object.keys(MESSAGES["zh-TW"]).sort();
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(MESSAGES[locale]).sort()).toEqual(baseKeys);
    }
  });

  it("keeps the 5 locale dictionaries on exactly the same key set", () => {
    const baseKeys = Object.keys(MESSAGES["zh-TW"]).sort();
    expect(baseKeys.length).toBeGreaterThan(0);
    for (const locale of SUPPORTED_LOCALES) {
      const localeKeys = Object.keys(MESSAGES[locale]).sort();
      expect(localeKeys, `locale ${locale} key set differs`).toEqual(baseKeys);
      expect(localeKeys.length).toBe(baseKeys.length);
    }
  });

  it("covers every drawer-keyboard key in all 5 locales", () => {
    const drawerKeyboardKeys = [
      "library.export.digestTitle",
      "library.export.summary",
      "library.export.savedRepositories",
      "library.export.skippedRepositories",
      "library.export.languages",
      "library.export.tags",
      "library.export.starSources",
      "library.export.noSaved",
      "library.export.skippedHeading",
      "library.export.field.stars",
      "library.export.field.language",
      "library.export.field.description",
      "library.export.field.starredBy",
      "library.export.field.saved",
      "library.export.field.note",
      "library.export.field.tags",
      "library.export.undated",
      "library.skipped.searchAria",
      "library.skipped.activeTag",
      "library.skipped.clearTag",
      "library.skipped.emptyFilteredTitle",
      "library.skipped.emptyFilteredBody",
      "library.skipped.visibleCount",
      "library.tags.filterSkippedAria",
      "shortcuts.search",
      "shortcuts.drawerHeading",
      "shortcuts.drawerDecide",
      "shortcuts.drawerReason",
      "shortcuts.drawerFocusReading",
      "drawer.focusReading.toggle",
      "drawer.focusReading.enter",
      "drawer.focusReading.exit",
    ] as const;

    for (const locale of SUPPORTED_LOCALES) {
      for (const key of drawerKeyboardKeys) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale} is missing ${key}`).toBeTruthy();
        expect(value, `${locale} has an empty ${key}`).not.toBe(key);
      }
    }
  });

  it("covers every drawer drawer copy key in all 5 locales", () => {
    const drawerKeys = [
      "drawer.exec.agent",
      "drawer.exec.heuristic",
      "drawer.exec.heuristicFallback",
      "drawer.exec.heuristicNote",
      "drawer.exec.model",
      "drawer.exec.toolCall",
      "drawer.exec.toolCalls",
      "drawer.exec.duration",
      "drawer.exec.traceStep",
      "drawer.exec.traceSteps",
      "drawer.exec.truncated",
      "drawer.exec.statusOk",
      "drawer.exec.statusError",
      "drawer.exec.statusSkipped",
      "drawer.exec.analysisHeading",
      "drawer.nav.prev",
      "drawer.nav.next",
    ] as const;

    for (const locale of SUPPORTED_LOCALES) {
      for (const key of drawerKeys) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale} is missing ${key}`).toBeTruthy();
        expect(value, `${locale} has an empty ${key}`).not.toBe(key);
      }
    }
  });

  it("renders the drawer drawer counts with the right singular form", () => {
    expect(t("en", "drawer.exec.toolCall", { count: 1 })).toBe("1 tool call");
    expect(t("en", "drawer.exec.toolCalls", { count: 3 })).toBe("3 tool calls");
    expect(t("en", "drawer.exec.traceStep", { count: 1 })).toBe("Trace · 1 step");
    expect(t("en", "drawer.exec.traceSteps", { count: 4 })).toBe("Trace · 4 steps");
    expect(t("zh-TW", "drawer.exec.toolCall", { count: 1 })).toBe("1 次工具呼叫");
    expect(t("zh-TW", "drawer.exec.toolCalls", { count: 3 })).toBe("3 次工具呼叫");
    expect(t("ja", "drawer.exec.traceSteps", { count: 2 })).toBe("実行トレース · 2 ステップ");
    expect(t("ko", "drawer.exec.toolCalls", { count: 2 })).toBe("도구 호출 2회");
  });

  it("localizes the export headings per locale", () => {
    expect(t("en", "library.export.digestTitle")).toBe("Asterism Library Digest");
    expect(t("zh-TW", "library.export.digestTitle")).toBe("Asterism 收藏摘要");
    expect(t("zh-CN", "library.export.digestTitle")).toBe("Asterism 收藏摘要");
    expect(t("ja", "library.export.digestTitle")).toBe("Asterism ライブラリダイジェスト");
    expect(t("ko", "library.export.digestTitle")).toBe("Asterism 라이브러리 다이제스트");
  });
  it("localizes the Explore pager copy for all 5 locales", () => {
    const expected: Record<SupportedLocale, { more: string; shown: string }> = {
      "zh-TW": { more: "顯示更多 (+12)", shown: "已顯示 30 / 42" },
      "zh-CN": { more: "显示更多 (+12)", shown: "已显示 30 / 42" },
      en: { more: "Show more (+12)", shown: "Showing 30 of 42" },
      ja: { more: "さらに表示 (+12)", shown: "42 件中 30 件を表示" },
      ko: { more: "더 보기 (+12)", shown: "42개 중 30개 표시" },
    };

    for (const locale of SUPPORTED_LOCALES) {
      expect(t(locale, "explore.pager.more", { count: 12 })).toBe(expected[locale].more);
      expect(t(locale, "explore.pager.shown", { shown: 30, total: 42 })).toBe(expected[locale].shown);
    }
  });

  it("localizes the NEW badge label for all 5 locales", () => {
    const expected: Record<SupportedLocale, string> = {
      "zh-TW": "新",
      "zh-CN": "新",
      en: "NEW",
      ja: "新",
      ko: "새",
    };

    for (const locale of SUPPORTED_LOCALES) {
      expect(t(locale, "explore.newBadgeLabel")).toBe(expected[locale]);
    }
  });
  it("covers every sync-failure key in all 5 locales", () => {
    const syncFailureKeys = [
      "toast.syncFailedCount",
      "toast.syncFailedLoginNotFound",
      "explore.syncError.failedCountTitle",
    ] as const;

    for (const locale of SUPPORTED_LOCALES) {
      for (const key of syncFailureKeys) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale} is missing ${key}`).toBeTruthy();
        expect(value, `${locale} has an empty ${key}`).not.toBe(key);
      }
    }
  });

  it("localizes the sync failure count for all 5 locales", () => {
    const expected: Record<SupportedLocale, string> = {
      "zh-TW": "3 位同步失敗",
      "zh-CN": "3 位同步失败",
      en: "3 account(s) failed to sync",
      ja: "3 件のアカウントで同期に失敗しました",
      ko: "3개 계정 동기화 실패",
    };

    for (const locale of SUPPORTED_LOCALES) {
      expect(t(locale, "toast.syncFailedCount", { count: 3 })).toBe(expected[locale]);
      expect(t(locale, "explore.syncError.failedCountTitle", { count: 3 })).toBe(
        expected[locale],
      );
    }
  });

  it("localizes trending toast messages for all 5 locales", () => {
    const expected: Record<SupportedLocale, { done: string; error: string }> = {
      "zh-TW": {
        done: "已更新趨勢前沿：發現 7 個高速成長專案",
        error: "更新趨勢前沿失敗：timeout",
      },
      "zh-CN": {
        done: "已更新趋势前沿：发现 7 个高速成长项目",
        error: "更新趋势前沿失败：timeout",
      },
      en: {
        done: "Updated trending discovery: found 7 rising repositories",
        error: "Failed to refresh trending: timeout",
      },
      ja: {
        done: "トレンドを更新しました：急上昇リポジトリ 7 件を取得",
        error: "トレンドの更新に失敗しました：timeout",
      },
      ko: {
        done: "트렌드 탐색을 업데이트했습니다: 급상승 저장소 7개 발견",
        error: "트렌드 업데이트 실패: timeout",
      },
    };

    for (const locale of SUPPORTED_LOCALES) {
      expect(t(locale, "toast.trendingUpdated", { count: 7 })).toBe(expected[locale].done);
      expect(t(locale, "toast.trendingFailed", { error: "timeout" })).toBe(expected[locale].error);
    }
  });

  it("localizes the focus reading toggle for all 5 locales", () => {
    const expected: Record<SupportedLocale, { toggle: string; enter: string; exit: string }> = {
      "zh-TW": {
        toggle: "專注閱讀模式",
        enter: "展開為專注閱讀模式 (F)",
        exit: "回到標準抽屜寬度 (F)",
      },
      "zh-CN": {
        toggle: "专注阅读模式",
        enter: "展开为专注阅读模式 (F)",
        exit: "回到标准抽屉宽度 (F)",
      },
      en: {
        toggle: "Focus reading mode",
        enter: "Expand into focus reading mode (F)",
        exit: "Return to the standard drawer width (F)",
      },
      ja: {
        toggle: "集中読書モード",
        enter: "集中読書モードに展開 (F)",
        exit: "標準のドロワー幅に戻す (F)",
      },
      ko: {
        toggle: "집중 읽기 모드",
        enter: "집중 읽기 모드로 펼치기 (F)",
        exit: "표준 서랍 너비로 되돌리기 (F)",
      },
    };
    for (const locale of SUPPORTED_LOCALES) {
      expect(t(locale, "drawer.focusReading.toggle")).toBe(expected[locale].toggle);
      expect(t(locale, "drawer.focusReading.enter")).toBe(expected[locale].enter);
      expect(t(locale, "drawer.focusReading.exit")).toBe(expected[locale].exit);
    }
  });

  it("names the GitHub links with their visible text in all 5 locales (WCAG 2.5.3)", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const radar = t(locale, "library.radar.open", { repo: "acme/tool", tag: "v2.0.0" });
      expect(radar).toContain(t(locale, "library.radar.notes"));
      expect(radar).toContain("acme/tool v2.0.0");
      const row = t(locale, "library.goGithubAria", { repo: "acme/tool" });
      expect(row).toContain(t(locale, "library.goGithub"));
      expect(row).toContain("acme/tool");
    }
  });
});
