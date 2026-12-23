import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExploreSyncBanner } from "./ExploreSyncBanner";

function renderBanner(overrides: Partial<Parameters<typeof ExploreSyncBanner>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(ExploreSyncBanner, {
      locale: "zh-TW",
      message: "GitHub API 額度受限（HTTP 403）。已抓到的資料會保留。",
      rateLimited: true,
      retryAt: "2026-02-02T02:40:00.000Z",
      retrying: false,
      onRetry: () => {},
      onDismiss: () => {},
      ...overrides,
    }),
  );
}

describe("ExploreSyncBanner", () => {
  it("renders a persistent role=alert banner with reason and retry clock", () => {
    const html = renderBanner();
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="explore-sync-banner"');
    expect(html).toContain('data-rate-limited="true"');
    expect(html).toContain("GitHub API 限流中");
    expect(html).toContain("額度受限");
    expect(html).toContain("預計");
    expect(html).toContain("重試同步");
    expect(html).toContain('aria-label="關閉同步錯誤提示"');
  });

  it("renders generic sync failures without a retry clock", () => {
    const html = renderBanner({
      message: "無法連線至 GitHub（network down）。",
      rateLimited: false,
      retryAt: null,
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain("同步失敗");
    expect(html).toContain("network down");
    expect(html).not.toContain("預計");
    expect(html).toContain("重試同步");
  });

  it("disables the retry button while a retry is in flight", () => {
    const html = renderBanner({ retrying: true });
    expect(html).toContain("重試中…");
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  it("uses a failure-count heading when one is provided", () => {
    const html = renderBanner({
      title: "3 位同步失敗",
      message: "@alice（帳號不存在或已改名）",
      rateLimited: false,
      retryAt: null,
    });
    expect(html).toContain("3 位同步失敗");
    expect(html).toContain("@alice");
    expect(html).not.toContain(">同步失敗</p>");
  });
});
