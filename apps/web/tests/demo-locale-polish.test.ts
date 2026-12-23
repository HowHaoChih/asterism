// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildWeeklyBriefDeterministic,
  REFLECTION_COPY,
  type AsterismState,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { CommandPalette } from "../src/components/CommandPalette";
import { WeeklyDigestModal } from "../src/components/WeeklyDigestModal";
import { ensureLocaleLoaded } from "../src/i18n";
import {
  localizeDemoBoost,
  localizeDemoNote,
  localizeDemoRule,
  localizeDemoTasteSummary,
} from "../src/store/demoLocale";
import { PeopleView, type PeopleViewProps } from "../src/views/PeopleView";
import { ExploreView } from "../src/views/ExploreView";
import type { ExploreViewProps } from "../src/views/explore/types";
import { usePeopleViewSlice } from "../src/views/viewSlices";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const TRANSLATED = LOCALES.filter((locale) => locale !== "zh-TW");
const HAN = /\p{Script=Han}/u;

const demo = createDemoState();
const notes = demo.config.tastemakers.map((person) => person.note);
const rules = demo.tasteMemory.preferences;

beforeAll(async () => {
  await Promise.all(LOCALES.map((locale) => ensureLocaleLoaded(locale)));
});
afterEach(cleanup);

describe("demo copy", () => {
  it("covers every built-in note in every language", () => {
    expect(notes).toHaveLength(8);
    const texts = [...notes, ...Object.values(demo.config.excludedPeople)];
    for (const text of texts) {
      expect(localizeDemoNote(text, "zh-TW")).toBe(text);
      for (const locale of ["en", "ko"] as const) {
        expect(localizeDemoNote(text, locale)).not.toMatch(HAN);
      }
      // Without Chinese in it, a note reads the same in every language.
      if (!HAN.test(text)) continue;
      for (const locale of TRANSLATED) {
        if (text.startsWith("BabyAGI") && locale === "zh-CN") continue; // Same characters.
        expect(localizeDemoNote(text, locale), `${locale}: ${text}`).not.toBe(text);
      }
    }
  });

  it("covers every built-in rule and the summary in every language", () => {
    expect(rules).toHaveLength(3);
    for (const locale of TRANSLATED) {
      const labels = rules.map((rule) => localizeDemoRule(rule, locale));
      labels.forEach((label, i) => expect(label).not.toBe(rules[i].label));
      expect(labels[1]).toBe(REFLECTION_COPY[locale].topicLabel("ai-agents"));
      const summary = localizeDemoTasteSummary(demo.tasteMemory, locale);
      expect(summary).not.toBe(demo.tasteMemory.summary);
      expect(summary).toContain("claude-code");
      if (locale === "en" || locale === "ko") expect(labels.join() + summary).not.toMatch(HAN);
    }
    expect(localizeDemoTasteSummary(demo.tasteMemory, "en")).toMatch(
      /^Based on 10 .* TypeScript, JavaScript, Python, .* ai-agents, claude-code, codex, docker\.$/,
    );
    expect(rules.map((rule) => localizeDemoRule(rule, "zh-TW"))).toEqual(rules.map((r) => r.label));
    expect(localizeDemoTasteSummary(demo.tasteMemory, "zh-TW")).toBe(demo.tasteMemory.summary);
  });

  it("returns the user's own text untouched", () => {
    for (const locale of LOCALES) {
      for (const note of ["", "我的筆記", "MCP 生態！", " MCP 生態", "constructor"]) {
        expect(localizeDemoNote(note, locale)).toBe(note);
      }
      const manual = {
        id: "pref-1",
        label: "關注主題：ai-agents",
        origin: "manual" as const,
        keywords: ["ai-agents"],
      };
      expect(localizeDemoRule(manual, locale)).toBe(manual.label);
      expect(localizeDemoRule({ ...rules[0], label: "我改過的規則" }, locale)).toBe("我改過的規則");
      const ai = { ...demo.tasteMemory, source: "agent" as const };
      expect(localizeDemoTasteSummary(ai, locale)).toBe(ai.summary);
    }
  });
});

const noop = () => undefined;

function PeopleHarness({ state, locale }: { state: AsterismState; locale: SupportedLocale }) {
  const props: PeopleViewProps = {
    slice: usePeopleViewSlice(state),
    locale,
    affinities: [],
    reflecting: false,
    onAddTastemaker: () => true,
    onRemoveTastemaker: noop,
    onUpdateWeight: noop,
    onDismissSuggestion: noop,
    onRestoreExcluded: noop,
    onRefreshTasteMemory: noop,
    onTogglePreference: noop,
    onAddPreference: noop,
    onRemovePreference: noop,
  };
  return createElement(PeopleView, props);
}

describe("People view", () => {
  it.each(LOCALES)("shows the demo notes and rules in %s", (locale) => {
    render(createElement(PeopleHarness, { state: createDemoState(), locale }));
    const table = screen.getByRole("table");
    for (const note of notes) within(table).getByText(localizeDemoNote(note, locale));
    if (locale === "en" || locale === "ko") expect(table.textContent).not.toMatch(HAN);

    fireEvent.click(screen.getAllByRole("tab")[2]);
    for (const rule of rules) screen.getByText(localizeDemoRule(rule, locale));
    screen.getByText(localizeDemoTasteSummary(demo.tasteMemory, locale));
  });

  it("leaves the same words alone in live mode", () => {
    const state = createDemoState();
    state.config.mode = "live";
    render(createElement(PeopleHarness, { state, locale: "en" }));
    screen.getByText("MCP 生態");
    fireEvent.click(screen.getAllByRole("tab")[2]);
    screen.getByText(rules[0].label);
  });
});

describe("command palette", () => {
  const search = (state: AsterismState, locale: SupportedLocale, query: string) => {
    render(
      createElement(CommandPalette, {
        locale,
        mode: state.config.mode,
        repos: {},
        events: [],
        decisions: {},
        tastemakers: state.config.tastemakers,
        me: state.config.me,
        onClose: noop,
        onAction: noop,
        onOpenRepo: noop,
        onSelectTastemaker: noop,
      }),
    );
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: query } });
    return screen.getByTestId("command-palette").textContent;
  };

  it.each(LOCALES)("shows and finds the demo notes in %s", (locale) => {
    const state = createDemoState();
    for (const person of state.config.tastemakers) {
      const shown = localizeDemoNote(person.note, locale);
      expect(search(state, locale, `@${person.login}`)).toContain(shown);
      cleanup();
      expect(search(state, locale, shown)).toContain(person.login);
      cleanup();
    }
  });

  it("leaves live notes and the user's own notes alone", () => {
    const live = createDemoState();
    live.config.mode = "live";
    const person = live.config.tastemakers.find((p) => p.note === "MCP 生態")!;
    expect(search(live, "en", `@${person.login}`)).toContain("MCP 生態");
    cleanup();

    const demoState = createDemoState();
    demoState.config.tastemakers[0].note = "我的筆記";
    const { login } = demoState.config.tastemakers[0];
    expect(search(demoState, "en", `@${login}`)).toContain("我的筆記");
  });
});

describe("Explore rule reasons", () => {
  const reasonOf = (state: AsterismState, locale: SupportedLocale, labels: string[]) => {
    const repo = Object.values(state.repos)[0];
    const props: ExploreViewProps = {
      state,
      locale,
      llmEnabled: false,
      summarizing: { active: false, done: 0, total: 0 },
      refreshingTrending: false,
      onDecide: noop,
      onUndoLast: () => false,
      onOpenDrawer: noop,
      onSummarizeVisible: noop,
      onRefreshTrending: noop,
      onGoSettings: noop,
      onSync: noop,
      drawerOpen: false,
      workspace: {
        activeRows: [
          {
            repoFullName: repo.fullName,
            repo,
            summary: null,
            hasBrief: false,
            kind: "for_you",
            starredBy: [],
            memoryBoost: { kind: "prefer", labels },
            emphasis: "normal",
          },
        ],
        counts: { consensus: 0, gems: 0, forYou: 1, trending: 0, trendingTailored: 0 },
        myRepos: new Set(),
        keptRepos: new Set(),
        affinities: [],
      },
      settings: { sinceDays: null, windowDays: 14, minTastemakers: 2, maxGemStars: 1000 },
      subTab: "for_you",
      trendingScope: "global",
      onSubTabChange: noop,
      onTrendingScopeChange: noop,
      onSettingsChange: noop,
    };
    render(createElement(ExploreView, props));
    return screen.getByTestId("repo-row").textContent;
  };

  it.each(LOCALES)("names the built-in demo rules in %s", (locale) => {
    for (const rule of rules) {
      const text = reasonOf(createDemoState(), locale, [rule.label]);
      expect(text).toContain(localizeDemoRule(rule, locale));
      if (locale !== "zh-TW") expect(text).not.toContain(rule.label);
      cleanup();
    }
  });

  it("leaves live rules and the user's own rules alone", () => {
    const live = createDemoState();
    live.config.mode = "live";
    expect(reasonOf(live, "en", [rules[0].label])).toContain(rules[0].label);
    cleanup();

    const own = { ...rules[0], id: "pref-1", label: "我的規則", origin: "manual" as const };
    const state = createDemoState();
    state.tasteMemory.preferences.push(own);
    expect(reasonOf(state, "en", [own.label])).toContain(own.label);

    // The label alone cannot tell which of two rules matched.
    const boost = { kind: "avoid" as const, labels: [rules[0].label, rules[1].label] };
    const twin = { ...own, label: rules[0].label };
    expect(localizeDemoBoost(boost, [...rules, twin], "en")).toEqual({
      kind: "avoid",
      labels: [rules[0].label, localizeDemoRule(rules[1], "en")],
    });
  });
});

describe("weekly brief", () => {
  const newest = new Date(
    Math.max(
      ...demo.events
        .filter((ev) => ev.login !== demo.config.me)
        .map((ev) => Date.parse(ev.starredAt)),
    ),
  );
  const open = (mode: "demo" | "live", locale: SupportedLocale = "en") => {
    const state = createDemoState();
    state.config.mode = mode;
    render(createElement(WeeklyDigestModal, { locale, state, onClose: vi.fn(), now: newest }));
    return screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
  };

  it("shows real consensus, gems and topics of seven whole days in demo mode", () => {
    const sections = open("demo");
    expect(sections).toEqual(
      expect.arrayContaining(["Consensus of the week", "Hidden gems", "Topics heating up"]),
    );
    expect(screen.getByTestId("digest-headline").textContent).toContain("sketch-svg-match");

    const end = new Date("2026-12-17T00:00:00Z");
    const report = buildWeeklyBriefDeterministic({
      events: demo.events,
      repos: demo.repos,
      decisions: demo.decisions,
      tastemakers: demo.config.tastemakers,
      me: demo.config.me,
      gems: demo.config.gems,
      now: end,
    });
    expect(report.periodStart).toBe("2026-12-10T00:00:00.000Z");
    expect(report.topConsensus.map((item) => [item.fullName, item.starredBy])).toEqual([
      ["made-in-common/sketch-svg-match", ["antfu", "transitive-bullshit"]],
    ]);
    // Both stars are in the snapshot, inside the seven days.
    const stars = demo.events.filter(
      (ev) =>
        ev.repo === "made-in-common/sketch-svg-match" &&
        ev.starredAt > "2026-12-10T00:00:00Z" &&
        ev.starredAt < "2026-12-17T00:00:00Z",
    );
    expect(new Set(stars.map((ev) => ev.login)).size).toBe(2);
    expect(report.hiddenGems).toHaveLength(5);
    expect(report.topicShifts).toHaveLength(5);
  });

  it("keeps counting seven days from the opening moment in live mode", () => {
    const sections = open("live");
    expect(sections).not.toContain("Consensus of the week");
    expect(sections).toContain("Hidden gems");
  });
});
