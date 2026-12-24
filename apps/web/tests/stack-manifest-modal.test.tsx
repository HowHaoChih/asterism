// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STACK_MANIFACT_LOCALES,
  STACK_MANIFEST_MAX_BYTES,
  STACK_MANIFEST_MAX_DEPENDENCIES,
  STACK_MANIFEST_STRINGS,
  StackManifestModal,
  analyzeManifestLocally,
  clampCoveragePercent,
  detectManifestEcosystem,
  inferGitHubFullName,
  isSafeRepoFullName,
  readTomlEntries,
  resolveStackManifestLocale,
  type ManifestEcosystem,
  type StackManifestReportView,
} from "../src/components/StackManifestModal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const en = STACK_MANIFEST_STRINGS.en;

const SOURCE = readFileSync(resolve(__dirname, "../src/components/StackManifestModal.tsx"), "utf8");

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

const PACKAGE_JSON = JSON.stringify(
  {
    name: "demo-app",
    dependencies: { react: "^19.1.0", "left-pad": "1.3.0" },
    devDependencies: { vitest: "^5.1.2" },
    peerDependencies: { zod: "^4.0.0" },
    optionalDependencies: { fsevents: "^2.3.3" },
  },
  null,
  2,
);

const CARGO_TOML = [
  "[package]",
  'name = "demo"',
  "",
  "[dependencies]",
  'serde = "1.0"',
  'tokio = { version = "1.0", features = ["full"] }',
  "",
  "[dev-dependencies]",
  'criterion = "0.5"',
].join("\n");

const PYPROJECT_TOML = [
  "[build-system]",
  'requires = ["setuptools"]',
  "",
  "[project]",
  'name = "demo"',
  'dependencies = ["requests>=2.0", "flask"]',
  "",
  "[project.optional-dependencies]",
  'dev = ["pytest"]',
].join("\n");

const GO_MOD = [
  "module example.com/demo",
  "",
  "go 1.22",
  "",
  "require (",
  "\tgithub.com/gin-gonic/gin v1.9.1",
  "\tgolang.org/x/text v0.14.0 // indirect",
  ")",
  "",
  "require github.com/pkg/errors v0.9.1",
].join("\n");

const MATCHED_REPORT: StackManifestReportView = {
  ecosystem: "npm",
  totalDependencies: 4,
  matchedInLibrary: [
    {
      dependency: {
        name: "react",
        normalizedKey: "react",
        versionSpec: "^19.1.0",
        section: "dependencies",
        ecosystem: "npm",
      },
      repoFullName: "facebook/react",
      matchConfidence: "exact_name",
      archived: false,
    },
    {
      dependency: {
        name: "vitest",
        normalizedKey: "vitest",
        versionSpec: "^5.1.2",
        section: "devDependencies",
        ecosystem: "npm",
      },
      repoFullName: "vitest-dev/vitest",
      matchConfidence: "exact_github",
      archived: false,
    },
  ],
  untrackedDependencies: [
    {
      name: "left-pad",
      normalizedKey: "left-pad",
      versionSpec: "1.3.0",
      section: "dependencies",
      ecosystem: "npm",
      inferredGitHubFullName: null,
    },
    {
      name: "zod",
      normalizedKey: "zod",
      versionSpec: "^4.0.0",
      section: "peerDependencies",
      ecosystem: "npm",
      inferredGitHubFullName: null,
    },
  ],
  archivedInStack: [
    {
      dependency: {
        name: "old-lib",
        normalizedKey: "old-lib",
        versionSpec: "0.1.0",
        section: "dependencies",
        ecosystem: "npm",
      },
      repoFullName: "acme/old-lib",
      matchConfidence: "normalized_name",
      archived: true,
    },
  ],
  coveragePercent: 50,
  truncated: false,
  parseError: null,
};

function report(overrides: Partial<StackManifestReportView> = {}): StackManifestReportView {
  return { ...MATCHED_REPORT, ...overrides };
}

function show(props: Partial<ComponentProps<typeof StackManifestModal>> = {}) {
  const onClose = vi.fn();
  const onAnalyzeManifest = vi.fn((_content: string, _hint?: string) => report());
  const onOpenRepo = vi.fn();
  const onSearchUntracked = vi.fn();
  const all = {
    open: true,
    locale: "en",
    onAnalyzeManifest,
    onOpenRepo,
    onSearchUntracked,
    onClose,
    ...props,
  };
  const view = render(<StackManifestModal {...all} />);
  return {
    ...view,
    onClose,
    onAnalyzeManifest,
    onOpenRepo,
    onSearchUntracked,
    props: all,
    update: (next: Partial<ComponentProps<typeof StackManifestModal>>) =>
      view.rerender(<StackManifestModal {...all} {...next} />),
  };
}

const byId = (id: string) => screen.getByTestId(`stack-manifest-${id}`);
const maybe = (id: string) => screen.queryByTestId(`stack-manifest-${id}`);
const pasteArea = () => byId("paste") as HTMLTextAreaElement;
const fileInput = () => byId("file") as HTMLInputElement;

const paste = (text: string) =>
  fireEvent.change(pasteArea(), { target: { value: text } });

const analyze = () => fireEvent.click(byId("analyze"));

const tab = (id: "matched" | "archived" | "untracked") => byId(`tab-${id}`) as HTMLButtonElement;

const tabs = () => screen.getAllByRole("tab");

/* -------------------------------------------------------------------------- */
/* Dialog shell                                                               */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — dialog shell", () => {
  it("renders nothing while closed", () => {
    show({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is a modal dialog named after its title", () => {
    show();
    const dialog = screen.getByRole("dialog", { name: en.title });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("data-testid")).toBe("stack-manifest-modal");
  });

  it("puts focus inside the dialog when it opens", () => {
    show();
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("closes on Escape", () => {
    const { onClose } = show();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the close button", () => {
    const { onClose } = show();
    fireEvent.click(screen.getByRole("button", { name: en.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the backdrop", () => {
    const { onClose } = show();
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the control that opened it", () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const { rerender, props } = show();
    rerender(<StackManifestModal {...props} open={false} />);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("shows the privacy promise in every view", () => {
    show();
    expect(byId("privacy").textContent).toContain("100% local parsing");
    expect(byId("privacy").querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("never claims a network call", () => {
    show();
    expect(SOURCE).not.toMatch(/fetch\(|XMLHttpRequest|axios|navigator\.sendBeacon/);
  });
});

/* -------------------------------------------------------------------------- */
/* Input                                                                      */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — input", () => {
  it("labels the paste area", () => {
    show();
    expect(screen.getByRole("textbox", { name: en.pasteLabel })).toBe(pasteArea());
  });

  it("gives the paste area a name of its own", () => {
    show();
    expect(pasteArea().getAttribute("aria-label")).toBeNull();
    expect(screen.getByRole("textbox", { name: en.pasteLabel })).toBeTruthy();
  });

  it("hands the pasted content to the analyzer", () => {
    const { onAnalyzeManifest } = show();
    paste(PACKAGE_JSON);
    analyze();
    expect(onAnalyzeManifest).toHaveBeenCalledTimes(1);
    expect(onAnalyzeManifest.mock.calls[0][0]).toContain("left-pad");
  });

  it("passes no file hint for pasted content", () => {
    const { onAnalyzeManifest } = show();
    paste(PACKAGE_JSON);
    analyze();
    expect(onAnalyzeManifest.mock.calls[0][1]).toBeUndefined();
  });

  it("shows the report the analyzer returned", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("total").textContent).toContain("4");
    expect(byId("matched-count").textContent).toContain("2");
  });

  it("does not analyze an empty paste", () => {
    const { onAnalyzeManifest } = show();
    paste("   ");
    analyze();
    expect(onAnalyzeManifest).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(en.errors.empty_input);
  });

  it("reads a local .json file and analyzes it with the file name", async () => {
    const { onAnalyzeManifest } = show();
    const file = new File([PACKAGE_JSON], "package.json", { type: "application/json" });
    fireEvent.change(fileInput(), { target: { files: [file] } });
    await waitFor(() => expect(pasteArea().value).toContain("left-pad"));
    expect(onAnalyzeManifest).toHaveBeenCalledTimes(1);
    expect(onAnalyzeManifest.mock.calls[0][1]).toBe("package.json");
  });

  it("accepts .json, .toml and .mod files", () => {
    show();
    const accept = fileInput().getAttribute("accept") ?? "";
    expect(accept).toContain(".json");
    expect(accept).toContain(".toml");
    expect(accept).toContain(".mod");
  });

  it("refuses a file larger than 512 KiB without crashing", async () => {
    const { onAnalyzeManifest } = show();
    const big = new File([new Uint8Array(STACK_MANIFEST_MAX_BYTES + 1)], "big.json", {
      type: "application/json",
    });
    fireEvent.change(fileInput(), { target: { files: [big] } });
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toBe(en.errors.too_large);
    expect(onAnalyzeManifest).not.toHaveBeenCalled();
  });

  it("refuses a pasted payload larger than 512 KiB", () => {
    const { onAnalyzeManifest } = show();
    paste("x".repeat(STACK_MANIFEST_MAX_BYTES + 1));
    analyze();
    expect(onAnalyzeManifest).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(en.errors.too_large);
  });

  it("keeps the 512 KiB boundary inclusive", () => {
    const { onAnalyzeManifest } = show();
    paste("x".repeat(STACK_MANIFEST_MAX_BYTES));
    analyze();
    expect(onAnalyzeManifest).toHaveBeenCalledTimes(1);
  });

  it("reports an unreadable file instead of throwing", async () => {
    show();
    const file = new File(["not really"], "broken.json", { type: "application/json" });
    Object.defineProperty(file, "text", {
      value: () => Promise.reject(new Error("unreadable")),
    });
    fireEvent.change(fileInput(), { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  });
});

/* -------------------------------------------------------------------------- */
/* Ecosystems                                                                 */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — ecosystems", () => {
  it.each<[string, string, ManifestEcosystem]>([
    ["package.json", PACKAGE_JSON, "npm"],
    ["Cargo.toml", CARGO_TOML, "cargo"],
    ["pyproject.toml", PYPROJECT_TOML, "python"],
    ["go.mod", GO_MOD, "go"],
  ])("detects %s", (name, content, ecosystem) => {
    expect(detectManifestEcosystem(content, name)).toBe(ecosystem);
  });

  it("falls back to unknown for content it cannot place", () => {
    expect(detectManifestEcosystem("just some prose", "notes.txt")).toBe("unknown");
  });

  it("shows the detected ecosystem as a badge", () => {
    show({ onAnalyzeManifest: () => report({ ecosystem: "cargo" }) });
    paste(CARGO_TOML);
    analyze();
    expect(byId("ecosystem").textContent).toBe("Cargo");
  });

  it("shows an unknown ecosystem as unknown", () => {
    show({ onAnalyzeManifest: () => report({ ecosystem: "unknown" }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("ecosystem").textContent).toBe("Unknown");
  });
});

/* -------------------------------------------------------------------------- */
/* Coverage bar                                                               */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — coverage", () => {
  it("is a progress bar between 0 and 100", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    const bar = byId("coverage");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
  });

  it("names the bar for assistive tech", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("coverage").getAttribute("aria-label")).toBe(en.coverageLabel);
  });

  it("clamps a coverage above 100", () => {
    show({ onAnalyzeManifest: () => report({ coveragePercent: 140 }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("coverage").getAttribute("aria-valuenow")).toBe("100");
  });

  it("clamps a negative coverage to 0", () => {
    show({ onAnalyzeManifest: () => report({ coveragePercent: -12 }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("coverage").getAttribute("aria-valuenow")).toBe("0");
  });

  it("never puts NaN in the bar", () => {
    show({ onAnalyzeManifest: () => report({ coveragePercent: Number.NaN }) });
    paste(PACKAGE_JSON);
    analyze();
    const now = byId("coverage").getAttribute("aria-valuenow");
    expect(now).not.toBe("NaN");
    expect(Number(now)).toBeGreaterThanOrEqual(0);
    expect(Number(now)).toBeLessThanOrEqual(100);
  });

  it("never puts Infinity in the bar", () => {
    show({ onAnalyzeManifest: () => report({ coveragePercent: Number.POSITIVE_INFINITY }) });
    paste(PACKAGE_JSON);
    analyze();
    const now = byId("coverage").getAttribute("aria-valuenow");
    expect(now).not.toContain("Infinity");
    expect(Number(now)).toBeLessThanOrEqual(100);
  });

  it("shows the coverage number as text too", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("coverage-value").textContent).toBe("50%");
  });

  it("clamps in the pure helper as well", () => {
    expect(clampCoveragePercent(Number.NaN)).toBe(0);
    expect(clampCoveragePercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampCoveragePercent(-1)).toBe(0);
    expect(clampCoveragePercent(101)).toBe(100);
    expect(clampCoveragePercent(37.5)).toBe(37.5);
    expect(clampCoveragePercent(undefined)).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Counts and the archived banner                                             */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — summary counts", () => {
  it("counts the dependencies, the matches and the untracked ones", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("total").textContent).toContain("4");
    expect(byId("matched-count").textContent).toContain("2");
    expect(byId("untracked-count").textContent).toContain("2");
    expect(byId("archived-count").textContent).toContain("1");
  });

  it("warns about archived dependencies with an alert banner", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    const banner = byId("archived-banner");
    expect(banner.getAttribute("role")).toBe("alert");
    expect(banner.textContent).toContain("1");
    expect(banner.textContent).toContain("unmaintained");
  });

  it("shows no banner when nothing is archived", () => {
    show({ onAnalyzeManifest: () => report({ archivedInStack: [] }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(maybe("archived-banner")).toBeNull();
  });

  it("shows the positive safe state in the archived tab when there is no risk", () => {
    show({ onAnalyzeManifest: () => report({ archivedInStack: [] }) });
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(tab("archived"));
    expect(byId("archived-safe").textContent).toContain("safe");
  });

  it("lists the archived dependencies in the archived tab", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(tab("archived"));
    expect(byId("archived-item")).toBeTruthy();
    expect(within(byId("archived-list")).getByText("acme/old-lib")).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */
/* Tabs                                                                       */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — tabs", () => {
  it("shows three tabs in a tab list", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(screen.getAllByRole("tablist")).toHaveLength(1);
    expect(tabs()).toHaveLength(3);
  });

  it("names the tab list", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe(en.tabsLabel);
  });

  it("starts on the matched tab", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(tab("matched").getAttribute("aria-selected")).toBe("true");
    expect(tab("archived").getAttribute("aria-selected")).toBe("false");
  });

  it("switches the panel when a tab is clicked", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(tab("untracked"));
    expect(tab("untracked").getAttribute("aria-selected")).toBe("true");
    expect(byId("panel-untracked")).toBeTruthy();
    expect(maybe("panel-matched")).toBeNull();
  });

  it("counts the items on every tab", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(tab("matched").textContent).toContain("2");
    expect(tab("archived").textContent).toContain("1");
    expect(tab("untracked").textContent).toContain("2");
  });

  it("moves to the next tab with ArrowRight", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.keyDown(tab("matched"), { key: "ArrowRight" });
    expect(tab("archived").getAttribute("aria-selected")).toBe("true");
  });

  it("moves to the previous tab with ArrowLeft", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.keyDown(tab("untracked"), { key: "ArrowLeft" });
    expect(tab("archived").getAttribute("aria-selected")).toBe("true");
  });

  it("wraps around at the ends", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.keyDown(tab("untracked"), { key: "ArrowRight" });
    expect(tab("matched").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tab("matched"), { key: "ArrowLeft" });
    expect(tab("untracked").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the first tab with Home", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.keyDown(tab("archived"), { key: "Home" });
    expect(tab("matched").getAttribute("aria-selected")).toBe("true");
  });

  it("jumps to the last tab with End", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.keyDown(tab("matched"), { key: "End" });
    expect(tab("untracked").getAttribute("aria-selected")).toBe("true");
  });

  it("ignores the browser shortcut chords", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.keyDown(tab("matched"), { key: "ArrowRight", altKey: true });
    expect(tab("matched").getAttribute("aria-selected")).toBe("true");
  });

  it("keeps a single tab stop", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    expect(tab("matched").getAttribute("tabindex")).toBe("0");
    expect(tab("archived").getAttribute("tabindex")).toBe("-1");
    expect(tab("untracked").getAttribute("tabindex")).toBe("-1");
  });

  it("shows an empty state in the matched tab", () => {
    show({ onAnalyzeManifest: () => report({ matchedInLibrary: [] }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("matched-empty").textContent).toContain("starred");
  });

  it("shows an empty state in the untracked tab", () => {
    show({ onAnalyzeManifest: () => report({ untrackedDependencies: [] }) });
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(tab("untracked"));
    expect(byId("untracked-empty").textContent).toContain("tracked");
  });
});

/* -------------------------------------------------------------------------- */
/* Callbacks                                                                  */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — callbacks", () => {
  it("opens the starred repository when it is clicked", () => {
    const { onOpenRepo } = show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(within(byId("matched-list")).getByText("facebook/react"));
    expect(onOpenRepo).toHaveBeenCalledWith("facebook/react");
  });

  it("refuses to open an unsafe repository name", () => {
    const { onOpenRepo } = show({
      onAnalyzeManifest: () =>
        report({
          matchedInLibrary: [
            {
              dependency: {
                name: "evil",
                normalizedKey: "evil",
                versionSpec: null,
                section: "dependencies",
                ecosystem: "npm",
              },
              repoFullName: "javascript:alert(1)",
              matchConfidence: "exact_name",
              archived: false,
            },
          ],
        }),
    });
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(byId("open-repo"));
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it("asks for a search when an untracked dependency is clicked", () => {
    const { onSearchUntracked } = show();
    paste(PACKAGE_JSON);
    analyze();
    fireEvent.click(tab("untracked"));
    fireEvent.click(within(byId("untracked-list")).getAllByRole("button")[0]);
    expect(onSearchUntracked).toHaveBeenCalledWith("left-pad", "npm");
  });

  it("passes the ecosystem of the untracked dependency", () => {
    const { onSearchUntracked } = show({
      onAnalyzeManifest: () =>
        report({
          ecosystem: "cargo",
          untrackedDependencies: [
            {
              name: "serde",
              normalizedKey: "serde",
              versionSpec: "1.0",
              section: "dependencies",
              ecosystem: "cargo",
            },
          ],
        }),
    });
    paste(CARGO_TOML);
    analyze();
    fireEvent.click(tab("untracked"));
    fireEvent.click(byId("search-untracked"));
    expect(onSearchUntracked).toHaveBeenCalledWith("serde", "cargo");
  });

  it("does not crash when no callbacks are wired up", () => {
    show({ onAnalyzeManifest: undefined, onOpenRepo: undefined, onSearchUntracked: undefined });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("total")).toBeTruthy();
  });

  it("survives an analyzer that throws", () => {
    show({
      onAnalyzeManifest: () => {
        throw new Error("engine exploded");
      },
    });
    paste(PACKAGE_JSON);
    analyze();
    expect(screen.getByRole("alert").textContent).toBe(en.errors.analysis_failed);
  });

  it("reports a parse error the analyzer returned", () => {
    show({ onAnalyzeManifest: () => report({ parseError: "invalid_json" }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("error").textContent).toBe(en.errors.invalid_json);
  });

  it("keeps an unknown parse error readable", () => {
    show({ onAnalyzeManifest: () => report({ parseError: "something_odd" }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("error").textContent).toContain("something_odd");
  });
});

/* -------------------------------------------------------------------------- */
/* The built-in fallback analyzer                                             */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — built-in fallback analyzer", () => {
  it("parses package.json without any analyzer", () => {
    show({ onAnalyzeManifest: undefined });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("ecosystem").textContent).toBe("npm");
    expect(byId("total").textContent).toContain("5");
  });

  it("lists every npm section", () => {
    const result = analyzeManifestLocally(PACKAGE_JSON, "package.json");
    const sections = result.untrackedDependencies.map((d) => d.section);
    expect(sections).toContain("dependencies");
    expect(sections).toContain("devDependencies");
    expect(sections).toContain("peerDependencies");
    expect(sections).toContain("optionalDependencies");
  });

  it("parses Cargo.toml dependencies", () => {
    const result = analyzeManifestLocally(CARGO_TOML, "Cargo.toml");
    expect(result.ecosystem).toBe("cargo");
    expect(result.untrackedDependencies.map((d) => d.name)).toEqual(["serde", "tokio", "criterion"]);
  });

  it("reads the version out of a Cargo inline table", () => {
    const result = analyzeManifestLocally(CARGO_TOML, "Cargo.toml");
    expect(result.untrackedDependencies[1].versionSpec).toBe("1.0");
  });

  it("marks Cargo dev dependencies as dev dependencies", () => {
    const result = analyzeManifestLocally(CARGO_TOML, "Cargo.toml");
    expect(result.untrackedDependencies[2].section).toBe("devDependencies");
  });

  it("parses pyproject.toml requirements", () => {
    const result = analyzeManifestLocally(PYPROJECT_TOML, "pyproject.toml");
    expect(result.ecosystem).toBe("python");
    expect(result.untrackedDependencies.map((d) => d.name)).toEqual(["requests", "flask", "pytest"]);
  });

  it("keeps the version spec of a python requirement", () => {
    const result = analyzeManifestLocally(PYPROJECT_TOML, "pyproject.toml");
    expect(result.untrackedDependencies[0].versionSpec).toBe(">=2.0");
  });

  it("normalizes a python package name the PEP 503 way", () => {
    const result = analyzeManifestLocally('[project]\ndependencies = ["Flask_Login"]', "pyproject.toml");
    expect(result.untrackedDependencies[0].normalizedKey).toBe("flask-login");
  });

  it("parses go.mod requirements", () => {
    const result = analyzeManifestLocally(GO_MOD, "go.mod");
    expect(result.ecosystem).toBe("go");
    expect(result.untrackedDependencies.map((d) => d.name)).toEqual([
      "github.com/gin-gonic/gin",
      "golang.org/x/text",
      "github.com/pkg/errors",
    ]);
  });

  it("reads the version of a go requirement", () => {
    const result = analyzeManifestLocally(GO_MOD, "go.mod");
    expect(result.untrackedDependencies[0].versionSpec).toBe("v1.9.1");
  });

  it("reports a broken JSON instead of throwing", () => {
    const result = analyzeManifestLocally("{not json", "package.json");
    expect(result.parseError).toBe("invalid_json");
    expect(result.totalDependencies).toBe(0);
  });

  it("reports a broken manifest without throwing", () => {
    const result = analyzeManifestLocally("hello world", "notes.txt");
    expect(result.parseError).toBe("not_a_manifest");
  });

  it("reports an empty paste", () => {
    expect(analyzeManifestLocally("   ", "package.json").parseError).toBe("empty_input");
  });

  it("reads TOML tables and values", () => {
    const entries = readTomlEntries('[a]\nx = "1"\n[b]\ny = 2\n');
    expect(entries.map((e) => [e.table, e.key])).toEqual([
      ["a", "x"],
      ["b", "y"],
    ]);
  });

  it("reads a multi-line TOML array", () => {
    const entries = readTomlEntries('[project]\ndependencies = [\n  "a",\n  "b",\n]\n');
    expect(entries).toHaveLength(1);
    expect(entries[0].value).toContain("a");
  });

  it("keeps a hash inside a TOML string", () => {
    const entries = readTomlEntries('[a]\nx = "a # b"\n');
    expect(entries[0].value).toContain("#");
  });

  it("infers the repository of a git dependency", () => {
    expect(inferGitHubFullName("left-pad", "github:acme/left-pad", "npm")).toBe("acme/left-pad");
    expect(inferGitHubFullName("dep", "https://github.com/acme/dep", "cargo")).toBe("acme/dep");
    expect(inferGitHubFullName("dep", "dep @ git+https://github.com/acme/dep", "python")).toBe("acme/dep");
    expect(inferGitHubFullName("github.com/acme/dep", "v1.0.0", "go")).toBe("acme/dep");
  });

  it("infers nothing for a plain package", () => {
    expect(inferGitHubFullName("react", "^19.1.0", "npm")).toBeNull();
    expect(inferGitHubFullName("serde", "1.0", "cargo")).toBeNull();
  });

  it("truncates a huge dependency list and says so", () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < STACK_MANIFEST_MAX_DEPENDENCIES + 25; i += 1) many[`pkg-${i}`] = "1.0.0";
    const result = analyzeManifestLocally(JSON.stringify({ dependencies: many }), "package.json");
    expect(result.truncated).toBe(true);
    expect(result.untrackedDependencies).toHaveLength(STACK_MANIFEST_MAX_DEPENDENCIES);
    expect(result.totalDependencies).toBe(STACK_MANIFEST_MAX_DEPENDENCIES + 25);
  });

  it("marks a truncated report in the dialog", () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < STACK_MANIFEST_MAX_DEPENDENCIES + 5; i += 1) many[`pkg-${i}`] = "1.0.0";
    show({
      onAnalyzeManifest: () => analyzeManifestLocally(JSON.stringify({ dependencies: many }), "package.json"),
    });
    paste(PACKAGE_JSON);
    analyze();
    expect(maybe("truncated")).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                    */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — locales", () => {
  it.each(STACK_MANIFACT_LOCALES)("renders the whole dialog in %s", (locale) => {
    show({ locale });
    paste(PACKAGE_JSON);
    analyze();
    const t = STACK_MANIFEST_STRINGS[locale];
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t.title);
    expect(byId("privacy").textContent).toContain(t.privacy);
    expect(byId("ecosystem").textContent).toBe(t.ecosystems.npm);
    expect(screen.getByRole("button", { name: t.analyze })).toBeTruthy();
    expect(screen.getByRole("tablist").getAttribute("aria-label")).toBe(t.tabsLabel);
    expect(tabs().map((el) => el.textContent)).toEqual([
      `${t.tabMatched}2`,
      `${t.tabArchived}1`,
      `${t.tabUntracked}2`,
    ]);
  });

  it.each(STACK_MANIFACT_LOCALES)("keeps every string in %s", (locale) => {
    expect(Object.keys(STACK_MANIFEST_STRINGS[locale]).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(STACK_MANIFEST_STRINGS[locale].errors).sort()).toEqual(
      Object.keys(en.errors).sort(),
    );
  });

  it.each(["fr", "", undefined, "toString", "zh-HK"])("falls back to English for %j", (locale) => {
    expect(resolveStackManifestLocale(locale)).toBe("en");
  });

  it("names the dialog in the chosen locale", () => {
    show({ locale: "ja" });
    expect(screen.getByRole("dialog", { name: STACK_MANIFEST_STRINGS.ja.title })).toBeTruthy();
  });

  it("speaks the locale of the report messages", () => {
    show({ locale: "zh-TW", onAnalyzeManifest: () => report({ parseError: "invalid_json" }) });
    paste(PACKAGE_JSON);
    analyze();
    expect(byId("error").textContent).toBe(STACK_MANIFEST_STRINGS["zh-TW"].errors.invalid_json);
  });
});

/* -------------------------------------------------------------------------- */
/* Accessibility and safety                                                   */
/* -------------------------------------------------------------------------- */

describe("StackManifestModal — accessibility and safety", () => {
  it.each(STACK_MANIFACT_LOCALES)("keeps visible labels inside accessible names in %s", (locale) => {
    show({ locale });
    paste(PACKAGE_JSON);
    analyze();
    for (const control of [...screen.getAllByRole("button"), ...screen.queryAllByRole("link")]) {
      const label = control.getAttribute("aria-label");
      const visible = control.textContent?.trim() ?? "";
      expect(label ?? visible).not.toBe("");
      if (label) expect(label).toContain(visible);
    }
  });

  it("uses plain buttons", () => {
    show();
    paste(PACKAGE_JSON);
    analyze();
    for (const button of screen.getAllByRole("button")) {
      expect(button.getAttribute("type")).toBe("button");
    }
  });

  it("never injects HTML", () => {
    expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });

  it("hardcodes no colors", () => {
    expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(SOURCE).not.toMatch(/rgb\(|rgba\(|hsl\(/);
  });

  it("renders hostile manifest text as text", () => {
    const evil = "<img src=x onerror=alert(1)>";
    show({
      onAnalyzeManifest: () =>
        report({
          matchedInLibrary: [
            {
              dependency: {
                name: evil,
                normalizedKey: "evil",
                versionSpec: null,
                section: "dependencies",
                ecosystem: "npm",
              },
              repoFullName: "acme/evil",
              matchConfidence: "exact_name",
              archived: false,
            },
          ],
          untrackedDependencies: [
            {
              name: evil,
              normalizedKey: "evil",
              versionSpec: null,
              section: "dependencies",
              ecosystem: "npm",
            },
          ],
        }),
    });
    paste(PACKAGE_JSON);
    analyze();
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("img, script")).toBeNull();
    expect(within(dialog).getAllByText(evil).length).toBeGreaterThan(0);
  });

  it("rejects unsafe repository names", () => {
    expect(isSafeRepoFullName("acme/tool")).toBe(true);
    for (const bad of [
      "javascript:alert(1)",
      "a/b/c",
      "a/..",
      "../x",
      "a",
      "",
      "a b/c",
      "a/b?x=1",
      "a/b#frag",
    ]) {
      expect(isSafeRepoFullName(bad)).toBe(false);
    }
    expect(isSafeRepoFullName(null)).toBe(false);
    expect(isSafeRepoFullName(undefined)).toBe(false);
  });

  it("keeps the layout inside a 390px screen", () => {
    const widths = [...SOURCE.matchAll(/(?<![\w-])(?:min-)?w-\[(\d+)px\]/g)].map((m) => Number(m[1]));
    for (const width of widths) expect(width).toBeLessThanOrEqual(390);
    expect(SOURCE).toContain("overflow-x-hidden");
    expect(SOURCE).toContain("[overflow-wrap:anywhere]");
  });
});
