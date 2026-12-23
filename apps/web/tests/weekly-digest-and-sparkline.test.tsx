// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  SUPPORTED_LOCALES,
  buildSparklineGeometry,
  buildWeeklyBriefDeterministic,
  renderWeeklyBriefMarkdown,
  type LlmPort,
  type Repo,
  type StarEvent,
  type StarHistoryPoint,
} from "@asterism/core";
import { StarSparkline } from "../src/components/StarSparkline";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { WeeklyDigestModal, type WeeklyDigestState } from "../src/components/WeeklyDigestModal";
import { MESSAGES } from "../src/i18n/messages";
import * as download from "../src/lib/download";
import { preloadLazyViews } from "../src/lib/lazyView";
import * as motion from "../src/lib/motion";
import { ExploreView } from "../src/views/ExploreView";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const NOW = new Date("2026-12-20T12:00:00Z");
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function makeRepo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: `About ${fullName}`,
    language: "TypeScript",
    stars: 5000,
    topics: ["agents"],
    createdAt: "2024-01-01T00:00:00Z",
    pushedAt: ago(1),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

const star = (login: string, repo: string, days: number, starsWhenSeen = 4900): StarEvent => ({
  login,
  repo,
  starredAt: ago(days),
  starsWhenSeen,
});

function makeState(patch: Partial<WeeklyDigestState> = {}): WeeklyDigestState {
  const repos = [
    makeRepo("acme/hit"),
    makeRepo("tiny/gem", { stars: 120, topics: ["agents"] }),
    makeRepo("old/friend", { topics: [], pushedAt: ago(400) }),
  ];
  return {
    config: {
      mode: "live",
      me: "me",
      tastemakers: [
        { login: "ada", displayName: "Ada L", note: "", weight: 1 },
        { login: "bob", note: "", weight: 1 },
      ],
      gems: {},
    },
    repos: Object.fromEntries(repos.map((repo) => [repo.fullName, repo])),
    events: [
      star("ada", "acme/hit", 2),
      star("bob", "acme/hit", 1),
      star("ada", "tiny/gem", 3, 100),
      star("me", "old/friend", 300),
    ],
    decisions: {
      "old/friend": { repo: "old/friend", decision: "keep", decidedAt: ago(200) },
    },
    releaseRadar: {
      items: [
        {
          fullName: "else/where",
          tagName: "v2.0.0",
          publishedAt: ago(1),
          impact: "major",
          excerpt: "Big rewrite",
          url: "https://github.com/else/where/releases/tag/v2.0.0",
        },
      ],
    },
    ...patch,
  } as unknown as WeeklyDigestState;
}

type ModalProps = ComponentProps<typeof WeeklyDigestModal>;

function renderModal(patch: Partial<ModalProps> = {}) {
  const props: ModalProps = {
    locale: "en",
    state: makeState(),
    onClose: vi.fn(),
    now: NOW,
    ...patch,
  };
  return { props, ...render(<WeeklyDigestModal {...props} />) };
}

const localReport = () => {
  const state = makeState();
  return buildWeeklyBriefDeterministic({
    events: state.events,
    repos: state.repos,
    decisions: state.decisions,
    tastemakers: state.config.tastemakers,
    me: "me",
    gems: state.config.gems,
    releases: state.releaseRadar?.items,
    locale: "en",
    now: NOW,
  });
};

const EDIT = {
  headline: "Curators agree on acme/hit",
  executiveSummary: "Both curators starred acme/hit this week. It now has 5000 stars.",
};
const llmWith = (content: string): LlmPort => ({
  enabled: true,
  complete: vi.fn(async () => ({ content })),
});
const polishButton = () => screen.getByRole("button", { name: "AI edit" });

describe("WeeklyDigestModal", () => {
  it("lays out the brief: period, headline, summary, figures and every section with data", () => {
    renderModal();
    const report = localReport();
    const dialog = screen.getByRole("dialog", { name: "This week in your constellation" });
    expect(dialog.textContent).toContain("Dec 13, 2026 – Dec 20, 2026");
    expect(screen.getByTestId("digest-headline").textContent).toBe(report.headline);
    expect(screen.getByTestId("digest-summary").textContent).toBe(report.executiveSummary);
    expect(within(dialog).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Consensus of the week",
      "Hidden gems",
      "Topics heating up",
      "Sharpest curators this week",
      "Notable releases",
      "Worth another look",
    ]);
    expect([...dialog.querySelectorAll("dd")].map((dd) => dd.textContent)).toEqual(["3", "2", "0"]);
    expect(dialog.textContent).toContain("Previous week 0 → this week 3");
    expect(within(dialog).getByText("+3").className).toContain("text-starlight");
    expect(dialog.querySelector<HTMLElement>('li > [data-avatar="ada"]')!.style.width).toBe("24px");
  });

  it("leaves out sections without data and offers no AI edit for an empty week", () => {
    renderModal({
      state: makeState({ events: [], decisions: {}, releaseRadar: undefined }),
      llm: llmWith("{}"),
    });
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
    expect(screen.getByTestId("digest-headline").textContent).toBe(
      "No new curator stars this week",
    );
    expect(screen.queryByRole("button", { name: "AI edit" })).toBeNull();
  });

  it("calls nobody sharp in a week without consensus", () => {
    renderModal({ state: makeState({ events: [star("ada", "tiny/gem", 1, 100)] }) });
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles).toContain("Active curators");
    expect(titles).not.toContain("Sharpest curators this week");
  });

  it("hides the AI edit without a configured client", () => {
    const { unmount } = renderModal();
    expect(screen.queryByRole("button", { name: "AI edit" })).toBeNull();
    unmount();
    renderModal({ llm: { ...llmWith("{}"), enabled: false } });
    expect(screen.queryByRole("button", { name: "AI edit" })).toBeNull();
  });

  it("switches between the AI edit and the local version with one request", async () => {
    const llm = llmWith(JSON.stringify(EDIT));
    renderModal({ llm });
    const local = localReport().headline;

    fireEvent.click(polishButton());
    expect(polishButton().getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByTestId("digest-mode").textContent).toContain("AI is editing");
    expect(screen.getByTestId("digest-headline").textContent).toBe(local);
    fireEvent.click(polishButton());

    await waitFor(() =>
      expect(screen.getByTestId("digest-headline").textContent).toBe(EDIT.headline),
    );
    expect(polishButton().getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("digest-mode").textContent).toContain("edited by AI");

    fireEvent.click(polishButton());
    expect(screen.getByTestId("digest-headline").textContent).toBe(local);
    expect(polishButton().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(polishButton());
    expect(screen.getByTestId("digest-headline").textContent).toBe(EDIT.headline);
    expect(llm.complete).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an error", vi.fn(async () => Promise.reject(new Error("offline")))],
    [
      "invented facts",
      vi.fn(async () => ({
        content: JSON.stringify({ ...EDIT, headline: "acme/hit gains 987654 stars" }),
      })),
    ],
  ])("keeps the local version after %s, says so and can retry", async (_name, complete) => {
    renderModal({ llm: { enabled: true, complete } });
    const local = localReport().headline;
    fireEvent.click(polishButton());
    await waitFor(() =>
      expect(screen.getByTestId("digest-mode").textContent).toContain("could not be used"),
    );
    expect(screen.getByTestId("digest-headline").textContent).toBe(local);
    expect(screen.getByTestId("weekly-digest").dataset.mode).toBe("deterministic");
    fireEvent.click(polishButton());
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(2));
  });

  it("drops an AI edit when the facts change underneath it", async () => {
    const llm = llmWith(JSON.stringify(EDIT));
    const { props, rerender } = renderModal({ llm });
    fireEvent.click(polishButton());
    await waitFor(() =>
      expect(screen.getByTestId("digest-headline").textContent).toBe(EDIT.headline),
    );
    rerender(<WeeklyDigestModal {...props} state={makeState({ events: [star("ada", "tiny/gem", 1, 100)] })} />);
    expect(screen.getByTestId("digest-headline").textContent).toContain("tiny/gem");
    expect(screen.getByTestId("weekly-digest").dataset.mode).toBe("deterministic");
  });

  it("cancels a running AI edit when it closes", () => {
    let signal: AbortSignal | undefined;
    const complete: LlmPort["complete"] = (opts) => {
      signal = opts.signal;
      return new Promise(() => {});
    };
    const { unmount } = renderModal({ llm: { enabled: true, complete } });
    fireEvent.click(polishButton());
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("copies and downloads the Markdown of the version on screen", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const save = vi.spyOn(download, "downloadTextFile").mockImplementation(() => {});
    renderModal({ llm: llmWith(JSON.stringify(EDIT)) });

    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy Markdown" })));
    expect(writeText).toHaveBeenLastCalledWith(renderWeeklyBriefMarkdown(localReport()));
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

    fireEvent.click(polishButton());
    await waitFor(() =>
      expect(screen.getByTestId("digest-headline").textContent).toBe(EDIT.headline),
    );
    fireEvent.click(screen.getByRole("button", { name: "Download .md" }));
    expect(save).toHaveBeenCalledWith({
      filename: "asterism-weekly-2026-12-20.md",
      content: renderWeeklyBriefMarkdown({ ...localReport(), ...EDIT, mode: "llm" }),
      mimeType: "text/markdown;charset=utf-8",
    });
  });

  it("reports a refused clipboard", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    renderModal();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Copy Markdown" })));
    expect(screen.getByRole("button", { name: "Copy failed" })).toBeTruthy();
  });

  it("opens known repos in the app and links unknown ones to GitHub", () => {
    const onOpenRepo = vi.fn();
    renderModal({ onOpenRepo });
    fireEvent.click(screen.getAllByTitle("Show details of tiny/gem")[0]);
    expect(onOpenRepo).toHaveBeenCalledWith("tiny/gem");
    expect(screen.getByRole("link", { name: /else\/\s?where/ }).getAttribute("href")).toBe(
      "https://github.com/else/where",
    );
    cleanup();
    renderModal();
    expect(screen.getAllByRole("link", { name: /acme\/\s?hit/ })[0].getAttribute("href")).toBe(
      "https://github.com/acme/hit",
    );
  });

  it("shows descriptions without emoji shortcodes and keeps hyphenated names whole", () => {
    const name = "hinge-skill";
    const long = "a-very-long-repository-name-for-a-phone";
    renderModal({
      state: makeState({
        repos: Object.fromEntries(
          [
            makeRepo(`acme/${name}`, { description: ":books: Reads \uf8ff hinges" }),
            makeRepo(`tiny/${long}`, { stars: 120, description: ":octocat:" }),
          ].map((repo) => [repo.fullName, repo]),
        ),
        events: [
          star("ada", `acme/${name}`, 2),
          star("bob", `acme/${name}`, 1),
          star("ada", `tiny/${long}`, 3, 100),
        ],
        decisions: {},
      }),
    });
    const digest = screen.getByTestId("weekly-digest");
    expect(digest.textContent).not.toMatch(/:books:|:octocat:|\uf8ff/);
    expect(within(digest).getByText("Reads hinges")).toBeTruthy();

    const headline = screen.getByTestId("digest-headline");
    expect(headline.textContent).toContain(`acme/${name}`);
    const pieces = [...headline.querySelectorAll("[data-unbroken-name]")];
    expect(pieces.map((piece) => piece.textContent)).toEqual(["acme/", name]);
    const className = (text: string) => within(digest).getAllByText(text)[0].className;
    expect(className(name)).toBe("whitespace-nowrap");
    expect(className(long)).toContain("[overflow-wrap:anywhere]");
  });

  it("closes on Escape, backdrop and button, each with the exit animation", () => {
    const ghost = vi.spyOn(motion, "ghostExit").mockImplementation(() => {});
    const { props } = renderModal();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByTestId("weekly-digest-backdrop"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalledTimes(3);
    expect(ghost).toHaveBeenCalledTimes(6);
  });
});

describe("weekly brief in Explore", () => {
  beforeAll(() => preloadLazyViews());

  type ExploreProps = ComponentProps<typeof ExploreView>;
  function renderExplore(patch: Partial<ExploreProps> = {}) {
    const base = makeState();
    // The view has no clock of its own, so the week has to be the real one.
    const recent = (login: string) => ({
      ...star(login, "acme/hit", 0),
      starredAt: new Date(Date.now() - DAY_MS).toISOString(),
    });
    const props = {
      state: { ...base, events: [recent("ada"), recent("bob"), recent("me")] },
      locale: "en",
      llmEnabled: false,
      summarizing: { active: false, done: 0, total: 0 },
      refreshingTrending: false,
      onDecide: vi.fn(),
      onUndoLast: () => false,
      onOpenDrawer: vi.fn(),
      onSummarizeVisible: vi.fn(),
      onRefreshTrending: vi.fn(),
      onGoSettings: vi.fn(),
      onSync: vi.fn(),
      drawerOpen: false,
      workspace: {
        activeRows: [],
        counts: { consensus: 0, gems: 0, forYou: 0, trending: 0, trendingTailored: 0 },
        myRepos: new Set(),
        keptRepos: new Set(),
        affinities: [],
      },
      settings: { sinceDays: null, windowDays: 14, minTastemakers: 2, maxGemStars: 1000 },
      subTab: "consensus",
      trendingScope: "global",
      onSubTabChange: vi.fn(),
      onTrendingScopeChange: vi.fn(),
      onSettingsChange: vi.fn(),
      ...patch,
    } as unknown as ExploreProps;
    render(<ExploreView {...props} />);
    return props;
  }

  it("opens from the title row and hands focus back when closed", () => {
    renderExplore();
    const button = screen.getByRole("button", { name: "Weekly brief" });
    expect(button.closest(".page-header-row")).toBeTruthy();
    expect(screen.queryByTestId("weekly-digest")).toBeNull();
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(screen.getByTestId("weekly-digest"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("weekly-digest")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("replaces the brief with the drawer, passing the curators but not the reader", () => {
    const props = renderExplore();
    fireEvent.click(screen.getByTestId("open-weekly-digest"));
    // Not from the whole page: exit ghosts of an earlier dialog may still be fading out.
    const digest = within(screen.getByTestId("weekly-digest"));
    fireEvent.click(digest.getAllByTitle("Show details of acme/hit")[0]);
    expect(screen.queryByTestId("weekly-digest")).toBeNull();
    const [repo, starredBy] = vi.mocked(props.onOpenDrawer).mock.calls[0];
    expect(repo).toBe("acme/hit");
    expect(starredBy.map(({ login }) => login).sort()).toEqual(["ada", "bob"]);
  });

  it("ends the demo week at the snapshot's date and the live week today", () => {
    const later = new Date(NOW.getTime() + 183 * DAY_MS);
    vi.useFakeTimers({ now: later, toFake: ["Date"] });
    try {
      const demo = makeState();
      const state = { ...demo, config: { ...demo.config, mode: "demo" } } as ExploreProps["state"];
      renderExplore({ state, anchorDate: NOW });
      fireEvent.click(screen.getByTestId("open-weekly-digest"));
      const digest = within(screen.getByTestId("weekly-digest"));
      expect(digest.getByText(MESSAGES.en["digest.section.consensus"])).toBeTruthy();
      expect(digest.getByText(MESSAGES.en["digest.section.gems"])).toBeTruthy();
      expect(digest.getByText(/Dec 20, 2026/)).toBeTruthy();
      cleanup();

      renderExplore({ state: makeState() as ExploreProps["state"], anchorDate: NOW });
      fireEvent.click(screen.getByTestId("open-weekly-digest"));
      const live = within(screen.getByTestId("weekly-digest"));
      expect(live.queryByText(MESSAGES.en["digest.section.consensus"])).toBeNull();
      expect(live.getByText(/Jun 21, 2027/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers the AI edit once the shell passes a client", () => {
    renderExplore({ llm: llmWith("{}") });
    fireEvent.click(screen.getByTestId("open-weekly-digest"));
    expect(polishButton()).toBeTruthy();
  });
});

const history = (...stars: number[]): StarHistoryPoint[] =>
  stars.map((s, i) => ({ d: ago(stars.length - 1 - i).slice(0, 10), s }));

describe("StarSparkline", () => {
  const draw = (points: StarHistoryPoint[] | undefined, now = NOW.getTime()) =>
    render(<StarSparkline locale="en" points={points} now={now} />);

  it("renders nothing without a recorded change", () => {
    for (const points of [undefined, [], history(10), history(10, 10)]) {
      const { container, unmount } = draw(points);
      expect(container.innerHTML).toBe("");
      unmount();
    }
  });

  it("does not count points dated after today", () => {
    const { container } = draw(history(10, 20, 30), NOW.getTime() - DAY_MS);
    expect(container.querySelector("polyline")).toBeNull();
    expect(screen.getByTestId("star-history-badge").textContent).toBe("+10 · 2026-12-18 – 2026-12-19");
  });

  it("draws exactly the recorded points and describes them", () => {
    const points = history(100, 110, 120, 130);
    const { container } = draw(points);
    const geometry = buildSparklineGeometry(points, { width: 88, height: 22 })!;
    const line = container.querySelector("polyline")!;
    expect(line.getAttribute("points")).toBe(geometry.polyline);
    expect(line.getAttribute("stroke")).toBe("var(--ink-secondary)");
    expect(line.getAttribute("stroke-width")).toBe("1.5");
    const dot = container.querySelector("circle")!;
    expect(dot.getAttribute("cx")).toBe(String(geometry.lastPoint.x));
    expect(dot.getAttribute("r")).toBe("2.5");
    const gradient = container.querySelector("linearGradient")!;
    expect(container.querySelector("path")!.getAttribute("fill")).toBe(`url(#${gradient.id})`);
    expect(
      screen.getByRole("img", {
        name: "Star history from 2026-12-17 to 2026-12-20, 4 recorded snapshots: +30 in total, +10 per day on average",
      }),
    ).toBeTruthy();
    expect(screen.getByTestId("star-sparkline-rate").textContent).toBe("+10/day over 7 days");
  });

  it("turns to starlight only when growth accelerates", () => {
    const { container } = draw(history(100, 101, 102, 103, 104, 105, 160, 220, 280, 340, 400, 460, 520));
    expect(container.querySelector("polyline")!.getAttribute("stroke")).toBe("var(--starlight)");
  });

  it("claims no 7 day rate when the recent week was not recorded", () => {
    draw(history(100, 110, 120), NOW.getTime() + 30 * DAY_MS);
    expect(screen.getByTestId("star-sparkline")).toBeTruthy();
    expect(screen.queryByTestId("star-sparkline-rate")).toBeNull();
  });
});

describe("star history in the drawer", () => {
  const recorded = (count: number): StarHistoryPoint[] =>
    Array.from({ length: count }, (_, i) => ({
      d: new Date(Date.now() - (count - 1 - i) * DAY_MS).toISOString().slice(0, 10),
      s: 100 + i * 5,
    }));
  const drawer = (starHistory?: Record<string, StarHistoryPoint[]>) => (
    <TriageDrawer
      repo={makeRepo("Acme/Hit")}
      brief={null}
      starredBy={[]}
      loading={false}
      llmEnabled={false}
      locale="en"
      onClose={() => {}}
      onRefresh={() => {}}
      onDecide={() => {}}
      onUndo={() => {}}
      starHistory={starHistory}
    />
  );

  it("draws the curve with the third snapshot of this repo, not before", () => {
    const { rerender } = render(drawer());
    const absent = () => expect(screen.queryByTestId("star-sparkline")).toBeNull();
    absent();
    rerender(drawer({ "acme/hit": recorded(2) }));
    absent();
    rerender(drawer({ "other/repo": recorded(5) }));
    absent();
    rerender(drawer({ "acme/hit": recorded(3) }));
    expect(screen.getByTestId("star-sparkline")).toBeTruthy();
  });
});

describe("digest and sparkline copy", () => {
  it("exists in all five locales with the same placeholders", () => {
    const own = (dict: Record<string, string>) =>
      Object.keys(dict).filter((key) => /^(digest|sparkline)\./.test(key));
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    const base: Record<string, string> = MESSAGES["zh-TW"];
    expect(own(base).length).toBeGreaterThan(30);
    for (const locale of SUPPORTED_LOCALES) {
      const dict: Record<string, string> = MESSAGES[locale];
      expect(own(dict)).toEqual(own(base));
      for (const key of own(base)) {
        expect(dict[key], `${locale} ${key}`).toBeTruthy();
        expect(placeholders(dict[key]), `${locale} ${key}`).toEqual(placeholders(base[key]));
      }
    }
  });
});
