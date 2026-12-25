// @vitest-environment happy-dom
/**
 * The fork audit in the Cleanup Studio, the HTML showcase in the export menu and the vitality card
 * in the drawer. The real engines run; only GitHub, the clipboard and the download are stand-ins.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo, useState } from "react";
import type { AsterismState, Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { TriageDrawer } from "../src/components/TriageDrawer";
import type { DownloadTextFileOptions } from "../src/lib/download";
import * as download from "../src/lib/download";
import { preloadLazyViews } from "../src/lib/lazyView";
import type { StarSyncResult } from "../src/store/githubStarSync";
import { blankRepo } from "../src/store/quickCapture";
import { LibraryView } from "../src/views/LibraryView";
import type { StarManagerActions } from "../src/views/library/model";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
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
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    ...patch,
  };
}

const REPOS = [
  repo("up/stream"),
  repo("me-too/stream", { stars: 3, isFork: true, parentFullName: "Up/Stream" }),
  repo("old/parser", { archived: true, stars: 9000 }),
  repo("new/parser"),
  repo("site/one", { homepage: "https://tool.example/docs", stars: 50 }),
  repo("site/two", { homepage: "https://tool.example/docs/", stars: 10 }),
  repo("calm/other", { description: `Leaked ${FAKE_TOKEN} <script>alert(1)</script>` }),
];

function libraryState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "octo-reader" },
    repos: Object.fromEntries(REPOS.map((r) => [r.fullName, r])),
    events: REPOS.map(({ fullName }) => ({
      login: "octo-reader",
      repo: fullName,
      starredAt: "2026-12-01T00:00:00Z",
      starsWhenSeen: null,
    })),
    decisions: {},
    decisionAnnotations: {
      "up/stream": { note: "my private thought", tags: ["secret-project"] },
    },
    summaries: {},
    briefs: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: undefined,
  } as unknown as AsterismState;
}

const EMPTY = {};
const noop = () => undefined;
const opened = vi.fn();
const unstar = vi.fn<(fullName: string) => Promise<StarSyncResult>>();
const manager = new Proxy({}, { get: () => noop }) as StarManagerActions;

function Harness({ locale = "en" }: { locale?: SupportedLocale }) {
  const [state, setState] = useState(libraryState);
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
      onOpenDrawer={opened}
      onNotify={noop}
      starManager={manager}
      onUnstarFromGithub={async (fullName) => {
        const result = await unstar(fullName);
        if (result.code === "ok") {
          setState((prev) => ({
            ...prev,
            events: prev.events.filter((event) => event.repo !== fullName),
          }));
        }
        return result;
      }}
    />
  );
}

const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));
let downloads: DownloadTextFileOptions[];
let copied: string[];

beforeAll(async () => {
  // Views, then the dialogs in them, then the panels in those: each level registers the next one.
  for (let level = 0; level < 3; level++) await preloadLazyViews();
});
beforeEach(() => {
  localStorage.clear();
  downloads = [];
  copied = [];
  opened.mockReset();
  unstar.mockReset();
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

describe("fork audit in the Cleanup Studio", () => {
  const openAudit = (tab = "Forks and duplicates", locale?: SupportedLocale) => {
    const view = render(<Harness locale={locale} />);
    click("library-organize");
    click("library-cleanup");
    fireEvent.click(screen.getByRole("tab", { name: tab }));
    return view;
  };
  const findings = () =>
    screen.queryAllByTestId("fork-duplicate-finding").map((el) => el.dataset.findingId);
  const finding = (kind: string) =>
    within(
      screen
        .getAllByTestId("fork-duplicate-finding")
        .find((el) => el.dataset.kind === kind)!,
    );
  const FORK = "fork_and_parent:up/stream:me-too/stream";
  const ARCHIVED = "archived_replacement:new/parser:old/parser";
  const HOMEPAGE = "shared_homepage:site/one:site/two";

  it("finds all three kinds and opens a project in place of the dialog", () => {
    openAudit("重複與 Fork 稽核", "zh-TW");
    expect(findings()).toEqual([FORK, ARCHIVED, HOMEPAGE]);
    fireEvent.click(finding("fork_and_parent").getByTestId("fork-duplicate-retire"));
    expect(screen.queryByTestId("library-cleanup-dialog")).toBeNull();
    expect(opened.mock.calls[0]![0]).toBe("me-too/stream");
  });

  it("asks before it removes a star, and gives the focus back on cancel", async () => {
    unstar.mockResolvedValue({ code: "ok" } as StarSyncResult);
    openAudit();
    const button = finding("fork_and_parent").getByTestId("fork-duplicate-retire-action");
    button.focus();
    fireEvent.click(button);
    const ask = () => within(screen.getByRole("alertdialog"));
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.click(ask().getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(button);
    expect(unstar).not.toHaveBeenCalled();

    fireEvent.click(button);
    ask().getByRole("button", { name: "Yes, remove" }).focus();
    await act(async () => fireEvent.click(ask().getByRole("button", { name: "Yes, remove" })));
    expect(unstar).toHaveBeenCalledExactlyOnceWith("me-too/stream");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(findings()).toEqual([ARCHIVED, HOMEPAGE]);
    const status = screen.getByTestId("cleanup-status");
    expect(status.textContent).toBe("Removed me-too/stream.");
    expect(document.activeElement).toBe(status);
  });

  it("keeps the suggestion and says why when GitHub refuses", async () => {
    unstar.mockResolvedValue({ code: "no_token" } as StarSyncResult);
    openAudit();
    fireEvent.click(finding("fork_and_parent").getByTestId("fork-duplicate-retire-action"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Yes, remove" })));
    expect(findings()).toContain(FORK);
    expect(screen.getByTestId("cleanup-status").textContent).toContain("GitHub token");
  });

  it("exports the list without private notes, and remembers skipped pairs until a restart", async () => {
    const { unmount } = openAudit();
    await act(async () => click("fork-duplicate-copy"));
    click("fork-duplicate-download");
    expect(copied[0]).toContain("[me-too/stream](https://github.com/me-too/stream)");
    expect(copied[0]).not.toMatch(/private thought|secret-project/);
    expect(downloads[0]).toMatchObject({
      filename: "asterism-fork-duplicate-audit.md",
      content: copied[0],
    });

    fireEvent.click(finding("shared_homepage").getByTestId("fork-duplicate-dismiss"));
    expect(findings()).toEqual([FORK, ARCHIVED]);
    expect(screen.getByTestId("fork-duplicate-kpi-groups").textContent).toBe("2");
    unmount();
    openAudit();
    expect(findings()).toEqual([FORK, ARCHIVED]);
    await act(async () => click("fork-duplicate-copy"));
    expect(copied[1]).not.toContain("site/two");

    fireEvent.click(finding("fork_and_parent").getByTestId("fork-duplicate-dismiss"));
    fireEvent.click(screen.getByRole("button", { name: /^Undo/ }));
    expect(findings()).toEqual([FORK, ARCHIVED]);
  });
});

describe("HTML showcase in the export menu", () => {
  it("previews in an empty sandbox, then copies and downloads the same page", async () => {
    render(<Harness />);
    click("library-export");
    click("library-showcase-html");
    const frame = screen.getByTestId<HTMLIFrameElement>("showcase-html-frame");
    expect(frame.getAttribute("sandbox")).toBe("");
    const html = frame.getAttribute("srcdoc")!;
    expect(html).toContain("https://github.com/up/stream");
    expect(html).toContain("Content-Security-Policy");
    expect(html).not.toMatch(/<script|private thought|secret-project|octo-reader/);
    expect(html).not.toContain(FAKE_TOKEN);

    click("showcase-tab-source");
    expect(screen.getByTestId("showcase-html-code").textContent).toBe(html);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy HTML" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Download .html" })));
    expect(copied).toEqual([html]);
    expect(downloads).toMatchObject([{ filename: "my-curated-collection.html", content: html }]);

    fireEvent.click(screen.getByRole("checkbox", { name: "Show the curator handle" }));
    expect(frame.getAttribute("srcdoc")).toContain("octo-reader");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("showcase-html-dialog")).toBeNull();
  });
});

describe("vitality card in the drawer", () => {
  const drawer = (target: Repo, locale: SupportedLocale = "en") => (
    <TriageDrawer
      repo={target}
      brief={null}
      starredBy={[]}
      loading={false}
      llmEnabled={false}
      locale={locale}
      onClose={noop}
      onRefresh={noop}
      onDecide={noop}
      onUndo={noop}
    />
  );
  const card = () => screen.getByTestId("repo-vitality-card");
  const details = () => screen.getByTestId("vitality-details");
  const alive = repo("up/stream", {
    topics: ["a", "b", "c"],
    homepage: "https://stream.dev",
    forks: 600,
    openIssues: 10,
  });

  it("starts folded, opens on request and folds again for the next project", () => {
    const { rerender } = render(drawer(alive));
    expect(screen.getByTestId("vitality-grade").textContent).toBe("A+");
    expect(details().hidden).toBe(true);
    click("vitality-toggle");
    expect(details().hidden).toBe(false);
    expect(within(details()).getAllByRole("progressbar")).toHaveLength(3);
    expect(screen.getAllByTestId("vitality-green-flag").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("vitality-partial-data")).toBeNull();

    rerender(drawer(repo("old/parser", { archived: true, pushedAt: daysAgo(1500), license: undefined }), "zh-TW"));
    expect(details().hidden).toBe(true);
    expect(card().dataset.grade).toMatch(/^[DF]$/);
    expect(screen.getAllByTestId("vitality-red-flag")[0]!.textContent).toBe("專案已封存，長期維護已停止");
  });

  it("claims nothing about counts GitHub has not reported", () => {
    render(drawer(repo("calm/other")));
    expect(screen.queryByTestId("vitality-partial-data")).toBeNull();
    click("vitality-toggle");
    expect(screen.getByTestId("vitality-partial-data")).toBeTruthy();
    expect(details().textContent).not.toMatch(/fork-to-star|homepage|issue/i);
  });

  it("shows no grade for a project nobody fetched yet", () => {
    render(drawer(blankRepo("just/captured")));
    expect(screen.queryByTestId("repo-vitality-card")).toBeNull();
  });
});
