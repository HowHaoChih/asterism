// @vitest-environment happy-dom
/**
 * The tag studio inside the Library: the real view, the real store hook and the real engine, so
 * every repair is checked in the state it writes.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { TAG_TAXONOMY_STUDIO_STRINGS } from "../src/components/TagTaxonomyStudioModal";
import { preloadLazyViews } from "../src/lib/lazyView";
import { applyCurationBatch, undoCurationBatch } from "../src/store/curationBatch";
import { getGistSyncMeta } from "../src/store/gistSyncMeta";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView } from "../src/views/LibraryView";

const NOW = "2026-12-24T00:00:00.000Z";

function repo(fullName: string, topics: string[] = []): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 2000,
    topics,
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: "2026-12-20T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
  };
}

const keep = (fullName: string, tags?: string[]) => ({
  repo: fullName,
  decision: "keep" as const,
  decidedAt: "2026-12-01T00:00:00Z",
  note: " my note ",
  tags,
});

/** Four kept repositories and `me/starred`, which is only starred and has no decision. */
function libraryState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(
      [
        repo("acme/one", ["machine-learning"]),
        repo("acme/two", ["machine-learning"]),
        repo("acme/three", ["machinelearning", "machine-learning"]),
        repo("acme/four"),
        repo("me/starred", ["machinelearning"]),
      ].map((r) => [r.fullName, r]),
    ),
    events: [{ repo: "me/starred", login: "me", starredAt: "2026-12-02T00:00:00Z", starsWhenSeen: 10 }],
    decisions: {
      "acme/one": keep("acme/one", ["ui", "react"]),
      "acme/two": keep("acme/two", ["ui", "react"]),
      "acme/three": keep("acme/three", ["reactjs", "ui", "React"]),
      "acme/four": keep("acme/four", ["lonely", "ui"]),
    },
    decisionAnnotations: { "me/starred": { note: "", tags: ["react.js"] } },
    summaries: {},
    briefs: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: undefined,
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
  const manager = useStarManager({
    http,
    storage,
    stateRef,
    setState,
    generationRef: useRef(0),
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
      onOpenDrawer={noop}
      onNotify={notified}
      starManager={readOnly ? undefined : manager}
    />
  );
}

const PREFIX = "tag-taxonomy-studio";
const open = (props: Parameters<typeof Harness>[0] = {}) => {
  render(<Harness {...props} />);
  fireEvent.click(screen.getByTestId("library-organize"));
  fireEvent.click(screen.getByTestId("library-organize-tags"));
  return screen.getByTestId(`${PREFIX}-dialog`);
};
const click = (id: string) => fireEvent.click(screen.getByTestId(`${PREFIX}-${id}`));
const tagsOf = (name: string) =>
  (current.decisions[name] ?? current.decisionAnnotations?.[name])?.tags;

beforeAll(() => preloadLazyViews());
beforeEach(() => {
  localStorage.clear();
  notified.mockReset();
});
afterEach(cleanup);

describe("opening the tag studio", () => {
  it("shows the live health of the whole library, whatever the search shows", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "four" } });
    fireEvent.click(screen.getByTestId("library-organize"));
  fireEvent.click(screen.getByTestId("library-organize-tags"));
    expect(screen.getByTestId(`${PREFIX}-total-repos`).textContent).toBe("5");
    // ui, react, reactjs, React, react.js, lonely
    expect(screen.getByTestId(`${PREFIX}-current-tags`).textContent).toBe("6");
    expect(screen.getByTestId(`${PREFIX}-projected-tags`).textContent).toBe("3");
    // Only the two projects that a merge changes, not the two that say "react" already.
    expect(screen.getByTestId(`${PREFIX}-merge-list`).textContent).toContain("Affects 2 repos");
  });

  it.each(SUPPORTED_LOCALES)("speaks %s, button, dialog and message", async (locale) => {
    const dialog = open({ locale });
    expect(within(dialog).getByText(TAG_TAXONOMY_STUDIO_STRINGS[locale].title)).toBeTruthy();
    click("tab-orphans");
    click("remove-orphan-0");
    await waitFor(() => expect(notified).toHaveBeenCalledTimes(1));
    expect(notified.mock.calls[0]![0]).toMatch(/lonely/);
    expect(notified.mock.calls[0]![0]).toMatch(/acme\/four/);
  });

  it("is offered without tags, but not without write access or projects", () => {
    const untagged = libraryState();
    for (const row of Object.values(untagged.decisions)) row.tags = [];
    untagged.decisionAnnotations = {};
    render(<Harness initial={untagged} />);
    const menu = () => screen.getByTestId<HTMLButtonElement>("library-organize");
    const item = (id: string) => screen.getByTestId<HTMLButtonElement>(id);
    fireEvent.click(menu());
    expect(item("library-organize-tags").disabled).toBe(false);
    cleanup();
    render(<Harness readOnly />);
    expect(menu().disabled).toBe(true);
    cleanup();
    render(<Harness initial={{ ...libraryState(), decisions: {}, events: [] }} />);
    fireEvent.click(menu());
    expect(item("library-organize-tags").disabled).toBe(true);
    expect(item("library-autotag-instant").disabled).toBe(true);
    // Rules can be prepared for a library that is still empty.
    expect(item("library-curation").disabled).toBe(false);
  });
});

describe("repairs", () => {
  it("merges the ticked group in place and leaves everything else alone", async () => {
    const before = libraryState();
    open({ initial: before });
    fireEvent.click(within(screen.getByTestId(`${PREFIX}-merge-list`)).getByRole("checkbox"));
    click("apply-merges");
    await waitFor(() => expect(notified).toHaveBeenCalledTimes(1));
    expect(notified).toHaveBeenCalledWith("Merged 1 tag group and updated 2 projects");
    expect(tagsOf("acme/three")).toEqual(["react", "ui"]);
    expect(tagsOf("me/starred")).toEqual(["react"]);
    expect(current.decisions["acme/three"]).toEqual({
      ...before.decisions["acme/three"],
      tags: ["react", "ui"],
    });
    expect(current.decisions["acme/one"]).toBe(before.decisions["acme/one"]);
    // The report follows, and the focus stays in the dialog although its button is disabled.
    expect(await screen.findByTestId(`${PREFIX}-merges-empty`)).toBeTruthy();
    expect(screen.getByTestId(`${PREFIX}-dialog`).contains(document.activeElement)).toBe(true);
  });

  it("removes an orphan tag from its project only", async () => {
    open();
    click("tab-orphans");
    const button = screen.getByTestId(`${PREFIX}-remove-orphan-0`);
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(tagsOf("acme/four")).toEqual(["ui"]));
    expect(notified).toHaveBeenCalledWith("Removed the tag “lonely” from acme/four");
    expect(screen.getByTestId(`${PREFIX}-orphans-empty`)).toBeTruthy();
    expect(screen.getByTestId(`${PREFIX}-dialog`).contains(document.activeElement)).toBe(true);
  });

  it("promotes a topic to a tag on every project that has it, once", async () => {
    open();
    click("tab-promotions");
    expect(screen.getByTestId(`${PREFIX}-promotion-topic-0`).textContent).toBe("machine-learning");
    click("promote-0");
    await waitFor(() => expect(tagsOf("acme/one")).toEqual(["ui", "react", "machine-learning"]));
    expect(notified).toHaveBeenCalledWith("Added the tag “machine-learning” to 4 projects");
    expect(tagsOf("acme/three")).toEqual(["reactjs", "ui", "React", "machine-learning"]);
    expect(tagsOf("me/starred")).toEqual(["react.js", "machine-learning"]);
    expect(tagsOf("acme/four")).toEqual(["lonely", "ui"]);
    expect(current.decisions["me/starred"]).toBeUndefined();
    expect(screen.getByTestId(`${PREFIX}-promotions-empty`)).toBeTruthy();
  });
});

describe("rewriting tags in a batch", () => {
  const drop = (fullName: string, gone: string) => ({
    fullName,
    tags: [],
    lists: [],
    rewriteTags: (tags: readonly string[]) => tags.filter((tag) => tag !== gone),
  });

  it("records removals for the gist sync, with and without a decision", () => {
    const { state, run } = applyCurationBatch(
      libraryState(),
      [drop("acme/four", "lonely"), drop("me/starred", "react.js")],
      NOW,
      () => "unused",
    );
    expect(getGistSyncMeta(state).tagRemovedAt).toEqual([
      { repo: "acme/four", tag: "lonely", removedAt: NOW },
      { repo: "me/starred", tag: "react.js", removedAt: NOW },
    ]);
    expect(getGistSyncMeta(state).noteEditedAt).toEqual({ "acme/four": NOW });
    // Neither a note nor a tag is left, so the annotation goes as well.
    expect(state.decisionAnnotations).toBeUndefined();
    expect(run.totals).toMatchObject({ tags: 0, repos: 2 });
  });

  it("returns the same state when the rewrite changes nothing", () => {
    const state = libraryState();
    expect(applyCurationBatch(state, [drop("acme/four", "absent")], NOW, () => "x").state).toBe(state);
  });

  it("does not take a merged tag back as an added one that was there before", () => {
    const state = libraryState();
    const merge = {
      fullName: "acme/three",
      tags: [],
      lists: [],
      rewriteTags: () => ["react", "ui"],
    };
    const { state: next, run } = applyCurationBatch(state, [merge], NOW, () => "x");
    expect(run.tags).toEqual([{ fullName: "acme/three", tags: ["react"] }]);
    expect(undoCurationBatch(next, run, NOW).decisions["acme/three"]).toBe(
      state.decisions["acme/three"],
    );
  });

  it("rewrites 5,000 starred projects in one pass", () => {
    const names = Array.from({ length: 5000 }, (_, i) => `acme/r${i}`);
    const state = {
      ...libraryState(),
      decisions: {},
      decisionAnnotations: Object.fromEntries(names.map((n) => [n, { note: "", tags: ["old", "x"] }])),
    } as AsterismState;
    const started = performance.now();
    const result = applyCurationBatch(state, names.map((n) => drop(n, "old")), NOW, () => "x");
    expect(result.run.totals.repos).toBe(5000);
    // A pass per project takes minutes; one pass takes milliseconds, even on a busy machine.
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
