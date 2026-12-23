// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AsterismState, Decision, StarEvent, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  CuratorInsightsCard,
  formatCount,
  formatLead,
  formatPercent,
  type CuratorInsightsCardProps,
} from "../src/views/people/CuratorInsightsCard";
import { PeopleView } from "../src/views/PeopleView";
import { usePeopleViewSlice } from "../src/views/viewSlices";

afterEach(cleanup);

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const NOW = Date.UTC(2026, 11, 20);

const follow = (...logins: string[]) => logins.map((login) => ({ login, note: "", weight: 1 }));
const star = (login: string, repo: string, day: number): StarEvent => ({
  login,
  repo,
  starredAt: new Date(Date.UTC(2026, 10, day)).toISOString(),
  starsWhenSeen: null,
});
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const decide = (decision: "keep" | "skip", ...repos: string[]) =>
  Object.fromEntries(
    repos.map((repo) => [repo, { repo, decision, decidedAt: "2026-12-01T00:00:00Z" } as Decision]),
  );

/** ada is 14 days ahead of bob on six repositories; cat only has repositories of their own. */
const OVERLAPPING = {
  tastemakers: follow("ada", "bob", "cat"),
  events: [
    ...range(6).flatMap((i) => [star("ada", `x/${i}`, 1), star("bob", `x/${i}`, 15)]),
    star("bob", "b/1", 3),
    star("bob", "b/2", 3),
    ...range(3).map((i) => star("cat", `c/${i}`, 5)),
  ],
  decisions: { ...decide("keep", "x/0", "x/1", "x/2"), ...decide("skip", "x/3") },
};

function renderCard(props: Partial<CuratorInsightsCardProps> = {}) {
  return render(
    <CuratorInsightsCard locale="en" repos={{}} now={NOW} {...OVERLAPPING} {...props} />,
  );
}

const section = (id: string) => within(screen.getByTestId(`curator-${id}`));
const rowOf = (id: string, login: string) =>
  section(id).getByText(`@${login}`).closest("tr")!;
const cellsOf = (id: string, login: string) =>
  [...rowOf(id, login).querySelectorAll("td")].map((cell) => cell.textContent);

describe("curator figures", () => {
  it("shows a dash instead of anything that is not a number", () => {
    for (const format of [formatCount, formatPercent, formatLead]) {
      for (const value of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(format(value)).toBe("—");
      }
    }
  });

  it("signs the lead and never writes a negative zero", () => {
    expect([115.5, 14, 2.5, 0, -0.01, -3].map(formatLead)).toEqual(["+116", "+14", "+2.5", "0", "0", "-3"]);
  });
});

describe("CuratorInsightsCard", () => {
  it.each(LOCALES)("renders every section in %s", (locale) => {
    renderCard({ locale });
    const card = screen.getByTestId("curator-insights");
    expect(card.textContent).not.toMatch(/NaN|undefined|null|Infinity/);
    expect(within(card).getAllByRole("heading", { level: 3 })).toHaveLength(4);
    expect(within(card).getAllByRole("table")).toHaveLength(3);
    const heading = within(card).getByRole("heading", { level: 2 }).textContent!;
    expect(screen.getByRole("region", { name: heading })).toBe(card);
  });

  it("words the title differently in each language", () => {
    const titles = LOCALES.map((locale) => {
      const { unmount } = renderCard({ locale });
      const title = screen.getByRole("heading", { level: 2 }).textContent;
      unmount();
      return title;
    });
    expect(new Set(titles).size).toBe(LOCALES.length);
  });

  it("shows how early a scout is, how often first, and the score", () => {
    renderCard();
    const [lead, first, score] = cellsOf("scouts", "ada");
    expect(lead).toBe("+14d");
    expect(first).toBe("6/6");
    expect(Number(score)).toBeGreaterThan(50);
    expect(Number(score)).toBeLessThanOrEqual(100);
    expect(section("scouts").queryByText("@bob")).toBeNull();
  });

  it("draws the score as a bar of the same length", () => {
    renderCard();
    const width = parseFloat(section("scouts").getByTestId("scout-bar").style.width);
    expect(Math.round(width)).toBe(Number(cellsOf("scouts", "ada")[2]));
  });

  it("shows the smoothed keep rate next to its sample", () => {
    renderCard();
    // 3 of 4 kept, plus the prior of 2 of 4: 5 / 8.
    expect(cellsOf("keep", "ada")).toEqual(["3/4", "63%"]);
  });

  it("counts exclusive repositories, with a dash for a missing keep rate", () => {
    renderCard();
    expect(cellsOf("gems", "cat")).toEqual(["—", "3"]);
    expect(cellsOf("gems", "bob")).toEqual(["63%", "2"]);
  });

  it("names a redundant pair with its overlap and shared count", () => {
    renderCard();
    const items = within(screen.getByTestId("curator-pairs")).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual(["@ada ↔ @bob · 100% overlap (6)"]);
  });

  it("leaves no trace of the overlap section without a redundant pair", () => {
    renderCard({ events: OVERLAPPING.events.filter((e) => e.login !== "bob") });
    expect(screen.queryByTestId("curator-pairs")).toBeNull();
    expect(screen.queryByText(/overlap/i)).toBeNull();
  });

  it("lists five pairs and counts the others", () => {
    const logins = ["a", "b", "c", "d"];
    renderCard({
      tastemakers: follow(...logins),
      events: logins.flatMap((login) => range(5).map((i) => star(login, `x/${i}`, 1))),
    });
    const pairs = within(screen.getByTestId("curator-pairs"));
    expect(pairs.getAllByRole("listitem")).toHaveLength(5);
    expect(pairs.getByText("1 more pair")).toBeTruthy();
  });

  it("shows one quiet message without events", () => {
    renderCard({ events: [], decisions: {} });
    expect(screen.getByTestId("curator-insights-empty")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByTestId("curator-insights").textContent).not.toMatch(/NaN|undefined/);
  });

  it("renders nothing without curators, also when only the user is tracked", () => {
    const { container, rerender } = renderCard({ tastemakers: [] });
    expect(container.innerHTML).toBe("");
    rerender(
      <CuratorInsightsCard locale="en" repos={{}} now={NOW} {...OVERLAPPING} tastemakers={follow("Me")} me="me" />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("explains why a single curator has no scout ranking", () => {
    renderCard({ tastemakers: follow("ada") });
    expect(section("scouts").queryByRole("table")).toBeNull();
    expect(section("scouts").getByText(/two or more curators/)).toBeTruthy();
    expect(cellsOf("gems", "ada")).toEqual(["63%", "6"]);
    expect(screen.getByText("1 curator")).toBeTruthy();
  });

  it("survives unusable dates", () => {
    renderCard({ events: OVERLAPPING.events.map((e) => ({ ...e, starredAt: "soon" })) });
    expect(section("scouts").queryByRole("table")).toBeNull();
    expect(screen.getByTestId("curator-insights").textContent).not.toMatch(/NaN|Invalid/);
  });

  it("hands the chosen curator over", () => {
    const onSelectCurator = vi.fn();
    renderCard({ onSelectCurator });
    fireEvent.click(section("scouts").getByRole("button", { name: /^@ada/ }));
    fireEvent.click(within(screen.getByTestId("curator-pairs")).getByRole("button", { name: /^@bob/ }));
    expect(onSelectCurator.mock.calls).toEqual([["ada"], ["bob"]]);
  });

  it.each(LOCALES)("gives every curator a focusable name that contains its text in %s", (locale) => {
    for (const onSelectCurator of [undefined, () => undefined]) {
      const { container, unmount } = renderCard({ locale, onSelectCurator });
      const controls = [...container.querySelectorAll<HTMLElement>("[data-curator]")];
      expect(controls.length).toBeGreaterThan(4);
      for (const control of controls) {
        expect(control.tagName).toBe(onSelectCurator ? "BUTTON" : "A");
        expect(control.getAttribute("aria-label")).toContain(`@${control.dataset.curator}`);
        expect(control.getAttribute("tabindex")).toBeNull();
        control.focus();
        expect(document.activeElement).toBe(control);
      }
      unmount();
    }
  });

  it("links to GitHub when nothing on the page can show the curator", () => {
    renderCard();
    const link = section("scouts").getByRole("link", { name: /^@ada/ });
    expect(link.getAttribute("href")).toBe("https://github.com/ada");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("carries no hard-coded colour", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, "../src/views/people/CuratorInsightsCard.tsx"), "utf8");
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });
});

describe("People view", () => {
  const noop = () => undefined;
  function Harness({ state }: { state: AsterismState }) {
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
  const openTaste = (patch: Partial<AsterismState>, tastemakers = OVERLAPPING.tastemakers) => {
    const base = createDemoState();
    const config = { ...base.config, mode: "live" as const, me: "me", tastemakers };
    const view = render(<Harness state={{ ...base, ...patch, config }} />);
    fireEvent.click(screen.getByRole("tab", { name: /Taste/ }));
    return view;
  };
  const data = { events: OVERLAPPING.events, decisions: OVERLAPPING.decisions };

  it("places the card below the star chart and the timeline", () => {
    const { container } = openTaste(data);
    const card = screen.getByTestId("curator-insights");
    for (const above of [".cg-root", '[data-testid="taste-chart"]']) {
      expect(container.querySelector(above)!.compareDocumentPosition(card)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });

  it("pins the chosen curator in the star chart and keeps it pinned", () => {
    const { container } = openTaste(data);
    const node = container.querySelector('.cg-node[data-login="ada"]')!;
    const button = section("scouts").getByRole("button", { name: /^@ada/ });
    for (let i = 0; i < 2; i++) {
      fireEvent.click(button);
      expect(node.getAttribute("aria-pressed")).toBe("true");
      expect(document.activeElement).toBe(node);
    }
  });

  it("falls back to the roster for a curator the chart does not draw", () => {
    // A single curator: the chart stays empty.
    openTaste(data, follow("ada"));
    fireEvent.click(section("gems").getByRole("button", { name: /^@ada/ }));
    expect(screen.getByRole("tab", { name: /Following/ }).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.closest("tr")?.getAttribute("data-login")).toBe("ada");
  });
});
