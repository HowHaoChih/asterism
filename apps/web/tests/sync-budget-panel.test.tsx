// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  evaluateGitHubSyncBudget,
  formatSyncBudgetSummary,
  syncBudgetCopy,
  type SyncBudgetLocalMetadata,
  type SyncBudgetReport,
  type SyncBudgetSnapshot,
} from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const download = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/download", () => ({ downloadTextFile: download }));

const { SYNC_BUDGET_PANEL_COPY, SyncBudgetPanel } = await import("../src/components/SyncBudgetPanel");

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const NOW = Date.parse("2026-12-24T10:00:00Z");
const LOCAL: SyncBudgetLocalMetadata = { trackedPeople: 50, ownStars: 250, libraryRepos: 900 };

function report(
  resources: SyncBudgetSnapshot["resources"] = {},
  locale = "en",
  local: SyncBudgetLocalMetadata | null = LOCAL,
): SyncBudgetReport {
  const resetAt = NOW + 25 * 60_000;
  return evaluateGitHubSyncBudget(
    {
      capturedAt: NOW,
      resources: {
        core: { limit: 5000, remaining: 4800, resetAt },
        search: { limit: 30, remaining: 30, resetAt: NOW + 40_000 },
        graphql: { limit: 5000, remaining: 400, resetAt },
        ...resources,
      },
    },
    { now: NOW, locale, local },
  );
}

const writeText = vi.fn();
beforeEach(() => {
  download.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(cleanup);

describe("figures", () => {
  it("draws a labelled progress bar for every measured quota", () => {
    render(<SyncBudgetPanel phase="ready" report={report()} locale="en" />);
    const bars = screen.getAllByRole("progressbar");
    expect(bars.map((bar) => [bar.getAttribute("aria-label"), bar.getAttribute("aria-valuenow")])).toEqual([
      ["REST API", "4"],
      ["Search", "0"],
      ["GraphQL", "92"],
    ]);
    for (const bar of bars) {
      expect(bar.getAttribute("aria-valuemin")).toBe("0");
      expect(bar.getAttribute("aria-valuemax")).toBe("100");
    }
    expect(bars[0].getAttribute("aria-valuetext")).toBe("4% used, 4,800 of 5,000 left");
    // The state is written out, so it does not depend on the colour.
    expect(screen.getByTestId("sync-budget-resource-graphql").textContent).toContain("Critical");
    expect(screen.getByTestId("sync-budget-resource-core").textContent).toContain("Resets in 25 min (");
    expect(screen.getByTestId("sync-budget-resource-search").textContent).toContain("less than a minute");
  });

  it("draws no bar for a quota that is not granted or not known", () => {
    render(
      <SyncBudgetPanel
        phase="ready"
        report={report({ search: null, graphql: { limit: 0, remaining: 0 } })}
        locale="en"
      />,
    );
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(screen.getByTestId("sync-budget-resource-search").textContent).toContain("No data");
    expect(screen.getByTestId("sync-budget-resource-graphql").textContent).toContain("Not available");
  });

  it("explains a clock that is off, and a session without an account", () => {
    render(
      <SyncBudgetPanel
        phase="ready"
        report={report({ core: { limit: 60, remaining: 30, resetAt: NOW + 9e7 } }, "en", null)}
        locale="en"
      />,
    );
    expect(screen.getByTestId("sync-budget-skew")).toBeTruthy();
    expect(screen.getByTestId("sync-budget-plan").textContent).toContain("Connect a GitHub account");
  });

  it("lists the recommended actions of the report", () => {
    const current = report();
    render(<SyncBudgetPanel phase="ready" report={current} locale="en" />);
    const items = within(screen.getByTestId("sync-budget-actions")).getAllByRole("listitem");
    expect(items.map((item) => item.dataset.action)).toEqual(current.actions.map(({ code }) => code));
  });
});

describe("states", () => {
  it("shows a calm placeholder while the first figures load", () => {
    render(<SyncBudgetPanel phase="loading" report={null} locale="en" onRefresh={() => {}} />);
    expect(screen.getByTestId("sync-budget-panel").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId("sync-budget-skeleton").getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTestId("sync-budget-phase").textContent).toBe("Reading the quota…");
    expect(screen.queryByTestId("sync-budget-copy")).toBeNull();
  });

  it("keeps the refresh button focusable while loading, but ignores it", () => {
    const onRefresh = vi.fn();
    const view = render(<SyncBudgetPanel phase="ready" report={report()} locale="en" onRefresh={onRefresh} />);
    const button = screen.getByTestId("sync-budget-refresh") as HTMLButtonElement;
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    view.rerender(<SyncBudgetPanel phase="loading" report={report()} locale="en" onRefresh={onRefresh} />);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it.each(["auth", "throttled", "network", "other"] as const)("explains the error %s next to the last figures", (error) => {
    render(<SyncBudgetPanel phase="error" error={error} report={report()} locale="en" onRefresh={() => {}} />);
    const text = screen.getByTestId("sync-budget-phase").textContent;
    expect(text).toContain(SYNC_BUDGET_PANEL_COPY.en.error[error]);
    expect(text).toContain("from the last reading");
    expect(screen.getAllByRole("progressbar")).toHaveLength(3);
    expect(screen.getByTestId("sync-budget-refresh").getAttribute("aria-disabled")).toBe("false");
  });

  it.each(["offline", "unavailable"] as const)("explains the state %s without figures", (phase) => {
    render(<SyncBudgetPanel phase={phase} report={null} locale="en" />);
    expect(screen.getByTestId("sync-budget-phase").textContent).toBe(SYNC_BUDGET_PANEL_COPY.en[phase]);
    expect(screen.queryByTestId("sync-budget-refresh")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("export", () => {
  it("copies the summary and says so", async () => {
    const current = report();
    render(<SyncBudgetPanel phase="ready" report={current} locale="en" />);
    fireEvent.click(screen.getByTestId("sync-budget-copy"));
    await waitFor(() => expect(screen.getByTestId("sync-budget-feedback").textContent).toBe("Summary copied."));
    expect(writeText).toHaveBeenCalledWith(formatSyncBudgetSummary(current));
  });

  it("points to the download when the clipboard is blocked", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<SyncBudgetPanel phase="ready" report={report()} locale="en" />);
    fireEvent.click(screen.getByTestId("sync-budget-copy"));
    await waitFor(() => expect(screen.getByTestId("sync-budget-feedback").textContent).toContain("Download"));
  });

  it("downloads the same document under a safe name", () => {
    const current = report();
    render(<SyncBudgetPanel phase="ready" report={current} locale="en" />);
    fireEvent.click(screen.getByTestId("sync-budget-download"));
    expect(download).toHaveBeenCalledWith({
      filename: "asterism-github-budget-2026-12-24.md",
      content: formatSyncBudgetSummary(current),
      mimeType: "text/markdown;charset=utf-8",
    });
  });
});

describe("languages", () => {
  it.each(LOCALES)("renders every text in %s", (locale) => {
    const copy = SYNC_BUDGET_PANEL_COPY[locale];
    render(<SyncBudgetPanel phase="ready" report={report({}, locale)} locale={locale} onRefresh={() => {}} />);
    const panel = screen.getByRole("region", { name: copy.panel });
    expect(panel.getAttribute("lang")).toBe(locale);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      copy.quota,
      copy.nextSync,
      copy.actions,
    ]);
    expect(panel.textContent).toContain(syncBudgetCopy(locale).status.critical);
    expect(panel.textContent).not.toMatch(/undefined|NaN/);
  });

  it("falls back to English", () => {
    render(<SyncBudgetPanel phase="offline" report={null} locale="fr" />);
    expect(screen.getByRole("region", { name: "GitHub quota report" }).getAttribute("lang")).toBe("en");
  });

  it("leaves nothing untranslated", () => {
    const flatten = (value: unknown): string[] =>
      typeof value === "function"
        ? [String(value("7", "8"))]
        : typeof value === "string"
          ? [value]
          : Object.values(value as object).flatMap(flatten);
    const english = flatten(SYNC_BUDGET_PANEL_COPY.en);
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const texts = flatten(SYNC_BUDGET_PANEL_COPY[locale]);
      expect(texts).toHaveLength(english.length);
      texts.forEach((text, i) => expect(text, locale).not.toBe(english[i]));
    }
  });
});

it("writes no markup by hand and uses theme colours only", () => {
  for (const file of [
    "components/SyncBudgetPanel.tsx",
    "views/settings/SyncBudgetHost.tsx",
    "views/settings/SyncBudgetSection.tsx",
  ]) {
    const source = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
    expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source, file).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
  }
});
