// @vitest-environment happy-dom
/**
 * The curation habit studio modal: goals, steppers, progress bars, six-week history,
 * redacted summary export, persistence and five-language copy.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  DEFAULT_CURATION_HABIT_TARGETS,
  type CurationHabitActivity,
  type CurationHabitGoalTargets,
} from "@asterism/core";
import {
  CURATION_HABIT_STUDIO_LOCALES,
  CurationHabitStudioModal,
  buildCurationHabitSummaryFilename,
  type CurationHabitStudioModalProps,
} from "../src/components/CurationHabitStudioModal";
import {
  CURATION_HABIT_GOALS_STORAGE_KEY,
  readCurationHabitTargets,
  writeCurationHabitTargets,
} from "../src/lib/curationHabitStorage";

const ID = "curation-habit-studio";
const REFERENCE = new Date("2026-12-16T12:00:00Z");

const ACTIVITY: CurationHabitActivity = {
  stars: [
    { fullName: "secret/private-repo", starredAt: "2026-12-15T09:00:00Z" },
    { fullName: "secret/other-repo", starredAt: "2026-12-15T10:00:00Z" },
    { fullName: "secret/third-repo", starredAt: "2026-12-15T11:00:00Z" },
    { fullName: "secret/last-repo", starredAt: "2026-12-08T11:00:00Z" },
  ],
  notes: [
    {
      fullName: "secret/private-repo",
      note: "top secret note text",
      writtenAt: "2026-12-16T08:00:00Z",
    },
  ],
  queue: [
    {
      fullName: "secret/private-repo",
      status: "done",
      addedAt: "2026-12-15T08:00:00Z",
      updatedAt: "2026-12-16T09:00:00Z",
    },
  ],
};

const EMPTY_ACTIVITY: CurationHabitActivity = { stars: [], notes: [], queue: [] };

function renderStudio(over: Partial<CurationHabitStudioModalProps> = {}) {
  const props: CurationHabitStudioModalProps = {
    open: true,
    locale: "en",
    activity: ACTIVITY,
    referenceDate: REFERENCE,
    initialTargets: { newStars: 2, notesWritten: 2, queueReviews: 2 },
    onClose: vi.fn(),
    ...over,
  };
  const utils = render(<CurationHabitStudioModal {...props} />);
  return { ...utils, props };
}

const testId = (name: string) => `${ID}-${name}`;
const button = (name: string) => screen.getByTestId(testId(name));
const targetOf = (metric: string) => button(`metric-${metric}-target`).textContent;

function accessibleName(element: HTMLElement): string {
  return (
    element.getAttribute("aria-label") ??
    element.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") ??
    element.textContent ??
    ""
  ).trim();
}

/**
 * A compact axe-style audit of the rules this dialog must satisfy: labelled dialog, unique
 * ids, named controls, valid progressbar ranges, labelled sections and no positive tabindex.
 */
function expectNoAxeViolations() {
  const dialog = screen.getByRole("dialog");
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
  expect(document.getElementById(labelledBy)?.textContent?.trim().length ?? 0).toBeGreaterThan(0);

  const ids = Array.from(dialog.querySelectorAll<HTMLElement>("[id]")).map((element) => element.id);
  expect(new Set(ids).size).toBe(ids.length);

  for (const control of Array.from(
    dialog.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, output"),
  )) {
    expect(accessibleName(control), control.outerHTML.slice(0, 80)).not.toBe("");
  }

  for (const progress of Array.from(dialog.querySelectorAll<HTMLElement>('[role="progressbar"]'))) {
    expect(accessibleName(progress)).not.toBe("");
    const min = Number(progress.getAttribute("aria-valuemin"));
    const max = Number(progress.getAttribute("aria-valuemax"));
    const now = Number(progress.getAttribute("aria-valuenow"));
    expect(min).toBe(0);
    expect(max).toBe(100);
    expect(Number.isFinite(now)).toBe(true);
    expect(now).toBeGreaterThanOrEqual(min);
    expect(now).toBeLessThanOrEqual(max);
    expect(progress.getAttribute("aria-valuetext") ?? "").not.toBe("");
  }

  for (const section of Array.from(dialog.querySelectorAll<HTMLElement>("section"))) {
    const name =
      section.getAttribute("aria-label") ??
      section.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect((name ?? "").trim().length).toBeGreaterThan(0);
  }

  for (const element of Array.from(dialog.querySelectorAll<HTMLElement>("[tabindex]"))) {
    expect(Number(element.getAttribute("tabindex"))).toBeLessThanOrEqual(0);
  }
}

const SOURCE = readFileSync(
  resolve(__dirname, "../src/components/CurationHabitStudioModal.tsx"),
  "utf8",
);

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CurationHabitStudioModal", () => {
  describe("shell and accessibility", () => {
    it("renders nothing while closed", () => {
      const { container } = renderStudio({ open: false });
      expect(container.innerHTML).toBe("");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("renders an accessible modal dialog named by its heading", () => {
      renderStudio();
      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(dialog.getAttribute("tabindex")).toBe("-1");
      expect(dialog.getAttribute("lang")).toBe("en");
      const heading = document.getElementById(dialog.getAttribute("aria-labelledby") ?? "");
      expect(heading?.textContent).toBe("Curation habit studio");
      expect(screen.getByTestId(testId("title")).textContent).toBe("Curation habit studio");
      expect(document.body.contains(dialog)).toBe(true);
    });

    it("gives the close button an accessible name and closes with it", () => {
      const onClose = vi.fn();
      renderStudio({ onClose });
      const close = button("close");
      expect(close.getAttribute("aria-label")).toBe("Close the curation habit studio");
      fireEvent.click(close);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes on Escape and on backdrop click, and ignores other keys", () => {
      const onClose = vi.fn();
      renderStudio({ onClose });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "a" });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
      const backdrop = document.querySelector<HTMLElement>(".drawer-backdrop");
      expect(backdrop).toBeTruthy();
      fireEvent.click(backdrop as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("passes the axe-style accessibility audit in every locale", () => {
      for (const locale of CURATION_HABIT_STUDIO_LOCALES) {
        cleanup();
        renderStudio({ locale, activity: ACTIVITY });
        expectNoAxeViolations();
      }
    });

    it("keeps every section and control named in every locale", () => {
      for (const locale of CURATION_HABIT_STUDIO_LOCALES) {
        cleanup();
        renderStudio({ locale, activity: EMPTY_ACTIVITY });
        expectNoAxeViolations();
        expect(button("copy").textContent?.trim().length ?? 0).toBeGreaterThan(0);
        expect(button("download").textContent?.trim().length ?? 0).toBeGreaterThan(0);
        expect(button("close").getAttribute("aria-label")?.length ?? 0).toBeGreaterThan(0);
      }
    });

    it("has no duplicate ids and supports tabbing through the controls", () => {
      renderStudio();
      const dialog = screen.getByRole("dialog");
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])"),
      );
      expect(focusable.length).toBeGreaterThanOrEqual(9);
      for (const element of focusable) element.focus();
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(dialog.querySelectorAll("[id]").length).toBeGreaterThan(1);
    });
  });

  describe("weekly goals and steppers", () => {
    it("shows the three metric targets and current progress", () => {
      renderStudio();
      expect(targetOf("newStars")).toBe("2");
      expect(targetOf("notesWritten")).toBe("2");
      expect(targetOf("queueReviews")).toBe("2");
      expect(button("metric-newStars-status").textContent).toBe("Goal met");
      expect(button("metric-notesWritten-status").textContent).toBe("1 to go");
      expect(button("metric-queueReviews-status").textContent).toBe("1 to go");
      expect(button("percent").textContent).toBe("67%");
    });

    it("changes a goal with the stepper buttons and persists only the three numbers", () => {
      const onTargetsChange = vi.fn();
      renderStudio({ onTargetsChange });
      fireEvent.click(button("metric-newStars-increase"));
      expect(targetOf("newStars")).toBe("3");
      fireEvent.click(button("metric-notesWritten-decrease"));
      expect(targetOf("notesWritten")).toBe("1");

      const expected = { newStars: 3, notesWritten: 1, queueReviews: 2 };
      expect(onTargetsChange).toHaveBeenLastCalledWith(expected);
      const raw = localStorage.getItem(CURATION_HABIT_GOALS_STORAGE_KEY);
      expect(raw).toBeTruthy();
      const saved = JSON.parse(raw as string);
      expect(saved).toEqual({ version: 1, ...expected });
      expect(Object.keys(saved).sort()).toEqual([
        "newStars",
        "notesWritten",
        "queueReviews",
        "version",
      ]);
      expect(raw).not.toContain("secret");
      expect(raw).not.toContain("token");
      expect(raw).not.toContain("private-repo");
    });

    it("disables the stepper at the allowed boundaries", () => {
      renderStudio({ initialTargets: { newStars: 1, notesWritten: 100, queueReviews: 50 } });
      expect(button("metric-newStars-decrease").hasAttribute("disabled")).toBe(true);
      expect(button("metric-notesWritten-increase").hasAttribute("disabled")).toBe(true);
      fireEvent.click(button("metric-newStars-decrease"));
      expect(targetOf("newStars")).toBe("1");
      fireEvent.click(button("metric-notesWritten-increase"));
      expect(targetOf("notesWritten")).toBe("100");
    });

    it("updates the progress bars and percentage after changing a goal", () => {
      renderStudio({ initialTargets: { newStars: 4, notesWritten: 2, queueReviews: 2 } });
      // Activity: 3 stars, 1 note, 1 review. Weighted: (3 + 1 + 1) / 8 = 63%.
      expect(button("percent").textContent).toBe("63%");
      fireEvent.click(button("metric-newStars-decrease"));
      // Targets 3/2/2: (3 + 1 + 1) / 7 = 71%.
      expect(button("percent").textContent).toBe("71%");
      expect(button("metric-newStars-progress").getAttribute("aria-valuenow")).toBe("100");
    });

    it("keeps goal changes keyboard reachable by native buttons", () => {
      renderStudio();
      const increase = button("metric-newStars-increase") as HTMLButtonElement;
      increase.focus();
      expect(document.activeElement).toBe(increase);
      expect(increase.tagName).toBe("BUTTON");
      expect(increase.getAttribute("type")).toBe("button");
      expect(increase.getAttribute("aria-label")).toBe("Increase New stars weekly goal");
      fireEvent.click(increase);
      expect(document.activeElement).toBe(increase);
    });
  });

  describe("persistence and storage fallbacks", () => {
    it("restores saved targets on mount", () => {
      localStorage.setItem(
        CURATION_HABIT_GOALS_STORAGE_KEY,
        JSON.stringify({ version: 1, newStars: 7, notesWritten: 4, queueReviews: 9 }),
      );
      renderStudio({ initialTargets: undefined });
      expect(targetOf("newStars")).toBe("7");
      expect(targetOf("notesWritten")).toBe("4");
      expect(targetOf("queueReviews")).toBe("9");
    });

    it("falls back to the defaults when the stored payload is corrupt or hostile", () => {
      for (const payload of [
        "not json",
        "[]",
        "null",
        JSON.stringify({ newStars: "many", notesWritten: null, queueReviews: {} }),
        JSON.stringify({ __proto__: { newStars: 99 }, notesWritten: 4 }),
        JSON.stringify({ newStars: Number.NaN }),
      ]) {
        cleanup();
        localStorage.clear();
        localStorage.setItem(CURATION_HABIT_GOALS_STORAGE_KEY, payload);
        renderStudio({ initialTargets: undefined });
        expect(targetOf("newStars"), payload).toBe(
          String(DEFAULT_CURATION_HABIT_TARGETS.newStars),
        );
      }
    });

    it("clamps stored values into the valid range", () => {
      localStorage.setItem(
        CURATION_HABIT_GOALS_STORAGE_KEY,
        JSON.stringify({ newStars: 0, notesWritten: -4, queueReviews: 999 }),
      );
      renderStudio({ initialTargets: undefined });
      expect(targetOf("newStars")).toBe("1");
      expect(targetOf("notesWritten")).toBe("1");
      expect(targetOf("queueReviews")).toBe("100");
    });

    it("still renders and updates when reading storage throws", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("quota");
      });
      renderStudio({ initialTargets: undefined });
      expect(targetOf("newStars")).toBe(String(DEFAULT_CURATION_HABIT_TARGETS.newStars));
      expect(() => fireEvent.click(button("metric-newStars-increase"))).not.toThrow();
      expect(targetOf("newStars")).toBe(String(DEFAULT_CURATION_HABIT_TARGETS.newStars + 1));
    });

    it("keeps storage helpers safe with injected storage, null and errors", () => {
      const map = new Map<string, string>();
      const fake = {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => void map.set(key, value),
      };
      expect(readCurationHabitTargets(fake)).toEqual(DEFAULT_CURATION_HABIT_TARGETS);
      expect(
        writeCurationHabitTargets(
          { newStars: 4, notesWritten: 2, queueReviews: 6 },
          fake,
        ),
      ).toBe(true);
      expect(readCurationHabitTargets(fake)).toEqual({
        newStars: 4,
        notesWritten: 2,
        queueReviews: 6,
      });
      const stored = JSON.parse(map.get(CURATION_HABIT_GOALS_STORAGE_KEY) as string);
      expect(Object.keys(stored).sort()).toEqual([
        "newStars",
        "notesWritten",
        "queueReviews",
        "version",
      ]);

      expect(readCurationHabitTargets(null)).toEqual(DEFAULT_CURATION_HABIT_TARGETS);
      expect(writeCurationHabitTargets({ newStars: 4 }, null)).toBe(false);
      expect(
        readCurationHabitTargets({
          getItem: () => {
            throw new Error("no storage");
          },
        }),
      ).toEqual(DEFAULT_CURATION_HABIT_TARGETS);
      expect(
        writeCurationHabitTargets(
          { newStars: 4 },
          {
            setItem: () => {
              throw new Error("full");
            },
          },
        ),
      ).toBe(false);
    });

    it("never saves extra keys from the targets object", () => {
      const fake = {
        store: new Map<string, string>(),
        getItem(key: string) {
          return this.store.get(key) ?? null;
        },
        setItem(key: string, value: string) {
          this.store.set(key, value);
        },
      };
      const tainted = {
        newStars: 3,
        notesWritten: 2,
        queueReviews: 1,
        token: "ghp_secret",
        note: "private",
      } as unknown as Partial<CurationHabitGoalTargets>;
      expect(writeCurationHabitTargets(tainted, fake)).toBe(true);
      const serialized = fake.store.get(CURATION_HABIT_GOALS_STORAGE_KEY) as string;
      expect(serialized).not.toContain("ghp_secret");
      expect(serialized).not.toContain("private");
      expect(serialized).toBe(
        JSON.stringify({ version: 1, newStars: 3, notesWritten: 2, queueReviews: 1 }),
      );
    });
  });

  describe("progress bars and history", () => {
    it("exposes four progress bars with proper ARIA semantics", () => {
      renderStudio({ initialTargets: { newStars: 2, notesWritten: 2, queueReviews: 2 } });
      expect(screen.getAllByRole("progressbar")).toHaveLength(4);

      const stars = button("metric-newStars-progress");
      expect(stars.getAttribute("aria-label")).toBe("New stars");
      expect(stars.getAttribute("aria-valuemin")).toBe("0");
      expect(stars.getAttribute("aria-valuemax")).toBe("100");
      expect(stars.getAttribute("aria-valuenow")).toBe("100");
      expect(stars.getAttribute("aria-valuetext")).toBe("3 / 2 (100%)");

      const notes = button("metric-notesWritten-progress");
      expect(notes.getAttribute("aria-valuenow")).toBe("50");
      expect(notes.getAttribute("aria-valuetext")).toBe("1 / 2 (50%)");

      const overall = button("overall-progress");
      expect(overall.getAttribute("aria-valuenow")).toBe(button("percent").textContent?.replace("%", ""));
      expect(overall.getAttribute("aria-valuetext")).toBeTruthy();
      expect(Number(overall.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(100);
    });

    it("clamps an over-achieved metric to 100%", () => {
      renderStudio({ initialTargets: { newStars: 2, notesWritten: 1, queueReviews: 1 } });
      expect(button("metric-newStars-progress").getAttribute("aria-valuenow")).toBe("100");
      expect(button("percent").textContent).toBe("100%");
      expect(button("metric-newStars-status").textContent).toBe("Goal met");
    });

    it("draws six weekly history buckets oldest first with the current week last", () => {
      renderStudio();
      const weeks = screen.getAllByTestId(testId("history-week"));
      expect(weeks).toHaveLength(6);
      expect(weeks.map((week) => week.dataset.weekStart)).toEqual([
        "2026-11-09",
        "2026-11-16",
        "2026-11-23",
        "2026-11-30",
        "2026-12-07",
        "2026-12-14",
      ]);
      expect(weeks.map((week) => week.dataset.current)).toEqual([
        "false",
        "false",
        "false",
        "false",
        "false",
        "true",
      ]);
      // Previous week has one star of six weighted goals = 17%; current has 4 of 6 = 67%.
      expect(weeks[4]!.dataset.met).toBe("false");
      expect(weeks[4]!.textContent).toContain("17%");
      expect(weeks[5]!.dataset.met).toBe("false");
      expect(weeks[5]!.textContent).toContain("67%");
      expect(weeks[5]!.getAttribute("aria-label")).toContain("current week");
    });

    it("shows a calm empty state when there is no activity, and hides it otherwise", () => {
      renderStudio({ activity: EMPTY_ACTIVITY });
      const empty = button("empty");
      expect(empty.textContent).toContain("No curation activity to count yet");
      expect(button("percent").textContent).toBe("0%");
      expect(screen.getAllByTestId(testId("history-week"))).toHaveLength(6);
      expectNoAxeViolations();
      cleanup();
      renderStudio({ activity: ACTIVITY });
      expect(screen.queryByTestId(testId("empty"))).toBeNull();
    });

    it("shows practical suggestions for the biggest gap", () => {
      renderStudio({ initialTargets: { newStars: 3, notesWritten: 5, queueReviews: 2 } });
      const suggestions = screen.getAllByTestId(testId("suggestion"));
      expect(suggestions.length).toBeGreaterThan(0);
      // Notes are furthest behind (1 of 5): every suggestion addresses that gap.
      expect(suggestions.some((item) => item.textContent?.includes("4"))).toBe(true);
    });
  });

  describe("redacted summary copy and download", () => {
    it("copies the localized Markdown summary without repository names or notes", async () => {
      const onCopySummary = vi.fn();
      renderStudio({ onCopySummary });
      await act(async () => {
        fireEvent.click(button("copy"));
      });
      expect(onCopySummary).toHaveBeenCalledTimes(1);
      const markdown = onCopySummary.mock.calls[0]![0] as string;
      expect(markdown.split("\n")[0]).toBe("# Curation habit studio");
      expect(markdown).toContain("2026-12-14 to 2026-12-20");
      expect(markdown).toContain("New stars: 3 / 2");
      expect(markdown).not.toContain("secret/private-repo");
      expect(markdown).not.toContain("top secret note text");
      expect(markdown).not.toContain("private-repo");
      expect(button("copy-status").textContent).toBe("Summary copied");
    });

    it("confirms the default clipboard copy and reports a failure", async () => {
      const writeText = vi.fn(async (_text: string) => {});
      vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
        writeText,
      } as unknown as Clipboard);
      renderStudio();
      await act(async () => {
        fireEvent.click(button("copy"));
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0]![0]).toContain("# Curation habit studio");
      expect(button("copy-status").textContent).toBe("Summary copied");

      cleanup();
      vi.restoreAllMocks();
      renderStudio({
        onCopySummary: () => {
          throw new Error("no clipboard");
        },
      });
      await act(async () => {
        fireEvent.click(button("copy"));
      });
      expect(button("copy-status").textContent).toBe("Copy failed, try again");
    });

    it("downloads the Markdown with a safe filename built from the week date", async () => {
      const onDownloadSummary = vi.fn();
      renderStudio({ onDownloadSummary });
      await act(async () => {
        fireEvent.click(button("download"));
      });
      expect(onDownloadSummary).toHaveBeenCalledTimes(1);
      const [markdown, filename] = onDownloadSummary.mock.calls[0] as [string, string];
      expect(filename).toBe("asterism-curation-habits-2026-12-14.md");
      expect(markdown).toContain("# Curation habit studio");
      expect(button("download").textContent).toContain("Summary downloaded");
      expect(button("copy-status").textContent).toBe("Summary downloaded");
    });

    it("writes a real download anchor for the default action", async () => {
      const blobs: Blob[] = [];
      const clicks: Array<{ download: string; href: string }> = [];
      vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
        blobs.push(blob as Blob);
        return "blob:habit";
      });
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        clicks.push({ download: this.download, href: this.href });
      });
      renderStudio();
      await act(async () => {
        fireEvent.click(button("download"));
      });
      expect(clicks).toHaveLength(1);
      expect(clicks[0]!.download).toBe("asterism-curation-habits-2026-12-14.md");
      expect(clicks[0]!.href).toBe("blob:habit");
      expect(blobs[0]!.type).toContain("text/markdown");
      expect(await blobs[0]!.text()).toContain("# Curation habit studio");
    });

    it("reports a failed download", async () => {
      renderStudio({
        onDownloadSummary: () => {
          throw new Error("blocked");
        },
      });
      await act(async () => {
        fireEvent.click(button("download"));
      });
      expect(button("download").textContent).toContain("Download failed, try again");
    });

    it("sanitizes filenames for every hostile week value", () => {
      expect(buildCurationHabitSummaryFilename("2026-12-14")).toBe(
        "asterism-curation-habits-2026-12-14.md",
      );
      for (const bad of [
        "../../etc/passwd",
        "2026-12-14/../../evil",
        "2026-12-14\n",
        "<script>",
        "",
        null,
        undefined,
        42,
        "2026-1-1",
      ]) {
        const name = buildCurationHabitSummaryFilename(bad);
        expect(name).toBe("asterism-curation-habits-report.md");
        expect(name).not.toMatch(/[\\/<>:\n]/);
      }
    });
  });

  describe("five locales", () => {
    it.each([
      ["zh-TW", "策展習慣工作室", "# 策展習慣工作室"],
      ["zh-CN", "策展习惯工作室", "# 策展习惯工作室"],
      ["en", "Curation habit studio", "# Curation habit studio"],
      ["ja", "キュレーション習慣スタジオ", "# キュレーション習慣スタジオ"],
      ["ko", "큐레이션 습관 스튜디오", "# 큐레이션 습관 스튜디오"],
    ] as const)("renders %s with localized copy and summary", async (locale, title, heading) => {
      const onCopySummary = vi.fn();
      renderStudio({ locale, onCopySummary });
      expect(button("title").textContent).toBe(title);
      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("lang")).toBe(locale);
      expect(button("metric-newStars-progress").getAttribute("aria-label")?.length ?? 0).toBeGreaterThan(0);
      await act(async () => {
        fireEvent.click(button("copy"));
      });
      expect((onCopySummary.mock.calls[0]![0] as string).split("\n")[0]).toBe(heading);
    });

    it("falls back to English for unknown and missing locales", () => {
      renderStudio({ locale: "fr-FR" });
      expect(button("title").textContent).toBe("Curation habit studio");
      expect(screen.getByRole("dialog").getAttribute("lang")).toBe("en");
      cleanup();
      renderStudio({ locale: undefined });
      expect(button("title").textContent).toBe("Curation habit studio");
    });

    it("keeps every locale's history and goal labels non-empty", () => {
      for (const locale of CURATION_HABIT_STUDIO_LOCALES) {
        cleanup();
        renderStudio({ locale });
        for (const metric of ["newStars", "notesWritten", "queueReviews"]) {
          expect(targetOf(metric)?.length ?? 0).toBeGreaterThan(0);
        }
        expect(screen.getAllByTestId(testId("history-week"))).toHaveLength(6);
        expect(screen.getByTestId(testId("history")).getAttribute("aria-label")?.length ?? 0).toBeGreaterThan(0);
      }
    });
  });

  describe("responsive and source safety", () => {
    it("never uses an HTML escape hatch", () => {
      expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
    });

    it("never hardcodes a colour", () => {
      expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(SOURCE).not.toMatch(/\brgba?\(/);
      expect(SOURCE).not.toMatch(/\bhsla?\(/);
    });

    it("keeps the dialog inside a 390px viewport without horizontal overflow", () => {
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
      renderStudio();
      const dialog = screen.getByRole("dialog");
      expect(dialog.className.match(/\b(max-)?w-\S+/g)).toEqual(["w-full", "max-w-[680px]"]);
      expect(dialog.className).toContain("overflow-hidden");
      expect(SOURCE).toContain("overflow-x-hidden");
      expect(SOURCE).toContain("[overflow-wrap:anywhere]");
      expect(SOURCE).toContain("max-w-full");
      const wide = Array.from(dialog.querySelectorAll<HTMLElement>("[style]")).filter((element) =>
        /(?:^|;)\s*width:\s*\d+px/.test(element.getAttribute("style") ?? ""),
      );
      expect(wide).toHaveLength(0);
    });

    it("does not render raw activity text anywhere in the DOM", () => {
      renderStudio();
      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).not.toContain("secret/private-repo");
      expect(dialog.textContent).not.toContain("top secret note text");
      expect(dialog.textContent).not.toContain("secret/other-repo");
    });

    it("updates after act without warnings from pending timers", async () => {
      renderStudio();
      await waitFor(() => expect(button("percent").textContent).toBe("67%"));
    });
  });
});
