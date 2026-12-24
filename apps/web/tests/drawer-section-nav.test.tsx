// @vitest-environment happy-dom
/** The structure of the drawer: its section index, the groups, and the header all sections share. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { Repo, SupportedLocale, TriageBrief } from "@asterism/core";
import { DRAWER_NAV_COPY } from "../src/components/DrawerSectionNav";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { preloadLazyViews } from "../src/lib/lazyView";
import { blankRepo } from "../src/store/quickCapture";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const TOGGLES = [
  "vitality-toggle",
  "posture-toggle",
  "scorecard-toggle",
  "revisit-toggle",
  "blueprint-toggle",
  "stack-manifest-toggle",
];

const repo = (fullName: string): Repo => ({
  fullName,
  description: "A tool",
  language: "TypeScript",
  stars: 2000,
  topics: ["cli"],
  createdAt: "2015-01-01T00:00:00Z",
  pushedAt: new Date(Date.now() - 86_400_000).toISOString(),
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
});
const one = repo("acme/one");
const two = { ...repo("other/two"), topics: ["painting"], description: "Oil colours" };

const noop = () => undefined;
const drawer = (patch: Partial<ComponentProps<typeof TriageDrawer>> = {}) => (
  <TriageDrawer
    repo={one}
    brief={null}
    starredBy={[]}
    loading={false}
    llmEnabled={false}
    locale="en"
    repos={{ [one.fullName]: one, [two.fullName]: two }}
    libraryRepos={new Set([one.fullName, two.fullName])}
    onOpenRepo={noop}
    onClose={noop}
    onRefresh={noop}
    onDecide={noop}
    onUndo={noop}
    {...patch}
  />
);
const panel = () => screen.getByTestId("triage-drawer");
const nav = () => screen.getByTestId("drawer-section-nav");
const link = (id: string) => screen.getByTestId(`drawer-nav-${id}`);
const links = () => within(nav()).getAllByRole("button");
const groups = () =>
  [...panel().querySelectorAll<HTMLElement>("[data-drawer-group]")].map((el) => el.dataset.drawerGroup);
const group = (id: string) => panel().querySelector<HTMLElement>(`[data-drawer-group="${id}"]`)!;
const current = () => nav().querySelectorAll("[aria-current]");

beforeAll(async () => {
  await preloadLazyViews();
});
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("section index of the drawer", () => {
  it("lists every group in reading order and starts at the first", () => {
    render(drawer());
    expect(groups()).toEqual(["overview", "context", "health", "decision", "practice", "sources"]);
    expect(links().map((el) => el.dataset.testid)).toEqual(groups().map((id) => `drawer-nav-${id}`));
    expect([...current()]).toEqual([link("overview")]);
  });

  it("leaves out what a project has no group for", () => {
    render(drawer({ repo: blankRepo("just/captured"), repos: undefined, libraryRepos: undefined }));
    expect(groups()).toEqual(["overview", "decision", "sources"]);
    expect(links()).toHaveLength(3);
  });

  it("jumps to a group, moves the focus there and names it", () => {
    render(drawer());
    const scrollTo = vi.spyOn(panel(), "scrollTo");
    fireEvent.click(link("decision"));
    expect(scrollTo).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(group("decision"));
    expect(group("decision").getAttribute("aria-label")).toBe("Decision");
    expect([...current()]).toEqual([link("decision")]);
  });

  it("only glides for the pointer, and never under reduced motion", () => {
    render(drawer());
    const scrollTo = vi.spyOn(panel(), "scrollTo");
    const behavior = () => (scrollTo.mock.lastCall![0] as ScrollToOptions).behavior;
    fireEvent.click(link("health"), { detail: 1 });
    expect(behavior()).toBe("smooth");
    fireEvent.click(link("health"), { detail: 0 });
    expect(behavior()).toBe("auto");
    document.documentElement.setAttribute("data-motion", "reduce");
    fireEvent.click(link("health"), { detail: 1 });
    document.documentElement.removeAttribute("data-motion");
    expect(behavior()).toBe("auto");
  });

  it("walks with the arrow keys, Home and End", () => {
    render(drawer());
    link("overview").focus();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press("ArrowRight");
    expect(document.activeElement).toBe(link("context"));
    press("End");
    expect(document.activeElement).toBe(link("sources"));
    press("ArrowRight");
    expect(document.activeElement).toBe(link("sources"));
    press("ArrowLeft");
    expect(document.activeElement).toBe(link("practice"));
    press("Home");
    expect(document.activeElement).toBe(link("overview"));
  });

  it("follows the scroll position, but keeps the group of a jump until the reader moves on", async () => {
    render(drawer());
    const el = panel();
    const tops: Record<string, number> = {
      overview: 0, context: 500, health: 900, decision: 1300, practice: 1700, sources: 2100,
    };
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 800 });
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 2400 });
    for (const [id, top] of Object.entries(tops)) {
      group(id).getBoundingClientRect = () => ({ top: top - el.scrollTop }) as DOMRect;
    }
    const scroll = async (top: number) => {
      el.scrollTop = top;
      fireEvent.scroll(el);
      await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    };
    await scroll(950);
    expect([...current()]).toEqual([link("health")]);
    await scroll(1600); // the end, although the last group starts further down
    expect([...current()]).toEqual([link("sources")]);

    fireEvent.click(link("practice"));
    await scroll(1600);
    expect([...current()]).toEqual([link("practice")]);
    fireEvent.wheel(el);
    await scroll(950);
    expect([...current()]).toEqual([link("health")]);
  });

  it("starts over with the next project and leaves the shortcuts alone", () => {
    const onNavigate = vi.fn();
    const { rerender } = render(drawer({ onNavigate }));
    fireEvent.click(link("health"));
    fireEvent.keyDown(document.activeElement!, { key: "j" });
    expect(onNavigate).toHaveBeenCalledWith(1);
    rerender(drawer({ repo: two, onNavigate }));
    expect([...current()]).toEqual([link("overview")]);
  });

  it("speaks all five languages, each with its own words", () => {
    for (const locale of LOCALES) {
      const { unmount } = render(drawer({ locale }));
      const copy = DRAWER_NAV_COPY[locale];
      expect(nav().getAttribute("aria-label")).toBe(copy.index);
      expect(links().map((el) => el.textContent)).toEqual(
        groups().map((id) => copy[id as keyof typeof copy]),
      );
      const words = Object.values(copy);
      expect(new Set(words).size).toBe(words.length);
      unmount();
    }
    expect(new Set(LOCALES.map((locale) => DRAWER_NAV_COPY[locale].index)).size).toBe(LOCALES.length);
  });
});

describe("sections of the drawer", () => {
  it("fold with the same header, and each button names its section", () => {
    render(drawer());
    for (const id of TOGGLES) {
      const toggle = screen.getByTestId(id);
      const title = toggle.parentElement!.querySelector("h3")!;
      expect(toggle.className, id).toBe("drawer-section-toggle");
      expect(toggle.getAttribute("aria-expanded"), id).toBe("false");
      expect(toggle.textContent, id).toBe("");
      const name = title.firstElementChild?.textContent ?? title.textContent!;
      expect(toggle.getAttribute("aria-label"), id).toContain(name);
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-expanded"), id).toBe("true");
      const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      expect(body.hidden, id).toBe(false);
      expect(body.className, id).toContain("drawer-section-body");
      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-expanded"), id).toBe("false");
    }
  });

  it("share one card per group instead of bringing their own", () => {
    render(drawer());
    for (const id of ["health", "decision", "practice", "sources"]) {
      expect(group(id).querySelectorAll(".card-surface"), id).toHaveLength(1);
    }
  });

  it("holds the place of the similar tools, then says when there are none", async () => {
    vi.useFakeTimers();
    render(drawer());
    expect(group("context").querySelector("[data-section-placeholder]")).toBeTruthy();
    expect(screen.queryByTestId("drawer-similar-empty")).toBeNull();
    act(() => void vi.advanceTimersByTime(500));
    expect(group("context").querySelector("[data-section-placeholder]")).toBeNull();
    expect(screen.getByTestId("drawer-similar-empty").textContent).toBe(
      "Nothing in your library is close to this project yet.",
    );
  });

  it("stays silent about similar tools where the group has more to read", async () => {
    const brief = { oneLiner: "x", highlights: [], evidence: [], libraryComparison: "Close to two." };
    render(drawer({ brief: brief as unknown as TriageBrief }));
    await waitFor(() => expect(group("context").querySelector("[data-section-placeholder]")).toBeNull());
    expect(screen.queryByTestId("drawer-similar-empty")).toBeNull();
    expect(group("context").textContent).toContain("Close to two.");
  });
});
