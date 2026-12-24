// @vitest-environment happy-dom
/**
 * The library growth chart: two plots over one time axis, the figures, the shift lists, the
 * table alternative and the copied summary. Everything runs from a fixed reference date.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibraryGrowthRepoInput, SupportedLocale } from "@asterism/core";
import { LibraryGrowthChart, growthTicks } from "../src/components/LibraryGrowthChart";

const NOW = "2026-12-24T12:00:00Z";
const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
let serial = 0;

const repo = (
  starredAt: string | null | undefined,
  patch: Partial<LibraryGrowthRepoInput> = {},
): LibraryGrowthRepoInput => ({
  fullName: `acme/repo-${(serial += 1)}`,
  starredAt: starredAt as string,
  language: "TypeScript",
  topics: ["cli"],
  ...patch,
});

/**
 * Jul–Dec 2026 (6 months): 1 older project, 3 Go + 1 Rust in August, 3 Rust (one archived) +
 * 1 Go + 2 without language or topics in November, 1 undated and 1 dated in the future.
 */
const REPOS: LibraryGrowthRepoInput[] = [
  repo("2025-03-01", { language: "TypeScript", topics: ["old"] }),
  repo("2026-08-01", { language: "Go", topics: ["web", "api"] }),
  repo("2026-08-01", { language: "Go", topics: ["web", "api"] }),
  repo("2026-08-01", { language: "Go", topics: ["web", "api"] }),
  repo("2026-08-01", { language: "Rust", topics: ["cli"] }),
  repo("2026-11-01", { language: "Rust", topics: ["cli"], archived: true }),
  repo("2026-11-01", { language: "Rust", topics: ["cli"] }),
  repo("2026-11-01", { language: "Rust", topics: ["cli"] }),
  repo("2026-11-01", { language: "Go", topics: ["web"] }),
  repo("2026-11-01", { language: "", topics: [] }),
  repo("2026-11-01", { language: "", topics: [] }),
  repo(undefined, { language: "Rust", topics: ["cli"] }),
  repo("2027-02-01", { language: "Zig", topics: ["future"] }),
];

const renderChart = (props: Partial<Parameters<typeof LibraryGrowthChart>[0]> = {}) =>
  render(<LibraryGrowthChart repos={REPOS} locale="en" referenceDate={NOW} {...props} />);

const slider = () => screen.getByRole("slider");
const readout = () => screen.getByTestId("library-growth-readout").textContent ?? "";
const valuetext = () => slider().getAttribute("aria-valuetext") ?? "";
const bars = () => screen.queryAllByTestId("library-growth-bar");
const line = () => screen.getByTestId("library-growth-line").getAttribute("points") ?? "";
const details = () => screen.getByTestId("library-growth-table");
const tableRows = () => [...details().querySelectorAll("tbody tr")];
/** Every attribute of the drawing that carries a number. */
const geometry = (root: Element) =>
  [...root.querySelectorAll("svg *")]
    .flatMap((el) => [...el.attributes].map((attr) => `${attr.name}=${attr.value}`))
    .join("\n");
const HEADINGS: Record<SupportedLocale, string> = {
  "zh-TW": "清單成長",
  "zh-CN": "清单成长",
  en: "Library growth",
  ja: "マイリストの成長",
  ko: "내 목록의 성장",
};

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("growthTicks", () => {
  it.each([0, 1, 2, 3, 4, 6, 10, 26, 42, 99, 101, 1203, 4999, 5000, 100_000])(
    "covers 0 to %i with at most four whole ticks",
    (max) => {
      const ticks = growthTicks(0, max);
      expect(ticks[0]).toBe(0);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.length).toBeLessThanOrEqual(4);
      expect(ticks.every((tick, i) => Number.isInteger(tick) && tick === i * ticks[1])).toBe(true);
    },
  );

  it("starts at a tidy tick below a non-zero minimum and keeps the data in range", () => {
    for (const [min, max] of [[1, 1], [5, 10], [3, 11], [999, 1203]] as const) {
      const ticks = growthTicks(min, max);
      expect(ticks[0]).toBeLessThanOrEqual(min);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThanOrEqual(4);
    }
    expect(growthTicks(0, 0)).toEqual([0, 1]);
    expect(growthTicks(Number.NaN, 10)).toEqual([0, 1]);
    expect(growthTicks(0, Number.POSITIVE_INFINITY)).toEqual([0, 1]);
    expect(growthTicks(0, 1e18).every(Number.isFinite)).toBe(true);
  });
});

describe("drawing", () => {
  it("draws the bars of the months with additions, the cumulative line and both axes", () => {
    const { container } = renderChart();
    expect(bars().map((bar) => bar.getAttribute("data-month"))).toEqual(["2026-08", "2026-11"]);
    expect(line().split(" ")).toHaveLength(12);
    expect(line()).toMatch(/^\d+(\.\d+)?,\d+(\.\d+)?( \d+(\.\d+)?,\d+(\.\d+)?){11}$/);
    expect(geometry(container)).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("draws the bar of the busiest month in the starlight token and the rest in currentColor", () => {
    renderChart();
    const [august, november] = bars();
    expect(november!.getAttribute("data-peak")).toBe("true");
    expect(november!.getAttribute("fill")).toBe("var(--starlight)");
    expect(august!.getAttribute("data-peak")).toBeNull();
    expect(august!.getAttribute("fill")).toBe("currentColor");
    expect(screen.getByTestId("library-growth-line").getAttribute("stroke")).toBe("currentColor");
  });

  it("labels the month axis without collisions, naming a new year under the first month", () => {
    renderChart();
    const labels = screen.getAllByTestId("library-growth-label");
    expect(labels).toHaveLength(12);
    expect(labels[0]!.textContent).toContain("2026");
    expect(labels.at(-1)!.textContent).toContain("Dec");
  });

  it("opens on the running month and summarises the chart in its image label", () => {
    renderChart();
    expect(valuetext()).toMatch(/^Dec 2026, Added per month: 0, Change: /);
    expect(valuetext()).toMatch(/Total projects: 11$/);
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Library growth, Jan 2026 – Dec 2026. Last 12 months: 10. Total projects: 11. Busiest month: Nov 2026 (6)",
    );
    expect(slider().getAttribute("aria-valuemin")).toBe("1");
    expect(slider().getAttribute("aria-valuemax")).toBe("12");
    expect(slider().getAttribute("aria-valuenow")).toBe("12");
    expect(slider().tabIndex).toBe(0);
  });

  it("keeps the readout out of the accessibility tree because the slider speaks the same", () => {
    renderChart();
    expect(screen.getByTestId("library-growth-readout").getAttribute("aria-hidden")).toBe("true");
    expect(readout()).toContain("Dec 2026");
    expect(readout()).toContain("Total projects 11");
  });
});

describe("range toggle", () => {
  it("offers 6, 12 and 24 months with the pressed one marked, 12 by default", () => {
    renderChart();
    const group = screen.getByRole("group", { name: "Period" });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["6 months", "12 months", "24 months"]);
    expect(buttons.map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
  });

  it("redraws months, bars, slider and figures for 6 months", () => {
    renderChart();
    fireEvent.click(screen.getByTestId("library-growth-range-6"));
    expect(screen.getByTestId("library-growth-range-6").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("library-growth-range-12").getAttribute("aria-pressed")).toBe("false");
    expect(line().split(" ")).toHaveLength(6);
    expect(bars()).toHaveLength(2);
    expect(slider().getAttribute("aria-valuemax")).toBe("6");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("Jul 2026 – Dec 2026");
    const figures = screen.getByTestId("library-growth-figures").textContent ?? "";
    expect(figures).toContain("Last 6 months");
    expect(figures).toContain("10 projects");
    expect(figures).toContain("1.7 a month on average");
    expect(figures).toContain("Last 3 months");
    expect(figures).toContain("6 projects");
    expect(figures).toContain("4 in the same time before");
    expect(figures).toContain("Nov 2026");
    expect(figures).toContain("1 month");
    expect(figures).toContain("Longest: 1 month");
  });

  it("extends the history and the baseline to 24 months", () => {
    renderChart();
    fireEvent.click(screen.getByTestId("library-growth-range-24"));
    expect(screen.getByTestId("library-growth-range-24").getAttribute("aria-pressed")).toBe("true");
    expect(line().split(" ")).toHaveLength(24);
    expect(bars().map((bar) => bar.getAttribute("data-month"))).toEqual([
      "2025-03",
      "2026-08",
      "2026-11",
    ]);
    expect(slider().getAttribute("aria-valuemax")).toBe("24");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("Jan 2025 – Dec 2026");
    // The 2025 project is now inside the period and no longer only in the baseline.
    expect(screen.getByTestId("library-growth-figures").textContent).toContain("11 projects");
    expect(tableRows()).toHaveLength(24);
  });

  it("returns to the running month when the picked month is outside the new range", () => {
    renderChart();
    fireEvent.keyDown(slider(), { key: "Home" });
    expect(valuetext()).toMatch(/^Jan 2026/);
    fireEvent.click(screen.getByTestId("library-growth-range-6"));
    expect(valuetext()).toMatch(/^Dec 2026/);
    expect(slider().getAttribute("aria-valuenow")).toBe("6");
  });
});

describe("keyboard and pointer", () => {
  it("steps month by month with the arrow keys and stops at both ends", () => {
    renderChart();
    fireEvent.keyDown(slider(), { key: "ArrowLeft" });
    expect(valuetext()).toMatch(/^Nov 2026/);
    expect(readout()).toContain("Nov 2026");
    fireEvent.keyDown(slider(), { key: "ArrowDown" });
    expect(valuetext()).toMatch(/^Oct 2026/);
    fireEvent.keyDown(slider(), { key: "ArrowRight" });
    fireEvent.keyDown(slider(), { key: "ArrowUp" });
    expect(valuetext()).toMatch(/^Dec 2026/);
    for (let i = 0; i < 20; i++) fireEvent.keyDown(slider(), { key: "ArrowRight" });
    expect(slider().getAttribute("aria-valuenow")).toBe("12");
    fireEvent.keyDown(slider(), { key: "Home" });
    expect(valuetext()).toMatch(/^Jan 2026/);
    fireEvent.keyDown(slider(), { key: "ArrowLeft" });
    expect(slider().getAttribute("aria-valuenow")).toBe("1");
    fireEvent.keyDown(slider(), { key: "End" });
    expect(slider().getAttribute("aria-valuenow")).toBe("12");
  });

  it("keeps its keys from the app and leaves modified keys and other keys alone", () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <LibraryGrowthChart repos={REPOS} locale="en" referenceDate={NOW} />
      </div>,
    );
    expect(fireEvent.keyDown(slider(), { key: "ArrowLeft" })).toBe(false);
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(valuetext()).toMatch(/^Nov 2026/);
    expect(fireEvent.keyDown(slider(), { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(slider(), { key: "ArrowRight", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(slider(), { key: "ArrowRight", metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(slider(), { key: "ArrowRight", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(slider(), { key: "j" })).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(5);
    expect(valuetext()).toMatch(/^Nov 2026/);
  });

  it("picks the month under the pointer and keeps it when the pointer leaves", () => {
    renderChart();
    fireEvent.pointerDown(slider(), { clientX: 0 });
    expect(valuetext()).toMatch(/^Jan 2026/);
    fireEvent.pointerMove(slider(), { clientX: 9999 });
    expect(valuetext()).toMatch(/^Dec 2026/);
    fireEvent.pointerMove(slider(), { clientX: 0 });
    expect(valuetext()).toMatch(/^Jan 2026/);
  });
});

describe("curation trends", () => {
  it("compares the languages and topics of the two halves of the period", () => {
    renderChart();
    fireEvent.click(screen.getByTestId("library-growth-range-6"));
    const languages = screen.getByTestId("library-growth-languages");
    const topics = screen.getByTestId("library-growth-topics");
    expect(within(languages).getByRole("heading").textContent).toBe("Language shift");
    expect(within(topics).getByRole("heading").textContent).toBe("Topic shift");
    const entries = (root: HTMLElement) =>
      within(root)
        .getAllByRole("listitem")
        .map((item) => item.textContent?.replace(/\s+/g, " ").trim());
    expect(entries(languages)).toEqual([
      "Rust25% → 75%+50 points",
      "Go75% → 25%-50 points",
    ]);
    expect(entries(topics)).toEqual([
      "cli25% → 75%+50 points",
      "api75% → 0%-75 points",
      "web75% → 25%-50 points",
    ]);
    expect(screen.getByTestId("library-growth-chart").textContent).toContain(
      "Projects added in the last 3 months against the 3 months before",
    );
  });

  it("says when there is too little to compare", () => {
    render(
      <LibraryGrowthChart
        repos={[
          repo("2026-08-01", { language: "Go", topics: ["web"] }),
          repo("2026-08-01", { language: "Go", topics: ["web"] }),
          repo("2026-11-01", { language: "Rust", topics: ["cli"] }),
          repo("2026-11-01", { language: "Rust", topics: ["cli"] }),
        ]}
        locale="en"
        referenceDate={NOW}
      />,
    );
    fireEvent.click(screen.getByTestId("library-growth-range-6"));
    expect(screen.getByTestId("library-growth-languages").textContent).toContain(
      "Too few additions to compare yet",
    );
    expect(screen.getByTestId("library-growth-topics").textContent).toContain(
      "Too few additions to compare yet",
    );
  });

  it("hides the trends in a quiet period and still charts what came before", () => {
    render(
      <LibraryGrowthChart
        repos={[repo("2025-03-01", { language: "TypeScript", topics: ["old"] })]}
        locale="en"
        referenceDate={NOW}
      />,
    );
    expect(screen.getByTestId("library-growth-quiet").textContent).toBe(
      "Nothing was added in this period.",
    );
    expect(screen.queryByTestId("library-growth-languages")).toBeNull();
    expect(screen.queryByTestId("library-growth-topics")).toBeNull();
    const figures = screen.getByTestId("library-growth-figures").textContent ?? "";
    expect(figures).toContain("0 projects");
    expect(figures).toContain("Busiest month");
    expect(figures).toContain("None");
    // The baseline project is still part of the running total.
    expect(valuetext()).toMatch(/Total projects: 1$/);
    expect(tableRows()).toHaveLength(12);
    // At 24 months the single old addition falls inside the period.
    fireEvent.click(screen.getByTestId("library-growth-range-24"));
    expect(screen.queryByTestId("library-growth-quiet")).toBeNull();
    expect(screen.getByTestId("library-growth-languages").textContent).toContain(
      "Too few additions to compare yet",
    );
  });
});

describe("calendar and summary alternative", () => {
  it("lists every month of the range with added, change, total and archived in a table", () => {
    renderChart();
    fireEvent.click(screen.getByTestId("library-growth-range-6"));
    expect(tableRows()).toHaveLength(6);
    const rows = tableRows().map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows[0]).toEqual(["Jul 2026", "0", "0", "1", "0"]);
    expect(rows[1]).toEqual(["Aug 2026", "4", "+4", "5", "0"]);
    expect(rows[2]).toEqual(["Sep 2026", "0", "-4", "5", "0"]);
    expect(rows[4]).toEqual(["Nov 2026", "6", "+6", "11", "1"]);
    expect(rows[5]).toEqual(["Dec 2026", "0", "-6", "11", "0"]);
    expect(within(details()).getByText("Show as a table")).toBeTruthy();
    expect(details().querySelector("caption")!.textContent).toBe(
      "Library growth, Jul 2026 – Dec 2026",
    );
  });

  it("notes the projects it left out because of their date", () => {
    renderChart();
    expect(screen.getByTestId("library-growth-skipped").textContent).toBe(
      "Left out: 1 without a usable date, 1 dated in the future.",
    );
  });

  it("copies the Markdown summary of the core formatter, without project names", async () => {
    renderChart();
    fireEvent.click(screen.getByTestId("library-growth-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("library-growth-copy-status").textContent).toBe("Summary copied"),
    );
    expect(writeText).toHaveBeenCalledTimes(1);
    const markdown = writeText.mock.calls[0]![0] as string;
    expect(markdown).toContain("## Library growth timeline");
    expect(markdown).toContain("| 2026-11 | 6 | +6 | 11 |");
    expect(markdown).not.toContain("acme/repo");
  });

  it("says so when the browser refuses the clipboard", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    renderChart();
    fireEvent.click(screen.getByTestId("library-growth-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("library-growth-copy-status").textContent).toBe(
        "Could not copy: the browser did not allow clipboard access",
      ),
    );
  });
});

describe("empty state", () => {
  it("shows a calm empty state for a library without dates", () => {
    const { container } = render(<LibraryGrowthChart repos={[]} locale="en" referenceDate={NOW} />);
    expect(screen.getByTestId("library-growth-empty")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("No dates to chart yet");
    expect(screen.getByTestId("library-growth-empty").textContent).toContain(
      "Star or keep a project, and the growth of your library appears here month by month.",
    );
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByTestId("library-growth-table")).toBeNull();
    expect(screen.queryByTestId("library-growth-copy")).toBeNull();
    expect(screen.getByTestId("library-growth-empty").textContent).not.toContain("Left out");
    expect(geometry(container)).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("lists why records without a usable date are left out of the empty state", () => {
    render(
      <LibraryGrowthChart
        repos={[repo("not a date"), repo("2027-01-01"), repo(null)]}
        locale="en"
        referenceDate={NOW}
      />,
    );
    expect(screen.getByTestId("library-growth-empty")).toBeTruthy();
    expect(screen.getByTestId("library-growth-skipped").textContent).toBe(
      "Left out: 2 without a usable date, 1 dated in the future.",
    );
  });
});

describe("languages", () => {
  it("speaks all five locales and falls back to English", () => {
    const headings: string[] = [];
    const ranges: string[] = [];
    for (const locale of LOCALES) {
      renderChart({ locale });
      expect(screen.getByTestId("library-growth-chart").getAttribute("lang")).toBe(locale);
      const heading = screen.getByRole("heading", { level: 2 }).textContent!;
      expect(heading).toBe(HEADINGS[locale]);
      headings.push(heading);
      const range = screen.getByTestId("library-growth-range-6").textContent!;
      ranges.push(range);
      expect(slider().getAttribute("aria-label")).toBe(
        { "zh-TW": "月份", "zh-CN": "月份", en: "Month", ja: "月", ko: "월" }[locale],
      );
      expect(valuetext()).not.toMatch(/undefined|NaN/);
      if (locale !== "en") expect(valuetext()).not.toContain("Total projects");
      cleanup();
    }
    expect(new Set(headings).size).toBe(5);
    expect(new Set(ranges).size).toBe(5);

    renderChart({ locale: "fr" as SupportedLocale });
    expect(screen.getByTestId("library-growth-chart").getAttribute("lang")).toBe("en");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Library growth");
  });
});

describe("craft constraints", () => {
  it("carries no hard-coded colour, no raw HTML and no motion utilities", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, "../src/components/LibraryGrowthChart.tsx"), "utf8");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source.match(/(?<!motion-safe:)\b(transition|duration|animate)-/g)).toBeNull();
    expect(source).toContain("var(--starlight)");
    expect(source).toContain("currentColor");
  });
});
