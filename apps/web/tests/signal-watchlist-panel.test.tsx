// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  SignalWatchlistPanel,
  isValidRepoFullName,
  parseCommaList,
  signalWatchlistCopy,
  toSafeCount,
  type AlertPriority,
  type NewWatchRuleDraft,
  type SignalEventKind,
  type SignalWatchlistPanelProps,
  type SignalWatchRuleView,
  type TriggeredSignalAlertView,
} from "../src/components/SignalWatchlistPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const makeAlert = (
  overrides: Partial<TriggeredSignalAlertView> = {},
): TriggeredSignalAlertView => ({
  alertKey: "alert-1",
  watchId: "watch-1",
  watchName: "Rust 廣播",
  eventId: "event-1",
  kind: "curator_star",
  repoFullName: "acme/one",
  priority: "high",
  headline: "Rust 專案獲得兩位伯樂加星",
  body: "兩位伯樂在同一天給了 acme/one 星標。",
  matchedReasons: ["語言: Rust", "伯樂數 ≥ 2"],
  occurredAt: "2026-12-24T00:00:00Z",
  ...overrides,
});

const makeWatch = (overrides: Partial<SignalWatchRuleView> = {}): SignalWatchRuleView => ({
  id: "watch-1",
  name: "Rust 廣播",
  enabled: true,
  eventKinds: ["curator_star"],
  languages: ["Rust"],
  topics: ["cli"],
  keywords: ["rust"],
  minStars: 10,
  maxStars: 500,
  minCurators: 2,
  permissiveLicenseOnly: true,
  excludeArchived: false,
  priority: "high",
  ...overrides,
});

const renderPanel = (props: Partial<SignalWatchlistPanelProps> = {}) =>
  render(<SignalWatchlistPanel watches={[]} alerts={[]} {...props} />);

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const tabButtons = () => screen.getAllByRole("tab");
const tabButton = (id: "alerts" | "watches") =>
  screen.getByTestId(`signal-watchlist-tab-${id}`);
const filterButton = (id: "all" | AlertPriority) =>
  screen.getByTestId(`signal-watchlist-filter-${id}`);
const alertCards = () => screen.queryAllByTestId("signal-watchlist-alert");
const watchCards = () => screen.queryAllByTestId("signal-watchlist-watch");

const componentSource = () => {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(resolve(here, "../src/components/SignalWatchlistPanel.tsx"), "utf8");
};

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                 */
/* -------------------------------------------------------------------------- */

describe("repo name guard", () => {
  it("accepts a legal owner/repo pair", () => {
    expect(isValidRepoFullName("acme/one")).toBe(true);
    expect(isValidRepoFullName("HowHaoChih/asterism")).toBe(true);
    expect(isValidRepoFullName("acme/my.repo_1")).toBe(true);
  });

  it.each([
    ["acme"],
    ["acme/"],
    ["/one"],
    ["acme/one/two"],
    ["acme/one two"],
    ["ac me/one"],
    ["<script>x</script>"],
    ["https://github.com/acme/one"],
  ])("refuses %s", (value) => {
    expect(isValidRepoFullName(value)).toBe(false);
  });

  it("refuses a traversal in the repository name", () => {
    expect(isValidRepoFullName("acme/..")).toBe(false);
    expect(isValidRepoFullName("acme/a..b")).toBe(false);
  });

  it("refuses a value that is not a string", () => {
    expect(isValidRepoFullName(undefined)).toBe(false);
    expect(isValidRepoFullName(null)).toBe(false);
    expect(isValidRepoFullName(42)).toBe(false);
  });
});

describe("comma list", () => {
  it("trims the entries and drops the empty ones", () => {
    expect(parseCommaList(" Rust , TypeScript ,, ")).toEqual(["Rust", "TypeScript"]);
  });

  it("keeps the first appearance and drops an exact duplicate", () => {
    expect(parseCommaList("Rust, rust, Rust")).toEqual(["Rust", "rust"]);
  });

  it("reads an empty list as no entries", () => {
    expect(parseCommaList("")).toEqual([]);
    expect(parseCommaList("   ")).toEqual([]);
  });
});

describe("count guard", () => {
  it("reads a plain figure", () => {
    expect(toSafeCount("2")).toBe(2);
    expect(toSafeCount(7)).toBe(7);
  });

  it("refuses a negative figure", () => {
    expect(toSafeCount("-3")).toBeNull();
  });

  it("refuses a value that is not a number", () => {
    expect(toSafeCount("abc")).toBeNull();
    expect(toSafeCount(Number.NaN)).toBeNull();
    expect(toSafeCount(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("reads an empty field as no figure at all", () => {
    expect(toSafeCount("")).toBeNull();
    expect(toSafeCount("   ")).toBeNull();
    expect(toSafeCount(null)).toBeNull();
    expect(toSafeCount(undefined)).toBeNull();
  });

  it("rounds a fraction down", () => {
    expect(toSafeCount("2.9")).toBe(2);
  });
});

/* -------------------------------------------------------------------------- */
/* Tabs                                                                         */
/* -------------------------------------------------------------------------- */

describe("tabs", () => {
  it("offers the alerts and the watches tab and starts on the alerts", () => {
    renderPanel();
    expect(tabButtons()).toHaveLength(2);
    expect(tabButton("alerts").getAttribute("aria-selected")).toBe("true");
    expect(tabButton("watches").getAttribute("aria-selected")).toBe("false");
  });

  it("switches to the watches tab on click", () => {
    renderPanel();
    fireEvent.click(tabButton("watches"));
    expect(tabButton("watches").getAttribute("aria-selected")).toBe("true");
    expect(tabButton("alerts").getAttribute("aria-selected")).toBe("false");
  });

  it("moves to the watches tab with ArrowRight", () => {
    renderPanel();
    fireEvent.keyDown(tabButton("alerts"), { key: "ArrowRight" });
    expect(tabButton("watches").getAttribute("aria-selected")).toBe("true");
  });

  it("moves back to the alerts tab with ArrowLeft", () => {
    renderPanel();
    fireEvent.click(tabButton("watches"));
    fireEvent.keyDown(tabButton("watches"), { key: "ArrowLeft" });
    expect(tabButton("alerts").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps from the first tab to the last with ArrowLeft", () => {
    renderPanel();
    fireEvent.keyDown(tabButton("alerts"), { key: "ArrowLeft" });
    expect(tabButton("watches").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps from the last tab to the first with ArrowRight", () => {
    renderPanel();
    fireEvent.click(tabButton("watches"));
    fireEvent.keyDown(tabButton("watches"), { key: "ArrowRight" });
    expect(tabButton("alerts").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home and to the last with End", () => {
    renderPanel();
    fireEvent.click(tabButton("watches"));
    fireEvent.keyDown(tabButton("watches"), { key: "Home" });
    expect(tabButton("alerts").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tabButton("alerts"), { key: "End" });
    expect(tabButton("watches").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps a single tab stop", () => {
    renderPanel();
    expect(tabButtons().map((button) => button.getAttribute("tabindex"))).toEqual(["0", "-1"]);
  });

  it("leaves the tab alone when the key is modified", () => {
    renderPanel();
    fireEvent.keyDown(tabButton("alerts"), { key: "ArrowRight", altKey: true });
    expect(tabButton("alerts").getAttribute("aria-selected")).toBe("true");
  });

  it("names every panel by its tab", () => {
    renderPanel();
    const tab = tabButton("alerts");
    const panel = screen.getByTestId("signal-watchlist-panel-alerts");
    expect(tab.getAttribute("aria-controls")).toBe(panel.getAttribute("id"));
    expect(panel.getAttribute("aria-labelledby")).toBe(tab.getAttribute("id"));
  });

  it("keeps the tab list named", () => {
    renderPanel();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe(
      signalWatchlistCopy("en").tablistLabel,
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Alerts                                                                       */
/* -------------------------------------------------------------------------- */

describe("alerts", () => {
  const ALERTS = [
    makeAlert(),
    makeAlert({
      alertKey: "alert-2",
      kind: "security_advisory",
      repoFullName: "acme/two",
      priority: "medium",
      headline: "acme/two 有資安公告",
    }),
    makeAlert({
      alertKey: "alert-3",
      kind: "release_published",
      repoFullName: "acme/three",
      priority: "low",
      headline: "acme/three 发布了新版本",
    }),
  ];

  it("shows one card per alert", () => {
    renderPanel({ alerts: ALERTS });
    expect(alertCards()).toHaveLength(3);
  });

  it("shows the priority, the watch, the headline and the body", () => {
    renderPanel({ alerts: [ALERTS[0]] });
    const card = alertCards()[0];
    expect(card.getAttribute("data-priority")).toBe("high");
    expect(
      card.querySelector('[data-testid="signal-watchlist-priority-badge"]')?.textContent,
    ).toContain(signalWatchlistCopy("en").priority.high);
    expect(
      card.querySelector('[data-testid="signal-watchlist-alert-watch"]')?.textContent,
    ).toBe("Rust 廣播");
    expect(
      card.querySelector('[data-testid="signal-watchlist-alert-headline"]')?.textContent,
    ).toBe(ALERTS[0].headline);
    expect(card.querySelector('[data-testid="signal-watchlist-alert-body"]')?.textContent).toBe(
      ALERTS[0].body,
    );
  });

  it("shows the matched reasons", () => {
    renderPanel({ alerts: [ALERTS[0]] });
    const reasons = screen.getByTestId("signal-watchlist-alert-reasons");
    expect(reasons.textContent).toContain("語言: Rust");
    expect(reasons.textContent).toContain("伯樂數 ≥ 2");
  });

  it("names the kind of the event in the reader's language", () => {
    renderPanel({ alerts: ALERTS });
    const kinds = screen
      .getAllByTestId("signal-watchlist-alert-kind")
      .map((node) => node.textContent);
    const copy = signalWatchlistCopy("en");
    expect(kinds).toEqual([copy.eventKind.curator_star, copy.eventKind.security_advisory, copy.eventKind.release_published]);
  });

  it("counts the alerts on the four capsules", () => {
    renderPanel({ alerts: ALERTS });
    expect(filterButton("all").getAttribute("data-count")).toBe("3");
    expect(filterButton("high").getAttribute("data-count")).toBe("1");
    expect(filterButton("medium").getAttribute("data-count")).toBe("1");
    expect(filterButton("low").getAttribute("data-count")).toBe("1");
  });

  it("marks the chosen capsule as pressed", () => {
    renderPanel({ alerts: ALERTS });
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(filterButton("high"));
    expect(filterButton("high").getAttribute("aria-pressed")).toBe("true");
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps only the alerts of the chosen priority", () => {
    renderPanel({ alerts: ALERTS });
    fireEvent.click(filterButton("medium"));
    expect(alertCards()).toHaveLength(1);
    expect(alertCards()[0].getAttribute("data-alert-key")).toBe("alert-2");
  });

  it("comes back to every alert with the all capsule", () => {
    renderPanel({ alerts: ALERTS });
    fireEvent.click(filterButton("low"));
    expect(alertCards()).toHaveLength(1);
    fireEvent.click(filterButton("all"));
    expect(alertCards()).toHaveLength(3);
  });

  it("asks the host to acknowledge one alert", () => {
    const onAcknowledgeAlert = vi.fn();
    renderPanel({ alerts: ALERTS, onAcknowledgeAlert });
    fireEvent.click(screen.getAllByTestId("signal-watchlist-acknowledge-one")[1]);
    expect(onAcknowledgeAlert.mock.calls).toEqual([["alert-2"]]);
  });

  it("asks the host to acknowledge every alert", () => {
    const onAcknowledgeAll = vi.fn();
    renderPanel({ alerts: ALERTS, onAcknowledgeAll });
    fireEvent.click(screen.getByTestId("signal-watchlist-acknowledge-all"));
    expect(onAcknowledgeAll).toHaveBeenCalledTimes(1);
  });

  it("disables the acknowledge-all button without any alert", () => {
    renderPanel({ alerts: [] });
    expect((screen.getByTestId("signal-watchlist-acknowledge-all") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows the calm empty state without any alert", () => {
    renderPanel({ alerts: [] });
    expect(screen.getByTestId("signal-watchlist-empty").textContent).toBe(
      signalWatchlistCopy("en").emptyAlerts,
    );
    expect(alertCards()).toHaveLength(0);
  });

  it("shows the empty filter state when the priority holds no alert", () => {
    renderPanel({ alerts: [ALERTS[0]] });
    fireEvent.click(filterButton("low"));
    expect(screen.getByTestId("signal-watchlist-filtered-empty").textContent).toBe(
      signalWatchlistCopy("en").emptyFiltered,
    );
    expect(alertCards()).toHaveLength(0);
  });

  it("opens a legal repository", () => {
    const onInspectRepo = vi.fn();
    renderPanel({ alerts: [ALERTS[0]], onInspectRepo });
    fireEvent.click(screen.getByTestId("signal-watchlist-alert-repo"));
    expect(onInspectRepo.mock.calls).toEqual([["acme/one"]]);
  });

  it("keeps an illegal repository as plain text", () => {
    const onInspectRepo = vi.fn();
    renderPanel({
      alerts: [makeAlert({ repoFullName: "not a repo" })],
      onInspectRepo,
    });
    expect(screen.queryByTestId("signal-watchlist-alert-repo")).toBeNull();
    expect(screen.getByTestId("signal-watchlist-alert-repo-invalid").textContent).toBe("not a repo");
    expect(onInspectRepo).not.toHaveBeenCalled();
  });

  it("shows the digest when the host gives one", () => {
    renderPanel({ alerts: [ALERTS[0]], digestText: "本週有 3 則訊號" });
    expect(screen.getByTestId("signal-watchlist-digest").textContent).toContain("本週有 3 則訊號");
  });

  it("shows no digest without one", () => {
    renderPanel({ alerts: [ALERTS[0]] });
    expect(screen.queryByTestId("signal-watchlist-digest")).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Watch rules                                                                  */
/* -------------------------------------------------------------------------- */

describe("watch rules", () => {
  it("lists every rule", () => {
    renderPanel({ watches: [makeWatch(), makeWatch({ id: "watch-2", name: "資安公告" })] });
    expect(watchCards()).toHaveLength(2);
  });

  it("shows the conditions of a rule as chips", () => {
    renderPanel({ watches: [makeWatch()] });
    const conditions = screen.getByTestId("signal-watchlist-watch-conditions");
    expect(conditions.textContent).toContain("Rust");
    expect(conditions.textContent).toContain("cli");
    expect(conditions.textContent).toContain("2");
    expect(conditions.textContent).toContain("500");
  });

  it("shows the permissive license chip only when the rule asks for it", () => {
    const { unmount } = renderPanel({ watches: [makeWatch()] });
    expect(screen.queryAllByTestId("signal-watchlist-condition-permissive")).toHaveLength(1);
    unmount();
    renderPanel({ watches: [makeWatch({ permissiveLicenseOnly: false })] });
    expect(screen.queryAllByTestId("signal-watchlist-condition-permissive")).toHaveLength(0);
  });

  it("shows the priority of a rule", () => {
    renderPanel({ watches: [makeWatch({ priority: "low" })] });
    expect(
      screen.getByTestId("signal-watchlist-watch-priority").textContent,
    ).toContain(signalWatchlistCopy("en").priority.low);
  });

  it("falls back to the medium priority when the rule has none", () => {
    renderPanel({ watches: [makeWatch({ priority: undefined })] });
    expect(
      screen.getByTestId("signal-watchlist-watch-priority").textContent,
    ).toContain(signalWatchlistCopy("en").priority.medium);
  });

  it("asks the host to toggle a rule", () => {
    const onToggleWatch = vi.fn();
    renderPanel({ watches: [makeWatch({ enabled: true })], onToggleWatch });
    fireEvent.click(screen.getByTestId("signal-watchlist-watch-toggle"));
    expect(onToggleWatch.mock.calls).toEqual([["watch-1", false]]);
  });

  it("asks the host to switch a rule back on", () => {
    const onToggleWatch = vi.fn();
    renderPanel({ watches: [makeWatch({ enabled: false })], onToggleWatch });
    fireEvent.click(screen.getByTestId("signal-watchlist-watch-toggle"));
    expect(onToggleWatch.mock.calls).toEqual([["watch-1", true]]);
  });

  it("asks the host to delete a rule", () => {
    const onDeleteWatch = vi.fn();
    renderPanel({ watches: [makeWatch()], onDeleteWatch });
    fireEvent.click(screen.getByTestId("signal-watchlist-watch-delete"));
    expect(onDeleteWatch.mock.calls).toEqual([["watch-1"]]);
  });

  it("shows the empty state without any rule", () => {
    renderPanel({ watches: [] });
    expect(screen.getByTestId("signal-watchlist-watches-empty").textContent).toBe(
      signalWatchlistCopy("en").emptyWatches,
    );
    expect(watchCards()).toHaveLength(0);
  });

  it("can be clicked without a callback", () => {
    renderPanel({ watches: [makeWatch()] });
    expect(() => fireEvent.click(screen.getByTestId("signal-watchlist-watch-toggle"))).not.toThrow();
    expect(() => fireEvent.click(screen.getByTestId("signal-watchlist-watch-delete"))).not.toThrow();
  });
});

/* -------------------------------------------------------------------------- */
/* New rule form                                                                */
/* -------------------------------------------------------------------------- */

describe("new rule form", () => {
  const nameInput = () => screen.getByTestId("signal-watchlist-form-name") as HTMLInputElement;
  const submitButton = () =>
    screen.getByTestId("signal-watchlist-form-submit") as HTMLButtonElement;

  it("disables the submit while the name is empty", () => {
    renderPanel();
    expect(submitButton().disabled).toBe(true);
  });

  it("enables the submit as soon as the name has a letter", () => {
    renderPanel();
    fireEvent.change(nameInput(), { target: { value: "Rust" } });
    expect(submitButton().disabled).toBe(false);
  });

  it("keeps the submit disabled for a name of blanks", () => {
    renderPanel();
    fireEvent.change(nameInput(), { target: { value: "   " } });
    expect(submitButton().disabled).toBe(true);
  });

  it("sends the draft with the parsed comma lists", () => {
    const onCreateWatch = vi.fn();
    renderPanel({ onCreateWatch });
    fireEvent.change(nameInput(), { target: { value: "Rust 廣播" } });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-languages"), {
      target: { value: "Rust, TypeScript" },
    });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-topics"), {
      target: { value: "cli, , cli" },
    });
    fireEvent.click(submitButton());
    expect(onCreateWatch).toHaveBeenCalledTimes(1);
    const draft = onCreateWatch.mock.calls[0][0] as NewWatchRuleDraft;
    expect(draft.name).toBe("Rust 廣播");
    expect(draft.languages).toEqual(["Rust", "TypeScript"]);
    expect(draft.topics).toEqual(["cli"]);
  });

  it("sends no figure for an empty, a negative or a broken number", () => {
    const onCreateWatch = vi.fn();
    renderPanel({ onCreateWatch });
    fireEvent.change(nameInput(), { target: { value: "Rust" } });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-min-curators"), {
      target: { value: "-3" },
    });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-max-stars"), {
      target: { value: "abc" },
    });
    fireEvent.click(submitButton());
    const draft = onCreateWatch.mock.calls[0][0] as NewWatchRuleDraft;
    expect(draft.minCurators).toBeNull();
    expect(draft.maxStars).toBeNull();
  });

  it("sends the figures of the form", () => {
    const onCreateWatch = vi.fn();
    renderPanel({ onCreateWatch });
    fireEvent.change(nameInput(), { target: { value: "Rust" } });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-min-curators"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-max-stars"), {
      target: { value: "500" },
    });
    fireEvent.click(submitButton());
    const draft = onCreateWatch.mock.calls[0][0] as NewWatchRuleDraft;
    expect(draft.minCurators).toBe(2);
    expect(draft.maxStars).toBe(500);
  });

  it("sends the priority and the license choice", () => {
    const onCreateWatch = vi.fn();
    renderPanel({ onCreateWatch });
    fireEvent.change(nameInput(), { target: { value: "Rust" } });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-priority"), {
      target: { value: "high" },
    });
    fireEvent.click(screen.getByTestId("signal-watchlist-form-permissive"));
    fireEvent.click(submitButton());
    const draft = onCreateWatch.mock.calls[0][0] as NewWatchRuleDraft;
    expect(draft.priority).toBe("high");
    expect(draft.permissiveLicenseOnly).toBe(true);
  });

  it("resets the form after a submission", () => {
    renderPanel({ onCreateWatch: vi.fn() });
    fireEvent.change(nameInput(), { target: { value: "Rust" } });
    fireEvent.change(screen.getByTestId("signal-watchlist-form-languages"), {
      target: { value: "Rust" },
    });
    fireEvent.click(submitButton());
    expect(nameInput().value).toBe("");
    expect((screen.getByTestId("signal-watchlist-form-languages") as HTMLInputElement).value).toBe(
      "",
    );
  });

  it("sends nothing when the name is empty", () => {
    const onCreateWatch = vi.fn();
    renderPanel({ onCreateWatch });
    fireEvent.click(submitButton());
    expect(onCreateWatch).not.toHaveBeenCalled();
  });

  it("labels every field", () => {
    renderPanel();
    const form = screen.getByTestId("signal-watchlist-form");
    const fields = form.querySelectorAll("input, select");
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) {
      const id = field.getAttribute("id");
      expect(id).toBeTruthy();
      const label = form.querySelector(`label[for="${id}"]`);
      expect(label).toBeTruthy();
      expect(label?.textContent?.trim()).not.toBe("");
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                      */
/* -------------------------------------------------------------------------- */

describe("locales", () => {
  it.each(LOCALES)("renders %s", (locale) => {
    const copy = signalWatchlistCopy(locale);
    renderPanel({ locale, watches: [makeWatch()], alerts: [makeAlert()] });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(copy.title);
    expect(tabButton("alerts").textContent).toBe(copy.tabs.alerts);
    expect(tabButton("watches").textContent).toBe(copy.tabs.watches);
    expect(screen.getByTestId("signal-watchlist-alert-headline").textContent).toBe(
      "Rust 專案獲得兩位伯樂加星",
    );
    expect(screen.getByTestId("signal-watchlist-watch-name").textContent).toBe("Rust 廣播");
  });

  it("has its own title in every language", () => {
    expect(new Set(LOCALES.map((locale) => signalWatchlistCopy(locale).title)).size).toBe(
      LOCALES.length,
    );
  });

  it("has its own tab labels in every language", () => {
    const titles = LOCALES.map((locale) => signalWatchlistCopy(locale).tabs.alerts);
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("falls back to English for anything unknown", () => {
    for (const locale of [undefined, "", "fr", "constructor", "__proto__"]) {
      expect(signalWatchlistCopy(locale)).toBe(signalWatchlistCopy("en"));
    }
  });

  it("names every kind of event in every language", () => {
    const kinds: readonly SignalEventKind[] = [
      "curator_star",
      "release_published",
      "security_advisory",
      "repo_milestone",
    ];
    for (const locale of LOCALES) {
      const copy = signalWatchlistCopy(locale);
      for (const kind of kinds) {
        expect(copy.eventKind[kind]).toBeTruthy();
      }
    }
  });

  it("names the priority capsules in the reader's language", () => {
    renderPanel({ locale: "ja", alerts: [makeAlert()] });
    const copy = signalWatchlistCopy("ja");
    expect(filterButton("high").textContent).toContain(copy.filters.high);
    expect(filterButton("all").textContent).toContain(copy.filters.all);
  });
});

/* -------------------------------------------------------------------------- */
/* Safety and accessibility                                                     */
/* -------------------------------------------------------------------------- */

describe("safety and accessibility", () => {
  const HOSTILE = '<img src=x onerror="alert(1)">';

  it("never sets raw HTML", () => {
    expect(componentSource()).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });

  it("shows a hostile repository name as text", () => {
    const onInspectRepo = vi.fn();
    const { container } = renderPanel({
      alerts: [makeAlert({ repoFullName: HOSTILE })],
      onInspectRepo,
    });
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
    expect(onInspectRepo).not.toHaveBeenCalled();
  });

  it("shows a hostile headline and body as text", () => {
    const { container } = renderPanel({
      alerts: [makeAlert({ headline: HOSTILE, body: HOSTILE })],
    });
    expect(container.querySelector("img, script")).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
  });

  it("gives every button a type and a name that holds its visible text", () => {
    renderPanel({ watches: [makeWatch()], alerts: [makeAlert()] });
    const panel = screen.getByTestId("signal-watchlist-panel");
    const buttons = [...panel.querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(["button", "submit"]).toContain(button.getAttribute("type"));
      const visible = button.textContent?.trim() ?? "";
      expect(visible).not.toBe("");
      const label = button.getAttribute("aria-label");
      if (label !== null) {
        // WCAG 2.5.3 — the accessible name keeps the visible text.
        expect(label).toContain(visible);
      }
    }
  });

  it("keeps the visible text inside every aria-label", () => {
    renderPanel({ watches: [makeWatch()], alerts: [makeAlert()] });
    const panel = screen.getByTestId("signal-watchlist-panel");
    const labelled = [...panel.querySelectorAll("button[aria-label]")];
    expect(labelled.length).toBeGreaterThan(0);
    for (const button of labelled) {
      expect(button.getAttribute("aria-label")).toContain(button.textContent?.trim() ?? "");
    }
  });

  it("names the delete button after its rule", () => {
    renderPanel({ watches: [makeWatch({ name: "資安公告" })] });
    expect(
      screen.getByTestId("signal-watchlist-watch-delete").getAttribute("aria-label"),
    ).toBe(`${signalWatchlistCopy("en").delete} 資安公告`);
  });

  it("states the state of a rule as a switch", () => {
    renderPanel({ watches: [makeWatch({ enabled: true })] });
    const toggle = screen.getByTestId("signal-watchlist-watch-toggle");
    expect(toggle.getAttribute("role")).toBe("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("keeps every colour in a theme token", () => {
    const source = componentSource();
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/rgba?\(/);
    expect(source).not.toMatch(/hsla?\(/);
  });

  it("wraps instead of overflowing a narrow screen", () => {
    const { container } = renderPanel({
      watches: [makeWatch()],
      alerts: [makeAlert({ repoFullName: "a-very-long-owner-name/an-extremely-long-repository-name" })],
    });
    const section = container.querySelector('[data-testid="signal-watchlist-panel"]');
    expect(section?.className).toContain("min-w-0");
    expect(section?.querySelectorAll(".flex-wrap").length).toBeGreaterThan(0);
  });
});
