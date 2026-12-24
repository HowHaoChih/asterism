// @vitest-environment happy-dom
/**
 * The weekly upgrade brief panel: four views, the cadence capsules, the
 * redacted Markdown brief and the accessibility rules it promises.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  ReleaseCadenceBriefPanel,
  briefFilename,
  briefPanelCopy,
  buildFallbackMarkdown,
  formatCadenceDays,
  isValidRepoFullName,
  maskSensitiveText,
  type RepoReleaseCadenceProfileView,
  type ReleaseCadenceBriefPanelProps,
  type WeeklyUpgradeBriefReportView,
} from "../src/components/ReleaseCadenceBriefPanel";

afterEach(() => {
  cleanup();
  // The built-in download mounts a temporary link in the document body.
  for (const link of Array.from(document.body.querySelectorAll("a[download]"))) link.remove();
});

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/**
 * A credential that is built at run time.
 *
 * The literal never reaches the repository, so the push protection of the
 * forge cannot mistake the fixture for a leaked token.
 */
const FAKE_TOKEN = ["gh", "p_", "A".repeat(36)].join("");

const profile = (
  overrides: Partial<RepoReleaseCadenceProfileView> = {},
): RepoReleaseCadenceProfileView => ({
  fullName: "acme/rocket",
  language: "TypeScript",
  archived: false,
  stableReleaseCount: 12,
  prereleaseCount: 2,
  latestStableTag: "v1.4.0",
  latestReleaseTag: "v1.5.0-rc.1",
  latestPublishedAt: "2026-12-01T10:00:00Z",
  daysSinceLastRelease: 12,
  medianIntervalDays: 14,
  nextExpectedReleaseIso: null,
  cadenceTier: "regular",
  priority: "routine_update",
  majorJumpPending: false,
  securityFlagged: false,
  ...overrides,
});

const SECURITY = profile({
  fullName: "acme/fortress",
  cadenceTier: "rapid",
  priority: "urgent_security",
  securityFlagged: true,
  daysSinceLastRelease: 3,
  medianIntervalDays: 7,
});

const MAJOR = profile({
  fullName: "acme/beacon",
  cadenceTier: "seasonal",
  priority: "major_upgrade",
  majorJumpPending: true,
  daysSinceLastRelease: 40,
  medianIntervalDays: 60,
  latestStableTag: "v3.1.0",
});

const STALE = profile({
  fullName: "acme/quiet-pond",
  cadenceTier: "stale",
  priority: "stale_audit",
  archived: true,
  daysSinceLastRelease: 400,
  medianIntervalDays: 180,
  latestStableTag: "v0.9.0",
});

const REPORT: WeeklyUpgradeBriefReportView = {
  evaluatedAt: "2026-12-24T02:00:00Z",
  totalRepos: 3,
  profiles: [SECURITY, MAJOR, STALE],
  cadenceCounts: { rapid: 1, regular: 0, seasonal: 1, sporadic: 0, stale: 1 },
  urgentSecurityRepos: [SECURITY],
  majorUpgradeRepos: [MAJOR],
  staleAuditRepos: [STALE],
  summaryText: "Three projects need a look this week.",
};

function renderPanel(props: Partial<ReleaseCadenceBriefPanelProps> = {}) {
  return render(<ReleaseCadenceBriefPanel report={REPORT} locale="en" {...props} />);
}

const panel = () => screen.getByTestId("release-cadence-brief-panel");
const tabs = () => screen.getAllByRole("tab");
const rows = () => screen.queryAllByTestId("release-cadence-row");
const tab = (id: string) => screen.getByTestId(`release-cadence-tab-${id}`);
const capsule = (id: string) => screen.getByTestId(`release-cadence-capsule-${id}`);
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement!, { key, ...init });

function source(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(resolve(here, "../src/components/ReleaseCadenceBriefPanel.tsx"), "utf8");
}

describe("brief copy", () => {
  it("falls back to English for an unknown locale", () => {
    expect(briefPanelCopy("xx-XX").title).toBe(briefPanelCopy("en").title);
  });

  it("falls back to English for a missing locale", () => {
    expect(briefPanelCopy(undefined).title).toBe(briefPanelCopy("en").title);
  });

  it("ships a complete copy for every supported locale", () => {
    for (const locale of LOCALES) {
      const copy = briefPanelCopy(locale);
      for (const value of [
        copy.title,
        copy.subtitle,
        copy.kpiTotal,
        copy.kpiUrgent,
        copy.kpiMajor,
        copy.kpiStale,
        copy.copyButton,
        copy.downloadButton,
        copy.tabUrgent,
        copy.tabMajor,
        copy.tabStale,
        copy.tabAll,
        copy.cadenceAll,
        copy.medianInterval,
        copy.daysSince,
        copy.openDetails,
        copy.empty.urgent,
        copy.empty.major,
        copy.empty.stale,
        copy.empty.all,
        copy.emptyTotal,
      ]) {
        expect(value.length).toBeGreaterThan(0);
      }
      for (const tier of ["rapid", "regular", "seasonal", "sporadic", "stale"] as const) {
        expect(copy.cadence[tier].length).toBeGreaterThan(0);
      }
      expect(copy.flags.major.length).toBeGreaterThan(0);
      expect(copy.flags.security.length).toBeGreaterThan(0);
      expect(copy.flags.archived.length).toBeGreaterThan(0);
    }
  });

  it("keeps the traditional and the simplified Chinese apart", () => {
    expect(briefPanelCopy("zh-TW").title).not.toBe(briefPanelCopy("zh-CN").title);
    expect(briefPanelCopy("ja").title).not.toBe(briefPanelCopy("ko").title);
  });
});

describe("helpers", () => {
  it("accepts a GitHub owner and repository", () => {
    expect(isValidRepoFullName("acme/rocket")).toBe(true);
  });

  it("rejects a name without a repository", () => {
    expect(isValidRepoFullName("rocket")).toBe(false);
  });

  it("rejects a name with a space", () => {
    expect(isValidRepoFullName("acme/my rocket")).toBe(false);
  });

  it("rejects a path with three segments", () => {
    expect(isValidRepoFullName("acme/rocket/extra")).toBe(false);
  });

  it("rejects anything that is not a string", () => {
    expect(isValidRepoFullName(undefined)).toBe(false);
    expect(isValidRepoFullName(null)).toBe(false);
    expect(isValidRepoFullName(42)).toBe(false);
  });

  it("rounds a day count", () => {
    expect(formatCadenceDays(14.4)).toBe("14");
    expect(formatCadenceDays(14.6)).toBe("15");
  });

  it("never writes NaN into a day count", () => {
    expect(formatCadenceDays(Number.NaN)).toBe("—");
    expect(formatCadenceDays(Number.POSITIVE_INFINITY)).toBe("—");
  });

  it("shows a dash for a missing day count", () => {
    expect(formatCadenceDays(null)).toBe("—");
    expect(formatCadenceDays(undefined)).toBe("—");
  });

  it("shows a dash for a negative day count", () => {
    expect(formatCadenceDays(-3)).toBe("—");
  });

  it("masks a token that looks like a credential", () => {
    const masked = maskSensitiveText(`tag ${FAKE_TOKEN}`);
    expect(masked).not.toContain("A".repeat(36));
    expect(masked).toContain("***");
  });

  it("masks a key assignment", () => {
    expect(maskSensitiveText("api_key=abcdef123456")).toContain("api_key=***");
  });

  it("leaves an ordinary tag alone", () => {
    expect(maskSensitiveText("v1.4.0")).toBe("v1.4.0");
  });

  it("names the brief after the day of the report", () => {
    expect(briefFilename("2026-12-24T02:00:00Z")).toBe("weekly-upgrade-brief-2026-12-24.md");
  });

  it("falls back to a plain name for an unusable date", () => {
    expect(briefFilename("not-a-date")).toBe("weekly-upgrade-brief.md");
    expect(briefFilename(undefined)).toBe("weekly-upgrade-brief.md");
  });
});

describe("overview", () => {
  it("shows the title and the subtitle of the brief", () => {
    renderPanel();
    expect(screen.getByText(briefPanelCopy("en").title)).toBeTruthy();
    expect(screen.getByText(briefPanelCopy("en").subtitle)).toBeTruthy();
  });

  it("names the region after its heading", () => {
    renderPanel();
    const heading = screen.getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(panel());
  });

  it("shows the four overview numbers", () => {
    renderPanel();
    expect(within(screen.getByTestId("release-cadence-kpi-total")).getByText("3")).toBeTruthy();
    expect(within(screen.getByTestId("release-cadence-kpi-urgent")).getByText("1")).toBeTruthy();
    expect(within(screen.getByTestId("release-cadence-kpi-major")).getByText("1")).toBeTruthy();
    expect(within(screen.getByTestId("release-cadence-kpi-stale")).getByText("1")).toBeTruthy();
  });

  it("falls back to the profile count when the total is not a number", () => {
    renderPanel({
      report: { ...REPORT, totalRepos: Number.NaN },
    });
    expect(within(screen.getByTestId("release-cadence-kpi-total")).getByText("3")).toBeTruthy();
  });

  it("disables the brief buttons when nothing is tracked", () => {
    renderPanel({
      report: { ...REPORT, totalRepos: 0, profiles: [], urgentSecurityRepos: [], majorUpgradeRepos: [], staleAuditRepos: [] },
    });
    expect((screen.getByTestId("release-cadence-copy") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("release-cadence-download") as HTMLButtonElement).disabled).toBe(true);
  });

  it("says so when nothing is tracked", () => {
    renderPanel({
      report: { ...REPORT, totalRepos: 0, profiles: [], urgentSecurityRepos: [], majorUpgradeRepos: [], staleAuditRepos: [] },
    });
    expect(screen.getByTestId("release-cadence-empty-total")).toBeTruthy();
  });

  it("shows the summary of the report", () => {
    renderPanel();
    expect(screen.getByTestId("release-cadence-summary").textContent).toContain(
      "Three projects need a look this week.",
    );
  });

  it("builds a summary when the report has none", () => {
    renderPanel({ report: { ...REPORT, summaryText: undefined } });
    expect(screen.getByTestId("release-cadence-summary").textContent).toContain("3 tracked projects");
  });
});

describe("views", () => {
  it("opens on the security view", () => {
    renderPanel();
    expect(tab("urgent").getAttribute("aria-selected")).toBe("true");
  });

  it("opens on the major view when nothing is urgent", () => {
    renderPanel({ report: { ...REPORT, urgentSecurityRepos: [] } });
    expect(tab("major").getAttribute("aria-selected")).toBe("true");
  });

  it("opens on the stale view when only stale projects wait", () => {
    renderPanel({
      report: { ...REPORT, urgentSecurityRepos: [], majorUpgradeRepos: [] },
    });
    expect(tab("stale").getAttribute("aria-selected")).toBe("true");
  });

  it("opens on the full view when only the profiles are known", () => {
    renderPanel({
      report: { ...REPORT, urgentSecurityRepos: [], majorUpgradeRepos: [], staleAuditRepos: [] },
    });
    expect(tab("all").getAttribute("aria-selected")).toBe("true");
  });

  it("gives the tab list an accessible name", () => {
    renderPanel();
    expect(screen.getByRole("tablist", { name: briefPanelCopy("en").tabsAriaLabel })).toBeTruthy();
  });

  it("marks exactly one tab as selected", () => {
    renderPanel();
    expect(tabs().map((item) => item.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
      "false",
      "false",
    ]);
  });

  it("keeps a single tab stop", () => {
    renderPanel();
    expect(tabs().map((item) => item.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it("switches to the major view on a click", () => {
    renderPanel();
    fireEvent.click(tab("major"));
    expect(tab("major").getAttribute("aria-selected")).toBe("true");
    expect(rows()[0].getAttribute("data-repo")).toBe("acme/beacon");
  });

  it("switches to the stale view on a click", () => {
    renderPanel();
    fireEvent.click(tab("stale"));
    expect(tab("stale").getAttribute("aria-selected")).toBe("true");
    expect(rows()[0].getAttribute("data-repo")).toBe("acme/quiet-pond");
  });

  it("switches to the full view on a click", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    expect(tab("all").getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(3);
  });

  it("switches back to the security view on a click", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    fireEvent.click(tab("urgent"));
    expect(tab("urgent").getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(1);
  });

  it("links the panel to its tab", () => {
    renderPanel();
    const panelElement = screen.getByTestId("release-cadence-tabpanel");
    expect(panelElement.getAttribute("aria-labelledby")).toBe(tab("urgent").id);
    expect(tab("urgent").getAttribute("aria-controls")).toBe(panelElement.id);
  });

  it("moves to the next view with the right arrow", () => {
    renderPanel();
    tab("urgent").focus();
    press("ArrowRight");
    expect(tab("major").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around at the end of the tab strip", () => {
    renderPanel();
    tab("all").focus();
    press("ArrowRight");
    expect(tab("urgent").getAttribute("aria-selected")).toBe("true");
  });

  it("moves to the previous view with the left arrow", () => {
    renderPanel();
    tab("major").focus();
    press("ArrowLeft");
    expect(tab("urgent").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around at the start of the tab strip", () => {
    renderPanel();
    tab("urgent").focus();
    press("ArrowLeft");
    expect(tab("all").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first view with the home key", () => {
    renderPanel();
    tab("all").focus();
    press("Home");
    expect(tab("urgent").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last view with the end key", () => {
    renderPanel();
    tab("urgent").focus();
    press("End");
    expect(tab("all").getAttribute("aria-selected")).toBe("true");
  });

  it("ignores the arrow keys when a modifier is held", () => {
    renderPanel();
    tab("urgent").focus();
    press("ArrowRight", { shiftKey: true });
    expect(tab("urgent").getAttribute("aria-selected")).toBe("true");
  });
});

describe("project rows", () => {
  it("lists the urgent project", () => {
    renderPanel();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].getAttribute("data-repo")).toBe("acme/fortress");
  });

  it("lists the major project", () => {
    renderPanel();
    fireEvent.click(tab("major"));
    expect(rows()[0].getAttribute("data-repo")).toBe("acme/beacon");
  });

  it("lists the stale project", () => {
    renderPanel();
    fireEvent.click(tab("stale"));
    expect(rows()[0].getAttribute("data-repo")).toBe("acme/quiet-pond");
  });

  it("lists every project in the full view", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    expect(rows().map((row) => row.getAttribute("data-repo"))).toEqual([
      "acme/fortress",
      "acme/beacon",
      "acme/quiet-pond",
    ]);
  });

  it("shows the latest stable tag", () => {
    renderPanel();
    expect(screen.getByTestId("release-cadence-tag").textContent).toBe("v1.4.0");
  });

  it("shows the cadence of the project", () => {
    renderPanel();
    expect(screen.getByTestId("release-cadence-cadence").textContent).toBe("Rapid");
  });

  it("prefers the cadence label of the profile", () => {
    renderPanel({
      report: {
        ...REPORT,
        urgentSecurityRepos: [profile({ fullName: "acme/rocket", cadenceLabel: "每週出貨" })],
      },
    });
    expect(screen.getByTestId("release-cadence-cadence").textContent).toBe("每週出貨");
  });

  it("shows the median interval", () => {
    renderPanel();
    expect(screen.getByTestId("release-cadence-interval").textContent).toContain("7 days");
  });

  it("shows the days since the last release", () => {
    renderPanel();
    expect(screen.getByTestId("release-cadence-days").textContent).toContain("3 days");
  });

  it("shows when the next release is expected, and that it is late", () => {
    const next = (iso: unknown, locale = "en") => {
      cleanup();
      const row = profile({ fullName: "acme/next", nextExpectedReleaseIso: iso as string });
      const report = { ...REPORT, evaluatedAt: "2026-06-10T08:00:00.000Z", profiles: [row], urgentSecurityRepos: [row] };
      renderPanel({ report, locale });
      return screen.queryByTestId("release-cadence-next")?.textContent;
    };
    expect(next("2026-06-20T00:00:00.000Z")).toBe("Next expected 2026-06-20");
    expect(next("2026-06-10T00:00:00.000Z")).toBe("Next expected 2026-06-10");
    expect(next("2026-06-01T00:00:00.000Z")).toBe("Next expected 2026-06-01 (overdue)");
    const texts = ["en", "zh-TW", "zh-CN", "ja", "ko"].map((locale) => next("2026-06-01T00:00:00.000Z", locale));
    expect(new Set(texts).size).toBe(5);
    expect(next("2026-06-01T00:00:00.000Z", "fr")).toBe(texts[0]);
    for (const none of [null, undefined, "", "soon", 5]) expect(next(none)).toBeUndefined();
  });

  it("shows a dash for a median interval that is not a number", () => {
    renderPanel({
      report: {
        ...REPORT,
        urgentSecurityRepos: [profile({ medianIntervalDays: Number.NaN })],
      },
    });
    expect(screen.getByTestId("release-cadence-interval").textContent).toContain("—");
  });

  it("shows a dash for a day count that is not a number", () => {
    renderPanel({
      report: {
        ...REPORT,
        urgentSecurityRepos: [profile({ daysSinceLastRelease: Number.NaN })],
      },
    });
    expect(screen.getByTestId("release-cadence-days").textContent).toContain("—");
  });

  it("marks a major version jump", () => {
    renderPanel();
    fireEvent.click(tab("major"));
    expect(screen.getByTestId("release-cadence-flag-major")).toBeTruthy();
  });

  it("marks a security flag", () => {
    renderPanel();
    expect(screen.getByTestId("release-cadence-flag-security")).toBeTruthy();
  });

  it("marks an archived project", () => {
    renderPanel();
    fireEvent.click(tab("stale"));
    expect(screen.getByTestId("release-cadence-flag-archived")).toBeTruthy();
  });

  it("shows no flag when there is nothing to flag", () => {
    renderPanel();
    expect(screen.queryByTestId("release-cadence-flag-major")).toBeNull();
    expect(screen.queryByTestId("release-cadence-flag-archived")).toBeNull();
  });

  it("tells the host which project was picked", () => {
    const onSelectRepo = vi.fn();
    renderPanel({ onSelectRepo });
    fireEvent.click(screen.getByTestId("release-cadence-repo"));
    expect(onSelectRepo).toHaveBeenCalledWith("acme/fortress");
  });

  it("drops a project whose name is not an owner and a repository", () => {
    renderPanel({
      report: {
        ...REPORT,
        urgentSecurityRepos: [profile({ fullName: "not a repository" })],
      },
    });
    fireEvent.click(tab("urgent"));
    expect(rows()).toHaveLength(0);
    expect(screen.getByTestId("release-cadence-empty")).toBeTruthy();
    expect(within(screen.getByTestId("release-cadence-kpi-urgent")).getByText("0")).toBeTruthy();
  });

  it("drops an invalid project from the full view", () => {
    renderPanel({
      report: {
        ...REPORT,
        profiles: [profile({ fullName: "acme/ok" }), profile({ fullName: "broken//name" })],
      },
    });
    fireEvent.click(tab("all"));
    expect(rows()).toHaveLength(1);
  });

  it("escapes a hostile tag instead of rendering it", () => {
    renderPanel({
      report: {
        ...REPORT,
        urgentSecurityRepos: [profile({ latestStableTag: '<img src=x onerror="alert(1)">' })],
      },
    });
    expect(panel().querySelector("img")).toBeNull();
    expect(screen.getByTestId("release-cadence-tag").textContent).toContain("<img");
  });
});

describe("cadence capsules", () => {
  it("offers the five cadences and the full list", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    for (const id of ["all", "rapid", "regular", "seasonal", "sporadic", "stale"]) {
      expect(capsule(id)).toBeTruthy();
    }
  });

  it("marks the active capsule", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    expect(capsule("all").getAttribute("aria-pressed")).toBe("true");
    expect(capsule("rapid").getAttribute("aria-pressed")).toBe("false");
  });

  it("filters the list by cadence", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    fireEvent.click(capsule("rapid"));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].getAttribute("data-repo")).toBe("acme/fortress");
  });

  it("restores the list with the full cadence", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    fireEvent.click(capsule("rapid"));
    fireEvent.click(capsule("all"));
    expect(rows()).toHaveLength(3);
  });

  it("counts the projects of a cadence", () => {
    renderPanel();
    fireEvent.click(tab("all"));
    expect(capsule("stale").textContent).toContain("1");
  });
});

describe("the markdown brief", () => {
  it("copies the built-in brief", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({ onCopyMarkdown });
    fireEvent.click(screen.getByTestId("release-cadence-copy"));
    await waitFor(() => expect(onCopyMarkdown).toHaveBeenCalled());
    const markdown = onCopyMarkdown.mock.calls[0][0] as string;
    expect(markdown).toContain("# Weekly upgrade and maintenance risk brief");
    expect(markdown).toContain("[acme/fortress](https://github.com/acme/fortress)");
  });

  it("copies the brief the host built", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({
      onCopyMarkdown,
      onFormatMarkdown: () => "# host brief",
    });
    fireEvent.click(screen.getByTestId("release-cadence-copy"));
    await waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledWith("# host brief"));
  });

  it("gives the report to the host formatter", () => {
    const onFormatMarkdown = vi.fn(() => "# brief");
    renderPanel({ onFormatMarkdown });
    expect(onFormatMarkdown).toHaveBeenCalledWith(REPORT);
  });

  it("falls back to the built-in brief when the host formatter fails", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({
      onCopyMarkdown,
      onFormatMarkdown: () => {
        throw new Error("nope");
      },
    });
    fireEvent.click(screen.getByTestId("release-cadence-copy"));
    await waitFor(() => expect(onCopyMarkdown).toHaveBeenCalled());
    expect(onCopyMarkdown.mock.calls[0][0]).toContain("# Weekly upgrade and maintenance risk brief");
  });

  it("downloads the brief with a dated file name", () => {
    const onDownloadMarkdown = vi.fn();
    renderPanel({ onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("release-cadence-download"));
    expect(onDownloadMarkdown).toHaveBeenCalledTimes(1);
    const [, filename] = onDownloadMarkdown.mock.calls[0];
    expect(filename).toBe("weekly-upgrade-brief-2026-12-24.md");
  });

  it("downloads the brief the host built", () => {
    const onDownloadMarkdown = vi.fn();
    renderPanel({ onDownloadMarkdown, onFormatMarkdown: () => "# host brief" });
    fireEvent.click(screen.getByTestId("release-cadence-download"));
    expect(onDownloadMarkdown.mock.calls[0][0]).toBe("# host brief");
  });

  it("confirms the copy in a live region", async () => {
    renderPanel({ onCopyMarkdown: vi.fn() });
    fireEvent.click(screen.getByTestId("release-cadence-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("release-cadence-status").textContent).toContain("copied"),
    );
  });

  it("reports a copy that failed", async () => {
    renderPanel({
      onCopyMarkdown: () => Promise.reject(new Error("denied")),
    });
    fireEvent.click(screen.getByTestId("release-cadence-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("release-cadence-status").textContent).toContain("failed"),
    );
  });

  it("copies without a host callback", async () => {
    renderPanel();
    fireEvent.click(screen.getByTestId("release-cadence-copy"));
    await waitFor(() =>
      expect(screen.getByTestId("release-cadence-status").textContent).not.toBe(""),
    );
  });

  it("downloads without a host callback", () => {
    renderPanel();
    expect(() => fireEvent.click(screen.getByTestId("release-cadence-download"))).not.toThrow();
  });

  it("links nothing but the repository on GitHub", () => {
    const markdown = buildFallbackMarkdown(REPORT, "en");
    const links = [...markdown.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toMatch(/^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
    }
  });

  it("masks a token that reached a tag", () => {
    const markdown = buildFallbackMarkdown(
      {
        ...REPORT,
        urgentSecurityRepos: [profile({ latestStableTag: `v1-${FAKE_TOKEN}` })],
      },
      "en",
    );
    expect(markdown).not.toContain("A".repeat(36));
    expect(markdown).toContain("ghp");
    expect(markdown).toContain("\\*\\*\\*");
  });

  it("drops a raw address from the summary", () => {
    const markdown = buildFallbackMarkdown(
      { ...REPORT, summaryText: "See https://example.invalid/notes for the details" },
      "en",
    );
    expect(markdown).not.toContain("example.invalid");
  });

  it("keeps the summary of the report in the brief", () => {
    const markdown = buildFallbackMarkdown(REPORT, "en");
    expect(markdown).toContain("Three projects need a look this week.");
  });

  it("escapes a hostile tag in the brief", () => {
    const markdown = buildFallbackMarkdown(
      {
        ...REPORT,
        urgentSecurityRepos: [profile({ latestStableTag: "](javascript:alert(1))" })],
      },
      "en",
    );
    expect(markdown).not.toContain("](javascript:");
  });

  it("names the empty views in the brief", () => {
    const markdown = buildFallbackMarkdown(
      { ...REPORT, urgentSecurityRepos: [], majorUpgradeRepos: [], staleAuditRepos: [] },
      "en",
    );
    expect(markdown).toContain("none this week");
  });
});

describe("the source of the panel", () => {
  it("never writes markup into the page by hand", () => {
    expect(source()).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("carries no hard-coded colour", () => {
    expect(source()).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("keeps the layout fluid so a narrow screen never scrolls sideways", () => {
    renderPanel();
    expect(panel().className).toContain("min-w-0");
    expect(source()).not.toMatch(/width:\s*\d+px/);
    expect(source()).toContain("flex-wrap");
  });

  it("names every control with its visible text", () => {
    renderPanel();
    const controls = panel().querySelectorAll("button, a[href], input, select, textarea");
    expect(controls.length).toBeGreaterThan(0);
    for (const control of Array.from(controls)) {
      const label = control.getAttribute("aria-label");
      if (!label) continue;
      const visible = (control.textContent ?? "").replace(/\s+/g, " ").trim();
      expect(label).toContain(visible);
    }
  });

  it("keeps every locale free of a missing label", () => {
    for (const locale of LOCALES) {
      renderPanel({ locale });
      const controls = panel().querySelectorAll("button");
      for (const control of Array.from(controls)) {
        const label = control.getAttribute("aria-label");
        if (!label) continue;
        const visible = (control.textContent ?? "").replace(/\s+/g, " ").trim();
        expect(label).toContain(visible);
      }
      cleanup();
    }
  });
});
