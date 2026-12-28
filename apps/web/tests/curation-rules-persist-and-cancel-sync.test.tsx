// @vitest-environment happy-dom
/**
 * Stored auto-curation rules, applying and undoing them as one state write, and the button that
 * cancels a running star sync. The App tests run the real store on a fake disk and network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import {
  BUILTIN_CURATION_RULE_TEMPLATES,
  MAX_CURATION_RULES,
  SUPPORTED_LOCALES,
  type AsterismState,
  type CurationRule,
  type HttpRequest,
  type HttpResponse,
  type Repo,
  type SupportedLocale,
  type SyncProgress,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";

// The app loads its views lazily; on a busy machine that can take longer than the default 1 s.
// Waiting ends as soon as the condition holds, so this costs nothing otherwise.
configure({ asyncUtilTimeout: 10_000 });

const disk: { current: unknown; writes: number } = { current: null, writes: 0 };
let respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>;

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => disk.current,
      // Through JSON, like every real storage.
      saveState: async (state: unknown) => {
        disk.current = JSON.parse(JSON.stringify(state));
        disk.writes++;
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: async (req: HttpRequest) => respond(req) },
    bootstrap: async () => ({
      available: true,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: true,
      followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { Sidebar } = await import("../src/components/Sidebar");
const { applyCurationBatch, undoCurationBatch } = await import("../src/store/curationBatch");
const { planResetToDemo } = await import("../src/store/dataSafety");
const { getGistSyncMeta } = await import("../src/store/gistSyncMeta");
const { applyDecisionNote, classifyImportedJson } = await import("../src/store/stateTransitions");
const { compactStateForQuota, migrateAndNormalizeState, validateAndNormalizeImportedState } =
  await import("../src/store/stateMigrations");
const { useAsterism } = await import("../src/store/useAsterism");
await preloadLazyViews();

const T0 = "2026-01-01T00:00:00.000Z";
const NOW = "2026-12-01T00:00:00.000Z";
const LATER = "2026-12-02T00:00:00.000Z";
const RUST = "builtin-rust-systems";

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "Rust",
    stars: 10,
    topics: [],
    createdAt: T0,
    pushedAt: T0,
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

function library(names: string[], patch: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  return migrateAndNormalizeState({
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me", uiLanguage: "en", tastemakers: [] },
    repos: Object.fromEntries(names.map((name) => [name, repo(name)])),
    events: names.map((name) => ({ login: "me", repo: name, starredAt: T0, starsWhenSeen: null })),
    decisions: {},
    summaries: {},
    briefs: {},
    summariesByLang: {},
    briefsByLang: {},
    suggestions: [],
    ...patch,
  });
}

const custom = (n: number, patch: Partial<CurationRule> = {}): CurationRule => ({
  id: `custom-${n}`,
  name: `Rule ${n}`,
  enabled: true,
  conditions: { languages: ["Rust"], minStars: n },
  actions: { addTags: [`tag-${n}`], addCollections: ["Picked"] },
  ...patch,
});

beforeEach(() => {
  localStorage.clear();
  disk.current = null;
  disk.writes = 0;
  respond = () => ({ status: 200, headers: {}, text: "[]" });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------

describe("rules in the state", () => {
  it("keeps valid rules and their switches", () => {
    const curationRules = [custom(1), custom(2, { enabled: false }), custom(3, { stopOnMatch: true })];
    expect(library(["a/a"], { curationRules }).curationRules).toEqual(curationRules);
  });

  it("leaves a state without rules, or with something else in their place, without the field", () => {
    expect("curationRules" in library(["a/a"])).toBe(false);
    for (const broken of [null, 7, "x", {}]) {
      const state = library(["a/a"], { curationRules: broken as never });
      expect("curationRules" in state).toBe(false);
      expect(Object.keys(state.repos)).toEqual(["a/a"]);
    }
  });

  it("drops a damaged rule without its neighbours", () => {
    const damaged = [
      null,
      7,
      [],
      {},
      { ...custom(8), conditions: { minStars: "many" } },
      { ...custom(9), conditions: { unknown: 1 } },
      custom(1, { name: "duplicate id" }),
    ];
    const curationRules = [custom(1), ...damaged, custom(2)] as CurationRule[];
    expect(library([], { curationRules }).curationRules).toEqual([custom(1), custom(2)]);
  });

  it("lets no rule pollute a prototype", () => {
    const raw = `[
      {"id":"__proto__","name":"a","enabled":true,"conditions":{},"actions":{}},
      {"id":"constructor","name":"b","enabled":true,"conditions":{},"actions":{}},
      {"id":"custom-1","name":"c","enabled":true,"__proto__":{"polluted":1},
       "conditions":{"minStars":1},"actions":{"addTags":["__proto__","ok"],"__proto__":{"polluted":1}}},
      {"id":"custom-2","name":"d","enabled":true,"conditions":{"__proto__":{"polluted":1}},"actions":{}}
    ]`;
    const { curationRules } = library([], { curationRules: JSON.parse(raw) as CurationRule[] });
    expect(curationRules!.map((rule) => rule.id)).toEqual(["custom-1"]);
    expect(curationRules![0].actions).toEqual({ addTags: ["ok"] });
    expect("polluted" in curationRules![0]).toBe(false);
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
  });

  it("survives a backup round trip unchanged, at the maximum number of rules", () => {
    const curationRules = Array.from({ length: MAX_CURATION_RULES }, (_, i) => custom(i));
    const state = library(["a/a"], { curationRules });
    const imported = classifyImportedJson(JSON.stringify(state, null, 2));
    expect(imported.kind).toBe("backup");
    const restored = validateAndNormalizeImportedState(copy(state));
    expect(restored.ok && restored.state.curationRules).toEqual(curationRules);
    expect(migrateAndNormalizeState(copy(state))).toEqual(state);
  });

  it("restores a backup in which only the rules are readable", () => {
    const backup = { version: 2, repos: "broken", curationRules: [custom(1)] };
    const restored = validateAndNormalizeImportedState(backup);
    expect(restored.ok && restored.state.curationRules).toEqual([custom(1)]);
  });

  it.each([1, 2, 3] as const)("is never cut when storage is full (level %i)", (level) => {
    const base = library(["a/a"], { curationRules: [custom(1), custom(2, { enabled: false })] });
    const state: AsterismState = {
      ...base,
      summariesByLang: { en: { "a/a": "x" }, ja: { "a/a": "y" } },
      summaries: { "a/a": "x" },
    };
    const compacted = compactStateForQuota(state, level);
    expect(compacted).not.toBe(state);
    expect(compacted.curationRules).toBe(state.curationRules);
  });

  it("makes a reset to the demo ask first", () => {
    expect(planResetToDemo(createDemoState()).needsConfirmation).toBe(false);
    const state = { ...createDemoState(), curationRules: [custom(1)] };
    expect(planResetToDemo(state).needsConfirmation).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("one batch, one transition", () => {
  const ids = (key: string) => `new-${key}`;
  const mixed = () =>
    library(["a/a", "b/b", "c/c"], {
      decisions: {
        "a/a": { repo: "a/a", decision: "keep", decidedAt: T0, note: "mine", tags: ["Own"] },
        "b/b": { repo: "b/b", decision: "keep", decidedAt: T0 },
      },
      decisionAnnotations: { "c/c": { note: "later" } },
      starCollections: [
        { id: "c1", name: "Systems", createdAt: T0, updatedAt: T0, repoFullNames: ["c/c", "a/a"] },
      ],
    });
  const additions = ["A/A", "b/b", "c/c"].map((fullName) => ({
    fullName,
    tags: ["own", "new"],
    lists: ["systems", "Fresh"],
  }));

  it("adds only what is missing and leaves its input alone", () => {
    const state = mixed();
    const frozen = copy(state);
    const { state: next, run } = applyCurationBatch(state, additions, NOW, ids);
    expect(state).toEqual(frozen);
    expect(next.decisions["a/a"]).toMatchObject({ note: "mine", tags: ["Own", "new"] });
    expect(next.decisionAnnotations!["c/c"]).toEqual({ note: "later", tags: ["own", "new"] });
    expect(next.starCollections!.map((c) => c.repoFullNames)).toEqual([
      ["c/c", "a/a", "b/b"],
      ["A/A", "b/b", "c/c"],
    ]);
    expect(run.totals).toEqual({ tags: 5, placements: 4, repos: 3 });
  });

  it("returns the same state when nothing is missing", () => {
    const { state } = applyCurationBatch(mixed(), additions, NOW, ids);
    expect(applyCurationBatch(state, additions, LATER, ids).state).toBe(state);
  });

  it("restores every row exactly, down to a field that did not exist", () => {
    const state = mixed();
    const { state: next, run } = applyCurationBatch(state, additions, NOW, ids);
    const undone = undoCurationBatch(next, run, LATER);
    expect(undone.decisions).toStrictEqual(state.decisions);
    expect(undone.decisionAnnotations).toStrictEqual(state.decisionAnnotations);
    expect(undone.starCollections).toEqual([{ ...state.starCollections![0], updatedAt: LATER }]);
    expect(undone.repos).toBe(state.repos);
    expect(undone.events).toBe(state.events);
  });

  it("keeps what the user edited in between", () => {
    const { state: applied, run } = applyCurationBatch(mixed(), additions, NOW, ids);
    let next = applyDecisionNote(applied, "a/a", "rewritten", ["Own", "new", "extra"], LATER);
    next = {
      ...next,
      starCollections: next.starCollections!.map((c) =>
        c.name === "Fresh" ? { ...c, repoFullNames: [...c.repoFullNames, "z/z"] } : c,
      ),
    };
    const undone = undoCurationBatch(next, run, LATER);
    expect(undone.decisions["a/a"]).toMatchObject({ note: "rewritten", tags: ["Own", "extra"] });
    expect(undone.starCollections!.map((c) => [c.name, c.repoFullNames])).toEqual([
      ["Systems", ["c/c", "a/a"]],
      ["Fresh", ["z/z"]],
    ]);
  });

  it("dates the undo for gist sync, so that another copy cannot bring the labels back", () => {
    const { state, run } = applyCurationBatch(mixed(), additions, NOW, ids);
    const meta = getGistSyncMeta(undoCurationBatch(state, run, LATER));
    expect(meta.noteEditedAt).toEqual({ "a/a": LATER, "b/b": LATER });
    expect(meta.removedCollections).toEqual([{ id: "new-fresh", removedAt: LATER }]);
  });

  it("applies to and restores 5,000 repositories without a slow path", () => {
    const names = Array.from({ length: 5_000 }, (_, i) => `acme/crate-${i}`);
    const state = library(names, {
      decisions: Object.fromEntries(
        names.slice(0, 2_500).map((name) => [
          name,
          { repo: name, decision: "keep" as const, decidedAt: T0, note: "n", tags: ["own"] },
        ]),
      ),
    });
    const all = names.map((fullName) => ({ fullName, tags: ["systems"], lists: ["Systems"] }));
    const timed = <T,>(task: () => T): [T, number] => {
      // Fastest of three runs: the cost of the work, not of a busy machine.
      let result!: T;
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        result = task();
        best = Math.min(best, performance.now() - start);
      }
      return [result, best];
    };
    const [{ state: next, run }, applyMs] = timed(() => applyCurationBatch(state, all, NOW, ids));
    const [undone, undoMs] = timed(() => undoCurationBatch(next, run, LATER));
    console.info(`5,000 repositories: apply ${applyMs.toFixed(1)} ms, undo ${undoMs.toFixed(1)} ms`);
    expect(run.totals).toEqual({ tags: 5_000, placements: 5_000, repos: 5_000 });
    expect(undone.decisions).toStrictEqual(state.decisions);
    expect(undone.decisionAnnotations).toBeUndefined();
    expect(undone.starCollections).toEqual([]);
    // Well under 100 ms each when idle; the limit leaves room for a fully loaded CI machine.
    expect(applyMs).toBeLessThan(1_000);
    expect(undoMs).toBeLessThan(1_000);
  });
});

// ---------------------------------------------------------------------------

describe("the store", () => {
  async function store(state: AsterismState) {
    disk.current = state;
    let renders = 0;
    const hook = renderHook(() => {
      renders++;
      return useAsterism();
    });
    await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
    await act(async () => {});
    return { app: () => hook.result.current, renders: () => renders };
  }

  it("applies and undoes 5,000 repositories with one render each", async () => {
    const names = Array.from({ length: 5_000 }, (_, i) => `acme/crate-${i}`);
    const { app, renders } = await store(library(names));
    const before = app().state;
    let count = renders();
    let run!: ReturnType<ReturnType<typeof app>["applyCuration"]>;
    act(() => {
      run = app().applyCuration(names.map((fullName) => ({ fullName, tags: ["x"], lists: ["X"] })));
    });
    expect(renders() - count).toBe(1);
    expect(Object.keys(app().state.decisionAnnotations!)).toHaveLength(5_000);
    count = renders();
    act(() => app().undoCuration(run));
    expect(renders() - count).toBe(1);
    expect(app().state.decisionAnnotations).toEqual(before.decisionAnnotations);
    expect(app().state.starCollections).toEqual([]);
  }, 30_000);

  it("merges two batches of the same tick and can undo the second one", async () => {
    const { app } = await store(library(["a/a"]));
    const batch = (tag: string) => [{ fullName: "a/a", tags: [tag], lists: ["L"] }];
    let second!: ReturnType<ReturnType<typeof app>["applyCuration"]>;
    act(() => {
      app().applyCuration(batch("one"));
      second = app().applyCuration(batch("two"));
    });
    expect(app().state.decisionAnnotations!["a/a"].tags).toEqual(["one", "two"]);
    expect(app().state.starCollections).toHaveLength(1);
    act(() => app().undoCuration(second));
    expect(app().state.decisionAnnotations!["a/a"].tags).toEqual(["one"]);
  });
});

// ---------------------------------------------------------------------------

describe("the rules dialog in the app", () => {
  const NAMES = ["acme/engine", "acme/kernel"];
  const dialog = () => screen.getByTestId("library-curation-dialog");
  const button = (name: string) => within(dialog()).getByRole<HTMLButtonElement>("button", { name });
  const checkbox = (id: string) =>
    within(screen.getByTestId(`curation-rule-${id}`)).getByRole<HTMLInputElement>("checkbox");

  async function openRules() {
    fireEvent.click(await screen.findByTestId("nav-library"));
    fireEvent.click(await screen.findByTestId("library-organize"));
    fireEvent.click(screen.getByTestId("library-curation"));
    // A lazy chunk: on a loaded machine the first import can outlast the default wait of one second.
    await screen.findByTestId("library-curation-dialog", {}, { timeout: 10_000 });
  }
  async function addRule(name: string) {
    fireEvent.click(button("Add rule"));
    for (const [label, value] of [["Rule name", name], ["Languages", "Rust"], ["Add tags", "mine"]]) {
      fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
    }
    await act(async () => fireEvent.submit(screen.getByTestId("curation-rule-form")));
  }
  const stored = () => (disk.current as AsterismState).curationRules;
  async function saved() {
    await waitFor(() => expect(stored()).toBeDefined());
  }

  it("keeps a custom rule and a switched-off built-in rule after leaving the Library", async () => {
    disk.current = library(NAMES);
    render(<App />);
    await openRules();
    await addRule("Mine");
    fireEvent.click(checkbox(RUST));
    fireEvent.click(button("Close"));
    fireEvent.click(screen.getByTestId("nav-people"));
    expect(screen.queryByTestId("library-organize")).toBeNull();
    await openRules();
    expect(checkbox("custom-1").checked).toBe(true);
    expect(checkbox(RUST).checked).toBe(false);
  }, 30_000);

  it("keeps them after a reload, and the deletion of a rule too", async () => {
    disk.current = library(NAMES);
    render(<App />);
    await openRules();
    await addRule("Mine");
    await addRule("Second");
    fireEvent.click(checkbox(RUST));
    fireEvent.click(button("Delete rule: Second"));
    await waitFor(() => expect(stored()?.find((rule) => rule.id === RUST)?.enabled).toBe(false));
    cleanup();
    render(<App />);
    await openRules();
    within(screen.getByTestId("curation-rule-custom-1")).getByText("Mine");
    expect(screen.queryByTestId("curation-rule-custom-2")).toBeNull();
    expect(checkbox(RUST).checked).toBe(false);
  }, 30_000);

  it("stores nothing until a rule is changed", async () => {
    disk.current = library(NAMES);
    render(<App />);
    await openRules();
    fireEvent.click(button("Close"));
    expect(stored()).toBeUndefined();
  }, 30_000);

  it("adds built-in rules that are not stored yet and uses their current content", async () => {
    const outdated = { ...custom(1), id: RUST, name: "Old wording", enabled: false };
    disk.current = library(NAMES, { curationRules: [custom(1), outdated] });
    render(<App />);
    await openRules();
    expect(within(dialog()).getAllByRole("checkbox")).toHaveLength(
      BUILTIN_CURATION_RULE_TEMPLATES.length + 1,
    );
    expect(checkbox(RUST).checked).toBe(false);
    expect(dialog().textContent).not.toContain("Old wording");
  }, 30_000);

  it("loses no custom rule when the list is full", async () => {
    const curationRules = Array.from({ length: MAX_CURATION_RULES }, (_, i) => custom(i + 1));
    disk.current = library(NAMES, { curationRules });
    render(<App />);
    await openRules();
    fireEvent.click(checkbox("custom-1"));
    const first = () => stored()?.[0];
    await waitFor(() => expect(first()?.enabled).toBe(false));
    expect(stored()).toHaveLength(MAX_CURATION_RULES);
    expect(button("Add rule").disabled).toBe(true);
  }, 30_000);

  it("keeps conditions of an imported rule that the form does not show", async () => {
    const rule = custom(1, {
      stopOnMatch: true,
      conditions: { languages: ["Rust"], archived: false, topicsAny: ["cli"] },
      actions: { addTags: ["a"], priorityDelta: 5 },
    });
    disk.current = library(NAMES, { curationRules: [rule] });
    render(<App />);
    await openRules();
    fireEvent.click(button("Edit rule: Rule 1"));
    fireEvent.change(within(dialog()).getByLabelText("Rule name"), { target: { value: "Renamed" } });
    await act(async () => fireEvent.submit(screen.getByTestId("curation-rule-form")));
    const edited = () => stored()?.find(({ id }) => id === "custom-1");
    await waitFor(() => expect(edited()?.name).toBe("Renamed"));
    expect(edited()).toEqual({ ...rule, name: "Renamed" });
  }, 30_000);

  it("applies and undoes through the app, and the rules outlive the undo", async () => {
    disk.current = library(NAMES);
    render(<App />);
    await openRules();
    await addRule("Mine");
    await waitFor(() => expect(button("Apply").disabled).toBe(false));
    fireEvent.click(button("Apply"));
    expect(screen.getByTestId("curation-status").textContent).toContain("Added 4 tags");
    fireEvent.click(button("Undo"));
    expect(screen.getByTestId("curation-status").textContent).toContain("Undone");
    await saved();
    await waitFor(() => expect((disk.current as AsterismState).starCollections).toEqual([]));
    expect((disk.current as AsterismState).decisionAnnotations).toBeUndefined();
    expect(stored()!.some((rule) => rule.id === "custom-1")).toBe(true);
  }, 30_000);
});

// ---------------------------------------------------------------------------

describe("cancelling a sync from the sidebar", () => {
  const LABELS: Record<SupportedLocale, string> = {
    en: "Cancel sync",
    "zh-TW": "取消同步",
    "zh-CN": "取消同步",
    ja: "同期をキャンセル",
    ko: "동기화 취소",
  };
  const progress = (phase: SyncProgress["phase"]): SyncProgress => ({
    phase,
    completed: 1,
    total: 4,
    newEvents: 0,
    requests: 0,
    cacheHits: 0,
    remaining: null,
    message: "",
  });
  const noop = () => {};
  const sidebar = (
    phase: SyncProgress["phase"],
    onCancelSync?: () => void,
    locale: SupportedLocale = "en",
  ) => (
    <Sidebar
      active="explore"
      onSelect={noop}
      mode="live"
      me="me"
      counts={{ explore: 1, saved: 1, people: 1 }}
      lastSyncedAt={null}
      syncProgress={progress(phase)}
      syncError={null}
      onSync={noop}
      onCancelSync={onCancelSync}
      theme="dark"
      onToggleTheme={noop}
      onOpenShortcuts={noop}
      onOpenSearch={noop}
      locale={locale}
      onSetUiLanguage={noop}
    />
  );
  const IDS = ["cancel-sync", "cancel-sync-mobile"] as const;

  it("shows no button unless a sync is running and can be cancelled", () => {
    const { rerender } = render(sidebar("running"));
    const none = () => IDS.forEach((id) => expect(screen.queryByTestId(id)).toBeNull());
    none();
    for (const phase of ["idle", "done", "error"] as const) {
      rerender(sidebar(phase, noop));
      none();
    }
    rerender(sidebar("running", noop));
    IDS.forEach((id) => screen.getByTestId(id));
  });

  it.each(IDS)("calls onCancelSync once per click on %s", (id) => {
    const onCancel = vi.fn();
    render(sidebar("running", onCancel));
    fireEvent.click(screen.getByTestId(id));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each(SUPPORTED_LOCALES)("is a named, icon-only button in %s", (locale) => {
    render(sidebar("running", noop, locale));
    for (const id of IDS) {
      const button = screen.getByTestId<HTMLButtonElement>(id);
      expect(button.tagName).toBe("BUTTON");
      expect(button.type).toBe("button");
      expect(button.disabled).toBe(false);
      expect(button.tabIndex).toBe(0);
      expect(button.getAttribute("aria-label")).toBe(LABELS[locale]);
      // WCAG 2.5.3: no visible text that the name could contradict; the tooltip equals the name.
      expect(button.textContent).toBe("");
      expect(button.title).toBe(LABELS[locale]);
    }
  });

  it("adds one control to the phone shell, and only while a sync runs", () => {
    const { container, rerender } = render(sidebar("idle", noop));
    const controls = () => container.querySelectorAll("header button, header select").length;
    expect(controls()).toBe(5);
    rerender(sidebar("running", noop));
    expect(controls()).toBe(6);
    rerender(sidebar("done", noop));
    expect(controls()).toBe(5);
  });

  it.each([
    ["cancel-sync", 'aside button[aria-label="Sync Stars"]'],
    // The tab bar has no sync button: the current view is the nearest place to go on from.
    ["cancel-sync-mobile", 'header [aria-current="page"]'],
  ])("hands the focus of %s on when it disappears", (id, target) => {
    const { container, rerender } = render(sidebar("running", noop));
    const button = screen.getByTestId(id);
    button.focus();
    fireEvent.click(button);
    rerender(sidebar("idle", noop));
    const next = container.querySelector(target);
    expect(next).not.toBeNull();
    expect(document.activeElement).toBe(next);
  });

  it("stops the running sync of the app without an error", async () => {
    disk.current = library(["a/a"]);
    let signal: AbortSignal | undefined;
    respond = (req) => {
      if (!req.url.includes("/starred")) return { status: 200, headers: {}, text: "[]" };
      signal = req.signal;
      return new Promise((_, reject) => {
        req.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    };
    render(<App />);
    const utilities = await screen.findByTestId("sidebar-sync");
    await act(async () => {});
    fireEvent.click(within(utilities).getByRole("button", { name: "Sync Stars" }));
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getByTestId("cancel-sync"));
    expect(signal!.aborted).toBe(true);
    await act(async () => {});
    expect(screen.queryByTestId("cancel-sync")).toBeNull();
    expect(screen.queryByTestId("sync-orbit")).toBeNull();
    expect(utilities.textContent).not.toContain("failed");
    expect(document.querySelector(".toast-pill")).toBeNull();
  }, 30_000);
});
