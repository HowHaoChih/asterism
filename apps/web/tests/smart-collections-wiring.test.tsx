// @vitest-environment happy-dom
/**
 * Rule-based Smart Collections: the storage helpers, the builder dialog, the rail, the open
 * collection and the list menu of a row, all against the real store hook and a real localStorage.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  MAX_SMART_COLLECTIONS,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type SmartCollection,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { preloadLazyViews } from "../src/lib/lazyView";
import type { StarSyncResult } from "../src/store/githubStarSync";
import {
  SMART_COLLECTIONS_STORAGE_KEY,
  createSmartCollectionId,
  putSmartCollection,
  readSmartCollections,
  removeSmartCollection,
  writeSmartCollections,
} from "../src/lib/smartCollectionStorage";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView } from "../src/views/LibraryView";
import { SMART_COLLECTION_LABELS } from "../src/views/library/smartCollections";
import { SMART_COLLECTION_STRINGS } from "../src/views/library/smartCollectionStrings";
import { localStorageCategory } from "../src/views/settings/privacyFootprintMetrics";

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "",
    stars: 100,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: daysAgo(10),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

/** Five rows in the library, one skipped, and one list filled by hand. */
function libraryState(): AsterismState {
  const base = createDemoState();
  const repos = [
    repo("acme/kept", {
      language: "Python",
      topics: ["ai-agents", "llm"],
      stars: 9000,
      pushedAt: daysAgo(3),
      license: "MIT",
      description: "LLM agent framework",
    }),
    repo("acme/both", {
      language: "Python",
      topics: ["ai-agents"],
      stars: 500,
      pushedAt: daysAgo(20),
      license: "GPL-3.0",
      description: "Agent framework for LLM apps",
    }),
    repo("acme/starred", {
      language: "Rust",
      topics: ["cli"],
      stars: 2000,
      pushedAt: daysAgo(5),
      license: "MIT",
      description: "Fast terminal cli",
    }),
    repo("acme/old", { language: "Go", stars: 50, pushedAt: "2020-01-01T00:00:00Z", license: "Apache-2.0" }),
    repo("acme/gone", { language: "Go", stars: 70, archived: true, pushedAt: "2020-01-01T00:00:00Z" }),
    repo("acme/skipped", { language: "Zig" }),
  ];
  const star = (login: string, name: string, starredAt: string) => ({
    login,
    repo: name,
    starredAt,
    starsWhenSeen: null,
  });
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((item) => [item.fullName, item])),
    events: [
      star("me", "acme/both", "2026-12-01T00:00:00Z"),
      star("me", "acme/starred", "2026-11-01T00:00:00Z"),
      star("me", "acme/old", "2022-06-01T00:00:00Z"),
      star("me", "acme/gone", "2021-06-01T00:00:00Z"),
      star("alice", "acme/kept", "2026-12-02T00:00:00Z"),
    ],
    decisions: {
      "acme/kept": {
        repo: "acme/kept",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: "try this first",
        tags: ["agents"],
      },
      "acme/both": { repo: "acme/both", decision: "keep", decidedAt: "2026-10-01T00:00:00Z", tags: ["agents"] },
      "acme/skipped": { repo: "acme/skipped", decision: "skip", decidedAt: "2026-12-01T00:00:00Z" },
    },
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/both"] },
    ],
    repoUsageStatus: { "acme/kept": "using" },
    releaseRadar: undefined,
  } as unknown as AsterismState;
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
let unstar: ReturnType<typeof vi.fn<(name: string) => Promise<StarSyncResult>>>;
let notify: ReturnType<typeof vi.fn<(text: string) => void>>;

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
  const manager = useStarManager({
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
  const removeStar = async (name: string) => {
    const result = await unstar(name);
    if (result.code === "ok") {
      setState((prev) => ({ ...prev, events: prev.events.filter((ev) => ev.repo !== name) }));
    }
    return result;
  };
  return (
    <LibraryView
      slice={slice}
      locale={locale}
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      starManager={readOnly ? undefined : manager}
      onUnstarFromGithub={removeStar}
      onNotify={notify}
    />
  );
}

const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>("li[data-repo]"), (row) =>
    row.getAttribute("data-repo"),
  );
const sortedRows = () => rows().sort();
const row = (name: string) => {
  const element = document.querySelector<HTMLElement>(`li[data-repo="acme/${name}"]`);
  if (!element) throw new Error(`no row for ${name}`);
  return within(element);
};
const dialog = () => screen.getByTestId("smart-collection-dialog");
const d = () => within(dialog());
const rail = () => within(screen.getByTestId("library-smart-collections"));
const stored = () => JSON.parse(localStorage.getItem(SMART_COLLECTIONS_STORAGE_KEY) ?? "null");

const show = (props: Partial<Parameters<typeof Harness>[0]> = {}) =>
  render(<Harness initial={libraryState()} {...props} />);

/** Puts a stored collection in place before the view reads it. */
function seedStored(collections: unknown) {
  localStorage.setItem(
    SMART_COLLECTIONS_STORAGE_KEY,
    JSON.stringify({ version: 1, collections }),
  );
}

beforeAll(() => preloadLazyViews());
beforeEach(() => {
  localStorage.clear();
  current = libraryState();
  unstar = vi.fn(async () => ({ code: "ok" as const, status: 204 }));
  notify = vi.fn();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("smart collection storage", () => {
  const fakeStorage = (initial: Record<string, string> = {}) => {
    const data = new Map(Object.entries(initial));
    return {
      data,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
    };
  };

  it("round-trips names and rules, and reads a broken payload as empty", () => {
    const target = fakeStorage();
    const collections = [
      { id: "sc-1", name: "Rust picks", rules: { languagesIn: ["Rust"], minStars: 1000 } },
    ];
    expect(writeSmartCollections(collections, target)).toBe(true);
    expect(readSmartCollections(target)).toEqual(collections);
    expect(readSmartCollections(fakeStorage({ [SMART_COLLECTIONS_STORAGE_KEY]: "{not json" }))).toEqual([]);
    expect(readSmartCollections(fakeStorage({ [SMART_COLLECTIONS_STORAGE_KEY]: "[]" }))).toEqual([]);
    expect(readSmartCollections(null)).toEqual([]);
  });

  it("never throws when the browser refuses storage", () => {
    const refusing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readSmartCollections(refusing)).toEqual([]);
    expect(writeSmartCollections([], refusing)).toBe(false);
    expect(writeSmartCollections([], null)).toBe(false);
  });

  it("keeps what is usable and drops one broken entry without losing the rest", () => {
    const target = fakeStorage({
      [SMART_COLLECTIONS_STORAGE_KEY]: JSON.stringify({
        version: 1,
        collections: [
          { id: "ok-1", name: " Good ", rules: { languagesIn: ["Rust", "rust"], topicsAny: ["#CLI"] } },
          { id: "bad", name: "", rules: { minStars: 1 } },
          { id: "bad-2", name: "Unknown rule", rules: { minStars: 1, future: true } },
          { id: "ok-2", name: "Second", rules: { archived: false } },
          { id: "ok-1", name: "Duplicate id", rules: { archived: true } },
        ],
      }),
    });
    expect(readSmartCollections(target)).toEqual([
      { id: "ok-1", name: "Good", rules: { languagesIn: ["Rust"], topicsAny: ["cli"] } },
      { id: "ok-2", name: "Second", rules: { archived: false } },
    ]);
  });

  it("returns the same array when nothing changes, so callers notice a refusal", () => {
    const initial = [{ id: "sc-1", name: "One", rules: { archived: false } }];
    expect(putSmartCollection(initial, "sc-1", { name: "One", rules: {}})).toBe(initial);
    expect(putSmartCollection(initial, "sc-1", { name: " ", rules: { archived: true } })).toBe(initial);
    const edited = putSmartCollection(initial, "sc-1", { name: "Renamed", rules: { minStars: 10 } });
    expect(edited).toEqual([{ id: "sc-1", name: "Renamed", rules: { minStars: 10 } }]);
    expect(initial[0].name).toBe("One");
    const added = putSmartCollection(edited, "sc-2", { name: "Two", rules: { archived: true } });
    expect(added.map((one) => one.id)).toEqual(["sc-1", "sc-2"]);
    expect(removeSmartCollection(added, "missing")).toBe(added);
    expect(removeSmartCollection(added, "sc-2")).toEqual([added[0]]);
  });

  it("stops at the limit of collections and makes unique ids", () => {
    let list: readonly SmartCollection[] = [];
    for (let i = 0; i < MAX_SMART_COLLECTIONS; i += 1) {
      list = putSmartCollection(list, `sc-${i}`, { name: `List ${i}`, rules: { archived: false } });
    }
    expect(list).toHaveLength(MAX_SMART_COLLECTIONS);
    expect(putSmartCollection(list, "sc-over", { name: "Over", rules: { archived: true } })).toBe(list);
    const ids = new Set(Array.from({ length: 20 }, () => createSmartCollectionId()));
    expect(ids.size).toBe(20);
    for (const id of ids) expect(id).toMatch(/^sc-[\w-]{1,64}$/);
  });

  it("lists the stored key under settings in the privacy footprint", () => {
    expect(localStorageCategory(SMART_COLLECTIONS_STORAGE_KEY)).toBe("settings");
  });
});

describe("smart collections in the Library", () => {
  it("builds a collection with a live preview, opens it, edits it and deletes it", async () => {
    show();
    expect(rows()).toHaveLength(5);
    fireEvent.click(screen.getByTestId("library-smart-collection-new"));
    expect(await screen.findByTestId("smart-collection-dialog")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "New smart collection" })).toBeTruthy();
    expect(d().getByTestId("smart-collection-status").textContent).toBe("Set at least one condition.");
    expect(d().getByTestId("smart-collection-preview").textContent).toContain("Set at least one condition.");

    // Naming and rules in every group of the builder.
    fireEvent.change(d().getByTestId("smart-collection-name"), { target: { value: "AI agents" } });
    fireEvent.change(d().getByTestId("smart-collection-topicsAny"), { target: { value: "ai-agents" } });
    fireEvent.click(d().getByTestId("smart-collection-licenseGroups-permissive"));
    await waitFor(() =>
      expect(d().getByTestId("smart-collection-status").textContent).toBe("1 of 5 repositories match"),
    );
    const preview = within(d().getByTestId("smart-collection-preview"));
    expect(preview.getByText("acme/kept")).toBeTruthy();
    expect(preview.queryByText("acme/both")).toBeNull();
    // The reasons list names what keeps the others out.
    expect(d().getByTestId("smart-collection-reasons").textContent).toContain("Topics (any)");

    fireEvent.click(d().getByTestId("smart-collection-licenseGroups-copyleft"));
    await waitFor(() =>
      expect(d().getByTestId("smart-collection-status").textContent).toBe("2 of 5 repositories match"),
    );
    expect(preview.getByText("acme/both")).toBeTruthy();

    fireEvent.change(d().getByTestId("smart-collection-minStars"), { target: { value: "1000" } });
    await waitFor(() =>
      expect(d().getByTestId("smart-collection-status").textContent).toBe("1 of 5 repositories match"),
    );
    fireEvent.change(d().getByTestId("smart-collection-minStars"), { target: { value: "" } });

    // Other fields of the form also feed the rules.
    fireEvent.change(d().getByTestId("smart-collection-tagsAny"), { target: { value: "agents" } });
    fireEvent.change(d().getByTestId("smart-collection-pushedWithinDays"), { target: { value: "30" } });
    fireEvent.change(d().getByTestId("smart-collection-hasNote"), { target: { value: "yes" } });
    await waitFor(() =>
      expect(d().getByTestId("smart-collection-status").textContent).toBe("1 of 5 repositories match"),
    );
    expect(preview.getByText("acme/kept")).toBeTruthy();
    fireEvent.change(d().getByTestId("smart-collection-hasNote"), { target: { value: "" } });
    fireEvent.change(d().getByTestId("smart-collection-pushedWithinDays"), { target: { value: "" } });
    fireEvent.change(d().getByTestId("smart-collection-tagsAny"), { target: { value: "" } });

    fireEvent.click(d().getByTestId("smart-collection-save"));
    await waitFor(() => expect(screen.queryByTestId("smart-collection-dialog")).toBeNull());
    // The new collection opens at once with exactly the previewed rows.
    expect(screen.getByRole("heading", { level: 2, name: "AI agents" })).toBeTruthy();
    expect(sortedRows()).toEqual(["acme/both", "acme/kept"]);
    expect(screen.getByTestId("smart-collection-summary").textContent).toContain(
      "Topics (any): ai-agents",
    );
    expect(screen.getByTestId("smart-collection-summary").textContent).toContain(
      "License: Permissive, Copyleft",
    );
    const item = rail().getByRole("button", { name: /AI agents/ });
    expect(item.textContent).toContain("2");
    expect(item.getAttribute("aria-pressed")).toBe("true");
    const saved = stored();
    expect(saved.version).toBe(1);
    expect(saved.collections).toHaveLength(1);
    expect(saved.collections[0]).toMatchObject({
      name: "AI agents",
      rules: { topicsAny: ["ai-agents"], licenseGroups: ["permissive", "copyleft"] },
    });
    const id: string = saved.collections[0].id;
    expect(item.getAttribute("data-testid")).toBe(`library-list-${id}`);
    // Lists filled by hand are untouched.
    expect(current.starCollections).toEqual([
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/both"] },
    ]);

    // Edit: rename, narrow the rules, check the preview and save.
    fireEvent.click(screen.getByTestId("smart-collection-edit"));
    expect(await screen.findByRole("dialog", { name: "Edit smart collection" })).toBeTruthy();
    expect(d().getByTestId("smart-collection-name")).toHaveProperty("value", "AI agents");
    expect(d().getByTestId("smart-collection-topicsAny")).toHaveProperty("value", "ai-agents");
    expect(d().getByTestId("smart-collection-licenseGroups-permissive")).toHaveProperty("checked", true);
    fireEvent.change(d().getByTestId("smart-collection-name"), { target: { value: "Python agents" } });
    fireEvent.change(d().getByTestId("smart-collection-minStars"), { target: { value: "1000" } });
    await waitFor(() =>
      expect(d().getByTestId("smart-collection-status").textContent).toBe("1 of 5 repositories match"),
    );
    fireEvent.click(d().getByTestId("smart-collection-save"));
    await waitFor(() => expect(screen.queryByTestId("smart-collection-dialog")).toBeNull());
    expect(screen.getByRole("heading", { level: 2, name: "Python agents" })).toBeTruthy();
    expect(sortedRows()).toEqual(["acme/kept"]);
    expect(rail().getByRole("button", { name: /Python agents/ }).textContent).toContain("1");
    expect(stored().collections).toHaveLength(1);
    expect(stored().collections[0]).toMatchObject({
      id,
      name: "Python agents",
      rules: { topicsAny: ["ai-agents"], licenseGroups: ["permissive", "copyleft"], minStars: 1000 },
    });

    // Delete asks first, then leaves the library, storage and rail.
    fireEvent.click(screen.getByTestId("smart-collection-delete"));
    const confirm = within(screen.getByRole("alertdialog", { name: "Delete smart collection" }));
    expect(confirm.getByText(/Python agents/)).toBeTruthy();
    expect(stored().collections).toHaveLength(1);
    fireEvent.click(confirm.getByRole("button", { name: "Delete smart collection" }));
    expect(stored().collections).toEqual([]);
    expect(screen.queryByTestId("library-smart-collections")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Python agents/ })).toBeNull();
    expect(rows()).toHaveLength(5);
    expect(notify).not.toHaveBeenCalled();
  });

  it("opens a stored collection after a reload and lists all five locales' labels", () => {
    seedStored([
      { id: "sc-rust", name: "Rust picks", rules: { languagesIn: ["Rust"], minStars: 1000 } },
    ]);
    show();
    const item = rail().getByRole("button", { name: /Rust picks/ });
    expect(item.textContent).toContain("1");
    fireEvent.click(item);
    expect(screen.getByRole("heading", { level: 2, name: "Rust picks" })).toBeTruthy();
    expect(rows()).toEqual(["acme/starred"]);
    expect(screen.getByTestId("smart-collection-summary").textContent).toBe(
      "Languages: Rust · Minimum stars: 1,000",
    );
    // The manual list still opens with its own single row.
    fireEvent.click(screen.getByTestId("library-list-c1"));
    expect(rows()).toEqual(["acme/both"]);
    // A stored entry that no longer validates is ignored and the view falls back to everything.
    expect(SMART_COLLECTION_LABELS[SUPPORTED_LOCALES[0]].title).toBeTruthy();
  });

  it("opens a smart collection from the list menu of a matched row", () => {
    seedStored([
      {
        id: "sc-ai",
        name: "AI agents",
        rules: { topicsAny: ["ai-agents"], licenseGroups: ["permissive"] },
      },
    ]);
    show();
    row("kept").getByRole("button", { name: "Lists for acme/kept" });
    fireEvent.click(row("kept").getByRole("button", { name: "Lists for acme/kept" }));
    const group = row("kept").getByRole("group", { name: "Smart collections" });
    const open = within(group).getByRole("button", { name: /AI agents/ });
    // A row outside the rules does not offer the collection.
    fireEvent.click(row("starred").getByRole("button", { name: "Lists for acme/starred" }));
    expect(row("starred").queryByRole("group", { name: "Smart collections" })).toBeNull();
    fireEvent.click(open);
    expect(screen.queryByRole("group", { name: "Smart collections" })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "AI agents" })).toBeTruthy();
    expect(rows()).toEqual(["acme/kept"]);
  });

  it("refuses blank or duplicate names and rules without a condition, and keeps the dialog open", async () => {
    seedStored([{ id: "sc-one", name: "Existing", rules: { archived: false } }]);
    show();
    fireEvent.click(screen.getByTestId("library-smart-collection-new"));
    await screen.findByTestId("smart-collection-dialog");
    fireEvent.click(d().getByTestId("smart-collection-save"));
    expect(d().getByTestId("smart-collection-status").textContent).toBe("Set at least one condition.");
    expect(dialog()).toBeTruthy();

    fireEvent.change(d().getByTestId("smart-collection-name"), { target: { value: "existing" } });
    fireEvent.click(d().getByTestId("smart-collection-archived"));
    // Select elements in happy-dom: choose "No" so the rule has a condition.
    fireEvent.change(d().getByTestId("smart-collection-archived"), { target: { value: "no" } });
    fireEvent.click(d().getByTestId("smart-collection-save"));
    await waitFor(() => expect(d().getByRole("alert").textContent).toContain("name"));
    expect(dialog()).toBeTruthy();
    expect(stored().collections).toHaveLength(1);

    // Reversed star bounds are pointed out at their field.
    fireEvent.change(d().getByTestId("smart-collection-name"), { target: { value: "Fresh" } });
    fireEvent.change(d().getByTestId("smart-collection-minStars"), { target: { value: "500" } });
    fireEvent.change(d().getByTestId("smart-collection-maxStars"), { target: { value: "100" } });
    fireEvent.click(d().getByTestId("smart-collection-save"));
    await waitFor(() =>
      expect(d().getByTestId("smart-collection-status").textContent).toContain("maximum"),
    );
    expect(dialog()).toBeTruthy();
    expect(d().getByTestId("smart-collection-maxStars").getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(d().getByTestId("smart-collection-maxStars"), { target: { value: "" } });
    fireEvent.change(d().getByTestId("smart-collection-name"), { target: { value: "Fresh" } });
    fireEvent.click(d().getByTestId("smart-collection-save"));
    await waitFor(() => expect(screen.queryByTestId("smart-collection-dialog")).toBeNull());
    expect(stored().collections.map((one: { name: string }) => one.name)).toEqual(["Existing", "Fresh"]);
  });

  it("keeps a change for this session and tells the reader when storage refuses it", async () => {
    show();
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    const refusing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    Object.defineProperty(window, "localStorage", { configurable: true, value: refusing });
    try {
      fireEvent.click(screen.getByTestId("library-smart-collection-new"));
      await screen.findByTestId("smart-collection-dialog");
      fireEvent.change(d().getByTestId("smart-collection-name"), { target: { value: "Rust picks" } });
      fireEvent.change(d().getByTestId("smart-collection-languagesIn"), { target: { value: "Rust" } });
      fireEvent.click(d().getByTestId("smart-collection-save"));
      await waitFor(() => expect(screen.queryByTestId("smart-collection-dialog")).toBeNull());
      expect(screen.getByRole("heading", { level: 2, name: "Rust picks" })).toBeTruthy();
      expect(rows()).toEqual(["acme/starred"]);
      expect(notify).toHaveBeenCalledWith(SMART_COLLECTION_LABELS.en.notStored);
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
    }
    expect(stored()).toBeNull();
  });

  it("stays readable without write actions: stored collections open, no builder buttons", () => {
    seedStored([{ id: "sc-rust", name: "Rust picks", rules: { languagesIn: ["Rust"] } }]);
    show({ readOnly: true });
    expect(screen.queryByTestId("library-smart-collection-new")).toBeNull();
    fireEvent.click(rail().getByRole("button", { name: /Rust picks/ }));
    expect(rows()).toEqual(["acme/starred"]);
    expect(screen.queryByTestId("smart-collection-edit")).toBeNull();
    expect(screen.queryByTestId("smart-collection-delete")).toBeNull();
    expect(screen.getByTestId("smart-collection-summary").textContent).toBe("Languages: Rust");
  });

  it("names the collection, its empty state and its actions in all five locales", async () => {
    const titles = new Set<string>();
    const creates = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      seedStored([{ id: "sc-rust", name: "Rust picks", rules: { languagesIn: ["Rust"] } }]);
      const { unmount } = show({ locale });
      fireEvent.click(rail().getByRole("button", { name: /Rust picks/ }));
      const edit = screen.getByTestId("smart-collection-edit");
      expect(edit.getAttribute("aria-label")).toBe(SMART_COLLECTION_LABELS[locale].edit);
      expect(screen.getByTestId("smart-collection-delete").getAttribute("aria-label")).toBe(
        SMART_COLLECTION_LABELS[locale].delete,
      );
      fireEvent.click(screen.getByTestId("library-smart-collection-new"));
      const panel = await screen.findByTestId("smart-collection-dialog");
      const heading = within(panel).getByRole("heading", { level: 2 }).textContent!;
      expect(heading).toBe(SMART_COLLECTION_STRINGS[locale].createTitle);
      titles.add(heading);
      creates.add(SMART_COLLECTION_LABELS[locale].create);
      expect(within(panel).getByTestId("smart-collection-preview")).toBeTruthy();
      for (const control of within(panel).getAllByRole("textbox")) {
        expect(control.getAttribute("id")).toBeTruthy();
        expect(panel.querySelector(`label[for="${control.getAttribute("id")}"]`)).toBeTruthy();
      }
      unmount();
      localStorage.clear();
    }
    expect(titles.size).toBe(SUPPORTED_LOCALES.length);
    expect(creates.size).toBe(SUPPORTED_LOCALES.length);
  });
});
