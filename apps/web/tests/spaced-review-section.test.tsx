// @vitest-environment happy-dom
/** The review cards of the reading queue and the storage behind them, on a fixed clock. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, spacedReviewLabels, type SpacedReviewState } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SPACED_REVIEW_STRINGS,
  SpacedReviewSection,
  type SpacedReviewSectionProps,
} from "../src/components/SpacedReviewSection";
import type { ReadingQueueEntry } from "../src/lib/readingQueue";
import {
  MAX_SPACED_REVIEW_RECORDS,
  SPACED_REVIEW_STORAGE_KEY,
  findSpacedReview,
  readSpacedReviews,
  replaceSpacedReview,
  writeSpacedReviews,
} from "../src/lib/spacedReviewStorage";

/** Local noon, so that the calendar day is the 24th in every time zone. */
const NOW = new Date(2026, 11, 24, 12);
const daysAgo = (days: number) => new Date(2026, 11, 24 - days, 12).toISOString();
const entry = (fullName: string, addedDaysAgo: number, goalNote = ""): ReadingQueueEntry => ({
  fullName,
  status: "queued",
  goalNote,
  addedAt: daysAgo(addedDaysAgo),
  updatedAt: daysAgo(addedDaysAgo),
});
const review = (fullName: string, patch: Partial<SpacedReviewState> = {}): SpacedReviewState => ({
  fullName,
  lastReviewedAt: daysAgo(10),
  reviewCount: 2,
  confidence: "good",
  level: 2,
  streak: 2,
  dueOn: "2026-12-24",
  ...patch,
});

/** Overdue, due today and saved today. */
const ITEMS = [entry("acme/fresh", 0), entry("acme/today", 1), entry("acme/late", 5, "how it stores its index")];

let copied: string[];
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  copied = [];
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
    writeText: async (text: string) => void copied.push(text),
  } as unknown as Clipboard);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const toggle = () => screen.getByTestId("spaced-review-toggle");
const cards = () => screen.queryAllByTestId("spaced-review-card").map((el) => el.dataset.fullname);
const card = (name: string) =>
  screen.getAllByTestId("spaced-review-card").find((el) => el.dataset.fullname === name)!;
const grade = (name: string, value: string) =>
  fireEvent.click(card(name).querySelector(`[data-grade="${value}"]`)!);
const status = () => screen.getByTestId("spaced-review-status").textContent;
const focusedName = () => (document.activeElement as HTMLElement).dataset.reviewOpen;
function open(props: Partial<SpacedReviewSectionProps> = {}) {
  const view = render(<SpacedReviewSection items={ITEMS} locale="en" onSelectRepo={() => {}} {...props} />);
  fireEvent.click(toggle());
  return view;
}

describe("the folded section", () => {
  it("says what is due before it is opened", () => {
    render(<SpacedReviewSection items={ITEMS} locale="en" />);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().textContent).toBe("Spaced review 2 due · 1 overdue");
    expect(cards()).toEqual([]);
    const panel = document.getElementById(toggle().getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);
    fireEvent.click(toggle());
    expect(panel.hidden).toBe(false);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle());
    expect(panel.hidden).toBe(true);
  });

  it("leaves out the overdue count when nothing is late", () => {
    render(<SpacedReviewSection items={[ITEMS[1]]} locale="en" />);
    expect(screen.getByTestId("spaced-review-count").textContent).toBe("1 due");
  });

  it("stays calm when nothing is due", () => {
    open({ items: [ITEMS[0]] });
    expect(screen.getByTestId("spaced-review-count").textContent).toBe("Nothing due today");
    expect(screen.getByTestId("spaced-review-empty").textContent).toBe(
      "Nothing to review today. Next is acme/fresh on Dec 25.",
    );
  });

  it("explains itself without any project", () => {
    open({ items: [] });
    expect(screen.getByTestId("spaced-review-empty").textContent).toContain("comes up here the next day");
    expect(screen.queryByTestId("spaced-review-copy")).toBeNull();
  });
});

describe("the cards", () => {
  it("show the latest first, with both dates and the reading goal", () => {
    writeSpacedReviews([review("acme/today")]);
    open();
    expect(cards()).toEqual(["acme/late", "acme/today"]);
    const dates = (name: string) => within(card(name)).getByTestId("spaced-review-dates").textContent;
    expect(dates("acme/late")).toBe("Due Dec 20 · 4 days overdue · Not reviewed yet");
    expect(dates("acme/today")).toBe("Due today · Last reviewed Dec 14");
    expect(within(card("acme/late")).getByTestId("spaced-review-goal").textContent).toBe(
      "Research goal: how it stores its index",
    );
    expect(within(card("acme/today")).queryByTestId("spaced-review-goal")).toBeNull();
    expect(screen.getByTestId("spaced-review-upcoming").textContent).toBe("Later reviews (1)acme/freshDec 25");
  });

  it("open the project in the app and on GitHub", () => {
    const onSelectRepo = vi.fn();
    const { rerender } = open({ onSelectRepo });
    fireEvent.click(within(card("acme/late")).getByRole("button", { name: "acme/late" }));
    expect(onSelectRepo).toHaveBeenCalledWith("acme/late");
    const link = within(card("acme/late")).getByRole("link", { name: "Open acme/late on GitHub" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/late");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    rerender(<SpacedReviewSection items={ITEMS} locale="en" />);
    expect(within(card("acme/late")).getByRole("link", { name: "acme/late" }).getAttribute("href")).toBe(
      "https://github.com/acme/late",
    );
  });

  it("show the next interval on every grade", () => {
    writeSpacedReviews([review("acme/today", { level: 3 })]);
    open();
    const group = within(card("acme/today")).getByRole("group", { name: /How well do you remember acme\/today\?/ });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Again 1 day",
      "Hard 14 days",
      "Good 30 days",
      "Easy 60 days",
    ]);
  });
});

describe("grading", () => {
  it.each([
    ["again", "2026-12-25", 0, 0],
    ["hard", "2026-12-31", 2, 2],
    ["good", "2027-01-07", 3, 3],
    ["easy", "2027-01-23", 4, 3],
  ])("%s plans the next review and saves it", (value, dueOn, level, streak) => {
    writeSpacedReviews([review("acme/today")]);
    open();
    grade("acme/today", value);
    expect(cards()).toEqual(["acme/late"]);
    expect(readSpacedReviews()).toEqual([
      { fullName: "acme/today", lastReviewedAt: NOW.toISOString(), reviewCount: 3, confidence: value, level, streak, dueOn },
    ]);
  });

  it("announces the next date, with the year when it is another one", () => {
    writeSpacedReviews([review("acme/today")]);
    open();
    grade("acme/today", "good");
    expect(status()).toBe("Next review of acme/today: Jan 7, 2027");
    expect(screen.getByTestId("spaced-review-status").getAttribute("role")).toBe("status");
    expect(screen.getByTestId("spaced-review-count").textContent).toBe("1 due · 1 overdue");
  });

  it("moves the keyboard to the next card and at last to the heading", () => {
    open({ items: [...ITEMS, entry("acme/later", 3)] });
    expect(cards()).toEqual(["acme/late", "acme/later", "acme/today"]);
    grade("acme/later", "good");
    expect(focusedName()).toBe("acme/today");
    grade("acme/today", "good");
    expect(focusedName()).toBe("acme/late");
    grade("acme/late", "easy");
    expect(document.activeElement).toBe(toggle());
    expect(screen.getByTestId("spaced-review-empty").textContent).toContain("Nothing to review today.");
  });

  it("snoozes without counting a review", () => {
    writeSpacedReviews([review("acme/today")]);
    open();
    fireEvent.click(within(card("acme/today")).getByRole("button", { name: "Snooze 3 days — acme/today" }));
    expect(status()).toBe("Next review of acme/today: Dec 27");
    expect(readSpacedReviews()).toEqual([review("acme/today", { dueOn: "2026-12-27" })]);
  });

  it("undoes the last grade and returns to its card", () => {
    const before = review("acme/today");
    writeSpacedReviews([before]);
    open();
    expect(screen.queryByTestId("spaced-review-undo")).toBeNull();
    grade("acme/today", "again");
    fireEvent.click(screen.getByTestId("spaced-review-undo"));
    expect(readSpacedReviews()).toEqual([before]);
    expect(focusedName()).toBe("acme/today");
    expect(status()).toBe("Review of acme/today undone");
    expect(screen.queryByTestId("spaced-review-undo")).toBeNull();
    // A first review leaves nothing behind.
    grade("acme/late", "good");
    fireEvent.click(screen.getByTestId("spaced-review-undo"));
    expect(readSpacedReviews()).toEqual([before]);
  });

  it("comes back on the day it is due", () => {
    const { unmount } = open();
    grade("acme/late", "good");
    unmount();
    vi.setSystemTime(new Date(2026, 11, 26, 23, 59));
    const next = open();
    expect(cards()).not.toContain("acme/late");
    // The same mounted section, two minutes later.
    vi.setSystemTime(new Date(2026, 11, 27, 0, 1));
    next.rerender(<SpacedReviewSection items={ITEMS} locale="en" />);
    expect(card("acme/late").dataset.bucket).toBe("dueToday");
  });
});

describe("copying", () => {
  it("writes the list without reading goals", async () => {
    open();
    await act(async () => void fireEvent.click(screen.getByTestId("spaced-review-copy")));
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain("- [ ] [acme/late](https://github.com/acme/late): Due 2026-12-20, 4 days overdue");
    expect(copied[0]).not.toContain("index");
    expect(screen.getByTestId("spaced-review-copy-status").textContent).toContain("without research goals");
  });

  it("says when the clipboard is closed", async () => {
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard);
    open();
    await act(async () => void fireEvent.click(screen.getByTestId("spaced-review-copy")));
    expect(screen.getByTestId("spaced-review-copy-status").textContent).toContain("Could not copy");
  });
});

describe("saved reviews", () => {
  it("survives storage that cannot be read or written, and says so", () => {
    const refuse = () => {
      throw new Error("SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, clear: () => {} });
    open();
    grade("acme/late", "good");
    expect(cards()).toEqual(["acme/today"]);
    expect(status()).toContain("The browser could not save this change.");
    // The first grade is still known after the second one.
    grade("acme/today", "good");
    expect(cards()).toEqual([]);
  });

  it("follows another tab", () => {
    open();
    localStorage.setItem(SPACED_REVIEW_STORAGE_KEY, JSON.stringify({ reviews: [review("ACME/late", { dueOn: "2026-12-30" })] }));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "asterism:other" })));
    expect(cards()).toHaveLength(2);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: SPACED_REVIEW_STORAGE_KEY })));
    expect(cards()).toEqual(["acme/today"]);
  });

  it("reads broken payloads as far as they can be used", () => {
    const read = (raw: string | null) => readSpacedReviews({ getItem: () => raw });
    for (const raw of [null, "", "{", "5", "null", "[]", '"x"', "{}", '{"reviews":{}}', '{"reviews":[null,1,"a",[]]}']) {
      expect(read(raw)).toEqual([]);
    }
    const good = review("acme/one");
    const raw = `{"version":9,"reviews":[${[
      JSON.stringify(good),
      JSON.stringify({ ...review("Acme/ONE"), level: 0 }),
      JSON.stringify(review("../etc")),
      `{"fullName":"acme/evil","__proto__":{"polluted":true}}`,
      JSON.stringify({ fullName: "acme/two", level: "x", dueOn: "2026-02-30", note: "private" }),
    ].join(",")}]}`;
    expect(read(raw)).toEqual([
      good,
      { fullName: "acme/two", lastReviewedAt: null, reviewCount: 0, confidence: null, level: 0, streak: 0, dueOn: null },
    ]);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(readSpacedReviews(null)).toEqual([]);
  });

  it("writes known fields only and keeps the latest records", () => {
    let raw = "";
    const store = { setItem: (_: string, value: string) => void (raw = value) };
    expect(writeSpacedReviews([{ ...review("acme/one"), goalNote: "private" } as SpacedReviewState], store)).toBe(true);
    expect(raw).not.toContain("private");
    writeSpacedReviews(Array.from({ length: 600 }, (_, i) => review(`acme/r${i}`)), store);
    const kept = readSpacedReviews({ getItem: () => raw });
    expect([kept.length, kept[0].fullName]).toEqual([MAX_SPACED_REVIEW_RECORDS, "acme/r0"]);
    expect(writeSpacedReviews([], null)).toBe(false);
  });

  it("replaces a record whatever its case", () => {
    const list = [review("acme/one"), review("acme/two")];
    const next = replaceSpacedReview(list, "ACME/Two", review("acme/two", { level: 5 }));
    expect(next.map((r) => [r.fullName, r.level])).toEqual([["acme/two", 5], ["acme/one", 2]]);
    expect(findSpacedReview(next, "Acme/ONE")?.fullName).toBe("acme/one");
    expect(replaceSpacedReview(list, "acme/one", null)).toEqual([list[1]]);
  });
});

describe("languages and craft", () => {
  it("speaks five languages and English for the rest", () => {
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      const { container } = open({ locale });
      const section = screen.getByTestId("spaced-review-section");
      expect(section.getAttribute("lang")).toBe(locale);
      expect(section.textContent).toContain(spacedReviewLabels(locale).title);
      expect(section.textContent).toContain(SPACED_REVIEW_STRINGS[locale].intro);
      expect(container.innerHTML).not.toMatch(/undefined|NaN|Invalid Date|\[object/);
      seen.add(section.textContent!);
      cleanup();
    }
    expect(seen.size).toBe(SUPPORTED_LOCALES.length);
    open({ locale: "kl" });
    expect(screen.getByRole("region", { name: "Spaced review" })).toBeTruthy();
  });

  it("has the same words to fill in every language", () => {
    const keys = Object.keys(SPACED_REVIEW_STRINGS.en).sort();
    for (const locale of SUPPORTED_LOCALES) expect(Object.keys(SPACED_REVIEW_STRINGS[locale]).sort()).toEqual(keys);
  });

  it("names every control and keeps to the colour tokens", () => {
    const { container } = open();
    grade("acme/today", "good");
    for (const button of container.querySelectorAll("button")) expect(button.type).toBe("button");
    for (const el of container.querySelectorAll("button, a")) {
      expect((el.getAttribute("aria-label") ?? el.textContent ?? "").trim()).not.toBe("");
    }
    const source = readFileSync(join(import.meta.dirname, "../src/components/SpacedReviewSection.tsx"), "utf8");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|dangerouslySetInnerHTML/i);
  });
});
