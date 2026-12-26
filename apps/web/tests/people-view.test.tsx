// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { PeopleView, type PeopleViewProps } from "../src/views/PeopleView";
import { usePeopleViewSlice } from "../src/views/viewSlices";
import { downloadTextFile } from "../src/lib/download";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));

const download = vi.mocked(downloadTextFile);
const noop = () => undefined;

function liveState(patch: Partial<AsterismState["config"]> = {}): AsterismState {
  const base = createDemoState();
  return { ...base, config: { ...base.config, mode: "live", me: "me", ...patch } };
}

/** Feeds the view through the same slice hook as the app. */
function PeopleHarness({ state, ...props }: { state: AsterismState } & Omit<PeopleViewProps, "slice">) {
  return <PeopleView slice={usePeopleViewSlice(state)} {...props} />;
}

function renderPeople(
  state = liveState(),
  props: Partial<PeopleViewProps> = {},
  locale: SupportedLocale = "en",
) {
  return render(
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
}

const openTab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));

beforeEach(() => download.mockReset());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("People page frame", () => {
  it("uses the shared chrome as the first element, with stable tab labels", () => {
    const { container } = renderPeople();
    const chrome = container.querySelector("header.page-chrome")!;
    expect(chrome.parentElement!.firstElementChild).toBe(chrome);
    expect(chrome.querySelector(".page-shell > .page-header-row > h1.heading-page")).not.toBeNull();
    expect(chrome.querySelector(".page-shell > .page-tabs-row > [role=tablist]")).not.toBeNull();
    const labels = [...chrome.querySelectorAll<HTMLElement>("[role=tab] > .no-shift-label")];
    expect(labels).toHaveLength(3);
    for (const label of labels) expect(label.dataset.label).toBe(label.textContent);
  });
});

describe("People avatars", () => {
  it("shows the hydrated picture, name and bio of a followed person", () => {
    renderPeople(
      liveState({
        tastemakers: [
          {
            login: "ada",
            note: "compilers",
            weight: 1,
            displayName: "Ada L.",
            bio: "Writes engines",
            avatarUrl: "https://avatars.githubusercontent.com/u/1",
          },
          { login: "bob", note: "", weight: 1, displayName: "Bob" },
        ],
      }),
    );
    const [, ada, bob] = within(screen.getByRole("table")).getAllByRole("row");
    const avatar = ada.querySelector<HTMLElement>("[data-avatar=ada]")!;
    expect(avatar.style.width).toBe("32px");
    expect(avatar.querySelector("img")!.getAttribute("src")).toBe(
      "https://avatars.githubusercontent.com/u/1",
    );
    expect(within(ada).getByText("Ada L.")).toBeTruthy();
    expect(within(ada).getByText("compilers · Writes engines").className).toContain("truncate");
    // A long login is cut off in the column; the title shows it in full.
    expect(within(ada).getByText("@ada").title).toBe("@ada");
    expect(within(bob).getByText("@bob").title).toBe("@bob");
    // Without metadata: GitHub's public picture, and no name that repeats the login.
    expect(bob.querySelector("img")!.getAttribute("src")).toContain("https://github.com/bob.png");
    expect(within(bob).queryByText("Bob")).toBeNull();
  });

  it("gives every Discover card a 36px avatar", () => {
    const state = liveState();
    const { container } = renderPeople(state);
    openTab(/Discover/);
    const cards = [...container.querySelectorAll("article")];
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      expect(card.querySelector<HTMLElement>("[data-avatar]")!.style.width).toBe("36px");
    }
  });
});

describe("Following roster", () => {
  const star = (login: string, repo: string) => ({
    login,
    repo,
    starredAt: "2026-12-01T00:00:00Z",
    starsWhenSeen: null,
  });
  const roster = (weight = 1) => ({
    ...liveState({
      tastemakers: [
        { login: "ada", note: "", weight },
        { login: "bob", note: "", weight: 1 },
      ],
    }),
    events: [star("ada", "x/1"), star("ada", "x/2"), star("bob", "x/1")],
    decisions: { "x/1": { repo: "x/1", decision: "keep" as const, decidedAt: "2026-12-02T00:00:00Z" } },
  });

  it("adds a person from a popover, and keeps the input when the login is refused", () => {
    const onAddTastemaker = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    renderPeople(roster(), { onAddTastemaker });
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByTestId("people-add"));
    const popover = within(screen.getByTestId("people-add-popover"));
    const [login, note] = popover.getAllByRole<HTMLInputElement>("textbox");
    expect(document.activeElement).toBe(login);
    fireEvent.change(login, { target: { value: "cat" } });
    fireEvent.change(note, { target: { value: "parsers" } });
    fireEvent.submit(login.form!);
    expect(login.value).toBe("cat");
    fireEvent.submit(login.form!);
    expect(onAddTastemaker).toHaveBeenLastCalledWith("cat", "parsers", 1);
    expect(screen.queryByTestId("people-add-popover")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("people-add"));
  });

  it("closes the popover on Escape without reaching the global shortcuts", () => {
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    renderPeople(roster());
    fireEvent.click(screen.getByTestId("people-add"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    window.removeEventListener("keydown", onWindowKey);
    expect(screen.queryByTestId("people-add-popover")).toBeNull();
    expect(onWindowKey).not.toHaveBeenCalled();
  });

  it("layers consensus over signals and writes small samples out", () => {
    renderPeople(roster());
    const [, ada, bob] = within(screen.getByRole("table")).getAllByRole("row");
    const bar = within(ada).getByTestId("signal-bar");
    expect(bar.style.width).toBe("100%");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("50%");
    expect(within(bob).getByTestId("signal-bar").style.width).toBe("50%");
    expect(within(ada).getByTestId("keep-sample").textContent).toBe("1/1");
    expect(ada.textContent).not.toMatch(/100%(?! keep rate)/);
  });

  it("sets the weight with one click and shows values between the ticks", () => {
    const onUpdateWeight = vi.fn();
    renderPeople(roster(1.3), { onUpdateWeight });
    const ada = screen.getByRole("radiogroup", { name: /@ada.*1\.3/ });
    const ticks = within(ada).getAllByRole<HTMLInputElement>("radio");
    expect(ticks).toHaveLength(4);
    expect(ticks.some((tick) => tick.checked)).toBe(false);
    expect(ada.textContent).toBe("1.3");
    fireEvent.click(ticks[2]);
    expect(onUpdateWeight).toHaveBeenCalledWith("ada", 1.5);
    const bob = screen.getByRole("radiogroup", { name: /@bob/ });
    expect(bob.textContent).toBe("");
    expect(within(bob).getAllByRole<HTMLInputElement>("radio")[1].checked).toBe(true);
  });
});

describe("Discover cards", () => {
  const suggestion = (login: string, shared: string[], costar: number) => ({
    login,
    followed: false,
    costar,
    vouched: 1,
    overlap: 0,
    recent: 0,
    score: costar,
    shared,
    vouchedBy: ["ada"],
    bio: `Bio of ${login}`,
  });
  const state = () => ({
    ...liveState(),
    suggestions: [suggestion("ann", ["x/one", "x/two"], 5), suggestion("ben", [], 0)],
  });

  it("opens with the shared repositories by name and features the first person", () => {
    const { container } = renderPeople(state());
    openTab(/Discover/);
    const [ann, ben] = container.querySelectorAll<HTMLElement>("article");
    expect(ann.textContent).toContain("You both starred one, two, and 3 more");
    expect(ann.textContent).not.toContain("co-starred");
    expect(within(ann).getByText("one").getAttribute("href")).toBe("https://github.com/x/one");
    expect(ann.className).toContain("md:col-span-2");
    expect(ann.textContent).toContain("Bio of ann");
    expect(ben.className).not.toContain("md:col-span-2");
    expect(ben.textContent).toContain("Followed by 1");
  });

  it("names the person on the dismiss button", () => {
    const onDismissSuggestion = vi.fn();
    renderPeople(state(), { onDismissSuggestion });
    openTab(/Discover/);
    fireEvent.click(screen.getByRole("button", { name: "Ignore @ann" }));
    expect(onDismissSuggestion).toHaveBeenCalledWith("ann");
  });
});

describe("Taste observatory", () => {
  it("mounts the star chart above the timeline and the rules", () => {
    const { container } = renderPeople();
    openTab(/Taste/);
    const chart = container.querySelector(".cg-root")!;
    const timeline = container.querySelector(".tt-root")!;
    const rules = screen.getByRole("heading", { name: "Taste Memory" });
    expect(chart.querySelectorAll("[data-login]").length).toBeGreaterThan(1);
    expect(chart.compareDocumentPosition(timeline)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(timeline.compareDocumentPosition(rules)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("opens chart repositories in the app when it can, and on GitHub otherwise", () => {
    const onOpenRepo = vi.fn();
    const { container, unmount } = renderPeople(liveState(), { onOpenRepo });
    openTab(/Taste/);
    fireEvent.click(container.querySelector("[data-login]")!);
    const repo = container.querySelector<HTMLElement>("button.cg-repo")!;
    fireEvent.click(repo);
    expect(onOpenRepo).toHaveBeenCalledWith(repo.title);
    unmount();

    const second = renderPeople();
    openTab(/Taste/);
    fireEvent.click(second.container.querySelector("[data-login]")!);
    expect(second.container.querySelector("a.cg-repo")!.getAttribute("href")).toMatch(
      /^https:\/\/github\.com\//,
    );
  });

  it("guides the user when there is no data yet", () => {
    const state = { ...liveState({ tastemakers: [] }), events: [], decisions: {} };
    renderPeople(state);
    openTab(/Taste/);
    expect(screen.getByTestId("taste-map-empty")).toBeTruthy();
    expect(screen.getByTestId("constellation-empty")).toBeTruthy();
    expect(screen.getByTestId("taste-timeline-empty")).toBeTruthy();
  });
});

describe("Curator list export", () => {
  const tastemakers = [
    { login: "ada", note: "engines", weight: 1.3 },
    { login: "bob", note: "", weight: 1 },
  ];
  const openMenu = () => fireEvent.click(screen.getByTestId("people-export"));

  it("downloads an OPML 2.0 file and confirms it, then clears the message", async () => {
    vi.useFakeTimers();
    renderPeople(liveState({ tastemakers }));
    openMenu();
    await act(async () => fireEvent.click(screen.getByTestId("people-export-opml")));
    const file = download.mock.calls[0][0];
    expect(file.filename).toMatch(/^asterism-tastemakers-\d{4}-\d\d-\d\d\.opml$/);
    expect(file.content).toContain('<opml version="2.0">');
    expect(file.content).toContain("https://github.com/ada.atom");
    expect(screen.getByRole("status").textContent).toBe("OPML exported");
    expect(screen.queryByRole("menu")).toBeNull();
    act(() => void vi.advanceTimersByTime(4000));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("downloads a Starter Pack that holds only people, without credentials", async () => {
    const token = `ghp_${"a".repeat(36)}`;
    renderPeople(
      liveState({ tastemakers: [{ ...tastemakers[0], note: `engines ${token}` }, tastemakers[1]] }),
    );
    openMenu();
    await act(async () => fireEvent.click(screen.getByTestId("people-export-pack")));
    const file = download.mock.calls[0][0];
    expect(file.content).not.toContain(token);
    const pack = JSON.parse(file.content);
    expect(Object.keys(pack).sort()).toEqual(["description", "id", "tastemakers", "title"]);
    expect(pack.tastemakers).toEqual([
      { login: "ada", weight: 1.3, note: "engines [redacted]" },
      { login: "bob", weight: 1, note: "" },
    ]);
  });

  it("copies the pack, and reports a refused clipboard", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderPeople(liveState({ tastemakers }));
    for (const message of ["Starter Pack copied", "Export failed"]) {
      openMenu();
      await act(async () => fireEvent.click(screen.getByTestId("people-export-copy")));
      expect(screen.getByRole("status").textContent).toBe(message);
    }
    expect(JSON.parse(writeText.mock.calls[0][0]).tastemakers).toHaveLength(2);
    expect(download).not.toHaveBeenCalled();
  });

  it("works from the keyboard without leaking keys to the global shortcuts", () => {
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    renderPeople(liveState({ tastemakers }));
    openMenu();
    const items = screen.getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(items[3], { key: "s" });
    fireEvent.keyDown(items[3], { key: "Escape" });
    window.removeEventListener("keydown", onWindowKey);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("people-export"));
    expect(onWindowKey).not.toHaveBeenCalled();
  });

  it("still imports with nobody to export, and is absent on the other tabs", () => {
    renderPeople(liveState({ tastemakers: [] }));
    openMenu();
    const items = screen.getAllByRole<HTMLButtonElement>("menuitem");
    expect(items.map((item) => item.disabled)).toEqual([true, true, true, false]);
    // The arrow keys and the first focus skip what cannot be used.
    expect(document.activeElement).toBe(screen.getByTestId("open-follow-pack"));
    fireEvent.keyDown(items[3]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(items[3]!, { key: "Escape" });
    openTab(/Taste/);
    expect(screen.queryByTestId("people-export")).toBeNull();
  });
});
