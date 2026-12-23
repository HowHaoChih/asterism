// @vitest-environment happy-dom
/** The keyboard flow of the Library list and the People roster, in the real app shell. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AsterismState, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ state: null as unknown }));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => shell.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: async () => ({ status: 401, headers: {}, text: "{}" }) },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
// The views load on demand; these tests are about what happens once they are there.
await preloadLazyViews();

const COUNT = 45;
const name = (i: number) => `acme/r${String(i).padStart(2, "0")}`;

function shellState(): AsterismState {
  const base = createDemoState();
  const repos = Array.from({ length: COUNT }, (_, i): Repo => ({
    fullName: name(i),
    description: `Tool ${i}`,
    language: "Rust",
    stars: 1000 - i,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${name(i)}`,
  }));
  return {
    ...base,
    repos: { ...base.repos, ...Object.fromEntries(repos.map((r) => [r.fullName, r])) },
    // Without the user's own stars the library holds the saved repositories only.
    events: base.events.filter((event) => event.login !== base.config.me),
    decisions: Object.fromEntries(
      repos.map((r, i) => [
        r.fullName,
        {
          repo: r.fullName,
          decision: "keep" as const,
          decidedAt: new Date(Date.UTC(2026, 11, 20) - i * 60_000).toISOString(),
        },
      ]),
    ),
    starCollections: [
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: [] },
    ],
    repoUsageStatus: {},
  };
}

const press = (key: string, init: KeyboardEventInit = {}, target?: Element) =>
  fireEvent.keyDown(target ?? document.activeElement ?? document.body, { key, ...init });
const rows = () => Array.from(document.querySelectorAll<HTMLElement>("li[data-repo]"));
const current = () => {
  const marked = document.querySelectorAll<HTMLElement>("main .row-selected");
  expect(marked).toHaveLength(1);
  return marked[0];
};
const currentRepo = () => current().dataset.repo;
const status = () => screen.getByTestId("library-keyboard-status").textContent;
const scroll = vi.fn();
const open = vi.fn();

async function openView(view: "library" | "people") {
  const { rerender } = render(<App />);
  await screen.findByTestId(`nav-${view}`, {}, { timeout: 10_000 });
  rerender(<App />);
  fireEvent.click(screen.getByTestId(`nav-${view}`));
  scroll.mockClear();
}

beforeEach(() => {
  localStorage.clear();
  shell.state = shellState();
  open.mockReset();
  vi.stubGlobal("open", open);
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(scroll);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Library list keys", () => {
  it("moves one current row with J / K and the arrows, and scrolls without animation", async () => {
    await openView("library");
    expect(currentRepo()).toBe(name(0));
    press("k");
    expect(currentRepo()).toBe(name(0));
    press("j");
    press("ArrowDown");
    expect(currentRepo()).toBe(name(2));
    expect(current().getAttribute("aria-current")).toBe("true");
    expect(status()).toContain(name(2));
    press("ArrowUp");
    press("k");
    expect(currentRepo()).toBe(name(0));
    expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", behavior: "instant" });
  });

  it("mounts the next page when J walks past the last row", async () => {
    await openView("library");
    expect(rows()).toHaveLength(40);
    for (let i = 0; i < COUNT + 3; i += 1) press("j", { repeat: i > 0 });
    expect(rows()).toHaveLength(COUNT);
    expect(currentRepo()).toBe(name(COUNT - 1));
  });

  it("ignores a resting cursor until it really moves", async () => {
    await openView("library");
    const list = rows()[0].parentElement!;
    fireEvent.mouseMove(rows()[3], { clientX: 400, clientY: 300 });
    press("j");
    expect(list.dataset.input).toBe("keyboard");
    fireEvent.mouseMove(rows()[4], { clientX: 400, clientY: 300 });
    expect(list.dataset.input).toBe("keyboard");
    fireEvent.mouseMove(rows()[4], { clientX: 401, clientY: 300 });
    expect(list.dataset.input).toBeUndefined();
  });

  it("leaves chords, fields, dialogs and popovers alone", async () => {
    await openView("library");
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      press("j", init);
    }
    press("j", {}, screen.getByRole("searchbox"));
    press("j", {}, screen.getByTestId("library-sort"));
    expect(currentRepo()).toBe(name(0));

    const menu = within(rows()[0]).getByRole("button", { name: `${name(0)} 的更多動作` });
    fireEvent.click(menu);
    press("j", {}, document.body);
    expect(currentRepo()).toBe(name(0));
    press("Escape", {}, menu);

    press("?");
    press("j", {}, document.body);
    expect(currentRepo()).toBe(name(0));
    press("Escape");
    press("j", {}, document.body);
    expect(currentRepo()).toBe(name(1));
  });

  it("sets the stage with 1 to 4 and announces it", async () => {
    await openView("library");
    press("j");
    for (const [key, label] of [
      ["2", "想試用"],
      ["3", "使用中"],
      ["4", "參考備查"],
    ]) {
      press(key);
      expect(within(current()).getByTestId("library-row-stage").textContent).toBe(label);
      expect(status()).toBe(`已將 ${name(1)} 改為「${label}」`);
    }
    press("1");
    expect(within(current()).queryByTestId("library-row-stage")).toBeNull();
    expect(currentRepo()).toBe(name(1));
  });

  it("hands over to the next row when the stage takes a row out of the list", async () => {
    await openView("library");
    fireEvent.click(screen.getByTestId("library-list-inbox"));
    press("j", {}, document.body);
    press("3", {}, document.body);
    expect(rows().map((row) => row.dataset.repo)).not.toContain(name(1));
    expect(currentRepo()).toBe(name(2));
    press("j", {}, document.body);
    expect(currentRepo()).toBe(name(3));
  });

  it("opens the lists with L and the note with N, both ready for typing", async () => {
    await openView("library");
    press("j");
    press("l");
    const checkbox = within(current()).getByRole("checkbox", { name: "Weekend" });
    expect(document.activeElement).toBe(checkbox);
    fireEvent.click(checkbox);
    press("Escape");
    expect(document.querySelector("[data-popover]")).toBeNull();

    press("n");
    const field = document.activeElement as HTMLInputElement;
    expect(current().contains(field)).toBe(true);
    fireEvent.change(field, { target: { value: "try it" } });
    // Letters typed into the note are text, not shortcuts.
    press("j");
    fireEvent.submit(field.form!);
    expect(currentRepo()).toBe(name(1));
    within(current()).getByText("try it");
    expect(document.activeElement).toBe(rows()[0].parentElement);
    press("j");
    expect(currentRepo()).toBe(name(2));
  });

  it("selects with V and Space, and Escape clears the selection", async () => {
    await openView("library");
    press("v");
    press("j");
    press(" ");
    expect(rows().filter((row) => row.dataset.selected === "true")).toHaveLength(2);
    expect(status()).toBe("已選 2 個");
    press("v");
    expect(status()).toBe("已選 1 個");
    press("Escape");
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("opens GitHub with O and the drawer with Enter, once per press", async () => {
    await openView("library");
    press("j");
    press("o");
    press("o", { repeat: true });
    expect(open.mock.calls).toEqual([
      [`https://github.com/${name(1)}`, "_blank", "noopener,noreferrer"],
    ]);
    // Enter on a control keeps its own meaning.
    press("Enter", {}, screen.getByTestId("library-list-inbox"));
    expect(screen.queryByRole("dialog")).toBeNull();
    press("Enter", {}, document.body);
    expect(screen.getByRole("dialog").textContent).toContain("r01");
    await act(async () => {});
  });

  it("focuses the search with / and returns to the list with Escape", async () => {
    await openView("library");
    const field = screen.getByRole<HTMLInputElement>("searchbox");
    press("/", {}, document.body);
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "r07" } });
    // An input method takes the first Escape for itself.
    press("Escape", { isComposing: true });
    expect(field.value).toBe("r07");
    press("Escape");
    expect(field.value).toBe("");
    expect(document.activeElement).toBe(rows()[0].parentElement);
    press("j");
    expect(currentRepo()).toBe(name(1));
  });

  it("follows a click and starts at the top of another list", async () => {
    await openView("library");
    fireEvent.click(rows()[4]);
    expect(currentRepo()).toBe(name(4));
    fireEvent.change(screen.getByTestId("library-sort"), { target: { value: "name" } });
    expect(current()).toBe(rows()[0]);
  });
});

describe("People roster keys", () => {
  const people = () => Array.from(document.querySelectorAll<HTMLElement>("tr[data-login]"));

  it("moves with J / K and the arrows and opens the profile with O", async () => {
    await openView("people");
    expect(current()).toBe(people()[0]);
    press("j");
    press("ArrowDown");
    press("k");
    expect(current()).toBe(people()[1]);
    expect(people()[1].parentElement!.dataset.input).toBe("keyboard");
    expect(scroll).toHaveBeenLastCalledWith({ block: "nearest", behavior: "instant" });
    const { login } = people()[1].dataset;
    expect(screen.getByTestId("people-keyboard-status").textContent).toContain(`@${login}`);
    press("o");
    expect(open.mock.calls).toEqual([
      [`https://github.com/${login}`, "_blank", "noopener,noreferrer"],
    ]);
  });

  it("opens the add popover with A, which then owns the keyboard", async () => {
    await openView("people");
    press("a");
    const popover = screen.getByTestId("people-add-popover");
    expect(popover.contains(document.activeElement)).toBe(true);
    press("j");
    press("j", {}, document.body);
    expect(current()).toBe(people()[0]);
  });

  it("is silent on the other tabs", async () => {
    await openView("people");
    fireEvent.click(screen.getAllByRole("tab")[1]);
    for (const key of ["j", "o", "a"]) press(key, {}, document.body);
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByTestId("people-add-popover")).toBeNull();
  });
});

describe("shortcut sheet", () => {
  const keycaps = (title: string) =>
    Array.from(
      within(screen.getByRole("dialog")).getByRole("region", { name: title }).querySelectorAll("kbd"),
      (kbd) => kbd.textContent,
    );

  it("lists the keys of the open view only", async () => {
    await openView("library");
    press("?");
    expect(keycaps("我的清單")).toEqual(["J", "K", "1–4", "L", "N", "V", "Space", "Enter", "O", "/"]);
    expect(within(screen.getByRole("dialog")).queryByRole("region", { name: "人物" })).toBeNull();
    press("Escape");
    fireEvent.click(screen.getByTestId("nav-people"));
    press("?");
    expect(within(screen.getByRole("dialog")).queryByRole("region", { name: "我的清單" })).toBeNull();
  });
});
