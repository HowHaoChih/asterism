// @vitest-environment happy-dom
/** The library health card: safe numbers, spelled-out meaning, five languages. */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  HEALTH_DASHBOARD_COPY,
  HEALTH_DASHBOARD_LOCALES,
  HEALTH_PRIORITY_TONES,
  LibraryHealthDashboardCard,
  buildHealthMarkdown,
  clampHealthScore,
  healthGaugeOffset,
  resolveHealthDashboardLocale,
  selectHealthActions,
  type HealthDashboardAction,
  type HealthDashboardGrade,
  type LibraryHealthDashboardCardProps,
  type LibraryHealthDashboardData,
} from "../src/components/LibraryHealthDashboardCard";

const action = (over: Partial<HealthDashboardAction> = {}): HealthDashboardAction => ({
  id: "review-stale",
  priority: "high",
  affectedCount: 12,
  title: "Review stale repositories",
  detail: "Twelve repositories have been quiet for a year.",
  ...over,
});

const report = (over: Partial<LibraryHealthDashboardData> = {}): LibraryHealthDashboardData => ({
  totalRepos: 1234,
  score: 76,
  grade: "B",
  subscores: { freshness: 81, organization: 64, diversity: 90 },
  counts: {
    active: 700,
    aging: 201,
    stale: 302,
    archived: 31,
    tagged: 504,
    annotated: 205,
    collected: 306,
    missingLicense: 47,
  },
  topLanguages: [
    { name: "TypeScript", count: 500, percentage: 40.5 },
    { name: "Rust", count: 200, percentage: 16.2 },
  ],
  actions: [action()],
  ...over,
});

const emptyReport = () =>
  report({
    totalRepos: 0,
    score: 100,
    grade: "A+",
    topLanguages: [],
    actions: [],
    counts: {
      active: 0,
      aging: 0,
      stale: 0,
      archived: 0,
      tagged: 0,
      annotated: 0,
      collected: 0,
      missingLicense: 0,
    },
  });

const show = (
  over: Partial<LibraryHealthDashboardData> = {},
  props: Partial<LibraryHealthDashboardCardProps> = {},
) => render(<LibraryHealthDashboardCard report={report(over)} locale="en" {...props} />);

const gauge = () => screen.getByTestId("health-gauge");
const copyButton = () => screen.getByRole("button", { name: /Markdown/ });

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("gauge", () => {
  it.each<[number, HealthDashboardGrade]>([
    [98, "A+"],
    [88, "A"],
    [76, "B"],
    [61, "C"],
    [12, "D"],
  ])("names and shows score %i with grade %s", (score, grade) => {
    show({ score, grade });
    const image = screen.getByRole("img", {
      name: `Health score ${score} out of 100, grade ${grade}`,
    });
    expect([...image.querySelectorAll("text")].map((node) => node.textContent)).toEqual([
      String(score),
      grade,
    ]);
  });

  it.each([
    [NaN, 0],
    [-20, 0],
    [-Infinity, 0],
    [250, 100],
    [Infinity, 100],
    [undefined, 0],
    ["80", 0],
    [79.6, 80],
  ])("clamps a score of %s to %i", (value, expected) => {
    expect(clampHealthScore(value)).toBe(expected);
  });

  it.each([NaN, -1, 0, 0.4, 50, 100, 1e9, Infinity])(
    "draws only finite geometry for a score of %s",
    (score) => {
      show({ score });
      expect(gauge().outerHTML).not.toMatch(/NaN|Infinity|undefined/);
      const offset = healthGaugeOffset(score);
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThanOrEqual(healthGaugeOffset(0));
    },
  );

  it("paints the share of the ring the score stands for", () => {
    show({ score: 25 });
    const arc = screen.getByTestId("health-gauge-arc");
    const length = Number(arc.getAttribute("stroke-dasharray"));
    expect(length).toBeCloseTo(2 * Math.PI * Number(arc.getAttribute("r")), 2);
    expect(Number(arc.getAttribute("stroke-dashoffset")) / length).toBeCloseTo(0.75, 4);
  });

  it("closes the ring at 100 and leaves no dot at 0", () => {
    expect(healthGaugeOffset(100)).toBe(0);
    show({ score: 0 });
    expect(screen.queryByTestId("health-gauge-arc")).toBeNull();
  });

  it("shows an unknown grade as D", () => {
    show({ grade: "S" as HealthDashboardGrade });
    expect(gauge().getAttribute("aria-label")).toMatch(/grade D$/);
  });
});

describe("subscores", () => {
  it.each([
    ["Freshness", 81],
    ["Organization", 64],
    ["Diversity", 90],
  ])("exposes %s as a progress bar with its number", (name, value) => {
    show();
    const bar = screen.getByRole("progressbar", { name });
    expect(bar.getAttribute("aria-valuenow")).toBe(String(value));
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe(`${value}%`);
    expect(screen.getByText(`${value} / 100`)).toBeTruthy();
  });

  it("clamps broken subscores", () => {
    show({ subscores: { freshness: NaN, organization: -5, diversity: 400 } });
    const values = screen.getAllByRole("progressbar").map((bar) => bar.getAttribute("aria-valuenow"));
    expect(values).toEqual(["0", "0", "100"]);
  });
});

describe("counts and languages", () => {
  it.each([
    ["active", "Active", "700"],
    ["stale", "Stale", "302"],
    ["archived", "Archived", "31"],
    ["annotated", "With notes", "205"],
    ["missingLicense", "No license", "47"],
  ])("shows the %s count", (key, label, value) => {
    show();
    const cell = within(screen.getByTestId(`health-count-${key}`));
    expect(cell.getByText(label).tagName).toBe("DT");
    expect(cell.getByText(value).tagName).toBe("DD");
  });

  it("groups thousands and never prints NaN", () => {
    const { container } = show({ counts: { ...report().counts, active: NaN, stale: -3 } });
    expect(container.textContent).toContain("Repositories: 1,234");
    expect(container.textContent).not.toContain("NaN");
    expect(screen.getByTestId("health-count-stale").textContent).toBe("Stale0");
  });

  it("lists the top languages, or leaves the line out", () => {
    show();
    expect(screen.getByTestId("health-languages").textContent).toBe(
      "Top languages: TypeScript 41% · Rust 16%",
    );
    cleanup();
    show({ topLanguages: [] });
    expect(screen.queryByTestId("health-languages")).toBeNull();
  });
});

describe("actions", () => {
  const mixed = [
    action({ id: "l", priority: "low", title: "Low" }),
    action({ id: "h1", priority: "high", title: "High 1" }),
    action({ id: "m", priority: "medium", title: "Medium" }),
    action({ id: "h2", priority: "high", title: "High 2" }),
  ];

  it("puts the most urgent first and keeps ties in order", () => {
    expect(selectHealthActions(mixed).map(({ id }) => id)).toEqual(["h1", "h2", "m", "l"]);
    expect(mixed[0]!.id).toBe("l");
  });

  it("lists five at most", () => {
    show({ actions: Array.from({ length: 9 }, (_, i) => action({ id: `a${i}` })) });
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  it("treats an unknown priority as low", () => {
    show({ actions: [action({ priority: "urgent" as never })] });
    expect(screen.getByText("Low priority")).toBeTruthy();
  });

  it.each([
    ["high", "High priority"],
    ["medium", "Medium priority"],
    ["low", "Low priority"],
  ] as const)("says %s priority in words and with a symbol", (priority, label) => {
    show({ actions: [action({ priority })] });
    const symbol = within(screen.getByText(label)).getByText(HEALTH_PRIORITY_TONES[priority].symbol);
    expect(symbol.getAttribute("aria-hidden")).toBe("true");
  });

  it("uses a different symbol for every priority", () => {
    expect(new Set(Object.values(HEALTH_PRIORITY_TONES).map(({ symbol }) => symbol)).size).toBe(3);
  });

  it("shows the title, the detail and the affected count", () => {
    show({ actions: [action({ affectedCount: 1500 })] });
    const item = screen.getByRole("listitem").textContent;
    expect(item).toContain("Review stale repositories");
    expect(item).toContain("quiet for a year");
    expect(item).toContain("Repositories affected: 1,500");
  });

  it("runs the action that was clicked", () => {
    const onRunAction = vi.fn();
    show({ actions: mixed }, { onRunAction });
    fireEvent.click(screen.getByRole("button", { name: "Clean up: Medium" }));
    expect(onRunAction.mock.calls).toEqual([["m"]]);
  });

  it("offers no run button without a handler", () => {
    show();
    expect(screen.getAllByRole("button")).toEqual([copyButton()]);
  });

  it("reassures when nothing is left to do", () => {
    show({ actions: [] });
    expect(screen.getByText("Your library is in great shape")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("does not praise an empty library", () => {
    render(<LibraryHealthDashboardCard report={emptyReport()} locale="en" />);
    expect(screen.getByText("Your library is empty")).toBeTruthy();
    expect(screen.queryByText("Your library is in great shape")).toBeNull();
    expect(screen.getByText("Repositories: 0")).toBeTruthy();
  });
});

describe("copying the report", () => {
  const press = async () => {
    await act(async () => {
      fireEvent.click(copyButton());
    });
  };

  it("copies the given Markdown untouched and says so", async () => {
    show({}, { markdownReport: "# Mine\n" });
    expect(screen.getByRole("status").textContent).toBe("");
    await press();
    expect(writeText).toHaveBeenCalledWith("# Mine\n");
    expect(screen.getByRole("status").textContent).toBe("Copied");
  });

  it.each([undefined, "", "  \n"])("builds a summary when the report is %j", async (markdownReport) => {
    show({}, { markdownReport });
    await press();
    expect(writeText).toHaveBeenCalledWith(buildHealthMarkdown(report(), "en"));
  });

  it("clears the feedback after two seconds", async () => {
    vi.useFakeTimers();
    show();
    await press();
    act(() => void vi.advanceTimersByTime(1999));
    expect(screen.getByRole("status").textContent).toBe("Copied");
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("reports a refused copy", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    show();
    await press();
    expect(screen.getByRole("status").textContent).toBe("Copy failed. Try again.");
  });

  it("reports a missing clipboard", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    show();
    await press();
    expect(screen.getByRole("status").textContent).toBe("Copy failed. Try again.");
  });

  it("starts no timer when the card is gone before the copy ends", async () => {
    vi.useFakeTimers();
    let finish = () => {};
    writeText.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    const { unmount } = show();
    await press();
    unmount();
    await act(async () => finish());
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("built-in Markdown", () => {
  it("holds the score, the subscores, the counts and the actions", () => {
    const text = buildHealthMarkdown(report(), "en");
    for (const line of [
      "# Library health",
      "- Health score: 76 / 100",
      "- Grade: B",
      "- Organization: 64",
      "- No license: 47",
      "1. **High priority** · Review stale repositories · Repositories affected: 12",
    ]) {
      expect(text.split("\n")).toContain(line);
    }
  });

  it("leaves the action section out when there is none", () => {
    expect(buildHealthMarkdown(emptyReport(), "en")).not.toContain("Clean up first");
  });

  it("keeps hostile text on one line and inert", () => {
    const text = buildHealthMarkdown(
      report({ actions: [action({ title: "a\n# b <img> [x](y) \u202e*z*" })] }),
      "en",
    );
    expect(text).toContain("a # b &lt;img&gt; \\[x\\](y) \\*z\\*");
    expect(text).not.toMatch(/^# b|\u202e/m);
  });

  it("prints finite numbers for a broken report", () => {
    const text = buildHealthMarkdown(report({ score: NaN, totalRepos: Infinity }), "en");
    expect(text).not.toMatch(/NaN|Infinity/);
  });
});

describe("languages of the interface", () => {
  it.each(HEALTH_DASHBOARD_LOCALES)("renders completely in %s", (locale) => {
    const copy = HEALTH_DASHBOARD_COPY[locale];
    const { container } = show({}, { locale, onRunAction: () => {} });
    expect(screen.getByRole("region", { name: copy.title }).lang).toBe(locale);
    expect(screen.getAllByRole("progressbar")).toHaveLength(3);
    expect(screen.getByText(copy.high)).toBeTruthy();
    expect(gauge().getAttribute("aria-label")).toMatch(/76.*B/);
    expect(container.innerHTML).not.toMatch(/\{(count|score|grade)\}/);
  });

  it("keeps the same keys everywhere, none of them blank", () => {
    const keys = Object.keys(HEALTH_DASHBOARD_COPY.en).sort();
    for (const locale of HEALTH_DASHBOARD_LOCALES) {
      expect(Object.keys(HEALTH_DASHBOARD_COPY[locale]).sort()).toEqual(keys);
      expect(Object.values(HEALTH_DASHBOARD_COPY[locale]).every((text) => text.trim())).toBe(true);
    }
  });

  it.each([
    ["zh_TW", "zh-TW"],
    ["zh-Hant-HK", "zh-TW"],
    ["zh", "zh-CN"],
    ["zh-Hans", "zh-CN"],
    ["ja-JP", "ja"],
    ["KO", "ko"],
    ["fr", "en"],
    ["", "en"],
    [undefined, "en"],
  ])("reads %s as %s", (tag, expected) => {
    expect(resolveHealthDashboardLocale(tag)).toBe(expected);
  });
});

describe("safety and accessibility", () => {
  const source = readFileSync("src/components/LibraryHealthDashboardCard.tsx", "utf8");

  it("renders hostile text as text", () => {
    const hostile = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    const { container } = show(
      {
        actions: [action({ title: hostile, detail: hostile })],
        topLanguages: [{ name: hostile, count: 1, percentage: 1 }],
      },
      { onRunAction: () => {} },
    );
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getAllByText(hostile)).toHaveLength(2);
  });

  it("never injects HTML", () => {
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });

  it.each(HEALTH_DASHBOARD_LOCALES)("keeps the visible label in every button name in %s", (locale) => {
    show({}, { locale, onRunAction: () => {} });
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
      const name = button.getAttribute("aria-label") ?? button.textContent!;
      expect(name.startsWith(button.textContent!)).toBe(true);
    }
  });

  it("gives buttons the shared focus ring and never removes the outline", () => {
    show({}, { onRunAction: () => {} });
    for (const button of screen.getAllByRole("button")) {
      expect(button.classList.contains("btn-secondary")).toBe(true);
    }
    expect(readFileSync("src/styles/app.css", "utf8")).toContain(".btn-secondary:focus-visible");
    expect(source).not.toMatch(/outline-none|outline:\s*"?none/);
  });

  it("keeps ids apart when two cards share a page", () => {
    const { container } = render(
      <>
        <LibraryHealthDashboardCard report={report()} />
        <LibraryHealthDashboardCard report={report()} />
      </>,
    );
    const ids = [...container.querySelectorAll("[id]")].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("passes the class name on", () => {
    show({}, { className: "mt-6" });
    expect(screen.getByTestId("library-health-dashboard").classList.contains("mt-6")).toBe(true);
  });
});
