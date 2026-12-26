// @vitest-environment happy-dom
/**
 * The People view's polish: the taste profile index, the Discover scan line, the taste rules
 * and the styles that keep them calm on a phone. No new engine, only the presentation.
 */
import { readFileSync } from "node:fs";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type DiscoveryMetadata, type SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { createTranslator } from "../src/i18n";
import { PeopleView, type PeopleViewProps } from "../src/views/PeopleView";
import { DiscoverStatus } from "../src/views/people/DiscoverStatus";
import {
  PeopleSectionNav,
  TASTE_GROUPS,
  TASTE_NAV_COPY,
} from "../src/views/people/PeopleSectionNav";
import { TasteMemorySection } from "../src/views/people/TasteMemorySection";
import { usePeopleViewSlice } from "../src/views/viewSlices";

const noop = () => undefined;

const scrollTo = vi.fn();

beforeEach(() => {
  scrollTo.mockReset();
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    writable: true,
    value: scrollTo,
  });
});

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-motion");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const tasteMemory = {
  summary: "You like small CLI tools.",
  updatedAt: "2026-12-01T00:00:00Z",
  source: "manual" as const,
  preferences: [
    {
      id: "p1",
      label: "Local-first tools",
      kind: "prefer" as const,
      keywords: ["cli", "rust"],
      enabled: true,
      origin: "manual" as const,
    },
    {
      id: "p2",
      label: "Hype",
      kind: "avoid" as const,
      keywords: ["hype"],
      enabled: false,
      origin: "agent" as const,
    },
  ],
};

function NavHarness({ locale = "en" }: { locale?: SupportedLocale }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const main = ref.current;
    if (main) main.getBoundingClientRect = () => new DOMRect(0, 100, 800, 600);
  }, []);
  return (
    <main ref={ref}>
      <PeopleSectionNav locale={locale} />
      {TASTE_GROUPS.map((id) => (
        <div key={id} data-taste-group={id} tabIndex={-1} data-testid={`group-${id}`}>
          {id}
        </div>
      ))}
    </main>
  );
}

describe("taste profile index", () => {
  it.each(SUPPORTED_LOCALES)("lists the five groups in reading order in %s", (locale) => {
    render(<NavHarness locale={locale} />);
    const nav = screen.getByRole("navigation", { name: TASTE_NAV_COPY[locale].index });
    expect(nav.getAttribute("data-testid")).toBe("people-taste-index");
    const labels = within(nav)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(labels).toEqual(TASTE_GROUPS.map((id) => TASTE_NAV_COPY[locale][id]));
    // The first group is where the reader starts.
    expect(screen.getByTestId("people-taste-index-map").getAttribute("aria-current")).toBe("true");
    for (const id of TASTE_GROUPS.slice(1)) {
      expect(screen.getByTestId(`people-taste-index-${id}`).hasAttribute("aria-current")).toBe(
        false,
      );
    }
  });

  it("has its own words in every locale", () => {
    for (const id of [...TASTE_GROUPS, "index"] as const) {
      for (const locale of SUPPORTED_LOCALES) {
        expect(TASTE_NAV_COPY[locale][id].trim(), `${locale} ${id}`).not.toBe("");
      }
      for (const locale of SUPPORTED_LOCALES.filter((code) => code !== "en")) {
        expect(TASTE_NAV_COPY[locale][id], `${locale} ${id}`).not.toBe(TASTE_NAV_COPY.en[id]);
      }
    }
  });

  it("jumps to a group, marks it current and hands it the focus", () => {
    render(<NavHarness />);
    const group = screen.getByTestId("group-rules");
    group.getBoundingClientRect = () => new DOMRect(0, 900, 800, 220);

    fireEvent.click(screen.getByTestId("people-taste-index-rules"), { detail: 1 });

    expect(screen.getByTestId("people-taste-index-rules").getAttribute("aria-current")).toBe(
      "true",
    );
    expect(screen.getByTestId("people-taste-index-map").hasAttribute("aria-current")).toBe(false);
    expect(document.activeElement).toBe(group);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    const [options] = scrollTo.mock.calls[0] as [{ top: number; behavior: string }];
    expect(options.behavior).toBe("smooth");
    expect(options.top).toBeGreaterThan(0);
  });

  it("moves without animation under reduced motion, and after a keyboard jump", () => {
    render(<NavHarness />);
    fireEvent.click(screen.getByTestId("people-taste-index-curators"), { detail: 1 });
    expect(scrollTo.mock.calls[0]?.[0]).toMatchObject({ behavior: "smooth" });

    document.documentElement.setAttribute("data-motion", "reduce");
    fireEvent.click(screen.getByTestId("people-taste-index-trajectory"), { detail: 1 });
    expect(scrollTo.mock.calls[1]?.[0]).toMatchObject({ behavior: "auto" });

    document.documentElement.removeAttribute("data-motion");
    const target = screen.getByTestId("people-taste-index-deeper");
    target.focus();
    fireEvent.click(target, { detail: 0 });
    expect(scrollTo.mock.calls[2]?.[0]).toMatchObject({ behavior: "auto" });
  });

  it("walks the index with the arrow keys, Home and End", () => {
    render(<NavHarness />);
    const first = screen.getByTestId("people-taste-index-map");
    const last = screen.getByTestId("people-taste-index-deeper");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByTestId("people-taste-index-trajectory"));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "ArrowRight" });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
  });
});

const meta = (patch: Partial<DiscoveryMetadata> = {}): DiscoveryMetadata => ({
  lastDiscoveryAt: null,
  requests: 3,
  cacheHits: 1,
  remaining: 42,
  degraded: false,
  degradedReason: null,
  sourcesUsed: ["two_hop", "repo_overlap"],
  sampledTastemakers: 8,
  sampledRepos: 60,
  ...patch,
});

function renderStatus(props: Partial<Parameters<typeof DiscoverStatus>[0]> = {}) {
  return render(
    <DiscoverStatus
      locale="en"
      isDemo={false}
      meta={meta()}
      lastDiscoveryAt={null}
      onRefresh={noop}
      {...props}
    />,
  );
}

describe("Discover scan line", () => {
  it("tells what the last scan did and starts a new one", () => {
    const onRefresh = vi.fn();
    renderStatus({ meta: meta({ lastDiscoveryAt: "2026-12-20T00:00:00Z" }), lastDiscoveryAt: "2026-12-20T00:00:00Z", onRefresh });
    const status = screen.getByTestId("people-discover-status");
    expect(status.getAttribute("data-running")).toBeNull();
    const tr = createTranslator("en");
    expect(status.textContent).toContain(tr("people.discover.quotaRemaining", { remaining: 42 }));
    expect(status.textContent).toContain(tr("people.discover.source.two_hop"));
    expect(status.textContent).toContain(tr("people.discover.source.repo_overlap"));
    const button = within(status).getByRole("button");
    expect(button.textContent).toBe(tr("people.discover.refreshAgain"));
    expect(button.hasAttribute("disabled")).toBe(false);
    fireEvent.click(button);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("shows the stage and a progress bar while a scan runs, and keeps the button in place", () => {
    renderStatus({
      progress: {
        phase: "running",
        stage: "profiles",
        currentTarget: "@ada",
        completed: 5,
        total: 10,
        candidatesFound: 4,
        requests: 7,
        cacheHits: 2,
        remaining: 40,
        degraded: false,
        message: "",
      },
    });
    const status = screen.getByTestId("people-discover-status");
    expect(status.getAttribute("data-running")).toBe("true");
    // The summary stays in the DOM under the running line, so the height never changes.
    expect(status.querySelector(".people-status-rest")).not.toBeNull();
    const tr = createTranslator("en");
    expect(within(status).getByTestId("people-discover-progress").textContent).toContain(
      tr("people.discover.stage.profiles"),
    );
    expect(within(status).getByTestId("people-discover-progress").textContent).toContain("@ada");
    const bar = within(status).getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    const button = within(status).getByRole<HTMLButtonElement>("button");
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe(tr("people.discover.scanning"));
    // Only one scan button exists either way.
    expect(within(status).getAllByRole("button")).toHaveLength(1);
  });

  it("keeps one notice at a time, the most serious first", () => {
    const onGoSettings = vi.fn();
    const view = renderStatus({
      isDemo: true,
      meta: meta({ degraded: true, degradedReason: "anonymous_budget" }),
      progress: {
        phase: "error",
        completed: 0,
        total: 0,
        candidatesFound: 0,
        requests: 1,
        cacheHits: 0,
        remaining: null,
        degraded: false,
        message: "The scan could not finish",
      },
      onGoSettings,
    });
    const notice = screen.getByTestId("people-discover-notice");
    expect(notice.getAttribute("data-tone")).toBe("danger");
    expect(notice.textContent).toContain("The scan could not finish");
    expect(within(notice).queryByRole("button")).toBeNull();

    view.rerender(
      <DiscoverStatus
        locale="en"
        isDemo
        meta={meta({ degraded: true, degradedReason: "anonymous_budget" })}
        lastDiscoveryAt={null}
        onRefresh={noop}
        onGoSettings={onGoSettings}
      />,
    );
    expect(notice.getAttribute("data-tone")).toBe("warn");
    fireEvent.click(within(notice).getByRole("button"));
    expect(onGoSettings).toHaveBeenCalledTimes(1);

    view.rerender(
      <DiscoverStatus
        locale="en"
        isDemo
        meta={meta()}
        lastDiscoveryAt={null}
        onRefresh={noop}
        onGoSettings={onGoSettings}
      />,
    );
    expect(notice.getAttribute("data-tone")).toBe("info");
    expect(notice.textContent).toContain(createTranslator("en")("people.discover.demoBanner"));
  });

  it("leaves the button out when there is nothing to run, and shows the empty label without a scan", () => {
    renderStatus({
      onRefresh: undefined,
      meta: meta({ sourcesUsed: [] }),
      isDemo: true,
    });
    const status = screen.getByTestId("people-discover-status");
    expect(within(status).queryByRole("button")).toBeNull();
    expect(status.textContent).toContain(createTranslator("en")("people.discover.neverRun"));
    expect(screen.getByTestId("people-discover-notice").getAttribute("data-tone")).toBe("info");
  });
});

describe("Taste memory section", () => {
  function renderMemory(props: Partial<Parameters<typeof TasteMemorySection>[0]> = {}) {
    return render(
      <TasteMemorySection
        locale="en"
        isDemo={false}
        memory={tasteMemory}
        reflecting={false}
        onRefresh={noop}
        onToggle={noop}
        onAdd={noop}
        onRemove={noop}
        {...props}
      />,
    );
  }

  it("puts the summary, the rules and the form in one card, with the controls named", () => {
    const onToggle = vi.fn();
    const onRemove = vi.fn();
    renderMemory({ onToggle, onRemove });
    const tr = createTranslator("en");
    expect(screen.getByTestId("taste-memory").textContent).toContain(tasteMemory.summary);
    expect(screen.getByRole("heading", { name: tr("people.taste.title") })).toBeTruthy();
    const rules = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(rules).toHaveLength(2);
    expect(rules[0].checked).toBe(true);
    expect(rules[1].checked).toBe(false);
    fireEvent.click(rules[0]);
    expect(onToggle).toHaveBeenCalledWith("p1");

    const remove = screen.getByRole("button", { name: "Delete rule Local-first tools" });
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalledWith("p1");
  });

  it("adds a rule with lower-case keywords, clears the fields and keeps too-short input out", () => {
    const onAdd = vi.fn();
    renderMemory({ onAdd });
    const label = screen.getByRole<HTMLInputElement>("textbox", { name: "Rule description" });
    const keywords = screen.getByRole<HTMLInputElement>("textbox", { name: "Rule keywords" });
    const kind = screen.getByRole<HTMLSelectElement>("combobox", { name: "Rule type" });
    const form = label.form!;

    fireEvent.submit(form);
    fireEvent.change(label, { target: { value: "Quiet tools" } });
    fireEvent.submit(form);
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.change(kind, { target: { value: "avoid" } });
    fireEvent.change(keywords, { target: { value: "Hype, loud  Growth" } });
    fireEvent.submit(form);
    expect(onAdd).toHaveBeenCalledWith({
      label: "Quiet tools",
      kind: "avoid",
      keywords: ["hype", "loud", "growth"],
    });
    expect(label.value).toBe("");
    expect(keywords.value).toBe("");
  });

  it("says when a rule is off and reports a refresh in flight", () => {
    const onRefresh = vi.fn();
    const view = renderMemory({ reflecting: true, onRefresh });
    expect(screen.getByRole("button", { name: "Reflecting…" }).hasAttribute("disabled")).toBe(
      true,
    );
    const row = screen.getAllByRole("checkbox")[1].closest(".people-rule")!;
    expect(row.hasAttribute("data-off")).toBe(true);
    expect(screen.getAllByRole("checkbox")[0].closest(".people-rule")!.hasAttribute("data-off")).toBe(
      false,
    );
    view.rerender(
      <TasteMemorySection
        locale="en"
        isDemo={false}
        memory={{ ...tasteMemory, preferences: [] }}
        reflecting={false}
        onRefresh={onRefresh}
        onToggle={noop}
        onAdd={noop}
        onRemove={noop}
      />,
    );
    expect(screen.getByText(createTranslator("en")("people.taste.empty"))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Taste" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});

function liveState() {
  const base = createDemoState();
  return { ...base, config: { ...base.config, mode: "live" as const, me: "me" } };
}

function PeopleHarness({ state, ...props }: { state: ReturnType<typeof liveState> } & Omit<PeopleViewProps, "slice">) {
  return <PeopleView slice={usePeopleViewSlice(state)} {...props} />;
}

function renderPeople(state = liveState(), props: Partial<PeopleViewProps> = {}) {
  return render(
    <PeopleHarness
      state={state}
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
      {...props}
    />,
  );
}

describe("People taste profile wiring", () => {
  it("marks its five groups, labels them with the index and jumps between them", () => {
    const { container } = renderPeople();
    fireEvent.click(screen.getByRole("tab", { name: /Taste/ }));
    const nav = screen.getByTestId("people-taste-index");
    expect(within(nav).getAllByRole("button")).toHaveLength(TASTE_GROUPS.length);
    const groups = [...container.querySelectorAll<HTMLElement>("[data-taste-group]")];
    expect(groups.map((group) => group.getAttribute("data-taste-group"))).toEqual([
      ...TASTE_GROUPS,
    ]);
    // Every group is its own block, so the separators between them are real borders.
    for (const group of groups) expect(group.classList.contains("people-group")).toBe(true);
    expect(nav.compareDocumentPosition(groups[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    const rules = groups.find((group) => group.dataset.tasteGroup === "rules")!;
    fireEvent.click(screen.getByTestId("people-taste-index-rules"));
    expect(screen.getByTestId("people-taste-index-rules").getAttribute("aria-current")).toBe(
      "true",
    );
    expect(document.activeElement).toBe(rules);
  });

  it("keeps the cards of one group together: timeline, momentum, languages, topics", () => {
    const { container } = renderPeople();
    fireEvent.click(screen.getByRole("tab", { name: /Taste/ }));
    const trajectory = container.querySelector('[data-taste-group="trajectory"]')!;
    expect(trajectory.querySelector(".tt-root")).not.toBeNull();
    expect(trajectory.querySelector('[data-testid="curation-momentum-card"]')).not.toBeNull();
    expect(
      within(trajectory as HTMLElement).getByRole("heading", {
        name: createTranslator("en")("people.taste.topicsTitle"),
      }),
    ).toBeTruthy();
    expect(trajectory.contains(screen.getByTestId("open-learning-path"))).toBe(true);
    // The rules and the folded deeper signals have their own groups below it.
    const rules = container.querySelector('[data-taste-group="rules"]')!;
    const deeper = container.querySelector('[data-taste-group="deeper"]')!;
    expect(rules.contains(screen.getByTestId("taste-memory"))).toBe(true);
    expect(deeper.contains(screen.getByTestId("observatory-signals"))).toBe(true);
  });
});

describe("People discovery card rows", () => {
  it("marks only the final card when an even count leaves it alone", () => {
    const state = liveState();
    const sample = state.suggestions[0];
    expect(sample).toBeDefined();
    state.suggestions = Array.from({ length: 4 }, (_, index) => ({
      ...sample!,
      login: `candidate-${index}`,
    }));
    const { container } = renderPeople(state);
    fireEvent.click(screen.getByRole("tab", { name: /Discover/ }));
    const cards = [...container.querySelectorAll<HTMLElement>(".people-discover-grid > .sc-card")];
    expect(cards).toHaveLength(4);
    expect(cards[0]?.hasAttribute("data-lead")).toBe(true);
    expect(cards.map((card) => card.hasAttribute("data-orphan"))).toEqual([false, false, false, true]);
  });

  it("does not mark a card when the final row is already full", () => {
    const state = liveState();
    const sample = state.suggestions[0];
    expect(sample).toBeDefined();
    state.suggestions = Array.from({ length: 5 }, (_, index) => ({
      ...sample!,
      login: `candidate-${index}`,
    }));
    const { container } = renderPeople(state);
    fireEvent.click(screen.getByRole("tab", { name: /Discover/ }));
    expect(container.querySelector(".people-discover-grid > .sc-card[data-orphan]")).toBeNull();
  });
});

describe("people styles keep their tokens and motion", () => {
  const strip = (path: string) =>
    readFileSync(path, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      // In a mask, black only means "opaque".
      .replace(/(?:-webkit-)?mask:[^;]+;/g, "");

  it.each(["src/views/people/people.css", "src/views/people/peopleLayout.css", "src/components/tasteConstellationMap.css"])(
    "%s takes every colour from a token",
    (path) => {
      expect(strip(path).match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab|lab|lch)a?\(/gi)).toBeNull();
    },
  );

  it("stops the page reveal and the index movement under reduced motion", () => {
    const css = strip("src/views/people/peopleLayout.css");
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".people-panel");
    expect(reduced).toContain(".people-index-link");
    expect(reduced).toContain("animation: none");
    expect(reduced).toContain("transition: none");
  });

  it("puts the taste constellation first and uses the chart token fallback", async () => {
    const css = readFileSync("src/components/tasteConstellationMap.css", "utf8");
    expect(css).toContain("--map-line: var(--chart-line, var(--border))");
    const { container } = renderPeople();
    fireEvent.click(screen.getByRole("tab", { name: /Taste/ }));
    await screen.findByTestId("taste-constellation");
    const firstGroup = container.querySelector('[data-taste-group="map"]')!;
    expect(firstGroup.firstElementChild?.getAttribute("data-testid")).toBe("taste-constellation");
  });

  it("builds no HTML from text in the People components", () => {
    const files = [
      "src/views/PeopleView.tsx",
      "src/views/people/DiscoverStatus.tsx",
      "src/views/people/PeopleSectionNav.tsx",
      "src/views/people/TasteMemorySection.tsx",
      "src/views/people/RosterTable.tsx",
      "src/views/people/SuggestionCard.tsx",
      "src/views/people/ExportMenu.tsx",
    ];
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/,
      );
    }
  });
});
