// @vitest-environment happy-dom
/** The look back at a starred library: three tabs, honest numbers, five languages. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  CURATION_MILESTONES_COPY,
  CURATION_MILESTONES_LOCALES,
  CurationMilestonesCard,
  formatGrowthMultiplier,
  formatMilestoneDate,
  formatMilestoneStars,
  resolveCurationMilestonesLocale,
  type CurationMilestonesCardProps,
  type CurationMilestonesViewData,
} from "../src/components/CurationMilestonesCard";

afterEach(cleanup);

const EMPTY: CurationMilestonesViewData = {
  totalStarred: 0,
  firstStarDateKey: null,
  onThisDay: [],
  nthMilestones: [],
  earlyScoutGems: [],
};

const MEMORY = {
  fullName: "vitejs/vite",
  yearsAgo: 3,
  starredDateKey: "2023-12-24",
  language: "TypeScript",
  currentStars: 72_400,
};

const GEM = {
  fullName: "astral-sh/uv",
  starsAtDiscovery: 870,
  currentStars: 12_354,
  growthMultiplier: 14.2,
  starredDateKey: "2024-02-16",
};

const FULL: CurationMilestonesViewData = {
  totalStarred: 1234,
  firstStarDateKey: "2018-03-02",
  onThisDay: [MEMORY, { ...MEMORY, fullName: "denoland/deno", yearsAgo: 1, language: null }],
  earlyScoutGems: [GEM],
  nthMilestones: [
    { rank: 1, fullName: "facebook/react", starredDateKey: "2018-03-02", label: "The first star" },
    { rank: 100, fullName: "rust-lang/rust", starredDateKey: "2020-05-01", label: "" },
    { rank: 1000, fullName: "ziglang/zig", starredDateKey: "2025-07-09", label: "" },
  ],
};

function show(
  report: Partial<CurationMilestonesViewData> = {},
  props: Partial<CurationMilestonesCardProps> = {},
) {
  return render(
    <CurationMilestonesCard report={{ ...FULL, ...report }} locale="en" {...props} />,
  );
}

const tabs = () => screen.getAllByRole("tab");
const selected = () => screen.getByRole("tab", { selected: true });
const panel = () => screen.getByRole("tabpanel");
const open = (index: number) => fireEvent.click(tabs()[index]);

describe("empty states", () => {
  it.each(CURATION_MILESTONES_LOCALES)("shows a gentle message when all is empty (%s)", (locale) => {
    show(EMPTY, { locale });
    const copy = CURATION_MILESTONES_COPY[locale];
    expect(panel().textContent).toBe(copy.emptyTitle + copy.emptyBody);
    expect(tabs()).toHaveLength(3);
    expect(selected()).toBe(tabs()[0]);
  });

  it("explains a single empty tab without claiming the library is empty", () => {
    show({ earlyScoutGems: [] });
    open(1);
    expect(panel().textContent).toBe(CURATION_MILESTONES_COPY.en.tabEmpty.earlyScout);
  });

  it("survives missing lists and entries without a name", () => {
    show({
      onThisDay: undefined as never,
      earlyScoutGems: null as never,
      nthMilestones: [{ ...FULL.nthMilestones[0], fullName: " " }, null as never],
    });
    expect(screen.getByText(CURATION_MILESTONES_COPY.en.emptyTitle)).toBeTruthy();
    expect(tabs()[2].textContent).toBe("Milestones0");
  });
});

describe("tabs", () => {
  it("names the strip and shows a count on each tab", () => {
    show();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe("Star milestones");
    expect(tabs().map((tab) => tab.textContent)).toEqual([
      "On this day2",
      "Early finds1",
      "Milestones3",
    ]);
  });

  it.each([
    ["on this day", {}, 0],
    ["early finds", { onThisDay: [] }, 1],
    ["milestones", { onThisDay: [], earlyScoutGems: [] }, 2],
  ])("starts on the first tab with data: %s", (_name, report, index) => {
    show(report);
    expect(selected()).toBe(tabs()[index]);
  });

  it("follows data that arrives later, until the reader picks a tab", () => {
    const { rerender } = show(EMPTY);
    rerender(<CurationMilestonesCard locale="en" report={{ ...FULL, onThisDay: [] }} />);
    expect(selected()).toBe(tabs()[1]);
    open(2);
    rerender(<CurationMilestonesCard locale="en" report={FULL} />);
    expect(selected()).toBe(tabs()[2]);
  });

  it("switches by click and shows one panel at a time", () => {
    show();
    open(1);
    expect(within(panel()).getByText("astral-sh/uv")).toBeTruthy();
    expect(screen.queryByText("vitejs/vite")).toBeNull();
    open(2);
    expect(within(panel()).getByText("facebook/react")).toBeTruthy();
    open(0);
    expect(within(panel()).getByText("vitejs/vite")).toBeTruthy();
  });

  it("moves right and wraps with ArrowRight", () => {
    show();
    for (const index of [1, 2, 0]) {
      fireEvent.keyDown(selected(), { key: "ArrowRight" });
      expect(selected()).toBe(tabs()[index]);
      expect(document.activeElement).toBe(tabs()[index]);
    }
  });

  it("moves left and wraps with ArrowLeft", () => {
    show();
    for (const index of [2, 1, 0]) {
      fireEvent.keyDown(selected(), { key: "ArrowLeft" });
      expect(selected()).toBe(tabs()[index]);
      expect(document.activeElement).toBe(tabs()[index]);
    }
  });

  it("is a single Tab stop", () => {
    show();
    open(1);
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("connects every tab with a panel that exists", () => {
    show();
    for (const tab of tabs()) {
      const target = document.getElementById(tab.getAttribute("aria-controls")!);
      expect(target?.getAttribute("role")).toBe("tabpanel");
      expect(target?.getAttribute("aria-labelledby")).toBe(tab.id);
    }
  });

  it("makes a panel without buttons reachable by keyboard", () => {
    show({}, { onSelectRepo: () => {} });
    expect(panel().getAttribute("tabindex")).toBeNull();
    cleanup();
    show(EMPTY, { onSelectRepo: () => {} });
    expect(panel().getAttribute("tabindex")).toBe("0");
  });

  it("keeps ids apart when two cards share a page", () => {
    show();
    show();
    const ids = [...document.querySelectorAll("[id]")].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("on this day", () => {
  it("shows the years, name, language, stars and date", () => {
    show();
    const [first, second] = screen.getAllByTestId("memory-item");
    expect(first.textContent).toContain("3 years ago today");
    // Every fact once: the name, the year and the stars are not repeated in a sentence.
    expect(first.textContent!.split("vitejs/vite")).toHaveLength(2);
    expect(first.textContent!.split("ago today")).toHaveLength(2);
    expect(first.textContent).toContain("TypeScript");
    expect(first.textContent).toContain("72.4k ★");
    expect(first.querySelector("time")?.getAttribute("datetime")).toBe("2023-12-24");
    expect(first.querySelector("time")?.textContent).toBe("Starred Dec 24, 2023");
    expect(second.textContent).toContain("1 year ago today");
    expect(second.textContent).not.toContain("null");
  });

  it.each([Number.NaN, -2, 0, Number.POSITIVE_INFINITY])("leaves out %s years", (yearsAgo) => {
    show({ onThisDay: [{ ...MEMORY, yearsAgo }] });
    expect(panel().textContent).not.toMatch(/ago today|NaN|Infinity/);
  });
});

describe("early finds", () => {
  it("shows stars then, stars now and the growth badge", () => {
    show();
    open(1);
    const text = screen.getByTestId("gem-item").textContent!;
    expect(text).toMatch(/Then 870 ★.*→.*Now 12.4k ★/);
    expect(screen.getByTestId("growth-badge").textContent).toContain("14.2×");
  });

  it("speaks the growth and the counts in words", () => {
    show();
    open(1);
    const spoken = [...panel().querySelectorAll(".sr-only")].map((node) => node.textContent);
    expect(spoken).toEqual(["grown to 14.2 times the size", "870 stars", "12.4k stars"]);
  });

  it("shows a dash, not zero, for broken numbers and drops the badge", () => {
    show({
      earlyScoutGems: [
        { ...GEM, starsAtDiscovery: Number.NaN, currentStars: -5, growthMultiplier: Number.NaN },
      ],
    });
    open(1);
    expect(panel().textContent).toMatch(/Then — ★.*Now — ★/);
    expect(panel().textContent).toContain("star count unknown");
    expect(panel().textContent).not.toMatch(/NaN|-5/);
    expect(screen.queryByTestId("growth-badge")).toBeNull();
  });
});

describe("milestones", () => {
  it("lists the ranks in order on an ordered timeline", () => {
    show();
    open(2);
    expect(panel().querySelector("ol")).toBeTruthy();
    expect(screen.getAllByTestId("milestone-rank").map((node) => node.textContent)).toEqual([
      "1",
      "100",
      "1,000",
    ]);
  });

  it("uses the label of the report and falls back to its own", () => {
    show();
    open(2);
    const items = screen.getAllByTestId("milestone-item");
    expect(items[0].textContent).toContain("The first star");
    expect(items[1].textContent).toContain("Star no. 100");
    expect(items[0].textContent).toContain("Mar 2, 2018");
  });

  it("keeps an entry with a broken rank, without a number", () => {
    show({ nthMilestones: [{ ...FULL.nthMilestones[1], rank: Number.NaN }] });
    open(2);
    expect(screen.getByTestId("milestone-rank").textContent).toBe("★");
    expect(panel().textContent).not.toContain("NaN");
  });
});

describe("header", () => {
  it("shows the total and the first star", () => {
    show();
    expect(screen.getByTestId("milestones-summary").textContent).toBe(
      "Total stars: 1,234 · First star: Mar 2, 2018",
    );
  });

  it("leaves out what is not known", () => {
    show({ totalStarred: Number.NaN, firstStarDateKey: null });
    expect(screen.queryByTestId("milestones-summary")).toBeNull();
  });

  it("adds the class name of the caller", () => {
    show({}, { className: "extra" });
    expect(screen.getByTestId("curation-milestones-card").classList.contains("extra")).toBe(true);
  });
});

describe("selecting a project", () => {
  it.each([
    [0, "vitejs/vite"],
    [1, "astral-sh/uv"],
    [2, "rust-lang/rust"],
  ])("reports the full name from tab %i", (index, name) => {
    const onSelectRepo = vi.fn();
    show({}, { onSelectRepo });
    open(index);
    fireEvent.click(screen.getByRole("button", { name }));
    expect(onSelectRepo.mock.calls).toEqual([[name]]);
  });

  it("offers no dead buttons without a handler", () => {
    show();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("vitejs/vite").title).toBe("vitejs/vite");
  });

  it("truncates a long name and keeps it whole in the title", () => {
    const fullName = `${"o".repeat(39)}/${"r".repeat(100)}`;
    show({ onThisDay: [{ ...MEMORY, fullName }] }, { onSelectRepo: () => {} });
    const button = screen.getByRole("button", { name: fullName });
    expect(button.title).toBe(fullName);
    expect(button.classList.contains("truncate")).toBe(true);
  });
});

describe("formatting", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1k"],
    [12_354, "12.4k"],
    [999_949, "999.9k"],
    [999_950, "1M"],
    [1_240_000, "1.2M"],
    [Number.NaN, "—"],
    [-1, "—"],
    [Number.POSITIVE_INFINITY, "—"],
    [undefined, "—"],
  ])("formats %s stars as %s", (value, text) => {
    expect(formatMilestoneStars(value)).toBe(text);
  });

  it.each([
    [14.2, "14.2"],
    [14.04, "14"],
    [99.96, "100"],
    [1250.4, "1,250"],
    [0, null],
    [-3, null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
  ])("formats a growth of %s as %s", (value, text) => {
    expect(formatGrowthMultiplier(value)).toBe(text);
  });

  it.each(["", "2023-02-30", "2023-13-01", "yesterday", null])("rejects the date %s", (key) => {
    expect(formatMilestoneDate(key, "en")).toBeNull();
  });

  it("names the calendar day of the key in every time zone", () => {
    expect(formatMilestoneDate("2024-01-01", "en")).toBe("Jan 1, 2024");
    expect(formatMilestoneDate("2024-01-01", "zh-TW")).toBe("2024年1月1日");
  });
});

describe("languages", () => {
  it.each([
    ["zh-TW", "zh-TW"],
    ["zh_Hant_HK", "zh-TW"],
    ["zh", "zh-CN"],
    ["zh-Hans-HK", "zh-CN"],
    ["en-GB", "en"],
    ["ja-JP", "ja"],
    ["ko-KR", "ko"],
    ["fr", "en"],
    ["", "en"],
    [undefined, "en"],
  ])("reads %s as %s", (tag, expected) => {
    expect(resolveCurationMilestonesLocale(tag)).toBe(expected);
  });

  it.each([
    ["zh-TW", "3 年前今天", "成長為 14.2 倍", "第 100 顆星標"],
    ["zh-CN", "3 年前的今天", "增长为 14.2 倍", "第 100 颗星标"],
    ["en", "3 years ago today", "grown to 14.2 times the size", "Star no. 100"],
    ["ja", "3 年前の今日", "14.2 倍に成長", "100 個目のスター"],
    ["ko", "3년 전 오늘", "14.2배로 성장", "100번째 스타"],
  ])("renders all three tabs in %s", (locale, years, growth, nth) => {
    show({}, { locale });
    expect(screen.getByTestId("curation-milestones-card").lang).toBe(locale);
    expect(panel().textContent).toContain(years);
    open(1);
    expect(panel().textContent).toContain(growth);
    open(2);
    expect(panel().textContent).toContain(nth);
    expect(document.body.textContent).not.toMatch(/[{}]|undefined/);
  });

  it("has the same placeholders in every language", () => {
    const shape = (value: unknown): unknown =>
      typeof value === "string"
        ? (value.match(/\{\w+\}/g) ?? [])
        : Object.fromEntries(Object.entries(value as object).map(([key, v]) => [key, shape(v)]));
    for (const locale of CURATION_MILESTONES_LOCALES) {
      expect(shape(CURATION_MILESTONES_COPY[locale])).toEqual(shape(CURATION_MILESTONES_COPY.en));
    }
  });
});

describe("safety and accessibility", () => {
  const HOSTILE = '<img src=x onerror="alert(1)">';

  it("renders hostile text as text on every tab", () => {
    show({
      onThisDay: [{ ...MEMORY, fullName: HOSTILE, language: HOSTILE }],
      earlyScoutGems: [{ ...GEM, fullName: HOSTILE, starredDateKey: HOSTILE }],
      nthMilestones: [{ ...FULL.nthMilestones[0], fullName: HOSTILE, label: HOSTILE }],
    });
    for (const index of [0, 1, 2]) {
      open(index);
      expect(panel().textContent).toContain(HOSTILE);
      expect(document.querySelector("img")).toBeNull();
    }
  });

  it("gives every button a type and a name that contains its visible label", () => {
    show({}, { onSelectRepo: () => {} });
    for (const index of [0, 1, 2]) {
      open(index);
      for (const button of document.querySelectorAll("button")) {
        expect(button.getAttribute("type")).toBe("button");
        // The name comes from the content, so it cannot drift from the label (WCAG 2.5.3)
        expect(button.hasAttribute("aria-label")).toBe(false);
        expect(button.hasAttribute("aria-labelledby")).toBe(false);
        expect(button.textContent).not.toBe("");
      }
    }
  });

  it("keeps the global focus ring and injects no HTML", () => {
    const source = readFileSync("src/components/CurationMilestonesCard.tsx", "utf8");
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toMatch(/outline-none|outline:\s*["']?(none|0)/);
    expect(readFileSync("src/styles/app.css", "utf8")).toMatch(/\n:focus-visible \{\s*outline: 2px/);
  });
});
