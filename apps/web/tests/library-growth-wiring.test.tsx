// @vitest-environment happy-dom
/**
 * The growth section of the Library: a button in the language legend that loads the chart on
 * demand and always describes the whole library. The view runs against the real store hook.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  SUPPORTED_LOCALES,
  computeLibraryGrowthTimeline,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import type { StarSyncResult } from "../src/store/githubStarSync";
import { useStarManager } from "../src/store/useStarManager";
import { preloadLazyViews } from "../src/lib/lazyView";
import { LibraryView } from "../src/views/LibraryView";
import { growthRecords } from "../src/views/library/LibraryGrowthHost";
import type { LibraryEntry } from "../src/views/library/model";

const DAY = 86_400_000;

/** The 15th of the month `months` before this one, in UTC. */
function monthsAgo(months: number): string {
  const date = new Date();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  date.setUTCDate(15);
  date.setUTCHours(12, 0, 0, 0);
  return date.toISOString();
}

function repo(name: string, language: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName: `acme/${name}`,
    description: `A ${language} project`,
    language,
    stars: 120,
    topics: [language.toLowerCase()],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: new Date(Date.now() - 3 * DAY).toISOString(),
    archived: false,
    htmlUrl: `https://github.com/acme/${name}`,
    ...patch,
  };
}

const REPOS = [
  repo("alpha", "Rust"),
  repo("beta", "Rust"),
  repo("gamma", "Go"),
  repo("delta", "Go"),
  repo("epsilon", "TypeScript"),
  // Kept in Asterism only, without a GitHub star date.
  repo("zeta", "Jupyter Notebook", { archived: true }),
];
/** When each repository joined: Rust four months ago, Go two, TypeScript five, the kept one one. */
const JOINED: Record<string, string> = {
  "acme/alpha": monthsAgo(4),
  "acme/beta": monthsAgo(4),
  "acme/gamma": monthsAgo(2),
  "acme/delta": monthsAgo(2),
  "acme/epsilon": monthsAgo(5),
};
const KEPT_ONLY = "acme/zeta";
const KEPT_AT = monthsAgo(1);

function libraryState(repos = REPOS): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: repos
      .filter((r) => r.fullName !== KEPT_ONLY)
      .map((r, i) => ({
        login: "me",
        repo: r.fullName,
        starredAt: JOINED[r.fullName] ?? monthsAgo(3 + (i % 2)),
        starsWhenSeen: null,
      })),
    decisions: Object.fromEntries(
      repos
        .filter((r) => r.fullName === KEPT_ONLY)
        .map((r) => [
          r.fullName,
          { repo: r.fullName, decision: "keep", decidedAt: KEPT_AT, note: "mine", tags: [] },
        ]),
    ),
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: undefined,
    savedViews: undefined,
  } as AsterismState;
}

const noop = () => undefined;
const EMPTY = {};
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
const http: HttpPort = { request: async () => ({ status: 500, headers: {}, text: "" }) };
const llm = { enabled: false } as LlmClient;
const unstar = vi.fn<(name: string) => Promise<StarSyncResult>>();

function Harness({
  initial,
  locale = "en",
  readOnly = false,
}: {
  initial: AsterismState;
  locale?: SupportedLocale;
  readOnly?: boolean;
}) {
  const [state, setState] = useState(initial);
  const stateRef = useRef(state);
  stateRef.current = state;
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
  const remove = useCallback(() => undefined, []);
  const removeStar = useCallback(async (name: string) => {
    const result = await unstar(name);
    if (result.code === "ok") {
      setState((prev) => ({ ...prev, events: prev.events.filter((ev) => ev.repo !== name) }));
    }
    return result;
  }, []);
  return (
    <LibraryView
      slice={slice}
      locale={locale}
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={remove}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      starManager={readOnly ? undefined : manager}
      onUnstarFromGithub={removeStar}
    />
  );
}

const show = (props: Partial<Parameters<typeof Harness>[0]> = {}) =>
  render(<Harness initial={libraryState()} {...props} />);
const toggle = () => screen.getByTestId<HTMLButtonElement>("library-growth-toggle");
const chart = () => screen.queryByTestId("library-growth-chart");
const panel = () => document.getElementById("library-growth-panel");
const search = () => screen.getByRole<HTMLInputElement>("searchbox");
const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".library-row"), (row) => row.dataset.repo);
const slider = () => within(chart()!).getByRole("slider");

async function openGrowth(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const view = show(props);
  fireEvent.click(toggle());
  const card = await screen.findByTestId("library-growth-chart");
  return { view, card };
}

// Preloaded views open in the same pass; a first import can outlast `findBy` on a busy machine.
beforeAll(() => preloadLazyViews());
beforeEach(() => {
  unstar.mockReset().mockResolvedValue({ code: "ok", status: 204 });
});
afterEach(cleanup);

describe("growth section wiring", () => {
  it("keeps the chart folded and unmounted until the legend button is pressed", async () => {
    show();
    expect(toggle().getAttribute("aria-label")).toBe("Library growth");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().getAttribute("aria-controls")).toBe("library-growth-panel");
    expect(panel()).toBeTruthy();
    expect(panel()!.hidden).toBe(true);
    expect(chart()).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();

    fireEvent.click(toggle());
    await screen.findByTestId("library-growth-chart");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(panel()!.hidden).toBe(false);
    expect(panel()!.id).toBe(toggle().getAttribute("aria-controls"));
    expect(within(panel()!).getByTestId("library-growth-chart")).toBeTruthy();
    expect(chart()!.getAttribute("lang")).toBe("en");
    // Every entry of the library is on the running total: the five stars and the kept project.
    expect(slider().getAttribute("aria-valuetext")).toMatch(/Total projects: 6$/);
    expect(within(chart()!).getByRole("img").getAttribute("aria-label")).toContain(
      "Total projects: 6",
    );
  });

  it("folds the chart away again and unmounts it", async () => {
    await openGrowth();
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(panel()!.hidden).toBe(true);
    expect(chart()).toBeNull();
    expect(slider).toThrow();
  });

  it("describes the whole library while the list is filtered by a search", async () => {
    const { card } = await openGrowth();
    expect(rows()).toHaveLength(6);
    const before = card.getAttribute("lang");
    const valuetext = slider().getAttribute("aria-valuetext");
    const figures = within(card).getByTestId("library-growth-figures").textContent;

    fireEvent.change(search(), { target: { value: "lang:go" } });
    await waitFor(() => expect(rows().sort()).toEqual(["acme/delta", "acme/gamma"]));
    expect(card.getAttribute("lang")).toBe(before);
    expect(slider().getAttribute("aria-valuetext")).toBe(valuetext);
    expect(within(card).getByTestId("library-growth-figures").textContent).toBe(figures);
    // The halves of the last 12 months have too few additions; 6 months show the shift of
    // the whole library even though the list below only holds the two Go projects.
    expect(within(card).getByTestId("library-growth-languages").textContent).toContain(
      "Too few additions to compare yet",
    );
    fireEvent.click(within(card).getByTestId("library-growth-range-6"));
    expect(within(card).getByTestId("library-growth-languages").textContent).toContain("Rust");
    expect(within(card).getByTestId("library-growth-languages").textContent).toContain("Go");
    expect(within(card).getByTestId("library-growth-topics").textContent).toContain("rust");

    fireEvent.change(search(), { target: { value: "" } });
    await waitFor(() => expect(rows()).toHaveLength(6));
  });

  it("folds away on another tab and comes back with the library", async () => {
    await openGrowth();
    fireEvent.click(screen.getByRole("tab", { name: /^Release/ }));
    expect(screen.queryByTestId("library-growth-toggle")).toBeNull();
    expect(panel()).toBeNull();
    expect(chart()).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /^All/ }));
    const card = await screen.findByTestId("library-growth-chart");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(within(card).getByRole("slider").getAttribute("aria-valuetext")).toMatch(
      /Total projects: 6$/,
    );
  });

  it("takes no place in a library with fewer than two repositories", () => {
    render(<Harness initial={libraryState(REPOS.slice(0, 1))} />);
    expect(screen.queryByTestId("library-growth-toggle")).toBeNull();
    expect(panel()).toBeNull();
    expect(chart()).toBeNull();
  });

  it("works in read-only mode, since the chart only reads the library", async () => {
    show({ readOnly: true });
    expect(toggle().disabled).toBe(false);
    fireEvent.click(toggle());
    const card = await screen.findByTestId("library-growth-chart");
    expect(within(card).getByRole("slider").getAttribute("aria-valuetext")).toMatch(
      /Total projects: 6$/,
    );
  });

  it("has its own button label and chart heading in every locale", async () => {
    const labels = new Set<string>();
    const headings = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      const { unmount } = render(
        <Harness initial={libraryState()} locale={locale} />,
      );
      const button = toggle();
      const label = button.getAttribute("aria-label")!;
      // WCAG 2.5.3: the accessible name contains the visible text of the button.
      expect(label).toContain(button.textContent!.trim());
      labels.add(label);
      fireEvent.click(button);
      const card = await screen.findByTestId("library-growth-chart");
      expect(card.getAttribute("lang")).toBe(locale);
      headings.add(within(card).getByRole("heading", { level: 2 }).textContent!);
      expect(within(card).getByRole("slider").getAttribute("aria-valuetext")).toMatch(/6$/);
      unmount();
    }
    expect(labels.size).toBe(SUPPORTED_LOCALES.length);
    expect(headings.size).toBe(SUPPORTED_LOCALES.length);
  });
});

describe("growthRecords", () => {
  const entry = (starredAt: string | null, keptAt: string | null) =>
    ({
      fullName: "Acme/One",
      star: {
        starredAt,
        keptAt,
        language: "Rust",
        topics: ["cli", "db"],
        archived: true,
      },
    }) as unknown as LibraryEntry;

  it("hands the engine one record per date so it can pick the earliest", () => {
    const records = growthRecords([entry("2026-11-01T00:00:00Z", "2026-08-01T00:00:00Z")]);
    expect(records).toEqual([
      {
        fullName: "Acme/One",
        starredAt: "2026-11-01T00:00:00Z",
        language: "Rust",
        topics: ["cli", "db"],
        archived: true,
      },
      {
        fullName: "Acme/One",
        starredAt: "2026-08-01T00:00:00Z",
        language: "Rust",
        topics: ["cli", "db"],
        archived: true,
      },
    ]);
    const timeline = computeLibraryGrowthTimeline(records, {
      range: 6,
      referenceDate: "2026-12-24T12:00:00Z",
    });
    expect(timeline.months.find((month) => month.added > 0)).toMatchObject({
      month: "2026-08",
      added: 1,
      archived: 1,
    });
    // A kept project without a star date is still on the chart, and one without either is not.
    const keptOnly = growthRecords([entry(null, "2026-11-01T00:00:00Z")]);
    expect(
      computeLibraryGrowthTimeline(keptOnly, { range: 6, referenceDate: "2026-12-24T12:00:00Z" })
        .months.at(-2)?.added,
    ).toBe(1);
    const undated = growthRecords([entry(null, null)]);
    expect(
      computeLibraryGrowthTimeline(undated, { range: 6, referenceDate: "2026-12-24T12:00:00Z" })
        .undatedRepos,
    ).toBe(1);
  });
});
