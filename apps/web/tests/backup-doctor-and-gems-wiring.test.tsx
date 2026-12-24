// @vitest-environment happy-dom
/** Backup Doctor in Settings and the cross-community gems in Explore, reached through the real App. */
import { cleanup, configure, fireEvent, render, renderHook, act, screen, waitFor, within } from "@testing-library/react";
import { diagnoseAndRepairBackupArchive, type AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: null as unknown }));
const download = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/download")>()),
  downloadTextFile: download,
}));
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async (next: unknown) => void (store.state = next),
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
const { useReadingQueue } = await import("../src/hooks/useReadingQueue");
const { MAX_READING_QUEUE_ITEMS, READING_QUEUE_STORAGE_KEY, readReadingQueue, upsertReadingQueueItem } =
  await import("../src/lib/readingQueue");
const { mergeRepairedArchive, repairedImportText } = await import("../src/store/backupDoctorImport");
const { classifyImportedJson } = await import("../src/store/stateTransitions");
const { collectCoStarEvents } = await import("../src/views/explore/coStarEvents");
await preloadLazyViews();
// Results are awaited, not assumed: a busy machine may need more than the default second.
configure({ asyncUtilTimeout: 5_000 });

/** Built at run time, so that no secret scanner mistakes this file for a leak. */
const TOKEN = ["gh", "p_", "Z9y8".repeat(9)].join("");

function liveState(): AsterismState {
  const base = createDemoState();
  return { ...base, demoSeed: false, config: { ...base.config, mode: "live", me: "ann", uiLanguage: "en" } };
}

beforeEach(() => {
  localStorage.clear();
  download.mockReset();
  const base = createDemoState();
  store.state = { ...base, config: { ...base.config, uiLanguage: "en" } };
});
afterEach(cleanup);

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

describe("Backup Doctor in Settings", () => {
  async function check(json: string) {
    await openApp();
    fireEvent.click(screen.getByTestId("nav-settings"));
    fireEvent.click(await screen.findByTestId("backup-doctor-open"));
    const dialog = within(await screen.findByTestId("backup-doctor-dialog"));
    fireEvent.change(dialog.getByTestId("backup-doctor-textarea"), { target: { value: json } });
    await dialog.findByTestId("backup-doctor-report");
    return dialog;
  }
  const button = (dialog: ReturnType<typeof within>, id: string) =>
    dialog.getByTestId(id) as HTMLButtonElement;

  it("repairs a damaged app backup, masks its secrets and imports all of it", async () => {
    const backup = liveState();
    const broken = {
      ...backup,
      repos: { ...backup.repos, "later/dup": { ...Object.values(backup.repos)[0], fullName: "later/dup", stars: -3 }, "LATER/DUP": { fullName: "LATER/DUP", stars: 8 } },
      decisions: { "later/dup": { repo: "later/dup", decision: "keep", decidedAt: "2026-12-01T00:00:00Z", note: `token ${TOKEN}` } },
    };
    const dialog = await check(JSON.stringify(broken));
    expect(dialog.getByTestId("backup-doctor-stat-merged").textContent).toContain("1");
    expect(dialog.getByTestId("backup-doctor-stat-redacted").textContent).toContain("1");
    expect(dialog.getByTestId("backup-doctor-report").textContent).not.toContain(TOKEN);

    fireEvent.click(button(dialog, "backup-doctor-download"));
    const file = JSON.parse(download.mock.calls[0][0].content);
    expect(file.events).toHaveLength(backup.events.length);
    expect(file.config.tastemakers).toEqual(backup.config.tastemakers);
    expect(file.decisions["later/dup"].note).toBe("token [REDACTED]");
    expect(file.repos["later/dup"].stars).toBe(8);

    fireEvent.click(button(dialog, "backup-doctor-import"));
    await waitFor(() => expect(screen.queryByTestId("backup-doctor-dialog")).toBeNull());
    expect(screen.getByTestId("backup-doctor-status").textContent).toContain("Repaired backup imported");
    // The normal import flow keeps the previous data at hand.
    expect(await screen.findByTestId("restore-pre-import")).toBeTruthy();
    await waitFor(() => {
      const saved = store.state as AsterismState;
      expect(saved.decisions["later/dup"].note).toBe("token [REDACTED]");
      expect(saved.config.mode).toBe("live");
    });
  });

  it("offers neither download nor import for unreadable or foreign files", async () => {
    const dialog = await check("{ half a file");
    expect(button(dialog, "backup-doctor-import").disabled).toBe(true);
    fireEvent.change(dialog.getByTestId("backup-doctor-textarea"), { target: { value: '{"name":"x"}' } });
    await waitFor(() => expect(dialog.getByTestId("backup-doctor-summary").textContent).toContain("nothing to restore"));
    expect(button(dialog, "backup-doctor-import").disabled).toBe(true);
    expect(button(dialog, "backup-doctor-download").disabled).toBe(true);
    expect(dialog.queryByTestId("backup-doctor-healthy")).toBeNull();
  });

  it("adds a plain archive to the current data without replacing anything", () => {
    const state: AsterismState = {
      ...liveState(),
      decisions: { "a/kept": { repo: "a/kept", decision: "keep", decidedAt: "2026-12-01T00:00:00Z", note: "mine" } },
    };
    const report = diagnoseAndRepairBackupArchive(
      JSON.stringify({
        lists: ["Later"],
        tastemakers: ["new-curator"],
        repos: [
          { fullName: "a/kept", note: "theirs", tags: ["t"] },
          { fullName: "b/new", note: `see ${TOKEN}`, lists: ["Later", "Gone"] },
        ],
      }),
    );
    const next = mergeRepairedArchive(state, report.repaired!, "2026-12-24T00:00:00Z");
    expect(next.decisions["a/kept"]).toMatchObject({ note: "mine", tags: ["t"] });
    expect(next.decisions["b/new"]).toMatchObject({ decision: "keep", note: "see [REDACTED]" });
    expect(next.starCollections?.find(({ name }) => name === "Later")?.repoFullNames).toEqual(["b/new"]);
    expect(next.config.tastemakers.map(({ login }) => login)).toContain("new-curator");
    expect(next.events).toEqual(state.events);
    expect(classifyImportedJson(repairedImportText(state, report)!).kind).toBe("backup");
  });
});

describe("cross-community gems in Explore", () => {
  async function openGems() {
    await openApp();
    expect(screen.queryByTestId("cross-community-gems-panel")).toBeNull();
    fireEvent.click(screen.getByTestId("cross-community-gems-toggle"));
    return within(await screen.findByTestId("cross-community-gems-panel"));
  }

  it("starts folded, opens a project and focuses a curator", async () => {
    const panel = await openGems();
    const [repo] = panel.getAllByTestId("gem-repo");
    fireEvent.click(repo);
    const drawer = await screen.findByRole("dialog");
    expect(drawer.textContent).toContain(repo.textContent!.split("/")[1]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const curator = screen.getAllByTestId("gem-curator")[0];
    const login = curator.textContent!.slice(1);
    fireEvent.click(curator);
    // The panel folds, so the filtered list is what the user sees next.
    await waitFor(() => expect(screen.queryByTestId("cross-community-gems-panel")).toBeNull());
    expect(screen.getAllByText(new RegExp(login, "i")).length).toBeGreaterThan(0);
  });

  it("adds a project to the queue the sidebar and the drawer show", async () => {
    const panel = await openGems();
    const name = panel.getAllByTestId("gem-repo")[0].textContent!;
    const add = panel.getAllByTestId("gem-add-to-queue")[0];
    fireEvent.click(add);
    const status = screen.getByTestId("cross-community-gems-status");
    expect(status.textContent).toBe(`Added ${name} to the reading queue.`);
    expect(readReadingQueue().map((item) => item.fullName)).toEqual([name]);
    fireEvent.click(add);
    expect(status.textContent).toContain("already");
    expect(readReadingQueue()).toHaveLength(1);
  });

  it("only counts followed curators and leaves out what the user already handled", () => {
    const state = liveState();
    const star = (login: string, repo: string) => ({ login, repo, starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: null });
    const events = collectCoStarEvents({
      repos: {},
      config: { ...state.config, tastemakers: [{ login: "Bob", note: "", weight: 1 }, { login: "ann", note: "", weight: 1 }] },
      decisions: { "A/skipped": { repo: "A/skipped", decision: "skip", decidedAt: "2026-12-01T00:00:00Z" } },
      events: [star("bob", "a/skipped"), star("bob", "a/mine"), star("ann", "A/Mine"), star("stranger", "a/new"), star("bob", "a/new")],
    });
    expect(events.map((event) => [event.curatorLogin, event.repoFullName, event.alreadyInUserLibrary])).toEqual([
      ["bob", "a/skipped", true],
      ["bob", "a/mine", true],
      ["bob", "a/new", false],
    ]);
    expect(events[2].repoStars).toBeNull();
  });
});

describe("reading queue shared by two parts of the page", () => {
  it("keeps both in step, so neither overwrites the other", () => {
    const one = renderHook(() => useReadingQueue());
    const two = renderHook(() => useReadingQueue());
    act(() => two.result.current.update((items) => upsertReadingQueueItem(items, { fullName: "a/one" })));
    expect(one.result.current.items).toHaveLength(1);
    act(() => one.result.current.update((items) => upsertReadingQueueItem(items, { fullName: "a/two" })));
    expect(two.result.current.items.map((item) => item.fullName)).toEqual(["a/two", "a/one"]);
    expect(readReadingQueue()).toEqual(two.result.current.items);
  });

  it("says so instead of dropping a project when the queue is full", async () => {
    let items = readReadingQueue();
    for (let i = 0; i < MAX_READING_QUEUE_ITEMS; i++) items = upsertReadingQueueItem(items, { fullName: `a/r${i}` });
    localStorage.setItem(READING_QUEUE_STORAGE_KEY, JSON.stringify(items));
    await openApp();
    fireEvent.click(screen.getByTestId("cross-community-gems-toggle"));
    fireEvent.click((await screen.findAllByTestId("gem-add-to-queue"))[0]);
    expect(screen.getByTestId("cross-community-gems-status").textContent).toContain("full");
    expect(readReadingQueue()).toEqual(items);
  });
});
