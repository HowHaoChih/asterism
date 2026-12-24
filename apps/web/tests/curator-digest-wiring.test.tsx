// @vitest-environment happy-dom
/** The digest studio inside the People view, on the state of the library. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AsterismState, ReleaseRadarItem, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadTextFile } from "../src/lib/download";
import { publishLibrarySource } from "../src/store/librarySource";
import { blankRepo } from "../src/store/quickCapture";
import { buildUnifiedStarLibrary } from "../src/store/starCollections";
import { PeopleView } from "../src/views/PeopleView";
import { digestReleases, digestRepos } from "../src/views/people/CuratorDigestHost";
import { usePeopleViewSlice } from "../src/views/viewSlices";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const NOW = Date.now();
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();
const NOTE = "a private thought";
const noop = () => undefined;

const repo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  ...blankRepo(fullName),
  pushedAt: daysAgo(1),
  stars: 200,
  ...patch,
});
const release = (fullName: string, patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem => ({
  fullName,
  tagName: "v2.0.0",
  name: "Big one",
  publishedAt: daysAgo(2),
  url: "https://evil.example/release",
  isPrerelease: false,
  previousTag: "v1.0.0",
  impact: "major",
  isMajorVersion: true,
  hasBreakingChanges: true,
  excerpt: "Drops **Node 18** and `require`.",
  isNewSinceLastCheck: true,
  ...patch,
});

function liveState(): AsterismState {
  const base = createDemoState();
  const keep = (name: string, days: number, note?: string) => ({
    repo: name,
    decision: "keep" as const,
    decidedAt: daysAgo(days),
    note,
  });
  return {
    ...base,
    demoSeed: false,
    config: {
      ...base.config,
      mode: "live",
      me: "Octo",
      tastemakers: [
        { login: "ada", note: "", weight: 1 },
        { login: "bob", note: "", weight: 1 },
      ],
    },
    repos: Object.fromEntries(
      ["acme/kept", "acme/starred", "acme/old", "acme/skipped", "acme/others", "acme/month"].map(
        (name) => [name, repo(name, { description: `About ${name}` })],
      ),
    ),
    events: [
      { login: "octo", repo: "acme/starred", starredAt: daysAgo(3), starsWhenSeen: null },
      { login: "octo", repo: "acme/old", starredAt: daysAgo(400), starsWhenSeen: null },
      { login: "ada", repo: "acme/kept", starredAt: daysAgo(3), starsWhenSeen: null },
      { login: "bob", repo: "ACME/Kept", starredAt: daysAgo(3), starsWhenSeen: null },
      { login: "ada", repo: "acme/others", starredAt: daysAgo(1), starsWhenSeen: null },
    ],
    decisions: {
      "acme/kept": keep("acme/kept", 1, NOTE),
      "acme/month": keep("acme/month", 20),
      "acme/skipped": { ...keep("acme/skipped", 1), decision: "skip" },
    },
    decisionAnnotations: {},
    starCollections: [],
    releaseRadar: {
      items: [
        release("acme/old"),
        release("acme/others"),
        release("acme/kept", { tagName: "v3.0.0-rc.1", isPrerelease: true }),
      ],
      seen: {},
    },
  } as AsterismState;
}

function People({ state }: { state: AsterismState }) {
  return (
    <PeopleView
      slice={usePeopleViewSlice(state)}
      locale="en"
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
    />
  );
}

async function openStudio(state: AsterismState) {
  publishLibrarySource(state);
  render(<People state={state} />);
  expect(screen.queryByTestId("open-curator-digest")).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: /taste/i }));
  const opener = screen.getByTestId("open-curator-digest");
  opener.focus();
  fireEvent.click(opener);
  await screen.findByTestId("curator-digest-studio", {}, { timeout: 10_000 });
  return opener;
}
const preview = () => screen.getByTestId("curator-digest-preview").textContent!;
const click = (testId: string) => fireEvent.click(screen.getByTestId(`curator-digest-${testId}`));

beforeAll(() => import("../src/views/people/CuratorDigestHost"));
beforeEach(() => void vi.mocked(downloadTextFile).mockReset());
afterEach(cleanup);

describe("digest studio in the taste tab", () => {
  it("publishes what was starred and kept this week, and nothing else", async () => {
    await openStudio(liveState());
    expect(preview()).toContain("https://github.com/acme/kept");
    expect(preview()).toContain("https://github.com/acme/starred");
    // Pushed yesterday, but starred long ago: only its release is news.
    expect(preview().match(/^### .*acme\/old.*$/gm)).toEqual([
      expect.stringContaining("v2.0.0 Big one"),
    ]);
    expect(preview()).toContain("Drops Node 18 and require.");
    for (const absent of ["skipped", "others", "month", "rc.1", "evil.example", NOTE, "@Octo"]) {
      expect(preview(), absent).not.toContain(absent);
    }
    expect(preview()).toMatch(/## Tastemaker picks\n\n### 1\. acme\/kept/);
    expect(preview()).toContain("@ada, @bob");
    click("issue-monthly");
    expect(preview()).toContain("https://github.com/acme/month");
  });

  it("adds the note and the login only when asked, and downloads the preview", async () => {
    await openStudio(liveState());
    click("notes");
    click("sign");
    expect(preview()).toContain(NOTE);
    expect(preview()).toContain("@Octo");
    click("download");
    const file = vi.mocked(downloadTextFile).mock.lastCall![0];
    expect(file.content).toBe(preview());
    expect(file.filename).toMatch(/^asterism-digest-weekly-\d{4}-\d\d-\d\d\.md$/);
  });

  it("returns the focus to its button", async () => {
    const opener = await openStudio(liveState());
    fireEvent.keyDown(screen.getByTestId("curator-digest-studio"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("curator-digest-studio")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("anchors the demo to its newest entry and offers no signature there", async () => {
    await openStudio(createDemoState());
    expect(preview()).toContain("https://github.com/x18n-dev/x18n");
    expect(screen.queryByTestId("curator-digest-sign")).toBeNull();
  });

  it("shows the empty state for an empty library", async () => {
    await openStudio({ ...liveState(), events: [], decisions: {}, repos: {} });
    expect(screen.getByTestId("curator-digest-empty")).toBeTruthy();
  });
});

describe("what enters an issue", () => {
  it("dates a repository by its newest star or keep inside the window", () => {
    const state = liveState();
    state.events.push({ login: "octo", repo: "acme/kept", starredAt: daysAgo(500), starsWhenSeen: null });
    state.events.push({ login: "octo", repo: "acme/starred", starredAt: daysAgo(-3), starsWhenSeen: null });
    const repos = digestRepos(buildUnifiedStarLibrary(state), 7, NOW);
    // A star from the future counts for nothing.
    expect(repos.map(({ fullName }) => fullName)).toEqual(["acme/kept"]);
    expect(repos[0]).toMatchObject({ starredAt: daysAgo(1), curators: ["ada", "bob"] });
  });

  it("names the version once", () => {
    const library = buildUnifiedStarLibrary(liveState());
    const titles = [release("ACME/kept"), release("acme/kept", { name: "v2.0.0 Big one" }), release("acme/kept", { name: "" })];
    expect(digestReleases(titles, library).map(({ title }) => title)).toEqual([
      "v2.0.0 Big one",
      "v2.0.0 Big one",
      "v2.0.0",
    ]);
  });

  it("reads a library of 5,000 repositories without a noticeable delay", () => {
    const state = liveState();
    for (let i = 0; i < 5_000; i++) {
      const name = `scale/repo-${i}`;
      state.repos[name] = repo(name);
      state.events.push({ login: "octo", repo: name, starredAt: daysAgo(i % 60), starsWhenSeen: null });
    }
    const library = buildUnifiedStarLibrary(state);
    const started = performance.now();
    expect(digestRepos(library, 30, NOW).length).toBeGreaterThan(2_000);
    expect(performance.now() - started).toBeLessThan(250);
  });
});
