// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SUPPORTED_LOCALES,
  type AsterismState,
  type Decision,
  type DecisionKind,
  type Repo,
  type SupportedLocale,
  type TriageBrief,
} from "@asterism/core";
import { ExploreView } from "../src/views/ExploreView";
import type { ExploreViewProps, UnifiedRow } from "../src/views/explore/types";
import { ZEN_BATCH_SIZE } from "../src/views/explore/ZenTriageModal";

const onDecide = vi.fn();
const llm = { enabled: true, chat: vi.fn(), complete: vi.fn() };

beforeEach(() => {
  onDecide.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const toRow = (fullName: string): UnifiedRow => {
  const repo: Repo = {
    fullName,
    description: `About ${fullName}`,
    language: "Go",
    stars: 1234,
    topics: ["cli"],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
  };
  return {
    repoFullName: fullName,
    repo,
    summary: null,
    hasBrief: false,
    kind: "consensus",
    starredBy: [{ login: "ada", starredAt: "2026-12-01T00:00:00Z" }],
    emphasis: "normal",
  };
};

interface HarnessProps {
  names?: string[];
  locale?: SupportedLocale;
  briefs?: Record<string, TriageBrief>;
}

/** Explore over a small store that decides and undoes like the real one. */
function Harness({ names = ["a/one", "a/two", "a/three"], locale = "en", briefs }: HarnessProps) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const stack = useRef<string[]>([]);
  const state = {
    config: { mode: "demo", me: "me", tastemakers: [{ login: "ada", note: "", weight: 1 }] },
    decisions,
    events: [
      { login: "ada", repo: "a/one", starredAt: "2026-12-01T00:00:00Z" },
      { login: "bob", repo: "a/one", starredAt: "2026-12-02T00:00:00Z" },
      { login: "me", repo: "a/one", starredAt: "2026-12-03T00:00:00Z" },
    ],
    briefsByLang: { [locale]: briefs ?? {} },
  } as unknown as AsterismState;
  const props: ExploreViewProps = {
    state,
    locale,
    llmEnabled: true,
    summarizing: { active: false, done: 0, total: 0 },
    refreshingTrending: false,
    onDecide: (repo: string, decision: DecisionKind, reason?: string) => {
      onDecide(...(reason === undefined ? [repo, decision] : [repo, decision, reason]));
      stack.current.push(repo);
      setDecisions((prev) => ({
        ...prev,
        [repo]: { repo, decision, decidedAt: new Date().toISOString() },
      }));
    },
    onUndoLast: () => {
      const repo = stack.current.pop();
      if (!repo) return false;
      setDecisions(({ [repo]: _undone, ...rest }) => rest);
      return Promise.resolve(repo);
    },
    onOpenDrawer: () => {},
    onSummarizeVisible: () => {},
    onRefreshTrending: () => {},
    onGoSettings: () => {},
    onSync: () => {},
    drawerOpen: false,
    workspace: {
      activeRows: names.filter((name) => !decisions[name]).map(toRow),
      counts: { consensus: names.length, gems: 0, forYou: 0, trending: 0, trendingTailored: 0 },
      myRepos: new Set(),
      keptRepos: new Set(),
      affinities: [],
    },
    settings: { sinceDays: null, windowDays: 14, minTastemakers: 2, maxGemStars: 1000 },
    subTab: "consensus",
    trendingScope: "global",
    onSubTabChange: () => {},
    onTrendingScopeChange: () => {},
    onSettingsChange: () => {},
  };
  return <ExploreView {...props} llm={llm as never} />;
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
const card = () => screen.getByTestId("zen-card").dataset.repo;
const count = () => screen.getByTestId("zen-count").textContent;

async function openZen(props: HarnessProps = {}) {
  const view = render(<Harness {...props} />);
  press("f");
  await screen.findByTestId("zen-triage");
  return view;
}

describe("Zen Focus Triage", () => {
  it("opens with F and with the header button, on the first repo of the list", async () => {
    await openZen();
    expect(card()).toBe("a/one");
    expect(count()).toBe("1 / 3");
    press("Escape");
    fireEvent.click(screen.getByTestId("open-zen-triage"));
    expect(await screen.findByTestId("zen-triage")).toBeTruthy();
  });

  it("ignores F in a text field, with a modifier, and in an empty list", () => {
    const { container, unmount } = render(<Harness />);
    fireEvent.keyDown(container.querySelector("input")!, { key: "f" });
    press("f", { ctrlKey: true });
    expect(screen.queryByTestId("zen-triage")).toBeNull();
    unmount();

    render(<Harness names={[]} />);
    press("f");
    expect(screen.queryByTestId("zen-triage")).toBeNull();
    expect(screen.getByTestId<HTMLButtonElement>("open-zen-triage").disabled).toBe(true);
  });

  it("keeps with S and moves on, exactly once per key press", async () => {
    await openZen();
    press("s");
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/one", "keep");
    expect(card()).toBe("a/two");
    expect(count()).toBe("2 / 3");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("1");

    press("s", { repeat: true });
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it("skips with X and with the button", async () => {
    await openZen();
    press("x");
    expect(onDecide).toHaveBeenLastCalledWith("a/one", "skip");
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onDecide).toHaveBeenLastCalledWith("a/two", "skip");
    expect(card()).toBe("a/three");
  });

  it("leafs with the arrows and J / K, stops at both ends and comes back to deferred cards", async () => {
    await openZen();
    press("ArrowLeft");
    expect(card()).toBe("a/one");
    press("ArrowRight");
    press("j");
    press("j");
    expect(card()).toBe("a/three");
    expect(onDecide).not.toHaveBeenCalled();
    press("k");
    expect(card()).toBe("a/two");
    press("j");
    press("s");
    expect(card()).toBe("a/one");
  });

  it("takes decisions back with Z, one by one, but none from before it was opened", async () => {
    render(<Harness />);
    press("s");
    press("f");
    await screen.findByTestId("zen-triage");
    expect(card()).toBe("a/two");
    press("x");
    expect(card()).toBe("a/three");
    press("z");
    await waitFor(() => expect(card()).toBe("a/two"));
    expect(screen.getByTestId("zen-handled").textContent).toBe("0 done");
    press("z");
    press("Escape");
    expect(screen.getAllByTestId("repo-row").map((row) => row.dataset.repo)).toEqual([
      "a/two",
      "a/three",
    ]);
  });

  it("ends on Inbox Zero with both totals, and Z still leads back", async () => {
    await openZen();
    press("s");
    press("x");
    press("s");
    const complete = screen.getByTestId("zen-complete");
    expect(within(complete).getByRole("heading").textContent).toBe("All caught up");
    expect(screen.getByTestId("zen-kept").textContent).toBe("2");
    expect(screen.getByTestId("zen-skipped").textContent).toBe("1");
    expect(document.activeElement?.textContent).toBe("Back to Explore");

    press("z");
    expect(card()).toBe("a/three");
    press("s");
    fireEvent.click(screen.getByRole("button", { name: "Back to Explore" }));
    expect(screen.queryByTestId("zen-triage")).toBeNull();
  });

  it("splits a long list into batches and never claims it is finished too early", async () => {
    const names = Array.from({ length: ZEN_BATCH_SIZE + 2 }, (_, i) => `a/r${i}`);
    await openZen({ names });
    expect(count()).toBe(`1 / ${ZEN_BATCH_SIZE}`);
    for (let i = 0; i < ZEN_BATCH_SIZE; i += 1) press("x");
    expect(screen.queryByText("All caught up")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue with 2" }));
    expect(count()).toBe("1 / 2");
    expect(card()).toBe(`a/r${ZEN_BATCH_SIZE}`);
  });

  it("closes with Esc and gives the focus back to the control that opened it", async () => {
    render(<Harness />);
    const trigger = screen.getByTestId("open-zen-triage");
    trigger.focus();
    press("f");
    const dialog = await screen.findByTestId("zen-triage");
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    press("Escape");
    expect(screen.queryByTestId("zen-triage")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("writes a note with N: letters stay text, Esc returns to the card, S stores it", async () => {
    await openZen();
    press("n");
    const note = screen.getByRole("textbox", { name: "Personal note" });
    expect(document.activeElement).toBe(note);
    fireEvent.change(note, { target: { value: " try it " } });
    press("s");
    press("x");
    expect(onDecide).not.toHaveBeenCalled();

    press("Escape");
    expect(screen.getByTestId("zen-triage")).toBe(document.activeElement);
    press("s");
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/one", "keep", "try it");
  });

  it("keeps an unsaved note when the dialog is closed and opened again", async () => {
    await openZen();
    press("n");
    fireEvent.change(screen.getByRole("textbox", { name: "Personal note" }), {
      target: { value: "later" },
    });
    press("Escape");
    press("Escape");
    expect(screen.queryByTestId("zen-triage")).toBeNull();
    press("f");
    await screen.findByTestId("zen-triage");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Personal note" }).value).toBe(
      "later",
    );
  });

  it("opens GitHub with O and links the title", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await openZen();
    press("o");
    expect(open).toHaveBeenCalledExactlyOnceWith(
      "https://github.com/a/one",
      "_blank",
      "noopener,noreferrer",
    );
    const link = within(screen.getByTestId("zen-card")).getByRole("link");
    expect(link.getAttribute("href")).toBe("https://github.com/a/one");
  });

  it("shows a stored brief typeset, a local one otherwise, and never asks the model", async () => {
    const brief = {
      repo: "a/one",
      oneLiner: "Runs `make` with **zero** setup",
      whyTrending: "A launch post",
      highlights: [],
      mode: "agent",
    } as unknown as TriageBrief;
    await openZen({ briefs: { "a/one": brief } });
    const section = screen.getByTestId("zen-brief");
    expect(section.querySelector("code.editorial-inline-code")?.textContent).toBe("make");
    expect(section.querySelector("strong")?.textContent).toBe("zero");
    expect(section.textContent).toContain("Written by AI");
    expect(screen.getByTestId("zen-why").textContent).toContain("A launch post");

    press("ArrowRight");
    expect(screen.getByTestId("zen-brief").textContent).toContain("About a/two");
    expect(screen.getByTestId("zen-brief").textContent).toContain("Compiled locally");
    await act(async () => {});
    expect(llm.chat).not.toHaveBeenCalled();
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it("names every curator with a date, without the reader", async () => {
    await openZen();
    const people = within(screen.getByTestId("zen-resonance")).getAllByRole("listitem");
    const logins = people.map((item) => item.querySelector(".truncate")?.textContent);
    expect(logins).toEqual(["@bob", "@ada"]);
    for (const person of people) {
      expect(person.querySelector("[data-avatar]")).toBeTruthy();
      expect(person.querySelector("time")?.getAttribute("datetime")).toMatch(/^2026-12-0[12]T/);
    }
  });

  it("is translated into all five locales, with keycaps outside of the button text", async () => {
    const titles = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      const { unmount } = await openZen({ locale });
      const dialog = screen.getByTestId("zen-triage");
      titles.add(dialog.getAttribute("aria-label")!);
      for (const key of dialog.querySelectorAll("kbd")) {
        expect(key.textContent).toBe("");
        expect(key.dataset.key).toBeTruthy();
      }
      unmount();
    }
    expect(SUPPORTED_LOCALES).toHaveLength(5);
    expect(titles.size).toBe(5);
  });
});
