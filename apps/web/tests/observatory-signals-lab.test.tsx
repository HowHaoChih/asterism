// @vitest-environment happy-dom
/** The three observatory panels as the People page wires them: real engines, real slice. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AsterismState, Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { CURATION_MILESTONES_COPY } from "../src/components/CurationMilestonesCard";
import { CURATOR_TRUST_SIGNALS_COPY } from "../src/components/CuratorTrustSignalsPanel";
import { TOPIC_GALAXY_COPY } from "../src/components/TopicGalaxyCanvas";
import { PeopleView, type PeopleViewProps } from "../src/views/PeopleView";
import { OBSERVATORY_LAB_COPY } from "../src/views/people/ObservatorySignalsLab";
import {
  buildCuratorInputs,
  buildGalaxyInputs,
  buildMilestoneInputs,
  compareCuratorStars,
  findTopicMatches,
} from "../src/views/people/observatorySignals";
import { usePeopleViewSlice } from "../src/views/viewSlices";

const LOCALES = Object.keys(OBSERVATORY_LAB_COPY) as SupportedLocale[];
const noop = () => undefined;

const repo = (fullName: string, language: string, topics: string[], stars: number): Repo => ({
  fullName,
  description: "",
  language,
  stars,
  topics,
  createdAt: "2019-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const star = (login: string, name: string, starredAt: string, starsWhenSeen: number | null = null) => ({
  login,
  repo: name,
  starredAt,
  starsWhenSeen,
});

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** `ada` and `bob` star the same projects; `eve` goes elsewhere. */
function liveState(): AsterismState {
  const base = createDemoState();
  const repos = [
    repo("acme/engine", "Rust", ["cli", "database"], 9000),
    repo("acme/shell", "Rust", ["cli"], 400),
    repo("acme/site", "TypeScript", ["ui"], 50),
    repo("acme/saved", "Go", ["cli"], 70),
    repo("acme/other", "Zig", ["compiler"], 20),
  ];
  const shared = ["acme/engine", "acme/shell", "acme/site"];
  return {
    ...base,
    config: {
      ...base.config,
      mode: "live",
      me: "Me",
      tastemakers: ["ada", "bob", "eve"].map((login) => ({ login, note: "", weight: 1 })),
    },
    repos: Object.fromEntries(repos.map((entry) => [entry.fullName, entry])),
    events: [
      star("me", "acme/engine", "2020-02-01T00:00:00Z", 300),
      star("me", "acme/shell", "2021-03-01T00:00:00Z", 390),
      star("me", "acme/site", "2022-04-01T00:00:00Z"),
      ...shared.map((name) => star("ada", name, daysAgo(3), 100)),
      ...shared.map((name) => star("bob", name, daysAgo(2), 100)),
      star("bob", "acme/saved", daysAgo(2), 60),
      star("eve", "acme/other", daysAgo(1), 10),
      star("stranger", "acme/other", daysAgo(1), 10),
    ],
    decisions: {
      "acme/saved": { repo: "acme/saved", decision: "keep", decidedAt: "2023-05-01T00:00:00Z" },
      "acme/other": { repo: "acme/other", decision: "skip", decidedAt: "2023-05-01T00:00:00Z" },
    },
  };
}

function PeopleHarness({ state, ...props }: { state: AsterismState } & Omit<PeopleViewProps, "slice">) {
  return <PeopleView slice={usePeopleViewSlice(state)} {...props} />;
}

async function openLab(
  props: Partial<PeopleViewProps> = {},
  locale: SupportedLocale = "en",
  state = liveState(),
) {
  render(
    <PeopleHarness
      state={state}
      locale={locale}
      affinities={[]}
      reflecting={false}
      onAddTastemaker={() => true}
      onRemoveTastemaker={noop}
      onUpdateWeight={noop}
      onDismissSuggestion={noop}
      onRestoreExcluded={noop}
      onRefreshTasteMemory={noop}
      onTogglePreference={noop}
      onAddPreference={noop}
      onRemovePreference={noop}
      {...props}
    />,
  );
  fireEvent.click(screen.getAllByRole("tab")[2]);
  fireEvent.click(screen.getByTestId("observatory-signals-toggle"));
  return screen.findByTestId("observatory-signals-lab");
}

const openPanel = (locale: SupportedLocale, tab: "galaxy" | "signals" | "milestones") =>
  fireEvent.click(screen.getByRole("tab", { name: OBSERVATORY_LAB_COPY[locale].tabs[tab] }));

/** The trend matrix above the lab marks its rows with `data-topic` too. */
const galaxyTopics = () => [
  ...screen.getByTestId("topic-galaxy").querySelectorAll<SVGGElement>("[data-topic]"),
];
const clickTopic = (id: string) =>
  fireEvent.click(galaxyTopics().find((node) => node.dataset.topic === id)!);

const selectTopic = (id: string) => {
  clickTopic(id);
  fireEvent.click(screen.getByTestId("topic-galaxy-filter"));
};

afterEach(cleanup);

describe("observatory section", () => {
  it("is one folded line until it is opened, and folds again", async () => {
    await openLab();
    const toggle = screen.getByTestId("observatory-signals-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.hasAttribute("aria-controls")).toBe(false);
    expect(screen.queryByTestId("observatory-signals-lab")).toBeNull();
  });

  it.each(LOCALES)("shows all three panels in %s", async (locale) => {
    await openLab({}, locale);
    expect(screen.getByTestId("topic-galaxy").getAttribute("aria-label")).toBe(
      TOPIC_GALAXY_COPY[locale].title,
    );
    openPanel(locale, "signals");
    expect(screen.queryByTestId("topic-galaxy")).toBeNull();
    expect(screen.getByTestId("curator-trust-signals-panel").getAttribute("aria-label")).toBe(
      CURATOR_TRUST_SIGNALS_COPY[locale].title,
    );
    openPanel(locale, "milestones");
    const card = screen.getByTestId("curation-milestones-card");
    expect(card.getAttribute("lang")).toBe(locale);
    expect(within(card).getByRole("heading").textContent).toBe(
      CURATION_MILESTONES_COPY[locale].title,
    );
  });

  it("opens with the demo library too", async () => {
    await openLab({}, "en", createDemoState());
    expect(galaxyTopics().length).toBeGreaterThan(3);
  });
});

describe("topic galaxy", () => {
  it("lists the repositories of the selected topic and opens them", async () => {
    const onOpenRepo = vi.fn();
    await openLab({ onOpenRepo });
    selectTopic("cli");
    const focus = screen.getByTestId("observatory-focus");
    const heading = within(focus).getByRole("heading", { name: "cli" });
    expect(document.activeElement).toBe(heading);
    const names = within(screen.getByTestId("observatory-focus-repos"))
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual(["acme/engine", "acme/saved", "acme/shell"]);
    fireEvent.click(within(focus).getByRole("button", { name: "acme/shell" }));
    expect(onOpenRepo).toHaveBeenCalledWith("acme/shell");
  });

  it("links to GitHub without an in-app drawer", async () => {
    await openLab();
    selectTopic("ui");
    expect(screen.getByRole("link", { name: "acme/site" }).getAttribute("href")).toBe(
      "https://github.com/acme/site",
    );
  });

  it("leads from a topic to a curator in the star chart", async () => {
    await openLab();
    selectTopic("cli");
    const curators = within(screen.getByTestId("observatory-focus-curators")).getAllByRole("button");
    expect(curators.map((button) => button.textContent)).toEqual(["@bob", "@ada"]);
    fireEvent.click(curators[0]);
    expect(document.querySelector('.cg-node[data-login="bob"]')!.getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("returns the focus to the filter button when the result closes", async () => {
    await openLab();
    clickTopic("cli");
    const filter = screen.getByTestId("topic-galaxy-filter");
    filter.focus();
    fireEvent.click(filter);
    fireEvent.click(screen.getByRole("button", { name: OBSERVATORY_LAB_COPY.en.close }));
    expect(screen.queryByTestId("observatory-focus")).toBeNull();
    expect(document.activeElement).toBe(filter);
  });
});

describe("curator signals", () => {
  it("ranks only the followed curators and focuses one of them", async () => {
    await openLab();
    openPanel("en", "signals");
    const rows = screen.getAllByTestId("curator-row").map((row) => row.dataset.login);
    expect([...rows].sort()).toEqual(["ada", "bob", "eve"]);
    // The figures are above already; the sentence would say them twice.
    expect(screen.queryByTestId("curator-trust-signals-summary")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /View curator: @eve/ }));
    expect(document.querySelector('.cg-node[data-login="eve"]')!.getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("switches to the echo chambers and compares a pair", async () => {
    await openLab();
    openPanel("en", "signals");
    fireEvent.click(screen.getByTestId("tab-echo"));
    expect(screen.getAllByTestId("echo-pair")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("echo-compare"));
    const text = screen.getByTestId("observatory-focus").textContent;
    expect(text).toContain("@ada and @bob");
    expect(text).toContain("3 shared");
    expect(text).toContain("Only @ada: 0");
    expect(text).toContain("Only @bob: 1");
    openPanel("en", "galaxy");
    expect(screen.queryByTestId("observatory-focus")).toBeNull();
  });
});

describe("milestones", () => {
  it("switches between its tabs and opens a repository", async () => {
    const onOpenRepo = vi.fn();
    await openLab({ onOpenRepo });
    openPanel("en", "milestones");
    const card = within(screen.getByTestId("curation-milestones-card"));
    expect(screen.getByTestId("milestones-summary").textContent).toContain("Total stars: 4");
    fireEvent.click(card.getByRole("tab", { name: /Early finds/ }));
    expect(screen.getByTestId("gem-item").textContent).toContain("30×");
    fireEvent.click(card.getByRole("tab", { name: /Milestones/ }));
    fireEvent.click(within(screen.getByTestId("milestone-item")).getByRole("button"));
    expect(onOpenRepo).toHaveBeenCalledWith("acme/engine");
  });
});

describe("panel inputs", () => {
  const source = () => {
    const { config, ...state } = liveState();
    return { ...state, me: config.me, tastemakers: config.tastemakers, excludeCuratedLists: true };
  };

  it("counts own stars and saves, never skipped or unknown repositories", () => {
    const input = source();
    expect(buildMilestoneInputs(input).map(({ fullName }) => fullName)).toEqual([
      "acme/engine",
      "acme/shell",
      "acme/site",
      "acme/saved",
    ]);
    input.events.push(star("me", "constructor", "2024-01-01T00:00:00Z"));
    expect(buildGalaxyInputs(input)).toHaveLength(4);
  });

  it("matches a topic by the id the galaxy uses", () => {
    const library = [
      { fullName: "a/one", language: "Jupyter Notebook", topics: [] },
      { fullName: "a/two", language: null, topics: ["jupyter-notebook"] },
    ];
    expect(findTopicMatches("jupyter-notebook", library, []).repos).toEqual(["a/one", "a/two"]);
  });

  it("leaves the user out of the curators and compares names without their case", () => {
    const input = source();
    input.tastemakers = [...input.tastemakers, { login: "ME", note: "", weight: 1 }];
    const stars = buildCuratorInputs(input);
    expect(new Set(stars.map(({ curatorLogin }) => curatorLogin))).toEqual(
      new Set(["ada", "bob", "eve"]),
    );
    expect(compareCuratorStars("ADA", "Bob", stars)).toEqual({
      shared: ["acme/engine", "acme/shell", "acme/site"],
      onlyA: 0,
      onlyB: 1,
    });
  });
});
