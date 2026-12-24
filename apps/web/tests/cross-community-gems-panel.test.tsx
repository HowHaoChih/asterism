// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  CONVERGENCE_TIER_FILTER_ORDER,
  CONVERGENCE_TIER_ORDER,
  CROSS_COMMUNITY_GEMS_COPY,
  CrossCommunityGemsPanel,
  clampScore,
  countGemsByTier,
  crossCommunityGemsCopy,
  filterGems,
  formatCount,
  formatDate,
  formatScore,
  formatStars,
  isCrossCommunityGem,
  isSafeCuratorLogin,
  isSafeRepoFullName,
  safeGems,
  sanitizeCuratorLogin,
  sanitizeRepoFullName,
  type ConvergenceGemView,
  type ConvergenceSignalTier,
  type CoStarredDiscoveryReportView,
  type CrossCommunityGemsPanelProps,
} from "../src/components/CrossCommunityGemsPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const DASH = "\u2014";

const gem = (over: Partial<ConvergenceGemView> = {}): ConvergenceGemView => ({
  fullName: "acme/rocket",
  stars: 128,
  language: "TypeScript",
  topics: ["llm", "rag"],
  curators: ["ada", "bob"],
  distinctClusters: ["rust-lang", "web-dev"],
  convictionScore: 82,
  tier: "cross_community_breakout",
  reasonText: "Two unrelated communities starred it within a week.",
  latestStarredAt: "2026-01-05T00:00:00.000Z",
  ...over,
});

const BREAKOUT = gem({
  fullName: "acme/rocket",
  tier: "cross_community_breakout",
  convictionScore: 88,
});

const CONSENSUS = gem({
  fullName: "acme/lattice",
  tier: "early_consensus",
  convictionScore: 61,
  curators: ["cyd"],
  distinctClusters: ["rust-lang", "data-eng"],
  topics: ["wasm"],
});

const RISING = gem({
  fullName: "acme/sparrow",
  tier: "rising_pick",
  convictionScore: 44,
  curators: ["dee"],
  distinctClusters: ["web-dev"],
  topics: ["cli"],
  language: "Rust",
});

const SOLO = gem({
  fullName: "acme/quill",
  tier: "rising_pick",
  convictionScore: 30,
  curators: [],
  distinctClusters: ["web-dev"],
  topics: [],
  language: null,
  latestStarredAt: null,
});

const REPORT: CoStarredDiscoveryReportView = {
  evaluatedAt: "2026-02-01T00:00:00.000Z",
  totalEventsScanned: 412,
  uniqueReposEvaluated: 168,
  gems: [BREAKOUT, CONSENSUS, RISING, SOLO],
  crossCommunityCount: 2,
  summaryText: "Two independent communities converged on the same early project.",
};

function renderPanel(props: Partial<CrossCommunityGemsPanelProps> = {}) {
  return render(<CrossCommunityGemsPanel report={REPORT} locale="en" {...props} />);
}

const panel = () => screen.getByTestId("cross-community-gems-panel");
const cards = () => screen.queryAllByTestId("cross-community-gem-card");
const cardNames = () =>
  cards().map((card) => card.getAttribute("data-full-name"));
const filterGroup = () => screen.getByTestId("cross-community-gems-filters");
const filterButtons = () => within(filterGroup()).getAllByRole("button");

/* ========================================================================== */
/* Numbers                                                                    */
/* ========================================================================== */

describe("the figures of a gem", () => {
  it("clamps a conviction score into 0..100", () => {
    expect(formatScore(88)).toBe("88");
    expect(formatScore(140)).toBe("100");
    expect(formatScore(-5)).toBe("0");
    expect(formatScore(0)).toBe("0");
    expect(formatScore(100)).toBe("100");
  });

  it("never writes NaN into a conviction score", () => {
    expect(formatScore(Number.NaN)).toBe(DASH);
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe(DASH);
    expect(formatScore(Number.NEGATIVE_INFINITY)).toBe(DASH);
  });

  it("clamps a conviction score for the progress bar", () => {
    expect(clampScore(74)).toBe(74);
    expect(clampScore(140)).toBe(100);
    expect(clampScore(-20)).toBe(0);
    expect(clampScore(Number.NaN)).toBe(0);
  });

  it("formats a count", () => {
    expect(formatCount(412)).toBe("412");
    expect(formatCount(0)).toBe("0");
    expect(formatCount(Number.NaN)).toBe(DASH);
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe(DASH);
  });

  it("never shows a negative star count", () => {
    expect(formatStars(-12)).toBe("0");
    expect(formatStars(0)).toBe("0");
    expect(formatStars(128)).toBe("128");
  });

  it("never shows NaN as a star count", () => {
    expect(formatStars(Number.NaN)).toBe(DASH);
    expect(formatStars(Number.NEGATIVE_INFINITY)).toBe(DASH);
  });

  it("reads a day out of a timestamp", () => {
    expect(formatDate("2026-01-05T00:00:00.000Z")).toBe("2026-01-05");
  });

  it("shows a dash for a timestamp it cannot read", () => {
    expect(formatDate("not-a-date")).toBe(DASH);
    expect(formatDate(null)).toBe(DASH);
    expect(formatDate(undefined)).toBe(DASH);
    expect(formatDate("")).toBe(DASH);
  });
});

/* ========================================================================== */
/* Names                                                                      */
/* ========================================================================== */

describe("the names on a gem", () => {
  it("accepts a plain owner/repo", () => {
    expect(isSafeRepoFullName("acme/rocket")).toBe(true);
    expect(isSafeRepoFullName("Ada99/rocket")).toBe(true);
    expect(isSafeRepoFullName("acme/rocket.js")).toBe(true);
    expect(isSafeRepoFullName("acme/rocket-lab")).toBe(true);
  });

  it("refuses a project name that is not owner/repo", () => {
    expect(isSafeRepoFullName("rocket")).toBe(false);
    expect(isSafeRepoFullName("acme/rocket/extra")).toBe(false);
    expect(isSafeRepoFullName("")).toBe(false);
    expect(isSafeRepoFullName("/rocket")).toBe(false);
    expect(isSafeRepoFullName("acme/")).toBe(false);
    expect(isSafeRepoFullName(undefined)).toBe(false);
  });

  it("refuses a hostile project name", () => {
    expect(isSafeRepoFullName('<img src=x onerror="alert(1)">')).toBe(false);
    expect(isSafeRepoFullName("https://github.com/acme/rocket")).toBe(false);
    expect(isSafeRepoFullName("acme/rocket?x=1")).toBe(false);
    expect(isSafeRepoFullName(".acme/rocket")).toBe(false);
  });

  it("strips every character a project name cannot hold", () => {
    expect(sanitizeRepoFullName("acme/rocket")).toBe("acme/rocket");
    expect(sanitizeRepoFullName("<img src=x>/rocket")).toBe("imgsrcx/rocket");
    expect(sanitizeRepoFullName(undefined)).toBe("");
  });

  it("keeps only plain GitHub handles", () => {
    expect(isSafeCuratorLogin("ada")).toBe(true);
    expect(isSafeCuratorLogin("ada-lovelace")).toBe(true);
    expect(isSafeCuratorLogin("Ada99")).toBe(true);
    expect(isSafeCuratorLogin("-ada")).toBe(false);
    expect(isSafeCuratorLogin("ada-")).toBe(false);
    expect(isSafeCuratorLogin("a".repeat(40))).toBe(false);
    expect(isSafeCuratorLogin("")).toBe(false);
    expect(isSafeCuratorLogin(undefined)).toBe(false);
  });

  it("strips every character a handle cannot hold", () => {
    expect(sanitizeCuratorLogin("ada lovelace")).toBe("adalovelace");
    expect(sanitizeCuratorLogin('<img src=x>')).toBe("imgsrcx");
    expect(sanitizeCuratorLogin(undefined)).toBe("");
    expect(sanitizeCuratorLogin("a".repeat(60)).length).toBe(39);
  });
});

/* ========================================================================== */
/* Gems                                                                       */
/* ========================================================================== */

describe("the gem list", () => {
  it("counts a gem with two communities as cross-community", () => {
    expect(isCrossCommunityGem(BREAKOUT)).toBe(true);
    expect(isCrossCommunityGem(RISING)).toBe(false);
  });

  it("drops a gem whose project name is not plain", () => {
    const hostile = gem({ fullName: '<script>alert("x")</script>' });
    expect(safeGems([BREAKOUT, hostile])).toHaveLength(1);
  });

  it("keeps every gem when no tier is chosen", () => {
    expect(filterGems(REPORT.gems, "all", false)).toHaveLength(4);
  });

  it("keeps only the gems of one tier", () => {
    expect(filterGems(REPORT.gems, "rising_pick", false)).toHaveLength(2);
    expect(filterGems(REPORT.gems, "cross_community_breakout", false)).toHaveLength(1);
  });

  it("keeps only the cross-community gems when asked", () => {
    expect(filterGems(REPORT.gems, "all", true)).toHaveLength(2);
  });

  it("combines the tier with the cross-community switch", () => {
    expect(filterGems(REPORT.gems, "rising_pick", true)).toHaveLength(0);
    expect(filterGems(REPORT.gems, "cross_community_breakout", true)).toHaveLength(1);
  });

  it("counts the gems of every tier", () => {
    const counts = countGemsByTier(REPORT.gems);
    expect(counts.all).toBe(4);
    expect(counts.cross_community_breakout).toBe(1);
    expect(counts.early_consensus).toBe(1);
    expect(counts.rising_pick).toBe(2);
  });

  it("knows three tiers plus the all bucket", () => {
    expect(CONVERGENCE_TIER_ORDER).toHaveLength(3);
    expect(CONVERGENCE_TIER_FILTER_ORDER).toHaveLength(4);
    expect(CONVERGENCE_TIER_FILTER_ORDER[0]).toBe("all");
  });
});

/* ========================================================================== */
/* Overview                                                                   */
/* ========================================================================== */

describe("the convergence overview", () => {
  it("gives the panel an accessible name", () => {
    renderPanel();
    const heading = screen.getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(panel());
  });

  it("shows how many projects resonated across communities", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-cross-community-value").textContent).toBe("2");
  });

  it("shows how many gems were selected", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-gems-value").textContent).toBe("4");
  });

  it("shows how many star events were scanned", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-events-value").textContent).toBe("412");
  });

  it("shows how many unique projects were evaluated", () => {
    renderPanel();
    expect(screen.getByTestId("kpi-repos-value").textContent).toBe("168");
  });

  it("shows the summary of the report", () => {
    renderPanel();
    expect(screen.getByTestId("cross-community-gems-summary").textContent).toContain(
      "Two independent communities converged",
    );
  });

  it("leaves the summary out when there is none", () => {
    const { summaryText: _ignored, ...report } = REPORT;
    renderPanel({ report: report as CoStarredDiscoveryReportView });
    expect(screen.queryByTestId("cross-community-gems-summary")).toBeNull();
  });

  it("never lets a broken figure reach the screen", () => {
    renderPanel({
      report: {
        ...REPORT,
        crossCommunityCount: Number.NaN,
        totalEventsScanned: Number.NaN,
        uniqueReposEvaluated: Number.NaN,
      },
    });
    expect(screen.getByTestId("kpi-cross-community-value").textContent).toBe(DASH);
    expect(screen.getByTestId("kpi-events-value").textContent).toBe(DASH);
    expect(screen.getByTestId("kpi-repos-value").textContent).toBe(DASH);
    expect(panel().textContent).not.toMatch(/NaN|Infinity/);
  });
});

/* ========================================================================== */
/* Tier filters                                                               */
/* ========================================================================== */

describe("the tier capsules", () => {
  it("offers exactly four capsules", () => {
    renderPanel();
    expect(filterButtons()).toHaveLength(4);
    for (const id of [
      "all",
      "cross_community_breakout",
      "early_consensus",
      "rising_pick",
    ]) {
      expect(screen.getByTestId(`filter-${id}`)).toBeTruthy();
    }
  });

  it("marks the pressed capsule", () => {
    renderPanel();
    expect(screen.getByTestId("filter-all").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("filter-rising_pick").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the number of gems in every capsule", () => {
    renderPanel();
    expect(screen.getByTestId("filter-all").getAttribute("data-count")).toBe("4");
    expect(screen.getByTestId("filter-cross_community_breakout").getAttribute("data-count")).toBe(
      "1",
    );
    expect(screen.getByTestId("filter-early_consensus").getAttribute("data-count")).toBe("1");
    expect(screen.getByTestId("filter-rising_pick").getAttribute("data-count")).toBe("2");
    expect(screen.getByTestId("filter-all").textContent).toContain("(4)");
  });

  it("shows every gem when all is pressed", () => {
    renderPanel();
    expect(cards()).toHaveLength(4);
  });

  it("keeps only the breakout gems", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-cross_community_breakout"));
    expect(cardNames()).toEqual(["acme/rocket"]);
    expect(screen.getByTestId("filter-cross_community_breakout").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("keeps only the early consensus gems", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-early_consensus"));
    expect(cardNames()).toEqual(["acme/lattice"]);
  });

  it("keeps only the rising picks", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-rising_pick"));
    expect(cardNames()).toEqual(["acme/sparrow", "acme/quill"]);
  });

  it("says so when a tier has nobody in it", () => {
    renderPanel({ report: { ...REPORT, gems: [BREAKOUT] } });
    fireEvent.click(screen.getByTestId("filter-rising_pick"));
    expect(screen.getByTestId("cross-community-gems-no-match")).toBeTruthy();
    expect(cards()).toHaveLength(0);
  });

  it("comes back to every gem when all is pressed again", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("filter-rising_pick"));
    fireEvent.click(screen.getByTestId("filter-all"));
    expect(cards()).toHaveLength(4);
  });

  it("keeps the choice visible and not only announced", () => {
    renderPanel();
    expect(screen.getByTestId("filter-all").style.background).toContain("--surface-active");
    expect(screen.getByTestId("filter-rising_pick").style.background).toBe("");
  });
});

/* ========================================================================== */
/* Cross-community switch                                                     */
/* ========================================================================== */

describe("the cross-community switch", () => {
  it("starts switched off", () => {
    renderPanel();
    expect(screen.getByTestId("cross-community-only-toggle").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("keeps only the gems of two or more communities", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("cross-community-only-toggle"));
    expect(cardNames()).toEqual(["acme/rocket", "acme/lattice"]);
    expect(screen.getByTestId("cross-community-only-toggle").getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("comes back to every gem when switched off again", () => {
    renderPanel();
    const toggle = screen.getByTestId("cross-community-only-toggle");
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(cards()).toHaveLength(4);
  });

  it("combines with a tier capsule", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("cross-community-only-toggle"));
    fireEvent.click(screen.getByTestId("filter-rising_pick"));
    expect(screen.getByTestId("cross-community-gems-no-match")).toBeTruthy();
  });

  it("says so when no gem crossed communities", () => {
    renderPanel({ report: { ...REPORT, gems: [RISING, SOLO] } });
    fireEvent.click(screen.getByTestId("cross-community-only-toggle"));
    expect(screen.getByTestId("cross-community-gems-no-match")).toBeTruthy();
  });
});

/* ========================================================================== */
/* A gem card                                                                 */
/* ========================================================================== */

describe("a gem card", () => {
  it("names the project", () => {
    renderPanel();
    expect(screen.getAllByTestId("gem-repo")[0].textContent).toBe("acme/rocket");
  });

  it("shows the tier of the gem", () => {
    renderPanel();
    const badge = within(cards()[0]).getByTestId("gem-tier");
    expect(badge.textContent).toBe("Cross-community breakout");
    expect(badge.getAttribute("data-tier")).toBe("cross_community_breakout");
  });

  it("shows the stars of the gem", () => {
    renderPanel();
    expect(within(cards()[0]).getByTestId("gem-stars").textContent).toContain("128");
  });

  it("never shows a negative star count on a card", () => {
    renderPanel({ report: { ...REPORT, gems: [gem({ stars: -12 })] } });
    expect(within(cards()[0]).getByTestId("gem-stars").textContent).toContain("0");
    expect(panel().textContent).not.toContain("-12");
  });

  it("shows the main language of the gem", () => {
    renderPanel();
    expect(within(cards()[0]).getByTestId("gem-language").textContent).toContain("TypeScript");
  });

  it("shows a dash when the gem has no language", () => {
    renderPanel({ report: { ...REPORT, gems: [SOLO] } });
    expect(within(cards()[0]).getByTestId("gem-language").textContent).toContain(DASH);
  });

  it("shows the conviction as a progress bar", () => {
    renderPanel();
    const bar = within(cards()[0]).getByTestId("gem-conviction-bar");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("88");
  });

  it("clamps a conviction above the range", () => {
    renderPanel({ report: { ...REPORT, gems: [gem({ convictionScore: 140 })] } });
    expect(
      within(cards()[0]).getByTestId("gem-conviction-bar").getAttribute("aria-valuenow"),
    ).toBe("100");
    expect(within(cards()[0]).getByTestId("gem-conviction-value").textContent).toBe("100");
  });

  it("clamps a conviction below the range", () => {
    renderPanel({ report: { ...REPORT, gems: [gem({ convictionScore: -12 })] } });
    expect(
      within(cards()[0]).getByTestId("gem-conviction-bar").getAttribute("aria-valuenow"),
    ).toBe("0");
    expect(within(cards()[0]).getByTestId("gem-conviction-value").textContent).toBe("0");
  });

  it("never lets a broken conviction reach the screen", () => {
    renderPanel({ report: { ...REPORT, gems: [gem({ convictionScore: Number.NaN })] } });
    expect(
      within(cards()[0]).getByTestId("gem-conviction-bar").getAttribute("aria-valuenow"),
    ).toBe("0");
    expect(panel().textContent).not.toMatch(/NaN/);
  });

  it("shows the communities that found the gem", () => {
    renderPanel();
    const clusters = within(cards()[0])
      .getAllByTestId("gem-cluster")
      .map((node) => node.textContent);
    expect(clusters).toEqual(["rust-lang", "web-dev"]);
  });

  it("shows the topics of the gem", () => {
    renderPanel();
    const topics = within(cards()[0])
      .getAllByTestId("gem-topic")
      .map((node) => node.textContent);
    expect(topics).toEqual(["llm", "rag"]);
  });

  it("leaves the tags out when the gem has none", () => {
    renderPanel({ report: { ...REPORT, gems: [SOLO] } });
    expect(within(cards()[0]).queryAllByTestId("gem-topic")).toHaveLength(0);
    expect(within(cards()[0]).queryAllByTestId("gem-curator")).toHaveLength(0);
  });

  it("shows the curators that found the gem", () => {
    renderPanel();
    const curators = within(cards()[0])
      .getAllByTestId("gem-curator")
      .map((node) => node.textContent);
    expect(curators).toEqual(["@ada", "@bob"]);
  });

  it("shows why the gem stands out", () => {
    renderPanel();
    expect(within(cards()[0]).getByTestId("gem-reason").textContent).toContain(
      "Two unrelated communities starred it within a week.",
    );
  });

  it("shows the day the gem was last starred", () => {
    renderPanel();
    expect(within(cards()[0]).getByTestId("gem-last-starred").textContent).toContain("2026-01-05");
  });

  it("shows a dash when the gem was never dated", () => {
    renderPanel({ report: { ...REPORT, gems: [SOLO] } });
    expect(within(cards()[0]).getByTestId("gem-last-starred").textContent).toContain(DASH);
  });
});

/* ========================================================================== */
/* Callbacks                                                                  */
/* ========================================================================== */

describe("the actions of a card", () => {
  it("opens the project when the name is clicked", () => {
    const onInspectRepo = vi.fn();
    renderPanel({ onInspectRepo });
    fireEvent.click(screen.getAllByTestId("gem-repo")[0]);
    expect(onInspectRepo).toHaveBeenCalledTimes(1);
    expect(onInspectRepo).toHaveBeenCalledWith("acme/rocket");
  });

  it("opens the curator when the name is clicked", () => {
    const onSelectCurator = vi.fn();
    renderPanel({ onSelectCurator });
    fireEvent.click(within(cards()[0]).getAllByTestId("gem-curator")[0]);
    expect(onSelectCurator).toHaveBeenCalledTimes(1);
    expect(onSelectCurator).toHaveBeenCalledWith("ada");
  });

  it("adds the project to the queue when the button is clicked", () => {
    const onAddToQueue = vi.fn();
    renderPanel({ onAddToQueue });
    fireEvent.click(within(cards()[0]).getByTestId("gem-add-to-queue"));
    expect(onAddToQueue).toHaveBeenCalledTimes(1);
    expect(onAddToQueue).toHaveBeenCalledWith("acme/rocket");
  });

  it("hides the queue button when the host does not want it", () => {
    renderPanel();
    expect(screen.queryByTestId("gem-add-to-queue")).toBeNull();
  });

  it("keeps the project name a button even without a handler", () => {
    renderPanel();
    expect(screen.getAllByTestId("gem-repo")[0].tagName).toBe("BUTTON");
  });
});

/* ========================================================================== */
/* Empty states                                                               */
/* ========================================================================== */

describe("the empty states", () => {
  it("welcomes the user when there is no gem at all", () => {
    renderPanel({ report: { ...REPORT, gems: [], crossCommunityCount: 0 } });
    expect(screen.getByTestId("cross-community-gems-empty")).toBeTruthy();
    expect(cards()).toHaveLength(0);
  });

  it("does not break on an empty report", () => {
    renderPanel({
      report: {
        evaluatedAt: "2026-02-01T00:00:00.000Z",
        totalEventsScanned: 0,
        uniqueReposEvaluated: 0,
        gems: [],
        crossCommunityCount: 0,
      },
    });
    expect(panel().textContent).not.toMatch(/NaN|undefined|Infinity/);
    expect(screen.getByTestId("kpi-gems-value").textContent).toBe("0");
  });

  it("says the panel is empty when every gem has a broken name", () => {
    renderPanel({ report: { ...REPORT, gems: [gem({ fullName: "not a repo" })] } });
    expect(screen.getByTestId("cross-community-gems-empty")).toBeTruthy();
    expect(panel().textContent).not.toMatch(/NaN/);
  });
});

/* ========================================================================== */
/* Languages                                                                  */
/* ========================================================================== */

describe("the five languages", () => {
  it.each(LOCALES)("speaks %s without a broken figure", (locale) => {
    renderPanel({ locale });
    expect(panel().textContent).not.toMatch(/NaN|undefined|Infinity/);
    expect(screen.getByTestId("kpi-gems-value").textContent).toBe("4");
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
      const { unmount } = renderPanel({ locale, report: { ...REPORT, gems: [] } });
      const text = screen.getByTestId("cross-community-gems-empty").textContent;
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it("writes the tier in the given language", () => {
    const labels = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const label = screen.getAllByTestId("gem-tier")[0].textContent;
      unmount();
      return label;
    });
    expect(new Set(labels).size).toBe(LOCALES.length);
    expect(labels[2]).toBe("Cross-community breakout");
  });

  it("names every tier in every language", () => {
    for (const locale of LOCALES) {
      const tier = CROSS_COMMUNITY_GEMS_COPY[locale].tier;
      for (const id of [
        "cross_community_breakout",
        "early_consensus",
        "rising_pick",
      ] as const) {
        expect(tier[id].length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the same words in every language", () => {
    const keys = (copy: Record<string, unknown>) => Object.keys(copy).sort().join(",");
    const english = keys(CROSS_COMMUNITY_GEMS_COPY.en as unknown as Record<string, unknown>);
    for (const locale of LOCALES) {
      expect(keys(CROSS_COMMUNITY_GEMS_COPY[locale] as unknown as Record<string, unknown>)).toBe(
        english,
      );
    }
  });

  it("falls back to English for an unknown locale", () => {
    const { unmount } = renderPanel({ locale: "en" });
    const english = panel().textContent;
    unmount();
    renderPanel({ locale: "xx-XX" });
    expect(panel().textContent).toBe(english);
  });

  it("uses English when no locale is given", () => {
    render(<CrossCommunityGemsPanel report={REPORT} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      crossCommunityGemsCopy("en").title,
    );
  });
});

/* ========================================================================== */
/* Accessibility and safety                                                   */
/* ========================================================================== */

describe("accessibility and safety", () => {
  it("gives every button a type", () => {
    renderPanel({ onInspectRepo: vi.fn(), onSelectCurator: vi.fn(), onAddToQueue: vi.fn() });
    for (const button of [...panel().querySelectorAll("button")]) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the accessible name of every button inside its visible text", () => {
    renderPanel({ onInspectRepo: vi.fn(), onSelectCurator: vi.fn(), onAddToQueue: vi.fn() });
    for (const button of [...panel().querySelectorAll("button")]) {
      const visible = (button.textContent ?? "").trim();
      expect(visible.length).toBeGreaterThan(0);
      const label = button.getAttribute("aria-label");
      if (label !== null) {
        expect(label).toContain(visible);
      }
    }
  });

  it("names the project button with its visible text", () => {
    renderPanel({ onInspectRepo: vi.fn() });
    const button = screen.getAllByTestId("gem-repo")[0];
    expect(button.getAttribute("aria-label")).toContain("acme/rocket");
  });

  it("names the curator button with its visible text", () => {
    renderPanel({ onSelectCurator: vi.fn() });
    const button = within(cards()[0]).getAllByTestId("gem-curator")[0];
    expect(button.getAttribute("aria-label")).toContain("@ada");
  });

  it("names the queue button with its visible text", () => {
    renderPanel({ onAddToQueue: vi.fn() });
    const button = within(cards()[0]).getByTestId("gem-add-to-queue");
    expect(button.getAttribute("aria-label")).toContain((button.textContent ?? "").trim());
  });

  it("names the tier capsules with their visible text", () => {
    renderPanel();
    for (const button of filterButtons()) {
      expect(button.getAttribute("aria-label")).toContain((button.textContent ?? "").trim());
    }
  });

  it("never writes markup into the page by hand", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/CrossCommunityGemsPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("carries no hard-coded colour", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/CrossCommunityGemsPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("never renders a link out of a project name", () => {
    renderPanel();
    expect(panel().querySelector("a")).toBeNull();
  });

  it("drops a gem whose project name is not plain", () => {
    renderPanel({
      report: { ...REPORT, gems: [gem({ fullName: "not a repo" }), BREAKOUT] },
    });
    expect(cardNames()).toEqual(["acme/rocket"]);
    expect(panel().textContent).not.toContain("not a repo");
  });

  it("escapes a hostile project name instead of rendering it", () => {
    renderPanel({
      report: { ...REPORT, gems: [gem({ fullName: '<img src=x onerror="alert(1)">' })] },
    });
    expect(panel().querySelector("img")).toBeNull();
    expect(panel().querySelector("script")).toBeNull();
  });

  it("does not hand a hostile project name to the host", () => {
    const onInspectRepo = vi.fn();
    renderPanel({
      onInspectRepo,
      report: { ...REPORT, gems: [gem({ fullName: '<img src=x onerror="alert(1)">' })] },
    });
    expect(screen.queryByTestId("gem-repo")).toBeNull();
    expect(onInspectRepo).not.toHaveBeenCalled();
  });

  it("keeps a hostile curator as plain text", () => {
    renderPanel({
      report: { ...REPORT, gems: [gem({ curators: ['<img src=x onerror="alert(1)">'] })] },
    });
    expect(panel().querySelector("img")).toBeNull();
    const curator = screen.getByTestId("gem-curator");
    expect(curator.tagName).toBe("SPAN");
    expect(curator.getAttribute("data-unsafe-login")).toBe("true");
    expect(curator.textContent).not.toContain("<");
  });

  it("does not hand a hostile curator to the host", () => {
    const onSelectCurator = vi.fn();
    renderPanel({
      onSelectCurator,
      report: { ...REPORT, gems: [gem({ curators: ['<img src=x onerror="alert(1)">'] })] },
    });
    fireEvent.click(screen.getByTestId("gem-curator"));
    expect(onSelectCurator).not.toHaveBeenCalled();
  });

  it("escapes a hostile reason instead of rendering it", () => {
    renderPanel({
      report: { ...REPORT, gems: [gem({ reasonText: '<script>alert("x")</script>' })] },
    });
    expect(panel().querySelector("script")).toBeNull();
    expect(screen.getByTestId("gem-reason").textContent).toContain(
      '<script>alert("x")</script>',
    );
  });

  it("keeps the layout fluid on a narrow screen", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/CrossCommunityGemsPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/w-\[\d{3,}px\]/);
    expect(source).not.toMatch(/min-width:\s*\d{4,}px/);
    renderPanel();
    expect(panel().className).toContain("min-w-0");
    expect(cards()[0].className).toContain("min-w-0");
    expect(screen.getByTestId("cross-community-gems-list").className).toContain("min-w-0");
  });
});

/* ========================================================================== */
/* The tier label of an unknown tier                                           */
/* ========================================================================== */

describe("a tier the panel does not know", () => {
  it("falls back to the label the report carries", () => {
    const odd = gem({
      tier: "brand_new_tier" as unknown as ConvergenceSignalTier,
      tierLabel: "Brand new tier",
    });
    renderPanel({ report: { ...REPORT, gems: [odd] } });
    expect(screen.getByTestId("gem-tier").textContent).toBe("Brand new tier");
    expect(screen.getByTestId("gem-tier").getAttribute("data-tier")).toBe("unknown");
  });

  it("falls back to the unknown label when the report carries none", () => {
    const odd = gem({ tier: "brand_new_tier" as unknown as ConvergenceSignalTier });
    renderPanel({ report: { ...REPORT, gems: [odd] } });
    expect(screen.getByTestId("gem-tier").textContent).toBe("Unknown tier");
  });

  it("does not count an unknown tier in any capsule", () => {
    const odd = gem({ tier: "brand_new_tier" as unknown as ConvergenceSignalTier });
    renderPanel({ report: { ...REPORT, gems: [odd] } });
    expect(screen.getByTestId("filter-rising_pick").getAttribute("data-count")).toBe("0");
    expect(screen.getByTestId("filter-all").getAttribute("data-count")).toBe("1");
  });
});
