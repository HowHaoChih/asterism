// @vitest-environment happy-dom
/** The weekly upgrade brief and the feed studio on the Release Radar. */
import type { ReleaseRadarItem, ReleaseRadarState, SupportedLocale } from "@asterism/core";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "../src/i18n";
import { ReleaseRadarPanel } from "../src/views/library/ReleaseRadarPanel";
import { radarCadenceReport } from "../src/views/library/releaseCadence";
import { buildReleaseFeed } from "../src/views/library/SyndicationFeedHost";

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const TOKEN = `ghp_${"a1B2c3D4e5".repeat(4)}`;

function item(fullName: string, patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem {
  return {
    fullName,
    tagName: "v2.1.0",
    name: "v2.1.0",
    publishedAt: daysAgo(3),
    url: `https://github.com/${fullName}/releases/tag/v2.1.0`,
    isPrerelease: false,
    previousTag: "v2.0.0",
    impact: "minor",
    isMajorVersion: false,
    hasBreakingChanges: false,
    excerpt: "feat: add dark mode",
    isNewSinceLastCheck: false,
    ...patch,
  };
}

const ITEMS = [
  item("Acme/Safe", { excerpt: "Fixes CVE-2026-12345" }),
  item("Acme/Jump", { tagName: "v3.0.0", previousTag: "v2.9.0", impact: "major", isMajorVersion: true }),
  item("Acme/Calm"),
];
const RADAR: ReleaseRadarState = {
  items: ITEMS,
  seen: {
    "acme/calm": { lastSeenTag: "v2.1.0", previousTag: "v2.0.0", fullName: "Acme/Calm" },
    "acme/quiet": { lastSeenTag: "v0.9.0", previousTag: null, fullName: "Acme/Quiet" },
    "acme/legacy": { lastSeenTag: "v0.1.0", previousTag: null },
    "acme/never": { lastSeenTag: null, previousTag: null, fullName: "Acme/Never" },
  },
  lastCheckedAt: daysAgo(0),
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

function renderRadar(radar: ReleaseRadarState | undefined = RADAR, items = radar?.items ?? [], locale: SupportedLocale = "en") {
  const onOpen = vi.fn();
  render(
    <ReleaseRadarPanel
      tr={createTranslator(locale)}
      locale={locale}
      radar={radar}
      items={items}
      scanning={false}
      report={null}
      onOpen={onOpen}
    />,
  );
  return onOpen;
}

async function openBrief() {
  fireEvent.click(screen.getByTestId("release-brief-toggle"));
  return within(await screen.findByTestId("release-cadence-brief-panel"));
}

const briefRepo = (brief: Awaited<ReturnType<typeof openBrief>>, name: string) =>
  brief.getAllByTestId("release-cadence-repo").find((el) => el.title === name)!;

describe("radarCadenceReport", () => {
  it("sorts the radar into security, major and audit work", () => {
    const report = radarCadenceReport(RADAR, "en");
    const names = (list: Array<{ fullName: string }>) => list.map((entry) => entry.fullName).sort();
    expect(names(report.urgentSecurityRepos)).toEqual(["Acme/Safe"]);
    expect(names(report.majorUpgradeRepos)).toEqual(["Acme/Jump"]);
    expect(names(report.staleAuditRepos)).toEqual(["Acme/Quiet", "acme/legacy"]);
    // Never published anything: that says nothing about its maintenance.
    expect(names(report.profiles)).not.toContain("Acme/Never");
    expect(report.totalRepos).toBe(5);
    expect(report.staleAuditRepos.find((entry) => entry.fullName === "Acme/Quiet")).toMatchObject({
      latestStableTag: "v0.9.0",
      latestPublishedAt: null,
    });
  });

  it("works out intervals from the stored history", () => {
    const at = (tagName: string, days: number) => ({ tagName, publishedAt: daysAgo(days) });
    const report = radarCadenceReport(
      {
        items: [item("Acme/Calm"), item("Acme/Fork", { tagName: "v8.0.0", previousTag: null, publishedAt: daysAgo(20) })],
        seen: {
          "acme/calm": {
            lastSeenTag: "v2.1.0",
            previousTag: "v2.0.0",
            releases: [at("v2.1.0", 3), at("v2.0.0", 33), at("v1.0.0", 63)],
          },
          // A fix for the old version line came after the latest release.
          "acme/fork": { lastSeenTag: "v8.0.0", previousTag: null, releases: [at("v7.9.1", 2), at("v8.0.0", 20), at("v7.9.0", 38)] },
          // Older than the radar window, but within its usual rhythm.
          "acme/slow": { lastSeenTag: "v2.0.0", previousTag: "v1.0.0", fullName: "Acme/Slow", releases: [at("v2.0.0", 120), at("v1.0.0", 280)] },
          "acme/gone": { lastSeenTag: "v2.0.0", previousTag: null, fullName: "Acme/Gone", releases: [at("v2.0.0", 200), at("v1.0.0", 207)] },
        },
      },
      "en",
    );
    const profile = (name: string) => report.profiles.find((entry) => entry.fullName === name);
    expect(profile("Acme/Calm")).toMatchObject({ medianIntervalDays: 30, cadenceTier: "regular", stableReleaseCount: 3 });
    expect(profile("Acme/Calm")!.nextExpectedReleaseIso!.slice(0, 10)).toBe(daysAgo(-27).slice(0, 10));
    expect(profile("Acme/Fork")).toMatchObject({ latestStableTag: "v8.0.0", daysSinceLastRelease: 2, majorJumpPending: true });
    expect(profile("Acme/Slow")).toMatchObject({ medianIntervalDays: 160, priority: null, majorJumpPending: false });
    expect(report.staleAuditRepos.map((entry) => entry.fullName)).toEqual(["Acme/Gone"]);
  });

  it("copes with a radar that never ran", () => {
    expect(radarCadenceReport(undefined, "en").totalRepos).toBe(0);
  });
});

describe("weekly brief on the radar", () => {
  it("opens, shows the counts and closes again", async () => {
    renderRadar();
    const toggle = screen.getByTestId("release-brief-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    const brief = await openBrief();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBeTruthy();
    expect(brief.getByTestId("release-cadence-kpi-total").textContent).toContain("5");
    expect(brief.getByTestId("release-cadence-kpi-urgent").textContent).toContain("1");
    fireEvent.click(toggle);
    expect(screen.queryByTestId("release-cadence-brief-panel")).toBeNull();
  });

  it("copies the redacted Markdown of the core formatter", async () => {
    const leaky = item("Acme/Leak", { tagName: TOKEN });
    renderRadar({ ...RADAR, items: [...ITEMS, leaky] });
    const brief = await openBrief();
    fireEvent.click(brief.getByTestId("release-cadence-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const markdown = writeText.mock.calls[0]![0] as string;
    expect(markdown).toContain("# Weekly upgrade and maintenance risk");
    expect(markdown).toContain("https://github.com/Acme/Safe");
    expect(markdown).not.toContain(TOKEN);
  });

  it("moves the focus to the card of a repository, also through a filter", async () => {
    const onOpen = renderRadar();
    fireEvent.click(screen.getByRole("button", { name: createTranslator("en")("library.radar.filter.major") }));
    expect(screen.getAllByTestId("library-release")).toHaveLength(1);
    const brief = await openBrief();
    fireEvent.click(brief.getByTestId("release-cadence-tab-all"));
    fireEvent.click(briefRepo(brief, "Acme/Calm"));
    await waitFor(() =>
      expect(document.activeElement?.closest("li")?.getAttribute("data-repo")).toBe("Acme/Calm"),
    );
    expect(document.activeElement?.closest("li")?.dataset.testid).toBe("library-release");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("opens a repository without a card under its own spelling, and an unknown one on GitHub", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const onOpen = renderRadar();
    const brief = await openBrief();
    fireEvent.click(brief.getByTestId("release-cadence-tab-stale"));
    fireEvent.click(briefRepo(brief, "Acme/Quiet"));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("Acme/Quiet");
    fireEvent.click(briefRepo(brief, "acme/legacy"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("https://github.com/acme/legacy", "_blank", "noopener,noreferrer");
  });

  it("opens a repository that the search hides from the list", async () => {
    const onOpen = renderRadar(RADAR, [ITEMS[0]!]);
    const brief = await openBrief();
    fireEvent.click(brief.getByTestId("release-cadence-tab-major"));
    fireEvent.click(briefRepo(brief, "Acme/Jump"));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("Acme/Jump");
  });

  it("offers neither tool before the first scan", () => {
    renderRadar({ items: [], seen: {} });
    expect(screen.queryByTestId("release-brief-toggle")).toBeNull();
    expect(screen.queryByTestId("release-feed-open")).toBeNull();
  });
});

describe("feed studio on the radar", () => {
  const preview = () => screen.getByTestId("syndication-feed-code").textContent ?? "";

  it("previews the releases on screen in all three formats", async () => {
    renderRadar();
    fireEvent.click(screen.getByTestId("release-feed-open"));
    await screen.findByTestId("syndication-feed-modal");

    const json = JSON.parse(preview());
    expect(json.version).toBe("https://jsonfeed.org/version/1.1");
    expect(json.items).toHaveLength(3);
    expect(json.items.map((entry: { url: string }) => entry.url)).toContain(ITEMS[1]!.url);

    fireEvent.click(screen.getByRole("tab", { name: "RSS 2.0" }));
    // Only the core writer names the generator.
    expect(preview()).toContain("<generator>Asterism</generator>");
    fireEvent.click(screen.getByRole("tab", { name: "Atom 1.0" }));
    expect(preview()).toContain("asterism#releases</id>");
    expect(preview()).toContain("Acme/Jump v3.0.0");

    fireEvent.click(screen.getByRole("button", { name: "Copy Atom 1.0" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(preview()));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("syndication-feed-modal")).toBeNull());
  });

  it("honours the settings in every format and masks credentials", () => {
    const items = ITEMS.map((entry, index) => ({
      fullName: entry.fullName,
      url: entry.url,
      title: `${entry.fullName} ${entry.tagName}`,
      description: `token ${TOKEN}`,
      publishedAt: daysAgo(index),
    }));
    for (const format of ["jsonfeed", "rss", "atom"] as const) {
      const base = { format, feedTitle: "My feed", feedDescription: "About it", authorName: "Ann Lee", maxItems: 2 };
      const named = buildReleaseFeed(items, { ...base, includeAuthor: true }, "en", daysAgo(0));
      expect(named, format).toContain("My feed");
      expect(named, format).toContain("About it");
      expect(named, format).toContain("Ann Lee");
      expect(named, format).toContain("Acme/Jump");
      expect(named, format).not.toContain("Acme/Calm");
      expect(named, format).not.toContain(TOKEN);
      expect(buildReleaseFeed(items, { ...base, includeAuthor: false }, "en", daysAgo(0))).not.toContain("Ann Lee");
    }
  });
});

it("has its own text in every locale", () => {
  const seen = new Set<string>();
  for (const locale of LOCALES) {
    renderRadar(RADAR, ITEMS, locale);
    seen.add(screen.getByTestId("release-brief-toggle").textContent!);
    seen.add(screen.getByTestId("release-feed-open").textContent!);
    cleanup();
  }
  expect(seen.size).toBe(10);
});
