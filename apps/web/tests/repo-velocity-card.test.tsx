// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SUPPORTED_LOCALES } from "@asterism/core";
import { RepoVelocityCard } from "../src/components/RepoVelocityCard";
import type { StarSnapshotPoint } from "../../../packages/core/src/repoVelocity.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const DAY = 86_400_000;
const START = Date.parse("2026-01-01");
const date = (offset: number) => new Date(START + offset * DAY).toISOString().slice(0, 10);

/** Daily snapshots starting at `start` and changing by each listed amount. */
function daily(start: number, steps: number[]): StarSnapshotPoint[] {
  let stars = start;
  return [{ date: date(0), stars }, ...steps.map((step, i) => ({ date: date(i + 1), stars: (stars += step) }))];
}

const repeat = (count: number, step: number) => Array<number>(count).fill(step);
const show = (snapshots: readonly StarSnapshotPoint[], locale = "en") =>
  render(<RepoVelocityCard snapshots={snapshots} locale={locale} />);

const text = (id: string) => screen.getByTestId(id).textContent;
const chart = () => screen.getByRole("slider");
const press = (key: string, init = {}) => fireEvent.keyDown(chart(), { key, ...init });

const WEEK = daily(900, [10, 12, 8, 10]);

describe("RepoVelocityCard: empty state", () => {
  it.each([
    ["no snapshots", []],
    ["one snapshot", daily(5, [])],
    ["one day recorded twice", [...daily(5, []), ...daily(9, [])]],
    ["only invalid snapshots", [{ date: "nope", stars: 1 }, { date: date(0), stars: NaN }]],
  ])("explains itself with %s", (_name, snapshots) => {
    const { container } = show(snapshots);
    expect(text("velocity-empty")).toContain("No trend yet");
    expect(text("velocity-phase")).toBe("Not enough data");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("switches to the chart once a second day arrives", () => {
    const { rerender } = show(daily(5, []));
    rerender(<RepoVelocityCard snapshots={daily(5, [3])} locale="en" />);
    expect(screen.queryByTestId("velocity-empty")).toBeNull();
    expect(chart()).toBeTruthy();
  });
});

describe("RepoVelocityCard: phase and pace", () => {
  it.each([
    ["surging", "Surging", [...repeat(5, 10), ...repeat(5, 30)]],
    ["accelerating", "Accelerating", [...repeat(5, 20), ...repeat(5, 28)]],
    ["steady", "Steady", repeat(10, 10)],
    ["cooling", "Cooling", repeat(10, -4)],
  ])("names the %s phase in words beside a symbol", (phase, label, steps) => {
    show(daily(1000, steps));
    expect(screen.getByTestId("repo-velocity-card").dataset.phase).toBe(phase);
    expect(text("velocity-phase")).toBe(label);
    expect(screen.getByTestId("velocity-phase").querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("uses a different symbol for every phase", () => {
    const symbols = [daily(1, []), daily(1000, [...repeat(5, 10), ...repeat(5, 30)]), daily(1000, [...repeat(5, 20), ...repeat(5, 28)]), WEEK, daily(1000, repeat(5, -9))].map((snapshots) => {
      show(snapshots);
      const symbol = screen.getByTestId("velocity-phase").querySelector("svg")!.innerHTML;
      cleanup();
      return symbol;
    });
    expect(new Set(symbols).size).toBe(5);
  });

  it("states the average, 7-day and 30-day pace", () => {
    show(daily(1000, [...repeat(23, 2), ...repeat(7, 10)]));
    const rates = [...screen.getByTestId("velocity-pace").querySelectorAll("dd")];
    expect(rates.map((rate) => rate.textContent)).toEqual(["+3.9/day", "+10/day", "+3.9/day"]);
  });

  it("leaves out a window the history does not cover", () => {
    show(WEEK);
    const rates = [...screen.getByTestId("velocity-pace").querySelectorAll("dd")];
    expect(rates.map((rate) => rate.textContent)).toEqual(["+10/day", "—", "—"]);
  });
});

describe("RepoVelocityCard: milestone", () => {
  it("shows target, distance and days left", () => {
    show(daily(900, repeat(5, 9)));
    expect(text("velocity-milestone")).toBe(
      "Next milestone: 1,000 stars55 stars to go · About 7 days at the recent pace",
    );
  });

  it("uses the singular for one star and one day", () => {
    show(daily(997, [1, 1]));
    expect(text("velocity-milestone")).toContain("1 star to go · About 1 day at");
  });

  it("gives no date without growth", () => {
    show(daily(900, [0, 0, 0]));
    expect(text("velocity-milestone")).toContain("No recent growth");
  });

  it("does not present the cap as an estimate", () => {
    show([{ date: date(0), stars: 250_000 }, { date: date(50), stars: 250_001 }]);
    expect(text("velocity-milestone")).toContain("Over 10 years");
  });

  it("says so when every milestone is passed", () => {
    show(daily(600_000, [100]));
    expect(text("velocity-milestone")).toBe("Past every milestone");
  });
});

describe("RepoVelocityCard: chart", () => {
  const numbersOf = (id: string) =>
    (screen.getByTestId(id).getAttribute("d") ?? "").match(/-?[\d.]+/g)!.map(Number);

  it.each([
    ["growth", WEEK],
    ["a flat line", daily(50, [0, 0, 0])],
    ["zero stars", daily(0, [0])],
    ["losses", daily(100, [-10, -20])],
    ["two points", daily(100, [1])],
    ["huge counts", daily(9_000_000_000, [1, 1e9])],
  ])("draws %s inside the view box", (_name, snapshots) => {
    const { container } = show(snapshots);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
    for (const id of ["velocity-line", "velocity-area"]) {
      numbersOf(id).forEach((value, i) => {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(i % 2 === 0 ? 320 : 112);
      });
    }
  });

  it("closes the area and fills it with its own gradient", () => {
    const { container } = render(
      <>
        <RepoVelocityCard snapshots={WEEK} />
        <RepoVelocityCard snapshots={WEEK} />
      </>,
    );
    const ids = [...container.querySelectorAll("linearGradient")].map((node) => node.id);
    expect(new Set(ids).size).toBe(2);
    screen.getAllByTestId("velocity-area").forEach((area, i) => {
      expect(area.getAttribute("d")).toMatch(/Z$/);
      expect(area.getAttribute("fill")).toBe(`url(#${ids[i]})`);
    });
  });

  it("draws one node per day and at most 90", () => {
    show(WEEK);
    expect(screen.getAllByTestId("velocity-node")).toHaveLength(5);
    cleanup();
    show(daily(0, repeat(200, 3)));
    expect(screen.getAllByTestId("velocity-node")).toHaveLength(90);
  });

  it("spaces points by time", () => {
    show([0, 1, 10].map((day) => ({ date: date(day), stars: 100 + day })));
    const [first, second, third] = screen
      .getAllByTestId("velocity-node")
      .map((node) => Number(node.getAttribute("cx")));
    expect((third - second) / (second - first)).toBeCloseTo(9, 1);
  });
});

describe("RepoVelocityCard: picking a day", () => {
  it("starts on the latest day", () => {
    show(WEEK);
    expect(text("velocity-detail")).toBe("2026-01-05940 stars+10 that day");
    expect(chart().getAttribute("aria-valuenow")).toBe("5");
  });

  it("walks with the arrow keys and stops at both ends", () => {
    show(WEEK);
    press("ArrowRight");
    expect(text("velocity-detail")).toContain("2026-01-05");
    press("ArrowLeft");
    expect(text("velocity-detail")).toBe("2026-01-04930 stars+8 that day");
    press("ArrowRight");
    expect(text("velocity-detail")).toContain("2026-01-05");
    for (let i = 0; i < 9; i++) press("ArrowLeft");
    expect(text("velocity-detail")).toBe("2026-01-01900 starsFirst record");
  });

  it("jumps with Home and End", () => {
    show(WEEK);
    press("Home");
    expect(text("velocity-detail")).toContain("2026-01-01");
    press("End");
    expect(text("velocity-detail")).toContain("2026-01-05");
  });

  it("handles its own keys only", () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <RepoVelocityCard snapshots={WEEK} locale="en" />
      </div>,
    );
    // fireEvent returns false once preventDefault was called.
    expect(press("ArrowLeft")).toBe(false);
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(press("j")).toBe(true);
    expect(press("ArrowLeft", { altKey: true })).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(2);
    expect(text("velocity-detail")).toContain("2026-01-04");
  });

  it("follows the pointer and returns to the latest day when it leaves", () => {
    show(WEEK);
    vi.spyOn(chart(), "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 640, 224));
    fireEvent.pointerMove(chart(), { clientX: 100 });
    expect(text("velocity-detail")).toContain("2026-01-01");
    fireEvent.pointerMove(chart(), { clientX: 420 });
    expect(text("velocity-detail")).toContain("2026-01-03");
    fireEvent.pointerLeave(chart());
    expect(text("velocity-detail")).toContain("2026-01-05");
  });

  it("moves the marker with the picked day", () => {
    show(WEEK);
    press("Home");
    const marker = screen.getByTestId("velocity-marker");
    const node = screen.getAllByTestId("velocity-node")[0];
    expect(marker.getAttribute("cx")).toBe(node.getAttribute("cx"));
    expect(marker.getAttribute("cy")).toBe(node.getAttribute("cy"));
  });

  it("calls the change across a gap an average", () => {
    show([{ date: date(0), stars: 100 }, { date: date(7), stars: 170 }]);
    expect(text("velocity-detail")).toContain("+10 a day over 7 days");
  });

  it("shows a loss with its sign", () => {
    show(daily(100, [-5]));
    expect(text("velocity-detail")).toContain("-5 that day");
  });

  it("keeps the picked day when snapshots are added and survives its removal", () => {
    const { rerender } = show(WEEK);
    press("ArrowLeft");
    rerender(<RepoVelocityCard snapshots={daily(900, [10, 12, 8, 10, 40])} locale="en" />);
    expect(text("velocity-detail")).toContain("2026-01-04");
    rerender(<RepoVelocityCard snapshots={daily(900, [10])} locale="en" />);
    expect(text("velocity-detail")).toContain("2026-01-02");
  });

  it("keeps the detail lines at a fixed height on every day", () => {
    show(WEEK);
    const detail = screen.getByTestId("velocity-detail");
    const shape = () => [detail.className, ...[...detail.children].map((row) => row.className)];
    const before = shape();
    expect(before[0]).toMatch(/\bh-10\b/);
    press("Home");
    expect(shape()).toEqual(before);
  });
});

describe("RepoVelocityCard: accessibility and languages", () => {
  it("is a region named by its visible title", () => {
    show(WEEK);
    expect(screen.getByRole("region", { name: "Star velocity" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Star velocity" })).toBeTruthy();
  });

  it("announces everything the detail lines show", () => {
    show(WEEK);
    press("ArrowLeft");
    expect(chart().getAttribute("aria-valuetext")).toBe("2026-01-04, 930 stars, +8 that day");
    expect(chart().getAttribute("aria-label")).toBe("Stars from 2026-01-01 to 2026-01-05");
    expect(chart().tabIndex).toBe(0);
  });

  it.each([
    ["zh-TW", "星數動能", "穩健", "下個里程碑：1,000 星"],
    ["zh-CN", "星标动能", "稳健", "下个里程碑：1,000 星"],
    ["en", "Star velocity", "Steady", "Next milestone: 1,000 stars"],
    ["ja", "スターの勢い", "安定", "次の節目：1,000 スター"],
    ["ko", "스타 증가 속도", "안정", "다음 목표: 스타 1,000개"],
  ])("speaks %s", (locale, title, phase, milestone) => {
    show(WEEK, locale);
    expect(screen.getByRole("heading").textContent).toBe(title);
    expect(text("velocity-phase")).toBe(phase);
    expect(text("velocity-milestone")).toContain(milestone);
    expect(screen.getByTestId("repo-velocity-card").lang).toBe(locale);
  });

  it("covers every language the app supports, without repeating text", () => {
    const empty = SUPPORTED_LOCALES.map((locale) => {
      show([], locale);
      const content = text("velocity-empty");
      cleanup();
      return content;
    });
    expect(new Set(empty).size).toBe(SUPPORTED_LOCALES.length);
  });

  it.each([undefined, "", "fr", "xx-YY"])("falls back to English for %j", (locale) => {
    render(<RepoVelocityCard snapshots={WEEK} locale={locale} />);
    expect(screen.getByRole("heading").textContent).toBe("Star velocity");
  });

  it("switches language in place and keeps the picked day", () => {
    const { rerender } = show(WEEK);
    press("Home");
    rerender(<RepoVelocityCard snapshots={WEEK} locale="ja" />);
    expect(text("velocity-detail")).toBe("2026-01-01900 スター最初の記録");
  });

  it("never injects HTML", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/RepoVelocityCard.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
});
