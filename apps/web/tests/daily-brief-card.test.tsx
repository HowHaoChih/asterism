// @vitest-environment happy-dom
/** The daily brief card on its own, and the check marks it keeps in the browser. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  SUPPORTED_LOCALES,
  buildDailyBrief,
  dailyBriefLabels,
  formatDailyBriefMarkdown,
  type DailyBriefSnapshot,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAILY_BRIEF_STRINGS, DailyBriefCard, type DailyBriefCardProps } from "../src/components/DailyBriefCard";
import {
  DAILY_BRIEF_KEPT_DAYS,
  dailyBriefStorageKey,
  isDailyBriefDay,
  localDay,
  parseDailyBriefDays,
  readDailyBriefText,
  writeDailyBriefDay,
} from "../src/lib/dailyBriefStorage";

const NOW = "2026-12-25T12:00:00Z";
const daysAgo = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
const SNAPSHOT: DailyBriefSnapshot = {
  repos: [
    { fullName: "acme/archived", archived: true, usageStatus: "using", starredAt: daysAgo(90) },
    { fullName: "acme/shipped", latestRelease: { publishedAt: daysAgo(3), isMajor: true }, starredAt: daysAgo(90) },
    { fullName: "acme/old", starredAt: daysAgo(400) },
  ],
  queue: [{ fullName: "acme/open", status: "reading", addedAt: daysAgo(20), updatedAt: daysAgo(6) }],
  reviews: [{ fullName: "acme/due", dueOn: "2026-12-21", reviewCount: 1, lastReviewedAt: daysAgo(9) }],
};
const PLAN = buildDailyBrief(SNAPSHOT, { referenceDate: NOW });
const CLEAR = buildDailyBrief({ repos: [{ fullName: "acme/a", starredAt: daysAgo(3) }] }, { referenceDate: NOW });
const EMPTY = buildDailyBrief({}, { referenceDate: NOW });

const onDoneChange = vi.fn();
const onOpenRepo = vi.fn();
const card = (props: Partial<DailyBriefCardProps> = {}) => (
  <DailyBriefCard brief={PLAN} locale="en" done={false} onDoneChange={onDoneChange} onOpenRepo={onOpenRepo} {...props} />
);
const show = (props?: Partial<DailyBriefCardProps>) => render(card(props));
const text = (id: string) => screen.getByTestId(id).textContent;

const setClipboard = (value: unknown) =>
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  writeText = vi.fn().mockResolvedValue(undefined);
  setClipboard({ writeText });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  onDoneChange.mockReset();
  onOpenRepo.mockReset();
});

/** The rules of axe that can be checked without a layout; the browser run covers the rest. */
function expectAccessible(container: HTMLElement) {
  const ids = [...container.querySelectorAll("[id]")].map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const element of container.querySelectorAll("[aria-labelledby]")) {
    expect(document.getElementById(element.getAttribute("aria-labelledby")!)?.textContent).toBeTruthy();
  }
  const names = [...container.querySelectorAll("button")].map((button) => {
    const label = button.getAttribute("aria-label");
    // Speech input: the name contains the visible label.
    if (label) expect(label).toContain(button.textContent);
    return (label ?? button.textContent)!.trim();
  });
  expect(names.every(Boolean)).toBe(true);
  expect(new Set(names).size, "every button has its own name").toBe(names.length);
  for (const list of container.querySelectorAll("ol, ul")) expect(list.getAttribute("aria-label")).toBeTruthy();
  for (const icon of container.querySelectorAll("svg")) expect(icon.getAttribute("aria-hidden")).toBe("true");
}

describe("the card", () => {
  it("shows the day, the plan and what else is waiting", () => {
    show();
    const section = screen.getByRole("region", { name: "Daily curator brief" });
    expect(section.dataset).toMatchObject({ status: "plan", done: "false" });
    expect(text("daily-brief-date")).toBe("Friday, December 25, 2026");
    expect(screen.getByTestId("daily-brief-date").getAttribute("datetime")).toBe("2026-12-25");
    expect(text("daily-brief-plan")).toBe("3 actions, about 38 min");
    const rows = within(screen.getByRole("list", { name: "First today" })).getAllByRole("listitem");
    expect(rows.map((row) => row.dataset.kind)).toEqual(["archived", "review", "read"]);
    expect(rows[0]!.textContent).toMatch(/acme\/archived.*in use · 10 min/);
    expect(rows[1]!.textContent).toMatch(/Review 1 project.*4 days overdue.*Grade them in the reading queue/);
    expect(rows[2]!.textContent).toMatch(/acme\/open.*No progress for 6 days/);
    expect(text("daily-brief-reviews")).toBe("1 overdue");
    expect(text("daily-brief-queue")).toBe("1 in progress");
    expect(text("daily-brief-revisit")).toMatch(/acme\/(old|shipped)/);
    const alerts = within(screen.getByRole("list", { name: "Alerts" })).getAllByRole("listitem");
    expect(alerts.map((alert) => alert.textContent)).toEqual(["1 archived, 1 in use", "1 major release"]);
    // Only what is in use is a warning.
    expect(alerts.map((alert) => alert.style.color)).toEqual(["var(--status-warn)", "var(--ink-muted)"]);
  });

  it("opens the project of an action and the rediscovery", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Open acme/archived" }));
    fireEvent.click(within(screen.getByTestId("daily-brief-revisit")).getByRole("button"));
    expect(onOpenRepo.mock.calls).toEqual([["acme/archived"], [PLAN.revisit!.repo]]);
  });

  it("replaces the plan with a calm line once today is done, and keeps the focus", () => {
    const { rerender } = show();
    const button = screen.getByRole("button", { name: "Mark today done" });
    button.focus();
    fireEvent.click(button);
    expect(onDoneChange).toHaveBeenCalledExactlyOnceWith(true);
    rerender(card({ done: true }));
    expect(screen.queryByTestId("daily-brief-actions")).toBeNull();
    expect(screen.queryByTestId("daily-brief-plan")).toBeNull();
    expect(text("daily-brief-state")).toBe("Today’s brief is done. Tomorrow brings a new plan.");
    expect(document.activeElement?.textContent).toBe("Reopen today");
    fireEvent.click(document.activeElement!);
    expect(onDoneChange).toHaveBeenLastCalledWith(false);
  });

  it("says so when the browser did not store the mark", () => {
    show({ done: true, saved: false });
    expect(screen.getByRole("alert").textContent).toContain("could not save this mark");
  });

  it("is calm without actions, and explains itself without a library", () => {
    show({ brief: CLEAR });
    expect(text("daily-brief-state")).toContain("Nothing needs your attention today.");
    expect(screen.queryByTestId("daily-brief-actions")).toBeNull();
    expect(screen.queryByTestId("daily-brief-alerts")).toBeNull();
    expect(screen.queryByTestId("daily-brief-revisit")).toBeNull();
    cleanup();
    show({ brief: EMPTY });
    expect(text("daily-brief-empty")).toMatch(/^No projects saved yet\. Star projects on GitHub/);
    // Nothing to do, to copy or to finish.
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it.each(SUPPORTED_LOCALES)("speaks %s in every state, with accessible names", (locale) => {
    const strings = DAILY_BRIEF_STRINGS[locale];
    expect(Object.keys(strings)).toEqual(Object.keys(DAILY_BRIEF_STRINGS.en));
    if (locale !== "en") {
      for (const [key, value] of Object.entries(strings)) {
        expect(value, key).not.toBe(DAILY_BRIEF_STRINGS.en[key as keyof typeof strings]);
      }
    }
    for (const props of [{}, { done: true }, { brief: CLEAR }, { brief: EMPTY }, { saved: false }]) {
      const { container } = show({ locale, ...props });
      expect(screen.getByTestId("daily-brief-card").getAttribute("lang")).toBe(locale);
      expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(dailyBriefLabels(locale).title);
      expect(container.textContent).not.toMatch(/undefined|null|NaN/);
      expectAccessible(container);
      cleanup();
    }
  });

  it("reads English for an unknown locale", () => {
    show({ locale: "fr" });
    expect(screen.getByTestId("daily-brief-card").getAttribute("lang")).toBe("en");
  });

  it("shows hostile names as text", () => {
    const brief = { ...PLAN, actions: [{ ...PLAN.actions[0]!, repo: "<img src=x onerror=alert(1)>" }] };
    const { container } = show({ brief });
    expect(container.querySelector("img")).toBeNull();
    expect(text("daily-brief-action")).toContain("<img src=x");
  });
});

describe("the summary", () => {
  it("is copied without a project name", async () => {
    show({ locale: "ja" });
    fireEvent.click(screen.getByTestId("daily-brief-copy"));
    await vi.waitFor(() => expect(text("daily-brief-message")).toBe(DAILY_BRIEF_STRINGS.ja.copied));
    const [copied] = writeText.mock.calls[0] as [string];
    expect(copied).toBe(formatDailyBriefMarkdown(PLAN, "ja"));
    expect(copied).not.toContain("acme");
  });

  it("points to the download when copying fails or is not available", async () => {
    for (const clipboard of [{ writeText: vi.fn().mockRejectedValue(new Error("no")) }, undefined]) {
      setClipboard(clipboard);
      show();
      fireEvent.click(screen.getByTestId("daily-brief-copy"));
      await vi.waitFor(() => expect(text("daily-brief-message")).toBe("Could not copy. Download it instead."));
      cleanup();
    }
  });

  it("is downloaded under a safe name", async () => {
    let blob: Blob | undefined;
    let name = "";
    vi.spyOn(URL, "createObjectURL").mockImplementation((value) => ((blob = value as Blob), "blob:brief"));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    show();
    fireEvent.click(screen.getByTestId("daily-brief-download"));
    expect(name).toBe("asterism-daily-brief-2026-12-25.md");
    expect(await blob!.text()).toBe(formatDailyBriefMarkdown(PLAN, "en"));
    expect(text("daily-brief-message")).toBe("Summary downloaded, without project names.");
  });
});

describe("the stored days", () => {
  const KEY = dailyBriefStorageKey("demo");
  const days = (scope = "demo") => parseDailyBriefDays(readDailyBriefText(scope));

  it("marks a day, takes it back, and keeps libraries apart", () => {
    expect(writeDailyBriefDay("demo", "2026-12-25", true)).toBe(true);
    expect(writeDailyBriefDay("demo", "2026-12-25", true)).toBe(true);
    expect(writeDailyBriefDay("live-Ann", "2026-12-24", true)).toBe(true);
    expect(days()).toEqual(["2026-12-25"]);
    expect(days("live-ann")).toEqual(["2026-12-24"]);
    writeDailyBriefDay("demo", "2026-12-25", false);
    expect(days()).toEqual([]);
    expect(dailyBriefStorageKey("Ä/../ b")).toMatch(/^asterism:daily-brief:[a-z0-9-]+$/);
    expect(dailyBriefStorageKey("")).toBe("asterism:daily-brief:default");
  });

  it("keeps a limited number of days, and always the one just marked", () => {
    for (let i = 1; i <= 28; i++) writeDailyBriefDay("demo", `2026-11-${String(i).padStart(2, "0")}`, true);
    expect(days()).toHaveLength(DAILY_BRIEF_KEPT_DAYS);
    expect(days()[0]).toBe("2026-11-28");
    // A clock that was set back still gets its mark.
    writeDailyBriefDay("demo", "2025-01-01", true);
    expect(days()).toContain("2025-01-01");
  });

  it("survives broken and foreign payloads", () => {
    for (const payload of ["", "{", "null", "7", "[]", '{"done":7}', '{"done":[null,7,{},"soon","2026-02-30","2026-1-1"]}']) {
      localStorage.setItem(KEY, payload);
      expect(days(), payload).toEqual([]);
    }
    localStorage.setItem(KEY, '{"done":["2026-12-25","<b>","2026-12-25"],"__proto__":{"x":1}}');
    expect(days()).toEqual(["2026-12-25"]);
    expect(writeDailyBriefDay("demo", "2026-02-30", true)).toBe(false);
  });

  it("never throws when the browser blocks the storage", () => {
    const blocked = {
      getItem: () => {
        throw new DOMException("no", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    };
    expect(readDailyBriefText("demo", blocked)).toBeNull();
    expect(writeDailyBriefDay("demo", "2026-12-25", true, blocked)).toBe(false);
    expect(readDailyBriefText("demo", null)).toBeNull();
    expect(writeDailyBriefDay("demo", "2026-12-25", true, null)).toBe(false);
  });

  it("reads the day from the reader's own clock", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59, 59))).toBe("2026-01-05");
    expect(localDay(new Date(2026, 0, 6))).toBe("2026-01-06");
    expect(isDailyBriefDay(localDay())).toBe(true);
  });
});

it("uses design tokens and safe rendering only", () => {
  for (const file of ["components/DailyBriefCard.tsx", "views/explore/DailyBriefHost.tsx", "views/explore/DailyBriefStrip.tsx"]) {
    const source = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
    expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source, file).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/i);
  }
});
