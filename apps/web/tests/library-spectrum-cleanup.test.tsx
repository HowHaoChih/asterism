// @vitest-environment happy-dom
/**
 * The language spectrum bar and the Cleanup Studio of the Library. The view runs against the
 * real store hook, so every decision goes through the state.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useCallback, useMemo, useRef, useState } from "react";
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
import type { StarSyncResult } from "../src/store/githubStarSync";
import { applyUndoDecision } from "../src/store/stateTransitions";
import { useStarManager } from "../src/store/useStarManager";
import { preloadLazyViews } from "../src/lib/lazyView";
import { LibraryView } from "../src/views/LibraryView";
import {
  isShareActive,
  languageShares,
  toggleLanguage,
} from "../src/views/library/LanguageSpectrumBar";

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function repo(name: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName: `acme/${name}`,
    description: "",
    language: "TypeScript",
    stars: 100,
    topics: [],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/acme/${name}`,
    ...patch,
  };
}

const TERMINAL = {
  description: "Terminal multiplexer with panes, sessions and window layouts",
  topics: ["terminal", "multiplexer", "tmux"],
};

const REPOS = [
  // Kept in Asterism only.
  repo("fossil", { archived: true, language: "Rust", description: "Parser for GIF images" }),
  // Starred on GitHub only, and saved as well as starred.
  repo("relic", { archived: true, language: "Rust", description: "Chess opening trainer" }),
  repo("ruin", { archived: true, language: "Go", description: "Weather station firmware" }),
  repo("sleepy", { pushedAt: daysAgo(900), language: "Go", description: "Recipe calculator" }),
  repo("resting", { pushedAt: daysAgo(500), description: "Invoice templates" }),
  repo("panes", TERMINAL),
  repo("splits", TERMINAL),
  repo("notes", { language: "Jupyter Notebook", description: "Lecture about astronomy" }),
];
const KEPT = ["acme/fossil", "acme/ruin"];
const STARRED = REPOS.map((r) => r.fullName).filter((name) => name !== "acme/fossil");

function libraryState(repos = REPOS): AsterismState {
  const base = createDemoState();
  const has = (name: string) => repos.some((r) => r.fullName === name);
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: STARRED.filter(has).map((name) => ({
      login: "me",
      repo: name,
      starredAt: "2026-11-01T00:00:00Z",
      starsWhenSeen: null,
    })),
    decisions: Object.fromEntries(
      KEPT.filter(has).map((name) => [
        name,
        { repo: name, decision: "keep", decidedAt: "2026-12-20T00:00:00Z", note: "mine", tags: ["old"] },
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
let current: AsterismState;
const removed = vi.fn();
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
  const remove = useCallback((name: string) => {
    removed(name);
    setState((prev) => applyUndoDecision(prev, name));
  }, []);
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
const spectrum = () => screen.getByTestId("library-spectrum");
const legend = (language: string) =>
  spectrum().querySelector<HTMLButtonElement>(`[data-language="${language}"]`)!;
const segment = (language: string) =>
  spectrum().querySelector<HTMLElement>(`[data-segment="${language}"]`)!;
const search = () => screen.getByRole<HTMLInputElement>("searchbox");
const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".library-row"), (row) => row.dataset.repo);

const dialog = () => screen.getByTestId("library-cleanup-dialog");
const button = (name: string | RegExp) =>
  within(dialog()).getByRole<HTMLButtonElement>("button", { name });
const category = (id: string) => screen.getByTestId(`cleanup-category-${id}`);
const countOf = (id: string) => Number(category(id).querySelector(".tabular")!.textContent);
const status = () => screen.getByTestId("cleanup-status").textContent;
const progress = () => screen.getByTestId("cleanup-progress").textContent;
const score = () => Number(screen.getByTestId("cleanup-health").querySelector("strong")!.textContent);
const forecast = () => Number(screen.getByTestId("cleanup-forecast").textContent);
const tagsOf = (name: string) =>
  current.decisions[name]?.tags ?? current.decisionAnnotations?.[name]?.tags ?? [];

async function openStudio(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const view = show(props);
  fireEvent.click(screen.getByTestId("library-organize"));
  fireEvent.click(screen.getByTestId("library-cleanup"));
  await screen.findByTestId("library-cleanup-dialog");
  // The pairs are compared in the background.
  await waitFor(() => expect(countOf("duplicate")).toBe(1), { timeout: 10_000 });
  return view;
}

/** The accessible name of a control has to contain the text on it (WCAG 2.5.3). */
function expectNamedByLabel(root: HTMLElement) {
  for (const control of root.querySelectorAll<HTMLElement>("button")) {
    const text = control.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const name = control.getAttribute("aria-label");
    expect(name ?? text).not.toBe("");
    if (name && text) expect(name).toContain(text);
  }
}

// Preloaded views open in the same pass; a first import can outlast `findBy` on a busy machine.
beforeAll(() => preloadLazyViews());
beforeEach(() => {
  removed.mockReset();
  unstar.mockReset().mockResolvedValue({ code: "ok", status: 204 });
});
afterEach(cleanup);

describe("language shares", () => {
  it("keeps the six largest languages and gathers the rest", () => {
    const items = ["A", "A", "A", "B", "B", "a", "C", "D", "E", "F", "G", "H", "", undefined].map(
      (language) => ({ language }),
    );
    const shares = languageShares(items);
    expect(shares.map(({ language, count }) => [language, count])).toEqual([
      ["A", 4],
      ["B", 2],
      ["C", 1],
      ["D", 1],
      ["E", 1],
      ["F", 1],
      [null, 4],
    ]);
    expect(shares.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1);
    expect(languageShares([{ language: "" }, {}])).toEqual([]);
  });

  it("switches the language of a query and leaves the rest of it alone", () => {
    const shares = languageShares([{ language: "Rust" }, { language: "Jupyter Notebook" }, {}]);
    expect(toggleLanguage("", "Rust", shares)).toBe("lang:Rust");
    expect(toggleLanguage("cli lang:go #work", "Rust", shares)).toBe("cli #work lang:Rust");
    expect(toggleLanguage("cli lang:rust", "Rust", shares)).toBe("cli");
    expect(toggleLanguage("", "Jupyter Notebook", shares)).toBe('lang:"Jupyter Notebook"');
    const other = toggleLanguage("cli", null, shares);
    expect(other).toBe('cli -lang:"Jupyter Notebook" -lang:Rust');
    expect(isShareActive(other, null, shares)).toBe(true);
    expect(toggleLanguage(other, null, shares)).toBe("cli");
    expect(isShareActive("lang:rust lang:go", "Rust", shares)).toBe(false);
  });
});

describe("language spectrum bar", () => {
  it("shows one segment and one legend entry per language, in proportion", () => {
    show();
    expect(legend("TypeScript").textContent).toContain("38%");
    expect(legend("Rust").textContent).toContain("25%");
    expect(segment("TypeScript").style.flexGrow).toBe("3");
    expect(segment("Rust").style.flexGrow).toBe("2");
    expect(segment("other")).toBeNull();
  });

  it("keeps a compact spectrum inside its fixed-height track and restores full color when lit", () => {
    show();
    const track = segment("TypeScript").firstElementChild as HTMLElement;
    expect(segment("TypeScript").parentElement?.className).toContain("h-3.5");
    expect(track.style.height).toBe("4px");
    expect(segment("TypeScript").dataset.muted).toBe("true");
    fireEvent.pointerEnter(segment("TypeScript"));
    expect(track.style.height).toBe("8px");
    expect(segment("TypeScript").dataset.muted).toBe("false");
    expect(legend("TypeScript").querySelector("span")?.style.background).not.toContain("color-mix");
  });

  it("filters the list from a segment and clears the filter on the second click", async () => {
    show();
    fireEvent.click(segment("Rust"));
    expect(search().value).toBe("lang:Rust");
    await waitFor(() => expect(rows().sort()).toEqual(["acme/fossil", "acme/relic"]));
    expect(legend("Rust").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(segment("Rust"));
    expect(search().value).toBe("");
    await waitFor(() => expect(rows()).toHaveLength(REPOS.length));
  });

  it("switches languages from the legend, also for names with a space", async () => {
    show();
    fireEvent.change(search(), { target: { value: "lang:go" } });
    expect(legend("Go").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(legend("Jupyter Notebook"));
    expect(search().value).toBe('lang:"Jupyter Notebook"');
    expect(legend("Go").getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(rows()).toEqual(["acme/notes"]));
  });

  it("lights segment and legend together for the pointer and the keyboard", () => {
    show();
    const lit = () => [segment("Go").dataset.lit, legend("Go").dataset.lit];
    expect(lit()).toEqual(["false", "false"]);
    fireEvent.focus(legend("Go"));
    expect(lit()).toEqual(["true", "true"]);
    fireEvent.blur(legend("Go"));
    expect(lit()).toEqual(["false", "false"]);
    fireEvent.pointerEnter(segment("Go"));
    expect(lit()).toEqual(["true", "true"]);
  });

  it("takes no space with fewer than two repositories or on another tab", () => {
    const { unmount } = show({ initial: libraryState(REPOS.slice(0, 1)) });
    expect(screen.queryByTestId("library-spectrum")).toBeNull();
    unmount();
    show();
    fireEvent.click(screen.getByRole("tab", { name: /^Release/ }));
    expect(screen.queryByTestId("library-spectrum")).toBeNull();
  });
});

describe("Cleanup Studio", () => {
  it("sorts the suggestions into archived, stale and similar, with a health forecast", async () => {
    await openStudio();
    expect([countOf("archived"), countOf("stale")]).toEqual([3, 1]);
    expect(progress()).toBe("0 of 5 reviewed");
    expect(forecast()).toBeGreaterThan(score());
    // A year and a half without a push is not two years.
    fireEvent.click(category("stale"));
    expect(within(dialog()).getByText("acme/sleepy")).toBeTruthy();
    expect(within(dialog()).queryByText("acme/resting")).toBeNull();
    fireEvent.click(category("duplicate"));
    expect(within(dialog()).getByText("acme/panes")).toBeTruthy();
    expect(within(dialog()).getByText("acme/splits")).toBeTruthy();
  });

  it("does not call two repositories similar for their tags, notes or language", async () => {
    // fossil and ruin share a tag and a note, fossil and relic their language.
    await openStudio();
    fireEvent.click(category("duplicate"));
    await waitFor(() => expect(screen.queryByTestId("cleanup-scanning")).toBeNull());
    expect(screen.getAllByTestId("cleanup-suggestion")).toHaveLength(1);
    expect(screen.getByTestId("cleanup-suggestion").textContent).toContain("terminal");
  });

  it("keeps a repository as reference by adding a tag, and undoes it", async () => {
    await openStudio();
    fireEvent.click(button("Keep as reference: acme/fossil"));
    expect(tagsOf("acme/fossil")).toEqual(["old", "reference"]);
    expect(current.decisions["acme/fossil"].note).toBe("mine");
    expect(countOf("archived")).toBe(2);
    expect(progress()).toBe("1 of 5 reviewed");
    expect(status()).toContain("acme/fossil");

    fireEvent.click(button("Undo: acme/fossil"));
    expect(tagsOf("acme/fossil")).toEqual(["old"]);
    expect(countOf("archived")).toBe(3);
    expect(progress()).toBe("0 of 5 reviewed");
  });

  it("hides a kept suggestion without touching the library, and undoes it", async () => {
    await openStudio();
    const before = current;
    fireEvent.click(category("duplicate"));
    fireEvent.click(button("Keep both: acme/panes + acme/splits"));
    expect(countOf("duplicate")).toBe(0);
    expect(within(dialog()).getByText("No pairs with a similar purpose to review.")).toBeTruthy();
    expect(current).toBe(before);
    fireEvent.click(button("Undo: acme/panes + acme/splits"));
    expect(countOf("duplicate")).toBe(1);
  });

  it("removes only after a second step that starts on Cancel", async () => {
    await openStudio();
    const before = score();
    fireEvent.click(button("Remove: acme/fossil"));
    const confirm = within(dialog()).getByRole("alertdialog");
    expect(confirm.textContent).toContain("from Asterism?");
    expect(document.activeElement?.textContent).toBe("Cancel");
    fireEvent.click(within(confirm).getByText("Cancel"));
    expect(removed).not.toHaveBeenCalled();

    fireEvent.click(button("Remove: acme/fossil"));
    await act(async () => fireEvent.click(button("Yes, remove")));
    expect(removed).toHaveBeenCalledWith("acme/fossil");
    expect(unstar).not.toHaveBeenCalled();
    expect(countOf("archived")).toBe(2);
    expect(score()).toBeGreaterThan(before);
    expect(within(dialog()).queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("removes the GitHub star first and changes nothing when GitHub refuses", async () => {
    await openStudio();
    unstar.mockResolvedValueOnce({ code: "no_token", status: 0 });
    fireEvent.click(button("Remove: acme/ruin"));
    await act(async () => fireEvent.click(button("Yes, remove")));
    expect(status()).toContain("Add a GitHub token");
    expect(removed).not.toHaveBeenCalled();
    expect(countOf("archived")).toBe(3);

    await act(async () => fireEvent.click(button("Yes, remove")));
    expect(removed).toHaveBeenCalledWith("acme/ruin");
    expect(countOf("archived")).toBe(2);

    fireEvent.click(button("Remove: acme/relic"));
    await act(async () => fireEvent.click(button("Yes, remove")));
    expect(unstar).toHaveBeenLastCalledWith("acme/relic");
    expect(removed).toHaveBeenCalledTimes(1);
    expect(countOf("archived")).toBe(1);
  });

  it("moves the focus to the next suggestion, returns it on close, and is off when read-only", async () => {
    const { unmount } = await openStudio();
    const target = button("Keep as reference: acme/fossil");
    target.focus();
    fireEvent.click(target);
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Keep as reference: acme\//);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("library-cleanup-dialog")).toBeNull();
    unmount();
    show({ readOnly: true });
    expect(screen.getByTestId<HTMLButtonElement>("library-organize").disabled).toBe(true);
  });
});

describe("languages of the interface", () => {
  it("translates both features and names every control by its label", async () => {
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      const { unmount } = await openStudio({ locale });
      expectNamedByLabel(spectrum());
      expectNamedByLabel(dialog());
      expect(dialog().textContent).not.toMatch(/undefined|\{\w+\}/);
      const names = Array.from(dialog().querySelectorAll("[role=group], ul"), (el) =>
        el.getAttribute("aria-label"),
      );
      expect(names.every(Boolean)).toBe(true);
      seen.add(`${spectrum().querySelector("[role=group]")!.getAttribute("aria-label")}`);
      seen.add(`${screen.getByTestId("cleanup-health").title}`);
      unmount();
    }
    expect(seen.size).toBe(SUPPORTED_LOCALES.length * 2);
  });
});
