// @vitest-environment happy-dom
/** The Contribution Radar dialog on its own, with the real engine behind it. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CONTRIBUTION_RADAR_MAX_IMPORT_BYTES, SUPPORTED_LOCALES, type ContributionRepo } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContributionRadarModal,
  contributionRadarExample,
  contributionRadarFilename,
  type ContributionRadarModalProps,
} from "../src/components/ContributionRadarModal";
import { CONTRIBUTION_RADAR_STRINGS } from "../src/components/contributionRadarStrings";
import type { ContributionScan } from "../src/lib/contributionScan";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const t = CONTRIBUTION_RADAR_STRINGS.en;
// Put together here, so that no scanner takes the test for a leak.
const TOKEN = ["gh", "p_", "Ab3".repeat(12)].join("");
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const issue = (repo: string, number: number, labels: string[], patch: object = {}) => ({
  html_url: `https://github.com/${repo}/issues/${number}`,
  title: `Issue ${number}`,
  labels: labels.map((name) => ({ name })),
  state: "open",
  comments: 1,
  created_at: daysAgo(100),
  updated_at: daysAgo(2),
  user: { login: "octocat" },
  ...patch,
});
const STARRED: ContributionRepo[] = [
  { fullName: "acme/engine", language: "Rust" },
  { fullName: "acme/site", language: "TypeScript" },
];
const ISSUES = [
  issue("acme/engine", 1, ["good first issue", "docs"]),
  issue("acme/site", 2, ["help wanted"], { updated_at: daysAgo(60) }),
  issue("other/tool", 3, ["good first issue"], { assignees: [{ login: "ada" }] }),
];
const scanOf = (patch: Partial<ContributionScan> = {}): ContributionScan => ({
  issues: ISSUES,
  repos: [{ fullName: "other/tool", language: "Go" }],
  searched: 2,
  available: 2,
  more: false,
  incomplete: false,
  ...patch,
});

const writeText = vi.fn<(text: string) => Promise<void>>();

function open(props: Partial<ContributionRadarModalProps> = {}) {
  const onClose = vi.fn();
  const scan = vi.fn<NonNullable<ContributionRadarModalProps["scan"]>>(async () => scanOf());
  render(<ContributionRadarModal locale="en" starred={STARRED} scan={scan} onClose={onClose} {...props} />);
  return { onClose, scan };
}
const get = (name: string) => screen.getByTestId(`contribution-radar-${name}`);
const query = (name: string) => screen.queryByTestId(`contribution-radar-${name}`);
const click = (name: string) => fireEvent.click(get(name));
const links = () => screen.queryAllByTestId("contribution-radar-item").map((item) => within(item).getByRole("link"));
const shown = () => links().map((link) => Number(link.getAttribute("href")!.split("/").at(-1))).sort();
const status = () => get("status").textContent;
const paste = (text: string) => {
  if (!query("paste")) click("paste-toggle");
  fireEvent.change(get("paste"), { target: { value: text } });
  click("read");
};
async function searchAll(props: Partial<ContributionRadarModalProps> = {}) {
  const handlers = open(props);
  click("starred");
  click("scan");
  await screen.findAllByTestId("contribution-radar-item");
  return handlers;
}

beforeEach(() => {
  vi.mocked(downloadTextFile).mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("searching", () => {
  it("does nothing until it is asked to, then searches the chosen scope", async () => {
    const { scan } = open();
    expect(get("ready").textContent).toContain(t.readyHint);
    expect(scan).not.toHaveBeenCalled();
    expect(get("starred").getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(get("language"), { target: { value: "Rust" } });
    fireEvent.change(get("topic"), { target: { value: " cli " } });
    click("scan");
    expect(status()).toBe(t.scanning);
    expect(query("loading")).not.toBeNull();
    await screen.findByTestId("contribution-radar-item");
    expect(scan).toHaveBeenCalledWith({ starredOnly: true, language: "Rust", topic: "cli" }, expect.any(AbortSignal));
    expect(shown()).toEqual([1]);
    expect(get("notes").textContent).toBe(t.searchedStars("2", "2"));
  });

  it("starts with public projects when nothing is starred", async () => {
    const { scan } = open({ starred: [] });
    expect(get("starred").getAttribute("aria-pressed")).toBe("false");
    // Common languages are offered without a library.
    expect(within(get("language")).getByRole("option", { name: "Python" })).toBeTruthy();
    click("scan");
    await screen.findAllByTestId("contribution-radar-item");
    expect(scan.mock.calls[0]![0].starredOnly).toBe(false);
    expect(get("notes").textContent).toBe(t.searchedPublic("2"));
  });

  it("can be cancelled with the same button, and ignores the late answer", async () => {
    let signal: AbortSignal | undefined;
    let answer: (scan: ContributionScan) => void = () => undefined;
    open({
      scan: (_scope, given) => {
        signal = given;
        return new Promise((done) => (answer = done));
      },
    });
    const button = get("scan");
    button.focus();
    fireEvent.click(button);
    expect(button.textContent).toBe(t.cancel);
    fireEvent.click(button);
    expect(signal!.aborted).toBe(true);
    await act(async () => answer(scanOf()));
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe(t.scan);
    expect(links()).toEqual([]);
  });

  it("aborts a running search when it closes", () => {
    let signal: AbortSignal | undefined;
    open({ scan: (_scope, given) => ((signal = given), new Promise(() => undefined)) });
    click("scan");
    cleanup();
    expect(signal!.aborted).toBe(true);
  });

  it.each([
    [{ kind: "offline" as const }, t.problems.offline],
    [{ kind: "rateLimited" as const }, t.problems.rateLimited],
    [{ kind: "failed" as const, text: "The token expired." }, "The token expired."],
    [{ kind: "failed" as const, text: "" }, t.problems.failed],
  ])("explains %j and offers to paste", async (answer, text) => {
    open({ scan: () => Promise.reject(new Error("?")), describeError: () => answer });
    click("scan");
    expect((await screen.findByRole("alert")).textContent).toBe(text);
    expect(get("problem").dataset.kind).toBe(answer.kind);
    expect(query("loading")).toBeNull();
    click("use-paste");
    await waitFor(() => expect(document.activeElement).toBe(get("paste")));
  });

  it("does not even ask when the browser is offline", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { scan } = open();
    click("scan");
    expect(screen.getByRole("alert").textContent).toBe(t.problems.offline);
    expect(scan).not.toHaveBeenCalled();
  });

  it("tells an empty scope from a scope without issues, and what is missing", async () => {
    const scan = vi
      .fn<NonNullable<ContributionRadarModalProps["scan"]>>()
      .mockResolvedValueOnce(scanOf({ issues: [], searched: 0, available: 0 }))
      .mockResolvedValueOnce(scanOf({ issues: [], more: true, incomplete: true }));
    open({ scan });
    click("scan");
    await waitFor(() => expect(status()).toBe(t.noProjects));
    click("scan");
    await waitFor(() => expect(status()).toBe(t.noIssues));
    expect(get("notes").textContent).toBe([t.searchedStars("2", "2"), t.newestOnly, t.incomplete].join(" "));
    expect(query("copy")).toBeNull();
  });

  it("says when the list no longer matches the scope", async () => {
    await searchAll();
    expect(query("scope-changed")).toBeNull();
    fireEvent.change(get("topic"), { target: { value: "cli" } });
    expect(get("scope-changed").textContent).toBe(t.scopeChanged);
    fireEvent.change(get("topic"), { target: { value: " " } });
    expect(query("scope-changed")).toBeNull();
    click("starred");
    expect(query("scope-changed")).not.toBeNull();
    expect(shown()).toEqual([1, 2]);
  });
});

describe("without a search", () => {
  it.each(["demo", "disconnected"] as const)("explains %s and offers to paste", (blocked) => {
    const onOpenSettings = vi.fn();
    open({ scan: undefined, blocked, onOpenSettings });
    expect(get("blocked").textContent).toContain(t.blocked[blocked]);
    expect(query("scan")).toBeNull();
    expect(query("paste")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t.settings }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    click("example");
    click("read");
    expect(shown()).toEqual([1, 2, 3]);
    expect(query("paste")).toBeNull();
    // The language still filters what is here.
    expect(query("language")).not.toBeNull();
    expect(query("topic")).toBeNull();
  });
});

describe("pasting", () => {
  it.each([
    ["", t.problems.empty],
    ["{", t.problems.invalidJson],
    ["[]", t.problems.noIssues],
    ['[{"title":"x","html_url":"https://evil.dev/a/b/issues/1","labels":["good first issue"]}]', t.problems.noIssues],
  ])("explains what is wrong with %j", (text, message) => {
    open();
    paste(text);
    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(get("paste").getAttribute("aria-invalid")).toBe("true");
    expect(get("paste").getAttribute("aria-describedby")).toContain(screen.getByRole("alert").id);
    fireEvent.change(get("paste"), { target: { value: "x" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a pasted list in full and counts what it left out", () => {
    open();
    fireEvent.change(get("language"), { target: { value: "Rust" } });
    paste(JSON.stringify([...ISSUES, ISSUES[0], null, issue("a/b", 9, ["bug"])]));
    expect(shown()).toEqual([1, 2, 3]);
    expect(get("notes").textContent).toBe(t.leftOut("3"));
    expect(status()).toBe(t.found("3", "3"));
  });

  it("reads a file, and refuses one that is too large or unreadable", async () => {
    open();
    click("paste-toggle");
    const choose = (file: object) => fireEvent.change(get("file"), { target: { files: [file] } });
    choose({ size: CONTRIBUTION_RADAR_MAX_IMPORT_BYTES + 1 });
    expect(screen.getByRole("alert").textContent).toBe(t.problems.tooLarge);
    choose({ size: 1, text: () => Promise.reject(new Error()) });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(t.problems.file));
    choose(new File([JSON.stringify({ items: ISSUES })], "issues.json"));
    await waitFor(() => expect(shown()).toEqual([1, 2, 3]));
  });

  it("offers an example that the engine accepts", () => {
    const example = contributionRadarExample(Date.parse("2026-06-30T00:00:00Z"));
    expect(example).toContain("2026-06-28");
    expect(JSON.parse(example)).toHaveLength(3);
  });
});

describe("the list", () => {
  it("filters with pressed buttons", async () => {
    await searchAll();
    expect(shown()).toEqual([1, 2, 3]);
    const pressed = () =>
      screen.getAllByRole("button", { pressed: true }).map((button) => button.textContent);
    expect(pressed()).toEqual([t.labels.all, t.periods.any]);
    click("label-goodFirst");
    expect(shown()).toEqual([1, 3]);
    click("available");
    expect(shown()).toEqual([1]);
    expect(pressed()).toEqual([t.labels.goodFirst, t.periods.any, t.available]);
    click("label-helpWanted");
    click("period-month");
    expect(shown()).toEqual([]);
    expect(get("no-match").textContent).toContain(t.noMatch("3"));
    click("clear");
    expect(shown()).toEqual([1, 2, 3]);
    expect(document.activeElement).toBe(get("label-all"));
    fireEvent.change(get("language"), { target: { value: "Go" } });
    expect(shown()).toEqual([3]);
  });

  it("shows facts, reasons and a safe link", async () => {
    await searchAll();
    const card = screen
      .getAllByTestId("contribution-radar-item")
      .find((item) => item.textContent!.includes("acme/engine"))!;
    for (const text of ["#1", "Rust", "Good start", "In your stars", "docs", "Comments: 1", "Updated 2d ago", "@octocat"]) {
      expect(card.textContent).toContain(text);
    }
    for (const link of links()) {
      expect(link.getAttribute("href")).toMatch(/^https:\/\/github\.com\/[\w-]+\/[\w-]+\/issues\/\d+$/);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.textContent).toContain(t.opensGithub);
    }
  });

  it("renders markup as text and hides credentials", () => {
    open();
    paste(
      JSON.stringify([
        issue("acme/engine", 1, ["good first issue", "<b>bold</b>"], { title: `<img src=x onerror=alert(1)> ${TOKEN}` }),
        issue("acme/engine", 2, ["good first issue"], { html_url: "javascript:alert(1)" }),
      ]),
    );
    expect(shown()).toEqual([1]);
    const dialog = get("dialog");
    expect(dialog.querySelector("img, b, script")).toBeNull();
    const list = screen.getByTestId("contribution-radar-item").textContent!;
    expect(list).toContain("<img src=x onerror=alert(1)> [redacted-secret]");
    expect(list).toContain("<b>bold</b>");
    click("copy");
    expect(writeText.mock.calls[0]![0]).not.toContain(TOKEN);
  });

  it("grows by a page at a time", () => {
    open();
    paste(JSON.stringify(Array.from({ length: 70 }, (_, i) => issue(`o${i}/r`, i + 1, ["help wanted"]))));
    expect(links()).toHaveLength(30);
    expect(get("more").textContent).toBe(t.showMore("30"));
    click("more");
    expect(get("more").textContent).toBe(t.showMore("10"));
    click("more");
    expect(links()).toHaveLength(70);
    expect(query("more")).toBeNull();
  });
});

describe("exporting", () => {
  it("copies and downloads exactly what is on the screen", async () => {
    await searchAll();
    click("label-goodFirst");
    click("copy");
    await waitFor(() => expect(get("export-status").textContent).toBe(t.copied));
    const text = writeText.mock.calls[0]![0];
    expect(text).toContain("https://github.com/acme/engine/issues/1");
    expect(text).not.toContain("acme/site");
    expect(text).not.toContain("octocat");
    click("download");
    expect(downloadTextFile).toHaveBeenCalledWith({
      filename: `asterism-contribution-radar-${new Date().toISOString().slice(0, 10)}.md`,
      content: text,
      mimeType: "text/markdown;charset=utf-8",
    });
    // The message belongs to the old text.
    fireEvent.change(get("format"), { target: { value: "text" } });
    expect(get("export-status").textContent).toBe("");
    click("download");
    expect(vi.mocked(downloadTextFile).mock.calls[1]![0].filename).toMatch(/\.txt$/);
  });

  it("admits when it could not", async () => {
    await searchAll();
    writeText.mockRejectedValueOnce(new Error("denied"));
    click("copy");
    await waitFor(() => expect(get("export-status").textContent).toBe(t.copyFailed));
    vi.mocked(downloadTextFile).mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    click("download");
    expect(get("export-status").textContent).toBe(t.downloadFailed);
  });

  it("only lets a date into the file name", () => {
    expect(contributionRadarFilename("markdown", "2026-06-30T12:00:00.000Z")).toBe("asterism-contribution-radar-2026-06-30.md");
    for (const asOf of [null, "../../etc/passwd", "x2026-06-30"]) {
      expect(contributionRadarFilename("text", asOf)).toBe("asterism-contribution-radar.txt");
    }
  });
});

describe("the dialog", () => {
  it("closes with Escape, the button and the backdrop, and keeps Tab inside", () => {
    const { onClose } = open();
    const dialog = screen.getByRole("dialog", { name: "Contribution Radar" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: t.close }));
    fireEvent.click(document.querySelector(".drawer-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(3);
    get("paste-toggle").focus();
    fireEvent.keyDown(get("paste-toggle"), { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: t.close }));
  });

  it.each([...SUPPORTED_LOCALES, "fr"])("names every control in %s", async (locale) => {
    await searchAll({ locale });
    click("paste-toggle");
    const strings = CONTRIBUTION_RADAR_STRINGS[locale === "fr" ? "en" : (locale as "en")];
    expect(get("dialog").getAttribute("lang")).toBe(locale === "fr" ? "en" : locale);
    expect(get("scan").textContent).toBe(strings.scan);
    expect(screen.getByLabelText(strings.language)).toBe(get("language"));
    expect(screen.getByLabelText(strings.topic)).toBe(get("topic"));
    expect(screen.getByLabelText(strings.pasteLabel)).toBe(get("paste"));
    expect(screen.getByRole("group", { name: strings.labelGroup })).toBeTruthy();
    expect(screen.getByRole("group", { name: strings.periodGroup })).toBeTruthy();
    for (const button of screen.getAllByRole("button")) {
      expect((button.getAttribute("aria-label") ?? button.textContent)!.trim()).not.toBe("");
    }
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has every text in five languages, each its own", () => {
    const flat = (value: unknown, path = ""): Array<[string, string]> =>
      typeof value === "string"
        ? [[path, value]]
        : typeof value === "function"
          ? [[path, String((value as (...args: string[]) => string)("1", "2"))]]
          : Object.entries(value as object).flatMap(([key, inner]) => flat(inner, `${path}.${key}`));
    const all = SUPPORTED_LOCALES.map((locale) => new Map(flat(CONTRIBUTION_RADAR_STRINGS[locale])));
    for (const [path, text] of all[0]!) {
      const texts = all.map((strings) => strings.get(path) ?? "");
      expect(text.trim() && texts.every((value) => value.trim()), path).toBeTruthy();
      if (path !== ".formats.markdown") expect(new Set(texts).size, path).toBeGreaterThan(2);
    }
  });

  it("uses theme tokens and React text only", () => {
    for (const file of [
      "components/ContributionRadarModal.tsx",
      "components/contributionRadarStrings.ts",
      "views/explore/ContributionRadarHost.tsx",
      "views/explore/ContributionRadarTrigger.tsx",
    ]) {
      const source = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
      expect(source, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
      expect(source, file).not.toMatch(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b(?!\w)|\b(?:rgb|hsl|oklch)a?\(/i);
    }
  });
});
