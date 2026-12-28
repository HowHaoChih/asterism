// @vitest-environment happy-dom
/**
 * Focus session planner modal: the dialog that turns the weekend reading list
 * into a time-boxed study plan.
 *
 * The dialog is presentation only, so the tests care about what the reader
 * sees and can do: pick a time box, pick a focus mode, read the utilisation
 * bar, walk the agenda, start the first project and take the plan away as
 * Markdown. The exported plan is de-identified, so the tests also check that
 * nothing that looks like a credential leaves the machine.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  FOCUS_SESSION_BUDGETS,
  FOCUS_SESSION_LOCALES,
  FOCUS_SESSION_MODES,
  FOCUS_SESSION_STRINGS,
  FocusSessionPlannerModal,
  buildFocusSessionMarkdown,
  clampFocusSessionPercent,
  focusSessionPlanFilename,
  isValidFocusSessionFullName,
  maskFocusSessionSecrets,
  resolveFocusSessionLocale,
  safeFocusSessionMinutes,
  type FocusSessionPlanReportView,
  type FocusSessionPlannerModalProps,
} from "../src/components/FocusSessionPlannerModal";

afterEach(() => {
  cleanup();
});

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A credential shape assembled at runtime. Writing the pieces in an array
 * keeps the literal out of the file, so secret scanners do not read the test
 * suite as a leaked token.
 */
const FAKE_TOKEN = ["gh", "p_", "a1B2c3d4e5f6g7h8"].join("");
const FAKE_FINE_GRAINED_TOKEN = ["github", "_pat_", "b1c2d3e4f5g6h7i8j9k0"].join("");

const PICKS: FocusSessionPlanReportView["picks"] = [
  {
    slotOrder: 1,
    fullName: "acme/one",
    estimatedMinutes: 20,
    startOffsetMinutes: 0,
    endOffsetMinutes: 20,
    priority: "high",
    reasonText: "Small surface, high signal.",
  },
  {
    slotOrder: 2,
    fullName: "acme/two",
    estimatedMinutes: 25,
    startOffsetMinutes: 20,
    endOffsetMinutes: 45,
    priority: "normal",
    reasonText: "Steady reading, nothing urgent.",
  },
  {
    slotOrder: 3,
    fullName: "acme/three",
    estimatedMinutes: 30,
    startOffsetMinutes: 45,
    endOffsetMinutes: 75,
    priority: "low",
    reasonText: "Nice to have, could wait.",
  },
];

const REPORT: FocusSessionPlanReportView = {
  mode: "balanced",
  budgetMinutes: 60,
  plannedMinutes: 45,
  remainingMinutes: 15,
  utilizationPercent: 75,
  totalCandidates: 7,
  skippedDoneCount: 2,
  skippedArchivedCount: 1,
  picks: PICKS,
  deferredCount: 3,
  summaryText: "Three projects fit in sixty minutes.",
};

const EMPTY_REPORT: FocusSessionPlanReportView = {
  mode: "balanced",
  budgetMinutes: 30,
  plannedMinutes: 0,
  remainingMinutes: 30,
  utilizationPercent: 0,
  totalCandidates: 4,
  skippedDoneCount: 4,
  skippedArchivedCount: 0,
  picks: [],
  deferredCount: 4,
};

function renderModal(props: Partial<FocusSessionPlannerModalProps> = {}) {
  const onBudgetChange = vi.fn();
  const onModeChange = vi.fn();
  const onOpenRepo = vi.fn();
  const onClose = vi.fn();
  const utils = render(
    <FocusSessionPlannerModal
      open
      locale="en"
      budgetMinutes={60}
      mode="balanced"
      report={REPORT}
      onBudgetChange={onBudgetChange}
      onModeChange={onModeChange}
      onOpenRepo={onOpenRepo}
      onClose={onClose}
      {...props}
    />,
  );
  return {
    ...utils,
    onBudgetChange,
    onModeChange,
    onOpenRepo,
    onClose,
  };
}

const panel = () => screen.getByTestId("focus-session-planner-modal");
const budgetRow = () => screen.getByTestId("focus-session-budgets");
const modeRow = () => screen.getByTestId("focus-session-modes");
const agenda = () => screen.getByTestId("focus-session-agenda");
const items = () => screen.getAllByTestId("focus-session-item");
const itemOf = (fullName: string) =>
  items().find((item) => item.getAttribute("data-fullname") === fullName) as HTMLElement;

/* -------------------------------------------------------------------------- */
/* Names and masks                                                            */
/* -------------------------------------------------------------------------- */

describe("focus session planner: owner/repo names", () => {
  it("accepts a plain owner/repo", () => {
    expect(isValidFocusSessionFullName("acme/one")).toBe(true);
  });

  it("refuses a name without a slash", () => {
    expect(isValidFocusSessionFullName("acme")).toBe(false);
  });

  it("refuses two slashes", () => {
    expect(isValidFocusSessionFullName("acme/one/two")).toBe(false);
  });

  it("refuses a traversal segment", () => {
    expect(isValidFocusSessionFullName("../evil")).toBe(false);
    expect(isValidFocusSessionFullName("acme/..")).toBe(false);
  });

  it("refuses blank space and control characters", () => {
    expect(isValidFocusSessionFullName("acme/one two")).toBe(false);
    expect(isValidFocusSessionFullName("acme/o\u0000ne")).toBe(false);
  });

  it("refuses a value that is not a string", () => {
    expect(isValidFocusSessionFullName(null)).toBe(false);
    expect(isValidFocusSessionFullName(42)).toBe(false);
  });
});

describe("focus session planner: secret masking", () => {
  it("masks a token shaped credential", () => {
    const masked = maskFocusSessionSecrets("token " + FAKE_TOKEN + " end");
    expect(masked).not.toContain(FAKE_TOKEN);
    expect(masked).toContain("[redacted]");
  });

  it("masks a fine grained token shaped credential", () => {
    const masked = maskFocusSessionSecrets("token " + FAKE_FINE_GRAINED_TOKEN);
    expect(masked).not.toContain(FAKE_FINE_GRAINED_TOKEN);
    expect(masked).toContain("[redacted]");
  });

  it("leaves ordinary prose alone", () => {
    expect(maskFocusSessionSecrets("read its SQLite FTS implementation")).toBe(
      "read its SQLite FTS implementation",
    );
  });
});

describe("focus session planner: percentages and file names", () => {
  it("keeps a percentage inside 0 and 100", () => {
    expect(clampFocusSessionPercent(150)).toBe(100);
    expect(clampFocusSessionPercent(-20)).toBe(0);
    expect(clampFocusSessionPercent(42)).toBe(42);
  });

  it("turns a broken percentage into zero", () => {
    expect(clampFocusSessionPercent(Number.NaN)).toBe(0);
    expect(clampFocusSessionPercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampFocusSessionPercent(undefined)).toBe(0);
  });

  it("rounds a fractional percentage", () => {
    expect(clampFocusSessionPercent(66.6)).toBe(67);
  });

  it("turns a broken minute count into zero", () => {
    expect(safeFocusSessionMinutes(Number.NaN)).toBe(0);
    expect(safeFocusSessionMinutes(-15)).toBe(0);
    expect(safeFocusSessionMinutes(undefined)).toBe(0);
    expect(safeFocusSessionMinutes(45.4)).toBe(45);
  });

  it("names the plan file after the mode and the budget", () => {
    expect(focusSessionPlanFilename("deep_dive", 45)).toBe("asterism-focus-deep_dive-45m.md");
  });
});

describe("focus session planner: locales", () => {
  it("knows all five languages", () => {
    expect(FOCUS_SESSION_LOCALES).toHaveLength(5);
  });

  it("keeps the same copy keys in every language", () => {
    const reference = Object.keys(FOCUS_SESSION_STRINGS.en).sort();
    for (const locale of FOCUS_SESSION_LOCALES) {
      expect(Object.keys(FOCUS_SESSION_STRINGS[locale]).sort()).toEqual(reference);
    }
  });

  it("never leaves a string empty", () => {
    for (const locale of FOCUS_SESSION_LOCALES) {
      for (const [key, value] of Object.entries(FOCUS_SESSION_STRINGS[locale])) {
        if (typeof value !== "string") continue;
        expect(value.length, locale + " / " + key).toBeGreaterThan(0);
      }
    }
  });

  it("resolves the five known locales", () => {
    expect(resolveFocusSessionLocale("zh-TW")).toBe("zh-TW");
    expect(resolveFocusSessionLocale("zh-CN")).toBe("zh-CN");
    expect(resolveFocusSessionLocale("en")).toBe("en");
    expect(resolveFocusSessionLocale("ja")).toBe("ja");
    expect(resolveFocusSessionLocale("ko")).toBe("ko");
  });

  it("resolves the Chinese script tags", () => {
    expect(resolveFocusSessionLocale("zh-Hant")).toBe("zh-TW");
    expect(resolveFocusSessionLocale("zh-Hans")).toBe("zh-CN");
  });

  it("falls back to English for an unknown language", () => {
    expect(resolveFocusSessionLocale("kl")).toBe("en");
    expect(resolveFocusSessionLocale(undefined)).toBe("en");
    expect(resolveFocusSessionLocale(42)).toBe("en");
  });
});

/* -------------------------------------------------------------------------- */
/* Shell                                                                      */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the shell", () => {
  it("renders nothing while closed", () => {
    renderModal({ open: false });
    expect(screen.queryByTestId("focus-session-planner-modal")).toBeNull();
  });

  it("is a modal dialog", () => {
    renderModal();
    expect(panel().getAttribute("role")).toBe("dialog");
    expect(panel().getAttribute("aria-modal")).toBe("true");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("opens with a named dialog and the time budget choices", () => {
    renderModal();
    expect(screen.getByTestId("focus-session-title").textContent).toBe("Focus session planner");
    expect(screen.getByRole("dialog", { name: "Focus session planner" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Time budget" })).toBeTruthy();
  });

  it("tells assistive technology which language it speaks", () => {
    renderModal({ locale: "ja" });
    expect(panel().getAttribute("lang")).toBe("ja");
  });

  it("closes on Escape from the panel", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(panel(), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes on Escape from the document", () => {
    const { onClose } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("closes from the header button", () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Close the focus session planner" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("closes when the backdrop is clicked", () => {
    const { onClose } = renderModal();
    const backdrop = document.querySelector(".drawer-backdrop") as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/* Time budget                                                                */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the time budget row", () => {
  it("offers the six time boxes", () => {
    renderModal();
    expect(FOCUS_SESSION_BUDGETS).toEqual([15, 30, 45, 60, 90, 120]);
    const buttons = within(budgetRow()).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "15 min",
      "30 min",
      "45 min",
      "60 min",
      "90 min",
      "120 min",
    ]);
  });

  it("marks the current budget as pressed", () => {
    renderModal();
    const pressed = within(budgetRow())
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true");
    expect(pressed).toHaveLength(1);
    expect(pressed[0].getAttribute("data-budget")).toBe("60");
  });

  it("asks for fifteen minutes", () => {
    const { onBudgetChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "15 min" }));
    expect(onBudgetChange).toHaveBeenCalledWith(15);
  });

  it("asks for thirty minutes", () => {
    const { onBudgetChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "30 min" }));
    expect(onBudgetChange).toHaveBeenCalledWith(30);
  });

  it("asks for forty five minutes", () => {
    const { onBudgetChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "45 min" }));
    expect(onBudgetChange).toHaveBeenCalledWith(45);
  });

  it("asks for sixty minutes", () => {
    const { onBudgetChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "60 min" }));
    expect(onBudgetChange).toHaveBeenCalledWith(60);
  });

  it("asks for ninety minutes", () => {
    const { onBudgetChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "90 min" }));
    expect(onBudgetChange).toHaveBeenCalledWith(90);
  });

  it("asks for a hundred and twenty minutes", () => {
    const { onBudgetChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "120 min" }));
    expect(onBudgetChange).toHaveBeenCalledWith(120);
  });
});

/* -------------------------------------------------------------------------- */
/* Focus mode                                                                 */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the focus mode row", () => {
  it("offers the four focus modes", () => {
    renderModal();
    expect(FOCUS_SESSION_MODES).toEqual([
      "balanced",
      "quick_wins",
      "deep_dive",
      "fresh_releases",
    ]);
    const buttons = within(modeRow()).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Balanced",
      "Quick wins",
      "Deep dive",
      "Fresh releases",
    ]);
  });

  it("marks the current mode as pressed", () => {
    renderModal();
    const pressed = within(modeRow())
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true");
    expect(pressed).toHaveLength(1);
    expect(pressed[0].getAttribute("data-mode")).toBe("balanced");
  });

  it("shows the label the engine gave the mode", () => {
    renderModal({ report: { ...REPORT, modeLabel: "Balanced reading" } });
    expect(screen.getByTestId("focus-session-mode-label").textContent).toBe("Balanced reading");
  });

  it("falls back to the localised mode label", () => {
    renderModal();
    expect(screen.getByTestId("focus-session-mode-label").textContent).toBe("Balanced");
  });

  it("asks for the balanced mode", () => {
    const { onModeChange } = renderModal({ mode: "deep_dive" });
    fireEvent.click(screen.getByRole("button", { name: "Balanced" }));
    expect(onModeChange).toHaveBeenCalledWith("balanced");
  });

  it("asks for the quick wins mode", () => {
    const { onModeChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Quick wins" }));
    expect(onModeChange).toHaveBeenCalledWith("quick_wins");
  });

  it("asks for the deep dive mode", () => {
    const { onModeChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Deep dive" }));
    expect(onModeChange).toHaveBeenCalledWith("deep_dive");
  });

  it("asks for the fresh releases mode", () => {
    const { onModeChange } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Fresh releases" }));
    expect(onModeChange).toHaveBeenCalledWith("fresh_releases");
  });
});

/* -------------------------------------------------------------------------- */
/* Utilisation                                                                */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the utilisation bar", () => {
  it("exposes the utilisation to assistive technology", () => {
    renderModal();
    const bar = screen.getByTestId("focus-session-utilization");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("75");
    expect(bar.getAttribute("aria-valuetext")).toBe("75%");
  });

  it("shows the utilisation as a percentage", () => {
    renderModal();
    expect(screen.getByTestId("focus-session-utilization-text").textContent).toBe("75%");
  });

  it("clamps an impossible utilisation", () => {
    renderModal({ report: { ...REPORT, utilizationPercent: 180 } });
    expect(screen.getByTestId("focus-session-utilization").getAttribute("aria-valuenow")).toBe("100");
  });

  it("never shows a broken percentage", () => {
    renderModal({ report: { ...REPORT, utilizationPercent: Number.NaN } });
    expect(screen.getByTestId("focus-session-utilization").getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByTestId("focus-session-utilization-text").textContent).toBe("0%");
    expect(document.body.innerHTML).not.toContain("NaN");
  });

  it("lists the planned, remaining, deferred and candidate counts", () => {
    renderModal();
    expect(screen.getByTestId("focus-session-stat-planned").textContent).toContain("45");
    expect(screen.getByTestId("focus-session-stat-remaining").textContent).toContain("15");
    expect(screen.getByTestId("focus-session-stat-deferred").textContent).toContain("3");
    expect(screen.getByTestId("focus-session-stat-candidates").textContent).toContain("7");
  });

  it("shows the skipped projects", () => {
    renderModal();
    expect(screen.getByTestId("focus-session-stat-skippedDone").textContent).toContain("2");
    expect(screen.getByTestId("focus-session-stat-skippedArchived").textContent).toContain("1");
  });

  it("shows the summary the engine wrote", () => {
    renderModal();
    expect(screen.getByTestId("focus-session-summary").textContent).toBe(
      "Three projects fit in sixty minutes.",
    );
  });

  it("writes a summary of its own when the engine stayed quiet", () => {
    renderModal({ report: { ...REPORT, summaryText: undefined } });
    expect(screen.getByTestId("focus-session-summary").textContent).toBe(
      "This agenda is what fits in the current budget.",
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Agenda                                                                     */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the agenda", () => {
  it("lists one row per pick", () => {
    renderModal();
    expect(agenda()).toBeTruthy();
    expect(items()).toHaveLength(3);
  });

  it("numbers the rows in the order the engine gave", () => {
    renderModal();
    expect(items().map((item) => item.getAttribute("data-slot-order"))).toEqual(["1", "2", "3"]);
  });

  it("shows the first time box", () => {
    renderModal();
    expect(
      within(itemOf("acme/one")).getByTestId("focus-session-item-slot").textContent,
    ).toBe("0–20 min");
  });

  it("shows a later time box", () => {
    renderModal();
    expect(
      within(itemOf("acme/two")).getByTestId("focus-session-item-slot").textContent,
    ).toBe("20–45 min");
  });

  it("shows the priority of a pick", () => {
    renderModal();
    expect(
      within(itemOf("acme/one")).getByTestId("focus-session-item-priority").textContent,
    ).toBe("High");
    expect(
      within(itemOf("acme/two")).getByTestId("focus-session-item-priority").textContent,
    ).toBe("Normal");
    expect(
      within(itemOf("acme/three")).getByTestId("focus-session-item-priority").textContent,
    ).toBe("Low");
  });

  it("shows the estimate of a pick", () => {
    renderModal();
    expect(
      within(itemOf("acme/one")).getByTestId("focus-session-item-estimate").textContent,
    ).toBe("20 min estimated");
  });

  it("shows why a pick was scheduled", () => {
    renderModal();
    expect(
      within(itemOf("acme/one")).getByTestId("focus-session-item-reason").textContent,
    ).toBe("Small surface, high signal.");
  });

  it("opens a project from the agenda", () => {
    const { onOpenRepo } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "acme/two" }));
    expect(onOpenRepo).toHaveBeenCalledWith("acme/two");
  });

  it("does not turn an illegal name into a link", () => {
    const { onOpenRepo } = renderModal({
      report: {
        ...REPORT,
        picks: [
          {
            slotOrder: 1,
            fullName: "not a repo",
            estimatedMinutes: 20,
            startOffsetMinutes: 0,
            endOffsetMinutes: 20,
            priority: "high",
            reasonText: "Broken name.",
          },
        ],
      },
    });
    expect(screen.queryByRole("button", { name: "not a repo" })).toBeNull();
    expect(screen.getByTestId("focus-session-item-invalid").textContent).toBe("not a repo");
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it("does not turn a traversal name into a link", () => {
    renderModal({
      report: {
        ...REPORT,
        picks: [
          {
            slotOrder: 1,
            fullName: "../evil",
            estimatedMinutes: 20,
            startOffsetMinutes: 0,
            endOffsetMinutes: 20,
            priority: "high",
            reasonText: "Broken name.",
          },
        ],
      },
    });
    expect(screen.queryByRole("button", { name: "../evil" })).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Starting the first item                                                    */
/* -------------------------------------------------------------------------- */

describe("focus session planner: starting the first item", () => {
  it("opens the first project of the plan", () => {
    const { onOpenRepo } = renderModal();
    fireEvent.click(screen.getByTestId("focus-session-start-first"));
    expect(onOpenRepo).toHaveBeenCalledWith("acme/one");
  });

  it("is disabled when the plan is empty", () => {
    renderModal({ report: EMPTY_REPORT });
    expect((screen.getByTestId("focus-session-start-first") as HTMLButtonElement).disabled).toBe(true);
  });

  it("is disabled when the first project has an illegal name", () => {
    renderModal({
      report: {
        ...REPORT,
        picks: [
          {
            slotOrder: 1,
            fullName: "not a repo",
            estimatedMinutes: 20,
            startOffsetMinutes: 0,
            endOffsetMinutes: 20,
            priority: "high",
            reasonText: "Broken name.",
          },
        ],
      },
    });
    expect((screen.getByTestId("focus-session-start-first") as HTMLButtonElement).disabled).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Empty state                                                                */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the empty plan", () => {
  it("welcomes an empty agenda", () => {
    renderModal({ report: EMPTY_REPORT });
    expect(screen.getByTestId("focus-session-empty").textContent).toContain("Nothing fits in this budget.");
    expect(screen.queryByTestId("focus-session-agenda")).toBeNull();
  });

  it("cannot copy a plan that does not exist", () => {
    renderModal({ report: EMPTY_REPORT });
    expect((screen.getByTestId("focus-session-copy") as HTMLButtonElement).disabled).toBe(true);
  });

  it("cannot download a plan that does not exist", () => {
    renderModal({ report: EMPTY_REPORT });
    expect((screen.getByTestId("focus-session-download") as HTMLButtonElement).disabled).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

describe("focus session planner: taking the plan away", () => {
  it("copies the plan through the caller", async () => {
    const onCopyMarkdown = vi.fn();
    renderModal({ onCopyMarkdown });
    fireEvent.click(screen.getByTestId("focus-session-copy"));
    await Promise.resolve();
    expect(onCopyMarkdown).toHaveBeenCalledTimes(1);
    const markdown = onCopyMarkdown.mock.calls[0][0] as string;
    expect(markdown).toContain("https://github.com/acme/one");
  });

  it("downloads the plan through the caller", () => {
    const onDownloadMarkdown = vi.fn();
    renderModal({ onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("focus-session-download"));
    expect(onDownloadMarkdown).toHaveBeenCalledTimes(1);
    const [markdown, filename] = onDownloadMarkdown.mock.calls[0] as [string, string];
    expect(markdown).toContain("https://github.com/acme/one");
    expect(filename).toBe("asterism-focus-balanced-60m.md");
  });

  it("confirms that the plan was copied", async () => {
    renderModal({ onCopyMarkdown: vi.fn() });
    fireEvent.click(screen.getByTestId("focus-session-copy"));
    await waitFor(() => {
      expect(screen.getByTestId("focus-session-status").textContent).toBe("Plan copied");
    });
  });

  it("survives a clipboard that refuses", async () => {
    renderModal({
      onCopyMarkdown: () => {
        throw new Error("no clipboard");
      },
    });
    fireEvent.click(screen.getByTestId("focus-session-copy"));
    await waitFor(() => {
      expect(screen.getByTestId("focus-session-status").textContent).toContain("Could not copy");
    });
  });

  it("uses the built-in clipboard when the caller brings none", async () => {
    renderModal();
    expect(() => fireEvent.click(screen.getByTestId("focus-session-copy"))).not.toThrow();
    await waitFor(() => {
      expect(screen.getByTestId("focus-session-status").textContent.length).toBeGreaterThan(0);
    });
  });

  it("uses the built-in download when the caller brings none", () => {
    renderModal();
    expect(() => fireEvent.click(screen.getByTestId("focus-session-download"))).not.toThrow();
  });
});

/* -------------------------------------------------------------------------- */
/* The built-in Markdown                                                      */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the built-in Markdown", () => {
  it("writes a heading and the budget", () => {
    const markdown = buildFocusSessionMarkdown(REPORT, "en");
    expect(markdown).toContain("# Focus plan");
    expect(markdown).toContain("Time budget: 60 min");
  });

  it("links every well formed project", () => {
    const markdown = buildFocusSessionMarkdown(REPORT, "en");
    expect(markdown).toContain("[acme/one](https://github.com/acme/one)");
    expect(markdown).toContain("[acme/two](https://github.com/acme/two)");
    expect(markdown).toContain("[acme/three](https://github.com/acme/three)");
  });

  it("never links an illegal name", () => {
    const markdown = buildFocusSessionMarkdown(
      {
        ...REPORT,
        picks: [
          {
            slotOrder: 1,
            fullName: "not a repo",
            estimatedMinutes: 20,
            startOffsetMinutes: 0,
            endOffsetMinutes: 20,
            priority: "high",
            reasonText: "Broken name.",
          },
        ],
      },
      "en",
    );
    expect(markdown).not.toContain("github.com/not a repo");
    expect(markdown).toContain("not a repo");
  });

  it("only points at github.com", () => {
    const markdown = buildFocusSessionMarkdown(REPORT, "en");
    const urls = markdown.match(/https?:\/\/[^)\s]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("masks a credential hiding in the reason", () => {
    const markdown = buildFocusSessionMarkdown(
      {
        ...REPORT,
        picks: [
          {
            ...PICKS[0],
            reasonText: "Use " + FAKE_TOKEN + " to clone it.",
          },
        ],
      },
      "en",
    );
    expect(markdown).not.toContain(FAKE_TOKEN);
    expect(markdown).toContain("[redacted]");
  });

  it("masks a credential hiding in the summary", () => {
    const markdown = buildFocusSessionMarkdown(
      { ...REPORT, summaryText: "token " + FAKE_TOKEN },
      "en",
    );
    expect(markdown).not.toContain(FAKE_TOKEN);
  });

  it("says so when there is nothing to do", () => {
    const markdown = buildFocusSessionMarkdown(EMPTY_REPORT, "en");
    expect(markdown).toContain("Nothing fits in this budget.");
    expect(markdown).not.toContain("github.com/");
  });

  it("writes the plan in the language it is given", () => {
    expect(buildFocusSessionMarkdown(REPORT, "zh-TW")).toContain("# 專注計畫");
    expect(buildFocusSessionMarkdown(REPORT, "ja")).toContain("# 集中計画");
  });

  it("lets the caller bring its own formatter", () => {
    const onFormatMarkdown = vi.fn(() => "# My own plan");
    const onDownloadMarkdown = vi.fn();
    renderModal({ onFormatMarkdown, onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("focus-session-download"));
    const [markdown] = onDownloadMarkdown.mock.calls[0] as [string];
    expect(markdown).toBe("# My own plan");
    expect(onFormatMarkdown).toHaveBeenCalledWith(REPORT);
  });

  it("falls back to the built-in plan when the caller formatter breaks", () => {
    const onFormatMarkdown = vi.fn(() => {
      throw new Error("broken");
    });
    renderModal({ onFormatMarkdown });
    const onDownloadMarkdown = vi.fn();
    cleanup();
    renderModal({ onFormatMarkdown, onDownloadMarkdown });
    fireEvent.click(screen.getByTestId("focus-session-download"));
    const [markdown] = onDownloadMarkdown.mock.calls[0] as [string];
    expect(markdown).toContain("https://github.com/acme/one");
  });
});

/* -------------------------------------------------------------------------- */
/* Languages                                                                  */
/* -------------------------------------------------------------------------- */

describe("focus session planner: the five languages", () => {
  it("speaks traditional Chinese", () => {
    renderModal({ locale: "zh-TW" });
    expect(screen.getByTestId("focus-session-title").textContent).toBe("專注時段排程");
  });

  it("speaks simplified Chinese", () => {
    renderModal({ locale: "zh-CN" });
    expect(screen.getByTestId("focus-session-title").textContent).toBe("专注时段排程");
  });

  it("speaks English", () => {
    renderModal({ locale: "en" });
    expect(screen.getByTestId("focus-session-title").textContent).toBe("Focus session planner");
  });

  it("speaks Japanese", () => {
    renderModal({ locale: "ja" });
    expect(screen.getByTestId("focus-session-title").textContent).toBe("集中セッションの計画");
  });

  it("speaks Korean", () => {
    renderModal({ locale: "ko" });
    expect(screen.getByTestId("focus-session-title").textContent).toBe("집중 세션 플래너");
  });

  it("falls back to English for an unknown language", () => {
    renderModal({ locale: "kl" });
    expect(screen.getByTestId("focus-session-title").textContent).toBe("Focus session planner");
  });

  it("keeps the whole dialog in the chosen language", () => {
    renderModal({ locale: "ja" });
    expect(within(budgetRow()).getAllByRole("button")[0].textContent).toBe("15 分");
    expect(within(modeRow()).getAllByRole("button")[0].textContent).toBe("バランス");
  });
});

/* -------------------------------------------------------------------------- */
/* Craft                                                                      */
/* -------------------------------------------------------------------------- */

/** The component source, read from disk so the craft rules can be checked. */
function readComponentSource(): string {
  const relative = "src/components/FocusSessionPlannerModal.tsx";
  let directory = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = resolve(directory, relative);
    if (existsSync(candidate)) return readFileSync(candidate, "utf8");
    const nested = resolve(directory, "apps/web", relative);
    if (existsSync(nested)) return readFileSync(nested, "utf8");
    const parent = resolve(directory, "..");
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error("The focus session planner source could not be found.");
}

const SOURCE = readComponentSource();

describe("focus session planner: craft", () => {
  it("never builds markup from a string", () => {
    renderModal();
    expect(document.body.querySelector("script")).toBeNull();
    expect(document.body.innerHTML).not.toContain("<script");
  });

  it("never uses dangerouslySetInnerHTML", () => {
    expect(SOURCE).not.toContain("dangerouslySetInnerHTML");
  });

  it("never hardcodes a colour", () => {
    expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(SOURCE).not.toMatch(/rgba?\(/);
    expect(SOURCE).not.toMatch(/hsla?\(/);
  });

  it("gives every button a type", () => {
    renderModal();
    const buttons = Array.from(document.body.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("keeps the visible label inside the accessible name", () => {
    renderModal();
    const buttons = Array.from(document.body.querySelectorAll("button"));
    for (const button of buttons) {
      const visible = (button.textContent ?? "").trim();
      if (!visible) continue;
      const name = button.getAttribute("aria-label") ?? visible;
      expect(name).toContain(visible);
    }
  });

  it("names the icon only buttons", () => {
    renderModal();
    const close = screen.getByRole("button", { name: "Close the focus session planner" });
    expect(close.getAttribute("title")).toBe("Close the focus session planner");
  });

  it("fits a 390px screen without horizontal overflow", () => {
    renderModal();
    expect(panel().className).toContain("max-w-[min(760px,94vw)]");
    expect(panel().className).toContain("overflow-hidden");
    expect(budgetRow().className).toContain("flex-wrap");
    expect(budgetRow().className).toContain("min-w-0");
    expect(modeRow().className).toContain("flex-wrap");
    expect(document.body.innerHTML).toContain("overflow-x-hidden");
  });

  it("keeps the agenda readable when a project name is long", () => {
    renderModal({
      report: {
        ...REPORT,
        picks: [
          {
            slotOrder: 1,
            fullName: "a-very-long-owner-name/a-very-long-repository-name-that-never-ends",
            estimatedMinutes: 20,
            startOffsetMinutes: 0,
            endOffsetMinutes: 20,
            priority: "high",
            reasonText: "Long name.",
          },
        ],
      },
    });
    const button = screen.getByRole("button", {
      name: "a-very-long-owner-name/a-very-long-repository-name-that-never-ends",
    });
    expect(button.className).toContain("truncate");
  });

  it("does not depend on the focus session engine", () => {
    expect(SOURCE).not.toContain("focusSessionPlanner");
    expect(SOURCE).not.toContain("@asterism/core");
  });
});
