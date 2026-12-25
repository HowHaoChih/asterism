// @vitest-environment happy-dom
/**
 * The manifest match, the view templates and the library changelog inside the Library. The view
 * runs against the real store hook and the real engines, so nothing between them is mocked.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  MAX_SAVED_VIEWS,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type SavedLibraryView,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView } from "../src/views/LibraryView";
import {
  CHANGELOG_BASELINE_KEY,
  comparableSnapshots,
  readBaseline,
  writeBaseline,
  type BaselineRepo,
} from "../src/views/library/changelogBaseline";
import { dependencyQuery } from "../src/views/library/StackManifestHost";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 2000,
    topics: [],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    ...patch,
  };
}

const REPOS = [
  repo("facebook/react", { topics: ["react"] }),
  repo("request/request", { archived: true }),
  repo("acme/agent", { topics: ["llm"] }),
  repo("acme/quiet", { pushedAt: daysAgo(900) }),
];

function libraryState(repos = REPOS, savedViews?: SavedLibraryView[]): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: [],
    decisions: Object.fromEntries(
      repos.map(({ fullName }) => [
        fullName,
        {
          repo: fullName,
          decision: "keep",
          decidedAt: "2026-12-20T00:00:00Z",
          note: "my private thought",
          tags: ["secret-project"],
        },
      ]),
    ),
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: undefined,
    savedViews,
  } as AsterismState;
}

const EMPTY = {};
const noop = () => undefined;
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
const http: HttpPort = { request: async () => ({ status: 500, headers: {}, text: "" }) };
const llm = { enabled: false } as LlmClient;
const opened = vi.fn();
const notified = vi.fn();
let current: AsterismState;

function Harness({
  initial = libraryState(),
  locale = "en",
  readOnly = false,
}: {
  initial?: AsterismState;
  locale?: SupportedLocale;
  readOnly?: boolean;
}) {
  const [state, setState] = useState(initial);
  const stateRef = useRef(state);
  stateRef.current = state;
  current = state;
  const generationRef = useRef(0);
  const manager = useStarManager({
    http,
    storage,
    stateRef,
    setState,
    generationRef,
    githubToken: "",
    hasInjectedGithubAuth: false,
    llmClient: llm,
  });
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
      onNotify={notified}
      starManager={readOnly ? undefined : manager}
    />
  );
}

const show = (props: Parameters<typeof Harness>[0] = {}) => render(<Harness {...props} />);
const search = () => screen.getByRole<HTMLInputElement>("searchbox");
const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".library-row"), (row) => row.dataset.repo);
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));

beforeAll(async () => {
  await preloadLazyViews();
  // The tabs of the Cleanup Studio register with the dialog.
  await preloadLazyViews();
});
beforeEach(() => {
  localStorage.clear();
  opened.mockReset();
  notified.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("matching a project's stack", () => {
  const MANIFEST = JSON.stringify({
    dependencies: { react: "^19.0.0", request: "2.88.0", "@vitejs/plugin-react": "^6.0.0" },
    peerDependencies: { react: "*" },
  });
  const analyze = (text: string) => {
    click("library-match-stack");
    fireEvent.change(screen.getByTestId("stack-manifest-paste"), { target: { value: text } });
    click("stack-manifest-analyze");
  };

  it("matches against the library, flags archived projects and opens one in the drawer", () => {
    show();
    analyze(MANIFEST);
    expect(screen.getByTestId("stack-manifest-coverage-value").textContent).toBe("75%");
    expect(screen.getByTestId("stack-manifest-archived-banner")).toBeTruthy();
    fireEvent.click(screen.getAllByTestId("stack-manifest-open-repo")[0]!);
    expect(screen.queryByTestId("stack-manifest-modal")).toBeNull();
    expect(opened).toHaveBeenCalledExactlyOnceWith("facebook/react", []);
  });

  it("searches the whole library for an untracked dependency, from any tab", async () => {
    show();
    fireEvent.click(screen.getByRole("tab", { name: /^Release/ }));
    analyze(MANIFEST);
    click("stack-manifest-tab-untracked");
    click("stack-manifest-search-untracked");
    expect(screen.queryByTestId("stack-manifest-modal")).toBeNull();
    expect(search().value).toBe("vitejs/plugin-react");
    expect(document.getElementById("library-tab-saved")!.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(rows()).toEqual([]));
  });

  it("explains broken JSON in the reader's language", () => {
    show({ locale: "zh-TW" });
    analyze('{ "dependencies": { "react": } }');
    expect(screen.getByTestId("stack-manifest-error").textContent).toContain("JSON 解析失敗");
  });

  it("forgets the file name once the text was edited", async () => {
    show();
    click("library-match-stack");
    const file = new File([MANIFEST], "package.json", { type: "application/json" });
    fireEvent.change(screen.getByTestId("stack-manifest-file"), { target: { files: [file] } });
    await screen.findByTestId("stack-manifest-summary");
    fireEvent.change(screen.getByTestId("stack-manifest-paste"), {
      target: { value: "module x\n\nrequire github.com/gin-gonic/gin v1.10.0\n" },
    });
    click("stack-manifest-analyze");
    expect(screen.getByTestId("stack-manifest-ecosystem").textContent).toBe("Go");
  });

  it("turns package names into repository searches", () => {
    expect(dependencyQuery("github.com/gin-gonic/gin/v2")).toBe("gin-gonic/gin");
    expect(dependencyQuery("golang.org/x/net")).toBe("golang.org/x/net");
    expect(dependencyQuery("@tanstack/query")).toBe("tanstack/query");
    expect(dependencyQuery("serde")).toBe("serde");
  });
});

describe("view templates", () => {
  const view = (name: string, query: string, id = name): SavedLibraryView => ({
    id,
    name,
    query,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  });
  const saved = () => current.savedViews ?? [];

  it("adds a template that then finds what its card promised", async () => {
    show();
    click("library-view-kits");
    const card = "saved-view-kit-picker-card-stale-and-archived-audit";
    expect(within(screen.getByTestId(card)).getByText(/2 /)).toBeTruthy();
    click("saved-view-kit-picker-install-stale-and-archived-audit");
    expect(screen.getByTestId("saved-view-kit-picker-installed-stale-and-archived-audit")).toBeTruthy();
    expect(saved()).toMatchObject([{ name: "Stale & archived audit", query: "is:stale,archived" }]);
    expect(notified).toHaveBeenCalledExactlyOnceWith(
      "Added to your saved views: Stale & archived audit",
    );
    click("saved-view-kit-picker-close");
    click(`library-view-${saved()[0]!.id}`);
    await waitFor(() => expect(rows().sort()).toEqual(["acme/quiet", "request/request"]));
  });

  it("shows relevance as a share, not as 100% for every match", () => {
    show();
    click("library-view-kits");
    const relevance = (id: string) =>
      screen.getByTestId(`saved-view-kit-picker-relevance-${id}`).textContent;
    expect(relevance("ai-agent-ecosystem")).toContain("45%");
    expect(relevance("untagged-inbox-triage")).toContain("0%");
  });

  it("adds all recommended templates at once and marks them on the next visit", () => {
    show();
    click("library-view-kits");
    click("saved-view-kit-picker-install-recommended");
    expect(saved()).toHaveLength(4);
    expect(new Set(saved().map(({ query }) => query)).size).toBe(4);
    expect(notified).toHaveBeenCalledTimes(1);
    click("saved-view-kit-picker-close");
    click("library-view-kits");
    expect(screen.getAllByTestId(/^saved-view-kit-picker-installed-/)).toHaveLength(4);
  });

  it("recognizes a view with the same query and renames around a taken title", () => {
    show({
      initial: libraryState(REPOS, [
        view("Mine", "HAS:license"),
        view("AI & agent ecosystem", "topic:other"),
      ]),
    });
    click("library-view-kits");
    expect(screen.getByTestId("saved-view-kit-picker-installed-license-review-queue")).toBeTruthy();
    click("saved-view-kit-picker-install-ai-agent-ecosystem");
    expect(saved().at(-1)?.name).toBe("AI & agent ecosystem (2)");
  });

  it("stops at the limit, says so and keeps the rest available", () => {
    const full = Array.from({ length: MAX_SAVED_VIEWS - 1 }, (_, i) => view(`v${i}`, `word${i}`));
    show({ initial: libraryState(REPOS, full) });
    click("library-view-kits");
    click("saved-view-kit-picker-install-recommended");
    expect(saved()).toHaveLength(MAX_SAVED_VIEWS);
    expect(notified.mock.lastCall![0]).toContain(`${MAX_SAVED_VIEWS} saved views`);
    expect(screen.getAllByTestId(/^saved-view-kit-picker-installed-/)).toHaveLength(1);
    fireEvent.click(screen.getAllByTestId(/^saved-view-kit-picker-install-(?!recommended)/)[0]!);
    expect(saved()).toHaveLength(MAX_SAVED_VIEWS);
    expect(screen.getAllByTestId(/^saved-view-kit-picker-installed-/)).toHaveLength(1);
  });

  it("offers no templates in a read-only library", () => {
    show({ readOnly: true });
    expect(screen.queryByTestId("library-view-kits")).toBeNull();
  });
});

describe("library changelog", () => {
  const openChangelog = (props: Parameters<typeof Harness>[0] = {}) => {
    const result = show(props);
    click("library-organize");
    click("library-cleanup");
    fireEvent.click(
      within(screen.getByTestId("library-cleanup-dialog")).getAllByRole("tab").at(-1)!,
    );
    return result;
  };

  it("saves a baseline without notes or tag names, then reports what changed", () => {
    const { unmount } = openChangelog();
    expect(screen.queryByTestId("changelog-compare")).toBeNull();
    click("changelog-save-baseline");
    const stored = localStorage.getItem(CHANGELOG_BASELINE_KEY)!;
    expect(stored).not.toMatch(/private|secret-project/);
    expect(JSON.parse(stored).repos[0]).toHaveLength(5);
    expect(readBaseline()?.repos).toContainEqual({
      fullName: "facebook/react",
      stars: 2000,
      archived: false,
      license: "MIT",
      tagCount: 1,
    });
    click("changelog-compare");
    expect(screen.getByTestId("star-library-changelog-calm")).toBeTruthy();
    unmount();

    openChangelog({
      initial: libraryState([
        repo("facebook/react", { license: undefined }),
        repo("request/request", { archived: true, license: "BUSL-1.1" }),
        repo("acme/agent", { stars: 9000, archived: true }),
        repo("acme/new"),
      ]),
    });
    // Compared on opening, before the baseline can be replaced.
    expect(
      screen.getAllByTestId("changelog-license-row").map((row) => [
        within(row).getByTestId("changelog-license-repo").textContent,
        within(row).getByTestId("changelog-license-to").textContent,
        row.dataset.severity,
      ]),
    ).toEqual([
      ["facebook/react", "no recognized license", "high_risk"],
      ["request/request", "BUSL-1.1", "high_risk"],
    ]);
    fireEvent.click(document.getElementById("star-library-changelog-tab-archived")!);
    expect(screen.getByTestId("changelog-archived-repo").textContent).toBe("acme/agent");
    fireEvent.click(document.getElementById("star-library-changelog-tab-surges")!);
    expect(screen.getByTestId("changelog-surge-repo").textContent).toBe("acme/agent");
    fireEvent.click(document.getElementById("star-library-changelog-tab-membership")!);
    expect(screen.getByTestId("changelog-added-repo").textContent).toBe("acme/new");
    fireEvent.click(screen.getByTestId("changelog-removed-repo"));
    expect(opened).toHaveBeenCalledExactlyOnceWith("acme/quiet", []);
    expect(screen.queryByTestId("library-cleanup-dialog")).toBeNull();
  });

  it("starts over from an updated baseline", () => {
    writeBaseline({ savedAt: "2026-12-01T00:00:00.000Z", repos: [] });
    openChangelog();
    expect(screen.getByTestId("changelog-kpi-snapshot").textContent).toBe("0 → 4");
    click("changelog-save-baseline");
    expect(screen.queryByTestId("star-library-changelog-panel")).toBeNull();
    click("changelog-compare");
    expect(screen.getByTestId("changelog-kpi-snapshot").textContent).toBe("4 → 4");
    expect(screen.getByTestId("star-library-changelog-calm")).toBeTruthy();
  });

  it("keeps the old baseline when the browser cannot store a new one", () => {
    writeBaseline({ savedAt: "2026-12-01T00:00:00.000Z", repos: [] });
    openChangelog();
    vi.stubGlobal("localStorage", {
      getItem: localStorage.getItem.bind(localStorage),
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    click("changelog-save-baseline");
    expect(screen.getByText("The browser could not store the baseline.")).toBeTruthy();
    vi.unstubAllGlobals();
    expect(screen.getByTestId("star-library-changelog-panel")).toBeTruthy();
    expect(readBaseline()?.savedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("does not report metadata that was only synced in the meantime", () => {
    const facts = (patch: Partial<BaselineRepo>): BaselineRepo => ({
      fullName: "a/b",
      stars: 9000,
      archived: true,
      license: "MIT",
      tagCount: 0,
      ...patch,
    });
    const unknown = facts({ stars: null, archived: false, license: "" });
    for (const [before, after] of [
      [unknown, facts({ fullName: "A/B" })],
      [facts({}), unknown],
      [facts({ license: "" }), facts({})],
    ] as const) {
      const { previous, current: now } = comparableSnapshots([before], [after]);
      expect({ ...previous[0], fullName: "" }).toEqual({ ...now[0], fullName: "" });
    }
  });

  it("records a captured repository without metadata as unknown", () => {
    openChangelog({ initial: libraryState([blankRepo("acme/fresh"), repo("acme/known")]) });
    click("changelog-save-baseline");
    expect(readBaseline()?.repos).toMatchObject([
      { fullName: "acme/fresh", stars: null },
      { fullName: "acme/known", stars: 2000 },
    ]);
  });

  it("ignores damaged storage", () => {
    for (const raw of ["{", "null", "[]", '{"savedAt":"x","repos":[]}', '{"savedAt":"2026-12-01"}']) {
      localStorage.setItem(CHANGELOG_BASELINE_KEY, raw);
      expect(readBaseline()).toBeNull();
    }
    localStorage.setItem(
      CHANGELOG_BASELINE_KEY,
      '{"savedAt":"2026-12-01","repos":[["a/b","9",true,"<img>",-1],["../x y",1,0,"",0],7]}',
    );
    expect(readBaseline()?.repos).toEqual([
      { fullName: "a/b", stars: null, archived: false, license: "", tagCount: 0 },
    ]);
  });
});

describe("in every language", () => {
  it.each(SUPPORTED_LOCALES)("names the new controls in %s", (locale) => {
    show({ locale });
    const labels = [
      screen.getByTestId("library-match-stack").getAttribute("aria-label")!,
      screen.getByTestId("library-view-kits").textContent!,
    ];
    click("library-organize");
    click("library-cleanup");
    const tab = within(screen.getByTestId("library-cleanup-dialog")).getAllByRole("tab").at(-1)!;
    labels.push(tab.textContent!);
    fireEvent.click(tab);
    labels.push(screen.getByTestId("changelog-baseline").textContent!);
    for (const label of labels) {
      expect(label.trim()).not.toBe("");
      if (locale.startsWith("zh") ) expect(label).toMatch(/\p{Script=Han}/u);
      if (locale === "ja") expect(label).toMatch(/\p{Script=Han}|\p{Script=Katakana}/u);
      if (locale === "ko") expect(label).toMatch(/\p{Script=Hangul}/u);
    }
  });
});
