// @vitest-environment happy-dom
/**
 * The Awesome README studio in the export menu of the library. The real engine runs on the real
 * library entries; only the clipboard and the download are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo } from "react";
import type { AsterismState, Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import type { DownloadTextFileOptions } from "../src/lib/download";
import * as download from "../src/lib/download";
import { preloadLazyViews } from "../src/lib/lazyView";
import { LibraryView } from "../src/views/LibraryView";
import type { StarManagerActions } from "../src/views/library/model";

/** Put together at run time, so that no credential-shaped text is in the repository. */
const FAKE_TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "A tool",
    language: "TypeScript",
    stars: 2000,
    topics: ["cli"],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    ...patch,
  };
}

const REPOS = [
  repo("up/stream", { pushedAt: "2026-12-20T00:00:00Z" }),
  repo("fast/parser", { language: "Rust", stars: 9000, license: "Apache-2.0" }),
  repo("old/parser", { archived: true }),
  repo("calm/other", {
    topics: ["reader"],
    stars: 10,
    description: `Leaked ${FAKE_TOKEN} <script>alert(1)</script> https://evil.example`,
    htmlUrl: "https://evil.example/calm/other",
  }),
];

function libraryState(repos = REPOS): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "octo-reader" },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: repos.map(({ fullName }) => ({
      login: "octo-reader",
      repo: fullName,
      starredAt: "2026-12-01T00:00:00Z",
      starsWhenSeen: null,
    })),
    decisions: {},
    decisionAnnotations: {
      "up/stream": { note: `my private thought ${FAKE_TOKEN}`, tags: ["secret-project"] },
    },
    summaries: { "up/stream": "private summary" },
    briefs: {},
    starCollections: [
      {
        id: "daily",
        name: "Daily drivers",
        repoFullNames: ["up/stream", "calm/other"],
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ],
    repoUsageStatus: {},
    releaseRadar: undefined,
  } as unknown as AsterismState;
}

const EMPTY = {};
const noop = () => undefined;
const manager = new Proxy({}, { get: () => noop }) as StarManagerActions;

function Harness({ locale = "en", repos }: { locale?: SupportedLocale; repos?: Repo[] }) {
  const state = useMemo(() => libraryState(repos), [repos]);
  const slice = useMemo(
    () => ({ ...state, me: state.config.me, getConfig: () => state.config }),
    [state],
  );
  return (
    <LibraryView
      slice={slice}
      locale={locale}
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      onNotify={noop}
      starManager={manager}
    />
  );
}

const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const dialog = () => screen.getByTestId("awesome-readme-dialog");
const showMarkdown = () => fireEvent.click(within(dialog()).getByRole("tab", { name: "Markdown" }));
const code = () => screen.getByTestId("awesome-readme-code").textContent!;
/** The names of the entries, in document order. */
const order = () => [...code().matchAll(/^- \[([^\]]+)\]\(https/gm)].map((match) => match[1]);
const outline = () =>
  within(screen.getByTestId("awesome-readme-outline"))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("span")!.textContent);
let downloads: DownloadTextFileOptions[];
let copied: string[];

function openStudio(props: { locale?: SupportedLocale; repos?: Repo[] } = {}) {
  const view = render(<Harness {...props} />);
  click("library-export");
  click("library-awesome-readme");
  return view;
}

beforeAll(async () => {
  // Views first, then the dialogs in them: each level registers the next one.
  for (let level = 0; level < 2; level++) await preloadLazyViews();
});
beforeEach(() => {
  localStorage.clear();
  downloads = [];
  copied = [];
  vi.spyOn(download, "downloadTextFile").mockImplementation((options) => void downloads.push(options));
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void copied.push(text) },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Awesome README studio in the export menu", () => {
  it("opens from the menu and gives the focus back when it closes", () => {
    openStudio();
    expect(screen.getByRole("dialog", { name: "Awesome README studio" })).toBe(dialog());
    expect(screen.queryByTestId("library-awesome-readme")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("awesome-readme-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("library-export"));
  });

  it("writes the library with the real engine, and only links to GitHub", () => {
    openStudio();
    // The built-in fallback would open a section for every first topic instead.
    expect(outline()).toEqual(["cli", "Other"]);
    showMarkdown();
    expect(code()).toContain(
      "- [fast/parser](https://github.com/fast/parser) - A tool. ★ 9k `Apache-2.0`",
    );
    expect(code()).not.toContain("old/parser");
    const targets = [...code().matchAll(/(?<!\\)\]\(([^)]*)\)/g)].map((match) => match[1]!);
    expect(targets).toContain("https://github.com/calm/other");
    expect(targets.every((target) => /^(?:#|https:\/\/github\.com\/)/.test(target))).toBe(true);
    // An address in a description stays visible, but as code.
    expect(code()).toContain("`https://evil.example`");
    expect(code()).toContain("\\<script\\>");
  });

  it("offers the four groupings and the three orders on library data", () => {
    openStudio();
    click("awesome-readme-group-language");
    expect(outline()).toEqual(["Rust", "TypeScript"]);
    click("awesome-readme-group-list");
    expect(outline()).toEqual(["Daily drivers", "Other"]);
    click("awesome-readme-group-flat");
    expect(outline()).toEqual(["All projects"]);

    showMarkdown();
    expect(order()).toEqual(["fast/parser", "up/stream", "calm/other"]);
    click("awesome-readme-sort-name_asc");
    expect(order()).toEqual(["calm/other", "fast/parser", "up/stream"]);
    click("awesome-readme-sort-recent_push");
    expect(order()).toEqual(["up/stream", "calm/other", "fast/parser"]);
  });

  it("keeps private data out, and publishes a note only on request", () => {
    openStudio();
    showMarkdown();
    expect(code()).not.toMatch(/private|secret-project|octo-reader/);
    expect(code()).not.toContain(FAKE_TOKEN);
    expect(screen.getByTestId("awesome-readme-mask-warning").textContent).toContain("1 suspected");

    click("awesome-readme-option-notes");
    expect(code()).toContain("\n  > my private thought \\[redacted-secret\\]");
    expect(code()).not.toContain(FAKE_TOKEN);
    expect(code()).not.toMatch(/private summary|secret-project/);
    expect(screen.getByTestId("awesome-readme-mask-warning").textContent).toContain("2 suspected");

    // The choice is not remembered.
    fireEvent.keyDown(document, { key: "Escape" });
    click("library-export");
    click("library-awesome-readme");
    showMarkdown();
    expect(code()).not.toContain("private thought");
  });

  it("copies and downloads exactly what it shows", async () => {
    openStudio();
    fireEvent.change(screen.getByTestId("awesome-readme-title-input"), {
      target: { value: "Awesome Toolbox" },
    });
    showMarkdown();
    await act(async () => click("awesome-readme-copy"));
    await act(async () => click("awesome-readme-download"));
    expect(code()).toMatch(/^# Awesome Toolbox\n/);
    expect(copied).toEqual([code()]);
    expect(downloads).toMatchObject([{ filename: "awesome-toolbox.md", content: code() }]);
  });

  it("covers the current view, not the whole library", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:rust" } });
    click("library-export");
    click("library-awesome-readme");
    showMarkdown();
    expect(order()).toEqual(["fast/parser"]);
  });

  it("explains a view that only holds archived projects", () => {
    openStudio({ repos: [REPOS[2]!] });
    expect(screen.getByTestId("awesome-readme-empty").textContent).toContain("is archived");
    click("awesome-readme-option-archived");
    showMarkdown();
    expect(order()).toEqual(["old/parser"]);
  });

  it("cannot open on a view without a project", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:cobol" } });
    click("library-export");
    expect(screen.getByTestId<HTMLButtonElement>("library-awesome-readme").disabled).toBe(true);
  });

  it.each([
    ["zh-TW", "Awesome README 工作室", "目錄"],
    ["zh-CN", "Awesome README 工作室", "目录"],
    ["en", "Awesome README studio", "Contents"],
    ["ja", "Awesome README スタジオ", "目次"],
    ["ko", "Awesome README 스튜디오", "목차"],
  ] as const)("speaks %s in the menu, the dialog and the document", (locale, name, contents) => {
    render(<Harness locale={locale} />);
    click("library-export");
    expect(screen.getByTestId("library-awesome-readme").textContent).toBe(`${name}…`);
    click("library-awesome-readme");
    expect(screen.getByRole("dialog", { name })).toBe(dialog());
    showMarkdown();
    expect(code()).toContain(`\n## ${contents}\n`);
  });
});
