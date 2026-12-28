import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeCurationMomentum,
  CurationMomentumCard,
  formatCurationCellDetail,
  getCurationMomentumCopy,
  resolveCurationLocale,
  resolveGridFocus,
  type CurationActivityEvent,
  type HeatmapDayCell,
} from "../src/components/CurationMomentumCard";

/* -------------------------------------------------------------------------- */
/* DOM bootstrap                                                               */
/*                                                                            */
/* The web package ships no DOM test environment, so this file brings its    */
/* own: it installs a happy-dom window as the global environment and then    */
/* loads react-dom/client against it. When happy-dom cannot be resolved the  */
/* DOM suites are skipped instead of failing the whole run.                   */
/* -------------------------------------------------------------------------- */

const happy = await import("happy-dom").catch(() => null);

const DOM_GLOBALS = [
  "Node",
  "Element",
  "HTMLElement",
  "SVGElement",
  "Text",
  "Comment",
  "DocumentFragment",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "FocusEvent",
  "PointerEvent",
  "DOMParser",
  "MutationObserver",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const;

if (typeof globalThis.document === "undefined" && happy) {
  const win = new happy.Window({ url: "http://localhost/" });
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.window = win;
  scope.document = win.document;
  Object.defineProperty(scope, "navigator", {
    value: win.navigator,
    configurable: true,
    writable: true,
  });
  for (const key of DOM_GLOBALS) {
    const value = (win as unknown as Record<string, unknown>)[key];
    if (value) scope[key] = value;
  }
}

let act: typeof import("react")["act"];
let createRoot: typeof import("react-dom/client")["createRoot"];
let domReady = false;

if (typeof globalThis.document !== "undefined") {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  const react = await import("react");
  const client = await import("react-dom/client");
  act = react.act;
  createRoot = client.createRoot;
  domReady = true;
}

const REFERENCE = "2026-12-16T00:00:00.000Z"; // Wednesday
const MS_PER_DAY = 86_400_000;

function day(offset: number, base: string = REFERENCE): string {
  return new Date(Date.parse(base) + offset * MS_PER_DAY).toISOString();
}

function ev(timestamp: string, kind: CurationActivityEvent["kind"] = "keep"): CurationActivityEvent {
  return { timestamp, kind };
}

let container: HTMLDivElement;
let root: Root;

function render(node: ReactElement) {
  act(() => {
    root.render(node);
  });
}

function cellNodes(): SVGGElement[] {
  return Array.from(
    container.querySelectorAll<SVGGElement>('[data-testid="curation-momentum-cell"]'),
  );
}

function readComponentSource(): string {
  const candidates = [
    resolve(process.cwd(), "src/components/CurationMomentumCard.tsx"),
    resolve(process.cwd(), "apps/web/src/components/CurationMomentumCard.tsx"),
  ];
  for (const candidate of candidates) {
    try {
      return readFileSync(candidate, "utf8");
    } catch {
      // try the next candidate
    }
  }
  throw new Error("CurationMomentumCard.tsx source not found");
}

function statusText(): string {
  return container.querySelector('[data-testid="curation-momentum-status"]')?.textContent?.trim() ?? "";
}

function pressKey(node: Element, key: string) {
  act(() => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

beforeEach(() => {
  if (!domReady) return;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (!domReady) return;
  act(() => {
    root.unmount();
  });
  container.remove();
});

/* -------------------------------------------------------------------------- */
/* Static markup (server render — no DOM required)                             */
/* -------------------------------------------------------------------------- */

describe("CurationMomentumCard static markup", () => {
  const EVENTS: CurationActivityEvent[] = [
    ...[0, 1, 2].map(() => ev(day(-2))),
    ...[0, 1].map(() => ev(day(-1))),
    ev(day(-5)),
  ];

  function markup(events: CurationActivityEvent[], locale = "en"): string {
    return renderToStaticMarkup(
      <CurationMomentumCard events={events} referenceDate={REFERENCE} locale={locale} />,
    );
  }

  it("renders the three headline numbers", () => {
    const html = markup(EVENTS);

    expect(html).toContain('data-testid="stat-total"');
    expect(html).toContain('data-testid="stat-streak"');
    expect(html).toContain('data-testid="stat-momentum"');
    expect(html).toMatch(/stat-total[^>]*>6</);
    expect(html).toMatch(/stat-momentum[^>]*>6</);
  });

  it("renders exactly 84 grid cells", () => {
    const html = markup(EVENTS);

    expect(html.match(/data-testid="curation-momentum-cell"/g)).toHaveLength(84);
  });

  it("renders a graceful empty state when there is no activity", () => {
    const html = markup([]);

    expect(html).toContain('data-testid="curation-momentum-empty"');
    expect(html).toContain("No curation activity yet");
    expect(html).not.toContain('data-testid="curation-momentum-cell"');
  });

  it("renders a focusable scrollable region", () => {
    const html = markup(EVENTS);

    expect(html).toMatch(/curation-momentum-scroll[^>]*tabindex="0"/);
    expect(html).toContain("overflow-x:auto");
    expect(html).toContain('role="region"');
  });

  it("keeps the heatmap reachable with a roving tabindex", () => {
    const html = markup(EVENTS);

    // Only the grid cells use a roving tabindex; the scroll region keeps its own.
    expect(html.match(/<g[^>]*tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/<g[^>]*tabindex="-1"/g)).toHaveLength(83);
  });

  it("renders a 5-step legend from Less to More", () => {
    const html = markup(EVENTS);

    expect(html).toContain("Less");
    expect(html).toContain("More");
    expect(html.match(/curation-momentum-legend-swatch/g)).toHaveLength(5);
  });

  it("labels every cell with its date and count", () => {
    const html = markup(EVENTS);

    expect(html).toContain("aria-label=\"" + day(-2).slice(0, 10) + " · 3 actions\"");
  });

  it("surfaces the peak day and the active-day count in the meta line", () => {
    const html = markup(EVENTS);

    expect(html).toContain("Peak day");
    expect(html).toContain(day(-2).slice(0, 10));
    expect(html).toContain("Active days");
  });

  it("switches the whole card to the requested locale", () => {
    expect(markup(EVENTS, "zh-TW")).toContain("策展動能");
    expect(markup(EVENTS, "zh-CN")).toContain("策展动能");
    expect(markup(EVENTS, "ja")).toContain("キュレーションの勢");
    expect(markup(EVENTS, "ko")).toContain("큐레이션 모멘텀");
    expect(markup(EVENTS, "fr-FR")).toContain("Curation Momentum");
  });

  it("groups the cells into 7 weekday rows of 12 weeks", () => {
    const html = markup(EVENTS);

    expect(html.match(/role="row"/g)).toHaveLength(7);
    expect(html.match(/role="gridcell"/g)).toHaveLength(84);
    expect(html).toContain('aria-rowcount="7"');
    expect(html).toContain('aria-colcount="12"');
  });

  it("never injects raw HTML into the document", () => {
    const html = markup(EVENTS);

    expect(html).not.toContain("<script");
    expect(html).not.toContain("dangerouslySetInnerHTML");
  });
});


/* -------------------------------------------------------------------------- */
/* Detail row formatting                                                       */
/* -------------------------------------------------------------------------- */

describe("formatCurationCellDetail", () => {
  it("shows the hint when no day is hovered or focused", () => {
    const copy = getCurationMomentumCopy("en");

    expect(formatCurationCellDetail(null, copy)).toBe(copy.statusHint);
  });

  it("shows the date and count of the active day", () => {
    const copy = getCurationMomentumCopy("en");
    const cell = {
      dateKey: "2026-12-14",
      count: 3,
      level: 4,
      weekIndex: 11,
      dayOfWeek: 1,
    } satisfies HeatmapDayCell;

    expect(formatCurationCellDetail(cell, copy)).toBe("2026-12-14 · 3 actions");
  });

  it("uses the localised wording for each locale", () => {
    const cell = {
      dateKey: "2026-12-14",
      count: 3,
      level: 4,
      weekIndex: 11,
      dayOfWeek: 1,
    } satisfies HeatmapDayCell;

    expect(formatCurationCellDetail(cell, getCurationMomentumCopy("zh-TW"))).toContain("次");
    expect(formatCurationCellDetail(cell, getCurationMomentumCopy("zh-CN"))).toContain("次");
    expect(formatCurationCellDetail(cell, getCurationMomentumCopy("ja"))).toContain("件");
    expect(formatCurationCellDetail(cell, getCurationMomentumCopy("ko"))).toContain("건");
  });
});

/* -------------------------------------------------------------------------- */
/* computeCurationMomentum                                                     */
/* -------------------------------------------------------------------------- */

describe("computeCurationMomentum", () => {
  it("returns an empty 84-day grid for zero events", () => {
    const summary = computeCurationMomentum([], REFERENCE);

    expect(summary.cells).toHaveLength(84);
    expect(summary.totalActions).toBe(0);
    expect(summary.activeDays).toBe(0);
    expect(summary.currentStreakDays).toBe(0);
    expect(summary.longestStreakDays).toBe(0);
    expect(summary.peakDay).toBeNull();
    expect(summary.last7DaysCount).toBe(0);
  });

  it("counts a single-day event on the expected date key", () => {
    const summary = computeCurationMomentum([ev("2026-12-15T09:00:00Z")], REFERENCE);

    const cell = summary.cells.find((c) => c.dateKey === "2026-12-15");
    expect(cell?.count).toBe(1);
    expect(summary.totalActions).toBe(1);
    expect(summary.activeDays).toBe(1);
  });

  it("computes a 5-day consecutive streak", () => {
    const events = [-4, -3, -2, -1, 0].map((offset) => ev(day(offset)));
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.currentStreakDays).toBe(5);
    expect(summary.longestStreakDays).toBe(5);
  });

  it("keeps yesterday's streak alive when today is idle", () => {
    const events = [-5, -4, -3, -2, -1].map((offset) => ev(day(offset)));
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.currentStreakDays).toBe(5);
  });

  it("resets the current streak after two idle days but keeps the longest one", () => {
    const events = [-10, -9, -8, -7, -6].map((offset) => ev(day(offset)));
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.currentStreakDays).toBe(0);
    expect(summary.longestStreakDays).toBe(5);
  });

  it("separates longest streak from current streak", () => {
    const events = [
      ...[-30, -29, -28].map((offset) => ev(day(offset))),
      ...[-2, -1].map((offset) => ev(day(offset))),
    ];
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.longestStreakDays).toBe(3);
    expect(summary.currentStreakDays).toBe(2);
  });

  it("ignores invalid timestamps instead of producing NaN", () => {
    const events = [ev("not-a-date"), ev(""), ev("2026-13-45T00:00:00Z"), ev(day(0))];
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.totalActions).toBe(1);
    expect(summary.cells.every((c) => Number.isFinite(c.count))).toBe(true);
    expect(summary.cells.every((c) => Number.isFinite(c.level))).toBe(true);
  });

  it("ignores future timestamps beyond the reference date", () => {
    const events = [ev(day(0)), ev(day(1)), ev(day(9))];
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.totalActions).toBe(1);
    expect(summary.last7DaysCount).toBe(1);
  });

  it("ignores events older than the 84-day window", () => {
    const summary = computeCurationMomentum([ev(day(-200)), ev(day(-90))], REFERENCE);

    expect(summary.totalActions).toBe(0);
  });

  it("grades levels 0..4 against the period maximum", () => {
    const events = [
      ...[0, 1, 2, 3, 4, 5, 6].map(() => ev(day(-1))),
      ...[0, 1, 2, 3, 4].map(() => ev(day(-2))),
      ...[0, 1, 2].map(() => ev(day(-3))),
      ev(day(-4)),
    ];
    const summary = computeCurationMomentum(events, REFERENCE);

    const byDate = (key: string) => summary.cells.find((c) => c.dateKey === key);
    expect(byDate(day(-4).slice(0, 10))?.count).toBe(1);
    expect(byDate(day(-4).slice(0, 10))?.level).toBe(1);
    expect(byDate(day(-3).slice(0, 10))?.count).toBe(3);
    expect(byDate(day(-3).slice(0, 10))?.level).toBe(2);
    expect(byDate(day(-2).slice(0, 10))?.count).toBe(5);
    expect(byDate(day(-2).slice(0, 10))?.level).toBe(3);
    expect(byDate(day(-1).slice(0, 10))?.count).toBe(7);
    expect(byDate(day(-1).slice(0, 10))?.level).toBe(4);
  });

  it("gives a single quiet active day level 1", () => {
    const summary = computeCurationMomentum([ev(day(-4))], REFERENCE);

    expect(summary.cells.find((c) => c.dateKey === day(-4).slice(0, 10))?.level).toBe(1);
  });

  it("keeps every idle day at level 0", () => {
    const summary = computeCurationMomentum([ev(day(-4)), ev(day(-3))], REFERENCE);

    const idle = summary.cells.filter((c) => c.count === 0);
    expect(idle.length).toBe(82);
    expect(idle.every((c) => c.level === 0)).toBe(true);
  });

  it("is fully deterministic for a custom reference date", () => {
    const events = [ev("2026-12-14T01:00:00Z"), ev("2026-12-14T02:00:00Z")];
    const first = computeCurationMomentum(events, "2026-12-16T00:00:00Z");
    const second = computeCurationMomentum(events, "2026-12-16T00:00:00Z");

    expect(first).toEqual(second);
    expect(first.cells[0].dateKey).toBe("2026-09-27");
    expect(first.cells[83].dateKey).toBe("2026-12-19");
  });

  it("aligns 84 cells into 12 Sunday-started weeks", () => {
    const summary = computeCurationMomentum([], REFERENCE);

    expect(summary.cells).toHaveLength(84);
    const weekKeys = summary.cells.map((c) => c.weekIndex);
    expect(Math.min(...weekKeys)).toBe(0);
    expect(Math.max(...weekKeys)).toBe(11);
    for (let week = 0; week < 12; week += 1) {
      const inWeek = summary.cells.filter((c) => c.weekIndex === week);
      expect(inWeek).toHaveLength(7);
      expect(inWeek.map((c) => c.dayOfWeek)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    }
    expect(summary.cells[0].dateKey.slice(8)).toBe("27");
    expect(new Date(summary.cells[0].dateKey + "T00:00:00Z").getUTCDay()).toBe(0);
  });

  it("reports the peak day and the last-7-day momentum", () => {
    const events = [
      ...[0, 1, 2].map(() => ev(day(-2))),
      ...[0, 1].map(() => ev(day(-1))),
      ev(day(-6)),
    ];
    const summary = computeCurationMomentum(events, REFERENCE);

    expect(summary.peakDay).toEqual({ dateKey: day(-2).slice(0, 10), count: 3 });
    expect(summary.last7DaysCount).toBe(6);
    expect(summary.activeDays).toBe(3);
  });

  it("treats a Date instance reference the same as its ISO string", () => {
    const events = [ev(day(-1)), ev(day(0))];
    const fromString = computeCurationMomentum(events, REFERENCE);
    const fromDate = computeCurationMomentum(events, new Date(REFERENCE));

    expect(fromDate).toEqual(fromString);
  });
});

/* -------------------------------------------------------------------------- */
/* resolveGridFocus                                                            */
/* -------------------------------------------------------------------------- */

describe("resolveGridFocus", () => {
  it("moves one week right and left", () => {
    expect(resolveGridFocus(10, "ArrowRight", 84)).toBe(17);
    expect(resolveGridFocus(17, "ArrowLeft", 84)).toBe(10);
  });

  it("moves one weekday down and up", () => {
    expect(resolveGridFocus(10, "ArrowDown", 84)).toBe(11);
    expect(resolveGridFocus(11, "ArrowUp", 84)).toBe(10);
  });

  it("clamps at the grid edges", () => {
    expect(resolveGridFocus(0, "ArrowLeft", 84)).toBe(0);
    expect(resolveGridFocus(83, "ArrowRight", 84)).toBe(83);
    expect(resolveGridFocus(0, "ArrowUp", 84)).toBe(0);
    expect(resolveGridFocus(83, "ArrowDown", 84)).toBe(83);
  });

  it("ignores unrelated keys", () => {
    expect(resolveGridFocus(12, "Enter", 84)).toBe(12);
  });
});


/* -------------------------------------------------------------------------- */
/* CurationMomentumCard                                                        */
/* -------------------------------------------------------------------------- */

describe.skipIf(!domReady)("CurationMomentumCard", () => {
  const EVENTS: CurationActivityEvent[] = [
    ...[0, 1, 2].map(() => ev(day(-2))),
    ...[0, 1].map(() => ev(day(-1))),
    ev(day(-5)),
  ];

  it("renders the three headline numbers", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    expect(container.querySelector('[data-testid="stat-total"]')?.textContent).toBe("6");
    expect(container.querySelector('[data-testid="stat-momentum"]')?.textContent).toBe("6");
    expect(container.querySelector('[data-testid="stat-streak"]')?.textContent).toContain("2");
  });

  it("renders exactly 84 grid cells", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    expect(cellNodes()).toHaveLength(84);
  });

  it("shows a graceful empty state when there is no activity", () => {
    render(<CurationMomentumCard events={[]} referenceDate={REFERENCE} locale="en" />);

    const empty = container.querySelector('[data-testid="curation-momentum-empty"]');
    expect(empty).toBeTruthy();
    expect(empty?.textContent).toContain("No curation activity yet");
    expect(cellNodes()).toHaveLength(0);
  });

  it("keeps the status bar at a fixed height so the layout never jumps", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const status = container.querySelector('[data-testid="curation-momentum-status"]');
    expect((status as HTMLElement | null)?.style.height).toBe("18px");
  });

  it("updates the detail row when a cell is hovered", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const target = cellNodes().find((c) => c.dataset.datekey === day(-2).slice(0, 10));
    act(() => {
      target?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });

    expect(statusText()).toContain(day(-2).slice(0, 10));
    expect(statusText()).toContain("3");
  });

  it("moves the detail row with ArrowLeft and ArrowRight", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    // Start from a mid-grid week so both directions have room to move.
    const anchor = cellNodes().find((c) => c.dataset.week === "5" && c.dataset.weekday === "2");
    act(() => {
      anchor?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const start = cellNodes().find((c) => c.getAttribute("tabindex") === "0");
    expect(start?.dataset.datekey).toBe(anchor?.dataset.datekey);

    pressKey(start!, "ArrowRight");
    const afterRight = cellNodes().find((c) => c.getAttribute("tabindex") === "0");
    expect(afterRight?.dataset.weekday).toBe(start?.dataset.weekday);
    expect(Number(afterRight?.dataset.week)).toBe(Number(start?.dataset.week) + 1);
    expect(statusText()).toContain(afterRight?.dataset.datekey ?? "");

    pressKey(afterRight!, "ArrowLeft");
    const afterLeft = cellNodes().find((c) => c.getAttribute("tabindex") === "0");
    expect(afterLeft?.dataset.datekey).toBe(start?.dataset.datekey);
    expect(statusText()).toContain(start?.dataset.datekey ?? "");
  });

  it("steps one calendar day at a time without taking focus from the controls", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);
    const buttons = Array.from(container.querySelectorAll("button"));
    const previous = buttons.find((button) => button.textContent === "Previous day")!;
    const next = buttons.find((button) => button.textContent === "Next day")!;
    expect(next.getAttribute("aria-disabled")).toBe("true");

    previous.focus();
    act(() => previous.click());
    expect(statusText()).toContain(day(-1).slice(0, 10));
    expect(document.activeElement).toBe(previous);
    next.focus();
    act(() => next.click());
    expect(statusText()).toContain(day(0).slice(0, 10));
    expect(document.activeElement).toBe(next);
    expect(next.getAttribute("aria-disabled")).toBe("true");
  });

  it("moves the detail row with ArrowUp and ArrowDown", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const cells = cellNodes();
    const start = cells.find((c) => c.getAttribute("tabindex") === "0");

    pressKey(start!, "ArrowDown");
    const afterDown = cellNodes().find((c) => c.getAttribute("tabindex") === "0");
    expect(Number(afterDown?.dataset.weekday)).toBe(Number(start?.dataset.weekday) + 1);
    expect(afterDown?.dataset.week).toBe(start?.dataset.week);

    pressKey(afterDown!, "ArrowUp");
    const afterUp = cellNodes().find((c) => c.getAttribute("tabindex") === "0");
    expect(afterUp?.dataset.datekey).toBe(start?.dataset.datekey);
  });

  it("switches the detail row language with the locale prop", () => {
    const { unmount } = { unmount: () => undefined };
    void unmount;

    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="zh-TW" />);
    const target = cellNodes().find((c) => c.dataset.datekey === day(-2).slice(0, 10));
    act(() => {
      target?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(statusText()).toContain("次");

    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="ja" />);
    const jaTarget = cellNodes().find((c) => c.dataset.datekey === day(-2).slice(0, 10));
    act(() => {
      jaTarget?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(statusText()).toContain("件");
  });

  it("renders the zh-TW, zh-CN, en, ja and ko copy tables", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      const { unmount } = (() => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const localRoot = createRoot(host);
        act(() => {
          localRoot.render(
            <CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale={locale} />,
          );
        });
        return {
          unmount: () => {
            act(() => localRoot.unmount());
            host.remove();
          },
        };
      })();

      const title = host_title();
      expect(title).toBeTruthy();
      unmount();

      function host_title(): string | null {
        const node = document.querySelector('[data-testid="curation-momentum-card"]');
        return node?.getAttribute("aria-label") ?? null;
      }
    }
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveCurationLocale("fr-FR")).toBe("en");
    expect(resolveCurationLocale(undefined)).toBe("en");
    expect(getCurationMomentumCopy("fr-FR").title).toBe(
      getCurationMomentumCopy("en").title,
    );
  });

  it("normalises zh-Hant, zh-Hans, ja-JP and ko-KR", () => {
    expect(resolveCurationLocale("zh-Hant-HK")).toBe("zh-TW");
    expect(resolveCurationLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(resolveCurationLocale("ja-JP")).toBe("ja");
    expect(resolveCurationLocale("ko_KR")).toBe("ko");
    expect(resolveCurationLocale("en-US")).toBe("en");
  });

  it("exposes a focusable scrollable region", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const scroll = container.querySelector('[data-testid="curation-momentum-scroll"]');
    expect(scroll?.getAttribute("tabindex")).toBe("0");
    expect((scroll as HTMLElement | null)?.style.overflowX).toBe("auto");
    expect(scroll?.getAttribute("role")).toBe("region");
  });

  it("keeps the heatmap reachable with a roving tabindex", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const tabbable = cellNodes().filter((c) => c.getAttribute("tabindex") === "0");
    expect(tabbable).toHaveLength(1);
    expect(cellNodes().filter((c) => c.getAttribute("tabindex") === "-1")).toHaveLength(83);
  });

  it("never uses dangerouslySetInnerHTML", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).not.toContain("dangerouslySetInnerHTML");

    const source = readComponentSource();
    expect(source).not.toContain("dangerouslySetInnerHTML");
  });

  it("renders a 5-step legend from Less to More", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const legend = container.querySelector('[data-testid="curation-momentum-legend"]');
    expect(legend?.textContent).toContain("Less");
    expect(legend?.textContent).toContain("More");
    expect(legend?.querySelectorAll('[data-testid="curation-momentum-legend-swatch"]')).toHaveLength(5);
  });

  it("labels every cell with its date and count", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const target = cellNodes().find((c) => c.dataset.datekey === day(-2).slice(0, 10));
    expect(target?.getAttribute("aria-label")).toContain(day(-2).slice(0, 10));
    expect(target?.getAttribute("aria-label")).toContain("3");
  });

  it("surfaces the peak day and the active-day count in the meta line", () => {
    render(<CurationMomentumCard events={EVENTS} referenceDate={REFERENCE} locale="en" />);

    const meta = container.querySelector('[data-testid="curation-momentum-meta"]')?.textContent ?? "";
    expect(meta).toContain("Peak day");
    expect(meta).toContain(day(-2).slice(0, 10));
    expect(meta).toContain("Active days");
  });

  it("accepts a custom className", () => {
    render(
      <CurationMomentumCard
        events={EVENTS}
        referenceDate={REFERENCE}
        locale="en"
        className="my-custom-class"
      />,
    );

    expect(
      container.querySelector('[data-testid="curation-momentum-card"]')?.className,
    ).toContain("my-custom-class");
  });
});
