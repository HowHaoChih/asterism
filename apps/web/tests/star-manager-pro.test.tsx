// @vitest-environment happy-dom
/** Star import, library health and the side-by-side comparison, against the real store hook. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import {
  parseStarImport,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type StoragePort,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { clearDemoDataForLive } from "../src/store/demoCleanup";
import { buildUnifiedStarLibrary, countUnifiedStarLibrary } from "../src/store/starCollections";
import { applyStarImport, planStarImport, reposToHydrate } from "../src/store/starManager";
import { useStarManager } from "../src/store/useStarManager";
import { t } from "../src/i18n";
import { LibraryView } from "../src/views/LibraryView";
import { CompareDialog } from "../src/views/library/CompareDialog";

const NOW = "2026-12-22T00:00:00Z";
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "",
    stars: 100,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

function liveState(patch: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  const agent = { language: "Python", topics: ["ai-agents", "llm", "agent-framework"] };
  const repos = [
    repo("Acme/Kept", { ...agent, stars: 9000, license: "MIT", description: "LLM agent framework" }),
    repo("acme/starred", {
      ...agent,
      topics: [...agent.topics, "cli"],
      stars: 500,
      license: "GPL-3.0",
      pushedAt: daysAgo(400),
      description: "LLM agent framework. Deprecated, use acme/next instead",
    }),
    repo("acme/gone", { archived: true }),
    repo("acme/skipped"),
  ];
  const star = (login: string, name: string) => ({
    login,
    repo: name,
    starredAt: "2026-12-01T00:00:00Z",
    starsWhenSeen: null,
  });
  return {
    ...base,
    demoSeed: false,
    config: {
      ...base.config,
      mode: "live",
      me: "me",
      tastemakers: [{ login: "Alice", note: "", weight: 1 }],
    },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: [star("me", "acme/starred"), star("me", "acme/gone"), star("Alice", "acme/starred")],
    decisions: {
      "Acme/Kept": {
        repo: "Acme/Kept",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: "mine",
        tags: ["Agents"],
      },
      "acme/skipped": { repo: "acme/skipped", decision: "skip", decidedAt: "2026-12-01T00:00:00Z" },
    },
    decisionAnnotations: {},
    starCollections: [
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/gone"] },
    ],
    repoUsageStatus: {},
    ...patch,
  };
}

const CSV = [
  "repo,tags,collection,note",
  "acme/kept,agents;llm,weekend,theirs",
  "acme/starred,cli,,starred note",
  "acme/skipped,later,,",
  "https://github.com/new/tool,cli,Work;weekend,new note",
  "https://example.com/x,,,",
].join("\n");

const importInto = (state: AsterismState, raw: string) =>
  applyStarImport(state, parseStarImport(raw), NOW, ["n1", "n2", "n3", "n4"]);

describe("applyStarImport", () => {
  it("adds new repositories and merges known ones without replacing anything", () => {
    const before = liveState();
    const snapshot = structuredClone(before);
    const { state, stats } = importInto(before, CSV);

    expect(stats).toEqual({
      addedRepos: 1,
      updatedRepos: 3,
      newCollections: 1,
      addedTags: 4,
      skippedRows: 1,
    });
    expect(state.decisions["new/tool"]).toMatchObject({
      decision: "keep",
      decidedAt: NOW,
      note: "new note",
      tags: ["cli"],
    });
    expect(state.decisions["Acme/Kept"]).toMatchObject({ note: "mine", tags: ["Agents", "llm"] });
    expect(state.decisions["acme/kept"]).toBeUndefined();
    expect(state.decisions["acme/skipped"]).toMatchObject({ decision: "skip", tags: ["later"] });
    expect(state.decisionAnnotations).toEqual({
      "acme/starred": { note: "starred note", tags: ["cli"] },
    });
    expect(state.starCollections?.map((c) => [c.name, c.repoFullNames])).toEqual([
      ["Weekend", ["acme/gone", "Acme/Kept", "new/tool"]],
      ["Work", ["new/tool"]],
    ]);
    // No star is claimed and no metadata is made up.
    expect(state.events).toBe(before.events);
    expect(state.repos).toBe(before.repos);
    expect(before).toEqual(snapshot);
    expect(buildUnifiedStarLibrary(state).map((item) => item.fullName)).toContain("new/tool");
  });

  it("changes nothing the second time", () => {
    const once = importInto(liveState(), CSV).state;
    const again = importInto(once, CSV);
    expect(again.stats).toMatchObject({ addedRepos: 0, updatedRepos: 0, newCollections: 0, addedTags: 0 });
    expect(again.state).toEqual(once);
  });

  it("brings the note of an undone decision back", () => {
    const state = liveState({ decisionAnnotations: { "new/tool": { note: "old", tags: ["x"] } } });
    const next = importInto(state, CSV).state;
    expect(next.decisions["new/tool"]).toMatchObject({ note: "old", tags: ["x", "cli"] });
    expect(next.decisionAnnotations?.["new/tool"]).toBeUndefined();
  });

  it("previews the same numbers it imports", () => {
    const { preview } = planStarImport(liveState(), CSV);
    expect(preview).toMatchObject({ newReposCount: 1, existingUpdatedCount: 3, newCollections: ["Work"] });
  });

  it("keeps an import made in the demo when the demo data is cleared", () => {
    const demo = createDemoState();
    const starred = demo.events.find((event) => event.login === demo.config.me)?.repo ?? "";
    expect(starred).not.toBe("");
    const { state } = importInto(demo, `repo,tags\n${starred},cli\nnew/tool,cli`);
    const live = clearDemoDataForLive(state);
    const names = buildUnifiedStarLibrary(live).map((item) => item.fullName);
    expect(names).toEqual(expect.arrayContaining([starred, "new/tool"]));
  });

  it("asks the next sync for the metadata of imported repositories only", () => {
    const { state } = importInto(liveState(), CSV);
    const names = Object.keys(reposToHydrate(state));
    expect(names[0]).toBe("new/tool");
    expect(names).toHaveLength(Object.keys(state.repos).length + 1);
  });

  it("counts the library like the library itself", () => {
    for (const state of [liveState(), importInto(liveState(), CSV).state, createDemoState()]) {
      expect(countUnifiedStarLibrary(state)).toBe(buildUnifiedStarLibrary(state).length);
    }
  });
});

const request = vi.fn(async () => ({ status: 500, headers: {}, text: "" }));
const http = { request } as unknown as HttpPort;
const storage = { getCache: async () => null, setCache: async () => {} } as unknown as StoragePort;
const llmClient = { enabled: false } as unknown as LlmClient;
const EMPTY = {};
const noop = () => undefined;
let current: AsterismState;

function Harness({ initial = liveState(), readOnly = false }: { initial?: AsterismState; readOnly?: boolean }) {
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
    llmClient,
  });
  return (
    <LibraryView
      slice={{ ...state, me: state.config.me, getConfig: () => state.config }}
      locale="en"
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      starManager={readOnly ? undefined : manager}
    />
  );
}

afterEach(() => {
  cleanup();
  request.mockClear();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const openImport = () => {
  fireEvent.click(button("Import stars"));
  return within(screen.getByRole("dialog", { name: "Import stars from another tool" }));
};

describe("import dialog", () => {
  it("previews pasted content, imports it locally and reports the result", async () => {
    render(<Harness />);
    const dialog = openImport();
    const confirm = dialog.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    fireEvent.change(dialog.getByRole("textbox"), { target: { value: CSV } });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    expect(dialog.getByTestId("library-import-preview").textContent).toBe(
      "Adds 1 repositories and 1 lists, with 4 different tags" +
        "3 already known, 1 rows without a GitHub repository",
    );
    expect(current.decisions["new/tool"]).toBeUndefined();

    fireEvent.click(confirm);
    expect(screen.getByRole("dialog").textContent).toContain("Added 1 repositories and 1 lists");
    expect(current.decisions["new/tool"].decision).toBe("keep");
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "Close" })[1]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector('li[data-repo="new/tool"]')).not.toBeNull();
  });

  it("reads an uploaded file and rejects unusable content", async () => {
    render(<Harness />);
    const dialog = openImport();
    const confirm = dialog.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const upload = (file: File) => fireEvent.change(input, { target: { files: [file] } });

    upload(new File(["## Build\n- [Vite](https://github.com/vitejs/vite) - fast"], "list.md"));
    await dialog.findByText("list.md");
    await waitFor(() => expect(confirm.disabled).toBe(false));

    upload(new File(["just words"], "notes.md"));
    await dialog.findByText(/^This format is not supported/);
    expect(confirm.disabled).toBe(true);

    upload(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.json"));
    await dialog.findByText(/^The file is larger than 5 MB/);

    fireEvent.change(dialog.getByRole("textbox"), {
      target: { value: "- [Docs](https://example.com/docs)" },
    });
    await dialog.findByText("No GitHub repositories found in this content.");
    expect(confirm.disabled).toBe(true);
  });

  it("is unavailable in read-only mode", () => {
    render(<Harness readOnly />);
    expect(button("Import stars").disabled).toBe(true);
  });
});

describe("library health", () => {
  it("shows the split, one action, and the successor of a deprecated repository", () => {
    render(<Harness />);
    const health = within(screen.getByTestId("library-health"));
    health.getByRole("img", { name: "Healthy 1, Stale 1, Archived 1" });
    expect(health.getByRole("tooltip").textContent).toMatch(
      /^Health \d+\/100 \([A-D]\)Healthy 1Stale 1Archived 1Deprecated 1$/,
    );
    const hints = screen.getAllByTestId("library-deprecated");
    expect(hints).toHaveLength(1);
    expect(hints[0].closest("li")?.dataset.repo).toBe("acme/starred");
    const link = within(hints[0]).getByRole("link", { name: "Successor: acme/next" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/next");

    fireEvent.click(health.getByRole("button", { name: "Tag 1 by rules" }));
    expect(current.decisionAnnotations?.["acme/starred"]?.tags?.length).toBeGreaterThan(0);
    health.getByText("Everything is organized");
  });

  it("is hidden while the library is empty", () => {
    render(<Harness initial={liveState({ events: [], decisions: {} })} />);
    expect(screen.queryByTestId("library-health")).toBeNull();
  });
});

describe("comparison", () => {
  it("compares the repositories of a group and marks the best values", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("tab", { name: /^Similar tools/ }));
    fireEvent.click(button("Compare"));
    const dialog = within(screen.getByRole("dialog", { name: /^Compare: / }));
    expect(dialog.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Acme/Kept",
      "acme/starred",
    ]);
    const cells = (key: string) =>
      within(dialog.getByTestId(`compare-${key}`))
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
    expect(cells("stars")).toEqual(["9.0kMost stars", "500"]);
    expect(cells("freshness")).toEqual(["Active3d agoMost recent", "Slowing down400d ago"]);
    expect(cells("license")).toEqual(["PermissiveMITMost permissive", "CopyleftGPL-3.0"]);
    expect(cells("topics")).toEqual(["-", "cli"]);
    expect(cells("curators")[0]).toBe("-");
    expect(cells("curators")[1]).toMatch(/1Top pick$/);
    dialog.getByRole("img", { name: "@Alice" });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lets the keyboard reach the scrolling matrix", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("tab", { name: /^Similar tools/ }));
    fireEvent.click(button("Compare"));
    const region = screen.getByRole("region", { name: /^Compare: / });
    expect(region.getAttribute("tabindex")).toBe("0");
    within(region).getByRole("table");
    region.focus();
    expect(document.activeElement).toBe(region);
  });

  it.each([
    ["en", "Today"],
    ["zh-TW", "今天"],
    ["zh-CN", "今天"],
    ["ja", "今日"],
    ["ko", "오늘"],
  ] as const)("calls a push from the last 24 hours today, not 0 days ago (%s)", (locale, today) => {
    render(
      <CompareDialog
        tr={(key, params) => t(locale, key, params)}
        title="tools"
        repos={[repo("acme/fresh", { pushedAt: daysAgo(0) }), repo("acme/older", { stars: 1 })]}
        events={[]}
        tastemakers={[]}
        onClose={() => {}}
      />,
    );
    const [fresh, older] = within(screen.getByTestId("compare-freshness")).getAllByRole("cell");
    within(fresh).getByText(today);
    expect(fresh.textContent).not.toContain("0");
    within(older).getByText(t(locale, "library.health.daysAgo", { days: 3 }));
  });
});
