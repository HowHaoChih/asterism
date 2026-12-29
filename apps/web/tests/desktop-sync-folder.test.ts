// @vitest-environment happy-dom
import { buildGistSyncPayload, type AsterismState, type GistSyncPayload } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAutosave } from "../src/store/backupRestoreFlow";
import { registerGistStudio } from "../src/store/gistStudioAccess";
import { planSyncFolder } from "../src/lib/syncFolderMerge";
import {
  configureSyncFolder, connectSyncFolder, readSyncFolderView, syncFolder, type SyncFolderStatus,
} from "../src/lib/desktopSyncFolder";

const mocked = vi.hoisted(() => ({ invoke: vi.fn(), desktop: true }));
vi.mock("../src/adapters/tauri", async (original) => ({
  ...(await original<typeof import("../src/adapters/tauri")>()),
  isTauriRuntime: () => mocked.desktop,
  loadTauriInvoke: async () => mocked.invoke,
}));

const baseTime = "2026-01-01T00:00:00.000Z";
const editTime = "2026-01-02T00:00:00.000Z";
const now = "2026-01-03T00:00:00.000Z";
const repo = "Octo/Repo";
const note = (text: string, time: string) => ({ repo, decision: "keep" as const, decidedAt: time, note: text });
const snapshot = (text: string, time = editTime) => buildGistSyncPayload({ decisions: { [repo]: note(text, time) } }, { now: time });
const folder: SyncFolderStatus = {
  path: "/home/demo/Sync", exists: true, automatic: false,
  file: null, conflicts: 1, pendingConflicts: 1, syncedAt: null, problem: null,
};

let state: AsterismState;
let cleanups: (() => void)[];
const http = vi.fn();
const flush = vi.fn(async () => true);

beforeEach(() => {
  localStorage.clear();
  mocked.desktop = true;
  mocked.invoke.mockReset();
  http.mockReset();
  flush.mockClear();
  const demo = createDemoState();
  state = { ...demo, demoSeed: false, config: { ...demo.config, mode: "live", tastemakers: [] },
    decisions: { [repo]: note("My edit", editTime) }, decisionAnnotations: {}, repos: {} };
  cleanups = [
    registerAutosave({ flush, stop: () => {} }),
    connectSyncFolder({ read: () => ({}), apply: () => ({ saved: [], failed: [] }) }),
    registerGistStudio({
      hasAuth: false, token: "", http: { request: http },
      getState: () => state, setState: (next) => { state = typeof next === "function" ? next(state) : next; },
      getGeneration: () => 0, runExclusive: (_direction, task) => task(0),
    }),
  ];
});

afterEach(async () => {
  for (const cleanup of cleanups) cleanup();
  mocked.desktop = true;
  mocked.invoke.mockResolvedValue({ ...folder, path: null });
  await configureSyncFolder({ action: "clear" });
});

describe("desktop sync folder", () => {
  it("merges main and conflict notes against a common base and keeps Gist bookkeeping separate", () => {
    state.config.gistSync = { gistId: "abc123abc123", lastSyncedAt: baseTime, lastDirection: "pull" };
    const base = snapshot("Old note", baseTime);
    const plan = planSyncFolder(state, [base, snapshot("Conflict edit")], base, {}, true, now);
    expect(plan).not.toBeNull();
    expect(plan?.upload.decisions[0]?.note).toContain("My edit");
    expect(plan?.upload.decisions[0]?.note).toContain("Conflict edit");
    expect(plan?.upload.decisions[0]?.note).not.toContain("Old note");
    expect(plan?.next.config.gistSync).toEqual(state.config.gistSync);
  });

  it("keeps tombstones and does not revive a version from a stale copy", () => {
    const base = snapshot("Old note", baseTime);
    const gone = buildGistSyncPayload({ decisionRemovedAt: [{ repo, removedAt: editTime }] }, { now: editTime });
    const local = { ...state, decisions: { [repo]: note("Old note", baseTime) } };
    const plan = planSyncFolder(local, [gone, base], base, {}, false, now);
    expect(plan?.upload.decisions).toEqual([]);
    expect(plan?.upload.decisionRemovedAt).toEqual(gone.decisionRemovedAt);
  });

  it("writes one checked snapshot, merges the copies and works without GitHub authorization", async () => {
    let upload: GistSyncPayload | undefined;
    mocked.invoke.mockImplementation(async (command, args) => {
      if (command === "configure_sync_folder") return folder;
      if (command === "read_sync_folder") return { revision: "same-revision", main: JSON.stringify(snapshot("Old note", baseTime)),
        conflicts: [JSON.stringify(snapshot("Conflict edit"))], base: snapshot("Old note", baseTime) };
      expect(command).toBe("write_sync_folder");
      expect(args).toMatchObject({ expected: "same-revision", mergeConflicts: true, keepMain: false });
      expect(flush).toHaveBeenCalledWith(true);
      upload = JSON.parse(args.content) as GistSyncPayload;
      return { ...folder, pendingConflicts: 0, syncedAt: 1000 };
    });
    await configureSyncFolder({ action: "bind", path: folder.path! });
    const first = syncFolder();
    const second = syncFolder(true);
    expect(first).toBe(second);
    await first;
    expect(readSyncFolderView()).toMatchObject({ busy: false, synced: 1, status: { pendingConflicts: 0 } });
    expect(upload?.decisions[0]?.note).toContain("Conflict edit");
    expect(upload?.decisions[0]?.note).toContain("My edit");
    expect(JSON.stringify(upload)).not.toContain(folder.path);
    expect(http).not.toHaveBeenCalled();
    expect(mocked.invoke.mock.calls.map(([command]) => command)).toEqual([
      "configure_sync_folder", "read_sync_folder", "write_sync_folder",
    ]);
  });

  it("stops on a sensitive conflict copy before touching local data or writing", async () => {
    const bad = { ...snapshot("Conflict edit"), hidden: { token: "private" } };
    mocked.invoke.mockResolvedValueOnce(folder).mockResolvedValueOnce({ revision: "rev", main: null, base: null,
      conflicts: [JSON.stringify(bad)] });
    const original = state;
    await configureSyncFolder({ action: "bind", path: folder.path! });
    await syncFolder();
    expect(readSyncFolderView().error).toBe("sensitive");
    expect(state).toBe(original);
    expect(mocked.invoke).toHaveBeenCalledTimes(2);
  });

  it("never invokes the native port in a browser", async () => {
    mocked.desktop = false;
    await configureSyncFolder({ action: "bind", path: folder.path! });
    await syncFolder();
    expect(mocked.invoke).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  });
});
