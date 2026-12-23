import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportedLocale } from "@asterism/core";
import { compactAge, formatRelativeTime } from "../src/lib/format";
import { cleanRepoDescription } from "../src/lib/repoText";

describe("cleanRepoDescription", () => {
  it.each([
    [":octocat: GitHub client", "GitHub client"],
    [":octocat:GitHub client", "GitHub client"],
    ["A list :books: of links :link:", "A list of links"],
    [":sparkles::rocket: Fast", "Fast"],
    [":sparkles: :memo: Notes", "Notes"],
    ["Vote :+1: or :-1: or :100:", "Vote or or"],
    [":e-mail: :man_technologist: :1st_place_medal: Tools", "Tools"],
    ["Fast :rocket:, small :sparkles:.", "Fast, small."],
  ])("removes emoji shortcodes from %j", (raw, expected) => {
    expect(cleanRepoDescription(raw)).toBe(expected);
  });

  it.each([
    "Daily at 12:30, resets 12:30:45",
    "Docs at https://example.com:8080/a and http://localhost:3000/:id:/edit",
    "A faster std::vector and std::chrono::seconds",
    "Uses ::before and Foo::bar::baz",
    "Maps ports :8080:80",
    "Note: small, fast: simple",
    "urn:isbn:0451450523 and node:fs:promises",
    "The .NET runtime",
    "Emoji 🚀 stay",
  ])("keeps %j", (text) => {
    expect(cleanRepoDescription(text)).toBe(text);
  });

  it("removes private-use characters", () => {
    expect(cleanRepoDescription("\uF8FF Swift tools for \uF8FF macOS")).toBe("Swift tools for macOS");
    expect(cleanRepoDescription("\uE000a\uE0A0b\uF8FF")).toBe("a b");
    expect(cleanRepoDescription("Made for \uF8FF.")).toBe("Made for.");
  });

  it("handles mixed Chinese and English", () => {
    expect(cleanRepoDescription(":books: 開源書單 :link: Awesome 資源，每天 08:30 更新")).toBe(
      "開源書單 Awesome 資源，每天 08:30 更新",
    );
    expect(cleanRepoDescription("好用的工具:rocket:，支援 macOS \uF8FF")).toBe(
      "好用的工具，支援 macOS",
    );
  });

  it("collapses whitespace and returns an empty string when nothing is left", () => {
    expect(cleanRepoDescription("  a \n\t b  ")).toBe("a b");
    for (const empty of [undefined, null, "", "  ", ":octocat:", "\uF8FF"]) {
      expect(cleanRepoDescription(empty)).toBe("");
    }
  });
});

describe("compactAge", () => {
  const NOW = Date.parse("2026-12-23T12:00:00Z");
  const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes from days to months to years", () => {
    const zh = (days: number) => compactAge(daysAgo(days), "zh-TW").replace(/\s/g, "");
    expect(zh(0)).toBe("今天");
    expect(zh(3)).toBe("3天前");
    expect(zh(29)).toBe("29天前");
    expect(zh(30)).toBe("1個月前");
    expect(zh(364)).toBe("12個月前");
    expect(zh(365)).toBe("1年前");
    expect(zh(800)).toBe("2年前");
  });

  it("is written in each locale and never as a date", () => {
    const locales: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
    const ages = locales.map((locale) => compactAge(daysAgo(65), locale));
    expect(new Set(ages).size).toBe(locales.length);
    for (const age of ages) expect(age).toMatch(/^2\D+$/);
  });

  it("clamps future dates to today and leaves invalid dates out", () => {
    expect(compactAge(daysAgo(-5), "en")).toBe("today");
    expect(compactAge("not a date", "en")).toBe("");
    expect(compactAge("", "en")).toBe("");
  });

  it("is what formatRelativeTime shows from 30 days on", () => {
    expect(formatRelativeTime(daysAgo(29), "en")).toBe("29d ago");
    for (const days of [30, 400]) {
      expect(formatRelativeTime(daysAgo(days), "zh-TW")).toBe(compactAge(daysAgo(days), "zh-TW"));
    }
  });
});
