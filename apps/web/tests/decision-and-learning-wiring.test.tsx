// @vitest-environment happy-dom
/** The scorecard inside the comparison, and learning paths inside the reading queue. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, Repo, StarEvent, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/i18n";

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
const { MAX_READING_QUEUE_ITEMS, addReadingQueueItems, readReadingQueue, setReadingQueueStatus, writeReadingQueue } =
  await import("../src/lib/readingQueue");
const { blankRepo } = await import("../src/store/quickCapture");
const { CompareDialog } = await import("../src/views/library/CompareDialog");
const { LEARNING_PATH_STUDIO_STRINGS } = await import("../src/components/LearningPathStudio");
await import("../src/views/library/CompareScorecard");
await preloadLazyViews();

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const PRIVATE_NOTE = "do not tell anyone about this one";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const repo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  ...blankRepo(fullName),
  createdAt: "2020-01-01T00:00:00Z",
  pushedAt: daysAgo(2),
  license: "MIT",
  stars: 10,
  ...patch,
});

let written: string[];
let files: { name: string; blob: Blob }[];

beforeEach(() => {
  localStorage.clear();
  written = [];
  files = [];
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
    writeText: async (text: string) => void written.push(text),
  } as unknown as Clipboard);
  let last: Blob;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    last = blob as Blob;
    return "blob:test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({ name: this.download, blob: last });
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("scorecard in the comparison dialog", () => {
  // Popular and endorsed, but copyleft; the other one is small and permissive.
  const popular = repo("acme/popular", { stars: 60_000, license: "AGPL-3.0" });
  const permissive = repo("acme/permissive", { stars: 300, license: "CC0-1.0" });
  const people = Array.from({ length: 5 }, (_, i) => ({ login: `Person${i}`, note: "", weight: 1 }));
  const events: StarEvent[] = people.map(({ login }) => ({
    login,
    repo: popular.fullName,
    starredAt: daysAgo(5),
    starsWhenSeen: null,
  }));

  async function openScorecard(locale: SupportedLocale, tab: string) {
    document.documentElement.lang = locale;
    render(
      <CompareDialog
        tr={(key, params) => t(locale, key, params)}
        title="vector tools"
        repos={[popular, permissive]}
        events={events}
        tastemakers={people}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByTestId("decision-scorecard-panel")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: tab }));
    return within(await screen.findByTestId("decision-scorecard-panel"));
  }
  const ranking = () =>
    screen.getAllByTestId("scorecard-candidate").map((row) => row.dataset.fullName);

  it("scores the compared repositories again for every preset", async () => {
    const panel = await openScorecard("en", "Weighted score and ADR");
    expect(ranking()).toEqual(["acme/popular", "acme/permissive"]);
    const totals = new Set<string>();
    for (const preset of ["balanced", "production_stability", "bleeding_edge", "commercial_safe"]) {
      fireEvent.click(panel.getByTestId(`scorecard-preset-${preset}`));
      expect(panel.getByTestId(`scorecard-preset-${preset}`).getAttribute("aria-pressed")).toBe("true");
      totals.add(panel.getAllByTestId("scorecard-candidate-total").map((el) => el.textContent).join());
      expect(within(panel.getAllByTestId("scorecard-candidate")[0]!).getAllByRole("progressbar")).toHaveLength(5);
    }
    expect(totals.size).toBe(4);
    expect(ranking()).toEqual(["acme/permissive", "acme/popular"]);
  });

  it("agrees with the matrix about a license", async () => {
    const panel = await openScorecard("en", "Weighted score and ADR");
    const row = panel
      .getAllByTestId("scorecard-candidate")
      .find((el) => el.dataset.fullName === "acme/permissive")!;
    expect(within(row).getByTestId("scorecard-strengths").textContent).toContain("Permissive license");
    expect(within(row).getByTestId("scorecard-risks").textContent).not.toContain("License is unknown");
  });

  it("copies and downloads the decision record of the chosen preset", async () => {
    const panel = await openScorecard("en", "Weighted score and ADR");
    fireEvent.click(panel.getByTestId("scorecard-preset-commercial_safe"));
    fireEvent.click(panel.getByTestId("scorecard-copy-adr"));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toContain("# Architecture Decision Record: vector tools\n");
    expect(written[0]).toContain("Commercial Safety");
    expect(written[0]).toContain("Adopt `acme/permissive`");
    await panel.findByTestId("scorecard-copy-status");

    // The confirmation belonged to the other preset.
    fireEvent.click(panel.getByTestId("scorecard-preset-balanced"));
    expect(panel.queryByTestId("scorecard-copy-status")).toBeNull();

    fireEvent.change(panel.getByTestId("scorecard-adr-title-input"), {
      target: { value: "Pick a vector store" },
    });
    // A look at the matrix keeps the preset and the title.
    fireEvent.click(screen.getByRole("tab", { name: "Side by side" }));
    fireEvent.click(screen.getByRole("tab", { name: "Weighted score and ADR" }));
    fireEvent.click(panel.getByTestId("scorecard-download-adr"));
    expect(files[0]!.name).toBe("adr-pick-a-vector-store.md");
    const adr = await files[0]!.blob.text();
    expect(adr).toContain("# Architecture Decision Record: Pick a vector store\n");
    expect(adr).toContain("Adopt `acme/popular`");
  });

  it("opens the project page of a candidate", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const panel = await openScorecard("en", "Weighted score and ADR");
    fireEvent.click(panel.getAllByTestId("scorecard-candidate-link")[0]!);
    expect(open.mock.calls[0]![0]).toBe("https://github.com/acme/popular");
  });

  it.each([
    ["zh-TW", "加權評分與 ADR 決策", "# 架構決策紀錄"],
    ["zh-CN", "加权评分与 ADR 决策", "# 架构决策记录"],
    ["ja", "加重スコアと ADR", "# アーキテクチャ決定記録"],
    ["ko", "가중 점수와 ADR", "# 아키텍처 결정 기록"],
  ] as const)("speaks %s", async (locale, tab, heading) => {
    const panel = await openScorecard(locale, tab);
    fireEvent.click(panel.getByTestId("scorecard-copy-adr"));
    await waitFor(() => expect(written[0]).toContain(heading));
  });
});

describe("adding a batch to the reading queue", () => {
  const names = (count: number, prefix = "p") =>
    Array.from({ length: count }, (_, i) => `acme/${prefix}${i}`);
  const pin = (all: string[]) => addReadingQueueItems([], all).items;

  it("keeps the order, skips what is there and refuses invalid names", () => {
    const result = addReadingQueueItems(pin(["acme/old"]), ["acme/a", "ACME/Old", "nope", "acme/b", "Acme/A"]);
    expect(result.items.map((item) => item.fullName)).toEqual(["acme/a", "acme/b", "acme/old"]);
    expect(result).toMatchObject({ added: 2, existing: 1, leftOut: 0 });
  });

  it("lets finished projects make room, and never an unfinished one", () => {
    const full = setReadingQueueStatus(pin(names(MAX_READING_QUEUE_ITEMS)), "acme/p3", "done");
    const result = addReadingQueueItems(full, ["acme/x", "acme/y"]);
    expect(result).toMatchObject({ added: 1, existing: 0, leftOut: 1 });
    expect(result.items).toHaveLength(MAX_READING_QUEUE_ITEMS);
    const kept = result.items.map((item) => item.fullName);
    expect(kept[0]).toBe("acme/x");
    expect(names(MAX_READING_QUEUE_ITEMS).filter((name) => !kept.includes(name))).toEqual(["acme/p3"]);
  });
});

describe("learning path in the reading queue", () => {
  const mine = [
    repo("acme/awesome-llm", { language: "Markdown", topics: ["llm"], stars: 9000 }),
    repo("acme/engine", { language: "Rust", topics: ["llm", "inference"], stars: 30_000 }),
    repo("acme/runtime", { language: "Rust", topics: ["inference"], stars: 20_000 }),
    repo("acme/seedling", { language: "Python", topics: ["llm"], stars: 40 }),
    repo("acme/retired", { language: "Rust", topics: ["llm"], stars: 8000, archived: true }),
  ];

  beforeEach(() => {
    const base = createDemoState();
    // Somebody else's star must not end up in the reader's path.
    const all = [...mine, repo("acme/not-mine", { topics: ["llm"], stars: 50_000 })];
    store.state = {
      ...base,
      demoSeed: false,
      config: { ...base.config, uiLanguage: "en", me: "" },
      repos: { ...base.repos, ...Object.fromEntries(all.map((item) => [item.fullName, item])) },
      decisions: Object.fromEntries(
        mine.map(({ fullName }) => [
          fullName,
          { repo: fullName, decision: "keep", decidedAt: daysAgo(1), note: PRIVATE_NOTE },
        ]),
      ),
    } as unknown as AsterismState;
  });

  async function openStudio() {
    render(<App />);
    await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
    fireEvent.click(screen.getByTestId("open-reading-queue"));
    fireEvent.click(await screen.findByTestId("reading-queue-learning-path"));
    return within(await screen.findByTestId("learning-path-dialog"));
  }
  const steps = () =>
    screen.getAllByTestId("learning-path-step").map((step) => within(step).getByRole("button").textContent);
  const queue = () => readReadingQueue().map((item) => item.fullName);

  it("builds the path from the library, a topic or a language", async () => {
    const studio = await openStudio();
    expect(steps()).toEqual(["acme/awesome-llm", "acme/engine", "acme/runtime", "acme/seedling"]);
    expect(studio.getByTestId("learning-path-total-time").textContent).toMatch(/\d/);

    const scope = studio.getByRole("combobox", { name: "Build from" });
    fireEvent.change(scope, { target: { value: "topic:inference" } });
    expect(steps()).toEqual(["acme/engine", "acme/runtime"]);
    expect(studio.getByTestId("learning-path-topic").textContent).toBe("inference");
    fireEvent.change(scope, { target: { value: "language:rust" } });
    expect(steps()).toEqual(["acme/engine", "acme/runtime"]);
    expect(studio.getByTestId("learning-path-topic").textContent).toBe("Rust");
  });

  it("adds the missing projects of a stage and says what happened", async () => {
    writeReadingQueue(addReadingQueueItems([], ["acme/runtime"]).items);
    const studio = await openStudio();
    fireEvent.click(studio.getByTestId("learning-path-queue-core"));
    expect(queue()).toEqual(["acme/engine", "acme/runtime"]);
    expect(studio.getByTestId("learning-path-queued").textContent).toBe(
      "Added: 1. Already in the queue: 1.",
    );
    fireEvent.click(studio.getByTestId("learning-path-queue-core"));
    expect(queue()).toHaveLength(2);
    expect(studio.getByTestId("learning-path-queued").textContent).toBe("Already in the queue: 2.");

    // The confirmation does not carry over to another path.
    fireEvent.change(studio.getByTestId("learning-path-scope"), { target: { value: "language:rust" } });
    expect(studio.queryByTestId("learning-path-queued")).toBeNull();

    // Escape closes the path and leaves the queue open, with the new project in it.
    fireEvent.keyDown(screen.getByTestId("learning-path-dialog"), { key: "Escape" });
    expect(screen.queryByTestId("learning-path-dialog")).toBeNull();
    expect(within(screen.getByTestId("reading-queue-drawer")).getAllByTestId("reading-queue-item")).toHaveLength(2);
  });

  it("copies and downloads the syllabus without private notes", async () => {
    const studio = await openStudio();
    fireEvent.click(studio.getByTestId("learning-path-copy"));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toContain("[acme/engine](https://github.com/acme/engine)");
    expect(written[0]).not.toContain(PRIVATE_NOTE);
    expect(written[0]).not.toContain("acme/not-mine");
    fireEvent.click(studio.getByTestId("learning-path-download"));
    expect(files[0]!.name).toMatch(/-learning-path\.md$/);
    expect(await files[0]!.blob.text()).toBe(written[0]);
  });

  it("hands a project over to the app", async () => {
    const studio = await openStudio();
    fireEvent.click(studio.getByRole("button", { name: /acme\/engine/ }));
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe("acme/engine");
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
  });

  it("reports every outcome in all five languages", () => {
    const all = LOCALES.map((locale) =>
      LEARNING_PATH_STUDIO_STRINGS[locale].result({ added: 1, existing: 2, leftOut: 3 }),
    );
    expect(new Set(all).size).toBe(LOCALES.length);
    for (const text of all) expect(text.match(/\d/g)).toEqual(["1", "2", "3"]);
  });
});
