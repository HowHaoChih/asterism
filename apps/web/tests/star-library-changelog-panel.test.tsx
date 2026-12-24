// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as downloadLib from "../src/lib/download";
import {
  STAR_LIBRARY_CHANGELOG_COPY,
  STAR_LIBRARY_CHANGELOG_LOCALES,
  buildStarLibraryChangelogMarkdown,
  changelogReportFilename,
  changelogRepoUrl,
  formatChangelogCount,
  formatChangelogDelta,
  formatChangelogPercent,
  formatChangelogStars,
  isValidStarRepoFullName,
  redactStarLibraryChangelogSecrets,
  sanitizeChangelogFreeText,
  starLibraryChangelogCopy,
  StarLibraryChangelogPanel,
  type LicenseShiftEventView,
  type StarLibraryChangelogReportView,
  type StarSurgeEventView,
} from "../src/components/StarLibraryChangelogPanel";

vi.mock("../src/lib/download", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/download")>();
  return { ...actual, downloadTextFile: vi.fn(() => undefined) };
});

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(downloadLib.downloadTextFile).mockClear();
});

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/**
 * A fake credential, assembled at run time so that no secret-shaped literal
 * ever reaches the repository (and the push protection never fires).
 */
const FAKE_TOKEN = ["gh", "p_", "A".repeat(36)].join("");

const shift = (
  fullName: string,
  previousLicense = "MIT",
  currentLicense = "BUSL-1.1",
  severity: LicenseShiftEventView["severity"] = "high_risk",
): LicenseShiftEventView => ({ fullName, previousLicense, currentLicense, severity });

const surge = (
  fullName: string,
  deltaStars = 120,
  growthPercent = 12.5,
  previousStars = 960,
  currentStars = 1080,
): StarSurgeEventView => ({
  fullName,
  previousStars,
  currentStars,
  deltaStars,
  growthPercent,
});

const REPORT: StarLibraryChangelogReportView = {
  comparedAt: "2026-05-01T09:30:00.000Z",
  previousCount: 120,
  currentCount: 126,
  addedRepos: ["acme/new-tool", "acme/another-one"],
  removedRepos: ["acme/gone-tool"],
  newlyArchived: ["acme/old-tool"],
  unarchived: ["acme/revived-tool"],
  licenseShifts: [
    shift("acme/new-tool", "MIT", "BUSL-1.1", "high_risk"),
    shift("acme/another-one", "Apache-2.0", "AGPL-3.0", "notable"),
    shift("acme/old-tool", "MIT", "MIT", "relaxed"),
  ],
  starSurges: [surge("acme/new-tool"), surge("acme/another-one", 40, 4.2)],
  newlyTaggedCount: 9,
  hasMaterialChanges: true,
  summaryText: "Three licence shifts and two star surges since the last comparison.",
};

const CALM_REPORT: StarLibraryChangelogReportView = {
  comparedAt: "2026-05-02T09:30:00.000Z",
  previousCount: 120,
  currentCount: 120,
  addedRepos: [],
  removedRepos: [],
  newlyArchived: [],
  unarchived: [],
  licenseShifts: [],
  starSurges: [],
  newlyTaggedCount: 0,
  hasMaterialChanges: false,
};

function renderPanel(props: Partial<Parameters<typeof StarLibraryChangelogPanel>[0]> = {}) {
  return render(
    <StarLibraryChangelogPanel report={REPORT} locale="en" {...props} />,
  );
}

const panel = () => screen.getByTestId("star-library-changelog-panel");
const tabs = () => screen.getAllByRole("tab");
const tab = (name: RegExp) => screen.getByRole("tab", { name });
const filter = (id: string) => screen.getByTestId(`changelog-filter-${id}`);

/* -------------------------------------------------------------------------- */
/* Copy and locales                                                            */
/* -------------------------------------------------------------------------- */

describe("star library changelog copy", () => {
  it("has a copy for every supported locale", () => {
    expect([...STAR_LIBRARY_CHANGELOG_LOCALES]).toEqual([...LOCALES]);
    for (const locale of LOCALES) {
      expect(STAR_LIBRARY_CHANGELOG_COPY[locale].title.length).toBeGreaterThan(0);
    }
  });

  it("speaks Traditional Chinese", () => {
    expect(starLibraryChangelogCopy("zh-TW").title).toBe("星標館藏異動");
  });

  it("speaks Simplified Chinese", () => {
    expect(starLibraryChangelogCopy("zh-CN").title).toBe("星标馆藏异动");
  });

  it("speaks English", () => {
    expect(starLibraryChangelogCopy("en").title).toBe("Star library changelog");
  });

  it("speaks Japanese", () => {
    expect(starLibraryChangelogCopy("ja").title).toBe("スター館の異動");
  });

  it("speaks Korean", () => {
    expect(starLibraryChangelogCopy("ko").title).toBe("스타 보관함 변동");
  });

  it("falls back to English for an unknown locale", () => {
    expect(starLibraryChangelogCopy("fr-FR").title).toBe(
      STAR_LIBRARY_CHANGELOG_COPY.en.title,
    );
  });

  it("falls back to English when no locale is given", () => {
    expect(starLibraryChangelogCopy(undefined).title).toBe(
      STAR_LIBRARY_CHANGELOG_COPY.en.title,
    );
    expect(starLibraryChangelogCopy("").title).toBe(STAR_LIBRARY_CHANGELOG_COPY.en.title);
  });

  it("maps a regional Chinese tag to the right script", () => {
    expect(starLibraryChangelogCopy("zh-Hant-HK").title).toBe(
      STAR_LIBRARY_CHANGELOG_COPY["zh-TW"].title,
    );
    expect(starLibraryChangelogCopy("zh-Hans").title).toBe(
      STAR_LIBRARY_CHANGELOG_COPY["zh-CN"].title,
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Numbers and names                                                           */
/* -------------------------------------------------------------------------- */

describe("star library changelog figures", () => {
  it("formats a count", () => {
    expect(formatChangelogCount(12)).toBe("12");
    expect(formatChangelogCount(0)).toBe("0");
  });

  it("never writes NaN into a count", () => {
    expect(formatChangelogCount(Number.NaN)).toBe("—");
    expect(formatChangelogCount(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatChangelogCount(undefined)).toBe("—");
  });

  it("signs a delta", () => {
    expect(formatChangelogDelta(120)).toBe("+120");
    expect(formatChangelogDelta(-8)).toBe("-8");
    expect(formatChangelogDelta(0)).toBe("0");
  });

  it("never writes NaN into a delta", () => {
    expect(formatChangelogDelta(Number.NaN)).toBe("—");
    expect(formatChangelogDelta(Number.NEGATIVE_INFINITY)).toBe("—");
  });

  it("formats a percentage with one decimal", () => {
    expect(formatChangelogPercent(12.5)).toBe("+12.5%");
    expect(formatChangelogPercent(4.24)).toBe("+4.2%");
    expect(formatChangelogPercent(-1.5)).toBe("-1.5%");
  });

  it("never writes NaN into a percentage", () => {
    expect(formatChangelogPercent(Number.NaN)).toBe("—");
    expect(formatChangelogPercent(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("formats a star count", () => {
    expect(formatChangelogStars(1240)).toBe("1,240");
    expect(formatChangelogStars(Number.NaN)).toBe("—");
  });

  it("accepts a valid owner/repo pair", () => {
    expect(isValidStarRepoFullName("acme/widget")).toBe(true);
    expect(isValidStarRepoFullName("acme/widget.js")).toBe(true);
    expect(isValidStarRepoFullName("acme/widget_test")).toBe(true);
  });

  it("rejects a path with extra segments", () => {
    expect(isValidStarRepoFullName("acme/widget/extra")).toBe(false);
    expect(isValidStarRepoFullName("acme")).toBe(false);
  });

  it("rejects a traversal", () => {
    expect(isValidStarRepoFullName("acme/../etc")).toBe(false);
    expect(isValidStarRepoFullName("../etc/passwd")).toBe(false);
  });

  it("rejects illegal path characters", () => {
    expect(isValidStarRepoFullName("acme/wid get")).toBe(false);
    expect(isValidStarRepoFullName("acme/widget?x=1")).toBe(false);
    expect(isValidStarRepoFullName("acme/widget#frag")).toBe(false);
    expect(isValidStarRepoFullName("acme/wi\ndget")).toBe(false);
    expect(isValidStarRepoFullName(" acme/widget")).toBe(false);
  });

  it("rejects a value that is not a string", () => {
    expect(isValidStarRepoFullName(undefined)).toBe(false);
    expect(isValidStarRepoFullName(42)).toBe(false);
  });

  it("builds a GitHub link", () => {
    expect(changelogRepoUrl("acme/widget")).toBe("https://github.com/acme/widget");
  });

  it("proposes a dated file name", () => {
    expect(changelogReportFilename("2026-05-01T09:30:00.000Z")).toBe(
      "star-library-changelog-2026-05-01.md",
    );
    expect(changelogReportFilename(undefined)).toBe("star-library-changelog-report.md");
  });
});

/* -------------------------------------------------------------------------- */
/* Redaction                                                                   */
/* -------------------------------------------------------------------------- */

describe("star library changelog redaction", () => {
  it("masks a GitHub token shape", () => {
    const masked = redactStarLibraryChangelogSecrets(`token ${FAKE_TOKEN} here`);
    expect(masked).not.toContain(FAKE_TOKEN);
    expect(masked).toContain("[redacted-secret]");
  });

  it("masks a secret assignment", () => {
    const masked = redactStarLibraryChangelogSecrets("api_key = super-secret-value");
    expect(masked).not.toContain("super-secret-value");
    expect(masked).toContain("[redacted-secret]");
  });

  it("masks a private key block", () => {
    const masked = redactStarLibraryChangelogSecrets(
      "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
    );
    expect(masked).not.toContain("abc");
  });

  it("leaves an ordinary sentence alone", () => {
    expect(redactStarLibraryChangelogSecrets("Three licence shifts today.")).toBe(
      "Three licence shifts today.",
    );
  });

  it("drops a link that is not a GitHub repository", () => {
    expect(sanitizeChangelogFreeText("see https://example.com/secret")).not.toContain(
      "https://example.com",
    );
  });

  it("escapes Markdown structure characters in free text", () => {
    const escaped = sanitizeChangelogFreeText("a [b](c)");
    // Every bracket is escaped, so no link syntax can survive.
    expect(escaped).toContain("\\[");
    expect(escaped).not.toMatch(/(?<!\\)\[/);
    expect(escaped).not.toMatch(/(?<!\\)\]/);
  });
});

/* -------------------------------------------------------------------------- */
/* Markdown generator                                                          */
/* -------------------------------------------------------------------------- */

describe("star library changelog Markdown", () => {
  it("starts with the title", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "en").split("\n")[0]).toBe(
      "# Star library changelog",
    );
  });

  it("lists the snapshot size", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "en")).toContain("120 → 126");
  });

  it("counts the changes of every kind", () => {
    const markdown = buildStarLibraryChangelogMarkdown(REPORT, "en");
    expect(markdown).toContain("License changes: 3");
    expect(markdown).toContain("Newly archived: 1");
    expect(markdown).toContain("Star surges: 2");
    expect(markdown).toContain("Newly tagged: 9");
  });

  it("links a repository to GitHub", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "en")).toContain(
      "[acme/new-tool](https://github.com/acme/new-tool)",
    );
  });

  it("only ever links to a GitHub repository", () => {
    const markdown = buildStarLibraryChangelogMarkdown(
      { ...REPORT, addedRepos: ["acme/ok", "../../etc/passwd", "not a repo"] },
      "en",
    );
    const links = [...markdown.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toMatch(/^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
    }
  });

  it("skips a repository name that is not an owner/repo pair", () => {
    const markdown = buildStarLibraryChangelogMarkdown(
      { ...REPORT, addedRepos: ["../../etc/passwd"] },
      "en",
    );
    expect(markdown).not.toContain("etc/passwd");
  });

  it("writes the licence shift with both licences", () => {
    const markdown = buildStarLibraryChangelogMarkdown(REPORT, "en");
    expect(markdown).toContain("MIT → BUSL-1.1");
    expect(markdown).toContain("Apache-2.0 → AGPL-3.0");
  });

  it("names the severity of a licence shift", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "en")).toContain("High risk");
  });

  it("carries the summary of the comparison", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "en")).toContain(
      "Three licence shifts and two star surges",
    );
  });

  it("masks a credential that slipped into the summary", () => {
    const markdown = buildStarLibraryChangelogMarkdown(
      { ...REPORT, summaryText: `leak ${FAKE_TOKEN}` },
      "en",
    );
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain("[redacted-secret]");
  });

  it("writes the star surge with its delta and its growth", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "en")).toContain(
      "Stars gained +120 · Growth +12.5%",
    );
  });

  it("never writes NaN into the report", () => {
    const markdown = buildStarLibraryChangelogMarkdown(
      {
        ...REPORT,
        starSurges: [
          {
            fullName: "acme/broken",
            previousStars: Number.NaN,
            currentStars: Number.NaN,
            deltaStars: Number.NaN,
            growthPercent: Number.NaN,
          },
        ],
      },
      "en",
    );
    expect(markdown).not.toContain("NaN");
    expect(markdown).not.toContain("Infinity");
  });

  it("writes the membership lists", () => {
    const markdown = buildStarLibraryChangelogMarkdown(REPORT, "en");
    expect(markdown).toContain("## Added");
    expect(markdown).toContain("## Removed");
    expect(markdown).toContain("[acme/gone-tool](https://github.com/acme/gone-tool)");
  });

  it("uses the language of the panel", () => {
    expect(buildStarLibraryChangelogMarkdown(REPORT, "zh-TW")).toContain("# 星標館藏異動");
  });
});

/* -------------------------------------------------------------------------- */
/* Panel rendering                                                             */
/* -------------------------------------------------------------------------- */

describe("StarLibraryChangelogPanel", () => {
  it("shows the panel with its title", () => {
    renderPanel();
    expect(panel()).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Star library changelog",
    );
  });

  it("gives the panel an accessible name", () => {
    renderPanel();
    expect(panel().getAttribute("aria-label")).toBe("Star library changelog");
  });

  it("shows the snapshot size in the KPI bar", () => {
    renderPanel();
    expect(screen.getByTestId("changelog-kpi-snapshot").textContent).toBe("120 → 126");
  });

  it("counts the changes in the KPI bar", () => {
    renderPanel();
    expect(screen.getByTestId("changelog-kpi-licenses").textContent).toBe("3");
    expect(screen.getByTestId("changelog-kpi-archived").textContent).toBe("1");
    expect(screen.getByTestId("changelog-kpi-surges").textContent).toBe("2");
  });

  it("shows the summary of the comparison", () => {
    renderPanel();
    expect(screen.getByTestId("star-library-changelog-summary").textContent).toContain(
      "Three licence shifts",
    );
  });

  it("omits the summary when the report has none", () => {
    renderPanel({ report: { ...REPORT, summaryText: undefined } });
    expect(screen.queryByTestId("star-library-changelog-summary")).toBeNull();
  });

  it("shows a quiet state when nothing material changed", () => {
    renderPanel({ report: CALM_REPORT });
    expect(screen.getByTestId("star-library-changelog-calm")).toBeTruthy();
    expect(screen.getByTestId("star-library-changelog-calm").textContent).toContain(
      "No material changes",
    );
  });

  it("keeps the tabs away in the quiet state", () => {
    renderPanel({ report: CALM_REPORT });
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  it("still offers the report in the quiet state", () => {
    renderPanel({ report: CALM_REPORT });
    expect(screen.getByTestId("star-library-changelog-download")).toBeTruthy();
    expect(screen.getByTestId("star-library-changelog-copy")).toBeTruthy();
  });

  it("shows four tabs", () => {
    renderPanel();
    expect(tabs()).toHaveLength(4);
    expect(tabs().map((node) => node.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
  });

  it("switches to the archived tab on a click", () => {
    renderPanel();
    fireEvent.click(tab(/Archived/));
    expect(tab(/Archived/).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("star-library-changelog-section-archived")).toBeTruthy();
  });

  it("switches to the surges tab on a click", () => {
    renderPanel();
    fireEvent.click(tab(/Surges/));
    expect(screen.getByTestId("star-library-changelog-section-surges")).toBeTruthy();
  });

  it("switches to the membership tab on a click", () => {
    renderPanel();
    fireEvent.click(tab(/Membership/));
    expect(screen.getByTestId("star-library-changelog-section-membership")).toBeTruthy();
  });

  it("moves to the next tab with the right arrow", () => {
    renderPanel();
    fireEvent.keyDown(tab(/Licenses/), { key: "ArrowRight" });
    expect(tab(/Archived/).getAttribute("aria-selected")).toBe("true");
  });

  it("moves to the previous tab with the left arrow", () => {
    renderPanel();
    fireEvent.click(tab(/Archived/));
    fireEvent.keyDown(tab(/Archived/), { key: "ArrowLeft" });
    expect(tab(/Licenses/).getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around at the end of the tab strip", () => {
    renderPanel();
    fireEvent.click(tab(/Membership/));
    fireEvent.keyDown(tab(/Membership/), { key: "ArrowRight" });
    expect(tab(/Licenses/).getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home", () => {
    renderPanel();
    fireEvent.click(tab(/Surges/));
    fireEvent.keyDown(tab(/Surges/), { key: "Home" });
    expect(tab(/Licenses/).getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last tab with End", () => {
    renderPanel();
    fireEvent.keyDown(tab(/Licenses/), { key: "End" });
    expect(tab(/Membership/).getAttribute("aria-selected")).toBe("true");
  });

  it("shows the licence shift with both licences", () => {
    renderPanel();
    const rows = screen.getAllByTestId("changelog-license-row");
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain("MIT");
    expect(rows[0].textContent).toContain("BUSL-1.1");
  });

  it("marks the severity of a licence shift in words", () => {
    renderPanel();
    const badges = screen.getAllByTestId("changelog-license-severity");
    expect(badges[0].textContent).toContain("High risk");
    expect(badges[1].textContent).toContain("Notable");
    expect(badges[2].textContent).toContain("Relaxed");
  });

  it("starts with every licence filter pressed off except the first", () => {
    renderPanel();
    expect(filter("all").getAttribute("aria-pressed")).toBe("true");
    expect(filter("high_risk").getAttribute("aria-pressed")).toBe("false");
  });

  it("filters the licence shifts by severity", () => {
    renderPanel();
    fireEvent.click(filter("high_risk"));
    const rows = screen.getAllByTestId("changelog-license-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-severity")).toBe("high_risk");
  });

  it("filters the licence shifts to the notable ones", () => {
    renderPanel();
    fireEvent.click(filter("notable"));
    const rows = screen.getAllByTestId("changelog-license-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-severity")).toBe("notable");
  });

  it("filters the licence shifts to the relaxed ones", () => {
    renderPanel();
    fireEvent.click(filter("relaxed"));
    const rows = screen.getAllByTestId("changelog-license-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-severity")).toBe("relaxed");
  });

  it("puts the pressed filter back on the first pill", () => {
    renderPanel();
    fireEvent.click(filter("high_risk"));
    expect(filter("high_risk").getAttribute("aria-pressed")).toBe("true");
    expect(filter("all").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows every licence shift again when the filter is released", () => {
    renderPanel();
    fireEvent.click(filter("high_risk"));
    fireEvent.click(filter("all"));
    expect(screen.getAllByTestId("changelog-license-row")).toHaveLength(3);
  });

  it("says when no licence changed", () => {
    renderPanel({ report: { ...REPORT, licenseShifts: [] } });
    expect(screen.getByTestId("changelog-licenses-empty")).toBeTruthy();
  });

  it("lists the newly archived projects", () => {
    renderPanel();
    fireEvent.click(tab(/Archived/));
    const rows = screen.getAllByTestId("changelog-archived-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("acme/old-tool");
  });

  it("lists the projects that were unarchived again", () => {
    renderPanel();
    fireEvent.click(tab(/Archived/));
    const rows = screen.getAllByTestId("changelog-unarchived-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("acme/revived-tool");
  });

  it("says when nothing was archived", () => {
    renderPanel({ report: { ...REPORT, newlyArchived: [] } });
    fireEvent.click(tab(/Archived/));
    expect(screen.getByTestId("changelog-archived-empty")).toBeTruthy();
  });

  it("says when nothing was unarchived", () => {
    renderPanel({ report: { ...REPORT, unarchived: [] } });
    fireEvent.click(tab(/Archived/));
    expect(screen.getByTestId("changelog-unarchived-empty")).toBeTruthy();
  });

  it("shows the star surge with its delta and its growth", () => {
    renderPanel();
    fireEvent.click(tab(/Surges/));
    const rows = screen.getAllByTestId("changelog-surge-row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByTestId("changelog-surge-delta").textContent).toBe("+120");
    expect(within(rows[0]).getByTestId("changelog-surge-growth").textContent).toBe("+12.5%");
  });

  it("never writes NaN into a star surge", () => {
    renderPanel({
      report: {
        ...REPORT,
        starSurges: [
          {
            fullName: "acme/broken",
            previousStars: Number.NaN,
            currentStars: Number.NaN,
            deltaStars: Number.NaN,
            growthPercent: Number.NaN,
          },
        ],
      },
    });
    fireEvent.click(tab(/Surges/));
    const row = screen.getByTestId("changelog-surge-row");
    expect(row.textContent).not.toContain("NaN");
    expect(within(row).getByTestId("changelog-surge-delta").textContent).toBe("—");
    expect(within(row).getByTestId("changelog-surge-growth").textContent).toBe("—");
  });

  it("says when no project surged", () => {
    renderPanel({ report: { ...REPORT, starSurges: [] } });
    fireEvent.click(tab(/Surges/));
    expect(screen.getByTestId("changelog-surges-empty")).toBeTruthy();
  });

  it("lists the projects that were starred", () => {
    renderPanel();
    fireEvent.click(tab(/Membership/));
    const rows = screen.getAllByTestId("changelog-added-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("acme/new-tool");
  });

  it("lists the projects that were unstarred", () => {
    renderPanel();
    fireEvent.click(tab(/Membership/));
    const rows = screen.getAllByTestId("changelog-removed-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("acme/gone-tool");
  });

  it("says when nothing was starred", () => {
    renderPanel({ report: { ...REPORT, addedRepos: [] } });
    fireEvent.click(tab(/Membership/));
    expect(screen.getByTestId("changelog-added-empty")).toBeTruthy();
  });

  it("says when nothing was unstarred", () => {
    renderPanel({ report: { ...REPORT, removedRepos: [] } });
    fireEvent.click(tab(/Membership/));
    expect(screen.getByTestId("changelog-removed-empty")).toBeTruthy();
  });

  it("reports the repository the user picked", () => {
    const onSelectRepo = vi.fn();
    renderPanel({ onSelectRepo });
    fireEvent.click(screen.getAllByTestId("changelog-license-repo")[0]);
    expect(onSelectRepo).toHaveBeenCalledWith("acme/new-tool");
  });

  it("refuses a repository name that is not an owner/repo pair", () => {
    const onSelectRepo = vi.fn();
    renderPanel({ report: { ...REPORT, addedRepos: ["../../etc/passwd"] }, onSelectRepo });
    fireEvent.click(tab(/Membership/));
    const entry = screen.getByTestId("changelog-added-repo");
    expect(entry.tagName).not.toBe("BUTTON");
    fireEvent.click(entry);
    expect(onSelectRepo).not.toHaveBeenCalled();
  });

  it("shows the repository as plain text when there is no handler", () => {
    renderPanel();
    const entry = screen.getAllByTestId("changelog-license-repo")[0];
    expect(entry.tagName).not.toBe("BUTTON");
    expect(entry.textContent).toBe("acme/new-tool");
  });
});

/* -------------------------------------------------------------------------- */
/* Copy and download                                                           */
/* -------------------------------------------------------------------------- */

describe("StarLibraryChangelogPanel — copy and download", () => {
  it("copies the built-in Markdown to the clipboard", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderPanel();
    fireEvent.click(screen.getByTestId("star-library-changelog-copy"));
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain("# Star library changelog");
    vi.unstubAllGlobals();
  });

  it("hands the Markdown to an external copier instead", async () => {
    const onCopyMarkdown = vi.fn((_markdown: string) => undefined);
    renderPanel({ onCopyMarkdown });
    fireEvent.click(screen.getByTestId("star-library-changelog-copy"));
    await vi.waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledTimes(1));
    expect(onCopyMarkdown.mock.calls[0][0]).toContain("# Star library changelog");
  });

  it("uses the Markdown of an external formatter", () => {
    const onFormatMarkdown = vi.fn((_report: StarLibraryChangelogReportView) => "# Custom report");
    const onCopyMarkdown = vi.fn((_markdown: string) => undefined);
    renderPanel({ onFormatMarkdown, onCopyMarkdown });
    fireEvent.click(screen.getByTestId("star-library-changelog-copy"));
    expect(onFormatMarkdown).toHaveBeenCalledWith(REPORT);
    expect(onCopyMarkdown.mock.calls[0][0]).toBe("# Custom report");
  });

  it("reports a refused clipboard", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    renderPanel();
    fireEvent.click(screen.getByTestId("star-library-changelog-copy"));
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Copy failed"),
    );
    vi.unstubAllGlobals();
  });

  it("reports a missing clipboard", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    renderPanel();
    fireEvent.click(screen.getByTestId("star-library-changelog-copy"));
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Copy failed"),
    );
    vi.unstubAllGlobals();
  });

  it("hands the report to an external downloader", () => {
    const onDownloadMarkdown = vi.fn((_markdown: string, _filename: string) => undefined);
    renderPanel({ onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("star-library-changelog-download"));
    expect(onDownloadMarkdown).toHaveBeenCalledTimes(1);
    const [markdown, filename] = onDownloadMarkdown.mock.calls[0];
    expect(markdown).toContain("# Star library changelog");
    expect(filename).toBe("star-library-changelog-2026-05-01.md");
  });

  it("falls back to the browser download", () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("star-library-changelog-download"));
    expect(downloadLib.downloadTextFile).toHaveBeenCalledTimes(1);
    const options = vi.mocked(downloadLib.downloadTextFile).mock.calls[0][0];
    expect(options.filename).toBe("star-library-changelog-2026-05-01.md");
    expect(options.content).toContain("# Star library changelog");
  });
});

/* -------------------------------------------------------------------------- */
/* Accessibility                                                               */
/* -------------------------------------------------------------------------- */

describe("StarLibraryChangelogPanel — accessibility", () => {
  it("speaks Traditional Chinese", () => {
    renderPanel({ locale: "zh-TW" });
    expect(panel().textContent).toContain("星標館藏異動");
  });

  it("speaks Simplified Chinese", () => {
    renderPanel({ locale: "zh-CN" });
    expect(panel().textContent).toContain("星标馆藏异动");
  });

  it("speaks English", () => {
    renderPanel({ locale: "en" });
    expect(panel().textContent).toContain("Star library changelog");
  });

  it("speaks Japanese", () => {
    renderPanel({ locale: "ja" });
    expect(panel().textContent).toContain("スター館の異動");
  });

  it("speaks Korean", () => {
    renderPanel({ locale: "ko" });
    expect(panel().textContent).toContain("스타 보관함 변동");
  });

  it("falls back to English for an unknown locale", () => {
    renderPanel({ locale: "fr-FR" });
    expect(panel().textContent).toContain("Star library changelog");
  });

  it("gives every button a type", () => {
    renderPanel({ onSelectRepo: vi.fn() });
    const buttons = [...panel().querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(4);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the accessible name of every button inside its visible text", () => {
    renderPanel({ onSelectRepo: vi.fn() });
    for (const button of [...panel().querySelectorAll("button")]) {
      const label = button.getAttribute("aria-label") ?? "";
      const visible = (button.textContent ?? "").trim();
      if (!label) continue;
      expect(label.length).toBeGreaterThan(0);
      expect(label).toContain(visible);
    }
  });

  it("keeps the full name of a long project in the title", () => {
    const long = "a-very-long-owner/a-very-long-repository-name-for-chrome";
    renderPanel({
      report: { ...REPORT, addedRepos: [long] },
      onSelectRepo: vi.fn(),
    });
    fireEvent.click(tab(/Membership/));
    const entry = screen.getByTestId("changelog-added-repo");
    expect(entry.getAttribute("title")).toBe(long);
    expect(entry.textContent).toContain(long);
  });

  it("escapes a hostile repository name instead of rendering it", () => {
    const hostile = '<script>alert("x")</script>';
    renderPanel({
      report: { ...REPORT, addedRepos: [hostile] },
      onSelectRepo: vi.fn(),
    });
    fireEvent.click(tab(/Membership/));
    expect(panel().querySelector("script")).toBeNull();
    expect(panel().textContent).toContain(hostile);
  });

  it("escapes a hostile summary instead of rendering it", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    renderPanel({ report: { ...REPORT, summaryText: hostile } });
    expect(panel().querySelector("img")).toBeNull();
    expect(panel().textContent).toContain(hostile);
  });

  it("masks a credential that slipped into the summary", () => {
    renderPanel({ report: { ...REPORT, summaryText: `leak ${FAKE_TOKEN}` } });
    const summary = screen.getByTestId("star-library-changelog-summary");
    expect(summary.textContent).not.toContain(FAKE_TOKEN);
    expect(summary.textContent).toContain("[redacted-secret]");
  });

  it("never writes markup into the page by hand", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/StarLibraryChangelogPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("carries no hard-coded colour", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/StarLibraryChangelogPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("lays the panel out without horizontal overflow on a 390px phone", () => {
    renderPanel();
    expect(panel().className).toContain("w-full");
    expect(panel().className).toContain("min-w-0");
    expect(panel().className).toContain("overflow-hidden");
    expect(screen.getByTestId("star-library-changelog-tabs").className).toContain(
      "overflow-x-auto",
    );
  });

  it("connects the tabs with the panel", () => {
    renderPanel();
    const panelNode = screen.getByTestId("star-library-changelog-section-licenses");
    expect(panelNode.getAttribute("role")).toBe("tabpanel");
    expect(tab(/Licenses/).getAttribute("aria-controls")).toBe(
      panelNode.getAttribute("id"),
    );
  });
});
