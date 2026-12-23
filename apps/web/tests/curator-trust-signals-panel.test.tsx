// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  CURATOR_TRUST_SIGNALS_COPY,
  CuratorTrustSignalsPanel,
  clampScore,
  compareCuratorProfiles,
  curatorTrustSignalsCopy,
  formatCount,
  formatOverlap,
  formatScore,
  isSafeCuratorLogin,
  sanitizeCuratorLogin,
  type CuratorSignalProfileView,
  type CuratorTrustSignalsPanelProps,
  type EchoChamberPairView,
  type ObservatorySignalNetworkReportView,
} from "../src/components/CuratorTrustSignalsPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const DASH = "\u2014";

const profile = (
  over: Partial<CuratorSignalProfileView> = {},
): CuratorSignalProfileView => ({
  login: "ada",
  totalStars: 120,
  uniqueDiscoveries: 30,
  earlyGemHits: 12,
  originalityScore: 80,
  topicBreadthScore: 55,
  cadence: "active",
  archetype: "pioneer",
  topLanguages: ["TypeScript"],
  topTopics: ["llm"],
  overlapPeers: [],
  lastStarredAt: "2026-01-05T00:00:00.000Z",
  ...over,
});

const PIONEER = profile({
  login: "ada",
  archetype: "pioneer",
  originalityScore: 92,
  topicBreadthScore: 40,
  earlyGemHits: 20,
  topLanguages: ["Rust", "TypeScript"],
  topTopics: ["llm", "rag"],
});

const SPECIALIST = profile({
  login: "bob",
  archetype: "specialist",
  originalityScore: 71,
  topicBreadthScore: 30,
  earlyGemHits: 18,
  cadence: "steady",
  topTopics: ["postgres"],
});

const BROADCASTER = profile({
  login: "cyd",
  archetype: "broadcaster",
  originalityScore: 64,
  topicBreadthScore: 88,
  earlyGemHits: 9,
  topLanguages: ["Go", "Python"],
  topTopics: ["infra", "wasm"],
});

const QUIET = profile({
  login: "dee",
  archetype: "quiet",
  originalityScore: 40,
  topicBreadthScore: 22,
  earlyGemHits: 3,
  cadence: "dormant",
  topLanguages: [],
  topTopics: [],
});

const ECHO_HEAVY = profile({
  login: "eve",
  archetype: "echo_heavy",
  originalityScore: 22,
  topicBreadthScore: 18,
  earlyGemHits: 1,
  cadence: "quiet",
});

const PAIR: EchoChamberPairView = {
  curatorA: "dee",
  curatorB: "eve",
  sharedRepos: 9,
  jaccard: 0.62,
  sampleSharedRepos: [
    "acme/one",
    "acme/two",
    "acme/three",
    "acme/four",
    "acme/five",
    "acme/six",
  ],
};

const REPORT: ObservatorySignalNetworkReportView = {
  curatorCount: 5,
  uniqueRepoCount: 137,
  networkDiversityScore: 74,
  profiles: [PIONEER, SPECIALIST, BROADCASTER, QUIET, ECHO_HEAVY],
  echoChamberPairs: [PAIR],
  quietCurators: ["dee", "eve"],
  summaryText: "Two curators repeat each other.",
};

function renderPanel(props: Partial<CuratorTrustSignalsPanelProps> = {}) {
  return render(<CuratorTrustSignalsPanel report={REPORT} locale="en" {...props} />);
}

const panel = () => screen.getByTestId("curator-trust-signals-panel");
const rows = () => screen.getAllByTestId("curator-row");
const logins = () =>
  rows().map((row) => row.getAttribute("data-login"));

/* ========================================================================== */
/* Numbers                                                                    */
/* ========================================================================== */

describe("curator signal figures", () => {
  it("clamps a score into 0..100", () => {
    expect(formatScore(88)).toBe("88");
    expect(formatScore(140)).toBe("100");
    expect(formatScore(-5)).toBe("0");
    expect(formatScore(0)).toBe("0");
    expect(formatScore(100)).toBe("100");
  });

  it("never writes NaN into a score", () => {
    expect(formatScore(Number.NaN)).toBe(DASH);
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe(DASH);
    expect(formatScore(Number.NEGATIVE_INFINITY)).toBe(DASH);
  });

  it("clamps a score for the progress bar", () => {
    expect(clampScore(74)).toBe(74);
    expect(clampScore(140)).toBe(100);
    expect(clampScore(-20)).toBe(0);
    expect(clampScore(Number.NaN)).toBe(0);
  });

  it("formats a count", () => {
    expect(formatCount(5)).toBe("5");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(Number.NaN)).toBe(DASH);
  });

  it("clamps an overlap into 0..100%", () => {
    expect(formatOverlap(0.62)).toBe("62%");
    expect(formatOverlap(1.5)).toBe("100%");
    expect(formatOverlap(-0.4)).toBe("0%");
    expect(formatOverlap(0)).toBe("0%");
    expect(formatOverlap(1)).toBe("100%");
  });

  it("never writes NaN into an overlap", () => {
    expect(formatOverlap(Number.NaN)).toBe(DASH);
    expect(formatOverlap(Number.POSITIVE_INFINITY)).toBe(DASH);
  });

  it("keeps only plain GitHub handles", () => {
    expect(isSafeCuratorLogin("ada")).toBe(true);
    expect(isSafeCuratorLogin("ada-lovelace")).toBe(true);
    expect(isSafeCuratorLogin("Ada99")).toBe(true);
    expect(isSafeCuratorLogin("-ada")).toBe(false);
    expect(isSafeCuratorLogin("ada-")).toBe(false);
    expect(isSafeCuratorLogin("a".repeat(40))).toBe(false);
    expect(isSafeCuratorLogin("<img>")).toBe(false);
    expect(isSafeCuratorLogin("")).toBe(false);
    expect(isSafeCuratorLogin(undefined)).toBe(false);
  });

  it("strips every character a handle cannot hold", () => {
    expect(sanitizeCuratorLogin("ada lovelace")).toBe("adalovelace");
    expect(sanitizeCuratorLogin("<img src=x>")).toBe("imgsrcx");
    expect(sanitizeCuratorLogin(undefined)).toBe("");
    expect(sanitizeCuratorLogin("a".repeat(60)).length).toBe(39);
  });

  it("sorts the highest score first", () => {
    const sorted = [QUIET, PIONEER].sort((a, b) => compareCuratorProfiles(a, b, "originality"));
    expect(sorted.map((p) => p.login)).toEqual(["ada", "dee"]);
  });

  it("breaks a tie with the login", () => {
    const a = profile({ login: "aaa", originalityScore: 50 });
    const b = profile({ login: "bbb", originalityScore: 50 });
    const sorted = [b, a].sort((x, y) => compareCuratorProfiles(x, y, "originality"));
    expect(sorted.map((p) => p.login)).toEqual(["aaa", "bbb"]);
  });

  it("puts a broken score last instead of throwing it away", () => {
    const broken = profile({ login: "broken", originalityScore: Number.NaN });
    const sorted = [broken, PIONEER].sort((a, b) =>
      compareCuratorProfiles(a, b, "originality"),
    );
    expect(sorted[0].login).toBe("ada");
  });

  it("falls back to English for an unknown locale", () => {
    expect(curatorTrustSignalsCopy("xx-XX")).toBe(CURATOR_TRUST_SIGNALS_COPY.en);
    expect(curatorTrustSignalsCopy(undefined)).toBe(CURATOR_TRUST_SIGNALS_COPY.en);
    expect(curatorTrustSignalsCopy("")).toBe(CURATOR_TRUST_SIGNALS_COPY.en);
  });
});

/* ========================================================================== */
/* Overview                                                                   */
/* ========================================================================== */

describe("the following network overview", () => {
  it("gives the panel an accessible name", () => {
    renderPanel();
    const heading = screen.getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(panel());
  });

  it("shows the network diversity score", () => {
    renderPanel();
    expect(screen.getByTestId("network-diversity-value").textContent).toBe("74");
  });

  it("shows the diversity score as a progress bar", () => {
    renderPanel();
    const bar = screen.getByTestId("network-diversity-bar");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("74");
  });

  it("clamps a diversity score above the range", () => {
    renderPanel({ report: { ...REPORT, networkDiversityScore: 140 } });
    expect(screen.getByTestId("network-diversity-bar").getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getByTestId("network-diversity-value").textContent).toBe("100");
  });

  it("clamps a diversity score below the range", () => {
    renderPanel({ report: { ...REPORT, networkDiversityScore: -12 } });
    expect(screen.getByTestId("network-diversity-bar").getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByTestId("network-diversity-value").textContent).toBe("0");
  });

  it("never lets a broken diversity score reach the screen", () => {
    renderPanel({ report: { ...REPORT, networkDiversityScore: Number.NaN } });
    expect(screen.getByTestId("network-diversity-value").textContent).toBe(DASH);
    expect(screen.getByTestId("network-diversity-bar").getAttribute("aria-valuenow")).toBe("0");
    expect(panel().textContent).not.toMatch(/NaN|Infinity/);
  });

  it("shows how many curators are followed", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-curators-value").textContent).toBe("5");
  });

  it("shows how many unique projects were found", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-repos-value").textContent).toBe("137");
  });

  it("shows how many echo chamber pairs were found", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-echo-value").textContent).toBe("1");
  });

  it("shows how many curators fell quiet", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-quiet-value").textContent).toBe("2");
  });

  it("never lets a broken count reach the screen", () => {
    renderPanel({
      report: { ...REPORT, curatorCount: Number.NaN, uniqueRepoCount: Number.NaN },
    });
    expect(screen.getByTestId("kpi-curators-value").textContent).toBe(DASH);
    expect(screen.getByTestId("kpi-repos-value").textContent).toBe(DASH);
    expect(panel().textContent).not.toMatch(/NaN/);
  });

  it("shows the summary of the report", () => {
    renderPanel();
    expect(screen.getByTestId("curator-trust-signals-summary").textContent).toContain(
      "Two curators repeat each other.",
    );
  });

  it("leaves the summary out when there is none", () => {
    const { summaryText: _ignored, ...report } = REPORT;
    renderPanel({ report: report as ObservatorySignalNetworkReportView });
    expect(screen.queryByTestId("curator-trust-signals-summary")).toBeNull();
  });
});

/* ========================================================================== */
/* Tabs                                                                       */
/* ========================================================================== */

describe("the two views", () => {
  it("shows a tab list with two tabs", () => {
    renderPanel();
    const tablist = screen.getByTestId("curator-trust-signals-tablist");
    expect(tablist.getAttribute("role")).toBe("tablist");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });

  it("starts on the leaderboard", () => {
    renderPanel();
    expect(screen.getByTestId("tab-leaderboard").getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByTestId("curator-trust-signals-panel-leaderboard").hasAttribute("hidden"),
    ).toBe(false);
    expect(
      screen.getByTestId("curator-trust-signals-panel-echo").hasAttribute("hidden"),
    ).toBe(true);
  });

  it("switches to the echo chambers when the tab is clicked", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getByTestId("tab-echo").getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByTestId("curator-trust-signals-panel-echo").hasAttribute("hidden"),
    ).toBe(false);
    expect(
      screen.getByTestId("curator-trust-signals-panel-leaderboard").hasAttribute("hidden"),
    ).toBe(true);
  });

  it("switches back to the leaderboard", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    fireEvent.click(screen.getByTestId("tab-leaderboard"));
    expect(screen.getByTestId("tab-leaderboard").getAttribute("aria-selected")).toBe("true");
  });

  it("moves to the next tab with the right arrow", () => {
    renderPanel();
    fireEvent.keyDown(screen.getByTestId("tab-leaderboard"), { key: "ArrowRight" });
    expect(screen.getByTestId("tab-echo").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around to the first tab with the left arrow", () => {
    renderPanel();
    fireEvent.keyDown(screen.getByTestId("tab-echo"), { key: "ArrowLeft" });
    expect(screen.getByTestId("tab-leaderboard").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around to the last tab with the right arrow", () => {
    renderPanel();
    fireEvent.keyDown(screen.getByTestId("tab-leaderboard"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByTestId("tab-echo"), { key: "ArrowRight" });
    expect(screen.getByTestId("tab-leaderboard").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    fireEvent.keyDown(screen.getByTestId("tab-echo"), { key: "Home" });
    expect(screen.getByTestId("tab-leaderboard").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last tab with End", () => {
    renderPanel();
    fireEvent.keyDown(screen.getByTestId("tab-leaderboard"), { key: "End" });
    expect(screen.getByTestId("tab-echo").getAttribute("aria-selected")).toBe("true");
  });

  it("ignores a key it does not know", () => {
    renderPanel();
    fireEvent.keyDown(screen.getByTestId("tab-leaderboard"), { key: "PageDown" });
    expect(screen.getByTestId("tab-leaderboard").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps only the selected tab in the tab order", () => {
    renderPanel();
    expect(screen.getByTestId("tab-leaderboard").getAttribute("tabindex")).toBe("0");
    expect(screen.getByTestId("tab-echo").getAttribute("tabindex")).toBe("-1");
  });
});

/* ========================================================================== */
/* Filters                                                                    */
/* ========================================================================== */

describe("the type filter", () => {
  it("offers every type plus all of them", () => {
    renderPanel();
    const filters = screen.getAllByRole("button", { pressed: undefined });
    expect(screen.getByTestId("filter-all")).toBeTruthy();
    for (const id of ["pioneer", "specialist", "broadcaster", "quiet", "echo_heavy"]) {
      expect(screen.getByTestId(`filter-${id}`)).toBeTruthy();
    }
    expect(filters.length).toBeGreaterThan(0);
  });

  it("marks the pressed filter", () => {
    renderPanel();
    expect(screen.getByTestId("filter-all").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("filter-pioneer").getAttribute("aria-pressed")).toBe("false");
    // The choice is visible too, not only announced.
    expect(screen.getByTestId("filter-all").style.background).toContain("--surface-active");
    expect(screen.getByTestId("filter-pioneer").style.background).toBe("");
  });

  it("shows every curator when the filter is all", () => {
    renderPanel();
    expect(rows()).toHaveLength(5);
  });

  it("keeps only the pioneers", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-pioneer"));
    expect(logins()).toEqual(["ada"]);
    expect(screen.getByTestId("filter-pioneer").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps only the specialists", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-specialist"));
    expect(logins()).toEqual(["bob"]);
  });

  it("keeps only the broadcasters", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-broadcaster"));
    expect(logins()).toEqual(["cyd"]);
  });

  it("keeps only the quiet curators", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-quiet"));
    expect(logins()).toEqual(["dee"]);
  });

  it("keeps only the echo heavy curators", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-echo_heavy"));
    expect(logins()).toEqual(["eve"]);
  });

  it("says so when a type has nobody in it", () => {
    renderPanel({
      report: { ...REPORT, profiles: [PIONEER] },
    });
    fireEvent.click(screen.getByTestId("filter-echo_heavy"));
    expect(screen.getByTestId("curator-trust-signals-no-match")).toBeTruthy();
    expect(screen.queryAllByTestId("curator-row")).toHaveLength(0);
  });

  it("comes back to every curator when all is pressed again", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-pioneer"));
    fireEvent.click(screen.getByTestId("filter-all"));
    expect(rows()).toHaveLength(5);
  });
});

/* ========================================================================== */
/* Sorting                                                                    */
/* ========================================================================== */

describe("the sort", () => {
  it("sorts by originality first", () => {
    renderPanel();
    expect(logins()).toEqual(["ada", "bob", "cyd", "dee", "eve"]);
  });

  it("sorts by topic breadth", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("sort-breadth"));
    expect(logins()).toEqual(["cyd", "ada", "bob", "dee", "eve"]);
  });

  it("sorts by early gems", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("sort-earlyGems"));
    expect(logins()).toEqual(["ada", "bob", "cyd", "dee", "eve"]);
    fireEvent.click(screen.getByTestId("sort-breadth"));
    fireEvent.click(screen.getByTestId("sort-earlyGems"));
    expect(screen.getByTestId("sort-earlyGems").getAttribute("aria-pressed")).toBe("true");
  });

  it("marks the pressed sort", () => {
    renderPanel();
    expect(screen.getByTestId("sort-originality").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("sort-breadth"));
    expect(screen.getByTestId("sort-breadth").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("sort-originality").getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the filter while the order changes", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-broadcaster"));
    fireEvent.click(screen.getByTestId("sort-breadth"));
    expect(logins()).toEqual(["cyd"]);
  });
});

/* ========================================================================== */
/* The leaderboard rows                                                      */
/* ========================================================================== */

describe("a curator row", () => {
  it("names the curator", () => {
    renderPanel();
    expect(screen.getAllByTestId("curator-login")[0].textContent).toBe("@ada");
  });

  it("shows the type of the curator", () => {
    renderPanel();
    const badge = within(rows()[0]).getByTestId("curator-archetype");
    expect(badge.textContent).toBe("Pioneer");
    expect(badge.getAttribute("data-archetype")).toBe("pioneer");
  });

  it("shows the rhythm of the curator", () => {
    renderPanel();
    expect(within(rows()[0]).getByTestId("curator-cadence").textContent).toBe("Active");
    expect(within(rows()[3]).getByTestId("curator-cadence").textContent).toBe("Dormant");
  });

  it("shows the originality as a progress bar", () => {
    renderPanel();
    const bar = within(rows()[0]).getByTestId("curator-originality-bar");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("92");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  it("clamps a broken originality in the row", () => {
    renderPanel({
      report: {
        ...REPORT,
        profiles: [profile({ login: "broken", originalityScore: Number.NaN })],
      },
    });
    const bar = within(rows()[0]).getByTestId("curator-originality-bar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(panel().textContent).not.toMatch(/NaN/);
  });

  it("shows how many early gems the curator found", () => {
    renderPanel();
    expect(within(rows()[0]).getByTestId("curator-early-gems").textContent).toContain("20");
  });

  it("shows the topic breadth of the curator", () => {
    renderPanel();
    expect(within(rows()[0]).getByTestId("curator-breadth-value").textContent).toContain("40");
  });

  it("shows the unique finds of the curator", () => {
    renderPanel();
    expect(within(rows()[0]).getByTestId("curator-unique-value").textContent).toContain("30");
  });

  it("shows the main languages of the curator", () => {
    renderPanel();
    const languages = within(rows()[0])
      .getAllByTestId("curator-language")
      .map((node) => node.textContent);
    expect(languages).toEqual(["Rust", "TypeScript"]);
  });

  it("shows the main topics of the curator", () => {
    renderPanel();
    const topics = within(rows()[0])
      .getAllByTestId("curator-topic")
      .map((node) => node.textContent);
    expect(topics).toEqual(["llm", "rag"]);
  });

  it("leaves the tags out when the curator has none", () => {
    renderPanel();
    const quiet = rows()[3];
    expect(within(quiet).queryAllByTestId("curator-language")).toHaveLength(0);
    expect(within(quiet).queryAllByTestId("curator-topic")).toHaveLength(0);
  });

  it("opens the curator when the name is clicked", () => {
    const onSelectCurator = vi.fn();
    renderPanel({ onSelectCurator });
    fireEvent.click(screen.getAllByTestId("curator-login")[0]);
    expect(onSelectCurator).toHaveBeenCalledTimes(1);
    expect(onSelectCurator).toHaveBeenCalledWith("ada");
  });

  it("shows the name as plain text when the host does not want it", () => {
    renderPanel();
    expect(screen.getAllByTestId("curator-login")[0].tagName).toBe("BUTTON");
    const { unmount } = renderPanel({ onSelectCurator: undefined });
    expect(screen.getAllByTestId("curator-login")[0].tagName).toBe("BUTTON");
    unmount();
  });
});

/* ========================================================================== */
/* Empty states                                                               */
/* ========================================================================== */

describe("the empty states", () => {
  it("welcomes the user when there is no curator at all", () => {
    renderPanel({ report: { ...REPORT, profiles: [], curatorCount: 0 } });
    expect(screen.getByTestId("curator-trust-signals-empty")).toBeTruthy();
    expect(screen.queryAllByTestId("curator-row")).toHaveLength(0);
  });

  it("does not break on an empty report", () => {
    renderPanel({
      report: {
        curatorCount: 0,
        uniqueRepoCount: 0,
        networkDiversityScore: 0,
        profiles: [],
        echoChamberPairs: [],
        quietCurators: [],
      },
    });
    expect(panel().textContent).not.toMatch(/NaN|undefined|Infinity/);
    expect(screen.getByTestId("network-diversity-value").textContent).toBe("0");
  });

  it("says the network is healthy when no pair echoes", () => {
    renderPanel({ report: { ...REPORT, echoChamberPairs: [] } });
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getByTestId("curator-trust-signals-echo-healthy")).toBeTruthy();
    expect(screen.queryAllByTestId("echo-pair")).toHaveLength(0);
  });

  it("says the network is healthy in every language", () => {
    for (const locale of LOCALES) {
      const { unmount } = renderPanel({
        locale,
        report: { ...REPORT, echoChamberPairs: [] },
      });
      fireEvent.click(screen.getByTestId("tab-echo"));
      expect(screen.getByTestId("curator-trust-signals-echo-healthy").textContent!.length)
        .toBeGreaterThan(0);
      unmount();
    }
  });
});

/* ========================================================================== */
/* The echo chambers                                                          */
/* ========================================================================== */

describe("the echo chambers", () => {
  it("shows one row per pair", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getAllByTestId("echo-pair")).toHaveLength(1);
  });

  it("names both curators of the pair", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    const names = screen.getByTestId("echo-pair-names").textContent!;
    expect(names).toContain("dee");
    expect(names).toContain("eve");
  });

  it("shows the overlap of the pair", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getByTestId("echo-overlap").textContent).toContain("62%");
  });

  it("clamps an overlap above the range", () => {
    renderPanel({
      report: { ...REPORT, echoChamberPairs: [{ ...PAIR, jaccard: 1.7 }] },
    });
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getByTestId("echo-overlap").textContent).toContain("100%");
    expect(screen.getByTestId("echo-overlap").textContent).not.toContain("170%");
  });

  it("never lets a broken overlap reach the screen", () => {
    renderPanel({
      report: { ...REPORT, echoChamberPairs: [{ ...PAIR, jaccard: Number.NaN }] },
    });
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(panel().textContent).not.toMatch(/NaN/);
  });

  it("shows how many projects the pair shares", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getByTestId("echo-shared-count").textContent).toContain("9");
  });

  it("names at most five shared projects", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    const repos = screen.getAllByTestId("echo-sample-repo").map((node) => node.textContent);
    expect(repos).toHaveLength(5);
    expect(repos[0]).toBe("acme/one");
    expect(repos[4]).toBe("acme/five");
  });

  it("compares the two curators when the button is clicked", () => {
    const onInspectEchoPair = vi.fn();
    renderPanel({ onInspectEchoPair });
    fireEvent.click(screen.getByTestId("tab-echo"));
    fireEvent.click(screen.getByTestId("echo-compare"));
    expect(onInspectEchoPair).toHaveBeenCalledTimes(1);
    expect(onInspectEchoPair).toHaveBeenCalledWith("dee", "eve");
  });

  it("hides the compare button without a handler", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.queryByTestId("echo-compare")).toBeNull();
  });
});

/* ========================================================================== */
/* Languages                                                                  */
/* ========================================================================== */

describe("the five languages", () => {
  it.each(LOCALES)("speaks %s without a broken figure", (locale) => {
    renderPanel({ locale });
    expect(panel().textContent).not.toMatch(/NaN|undefined|Infinity/);
    expect(screen.getByTestId("kpi-curators-value").textContent).toBe("5");
  });

  it("words the title differently in each language", () => {
    const titles = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const title = screen.getByRole("heading", { level: 2 }).textContent;
      unmount();
      return title;
    });
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("writes the empty state in the given language", () => {
    const texts = LOCALES.map((locale) => {
      const { unmount } = renderPanel({
        locale,
        report: { ...REPORT, profiles: [] },
      });
      const text = screen.getByTestId("curator-trust-signals-empty").textContent;
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it("writes the type of a curator in the given language", () => {
    const labels = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const label = screen.getAllByTestId("curator-archetype")[0].textContent;
      unmount();
      return label;
    });
    expect(new Set(labels).size).toBe(LOCALES.length);
    expect(labels[2]).toBe("Pioneer");
  });

  it("falls back to English for an unknown locale", () => {
    const { unmount } = renderPanel({ locale: "en" });
    const english = panel().textContent;
    unmount();
    renderPanel({ locale: "xx-XX" });
    expect(panel().textContent).toBe(english);
  });

  it("uses English when no locale is given", () => {
    render(<CuratorTrustSignalsPanel report={REPORT} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      curatorTrustSignalsCopy("en").title,
    );
  });

  it("keeps the same words in every language", () => {
    const keys = (copy: Record<string, unknown>) => Object.keys(copy).sort().join(",");
    const english = keys(CURATOR_TRUST_SIGNALS_COPY.en as unknown as Record<string, unknown>);
    for (const locale of LOCALES) {
      expect(keys(CURATOR_TRUST_SIGNALS_COPY[locale] as unknown as Record<string, unknown>))
        .toBe(english);
    }
  });

  it("names every type in every language", () => {
    for (const locale of LOCALES) {
      const archetype = CURATOR_TRUST_SIGNALS_COPY[locale].archetype;
      for (const id of ["pioneer", "specialist", "broadcaster", "quiet", "echo_heavy"]) {
        expect(archetype[id as keyof typeof archetype].length).toBeGreaterThan(0);
      }
      const cadence = CURATOR_TRUST_SIGNALS_COPY[locale].cadence;
      for (const id of ["active", "steady", "quiet", "dormant"]) {
        expect(cadence[id as keyof typeof cadence].length).toBeGreaterThan(0);
      }
    }
  });

  it("says pioneer in every language", () => {
    expect(CURATOR_TRUST_SIGNALS_COPY["zh-TW"].archetype.pioneer).toBe("開拓先鋒");
    expect(CURATOR_TRUST_SIGNALS_COPY["zh-CN"].archetype.pioneer).toBe("开拓先锋");
    expect(CURATOR_TRUST_SIGNALS_COPY.en.archetype.pioneer).toBe("Pioneer");
    expect(CURATOR_TRUST_SIGNALS_COPY.ja.archetype.pioneer).toBe("開拓先駆者");
    expect(CURATOR_TRUST_SIGNALS_COPY.ko.archetype.pioneer).toBe("선도 탐구자");
  });
});

/* ========================================================================== */
/* Accessibility and safety                                                   */
/* ========================================================================== */

describe("accessibility and safety", () => {
  it("gives every button a type", () => {
    renderPanel({ onSelectCurator: vi.fn(), onInspectEchoPair: vi.fn() });
    for (const button of [...panel().querySelectorAll("button")]) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the accessible name of every button inside its visible text", () => {
    renderPanel({ onSelectCurator: vi.fn(), onInspectEchoPair: vi.fn() });
    for (const button of [...panel().querySelectorAll("button")]) {
      const label = button.getAttribute("aria-label");
      const visible = (button.textContent ?? "").trim();
      expect(visible.length).toBeGreaterThan(0);
      if (label !== null) {
        expect(label).toContain(visible);
      }
    }
  });

  it("names the curator button with its visible text", () => {
    renderPanel({ onSelectCurator: vi.fn() });
    const button = screen.getAllByTestId("curator-login")[0];
    expect(button.getAttribute("aria-label")).toContain("@ada");
  });

  it("names the compare button with its visible text", () => {
    renderPanel({ onInspectEchoPair: vi.fn() });
    fireEvent.click(screen.getByTestId("tab-echo"));
    const button = screen.getByTestId("echo-compare");
    expect(button.getAttribute("aria-label")).toContain(
      (button.textContent ?? "").trim(),
    );
  });

  it("never writes markup into the page by hand", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/CuratorTrustSignalsPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("carries no hard-coded colour", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/CuratorTrustSignalsPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("never renders a link out of a curator name", () => {
    renderPanel();
    expect(panel().querySelector("a")).toBeNull();
  });

  it("escapes a hostile login instead of rendering it", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    renderPanel({
      report: { ...REPORT, profiles: [profile({ login: hostile })] },
    });
    expect(panel().querySelector("img")).toBeNull();
    const name = screen.getByTestId("curator-login");
    expect(name.tagName).toBe("SPAN");
    expect(name.textContent).not.toContain("<");
  });

  it("does not hand a hostile login to the host", () => {
    const onSelectCurator = vi.fn();
    const hostile = '<img src=x onerror="alert(1)">';
    renderPanel({
      onSelectCurator,
      report: { ...REPORT, profiles: [profile({ login: hostile })] },
    });
    fireEvent.click(screen.getByTestId("curator-login"));
    expect(onSelectCurator).not.toHaveBeenCalled();
  });

  it("escapes a hostile project name instead of rendering it", () => {
    const hostile = '<script>alert("x")</script>';
    renderPanel({
      report: {
        ...REPORT,
        echoChamberPairs: [{ ...PAIR, sampleSharedRepos: [hostile] }],
      },
    });
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(panel().querySelector("script")).toBeNull();
    expect(screen.getByTestId("echo-sample-repo").textContent).toBe(hostile);
  });

  it("keeps the layout fluid on a narrow screen", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/CuratorTrustSignalsPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/w-\[\d{3,}px\]/);
    expect(source).not.toMatch(/min-width:\s*\d{4,}px/);
    renderPanel();
    expect(panel().className).toContain("min-w-0");
    expect(rows()[0].className).toContain("min-w-0");
  });
});
