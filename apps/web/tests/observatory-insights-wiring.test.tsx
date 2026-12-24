// @vitest-environment happy-dom
/** Topic trends, recap, velocity, license tiers and the checklist, reached through the real App. */
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: null as unknown }));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async () => ({ status: 500, headers: {}, text: "" }),
    },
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
const { paletteActions } = await import("../src/components/CommandPalette");
const { buildRecapEvents } = await import("../src/components/RetrospectiveHost");
const { RECAP_LABEL } = await import("../src/lib/curationLabels");
const { resolveTopicFilter } = await import("../src/lib/topicFilter");
const { buildTopicSignals } = await import("../src/views/people/TopicTrendPanel");
const onboarding = await import("../src/lib/onboarding");
await preloadLazyViews();
// Results are awaited, not assumed: a busy machine may need more than the default second.
configure({ asyncUtilTimeout: 5_000 });

const { ONBOARDING_STORAGE_KEY, readOnboardingState } = onboarding;
const demo = () => store.state as AsterismState;

beforeEach(() => {
  localStorage.clear();
  const base = createDemoState();
  store.state = { ...base, config: { ...base.config, uiLanguage: "en" } };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

async function openTaste() {
  fireEvent.click(screen.getByTestId("nav-people"));
  fireEvent.click(await screen.findByRole("tab", { name: /Taste/ }));
  return screen.findByTestId("topic-trend-matrix");
}

const card = () => screen.queryByTestId("onboarding-checklist-card");

describe("topic trends", () => {
  it("counts followed curators only and joins the repository facts", () => {
    const star = (login: string) => ({ login, repo: "a/b", starredAt: "2026-01-01T00:00:00Z", starsWhenSeen: null });
    const repos = { "a/b": { language: "Rust", topics: ["cli"] } as Repo };
    const people = [{ login: "Ann", note: "", weight: 1 }] as AsterismState["config"]["tastemakers"];
    expect(buildTopicSignals([star("ann"), star("me")], people, repos)).toEqual([
      {
        repoFullName: "a/b",
        curatorLogin: "ann",
        timestamp: "2026-01-01T00:00:00Z",
        language: "Rust",
        topics: ["cli"],
      },
    ]);
  });

  it("maps a slug to the exact language, and anything else to a topic search", () => {
    const repos = { a: { language: "Jupyter Notebook" }, b: { language: "" }, c: { language: "C++" } };
    expect(resolveTopicFilter("jupyter-notebook", repos)).toEqual({ language: "Jupyter Notebook", query: "" });
    expect(resolveTopicFilter("c++", repos)).toEqual({ language: "C++", query: "" });
    expect(resolveTopicFilter("mcp", repos)).toEqual({ language: "", query: "mcp" });
  });

  it("switches the window and leads to the filtered Explore list", async () => {
    await openApp();
    const matrix = await openTaste();
    expect(within(matrix).queryByTestId("topic-trend-empty")).toBeNull();
    fireEvent.click(within(matrix).getByRole("button", { name: "90d" }));
    expect(within(matrix).getByRole("button", { name: "90d" }).getAttribute("aria-pressed")).toBe("true");

    const rows = within(matrix).getAllByTestId("topic-trend-row");
    const languages = new Set(
      Object.values(demo().repos).map((repo) => repo.language?.toLowerCase().replace(/\s+/g, "-")),
    );
    const row = rows.find((el) => !languages.has(el.dataset.topic!))!;
    const topic = row.dataset.topic!;
    fireEvent.click(row);
    const search = (await screen.findByRole("searchbox")) as HTMLInputElement;
    expect(search.value).toBe(topic);
  });

  it("selects the language filter for a language", async () => {
    await openApp();
    const matrix = await openTaste();
    fireEvent.click(within(matrix).getByRole("button", { name: "90d" }));
    const toggle = within(matrix).queryByTestId("topic-trend-toggle");
    if (toggle) fireEvent.click(toggle);
    const byLanguage = new Map(
      Object.values(demo().repos).flatMap(({ language }) =>
        language ? [[language.toLowerCase().replace(/\s+/g, "-"), language] as const] : [],
      ),
    );
    const row = within(matrix)
      .getAllByTestId("topic-trend-row")
      .find((el) => byLanguage.has(el.dataset.topic!))!;
    const language = byLanguage.get(row.dataset.topic!)!;
    fireEvent.click(row);
    expect(((await screen.findByRole("searchbox")) as HTMLInputElement).value).toBe("");
    expect(screen.getAllByRole<HTMLSelectElement>("combobox").map((el) => el.value)).toContain(language);
  });
});

describe("topic without a match on the open tab", () => {
  it("moves on to the hidden gems", async () => {
    await openApp();
    const matrix = await openTaste();
    fireEvent.click(within(matrix).getAllByTestId("topic-trend-row").find((el) => el.dataset.topic === "python")!);
    await screen.findAllByTestId("repo-row");
    expect(screen.getByRole("tab", { name: /Hidden Gems/i }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("observatory recap", () => {
  it("names the entry in every language and keeps English searchable", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"] as const) {
      expect(paletteActions(locale).find(({ id }) => id === "recap")).toMatchObject({
        label: RECAP_LABEL[locale],
        keywords: RECAP_LABEL.en,
      });
    }
  });

  it("joins decisions with their repository, note and curators, without the reader", () => {
    const events = ["ann", "Me"].map((login) => ({
      login,
      repo: "a/b",
      starredAt: "2026-01-01T00:00:00Z",
      starsWhenSeen: null,
    }));
    const [event] = buildRecapEvents(
      {
        events,
        repos: { "a/b": { language: "Go", topics: ["db"], stars: 7 } as Repo },
        decisions: { "a/b": { repo: "a/b", decision: "keep", decidedAt: "2026-01-02T00:00:00Z", note: " x " } },
      },
      "me",
    );
    expect(event).toMatchObject({
      language: "Go",
      topics: ["db"],
      stars: 7,
      curators: ["ann"],
      hasPersonalNote: true,
    });
  });

  it("opens from the taste profile and changes the period", async () => {
    await openApp();
    await openTaste();
    fireEvent.click(screen.getByTestId("open-retrospective"));
    const modal = await screen.findByTestId("retrospective-modal");
    const year = modal.querySelector<HTMLElement>('[data-period="365"]')!;
    fireEvent.click(year);
    expect(year.getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("retrospective-modal")).toBeNull();
  });

  it("opens from the command palette", async () => {
    await openApp();
    fireEvent.click(screen.getByTestId("open-command-palette"));
    const palette = await screen.findByTestId("command-palette");
    fireEvent.change(within(palette).getByRole("combobox"), { target: { value: "recap" } });
    const option = within(palette).getAllByRole("option")[0]!;
    expect(option.dataset.key).toBe("recap");
    fireEvent.click(option);
    await screen.findByTestId("retrospective-modal");
  });
});

describe("drawer", () => {
  async function openFirst(history: Array<{ d: string; s: number }>, license?: string) {
    const base = demo();
    store.state = {
      ...base,
      repos: Object.fromEntries(
        Object.entries(base.repos).map(([name, repo]) => [name, { ...repo, license }]),
      ),
      starHistory: Object.fromEntries(
        Object.keys(base.repos).map((name) => [name.toLowerCase(), history]),
      ),
    };
    await openApp();
    // The rows can be on screen a moment before the window listens for keys.
    return waitFor(() => {
      if (!screen.queryByRole("dialog")) fireEvent.keyDown(window, { key: "Enter" });
      return screen.getByRole("dialog");
    });
  }

  it("shows the license tier and the velocity card from two recorded days on", async () => {
    const drawer = await openFirst([{ d: "2026-01-01", s: 100 }, { d: "2026-01-03", s: 120 }], "GPL-3.0");
    expect((await within(drawer).findByTestId("license-badge")).dataset.tier).toBe("strong_copyleft");
    const velocity = await within(drawer).findByTestId("repo-velocity-card");
    expect(velocity.dataset.phase).not.toBe("insufficient");
    expect(within(velocity).getAllByTestId("velocity-node")).toHaveLength(2);
  });

  it("claims nothing without a license, with one record or with days yet to come", async () => {
    const drawer = await openFirst([{ d: "2026-01-01", s: 100 }, { d: "2999-01-01", s: 120 }]);
    expect(within(drawer).queryByTestId("license-badge")).toBeNull();
    expect(within(drawer).queryByTestId("repo-velocity-card")).toBeNull();
  });
});

describe("onboarding checklist", () => {
  it("starts folded, opens with the focus kept and stays open after a reload", async () => {
    await openApp();
    await waitFor(() => expect(card()?.dataset.collapsed).toBe("true"));
    fireEvent.click(await screen.findByTestId("onboarding-toggle-collapse"));
    await waitFor(() => expect(card()?.dataset.collapsed).toBe("false"));
    expect(document.activeElement).toBe(screen.getByTestId("onboarding-toggle-collapse"));
    cleanup();
    await openApp();
    await waitFor(() => expect(card()?.dataset.collapsed).toBe("false"));
  });

  it("hides for good", async () => {
    await openApp();
    fireEvent.click(await screen.findByTestId("onboarding-dismiss"));
    await waitFor(() => expect(card()).toBeNull());
    expect(document.activeElement?.tagName).toBe("MAIN");
    cleanup();
    await openApp();
    expect(card()).toBeNull();
  });

  it("leads to each step and records what was done", async () => {
    await openApp();
    const act = async (step: string) =>
      fireEvent.click(await screen.findByTestId(`onboarding-action-${step}`));
    fireEvent.click(await screen.findByTestId("onboarding-toggle-collapse"));
    await act("try_command_search");
    fireEvent.keyDown(await screen.findByTestId("command-palette"), { key: "Escape" });
    await act("try_zen_triage");
    expect(readOnboardingState().completedSteps).toMatchObject({
      connect_github: false,
      follow_curators: false,
      try_command_search: true,
      try_zen_triage: true,
      create_passport_or_backup: false,
    });
    await waitFor(() =>
      expect(screen.getByTestId("onboarding-step-try_zen_triage").dataset.completed).toBe("true"),
    );
    await act("create_passport_or_backup");
    await screen.findByTestId("topic-trend-matrix");
    expect(readOnboardingState().completedSteps.create_passport_or_backup).toBe(true);
  });

  it("opens the settings to connect GitHub", async () => {
    await openApp();
    fireEvent.click(await screen.findByTestId("onboarding-toggle-collapse"));
    fireEvent.click(await screen.findByTestId("onboarding-action-connect_github"));
    await waitFor(() =>
      expect(screen.getByTestId("nav-settings").getAttribute("aria-current")).toBe("page"),
    );
  });

  it("is not pushed on somebody who already follows curators, but stays once used", async () => {
    const base = demo();
    store.state = { ...base, config: { ...base.config, mode: "live" } };
    await openApp();
    expect(card()).toBeNull();
    cleanup();
    onboarding.completeOnboardingStep("try_zen_triage");
    await openApp();
    await waitFor(() => expect(card()).not.toBeNull());
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toContain("try_zen_triage");
  });

  it("keeps the choice for the session when nothing can be saved", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await openApp();
    fireEvent.click(await screen.findByTestId("onboarding-dismiss"));
    await waitFor(() => expect(card()).toBeNull());
  });
});
