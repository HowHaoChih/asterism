// @vitest-environment happy-dom
/**
 * The data export in the export menu of the library. The real engine runs on the real library entries;
 * only the clipboard and the download are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo } from "react";
import { LIBRARY_DATA_CSV_BOM, LIBRARY_DATA_FIELDS, type AsterismState, type Repo, type SupportedLocale } from "@asterism/core";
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
    topics: ["cli", "tooling"],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    forks: 7,
    ...patch,
  };
}

const REPOS = [
  repo("up/stream"),
  repo("fast/parser", { language: "Rust", archived: true }),
  repo("calm/other", {
    license: undefined,
    forks: undefined,
    description: `=cmd() leaked ${FAKE_TOKEN}`,
    htmlUrl: "https://evil.example/calm/other",
  }),
];

function libraryState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "octo-reader" },
    repos: Object.fromEntries(REPOS.map((item) => [item.fullName, item])),
    // `not/synced` is starred, but nothing else is known about it.
    events: [...REPOS.map(({ fullName }) => fullName), "not/synced"].flatMap((fullName) =>
      ["octo-reader", "secret-curator"].map((login) => ({
        login,
        repo: fullName,
        starredAt: "2026-12-20T00:00:00Z",
        starsWhenSeen: null,
      })),
    ),
    decisions: {
      "up/stream": {
        repo: "up/stream",
        decision: "keep",
        decidedAt: "2026-12-21T08:00:00.000Z",
        note: "my private thought",
        tags: ["secret-project"],
      },
    },
    decisionAnnotations: {},
    summaries: { "up/stream": "secret summary" },
    briefs: {},
    starCollections: [
      {
        id: "daily",
        name: "Secret list",
        repoFullNames: ["up/stream"],
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ],
    repoUsageStatus: {},
    releaseRadar: undefined,
  } as unknown as AsterismState;
}

const SUMMARIES = { "up/stream": "secret summary" };
const EMPTY = {};
const noop = () => undefined;
const manager = new Proxy({}, { get: () => noop }) as StarManagerActions;

function Harness({ locale = "en" }: { locale?: SupportedLocale }) {
  const state = useMemo(libraryState, []);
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
const dialog = () => screen.getByTestId("library-data-modal");
const choose = (name: string) => fireEvent.click(within(dialog()).getByRole("tab", { name }));
const code = () => screen.getByTestId("library-data-preview").textContent!;

let downloads: DownloadTextFileOptions[];
let copied: string[];

function openExport(locale?: SupportedLocale) {
  render(<Harness locale={locale} />);
  click("library-export");
  click("library-data-export");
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

describe("data export in the export menu", () => {
  it("opens from the menu and gives the focus back when it closes", () => {
    openExport();
    expect(screen.getByRole("dialog", { name: "Export library data" })).toBe(dialog());
    expect(screen.queryByTestId("library-data-export")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("library-data-modal")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("library-export"));
  });

  it("writes the real library data, and leaves empty what is not synced", () => {
    openExport();
    expect(code().split("\n")).toEqual([
      LIBRARY_DATA_FIELDS.join(","),
      "calm/other,https://github.com/calm/other,'=cmd() leaked [redacted-secret],TypeScript," +
        '"cli, tooling",,2000,,false,2026-12-01T00:00:00Z,2026-12-20T00:00:00Z,',
      'fast/parser,https://github.com/fast/parser,A tool,Rust,"cli, tooling",MIT,2000,7,true,' +
        "2026-12-01T00:00:00Z,2026-12-20T00:00:00Z,",
      "not/synced,https://github.com/not/synced,,,,,,,,,2026-12-20T00:00:00Z,",
      'up/stream,https://github.com/up/stream,A tool,TypeScript,"cli, tooling",MIT,2000,7,false,' +
        "2026-12-01T00:00:00Z,2026-12-20T00:00:00Z,2026-12-21T08:00:00Z",
    ]);
  });

  it("keeps private data out of both formats, and adds only the note on request", () => {
    openExport();
    for (const name of ["CSV", "JSON"]) {
      choose(name);
      expect(code(), name).not.toMatch(/private|secret-|secret (?:list|summary)|octo-reader|evil|a1B2/i);
    }
    click("library-data-notes");
    expect(code()).toContain('"note": "my private thought"');
    expect(code()).not.toMatch(/secret-(?:project|curator)|secret (?:list|summary)|octo-reader|evil|a1B2/i);
  });

  it("copies and downloads exactly what it shows", async () => {
    openExport();
    const shown: string[] = [];
    for (const name of ["CSV", "JSON"]) {
      choose(name);
      shown.push(code());
      await act(async () => click("library-data-copy"));
      await act(async () => click("library-data-download"));
    }
    expect(copied.map((text) => text.trimEnd().replaceAll("\r\n", "\n"))).toEqual(shown);
    expect(downloads.map(({ content }) => content)).toEqual([LIBRARY_DATA_CSV_BOM + copied[0], copied[1]]);
    expect(downloads.map(({ filename }) => filename.replace(/\d{8}/, "YYYYMMDD"))).toEqual([
      "asterism-stars-YYYYMMDD.csv",
      "asterism-stars-YYYYMMDD.json",
    ]);
  });

  it("covers the current view and cannot open on an empty one", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:rust" } });
    click("library-export");
    click("library-data-export");
    expect(code()).toContain("fast/parser");
    expect(code()).not.toContain("up/stream");
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:cobol" } });
    click("library-export");
    expect(screen.getByTestId<HTMLButtonElement>("library-data-export").disabled).toBe(true);
  });

  it.each([
    ["zh-TW", "匯出收藏資料（CSV／JSON）…", "匯出收藏資料"],
    ["zh-CN", "导出收藏数据（CSV／JSON）…", "导出收藏数据"],
    ["en", "Library data (CSV / JSON)…", "Export library data"],
    ["ja", "ライブラリのデータ（CSV／JSON）…", "ライブラリのデータを書き出す"],
    ["ko", "라이브러리 데이터(CSV/JSON)…", "라이브러리 데이터 내보내기"],
  ] as const)("speaks %s in the menu and the dialog", (locale, item, name) => {
    render(<Harness locale={locale} />);
    click("library-export");
    expect(screen.getByTestId("library-data-export").textContent).toBe(item);
    click("library-data-export");
    expect(screen.getByRole("dialog", { name })).toBe(dialog());
    expect(code().startsWith("fullName,url,")).toBe(true);
  });
});
