// @vitest-environment happy-dom
/** The reading log of the queue, the storage behind it and what the focus timer writes to it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  READING_SESSION_LOG_LIMIT,
  SUPPORTED_LOCALES,
  finishFocusTimer,
  pauseFocusTimer,
  readingSessionLogLabels,
  resetFocusTimerPhase,
  resumeFocusTimer,
  skipFocusTimerPhase,
  startFocusTimer,
  type ReadingSessionInput,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READING_SESSION_LOG_STRINGS, ReadingSessionLog } from "../src/components/ReadingSessionLog";
import { beginFocusTimer, clearFocusTimer, getFocusTimerSession, updateFocusTimer } from "../src/store/focusTimer";
import {
  MAX_READING_SESSION_LOG_CHARS,
  READING_SESSION_STORAGE_KEY,
  getReadingSessionLog,
  recordReadingSession,
} from "../src/store/readingSessionLog";

const MIN = 60_000;
/** Local noon on a Thursday, so that the calendar day is the 24th in every time zone. */
const NOW = new Date(2026, 11, 24, 12);
const offsetOf = (date: Date) => -date.getTimezoneOffset() + 0;
/** A session at nine in the morning, `daysAgo` days ago. */
const session = (daysAgo: number, minutes = 25, patch: Partial<ReadingSessionInput> = {}): ReadingSessionInput => {
  const start = new Date(2026, 11, 24 - daysAgo, 9);
  return {
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + minutes * MIN).toISOString(),
    mode: "focus",
    utcOffsetMinutes: offsetOf(start),
    ...patch,
  };
};
const save = (sessions: unknown) =>
  localStorage.setItem(READING_SESSION_STORAGE_KEY, JSON.stringify({ version: 1, sessions }));
const stored = () => JSON.parse(localStorage.getItem(READING_SESSION_STORAGE_KEY) ?? "null");

/** Makes the browser refuse one of the storage methods, as with a full quota. */
const refuseStorage = (method: "getItem" | "setItem") => {
  const real = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => real.getItem(key),
    setItem: (key: string, value: string) => real.setItem(key, value),
    [method]: () => {
      throw new DOMException("refused", "QuotaExceededError");
    },
  });
};

const SESSIONS = [
  session(0, 25, { repos: ["acme/secret-plan", "acme/two"], plannedMinutes: 30, notesCount: 2 }),
  session(1, 65),
  session(2, 10, { mode: "break" }),
  session(9, 40),
];

let copied: string[];
let files: { name: string; blob: Blob }[];
beforeEach(() => {
  // A log that could not be saved stays in memory. Reading a changed key drops it.
  localStorage.setItem(READING_SESSION_STORAGE_KEY, "null");
  getReadingSessionLog();
  localStorage.clear();
  vi.useFakeTimers({ now: NOW });
  copied = [];
  files = [];
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
    writeText: async (text: string) => void copied.push(text),
  } as unknown as Clipboard);
  let last: Blob;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    last = blob as Blob;
    return "blob:test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    files.push({ name: this.download, blob: last });
  });
});
afterEach(() => {
  cleanup();
  clearFocusTimer();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const toggle = () => screen.getByTestId("reading-log-toggle");
const stat = (key: string) =>
  [...document.querySelectorAll(`[data-stat="${key}"] dd`)].map((el) => el.textContent);
function open(locale = "en") {
  const view = render(<ReadingSessionLog locale={locale} />);
  fireEvent.click(toggle());
  return view;
}

describe("the section", () => {
  it("is folded, and says the time of the last week before it is opened", () => {
    save(SESSIONS);
    render(<ReadingSessionLog locale="en" />);
    expect(toggle().textContent).toBe("Reading log Last 7 days · 1 h 30 min");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    const panel = document.getElementById(toggle().getAttribute("aria-controls")!)!;
    expect(panel.hidden).toBe(true);
    expect(panel.childElementCount).toBe(0);
    fireEvent.click(toggle());
    expect(panel.hidden).toBe(false);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("region", { name: "Reading log" })).toBeTruthy();
  });

  it("shows what the sessions add up to", () => {
    save(SESSIONS);
    open();
    expect(stat("focus")).toEqual(["2 h 10 min", "3 sessions"]);
    expect(stat("average")).toEqual(["43 min", "Longest session 1 h 5 min"]);
    expect(stat("streak")).toEqual(["2 days", "Longest streak 2 days"]);
    expect(stat("ratio")).toEqual(["13 : 1", "10 min of breaks"]);
    expect(stat("best-day")).toEqual(["1 h 5 min", "Dec 23"]);
    expect(stat("best-week")).toEqual(["1 h 30 min", "Dec 21 – Dec 27"]);
  });

  it("writes the number next to each of the seven bars", () => {
    save(SESSIONS);
    open();
    const days = within(screen.getByRole("list", { name: "Last 7 days" })).getAllByRole("listitem");
    expect(days.map((el) => el.dataset.day!.slice(8))).toEqual(["18", "19", "20", "21", "22", "23", "24"]);
    expect(days.at(-1)!.textContent).toBe("24 Thu  25 min");
    const widths = days.map((el) => el.querySelector<HTMLElement>("[data-bar]")!.style.width);
    expect(widths.slice(0, 6)).toEqual(["0%", "0%", "0%", "0%", "0%", "100%"]);
    expect(parseFloat(widths[6]!)).toBeCloseTo((25 / 65) * 100, 1);
    expect(days.at(-1)!.querySelector("[data-bar]")!.closest("[aria-hidden]")).toBeTruthy();
  });

  it("lists the last sessions with plan, notes and projects", () => {
    save([...SESSIONS, ...Array.from({ length: 6 }, (_, i) => session(20 + i))]);
    open();
    const rows = screen.getAllByTestId("reading-log-session").map((el) => el.textContent);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe("Dec 24 09:00 25 min planned 30 min · 2 notesacme/secret-plan, acme/two");
    expect(rows[1]).toBe("Dec 23 09:00 1 h 5 min ");
  });

  it("explains how to start when there is nothing yet", () => {
    open();
    expect(toggle().textContent).toBe("Reading log Nothing logged yet");
    expect(screen.getByTestId("reading-log-empty").textContent).toContain("No focus sessions yet.");
    expect(screen.queryByTestId("reading-log-stats")).toBeNull();
    expect(screen.queryByTestId("reading-log-copy")).toBeNull();
  });

  it("copies and downloads the summary without project names and times", async () => {
    save(SESSIONS);
    open();
    await act(async () => void fireEvent.click(screen.getByTestId("reading-log-copy")));
    expect(screen.getByTestId("reading-log-status").textContent).toBe("Summary copied, without project names.");
    expect(copied[0]).toContain("## Reading log (2026-12-24)");
    expect(copied[0]).toContain("planned 30 min, 2 projects, 2 notes");
    expect(copied[0]).not.toMatch(/acme|secret|09:00/);

    fireEvent.click(screen.getByTestId("reading-log-download"));
    expect(screen.getByTestId("reading-log-status").textContent).toBe("Summary downloaded, without project names.");
    expect(files[0]!.name).toBe("asterism-reading-log-2026-12-24.md");
    expect(files[0]!.name).toMatch(/^[a-z0-9.-]+$/);
    expect(await files[0]!.blob.text()).toBe(copied[0]);
  });

  it("points to the download when the clipboard is blocked", async () => {
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as never);
    save(SESSIONS);
    open();
    await act(async () => void fireEvent.click(screen.getByTestId("reading-log-copy")));
    expect(screen.getByTestId("reading-log-status").textContent).toBe("Could not copy. Download it instead.");
  });

  it("follows a change in another window", () => {
    open();
    save(SESSIONS);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "asterism:something-else" })));
    expect(screen.getByTestId("reading-log-empty")).toBeTruthy();
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: READING_SESSION_STORAGE_KEY })));
    expect(stat("focus")[1]).toBe("3 sessions");
    localStorage.clear();
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: null })));
    expect(screen.getByTestId("reading-log-empty")).toBeTruthy();
  });

  it.each(SUPPORTED_LOCALES)("speaks %s", (locale) => {
    save(SESSIONS);
    open(locale);
    const section = screen.getByTestId("reading-log");
    expect(section.lang).toBe(locale);
    expect(section.textContent).toContain(readingSessionLogLabels(locale).title);
    expect(section.textContent).toContain(READING_SESSION_LOG_STRINGS[locale].privacy);
    expect(section.textContent).not.toMatch(/undefined|NaN|Invalid/);
  });

  it("has the same words in every language, and English for an unknown one", () => {
    const keys = Object.keys(READING_SESSION_LOG_STRINGS.en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(READING_SESSION_LOG_STRINGS[locale]).sort()).toEqual(keys);
    }
    render(<ReadingSessionLog locale="fr" />);
    expect(screen.getByTestId("reading-log").lang).toBe("en");
  });

  it("uses color tokens and no raw HTML", () => {
    const source = readFileSync(join(import.meta.dirname, "../src/components/ReadingSessionLog.tsx"), "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|#[0-9a-f]{3,8}\b|rgba?\(|hsl/i);
  });
});

describe("the storage", () => {
  it.each(["{", "null", "[]", '"text"', '{"sessions":5}', '{"sessions":[null,{},{"mode":"focus"}]}'])(
    "reads %s as an empty log",
    (text) => {
      localStorage.setItem(READING_SESSION_STORAGE_KEY, text);
      expect(getReadingSessionLog()).toEqual({ sessions: [], saved: true });
    },
  );

  it("keeps the good records of a damaged log", () => {
    save([null, session(1), { ...session(2), endedAt: "soon" }, session(0)]);
    expect(getReadingSessionLog().sessions).toHaveLength(2);
  });

  it("returns the same snapshot until something changes", () => {
    save(SESSIONS);
    expect(getReadingSessionLog()).toBe(getReadingSessionLog());
  });

  it("ignores a session that is too short, damaged or known", () => {
    recordReadingSession(session(1));
    const before = localStorage.getItem(READING_SESSION_STORAGE_KEY);
    recordReadingSession(session(1));
    recordReadingSession(session(0, 0.5));
    recordReadingSession({ ...session(0), startedAt: "x" });
    expect(localStorage.getItem(READING_SESSION_STORAGE_KEY)).toBe(before);
  });

  it("is limited in number and size, and drops the oldest sessions", () => {
    const at = (i: number) => {
      const start = Date.UTC(2026, 0, 1) + i * 60 * MIN;
      return { startedAt: new Date(start).toISOString(), endedAt: new Date(start + 25 * MIN).toISOString(), mode: "focus" };
    };
    save(Array.from({ length: READING_SESSION_LOG_LIMIT }, (_, i) => at(i)));
    recordReadingSession(session(0));
    expect(stored().sessions).toHaveLength(READING_SESSION_LOG_LIMIT);
    expect(stored().sessions.at(-1).startedAt).toBe(new Date(at(1).startedAt).toISOString());

    const repos = Array.from({ length: 8 }, (_, i) => `acme/${i}${"x".repeat(98)}`);
    save(Array.from({ length: READING_SESSION_LOG_LIMIT }, (_, i) => ({ ...at(i), repos })));
    recordReadingSession(session(1));
    const text = localStorage.getItem(READING_SESSION_STORAGE_KEY)!;
    expect(text.length).toBeLessThan(MAX_READING_SESSION_LOG_CHARS + 100);
    expect(stored().sessions.length).toBeGreaterThan(400);
    expect(stored().sessions[0].startedAt).toBe(session(1).startedAt);
  });

  it("keeps the session in memory when the browser refuses to save, and says so", () => {
    refuseStorage("setItem");
    open();
    act(() => recordReadingSession(session(1)));
    expect(stat("focus")[1]).toBe("1 session");
    expect(screen.getByRole("alert").textContent).toContain("could not save");
    // The next change that can be saved takes the first one with it.
    vi.unstubAllGlobals();
    act(() => recordReadingSession(session(0)));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(stored().sessions).toHaveLength(2);
  });

  it("does not throw when the storage cannot be read", () => {
    save(SESSIONS);
    refuseStorage("getItem");
    open();
    expect(screen.getByTestId("reading-log-empty")).toBeTruthy();
  });
});

describe("what the focus timer logs", () => {
  const PLAN = {
    plannedMinutes: 50,
    agenda: [
      { fullName: "acme/one", endOffsetMinutes: 10 },
      { fullName: "acme/two", endOffsetMinutes: 25 },
      { fullName: "acme/three", endOffsetMinutes: 50 },
    ],
  };
  const pass = (minutes: number) => void vi.advanceTimersByTime(minutes * MIN);
  const log = () => getReadingSessionLog().sessions;
  const clock = (iso: string) => (Date.parse(iso) - NOW.getTime()) / MIN;

  it("adds a finished block with its projects, then the break, then the next block", () => {
    beginFocusTimer(PLAN);
    pass(24);
    expect(log()).toEqual([]);
    pass(1);
    expect(log()).toHaveLength(1);
    expect(log()[0]).toMatchObject({
      mode: "focus",
      activeMinutes: 25,
      plannedMinutes: 25,
      repos: ["acme/one", "acme/two"],
      notesCount: 0,
      utcOffsetMinutes: offsetOf(NOW),
    });
    // Time between two phases belongs to neither.
    pass(10);
    updateFocusTimer(startFocusTimer);
    pass(5);
    expect(log()[0]).toMatchObject({ mode: "break", activeMinutes: 5, repos: [] });
    expect([log()[0]!.startedAt, log()[0]!.endedAt].map(clock)).toEqual([35, 40]);
    updateFocusTimer(startFocusTimer);
    pass(25);
    expect(log()).toHaveLength(3);
    expect(log()[0]!.repos).toEqual(["acme/three"]);
    expect(getFocusTimerSession()!.timer.status).toBe("finished");
  });

  it("does not count a pause, neither within the block nor before an early finish", () => {
    beginFocusTimer(PLAN);
    pass(5);
    updateFocusTimer(pauseFocusTimer);
    pass(30);
    updateFocusTimer(resumeFocusTimer);
    pass(3);
    updateFocusTimer(pauseFocusTimer);
    pass(60);
    updateFocusTimer(finishFocusTimer);
    expect(log()).toHaveLength(1);
    expect(log()[0]).toMatchObject({ activeMinutes: 8, plannedMinutes: 25, repos: ["acme/one"] });
    expect([log()[0]!.startedAt, log()[0]!.endedAt].map(clock)).toEqual([0, 38]);
  });

  it("logs a skipped block that was read for a while, and none that was not", () => {
    beginFocusTimer(PLAN);
    pass(12);
    updateFocusTimer(skipFocusTimerPhase);
    updateFocusTimer(skipFocusTimerPhase);
    updateFocusTimer(startFocusTimer);
    pass(0.5);
    updateFocusTimer(finishFocusTimer);
    expect(log().map((s) => s.activeMinutes)).toEqual([12]);
  });

  it("starts the time again after a reset", () => {
    beginFocusTimer(PLAN);
    pass(20);
    updateFocusTimer(resetFocusTimerPhase);
    pass(5);
    updateFocusTimer(startFocusTimer);
    pass(25);
    expect(log()).toHaveLength(1);
    expect([log()[0]!.startedAt, log()[0]!.endedAt].map(clock)).toEqual([25, 50]);
  });

  it("ends the block on time when the computer slept through its end", () => {
    beginFocusTimer(PLAN);
    pass(5);
    vi.setSystemTime(NOW.getTime() + 3 * 60 * MIN);
    pass(1);
    expect(log()[0]!.activeMinutes).toBe(25);
    expect(clock(log()[0]!.endedAt)).toBeCloseTo(25, 1);
  });

  it("survives a clock that is set back", () => {
    beginFocusTimer(PLAN);
    pass(10);
    vi.setSystemTime(NOW.getTime() - 60 * MIN);
    pass(26);
    expect(log()).toHaveLength(1);
    expect(log()[0]!.activeMinutes).toBe(25);
  });

  it("runs on when the log cannot be saved", () => {
    refuseStorage("setItem");
    beginFocusTimer(PLAN);
    pass(25);
    expect(getFocusTimerSession()!.timer).toMatchObject({ status: "ready", history: [{ outcome: "completed" }] });
    expect(getReadingSessionLog()).toMatchObject({ saved: false, sessions: [{ activeMinutes: 25 }] });
  });

  it("updates an open section", () => {
    open();
    beginFocusTimer(PLAN);
    act(() => pass(25));
    expect(stat("focus")).toEqual(["25 min", "1 session"]);
  });
});
