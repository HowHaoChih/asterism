// @vitest-environment happy-dom
/**
 * The syndication feed studio in the export menu of the library. The real engine runs on the real
 * library entries; only the clipboard and the download are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo } from "react";
import type { AsterismState, JsonFeed11Document, Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import type { DownloadTextFileOptions } from "../src/lib/download";
import * as download from "../src/lib/download";
import { preloadLazyViews } from "../src/lib/lazyView";
import { LibraryView } from "../src/views/LibraryView";
import type { StarManagerActions } from "../src/views/library/model";

/** Put together at run time, so that no credential-shaped text is in the repository. */
const FAKE_TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");
const FAKE_STRIPE_KEY = ["sk", "live", "a1B2".repeat(6)].join("_");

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

/** Starred one day apart, the first one last. */
const REPOS = [
  repo("up/stream"),
  repo("fast/parser", { language: "Rust", stars: 9000 }),
  repo("calm/other", {
    topics: ["reader"],
    stars: 10,
    description: `Leaked ${FAKE_TOKEN} ${FAKE_STRIPE_KEY} <script>alert(1)</script> & more`,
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
    events: repos.flatMap(({ fullName }, index) => {
      const starredAt = new Date(Date.UTC(2026, 11, 20) - index * 86_400_000).toISOString();
      return ["octo-reader", "secret-curator"].map((login) => ({
        login,
        repo: fullName,
        starredAt,
        starsWhenSeen: null,
      }));
    }),
    decisions: {},
    decisionAnnotations: {
      "up/stream": { note: "my private thought", tags: ["secret-project"] },
    },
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

function Harness({ locale = "en", repos = REPOS }: { locale?: SupportedLocale; repos?: Repo[] }) {
  const state = useMemo(() => libraryState(repos), [repos]);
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

const FORMATS = ["JSON Feed 1.1", "RSS 2.0", "Atom 1.0"] as const;
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
const dialog = () => screen.getByTestId("syndication-feed-modal");
const button = (name: string) => within(dialog()).getByRole("button", { name });
const choose = (name: string) => fireEvent.click(within(dialog()).getByRole("tab", { name }));
const code = () => screen.getByTestId("syndication-feed-code").textContent!;
const feed = () => JSON.parse(code()) as JsonFeed11Document;
const names = () => feed().items.map((item) => item.title);

/** happy-dom reports a malformed document with a `parsererror` element. */
function xml(): Document {
  const doc = new DOMParser().parseFromString(code(), "application/xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
}

let downloads: DownloadTextFileOptions[];
let copied: string[];

function openStudio(props: { locale?: SupportedLocale; repos?: Repo[] } = {}) {
  render(<Harness {...props} />);
  click("library-export");
  click("library-syndication-feed");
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

describe("syndication feed studio in the export menu", () => {
  it("opens from the menu and gives the focus back when it closes", () => {
    openStudio();
    expect(screen.getByRole("dialog", { name: "Syndication feed studio" })).toBe(dialog());
    expect(screen.queryByTestId("library-syndication-feed")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("syndication-feed-modal")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("library-export"));
  });

  it("writes the library as JSON Feed, newest first, and only links to GitHub", () => {
    openStudio();
    expect(feed()).toMatchObject({
      version: "https://jsonfeed.org/version/1.1",
      title: "Asterism open-source picks",
      language: "en",
    });
    expect(names()).toEqual(["up/stream", "fast/parser", "calm/other"]);
    expect(feed().items[1]).toEqual({
      id: "https://github.com/fast/parser",
      url: "https://github.com/fast/parser",
      title: "fast/parser",
      content_text: "A tool\n\n★ 9000 · Rust · Topics: cli",
      summary: "A tool",
      date_published: "2026-12-19T00:00:00.000Z",
      tags: ["cli"],
    });
    expect(feed().items[2]!.url).toBe("https://github.com/calm/other");
  });

  it("writes the same projects as well-formed RSS and Atom", () => {
    openStudio();
    choose("RSS 2.0");
    const rss = xml();
    expect(rss.documentElement.getAttribute("version")).toBe("2.0");
    expect([...rss.querySelectorAll("item > title")].map((el) => el.textContent)).toEqual([
      "up/stream",
      "fast/parser",
      "calm/other",
    ]);
    expect(code()).toContain("&lt;script&gt;");

    choose("Atom 1.0");
    const atom = xml();
    expect(atom.documentElement.getAttribute("xmlns")).toBe("http://www.w3.org/2005/Atom");
    expect([...atom.querySelectorAll("entry > id")].map((el) => el.textContent)).toEqual([
      "https://github.com/up/stream",
      "https://github.com/fast/parser",
      "https://github.com/calm/other",
    ]);
    // The facts are in all three formats.
    expect(code()).toContain("★ 9000 · Rust");
    expect(code()).toContain('<category term="cli"/>');
    expect(code()).toContain("&lt;script&gt;");
  });

  it("keeps private data out of every format, and names the reader only on request", () => {
    openStudio();
    for (const format of FORMATS) {
      choose(format);
      expect(code(), format).toContain("calm/other");
      expect(code(), format).not.toMatch(/private|secret-project|secret-curator|octo-reader|evil/i);
      expect(code(), format).not.toContain(FAKE_TOKEN);
      expect(code(), format).not.toContain(FAKE_STRIPE_KEY);
    }
    fireEvent.click(within(dialog()).getByRole("checkbox", { name: /author name/ }));
    for (const format of FORMATS) {
      choose(format);
      expect(code(), format).toContain("octo-reader");
    }

    // The choice is not remembered.
    fireEvent.keyDown(document, { key: "Escape" });
    click("library-export");
    click("library-syndication-feed");
    expect(code()).not.toContain("octo-reader");
  });

  it("copies and downloads exactly what it shows", async () => {
    openStudio();
    fireEvent.change(within(dialog()).getByLabelText("Feed title"), {
      target: { value: "My Toolbox" },
    });
    const shown: string[] = [];
    for (const [format, extension] of [
      ["JSON Feed 1.1", "json"],
      ["RSS 2.0", "rss.xml"],
      ["Atom 1.0", "atom.xml"],
    ] as const) {
      choose(format);
      expect(code()).toContain("My Toolbox");
      shown.push(code());
      await act(async () => void fireEvent.click(button(`Copy ${format}`)));
      await act(async () => void fireEvent.click(button(`Download .${extension}`)));
    }
    expect(copied).toEqual(shown);
    expect(downloads.map(({ content }) => content)).toEqual(shown);
    expect(downloads.map(({ filename, mimeType }) => [filename, mimeType])).toEqual([
      ["syndication-my-toolbox.json", "application/feed+json;charset=utf-8"],
      ["syndication-my-toolbox.rss.xml", "application/rss+xml;charset=utf-8"],
      ["syndication-my-toolbox.atom.xml", "application/atom+xml;charset=utf-8"],
    ]);
  });

  it("keeps the newest projects of a large library within the item limit", () => {
    const many = Array.from({ length: 130 }, (_, index) => repo(`many/r${index}`));
    openStudio({ repos: many });
    const newest = many.map((item) => item.fullName);
    expect(names()).toEqual(newest.slice(0, 25));
    fireEvent.change(within(dialog()).getByRole("combobox"), { target: { value: "100" } });
    expect(names()).toEqual(newest.slice(0, 100));
    choose("Atom 1.0");
    expect(xml().querySelectorAll("entry")).toHaveLength(100);
  });

  it("covers the current view, not the whole library", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:rust" } });
    click("library-export");
    click("library-syndication-feed");
    expect(names()).toEqual(["fast/parser"]);
  });

  it("cannot open on a view without a project", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lang:cobol" } });
    click("library-export");
    expect(screen.getByTestId<HTMLButtonElement>("library-syndication-feed").disabled).toBe(true);
  });

  it.each([
    ["zh-TW", "訂閱源工作室", "Asterism 開源精選"],
    ["zh-CN", "订阅源工作室", "Asterism 开源精选"],
    ["en", "Syndication feed studio", "Asterism open-source picks"],
    ["ja", "購読フィード スタジオ", "Asterism オープンソース セレクション"],
    ["ko", "구독 피드 스튜디오", "Asterism 오픈소스 추천"],
  ] as const)("speaks %s in the menu, the dialog and the feed", (locale, name, title) => {
    render(<Harness locale={locale} />);
    click("library-export");
    expect(screen.getByTestId("library-syndication-feed").textContent).toBe(`${name}…`);
    click("library-syndication-feed");
    expect(screen.getByRole("dialog", { name })).toBe(dialog());
    expect(feed()).toMatchObject({ title, language: locale });
  });
});
