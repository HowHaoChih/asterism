// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { Decision, Repo } from "@asterism/core";
import * as motion from "../src/lib/motion";
import { TriageDrawer } from "../src/components/TriageDrawer";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeRepo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "Terminal agent for code review",
    language: "TypeScript",
    stars: 1200,
    topics: ["code-review", "agent", "cli"],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-01-02T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

const target = makeRepo("acme/reviewer", { license: "Apache-2.0" });
const repos: Record<string, Repo> = Object.fromEntries(
  [
    target,
    ...["one", "two", "three", "four", "five"].map((name) => makeRepo(`peer/${name}`)),
    makeRepo("far/paint", {
      description: "Watercolor brushes",
      language: "Rust",
      topics: ["painting"],
    }),
  ].map((repo) => [repo.fullName, repo]),
);

const kept: Decision = { repo: target.fullName, decision: "keep", decidedAt: "2026-12-01T00:00:00Z" };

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
      onClose={() => {}}
      onRefresh={() => {}}
      onDecide={() => {}}
      onUndo={() => {}}
      {...patch}
    />
  );
}

/** Similar tools are scored once the reader stops moving between repos. */
function renderSettled(patch: Partial<Props>) {
  vi.useFakeTimers();
  const view = render(drawer(patch));
  act(() => void vi.advanceTimersByTime(500));
  return view;
}

describe("TriageDrawer shell", () => {
  it("is a plain element with the dialog role", () => {
    render(drawer());
    expect(screen.getByRole("dialog").tagName).toBe("DIV");
  });

  it("publishes its footer height for the toast while it is open", () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly run: () => void) {}
        observe(el: Element) {
          if (el === screen.queryByTestId("drawer-footer")) observers.push(this.run);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const height = () =>
      document.documentElement.style.getPropertyValue("--drawer-footer-height");
    const { rerender } = render(drawer());
    const footer = screen.getByTestId("drawer-footer");
    for (const px of [60, 108]) {
      Object.defineProperty(footer, "offsetHeight", { configurable: true, value: px });
      observers.forEach((run) => run());
      expect(height()).toBe(`${px}px`);
    }
    rerender(drawer({ repo: null }));
    expect(height()).toBe("");
  });
});

describe("TriageDrawer footer", () => {
  it.each([
    ["en", "Add note"],
    ["ja", "メモ"],
  ] as const)("labels the note button briefly in %s and keeps it tappable", (locale, label) => {
    render(drawer({ locale }));
    const button = within(screen.getByTestId("drawer-footer-bar")).getByRole("button", {
      name: label,
    });
    expect(button.textContent).toBe(label);
    // Without these the icon-only button is squeezed to 18px beside long Korean labels.
    expect(button.className).toContain("max-sm:min-w-8");
    expect(button.className).toContain("max-sm:shrink-0");
  });
});

describe("TriageDrawer metadata", () => {
  it("shows the license, and nothing when it is unknown", () => {
    const { rerender } = render(drawer());
    expect(screen.getByTestId("license-badge").textContent).toBe("Apache-2.0·Permissive");
    rerender(drawer({ repo: makeRepo("acme/plain") }));
    expect(screen.queryByTestId("license-badge")).toBeNull();
  });

  it("shows the star sync state only for a kept repo", () => {
    const starSyncStatus = { [target.fullName]: "synced" as const };
    const { rerender } = render(drawer({ starSyncStatus }));
    expect(screen.queryByTestId("star-sync")).toBeNull();
    rerender(drawer({ starSyncStatus, decision: { ...kept, decision: "skip" } }));
    expect(screen.queryByTestId("star-sync")).toBeNull();
    rerender(drawer({ starSyncStatus, decision: kept }));
    expect(screen.getByTestId("star-sync").textContent).toBe("Starred on GitHub");
    rerender(drawer({ starSyncStatus: { [target.fullName]: "pending" }, decision: kept }));
    expect(screen.getByTestId("star-sync").textContent).toBe("Starring on GitHub…");
  });

  it("retries a failed star sync for this repo", () => {
    const onRetryStarSync = vi.fn();
    render(
      drawer({
        decision: kept,
        starSyncStatus: { [target.fullName]: "network_error" },
        onRetryStarSync,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry starring acme/reviewer on GitHub" }));
    expect(onRetryStarSync).toHaveBeenCalledExactlyOnceWith("acme/reviewer");
  });

  it("shows star sources with their picture, name and handle", () => {
    render(
      drawer({
        starredBy: [
          { login: "Ada", starredAt: "2026-12-01T00:00:00Z" },
          { login: "bob", starredAt: "2026-12-01T00:00:00Z" },
        ],
        tastemakers: [
          {
            login: "ada",
            note: "",
            weight: 1,
            displayName: "Ada L.",
            avatarUrl: "https://avatars.example/ada.png",
          },
        ],
      }),
    );
    const sources = within(screen.getByTestId("drawer-starred-by"));
    const [ada, bob] = sources.getAllByRole("link");
    expect(ada.textContent).toContain("Ada L.@Ada");
    expect(bob.textContent).toContain("@bob");
    const pictures = [...sources.getByTestId("resonance-timeline").querySelectorAll("img")];
    expect(pictures.map((img) => img.getAttribute("src"))).toEqual([
      "https://avatars.example/ada.png",
      expect.stringContaining("https://github.com/bob.png"),
    ]);
  });

  it("prefers each person's own star date from the events", () => {
    const shared = "2026-12-01T00:00:00Z";
    render(
      drawer({
        starredBy: [
          { login: "Ada", starredAt: shared },
          { login: "bob", starredAt: shared },
        ],
        events: [
          { login: "ada", repo: target.fullName, starredAt: "2026-11-20T00:00:00Z", starsWhenSeen: null },
          { login: "bob", repo: "other/repo", starredAt: "2026-10-01T00:00:00Z", starsWhenSeen: null },
        ],
      }),
    );
    const titles = [...screen.getByTestId("drawer-starred-by").querySelectorAll("a span[title]")];
    expect(titles.map((el) => el.getAttribute("title"))).toEqual(["2026-11-20", "2026-12-01"]);
  });
});

describe("TriageDrawer peek reader", () => {
  it("plays the exit on every way of closing, and only then", () => {
    const ghost = vi.spyOn(motion, "ghostExit").mockImplementation(() => {});
    const { rerender } = render(drawer({ repo: null }));
    rerender(drawer());
    rerender(drawer({ repo: repos["peer/one"] }));
    expect(ghost).not.toHaveBeenCalled();
    const panel = screen.getByTestId("triage-drawer");
    rerender(drawer({ repo: null }));
    expect(screen.queryByTestId("triage-drawer")).toBeNull();
    expect(ghost).toHaveBeenCalledTimes(2);
    expect(ghost.mock.calls[1][0]).toBe(panel);
    expect(ghost.mock.calls[1][2]).toMatchObject({ duration: 160 });
  });

  it("names the repo in the header once its title has scrolled away", () => {
    let report: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { rerender } = render(drawer());
    const label = () => screen.getByTestId("drawer-header-repo");
    expect(label().textContent).toBe("acme/reviewer");
    expect(label().dataset.shown).toBe("false");
    act(() => report([{ isIntersecting: false }]));
    expect(label().dataset.shown).toBe("true");
    rerender(drawer({ repo: repos["peer/one"] }));
    expect(label().dataset.shown).toBe("false");
  });
});

describe("TriageDrawer similar tools", () => {
  it("lists at most four related repos and opens one in place", () => {
    const onOpenRepo = vi.fn();
    renderSettled({ repos, onOpenRepo, summaries: { "peer/one": "Localized summary" } });
    const items = [...screen.getByTestId("drawer-similar").querySelectorAll("li > button:first-child")];
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain("peer/one");
    expect(items[0].textContent).toContain("Localized summary");
    expect(items[0].textContent).toMatch(/\d+% similar/);
    expect(items[0].textContent).toContain("1.2k");
    expect(items[1].textContent).toContain("Terminal agent for code review");
    expect(screen.getByTestId("drawer-similar").textContent).not.toContain("far/paint");
    fireEvent.click(items[0]);
    expect(onOpenRepo).toHaveBeenCalledExactlyOnceWith(repos["peer/one"]);
  });

  it("drops matches under 20%, but keeps the best one with a note when none passes", () => {
    const words = (prefix: string, count = 7) =>
      Array.from({ length: count }, (_, i) => `${prefix}${i}`);
    const bare = (name: string, topics: string[]) => makeRepo(name, { description: "", topics });
    const base = bare("acme/base", [...words("shared", 2), ...words("alpha")]);
    const weak = bare("far/weak", [...words("shared", 2), ...words("beta")]);
    const weaker = bare("far/weaker", [...words("shared", 2), ...words("gamma", 9)]);
    const strong = bare("near/strong", base.topics);
    // Unrelated repos, so that sharing a topic means something.
    const crowd = [..."abcdefghij"].map((c) => bare(`crowd/${c}`, words(`filler${c}`, 6)));
    const names = () =>
      [...screen.getByTestId("drawer-similar").querySelectorAll("li")].map((li) => li.dataset.repo);
    const byName = (list: Repo[]) => Object.fromEntries([...list, ...crowd].map((r) => [r.fullName, r]));

    const { rerender } = renderSettled({ repo: base, repos: byName([base, weak, weaker]) });
    expect(names()).toEqual(["far/weak"]);
    expect(screen.getByTestId("drawer-similar").textContent).toContain("Loosely related");
    rerender(drawer({ repo: base, repos: byName([base, weak, weaker, strong]) }));
    expect(names()).toEqual(["near/strong"]);
    expect(screen.getByTestId("drawer-similar").textContent).not.toContain("Loosely related");
  });

  it("compares this repo with a similar one, and Escape closes only the comparison", () => {
    const onClose = vi.fn();
    renderSettled({ repos, onClose });
    fireEvent.click(screen.getByRole("button", { name: "Compare acme/reviewer with peer/one side by side" }));
    const dialog = screen.getByTestId("library-compare-dialog");
    const columns = within(dialog).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(columns).toEqual(["acme/reviewer", "peer/one"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("library-compare-dialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("walks back through similar tools, and forgets the way after any other move", () => {
    const onOpenRepo = vi.fn();
    const { rerender } = renderSettled({ repos, onOpenRepo });
    const settle = (repo: Repo) => {
      rerender(drawer({ repos, onOpenRepo, repo }));
      act(() => void vi.advanceTimersByTime(500));
    };
    const open = (name: string) =>
      fireEvent.click(
        screen.getByTestId("drawer-similar").querySelector(`[data-repo="${name}"] > button`)!,
      );
    expect(screen.queryByTestId("drawer-back")).toBeNull();
    open("peer/one");
    settle(repos["peer/one"]);
    expect(screen.getByTestId("drawer-back").textContent).toBe("Back to reviewer");
    open("peer/two");
    settle(repos["peer/two"]);
    fireEvent.click(screen.getByRole("button", { name: "Back to one" }));
    expect(onOpenRepo).toHaveBeenLastCalledWith(repos["peer/one"]);
    settle(repos["peer/one"]);
    expect(screen.getByTestId("drawer-back").textContent).toBe("Back to reviewer");
    settle(repos["peer/three"]);
    settle(repos["peer/one"]);
    expect(screen.queryByTestId("drawer-back")).toBeNull();
  });

  it("links to GitHub when the drawer cannot switch repos", () => {
    renderSettled({ repos });
    const [first] = within(screen.getByTestId("drawer-similar")).getAllByRole("link");
    expect(first.getAttribute("href")).toBe("https://github.com/peer/one");
    expect(first.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("stays hidden without known repos or without a match, and never shows stale results", () => {
    const { rerender } = renderSettled({});
    expect(screen.queryByTestId("drawer-similar")).toBeNull();
    rerender(drawer({ repos }));
    act(() => void vi.advanceTimersByTime(500));
    expect(screen.getByTestId("drawer-similar")).toBeTruthy();
    rerender(drawer({ repos, repo: repos["far/paint"] }));
    expect(screen.queryByTestId("drawer-similar")).toBeNull();
    act(() => void vi.advanceTimersByTime(500));
    expect(screen.queryByTestId("drawer-similar")).toBeNull();
  });

  it("returns focus to the originating row after visiting a repo outside the list", () => {
    const scene = (repo: Repo | null) => (
      <>
        <ul>
          {["acme/first", target.fullName].map((name) => (
            <li key={name} data-testid="repo-row" data-repo={name}>
              <button type="button" data-row-open>
                {name}
              </button>
            </li>
          ))}
        </ul>
        {drawer({ repo, repos })}
      </>
    );
    const { rerender } = render(scene(null));
    rerender(scene(target));
    rerender(scene(repos["peer/one"]));
    rerender(scene(null));
    expect(document.activeElement?.textContent).toBe(target.fullName);
  });
});
