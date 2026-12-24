// @vitest-environment happy-dom
/**
 * The third-party notices in the export menu of the library. The real engine runs on the real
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
  repo("up/stream", { homepage: "https://stream.example.org/start?ref=me" }),
  repo("fast/parser", { language: "Rust", license: "GPL-3.0" }),
  repo("calm/other", {
    license: undefined,
    description: `Leaked ${FAKE_TOKEN} <script>alert(1)</script> at https://evil.example/x`,
    htmlUrl: "https://evil.example/calm/other",
  }),
];

function libraryState(repos: Repo[]): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "octo-reader" },
    repos: Object.fromEntries(repos.map((item) => [item.fullName, item])),
    events: repos.flatMap(({ fullName }) =>
      ["octo-reader", "secret-curator"].map((login) => ({
        login,
        repo: fullName,
        starredAt: "2026-12-20T00:00:00Z",
        starsWhenSeen: null,
      })),
    ),
    decisions: {},
    decisionAnnotations: { "up/stream": { note: "my private thought", tags: ["secret-project"] } },
    summaries: { "up/stream": "private summary" },
    briefs: {},
    starCollections: [
      {
        id: "daily",
        name: "Private list",
        repoFullNames: ["up/stream"],
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ],
    repoUsageStatus: {},
    releaseRadar: undefined,
  } as unknown as AsterismState;
}

const SUMMARIES = { "up/stream": "private summary" };
const EMPTY = {};
const noop = () => undefined;
const manager = new Proxy({}, { get: () => noop }) as StarManagerActions;

function Harness({ locale = "en" }: { locale?: SupportedLocale }) {
  const state = useMemo(() => libraryState(REPOS), []);
  const slice = useMemo(
    () => ({ ...state, me: state.config.me, getConfig: () => state.config }),
    [state],
  );
  return (
    <LibraryView
      slice={slice}
      locale={locale}
      activeSummaries={SUMMARIES}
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
const dialog = () => screen.getByTestId("license-notice-modal");
const choose = (name: string) => fireEvent.click(within(dialog()).getByRole("tab", { name }));
const code = () => screen.getByTestId("license-notice-preview").textContent!;

let downloads: DownloadTextFileOptions[];
let copied: string[];

function openNotices(locale?: SupportedLocale) {
  render(<Harness locale={locale} />);
  click("library-export");
  click("library-license-notices");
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

describe("third-party notices in the export menu", () => {
  it("opens from the menu and gives the focus back when it closes", () => {
    openNotices();
    expect(screen.getByRole("dialog", { name: "Third-party notices" })).toBe(dialog());
    expect(screen.queryByTestId("library-license-notices")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("license-notice-modal")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("library-export"));
  });

  it("groups the library by the license of the synced repositories", () => {
    openNotices();
    expect(code()).toContain("- [up/stream](https://github.com/up/stream) - A tool.\n  - Website: `stream.example.org`");
    expect(code().match(/^## .*/gm)).toEqual([
      "## Summary",
      "## Check before use",
      "## GNU General Public License v3.0 (`GPL-3.0`)",
      "## MIT License (`MIT`)",
      "## Unknown license",
    ]);
    click("license-notice-filter-copyleft");
    expect(code()).toContain("fast/parser");
    expect(code()).not.toContain("up/stream");
  });

  it("keeps private data, credentials and other addresses out of both formats", () => {
    openNotices();
    for (const name of ["Markdown", "Plain text"]) {
      choose(name);
      expect(code(), name).toContain("calm/other");
      expect(code(), name).not.toMatch(/private|secret-project|secret-curator|octo-reader|evil/i);
      expect(code(), name).not.toContain(FAKE_TOKEN);
      expect(new Set(code().match(/https?:\/\/[^\s)]*/g))).toEqual(
        new Set(REPOS.map(({ fullName }) => `https://github.com/${fullName}`)),
      );
    }
  });

  it("copies and downloads exactly what it shows", async () => {
    openNotices();
    const shown: string[] = [];
    for (const name of ["Markdown", "Plain text"]) {
      choose(name);
      shown.push(code());
      await act(async () => click("license-notice-copy"));
      await act(async () => click("license-notice-download"));
    }
    expect(copied.map((text) => text.trimEnd())).toEqual(shown);
    expect(downloads.map(({ content }) => content)).toEqual(copied);
    expect(downloads.map(({ filename }) => filename)).toEqual([
      "THIRD_PARTY_NOTICES.md",
      "THIRD_PARTY_NOTICES.txt",
    ]);
  });

  it("covers the current view and cannot open on an empty one", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:rust" } });
    click("library-export");
    click("library-license-notices");
    expect(code()).toContain("fast/parser");
    expect(code()).not.toContain("up/stream");
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:cobol" } });
    click("library-export");
    expect(screen.getByTestId<HTMLButtonElement>("library-license-notices").disabled).toBe(true);
  });

  it.each([
    ["zh-TW", "第三方授權聲明", "摘要"],
    ["zh-CN", "第三方许可声明", "摘要"],
    ["en", "Third-party notices", "Summary"],
    ["ja", "サードパーティーライセンス表記", "概要"],
    ["ko", "서드파티 라이선스 고지", "요약"],
  ] as const)("speaks %s in the menu, the dialog and the file", (locale, name, heading) => {
    render(<Harness locale={locale} />);
    click("library-export");
    expect(screen.getByTestId("library-license-notices").textContent).toBe(`${name}…`);
    click("library-license-notices");
    expect(screen.getByRole("dialog", { name })).toBe(dialog());
    expect(code().startsWith(`# ${name}\n`)).toBe(true);
    expect(code()).toContain(`## ${heading}`);
  });
});
