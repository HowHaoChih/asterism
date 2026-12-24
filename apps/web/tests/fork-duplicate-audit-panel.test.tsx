// @vitest-environment happy-dom
/**
 * The Fork & duplicate audit panel: a pure view over an audit report.
 *
 * The report is handed over by the host, so every test here builds its own report and
 * checks what the panel shows, what it hands back and what it refuses to do.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  AUDIT_SECRET_PLACEHOLDER,
  FORK_DUPLICATE_AUDIT_COPY,
  FORK_DUPLICATE_AUDIT_FILENAME,
  FORK_DUPLICATE_AUDIT_LOCALES,
  ForkDuplicateAuditPanel,
  buildForkDuplicateAuditMarkdown,
  forkDuplicateAuditCopy,
  isSafeRepoFullName,
  maskAuditSecrets,
  safeAuditCount,
  safeRepoUrl,
  type DuplicateAuditFindingView,
  type ForkDuplicateAuditPanelProps,
  type ForkDuplicateAuditReportView,
} from "../src/components/ForkDuplicateAuditPanel";

afterEach(cleanup);

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const finding = (
  patch: Partial<DuplicateAuditFindingView> = {},
): DuplicateAuditFindingView => ({
  id: "finding-1",
  kind: "fork_and_parent",
  keepFullName: "acme/keep",
  retireFullName: "acme/fork",
  sharedSignal: "forked from acme/keep",
  reasonText: "The fork has no stars of its own.",
  ...patch,
});

const REPORT: ForkDuplicateAuditReportView = {
  totalReposScanned: 42,
  findings: [
    finding(),
    finding({
      id: "finding-2",
      kind: "archived_replacement",
      keepFullName: "acme/live",
      retireFullName: "acme/archived",
      sharedSignal: "same homepage",
      reasonText: "The archived release shares its homepage with the live one.",
    }),
    finding({
      id: "finding-3",
      kind: "shared_homepage",
      keepFullName: "acme/site",
      retireFullName: "acme/mirror",
      sharedSignal: "same homepage",
      reasonText: "Two projects, one homepage.",
    }),
  ],
  countsByKind: {
    fork_and_parent: 1,
    archived_replacement: 1,
    shared_homepage: 1,
  },
  retirableCount: 3,
};

function renderPanel(props: Partial<ForkDuplicateAuditPanelProps> = {}) {
  return render(<ForkDuplicateAuditPanel report={REPORT} locale="en" {...props} />);
}

const panel = () => screen.getByTestId("fork-duplicate-audit-panel");
const cards = () => screen.queryAllByTestId("fork-duplicate-finding");
const filter = (value: string) => screen.getByTestId(`fork-duplicate-filter-${value}`);
const card = (index = 0) => cards()[index];

/* -------------------------------------------------------------------------- */
/* Copy                                                                        */
/* -------------------------------------------------------------------------- */

describe("the copy of the panel", () => {
  it("has a title in every supported language", () => {
    for (const locale of LOCALES) {
      expect(forkDuplicateAuditCopy(locale).title.length).toBeGreaterThan(0);
    }
  });

  it("words the title differently in each language", () => {
    const titles = LOCALES.map((locale) => forkDuplicateAuditCopy(locale).title);
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("falls back to English for an unknown locale", () => {
    expect(forkDuplicateAuditCopy("xx-XX").title).toBe(forkDuplicateAuditCopy("en").title);
  });

  it("falls back to English when no locale is given", () => {
    expect(forkDuplicateAuditCopy(undefined).title).toBe(forkDuplicateAuditCopy("en").title);
  });

  it("ignores the space around a known locale", () => {
    expect(forkDuplicateAuditCopy("  ja  ").title).toBe(forkDuplicateAuditCopy("ja").title);
  });

  it("names all three kinds in every language", () => {
    for (const locale of LOCALES) {
      const kinds = forkDuplicateAuditCopy(locale).kind;
      expect(kinds.fork_and_parent.length).toBeGreaterThan(0);
      expect(kinds.archived_replacement.length).toBeGreaterThan(0);
      expect(kinds.shared_homepage.length).toBeGreaterThan(0);
    }
  });

  it("names the kinds differently in each language", () => {
    const kinds = LOCALES.map((locale) => JSON.stringify(forkDuplicateAuditCopy(locale).kind));
    expect(new Set(kinds).size).toBe(LOCALES.length);
  });

  it("has a summary sentence in every language", () => {
    for (const locale of LOCALES) {
      expect(forkDuplicateAuditCopy(locale).summary(2, 10).length).toBeGreaterThan(0);
    }
  });

  it("uses the singular for a single group in English", () => {
    expect(forkDuplicateAuditCopy("en").summary(1, 3)).toContain("1 duplicate group");
    expect(forkDuplicateAuditCopy("en").summary(2, 3)).toContain("2 duplicate groups");
  });

  it("exports the five locales it supports", () => {
    expect([...FORK_DUPLICATE_AUDIT_LOCALES].sort()).toEqual([...LOCALES].sort());
  });

  it("has a complete copy table for every locale", () => {
    for (const locale of LOCALES) {
      const copy = FORK_DUPLICATE_AUDIT_COPY[locale];
      for (const value of Object.values(copy)) {
        if (typeof value === "string") expect(value.length).toBeGreaterThan(0);
      }
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Numbers                                                                     */
/* -------------------------------------------------------------------------- */

describe("the figures of the report", () => {
  it("keeps a whole count", () => {
    expect(safeAuditCount(42)).toBe(42);
  });

  it("never lets NaN reach the page", () => {
    expect(safeAuditCount(Number.NaN)).toBe(0);
  });

  it("never lets Infinity reach the page", () => {
    expect(safeAuditCount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(safeAuditCount(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("never lets a negative count reach the page", () => {
    expect(safeAuditCount(-7)).toBe(0);
  });

  it("floors a fractional count", () => {
    expect(safeAuditCount(3.9)).toBe(3);
  });

  it("treats a value that is not a number as zero", () => {
    expect(safeAuditCount("12")).toBe(0);
    expect(safeAuditCount(undefined)).toBe(0);
    expect(safeAuditCount(null)).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Repository names                                                            */
/* -------------------------------------------------------------------------- */

describe("the names of the repositories", () => {
  it("accepts a plain owner/repo pair", () => {
    expect(isSafeRepoFullName("acme/keep")).toBe(true);
  });

  it("refuses a name without a slash", () => {
    expect(isSafeRepoFullName("keep")).toBe(false);
  });

  it("refuses a name with too many slashes", () => {
    expect(isSafeRepoFullName("acme/keep/extra")).toBe(false);
  });

  it("refuses a name with a space", () => {
    expect(isSafeRepoFullName("acme/my keep")).toBe(false);
  });

  it("refuses a path that tries to climb out", () => {
    expect(isSafeRepoFullName("acme/../etc")).toBe(false);
  });

  it("refuses markup", () => {
    expect(isSafeRepoFullName('<img src=x onerror="alert(1)">')).toBe(false);
  });

  it("refuses a name with a space around it", () => {
    expect(isSafeRepoFullName(" acme/keep")).toBe(false);
  });

  it("refuses an empty name", () => {
    expect(isSafeRepoFullName("")).toBe(false);
  });

  it("refuses a value that is not a string", () => {
    expect(isSafeRepoFullName(null)).toBe(false);
    expect(isSafeRepoFullName(42)).toBe(false);
  });

  it("refuses an owner that is longer than GitHub allows", () => {
    expect(isSafeRepoFullName(`${"a".repeat(40)}/keep`)).toBe(false);
  });

  it("builds the GitHub URL of a safe name", () => {
    expect(safeRepoUrl("acme/keep")).toBe("https://github.com/acme/keep");
  });

  it("builds no URL for an unsafe name", () => {
    expect(safeRepoUrl("acme/../etc")).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* De-identification                                                           */
/* -------------------------------------------------------------------------- */

describe("the de-identification of an export", () => {
  it("masks a GitHub token", () => {
    const token = ["ghp_", "A1b2C3d4", "E5f6G7h8", "I9j0K1l2", "M3n4O5p6"].join("");
    expect(maskAuditSecrets(`token is ${token}`)).not.toContain(token);
    expect(maskAuditSecrets(`token is ${token}`)).toContain(AUDIT_SECRET_PLACEHOLDER);
  });

  it("masks a fine grained token", () => {
    const token = ["github_pat_", "11ABCDEFG", "0123456789", "abcdefghij", "ABCDEFGHIJ"].join("");
    expect(maskAuditSecrets(token)).not.toContain(token);
  });

  it("masks a provider key", () => {
    const key = ["sk-", "abcdefghij", "klmnopqrst", "0123456789"].join("");
    expect(maskAuditSecrets(key)).not.toContain(key);
  });

  it("masks the value of a secret field but keeps the field", () => {
    const masked = maskAuditSecrets("api_key: hunter2hunter2");
    expect(masked).toContain("api_key");
    expect(masked).not.toContain("hunter2hunter2");
  });

  it("keeps ordinary wording untouched", () => {
    expect(maskAuditSecrets("The fork has no stars of its own.")).toBe(
      "The fork has no stars of its own.",
    );
  });

  it("removes control characters", () => {
    expect(maskAuditSecrets("a\u0000b")).not.toContain("\u0000");
  });

  it("masks a long opaque run", () => {
    const opaque = "Abcdefghij0123456789KLMNOPqrstUVWX";
    expect(maskAuditSecrets(opaque)).not.toContain(opaque);
  });
});

/* -------------------------------------------------------------------------- */
/* The built-in Markdown list                                                  */
/* -------------------------------------------------------------------------- */

describe("the built-in Markdown list", () => {
  it("writes the numbers of the report", () => {
    const markdown = buildForkDuplicateAuditMarkdown(REPORT);
    expect(markdown).toContain("Repositories scanned: 42");
    expect(markdown).toContain("Duplicate groups: 3");
    expect(markdown).toContain("Suggested clean-ups: 3");
  });

  it("links every repository on GitHub", () => {
    const markdown = buildForkDuplicateAuditMarkdown(REPORT);
    expect(markdown).toContain("https://github.com/acme/keep");
    expect(markdown).toContain("https://github.com/acme/fork");
  });

  it("leaves an unsafe name out", () => {
    const markdown = buildForkDuplicateAuditMarkdown({
      ...REPORT,
      findings: [finding({ keepFullName: "acme/../etc", retireFullName: '<b>bad</b>' })],
    });
    expect(markdown).not.toContain("etc");
    expect(markdown).not.toContain("<b>bad</b>");
  });

  it("masks a credential that sits in the wording of a finding", () => {
    const token = ["ghp_", "Z9y8X7w6", "V5u4T3s2", "R1q0P9o8", "N7m6L5k4"].join("");
    const markdown = buildForkDuplicateAuditMarkdown({
      ...REPORT,
      findings: [finding({ reasonText: `copied with ${token}` })],
    });
    expect(markdown).not.toContain(token);
    expect(markdown).toContain(AUDIT_SECRET_PLACEHOLDER);
  });

  it("keeps the headings of the three kinds apart", () => {
    const markdown = buildForkDuplicateAuditMarkdown(REPORT);
    expect(markdown).toContain("## Fork & parent");
    expect(markdown).toContain("## Archived replacement");
    expect(markdown).toContain("## Same homepage");
  });

  it("writes an empty list without a finding", () => {
    const markdown = buildForkDuplicateAuditMarkdown({
      ...REPORT,
      findings: [],
      totalReposScanned: 0,
      retirableCount: 0,
    });
    expect(markdown).toContain("Duplicate groups: 0");
    expect(markdown).not.toContain("Keep:");
  });

  it("never writes a broken number", () => {
    const markdown = buildForkDuplicateAuditMarkdown({
      ...REPORT,
      totalReposScanned: Number.NaN,
      retirableCount: Number.NaN,
    });
    expect(markdown).not.toMatch(/NaN|Infinity/);
  });
});

/* -------------------------------------------------------------------------- */
/* The panel                                                                   */
/* -------------------------------------------------------------------------- */

describe("the panel of the audit", () => {
  it("shows its title", () => {
    renderPanel();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      forkDuplicateAuditCopy("en").title,
    );
  });

  it("shows how many repositories were scanned", () => {
    renderPanel();
    expect(screen.getByTestId("fork-duplicate-kpi-scanned").textContent).toBe("42");
  });

  it("shows how many duplicate groups were found", () => {
    renderPanel();
    expect(screen.getByTestId("fork-duplicate-kpi-groups").textContent).toBe("3");
  });

  it("shows how many projects may be retired", () => {
    renderPanel();
    expect(screen.getByTestId("fork-duplicate-kpi-retirable").textContent).toBe("3");
  });

  it("never lets a broken number reach the screen", () => {
    renderPanel({
      report: {
        ...REPORT,
        totalReposScanned: Number.NaN,
        retirableCount: Number.NaN,
        countsByKind: {
          fork_and_parent: Number.NaN,
          archived_replacement: Number.NaN,
          shared_homepage: Number.NaN,
        },
      },
    });
    expect(panel().textContent).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("shows the summary of the report when there is one", () => {
    renderPanel({ report: { ...REPORT, summaryText: "Three pairs need a look." } });
    expect(screen.getByTestId("fork-duplicate-summary").textContent).toBe(
      "Three pairs need a look.",
    );
  });

  it("writes its own summary when the report has none", () => {
    renderPanel();
    expect(screen.getByTestId("fork-duplicate-summary").textContent).toContain("3 duplicate groups");
  });

  it("renders one card per finding", () => {
    renderPanel();
    expect(cards()).toHaveLength(3);
  });

  it("contrasts the project to keep with the project to retire", () => {
    renderPanel();
    const first = card();
    expect(within(first).getByTestId("fork-duplicate-keep").textContent).toContain("acme/keep");
    expect(within(first).getByTestId("fork-duplicate-retire").textContent).toContain("acme/fork");
    expect(first.textContent).toContain("Keep");
    expect(first.textContent).toContain("Retire");
  });

  it("shows the shared signal and the reason of a finding", () => {
    renderPanel();
    const first = card();
    expect(within(first).getByTestId("fork-duplicate-signal").textContent).toContain(
      "forked from acme/keep",
    );
    expect(within(first).getByTestId("fork-duplicate-reason").textContent).toContain(
      "The fork has no stars of its own.",
    );
  });

  it("names the kind of a finding", () => {
    renderPanel();
    expect(card(0).getAttribute("data-kind")).toBe("fork_and_parent");
    expect(card(1).getAttribute("data-kind")).toBe("archived_replacement");
    expect(card(2).getAttribute("data-kind")).toBe("shared_homepage");
  });
});

describe("the filters of the panel", () => {
  it("offers four filters", () => {
    renderPanel();
    expect(
      screen.getByTestId("fork-duplicate-filters").querySelectorAll("button"),
    ).toHaveLength(4);
  });

  it("names every filter", () => {
    renderPanel();
    expect(filter("all")).toBeTruthy();
    expect(filter("fork_and_parent")).toBeTruthy();
    expect(filter("archived_replacement")).toBeTruthy();
    expect(filter("shared_homepage")).toBeTruthy();
  });

  it("presses the filter of everything at first", () => {
    renderPanel();
    expect(filter("all").getAttribute("aria-pressed")).toBe("true");
    expect(filter("fork_and_parent").getAttribute("aria-pressed")).toBe("false");
  });

  it("counts the findings of every filter", () => {
    renderPanel();
    expect(filter("all").textContent).toContain("3");
    expect(filter("fork_and_parent").textContent).toContain("1");
    expect(filter("archived_replacement").textContent).toContain("1");
    expect(filter("shared_homepage").textContent).toContain("1");
  });

  it("shows only the findings of the pressed filter", () => {
    renderPanel();
    fireEvent.click(filter("shared_homepage"));
    expect(cards()).toHaveLength(1);
    expect(card().getAttribute("data-kind")).toBe("shared_homepage");
  });

  it("presses the chosen filter and releases the others", () => {
    renderPanel();
    fireEvent.click(filter("fork_and_parent"));
    expect(filter("fork_and_parent").getAttribute("aria-pressed")).toBe("true");
    expect(filter("all").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows every finding again when the filter of everything is pressed", () => {
    renderPanel();
    fireEvent.click(filter("shared_homepage"));
    fireEvent.click(filter("all"));
    expect(cards()).toHaveLength(3);
  });

  it("says so when a filter has nothing to show", () => {
    renderPanel({
      report: { ...REPORT, findings: [finding()] },
    });
    fireEvent.click(filter("shared_homepage"));
    expect(screen.getByTestId("fork-duplicate-empty-filter")).toBeTruthy();
    expect(cards()).toHaveLength(0);
  });

  it("never shows a broken count on a filter", () => {
    renderPanel({
      report: {
        ...REPORT,
        findings: [finding()],
        countsByKind: {
          fork_and_parent: Number.NaN,
          archived_replacement: Number.NaN,
          shared_homepage: Number.NaN,
        },
      },
    });
    expect(screen.getByTestId("fork-duplicate-filters").textContent).not.toMatch(/NaN|Infinity/);
  });
});

describe("the actions of a finding", () => {
  it("asks the host to open the project to keep", () => {
    const onInspectRepo = vi.fn();
    renderPanel({ onInspectRepo });
    fireEvent.click(within(card()).getByTestId("fork-duplicate-keep"));
    expect(onInspectRepo).toHaveBeenCalledWith("acme/keep");
  });

  it("asks the host to open the project to retire", () => {
    const onInspectRepo = vi.fn();
    renderPanel({ onInspectRepo });
    fireEvent.click(within(card()).getByTestId("fork-duplicate-retire"));
    expect(onInspectRepo).toHaveBeenCalledWith("acme/fork");
  });

  it("never asks the host to open an unsafe name", () => {
    const onInspectRepo = vi.fn();
    renderPanel({
      report: { ...REPORT, findings: [finding({ keepFullName: "acme/../etc" })] },
      onInspectRepo,
    });
    const keep = within(card()).getByTestId("fork-duplicate-keep");
    expect(keep.tagName).toBe("SPAN");
    fireEvent.click(keep);
    expect(onInspectRepo).not.toHaveBeenCalled();
  });

  it("hides the inspect button without a handler", () => {
    renderPanel();
    expect(within(card()).getByTestId("fork-duplicate-keep").tagName).toBe("SPAN");
  });

  it("asks the host to retire the project, with the id of the finding", () => {
    const onRetireRepo = vi.fn();
    renderPanel({ onRetireRepo });
    fireEvent.click(within(card()).getByTestId("fork-duplicate-retire-action"));
    expect(onRetireRepo).toHaveBeenCalledWith("acme/fork", "finding-1");
  });

  it("never asks the host to retire an unsafe name", () => {
    const onRetireRepo = vi.fn();
    renderPanel({
      report: { ...REPORT, findings: [finding({ retireFullName: "acme/../etc" })] },
      onRetireRepo,
    });
    const action = within(card()).getByTestId("fork-duplicate-retire-action");
    expect((action as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(action);
    expect(onRetireRepo).not.toHaveBeenCalled();
  });

  it("hides the retire button without a handler", () => {
    renderPanel();
    expect(screen.queryByTestId("fork-duplicate-retire-action")).toBeNull();
  });

  it("asks the host to skip the finding", () => {
    const onDismissFinding = vi.fn();
    renderPanel({ onDismissFinding });
    fireEvent.click(within(card()).getByTestId("fork-duplicate-dismiss"));
    expect(onDismissFinding).toHaveBeenCalledWith("finding-1");
  });

  it("hides the skip button without a handler", () => {
    renderPanel();
    expect(screen.queryByTestId("fork-duplicate-dismiss")).toBeNull();
  });

  it("gives every button a type", () => {
    renderPanel({
      onInspectRepo: vi.fn(),
      onRetireRepo: vi.fn(),
      onDismissFinding: vi.fn(),
    });
    for (const button of [...panel().querySelectorAll("button")]) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });
});

describe("a library without duplicates", () => {
  const clean: ForkDuplicateAuditReportView = {
    totalReposScanned: 12,
    findings: [],
    countsByKind: {
      fork_and_parent: 0,
      archived_replacement: 0,
      shared_homepage: 0,
    },
    retirableCount: 0,
  };

  it("says that the library is clean", () => {
    renderPanel({ report: clean });
    expect(screen.getByTestId("fork-duplicate-clean")).toBeTruthy();
    expect(screen.getByTestId("fork-duplicate-clean").textContent).toMatch(
      /no duplicate fork|clean/i,
    );
  });

  it("shows no card at all", () => {
    renderPanel({ report: clean });
    expect(cards()).toHaveLength(0);
    expect(screen.queryByTestId("fork-duplicate-list")).toBeNull();
  });

  it("keeps the figures of the report", () => {
    renderPanel({ report: clean });
    expect(screen.getByTestId("fork-duplicate-kpi-scanned").textContent).toBe("12");
    expect(screen.getByTestId("fork-duplicate-kpi-groups").textContent).toBe("0");
    expect(screen.getByTestId("fork-duplicate-kpi-retirable").textContent).toBe("0");
  });

  it("cannot export a list that is not there", () => {
    renderPanel({ report: clean });
    expect((screen.getByTestId("fork-duplicate-copy") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("fork-duplicate-download") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("says in Chinese that nothing was found", () => {
    renderPanel({ report: clean, locale: "zh-TW" });
    expect(screen.getByTestId("fork-duplicate-clean").textContent).toContain("未偵測到重複");
  });
});

describe("the Markdown list of the panel", () => {
  it("copies the list the host formatted", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({
      onFormatMarkdown: () => "# my own list",
      onCopyMarkdown,
    });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledWith("# my own list"));
  });

  it("falls back to the built-in list when the host has no formatter", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({ onCopyMarkdown });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledTimes(1));
    expect(onCopyMarkdown.mock.calls[0][0]).toContain("https://github.com/acme/keep");
  });

  it("falls back when the host formatter breaks", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({
      onFormatMarkdown: () => {
        throw new Error("broken");
      },
      onCopyMarkdown,
    });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledTimes(1));
    expect(onCopyMarkdown.mock.calls[0][0]).toContain("Duplicate groups: 3");
  });

  it("falls back when the host formats nothing", async () => {
    const onCopyMarkdown = vi.fn();
    renderPanel({ onFormatMarkdown: () => "   ", onCopyMarkdown });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledTimes(1));
    expect(onCopyMarkdown.mock.calls[0][0]).toContain("Duplicate groups: 3");
  });

  it("masks a credential in the list it copies", async () => {
    const token = ["ghp_", "Q1w2E3r4", "T5y6U7i8", "O9p0A1s2", "D3f4G5h6"].join("");
    const onCopyMarkdown = vi.fn();
    renderPanel({
      report: { ...REPORT, findings: [finding({ reasonText: `copy ${token}` })] },
      onCopyMarkdown,
    });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() => expect(onCopyMarkdown).toHaveBeenCalledTimes(1));
    expect(onCopyMarkdown.mock.calls[0][0]).not.toContain(token);
  });

  it("says that the list was copied", async () => {
    renderPanel({ onCopyMarkdown: vi.fn() });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() =>
      expect(screen.getByTestId("fork-duplicate-status").textContent).toContain("copied"),
    );
  });

  it("says so when the copy fails", async () => {
    renderPanel({
      onCopyMarkdown: () => {
        throw new Error("no clipboard");
      },
    });
    fireEvent.click(screen.getByTestId("fork-duplicate-copy"));
    await vi.waitFor(() =>
      expect(screen.getByTestId("fork-duplicate-status").textContent).toContain("Copy failed"),
    );
  });

  it("downloads the list through the host", () => {
    const onDownloadMarkdown = vi.fn();
    renderPanel({ onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("fork-duplicate-download"));
    expect(onDownloadMarkdown).toHaveBeenCalledTimes(1);
    expect(onDownloadMarkdown.mock.calls[0][0]).toContain("https://github.com/acme/keep");
    expect(onDownloadMarkdown.mock.calls[0][1]).toBe(FORK_DUPLICATE_AUDIT_FILENAME);
  });

  it("names the file it downloads", () => {
    expect(FORK_DUPLICATE_AUDIT_FILENAME).toMatch(/\.md$/);
  });

  it("says that the list was downloaded", () => {
    renderPanel({ onDownloadMarkdown: vi.fn() });
    fireEvent.click(screen.getByTestId("fork-duplicate-download"));
    expect(screen.getByTestId("fork-duplicate-status").textContent).toContain("downloaded");
  });
});

describe("the languages of the panel", () => {
  it.each(LOCALES)("speaks %s", (locale) => {
    renderPanel({ locale });
    expect(panel().textContent).not.toMatch(/NaN|undefined|null/);
    expect(screen.getByTestId("fork-duplicate-copy").textContent!.length).toBeGreaterThan(0);
  });

  it("renders every card in every language", () => {
    for (const locale of LOCALES) {
      const { unmount } = renderPanel({ locale });
      expect(cards()).toHaveLength(3);
      unmount();
    }
  });

  it("writes the empty state in every language", () => {
    const texts = LOCALES.map((locale) => {
      const { unmount } = renderPanel({
        locale,
        report: { ...REPORT, findings: [], retirableCount: 0 },
      });
      const text = screen.getByTestId("fork-duplicate-clean").textContent;
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it("writes the summary in every language", () => {
    const texts = LOCALES.map((locale) => {
      const { unmount } = renderPanel({ locale });
      const text = screen.getByTestId("fork-duplicate-summary").textContent;
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it("falls back to English for an unknown locale", () => {
    const { unmount } = renderPanel({ locale: "en" });
    const english = panel().textContent;
    unmount();
    renderPanel({ locale: "xx-XX" });
    expect(panel().textContent).toBe(english);
  });

  it("uses English when no locale is given", () => {
    render(<ForkDuplicateAuditPanel report={REPORT} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      forkDuplicateAuditCopy("en").title,
    );
  });
});

describe("the accessibility of the panel", () => {
  it("keeps the accessible name of every button inside its visible text", () => {
    renderPanel({
      onInspectRepo: vi.fn(),
      onRetireRepo: vi.fn(),
      onDismissFinding: vi.fn(),
    });
    for (const button of [...panel().querySelectorAll("button")]) {
      const label = button.getAttribute("aria-label") ?? "";
      const visible = (button.textContent ?? "").replace(/\s+/g, " ").trim();
      expect(label.length).toBeGreaterThan(0);
      expect(label).toContain(visible);
    }
  });

  it("has a title for the panel region", () => {
    renderPanel();
    const heading = screen.getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(panel());
  });

  it("names the group of filters", () => {
    renderPanel();
    expect(screen.getByRole("group", { name: forkDuplicateAuditCopy("en").filterLabel })).toBe(
      screen.getByTestId("fork-duplicate-filters"),
    );
  });

  it("reads out the status of the panel", () => {
    renderPanel();
    expect(screen.getByRole("status")).toBe(screen.getByTestId("fork-duplicate-status"));
  });

  it("escapes a hostile signal instead of rendering it", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    renderPanel({
      report: { ...REPORT, findings: [finding({ sharedSignal: hostile })] },
    });
    const signal = within(card()).getByTestId("fork-duplicate-signal");
    expect(signal.textContent).toBe(hostile);
    expect(signal.querySelector("img")).toBeNull();
    expect(panel().querySelector("img")).toBeNull();
  });

  it("escapes a hostile reason instead of rendering it", () => {
    const hostile = '<script>alert("x")</script>';
    renderPanel({
      report: { ...REPORT, findings: [finding({ reasonText: hostile })] },
    });
    expect(panel().querySelector("script")).toBeNull();
    expect(panel().textContent).toContain(hostile);
  });

  it("never writes markup into the page by hand", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/ForkDuplicateAuditPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
  });

  it("carries no hard-coded colour", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/ForkDuplicateAuditPanel.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("fits a narrow screen without a horizontal scroll", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(
      resolve(here, "../src/components/ForkDuplicateAuditPanel.tsx"),
      "utf8",
    );
    // Nothing may claim a width of its own: the panel has to wrap instead.
    expect(source).not.toMatch(/w-\[\d+px\]/);
    expect(source).not.toMatch(/min-w-\[\d+px\]/);
    expect(source).toContain("min-w-0");
    expect(source).toContain("flex-wrap");
    expect(source).toContain("overflow-wrap:anywhere");
  });
});
