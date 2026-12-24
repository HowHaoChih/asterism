// @vitest-environment happy-dom
/** The weekly review wizard: steps, check marks per ISO week, progress, export and copy. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WEEKLY_REVIEW_LOCALES, type WeeklyReviewSnapshot } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WeeklyReviewModal,
  buildWeeklyReviewFilename,
  type WeeklyReviewModalProps,
} from "../src/components/WeeklyReviewModal";
import { WEEKLY_REVIEW_STRINGS } from "../src/components/weeklyReviewStrings";
import {
  WEEKLY_REVIEW_KEPT_WEEKS,
  emptyWeeklyReviewRecord,
  readWeeklyReviewWeeks,
  recentlyDoneActionIds,
  weeklyReviewStorageKey,
  writeWeeklyReviewWeek,
} from "../src/lib/weeklyReviewStorage";

const NOW = "2026-12-24T12:00:00Z";
const WEEK = "2026-W52";
const STEPS = ["focus", "queue", "notes", "stale", "risk", "wrap"] as const;
const id = (name: string) => `weekly-review-${name}`;
const get = (name: string) => screen.getByTestId(id(name));

const healthy = {
  hasNote: true,
  hasDecision: true,
  pushedAt: "2026-12-20T00:00:00Z",
  createdAt: "2020-01-01T00:00:00Z",
  description: "Fine",
  topics: ["a", "b", "c"],
  license: "MIT",
  homepage: "https://example.com",
  stars: 100,
  forks: 30,
  openIssues: 1,
};
/** One action in each of three sections; the fourth has nothing to do. */
const SNAPSHOT: WeeklyReviewSnapshot = {
  projects: [
    { ...healthy, fullName: "acme/old", archived: true },
    { ...healthy, fullName: "acme/bare", hasNote: false, keptAt: "2026-11-01T00:00:00Z" },
    { ...healthy, fullName: "acme/fine" },
  ],
  queue: [{ fullName: "acme/read-me", status: "queued", addedAt: "2026-12-01T00:00:00Z" }],
};
const withNote: WeeklyReviewSnapshot = {
  ...SNAPSHOT,
  projects: SNAPSHOT.projects!.map((project) => ({ ...project, hasNote: true })),
};

function renderWizard(over: Partial<WeeklyReviewModalProps> = {}) {
  const props: WeeklyReviewModalProps = {
    open: true,
    locale: "en",
    snapshot: SNAPSHOT,
    referenceDate: NOW,
    scope: "test",
    onOpenRepo: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  return { ...render(<WeeklyReviewModal {...props} />), props };
}
const saved = () => readWeeklyReviewWeeks("test").get(WEEK);
const goTo = (step: (typeof STEPS)[number]) => fireEvent.click(get(`step-${step}`));
const boxes = () => screen.queryAllByRole<HTMLInputElement>("checkbox");
const goal = (name: string) => get(`goal-${name}`).getAttribute("aria-valuetext");

/** The rules of axe that matter here: names, unique ids, roles, ranges and heading order. */
function expectAccessible() {
  const dialog = screen.getByRole("dialog");
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBeTruthy();
  const ids = [...dialog.querySelectorAll("[id]")].map((element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const element of dialog.querySelectorAll("[aria-labelledby]")) {
    expect(document.getElementById(element.getAttribute("aria-labelledby")!)).not.toBeNull();
  }
  for (const button of within(dialog).getAllByRole("button")) {
    expect((button.getAttribute("aria-label") ?? button.textContent)!.trim()).not.toBe("");
    // Speech input: a button with visible text is named by that text.
    if (button.textContent) expect(button.hasAttribute("aria-label")).toBe(false);
  }
  for (const box of dialog.querySelectorAll<HTMLInputElement>("input")) {
    expect(box.labels![0]!.textContent!.trim()).not.toBe("");
  }
  for (const bar of dialog.querySelectorAll('[role="progressbar"]')) {
    expect(bar.getAttribute("aria-label")).toBeTruthy();
    const now = Number(bar.getAttribute("aria-valuenow"));
    expect(now >= 0 && now <= 100).toBe(true);
  }
  expect([...dialog.querySelectorAll("h1,h2,h3,h4")].map(({ tagName }) => tagName)).toEqual(["H2", "H3"]);
  expect(dialog.querySelector("[tabindex]:not([tabindex='0']):not([tabindex='-1'])")).toBeNull();
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the steps", () => {
  it("renders nothing while closed", () => {
    renderWizard({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("walks from the focus list to the wrap-up and back", () => {
    const { props } = renderWizard();
    expect(document.activeElement).toBe(get("modal"));
    expect(get("week").textContent).toBe(WEEK);
    expect((get("back") as HTMLButtonElement).disabled).toBe(true);
    for (const [index, step] of STEPS.entries()) {
      expect(get(`panel-${step}`)).toBeTruthy();
      expect(get(`step-${step}`).getAttribute("aria-current")).toBe("step");
      expect(document.querySelectorAll("[aria-current]")).toHaveLength(1);
      expect(get("step-status").textContent).toContain(`Step ${index + 1} of 6`);
      if (index < STEPS.length - 1) {
        fireEvent.click(get("next"));
        expect(document.activeElement).toBe(get("heading"));
      }
    }
    fireEvent.click(get("back"));
    expect(get("panel-risk")).toBeTruthy();
    expect(props.onClose).not.toHaveBeenCalled();
    goTo("wrap");
    expect(get("next").textContent).toBe("Finish review");
    fireEvent.click(get("next"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("moves through the steps with the arrow keys, Home and End", () => {
    renderWizard();
    const press = (key: string, init = {}) => fireEvent.keyDown(document.activeElement!, { key, ...init });
    get("step-focus").focus();
    press("ArrowLeft");
    expect(document.activeElement).toBe(get("step-focus"));
    press("ArrowRight");
    expect(document.activeElement).toBe(get("step-queue"));
    expect(get("panel-queue")).toBeTruthy();
    press("End");
    expect(document.activeElement).toBe(get("step-wrap"));
    press("ArrowRight");
    expect(get("panel-wrap")).toBeTruthy();
    press("Home");
    expect(get("panel-focus")).toBeTruthy();
    // Alt + arrow belongs to the browser.
    press("ArrowRight", { altKey: true });
    expect(get("panel-focus")).toBeTruthy();
  });

  it("closes with Escape, the button and the backdrop", () => {
    const { props } = renderWizard();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.click(get("close"));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(props.onClose).toHaveBeenCalledTimes(3);
  });

  it("shows each section, and says so when one has nothing to do", () => {
    renderWizard();
    goTo("stale");
    expect(get("actions").textContent).toContain("acme/old");
    expect(get("actions").textContent).toContain("Check whether this archived project should stay");
    goTo("risk");
    expect(get("section-clear")).toBeTruthy();
    expect(boxes()).toHaveLength(0);
  });

  it("mentions what did not fit into the week", () => {
    renderWizard({
      snapshot: {
        projects: Array.from({ length: 9 }, (_, i) => ({ ...healthy, fullName: `acme/a${i}`, archived: true })),
      },
    });
    goTo("stale");
    expect(boxes()).toHaveLength(5);
    expect(get("left-out").textContent).toContain("4 more");
  });

  it("opens a project", () => {
    const { props } = renderWizard();
    goTo("stale");
    fireEvent.click(screen.getByRole("button", { name: "Open acme/old" }));
    expect(props.onOpenRepo).toHaveBeenCalledWith("acme/old");
    cleanup();
    renderWizard({ onOpenRepo: undefined });
    expect(screen.queryByTestId(id("open"))).toBeNull();
  });
});

describe("spaced reviews", () => {
  const review = (fullName: string, dueOn: string) => ({
    fullName,
    dueOn,
    lastReviewedAt: "2026-12-10T08:00:00Z",
    reviewCount: 2,
    level: 2,
  });
  const WITH_REVIEWS: WeeklyReviewSnapshot = {
    ...SNAPSHOT,
    spacedReviews: [
      review("acme/read-me", "2026-12-20"),
      review("acme/today", "2026-12-24"),
      review("acme/sunday", "2026-12-27"),
      review("acme/january", "2027-01-08"),
    ],
  };

  it("has a step of its own, with counts and due dates, in place of the queue", () => {
    renderWizard({ snapshot: WITH_REVIEWS });
    expect(get("step-status").textContent).toContain("Step 1 of 6");
    expect(screen.queryByTestId(id("step-queue"))).toBeNull();
    expect(screen.queryByTestId(id("due-counts"))).toBeNull();
    fireEvent.click(get("next"));
    expect(document.activeElement).toBe(get("heading"));
    expect(get("heading").textContent).toBe("Reviews due");
    expect(get("due-counts").textContent).toBe("1 overdue, 1 due today, 1 due later this week");
    const rows = screen.getAllByTestId(id("action"));
    expect(rows.map((row) => row.dataset.actionId)).toEqual(
      ["read-me", "today", "sunday"].map((name) => `review_due:acme/${name}`),
    );
    expect(rows[0]!.textContent).toContain("4 days overdue · Last reviewed 2026-12-10");
    expect(rows[1]!.textContent).toContain("Due today");
    expectAccessible();
  });

  it("checks a review off, saves it, and finds it again", () => {
    renderWizard({ snapshot: WITH_REVIEWS });
    fireEvent.click(get("step-review"));
    fireEvent.click(screen.getByRole("checkbox", { name: /acme\/today/ }));
    expect(get("step-review").textContent).toBe("2 Reviews: Reviews due, 1 of 3 done");
    expect(saved()).toMatchObject({ done: ["review_due:acme/today"], step: 1 });
    cleanup();
    renderWizard({ snapshot: WITH_REVIEWS });
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /acme\/today/ }).checked).toBe(true);
  });

  it("keeps the queue next to it for projects without a schedule", () => {
    const { queue, projects } = SNAPSHOT;
    renderWizard({ snapshot: { queue, projects, spacedReviews: [review("acme/january", "2027-01-08")] } });
    expect(get("step-status").textContent).toContain("Step 1 of 7");
    fireEvent.click(get("step-review"));
    expect(get("section-clear")).toBeTruthy();
    expect(screen.queryByTestId(id("due-counts"))).toBeNull();
    fireEvent.click(get("step-queue"));
    expect(get("actions").textContent).toContain("acme/read-me");
  });

  it("decides on the day by the offset it is given", () => {
    const snapshot = { spacedReviews: [review("acme/x", "2026-12-25")] };
    const referenceDate = "2026-12-24T20:00:00Z";
    renderWizard({ snapshot, referenceDate });
    expect(get("actions").textContent).toContain("Due 2026-12-25");
    cleanup();
    renderWizard({ snapshot, referenceDate, utcOffsetMinutes: 480 });
    expect(get("actions").textContent).toContain("Due today");
  });

  it.each(WEEKLY_REVIEW_LOCALES)("is accessible in %s", (locale) => {
    renderWizard({ snapshot: WITH_REVIEWS, locale });
    fireEvent.click(get("step-review"));
    expectAccessible();
    expect(get("step-review").textContent).toContain(WEEKLY_REVIEW_STRINGS[locale].sectionShort.review);
    expect(get("due-counts").textContent!.match(/1/g)).toHaveLength(3);
    expect(get("modal").textContent).not.toMatch(/undefined|NaN|\[object/);
  });
});

describe("check marks and progress", () => {
  it("shares a check mark between the focus list and the section, and saves it", () => {
    renderWizard();
    expect(goal("plan")).toBe("0 / 3 (0%)");
    expect(get("minutes").textContent).toBe("About 24 min left");
    fireEvent.click(screen.getByRole("checkbox", { name: /acme\/old/ }));
    expect(goal("focus")).toBe("1 / 3 (33%)");
    goTo("stale");
    expect(boxes()[0]!.checked).toBe(true);
    expect(get("step-stale").dataset.complete).toBe("true");
    expect(get("step-stale").textContent!.trim()).toBe("Stale: Archived and stale, 1 of 1 done");
    expect(get("step-queue").textContent).toBe("2 Reading: Reading due, 0 of 1 done");
    expect(saved()).toMatchObject({ done: ["archived:acme/old"], step: 3 });
    fireEvent.click(boxes()[0]!);
    expect(saved()!.done).toEqual([]);
  });

  it("comes back to the same step and check marks", () => {
    renderWizard();
    goTo("queue");
    fireEvent.click(boxes()[0]!);
    cleanup();
    renderWizard();
    expect(get("panel-queue")).toBeTruthy();
    expect(boxes()[0]!.checked).toBe(true);
  });

  it("starts the next week clean and keeps other libraries apart", () => {
    renderWizard();
    goTo("stale");
    fireEvent.click(boxes()[0]!);
    cleanup();
    renderWizard({ referenceDate: "2026-12-28T00:00:00Z" });
    expect(get("panel-focus")).toBeTruthy();
    expect(boxes().some((box) => box.checked)).toBe(false);
    cleanup();
    renderWizard({ scope: "someone-else" });
    expect(boxes().some((box) => box.checked)).toBe(false);
  });

  it("counts work done elsewhere in the app", () => {
    renderWizard();
    cleanup();
    renderWizard({ snapshot: withNote });
    expect(goal("plan")).toBe("1 / 3 (33%)");
    goTo("notes");
    expect(boxes()[0]).toMatchObject({ checked: true, disabled: true });
    expect(get("actions").textContent).toContain("No longer needs attention");
  });

  it("celebrates a finished plan in the wrap-up only", () => {
    renderWizard();
    for (const box of boxes()) fireEvent.click(box);
    expect(goal("plan")).toBe("3 / 3 (100%)");
    expect(screen.queryByTestId(id("finished"))).toBeNull();
    goTo("wrap");
    expect(get("finished")).toBeTruthy();
    expect(get("minutes").textContent).toBe("About 0 min left");
  });

  it("shows a calm message for an empty library and for a clear week, and saves nothing", () => {
    renderWizard({ snapshot: { projects: [], queue: [] } });
    expect(get("empty").textContent).toContain("Nothing to review yet");
    expect(screen.queryByRole("navigation")).toBeNull();
    cleanup();
    renderWizard({ snapshot: null });
    expect(get("empty")).toBeTruthy();
    cleanup();
    renderWizard({ snapshot: { projects: [{ ...healthy, fullName: "acme/fine" }] } });
    expect(get("clear").textContent).toContain("A clear week");
    expect(localStorage.length).toBe(0);
  });
});

describe("storage", () => {
  const record = { ...emptyWeeklyReviewRecord(), done: ["stale:a/b"], step: 2 };

  it("survives every kind of broken payload", () => {
    const broken = [
      "", "{", "null", "[]", "7", '"x"', '{"weeks":[]}', '{"weeks":{"2026-W52":null}}',
      '{"weeks":{"__proto__":{"done":["stale:a/b"]},"2026-W99":{},"x":1}}',
      `{"weeks":{"${WEEK}":{"planned":"x","focus":{},"done":[1,null,"<img>","stale:no"],"step":"3"}}}`,
      `{"weeks":{"${WEEK}":{"done":["stale:a/b","stale:a/b"],"step":-4}}}`,
      `{"weeks":{"${WEEK}":{"step":999}}}`,
    ];
    for (const payload of broken) {
      localStorage.setItem(weeklyReviewStorageKey("test"), payload);
      renderWizard();
      expect(get("panel-focus"), payload).toBeTruthy();
      expect(boxes().some((box) => box.checked), payload).toBe(false);
      cleanup();
    }
    expect(({} as { done?: unknown }).done).toBeUndefined();
  });

  it("limits the size of what it reads", () => {
    const done = Array.from({ length: 5000 }, (_, i) => `stale:a/b${i}`);
    localStorage.setItem(weeklyReviewStorageKey("test"), JSON.stringify({ weeks: { [WEEK]: { done } } }));
    expect(saved()!.done).toHaveLength(60);
  });

  it("keeps a few weeks, newest first, and knows what was done before", () => {
    for (let week = 45; week <= 52; week += 1) {
      writeWeeklyReviewWeek("test", `2026-W${week}`, { ...record, done: [`stale:a/w${week}`] });
    }
    const weeks = readWeeklyReviewWeeks("test");
    expect([...weeks.keys()]).toEqual(["2026-W52", "2026-W51", "2026-W50", "2026-W49", "2026-W48"]);
    expect(weeks.size).toBe(WEEKLY_REVIEW_KEPT_WEEKS);
    expect(recentlyDoneActionIds(weeks, WEEK)).toEqual([51, 50, 49, 48].map((week) => `stale:a/w${week}`));
    expect(writeWeeklyReviewWeek("test", "nonsense", record)).toBe(false);
  });

  it("builds a safe key from any scope", () => {
    expect(weeklyReviewStorageKey("live-Octo_Cat/../x")).toBe("asterism:weekly-review:live-octo-cat-x");
    expect(weeklyReviewStorageKey("")).toBe("asterism:weekly-review:default");
  });

  it("keeps working, and says so, when the browser blocks storage", () => {
    const blocked = () => {
      throw new DOMException("no", "SecurityError");
    };
    expect(readWeeklyReviewWeeks("test", { getItem: blocked }).size).toBe(0);
    expect(writeWeeklyReviewWeek("test", WEEK, record, { getItem: blocked, setItem: blocked })).toBe(false);
    expect(writeWeeklyReviewWeek("test", WEEK, record, null)).toBe(false);

    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    renderWizard();
    fireEvent.click(boxes()[0]!);
    expect(boxes()[0]!.checked).toBe(true);
    expect(get("not-saved").textContent).toContain("cannot save");
  });

  it("stores ids and the step, and nothing private", () => {
    renderWizard();
    expect(Object.keys(JSON.parse(localStorage.getItem(weeklyReviewStorageKey("test"))!).weeks[WEEK]).sort())
      .toEqual(["done", "focus", "planned", "step"]);
  });
});

describe("the summary", () => {
  it("copies Markdown without project names", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderWizard();
    fireEvent.click(boxes()[0]!);
    goTo("wrap");
    fireEvent.click(get("copy"));
    await waitFor(() => expect(get("export-status").textContent).toBe("Summary copied"));
    const markdown = writeText.mock.calls[0]![0];
    expect(markdown).toContain("# Weekly review plan");
    expect(markdown).toContain("1 / 3 (33%)");
    expect(markdown).not.toContain("acme");
  });

  it("reports a failed copy", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    renderWizard();
    goTo("wrap");
    fireEvent.click(get("copy"));
    await waitFor(() => expect(get("export-status").textContent).toBe("Copy failed, try again"));
  });

  it("downloads under a safe name", () => {
    const names: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    renderWizard();
    goTo("wrap");
    fireEvent.click(get("download"));
    expect(names).toEqual(["asterism-weekly-review-2026-W52.md"]);
    expect(get("export-status").textContent).toBe("Summary downloaded");
    for (const bad of ["../../etc/passwd", "2026-W52/../x", "", null, 4]) {
      expect(buildWeeklyReviewFilename(bad)).toBe("asterism-weekly-review-plan.md");
    }
  });
});

describe("languages and markup", () => {
  it.each(WEEKLY_REVIEW_LOCALES)("is accessible on every step in %s", (locale) => {
    renderWizard({ locale });
    expect(get("modal").getAttribute("lang")).toBe(locale);
    expect(get("title").textContent).toBe(WEEKLY_REVIEW_STRINGS[locale].title);
    for (const step of STEPS) {
      goTo(step);
      expectAccessible();
      expect(get("modal").textContent).not.toMatch(/undefined|NaN|\[object/);
    }
  });

  it("has the same wording keys in every language, all of them translated", () => {
    const flat = (locale: (typeof WEEKLY_REVIEW_LOCALES)[number]) =>
      Object.entries(WEEKLY_REVIEW_STRINGS[locale]).map(([key, value]) => [
        key,
        typeof value === "function"
          ? (value as (...args: unknown[]) => string)(1, 2, "3", 4)
          : JSON.stringify(value),
      ]);
    const english = Object.fromEntries(flat("en"));
    for (const locale of WEEKLY_REVIEW_LOCALES) {
      expect(flat(locale).map(([key]) => key)).toEqual(Object.keys(english));
      for (const [key, text] of flat(locale)) {
        expect(text, `${locale} ${key}`).toBeTruthy();
        // A bare count reads the same everywhere.
        if (locale !== "en" && key !== "progress") expect(text, `${locale} ${key}`).not.toBe(english[key!]);
      }
    }
  });

  it("falls back to English", () => {
    renderWizard({ locale: "fr" });
    expect(get("title").textContent).toBe("Weekly review wizard");
  });

  it("uses theme colours and no raw HTML", () => {
    for (const file of ["WeeklyReviewModal.tsx", "WeeklyReviewHost.tsx", "weeklyReviewStrings.ts"]) {
      const source = readFileSync(resolve(__dirname, "../src/components", file), "utf8");
      expect(source).not.toContain("dangerouslySetInnerHTML");
      expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
  });
});
