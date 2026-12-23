// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import * as core from "@asterism/core";
import type { Repo, SupportedLocale } from "@asterism/core";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { t } from "../src/i18n";

vi.mock("@asterism/core", async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return { ...actual, findSimilarStarredRepos: vi.fn(actual.findSimilarStarredRepos) };
});

const search = vi.mocked(core.findSimilarStarredRepos);

beforeEach(() => {
  vi.useFakeTimers();
  search.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-theme");
});

function makeRepo(fullName: string, description: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description,
    language: "",
    stars: 1200,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-01-02T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

const target = makeRepo("acme/vecstore", "Vector database");
const semantic = makeRepo("beta/lookup", "Embeddings search engine");
const tmux = makeRepo("tmux/tmux", "tmux source code");
const zellij = makeRepo("zellij-org/zellij", "Terminal multiplexer");
const candidate = makeRepo("gamma/vectors", "Vector database");
const unrelated = [
  makeRepo("far/paint", "Watercolor brushes"),
  makeRepo("far/chess", "Chess puzzles"),
  makeRepo("far/weather", "Weather forecast"),
];

const byName = (...list: Repo[]) => Object.fromEntries(list.map((repo) => [repo.fullName, repo]));
const library = (...list: Repo[]) => new Set(list.map((repo) => repo.fullName.toLowerCase()));

const repos = byName(target, semantic, tmux, zellij, candidate, ...unrelated);
const starred = library(semantic, tmux, zellij, ...unrelated);

type Props = ComponentProps<typeof TriageDrawer>;

function drawer(patch: Partial<Props> = {}) {
  return (
    <TriageDrawer
      repo={target}
      brief={null}
      starredBy={[]}
      loading={false}
      llmEnabled={false}
      locale="en"
      repos={repos}
      libraryRepos={starred}
      onClose={() => {}}
      onRefresh={() => {}}
      onDecide={() => {}}
      onUndo={() => {}}
      {...patch}
    />
  );
}

const settle = () => act(() => void vi.advanceTimersByTime(500));

function open(patch: Partial<Props> = {}) {
  const view = render(drawer(patch));
  settle();
  return view;
}

const section = () => screen.queryByTestId("drawer-similar");
const names = () => [...(section()?.querySelectorAll("li") ?? [])].map((li) => li.dataset.repo);
const row = (name: string) => section()!.querySelector<HTMLElement>(`[data-repo="${name}"]`)!;
const concepts = (name: string) =>
  [...row(name).querySelectorAll<HTMLElement>("[data-concept]")].map((el) => el.dataset.concept);

describe("drawer: similar repos of the library", () => {
  it("finds a starred repo with the same concept in other words", () => {
    open();
    expect(names()).toEqual(["beta/lookup"]);
  });

  it("finds a starred repo that shares no word at all with this one", () => {
    open({ repo: tmux });
    expect(names()).toEqual(["zellij-org/zellij"]);
    expect(concepts("zellij-org/zellij")).toContain("terminal-multiplexer");
  });

  it("shows the similarity as a percentage, in text and as a bar of that width", () => {
    open({ repo: tmux });
    const [expected] = core.findSimilarStarredRepos(tmux.fullName, repos);
    const percent = Math.round(expected.similarity * 100);
    expect(percent).toBeGreaterThan(0);
    expect(row("zellij-org/zellij").textContent).toContain(`${percent}% similar`);
    expect(row("zellij-org/zellij").querySelector<HTMLElement>("[style*='width']")!.style.width).toBe(
      `${percent}%`,
    );
  });

  it("tags at most three shared concepts, strongest first", () => {
    const topics = ["alpha", "bravo", "charlie", "delta", "echo"];
    const a = makeRepo("a/one", "", { topics });
    const b = makeRepo("b/two", "", { topics });
    const known = byName(a, b, ...unrelated);
    open({ repo: a, repos: known, libraryRepos: library(b) });
    const [expected] = core.findSimilarStarredRepos("a/one", known);
    expect(expected.sharedConcepts.length).toBeGreaterThan(3);
    expect(concepts("b/two")).toEqual(expected.sharedConcepts.slice(0, 3));
  });

  it("leaves out a closer repo that is not in the library", () => {
    open();
    expect(core.findSimilarStarredRepos(target.fullName, repos)[0].item).toBe(candidate);
    expect(names()).not.toContain("gamma/vectors");
  });

  it("is not crowded out by many closer repos outside the library", () => {
    const crowd = Array.from({ length: 5 }, (_, i) => makeRepo(`crowd/v${i}`, "Vector database"));
    // Enough other repos for the shared concept to stay distinctive.
    const others = Array.from({ length: 20 }, (_, i) => makeRepo(`other/o${i}`, `Topic${i} notes`));
    open({ repos: byName(target, semantic, ...crowd, ...others) });
    expect(names()).toEqual(["beta/lookup"]);
  });

  it("widens the search when a large crowd outranks the library", () => {
    const crowd = Array.from({ length: 60 }, (_, i) => makeRepo(`crowd/v${i}`, "Vector database"));
    const others = Array.from({ length: 300 }, (_, i) => makeRepo(`other/o${i}`, `Topic${i} notes`));
    const mine = makeRepo("mine/vectors", "Vector database for gardeners");
    open({ repos: byName(target, mine, ...crowd, ...others), libraryRepos: library(mine) });
    expect(names()).toEqual(["mine/vectors"]);
    expect(search.mock.calls.length).toBeGreaterThan(1);
  });

  it("never lists the repo itself, although it is starred", () => {
    open({ repo: tmux, libraryRepos: library(tmux, zellij) });
    expect(names()).toEqual(["zellij-org/zellij"]);
  });

  it("matches library names whatever their case", () => {
    const shouting = makeRepo("Beta/LookUp", "Embeddings search engine");
    open({ repos: byName(target, shouting, ...unrelated), libraryRepos: library(shouting) });
    expect(names()).toEqual(["Beta/LookUp"]);
  });

  it("lists at most four, best first", () => {
    const peers = Array.from({ length: 7 }, (_, i) => makeRepo(`peer/p${i}`, "Vector database"));
    open({
      repos: byName(target, semantic, ...peers, ...unrelated),
      libraryRepos: library(semantic, ...peers),
    });
    expect(names()).toEqual(["peer/p0", "peer/p1", "peer/p2", "peer/p3"]);
  });

  it("falls back to every known repo when the caller does not name the library", () => {
    open({ libraryRepos: undefined });
    expect(names()[0]).toBe("gamma/vectors");
    expect(within(section()!).getByRole("heading").textContent).toBe("Similar tools");
  });
});

describe("drawer: acting on a similar repo", () => {
  it("opens the repo in place", () => {
    const onOpenRepo = vi.fn();
    open({ onOpenRepo });
    fireEvent.click(row("beta/lookup").querySelector("button")!);
    expect(onOpenRepo).toHaveBeenCalledExactlyOnceWith(semantic);
  });

  it("links to GitHub when the drawer cannot switch repos", () => {
    open();
    expect(within(section()!).getByRole("link").getAttribute("href")).toBe(semantic.htmlUrl);
  });

  it("compares both repos side by side without opening the other one", () => {
    const onOpenRepo = vi.fn();
    open({ onOpenRepo });
    fireEvent.click(
      screen.getByRole("button", { name: "Compare acme/vecstore with beta/lookup side by side" }),
    );
    const dialog = screen.getByTestId("library-compare-dialog");
    expect(within(dialog).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "acme/vecstore",
      "beta/lookup",
    ]);
    expect(onOpenRepo).not.toHaveBeenCalled();
  });

  it.each<SupportedLocale>(["en", "zh-TW", "zh-CN", "ja", "ko"])(
    "%s: the Compare button's name contains its visible label (WCAG 2.5.3)",
    (locale) => {
      open({ locale, onOpenRepo: () => {} });
      const button = row("beta/lookup").querySelector(":scope > button:last-child")!;
      expect(button.textContent).toBe(t(locale, "drawer.similar.compare"));
      expect(button.getAttribute("aria-label")).toContain(button.textContent);
      // The other button is named by its own text, so nothing can disagree with it.
      expect(row("beta/lookup").querySelector("button")!.hasAttribute("aria-label")).toBe(false);
    },
  );
});

describe("drawer: when there is nothing to show", () => {
  it("renders nothing for an empty library, and does not search", () => {
    open({ libraryRepos: new Set() });
    expect(section()).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it("renders nothing when no starred repo is related", () => {
    open({ libraryRepos: library(...unrelated) });
    expect(section()).toBeNull();
  });

  it("renders nothing without known repos, or when only this one is known", () => {
    const { rerender } = open({ repos: {} });
    expect(section()).toBeNull();
    rerender(drawer({ repos: byName(target), libraryRepos: library(target) }));
    settle();
    expect(section()).toBeNull();
  });

  it("does not take a shared language for similarity", () => {
    const a = makeRepo("a/one", "Weather forecast", { language: "Rust" });
    const b = makeRepo("b/two", "Chess puzzles", { language: "Rust" });
    open({ repo: a, repos: byName(a, b), libraryRepos: library(b) });
    expect(section()).toBeNull();
  });
});

describe("drawer: cost and freshness", () => {
  it("searches once per repo, not on every render", () => {
    const { rerender } = open();
    expect(search).toHaveBeenCalledTimes(1);
    rerender(drawer({ loading: true }));
    rerender(drawer({ summaries: { "beta/lookup": "Localized" } }));
    expect(search).toHaveBeenCalledTimes(1);
    expect(row("beta/lookup").textContent).toContain("Localized");
  });

  it("waits until J / K comes to rest and never shows the previous repo's matches", () => {
    const { rerender } = open();
    search.mockClear();
    rerender(drawer({ repo: unrelated[0] }));
    expect(section()).toBeNull();
    rerender(drawer({ repo: tmux }));
    expect(search).not.toHaveBeenCalled();
    settle();
    expect(search).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(["zellij-org/zellij"]);
  });

  it("follows the library when a repo is added to it", () => {
    const { rerender } = open({ libraryRepos: library(...unrelated) });
    expect(section()).toBeNull();
    rerender(drawer({ libraryRepos: starred }));
    expect(names()).toEqual(["beta/lookup"]);
  });

  it("uses theme tokens only, so light and dark render the same markup", () => {
    const html = (["light", "dark"] as const).map((theme) => {
      document.documentElement.dataset.theme = theme;
      open();
      const markup = section()!.outerHTML;
      cleanup();
      return markup;
    });
    expect(html[0]).toBe(html[1]);
    expect(html[0]).not.toMatch(/#[0-9a-f]{6}\b|rgba?\(/i);
  });
});
