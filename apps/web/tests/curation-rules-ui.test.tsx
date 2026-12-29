// @vitest-environment happy-dom
/**
 * The auto-curation rules of the Library: preview, custom rules, apply and undo.
 * The view runs against the real store hook, so every write goes through the state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  BUILTIN_CURATION_RULE_TEMPLATES,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type StarEvent,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { applyDecisionNote, applyUndoDecision } from "../src/store/stateTransitions";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView } from "../src/views/LibraryView";

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function repo(name: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName: `acme/${name}`,
    description: `The ${name} project`,
    language: "TypeScript",
    stars: 100,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/acme/${name}`,
    ...patch,
  };
}

const star = (login: string, fullName: string): StarEvent => ({
  login,
  repo: fullName,
  starredAt: "2026-11-01T00:00:00Z",
  starsWhenSeen: null,
});

const REPOS = [
  // Kept, with a note, an own tag and the tag of the Rust rule in another casing.
  repo("engine", { language: "Rust", stars: 9_000 }),
  repo("kernel", { language: "C", stars: 50 }),
  repo("agent", { topics: ["mcp"], stars: 400 }),
  repo("handbook", { topics: ["tutorial"], stars: 70 }),
  repo("fossil", { archived: true }),
  repo("rocket", { stars: 700 }),
  repo("plain"),
];

function libraryState(patch: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(REPOS.map((r) => [r.fullName, r])),
    events: [
      ...REPOS.slice(1).map((r) => star("me", r.fullName)),
      ...["ann", "bob", "cy"].map((login) => star(login, "acme/rocket")),
    ],
    decisions: {
      "acme/engine": {
        repo: "acme/engine",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: "my own thought",
        tags: ["Mine", "Systems"],
      },
    },
    decisionAnnotations: { "acme/kernel": { note: "read later", tags: ["os"] } },
    summaries: {},
    briefs: {},
    starCollections: [
      {
        id: "c1",
        name: "systems",
        createdAt: "2026-12-01T00:00:00Z",
        repoFullNames: ["acme/plain", "acme/kernel"],
      },
    ],
    repoUsageStatus: {},
    releaseRadar: undefined,
    savedViews: undefined,
    ...patch,
  } as AsterismState;
}

const noop = () => undefined;
const EMPTY = {};
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
const http: HttpPort = { request: async () => ({ status: 500, headers: {}, text: "" }) };
const llm = { enabled: false } as LlmClient;
let current: AsterismState;
let manager: ReturnType<typeof useStarManager>;
let editNote: (name: string, note: string, tags: string[]) => void;
const noteCalls = vi.fn();

function Harness({
  initial,
  locale = "en",
  readOnly = false,
}: {
  initial: AsterismState;
  locale?: SupportedLocale;
  readOnly?: boolean;
}) {
  const [state, setState] = useState(initial);
  const stateRef = useRef(state);
  stateRef.current = state;
  current = state;
  const generationRef = useRef(0);
  manager = useStarManager({
    http,
    storage,
    stateRef,
    setState,
    generationRef,
    githubToken: "",
    hasInjectedGithubAuth: false,
    llmClient: llm,
  });
  const slice = useMemo(
    () => ({ ...state, me: state.config.me, getConfig: () => state.config }),
    [state],
  );
  const updateNote = useCallback((name: string, note: string, tags: string[]) => {
    noteCalls(name);
    setState((prev) => applyDecisionNote(prev, name, note, tags));
  }, []);
  editNote = updateNote;
  return (
    <LibraryView
      slice={slice}
      locale={locale}
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={(name) => setState((prev) => applyUndoDecision(prev, name))}
      onUpdateNote={(name) => noteCalls(name)}
      onOpenDrawer={noop}
      starManager={readOnly ? undefined : manager}
    />
  );
}

const opener = () => screen.getByTestId<HTMLButtonElement>("library-organize");
/** Through the Organize menu, which the dialog gives the focus back to. */
function openFromMenu() {
  fireEvent.click(opener());
  const item = screen.getByTestId("library-curation");
  const label = item.textContent;
  fireEvent.click(item);
  return label;
}
const dialog = () => screen.getByTestId("library-curation-dialog");
const button = (name: string | RegExp) =>
  within(dialog()).getByRole<HTMLButtonElement>("button", { name });
const rule = (id: string) => screen.getByTestId(`curation-rule-${id}`);
const toggle = (id: string) =>
  fireEvent.click(within(rule(id)).getByRole<HTMLInputElement>("checkbox"));
const summary = () => screen.getByTestId("curation-summary").textContent;
const status = () => screen.getByTestId("curation-status").textContent;
const tagsOf = (name: string) =>
  current.decisions[name]?.tags ?? current.decisionAnnotations?.[name]?.tags ?? [];
const listOf = (name: string) =>
  current.starCollections?.find((collection) => collection.name === name);

async function open(
  initial = libraryState(),
  props: { locale?: SupportedLocale } = {},
) {
  const view = render(<Harness initial={initial} {...props} />);
  const label = openFromMenu();
  // A lazy chunk: on a loaded machine the first import can outlast the default wait of one second.
  await screen.findByTestId("library-curation-dialog", undefined, { timeout: 10_000 });
  return { ...view, label };
}

function fill(values: Record<string, string>) {
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
  }
}

async function addRule(values: Record<string, string>) {
  fireEvent.click(button("Add rule"));
  fill(values);
  await act(async () => fireEvent.submit(screen.getByTestId("curation-rule-form")));
}

async function apply(name = "Apply") {
  await waitFor(() => expect(button(name).disabled).toBe(false));
  await act(async () => fireEvent.click(button(name)));
}

const RUST = "builtin-rust-systems";
const AGENTS = "builtin-ai-agents";
const LEARNING = "builtin-learning-resources";
const STALE = "builtin-stale-cleanup";
const RISING = "builtin-rising-consensus";

beforeEach(() => noteCalls.mockClear());
afterEach(cleanup);

describe("opening and closing", () => {
  it("opens as a modal dialog that holds the focus", async () => {
    await open();
    expect(dialog().getAttribute("role")).toBe("dialog");
    expect(dialog().getAttribute("aria-modal")).toBe("true");
    expect(dialog().getAttribute("aria-label")).toBe("Auto rules");
    // The focus moves in an effect, which can run after the dialog is in the document.
    await waitFor(() => expect(dialog().contains(document.activeElement)).toBe(true));
  });

  it("closes on Escape, returns the focus and writes nothing", async () => {
    const initial = libraryState();
    await open(initial);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("library-curation-dialog")).toBeNull();
    expect(document.activeElement).toBe(opener());
    expect(current).toBe(initial);
  });

  it("is not available in a read-only library", () => {
    render(<Harness initial={libraryState()} readOnly />);
    expect(opener().disabled).toBe(true);
  });
});

describe("preview", () => {
  it("lists every built-in rule, switched on, with its matches", async () => {
    await open();
    expect(within(dialog()).getAllByRole("checkbox")).toHaveLength(
      BUILTIN_CURATION_RULE_TEMPLATES.length,
    );
    for (const id of [RISING, STALE, AGENTS, LEARNING]) {
      within(rule(id)).getByRole("button", { name: "1 matched" });
    }
    within(rule(RUST)).getByRole("button", { name: "2 matched" });
    expect(summary()).toContain("6 of 7 repositories match");
  });

  it("counts only the labels that are missing, whatever their casing", async () => {
    await open();
    // engine has the tag and lacks the list; kernel has the list and lacks the tag.
    const chips = within(rule(RUST)).getAllByRole("listitem").map((item) => item.textContent);
    expect(chips).toEqual(["Tagsystems+1", "ListSystems+1"]);
    expect(summary()).toContain("Will add 4 tags and 3 list entries to 5 repositories");
  });

  it("follows a rule switch at once, in both directions", async () => {
    await open();
    toggle(RUST);
    await waitFor(() => expect(summary()).toContain("3 tags and 2 list entries to 3 repositories"));
    expect(summary()).toContain("4 of 7");
    within(rule(RUST)).getByText("Off");
    toggle(RUST);
    await waitFor(() => expect(summary()).toContain("4 tags and 3 list entries to 5 repositories"));
  });

  it("cannot be applied while every rule is off", async () => {
    await open();
    for (const { id } of BUILTIN_CURATION_RULE_TEMPLATES) toggle(id);
    await waitFor(() => expect(summary()).toContain("Nothing new to add"));
    expect(button("Apply").disabled).toBe(true);
  });

  it("unfolds the matching repositories of a rule", async () => {
    await open();
    const hits = within(rule(RUST)).getByRole("button", { name: "2 matched" });
    expect(hits.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(hits);
    expect(hits.getAttribute("aria-expanded")).toBe("true");
    const samples = document.getElementById(hits.getAttribute("aria-controls")!)!;
    expect(Array.from(samples.children, (item) => item.textContent).sort()).toEqual([
      "acme/engine",
      "acme/kernel",
    ]);
  });

  it("names a few repositories and counts the rest", async () => {
    const many = Array.from({ length: 8 }, (_, i) => repo(`crate${i}`, { language: "Rust" }));
    await open(
      libraryState({
        repos: Object.fromEntries(many.map((r) => [r.fullName, r])),
        events: many.map((r) => star("me", r.fullName)),
        decisions: {},
      }),
    );
    fireEvent.click(within(rule(RUST)).getByRole("button", { name: "8 matched" }));
    within(rule(RUST)).getByText("and 3 more");
  });

  it("says that the clean-up rule writes nothing", async () => {
    await open();
    within(rule(STALE)).getByText("For review only; writes nothing");
    for (const id of [RISING, RUST, AGENTS, LEARNING]) toggle(id);
    await waitFor(() => expect(summary()).toContain("Nothing new to add"));
    expect(summary()).toContain("1 of 7");
  });

  it("covers the whole library even when a search hides most of it", async () => {
    render(<Harness initial={libraryState()} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "plain" } });
    openFromMenu();
    await screen.findByTestId("library-curation-dialog");
    expect(summary()).toContain("of 7 repositories");
  });

  it("explains an empty library and keeps Apply disabled", async () => {
    await open(libraryState({ repos: {}, events: [], decisions: {}, starCollections: [] }));
    expect(summary()).toContain("Your library is empty");
    expect(button("Apply").disabled).toBe(true);
    expect(within(dialog()).getAllByRole("checkbox")).toHaveLength(5);
  });
});

describe("custom rules", () => {
  it("previews a new rule by language, keyword and stars together", async () => {
    await open();
    await addRule({
      "Rule name": "Big engines",
      Languages: "rust, C",
      Keywords: "engine",
      "Minimum stars": "1000",
      "Add tags": "#Hot Stuff",
      "Add to lists": "Favorites",
    });
    const added = within(rule("custom-1"));
    added.getByText("Big engines");
    added.getByText("Language: rust, C · Keywords: engine · Stars ≥ 1,000");
    added.getByRole("button", { name: "1 matched" });
    // The tag gets the spelling it will be saved with.
    await waitFor(() =>
      expect(added.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
        "Taghot-stuff+1",
        "ListFavorites+1",
      ]),
    );
  });

  it("rejects a rule without a name, a condition, an action or a valid star count", async () => {
    await open();
    await addRule({});
    const alert = () => within(dialog()).getByRole("alert").textContent;
    const submit = () => fireEvent.submit(screen.getByTestId("curation-rule-form"));
    expect(alert()).toBe("Enter a rule name.");
    fill({ "Rule name": "X" });
    submit();
    expect(alert()).toContain("Enter a language, a keyword");
    fill({ "Minimum stars": "-5" });
    submit();
    expect(alert()).toContain("at least one tag or list");
    fill({ "Add tags": "x" });
    submit();
    expect(alert()).toContain("not valid");
    expect(screen.queryByTestId("curation-rule-custom-1")).toBeNull();
  });

  it("edits and deletes a custom rule, but no built-in one", async () => {
    await open();
    await addRule({ "Rule name": "Mine", Keywords: "plain", "Add tags": "a" });
    expect(within(dialog()).getAllByRole("button", { name: /^(Edit|Delete) rule/ })).toHaveLength(2);
    fireEvent.click(button("Edit rule: Mine"));
    fill({ Keywords: "project" });
    await act(async () => fireEvent.submit(screen.getByTestId("curation-rule-form")));
    within(rule("custom-1")).getByRole("button", { name: "7 matched" });
    fireEvent.click(button("Delete rule: Mine"));
    expect(screen.queryByTestId("curation-rule-custom-1")).toBeNull();
    expect(document.activeElement).toBe(button("Add rule"));
  });

  it("keeps rules and switches when the dialog is reopened", async () => {
    await open();
    await addRule({ "Rule name": "Mine", Keywords: "plain", "Add tags": "a" });
    toggle(RUST);
    fireEvent.click(button("Close"));
    openFromMenu();
    await screen.findByTestId("library-curation-dialog");
    rule("custom-1");
    expect(within(rule(RUST)).getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  });
});

describe("applying", () => {
  it("adds the missing tags and keeps every note, tag and decision", async () => {
    const initial = libraryState();
    await open(initial);
    await apply();
    expect(tagsOf("acme/engine")).toEqual(["Mine", "Systems"]);
    expect(tagsOf("acme/kernel")).toEqual(["os", "systems"]);
    expect(tagsOf("acme/agent")).toEqual(["ai-agents"]);
    expect(tagsOf("acme/handbook")).toEqual(["learning"]);
    expect(tagsOf("acme/rocket")).toEqual(["rising"]);
    expect(tagsOf("acme/fossil")).toEqual([]);
    expect(current.decisionAnnotations!["acme/kernel"].note).toBe("read later");
    expect(current.decisions).toEqual(initial.decisions);
    expect(current.events).toBe(initial.events);
    expect(noteCalls).not.toHaveBeenCalled();
  });

  it("fills an existing list of the same name and creates the others", async () => {
    await open();
    await apply();
    expect(current.starCollections).toHaveLength(3);
    expect(listOf("systems")).toMatchObject({
      id: "c1",
      repoFullNames: ["acme/plain", "acme/kernel", "acme/engine"],
    });
    expect(listOf("AI Agents")!.repoFullNames).toEqual(["acme/agent"]);
    expect(listOf("Learning Resources")!.repoFullNames).toEqual(["acme/handbook"]);
  });

  it("reports the result, takes the focus there and has nothing left to add", async () => {
    await open();
    await apply();
    expect(status()).toBe("Added 4 tags and 3 list entries to 5 repositories.");
    expect(document.activeElement).toBe(screen.getByTestId("curation-status"));
    await waitFor(() => expect(summary()).toContain("Nothing new to add"));
    expect(button("Apply").disabled).toBe(true);
    expect(within(rule(AGENTS)).getAllByText("all present")).toHaveLength(2);
  });

  it("writes only what the enabled rules suggest", async () => {
    await open();
    for (const id of [RISING, RUST, LEARNING]) toggle(id);
    await waitFor(() => expect(summary()).toContain("1 tag and 1 list entry to 1 repository"));
    await apply();
    expect(tagsOf("acme/agent")).toEqual(["ai-agents"]);
    expect(tagsOf("acme/kernel")).toEqual(["os"]);
    expect(current.starCollections!.map((c) => c.name)).toEqual(["systems", "AI Agents"]);
  });

  it("tags a repository whose name the importer rejects", async () => {
    const odd = repo("odd", { fullName: "acme/.github", language: "Rust" });
    const initial = libraryState();
    await open({
      ...initial,
      repos: { ...initial.repos, [odd.fullName]: odd },
      events: [...initial.events, star("me", odd.fullName)],
    });
    await apply();
    expect(tagsOf("acme/.github")).toEqual(["systems"]);
    expect(noteCalls).not.toHaveBeenCalled();
  });

  it("does not save starred repositories as kept in a demo session", async () => {
    const initial = libraryState({ demoSeed: true } as Partial<AsterismState>);
    await open({ ...initial, config: { ...initial.config, mode: "demo" } });
    await apply();
    expect(Object.keys(current.decisions)).toEqual(["acme/engine"]);
    expect(tagsOf("acme/agent")).toEqual(["ai-agents"]);
  });
});

describe("undo", () => {
  it("takes back exactly what was added, also after reopening the dialog", async () => {
    const initial = libraryState();
    await open(initial);
    await apply();
    fireEvent.click(button("Close"));
    openFromMenu();
    await screen.findByTestId("library-curation-dialog");
    await act(async () => fireEvent.click(button("Undo")));
    expect(current.decisions).toEqual(initial.decisions);
    expect(current.decisionAnnotations).toEqual(initial.decisionAnnotations);
    expect(current.starCollections).toHaveLength(1);
    expect(current.starCollections![0]).toMatchObject(initial.starCollections![0]);
    expect(status()).toContain("Undone");
    await waitFor(() => expect(button("Apply").disabled).toBe(false));
  });

  it("keeps tags and list members that were added after applying", async () => {
    await open();
    await apply();
    fireEvent.click(button("Close"));
    const row = document.querySelector<HTMLElement>('li[data-repo="acme/agent"]')!;
    expect(row).not.toBeNull();
    const list = listOf("AI Agents")!;
    // The user extends the new list before undoing.
    fireEvent.click(screen.getByTestId(`library-list-${list.id}`));
    await act(async () => manager.bulkAssignStarCollection(list.id, ["acme/plain"], "add"));
    await act(async () => editNote("acme/agent", "", ["ai-agents", "own"]));
    openFromMenu();
    await screen.findByTestId("library-curation-dialog");
    await act(async () => fireEvent.click(button("Undo")));
    expect(tagsOf("acme/agent")).toEqual(["own"]);
    expect(listOf("AI Agents")!.repoFullNames).toEqual(["acme/plain"]);
    expect(listOf("Learning Resources")).toBeUndefined();
  });

  it("takes a large batch back at once, in the same click", async () => {
    const many = Array.from({ length: 600 }, (_, i) => repo(`crate${i}`, { language: "Rust" }));
    await open(
      libraryState({
        repos: Object.fromEntries(many.map((r) => [r.fullName, r])),
        events: many.map((r) => star("me", r.fullName)),
        decisions: {},
        decisionAnnotations: {},
        starCollections: [],
      }),
    );
    await apply();
    fireEvent.click(button("Undo"));
    expect(status()).toContain("Undone");
    expect(noteCalls).not.toHaveBeenCalled();
    expect(current.decisionAnnotations ?? {}).toEqual({});
    expect(current.starCollections).toEqual([]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("library-curation-dialog")).toBeNull();
  });
});

describe("languages", () => {
  it.each(SUPPORTED_LOCALES)("renders in %s with the rule names of that language", async (locale) => {
    const { label } = await open(libraryState(), { locale });
    for (const { id, names } of BUILTIN_CURATION_RULE_TEMPLATES) {
      within(rule(id)).getByRole("checkbox", { name: names[locale] });
    }
    expect(dialog().getAttribute("aria-label")).toBe(label);
    expect(dialog().textContent).not.toMatch(/undefined|\{\w+\}/);
    if (locale !== "en") expect(dialog().textContent).not.toContain("Will add");
  });
});

describe("a library of 5,000 repositories", () => {
  it("is tagged in one bulk write", async () => {
    const many = Array.from({ length: 5_000 }, (_, i) => repo(`crate${i}`, { language: "Rust" }));
    const initial = libraryState({
      repos: Object.fromEntries(many.map((r) => [r.fullName, r])),
      events: many.map((r) => star("me", r.fullName)),
      decisions: {},
      decisionAnnotations: {},
      starCollections: [],
    });
    await open(initial);
    await apply();
    expect(status()).toContain("5,000 tags and 5,000 list entries");
    expect(noteCalls).not.toHaveBeenCalled();
    expect(Object.keys(current.decisionAnnotations!)).toHaveLength(5_000);
    expect(listOf("Systems")!.repoFullNames).toHaveLength(5_000);
  }, 30_000);
});
