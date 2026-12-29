// @vitest-environment happy-dom
/** The sync folder and preferences the browser refused, could not read, or got from another tab. */
import { buildGistSyncPayload, GIST_SYNC_FILENAME, type AsterismState, type HttpRequest, type PreferenceSnapshot } from "@asterism/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIST_DENSITY_STORAGE_KEY as DENSITY, readListDensity, writeListDensity } from "../src/components/ListDensityToggle";
import {
  APPEARANCE_STORAGE_KEY as APPEARANCE, DEFAULT_APPEARANCE_PREFERENCES, readAppearancePreferences,
  writeAppearancePreferences, type AppearancePreferences,
} from "../src/lib/appearancePreferences";
import {
  CURATION_HABIT_GOALS_STORAGE_KEY as GOALS, readCurationHabitTargets, writeCurationHabitTargets,
} from "../src/lib/curationHabitStorage";
import { acknowledgePreferenceChoices, PREFERENCE_CHOICES_KEY, readPreferenceChoiceState, writeAsSync } from "../src/lib/preferenceWrites";
import { configureSyncFolder, connectSyncFolder, readSyncFolderView, syncFolder } from "../src/lib/desktopSyncFolder";
import { flushAutosave } from "../src/store/backupRestoreFlow";
import { createGist, syncGistAutomatically } from "../src/store/gistStudio";
import { getGistSyncMeta, withGistSyncMeta } from "../src/store/gistSyncMeta";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import { useAsterism } from "../src/store/useAsterism";
import { syncedPreferences } from "../src/views/settings/preferencesPackAccess";

const native = vi.hoisted(() => ({ invoke: vi.fn(), request: vi.fn() }));
vi.mock("../src/adapters/tauri", async (original) => ({
  ...(await original<typeof import("../src/adapters/tauri")>()),
  isTauriRuntime: () => true,
  loadTauriInvoke: async () => native.invoke,
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => disk,
      saveState: async (state: AsterismState) => { if (saveMain) disk = structuredClone(state); },
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: native.request },
    bootstrap: async () => ({ available: true, detectedEnvVars: [], ollamaModels: [], hasGithubToken: true, followConfig: null }),
  }),
}));

const now = "2026-01-01T00:00:00.000Z";
const FOLDER = {
  path: "/synthetic", exists: true, automatic: true, file: null, conflicts: 0, pendingConflicts: 0, syncedAt: null, problem: null,
};
const LOOK = DEFAULT_APPEARANCE_PREFERENCES;
const OLD = {
  "lists.density": "comfortable", "goals.newStars": 5, "appearance.accent": LOOK.accent, "appearance.motion": LOOK.motion,
} as PreferenceSnapshot;
const NEW = { ...OLD, "lists.density": "compact", "goals.newStars": 17 } as PreferenceSnapshot;
const payload = (preferences: PreferenceSnapshot) => ({ ...buildGistSyncPayload({}, { now }), preferences });

let disk: AsterismState;
let saveMain: boolean;
let unmount: () => void;
/** What the page shows. */
let density: "comfortable" | "compact";
let appearance: AppearancePreferences;
let refused: Set<string>;
let unreadable: Set<string>;
let file: ReturnType<typeof payload>;
let base: ReturnType<typeof payload>;
let baseRevision: string;
let written: number;
let writeAttempts: number;
let fileReplacements: number;
let failWrite: boolean;
let cleanups: Array<() => void>;

const pickDensity = (next: typeof density) => { density = next; writeListDensity(next); };
const pickAppearance = (next: AppearancePreferences) => {
  const previous = appearance;
  appearance = next;
  writeAppearancePreferences(next, undefined, previous);
};
const noop = () => {};
const prefs = syncedPreferences(() => ({
  locale: "en", appearance, onSetUiLanguage: noop, onAppearanceChange: pickAppearance,
  display: { theme: "system", onThemeChange: noop, density, onDensityChange: pickDensity },
}));
const reload = () => { density = readListDensity(); appearance = readAppearancePreferences(); };
const onDisk = () => ({ density: readListDensity(), newStars: readCurationHabitTargets().newStars });
let app: ReturnType<typeof useAsterism>;
async function openStore() {
  const hook = renderHook(() => useAsterism());
  unmount = hook.unmount;
  await waitFor(() => {
    expect(hook.result.current.hydrated).toBe(true);
    expect(hook.result.current.localBridge.available).toBe(true);
  });
  app = hook.result.current;
}

beforeEach(async () => {
  localStorage.clear();
  [refused, unreadable, written, failWrite] = [new Set(), new Set(), 0, false];
  writeAttempts = 0;
  fileReplacements = 0;
  saveMain = true;
  appearance = LOOK;
  writeAsSync(() => {
    pickDensity("comfortable");
    pickAppearance(LOOK);
    writeCurationHabitTargets({ newStars: 5 });
  });
  const real = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (unreadable.has(key)) throw new DOMException("blocked", "SecurityError");
      return real.getItem(key);
    },
    setItem: (key: string, value: string) => {
      if (refused.has(key)) throw new DOMException("full", "QuotaExceededError");
      real.setItem(key, value);
    },
    removeItem: (key: string) => real.removeItem(key),
    clear: () => real.clear(),
  });
  disk = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  await openStore();
  [file, base] = [payload(OLD), payload(OLD)];
  baseRevision = "0".repeat(64);
  native.invoke.mockReset();
  native.request.mockReset();
  native.invoke.mockImplementation(async (command: string, args: { content: string; keepMain: boolean }) => {
    if (command === "read_sync_folder") return { revision: "r", main: JSON.stringify(file), conflicts: [], base, baseRevision };
    if (command === "write_sync_folder") {
      writeAttempts += 1;
      if (failWrite) throw new Error("sync_folder_io");
      base = JSON.parse(args.content);
      if (!args.keepMain) {
        file = base;
        fileReplacements += 1;
      }
      written += 1;
      baseRevision = written.toString(16).padStart(64, "0");
    }
    return FOLDER;
  });
  cleanups = [connectSyncFolder(prefs)];
  await configureSyncFolder({ action: "bind", path: FOLDER.path });
});
afterEach(() => {
  unmount();
  cleanups.forEach((undo) => undo());
  for (const sync of ["gist", "folder"] as const) {
    acknowledgePreferenceChoices(sync, readPreferenceChoiceState(sync), () => true);
  }
  vi.unstubAllGlobals();
  localStorage.clear();
});

const error = () => readSyncFolderView().error;

async function linkGist() {
  const gistId = "abc123def456";
  let gist = payload(prefs.read());
  const calls: string[] = [];
  native.request.mockImplementation(async ({ url, method = "GET", body }: HttpRequest) => {
    const reply = (value: unknown) => ({ status: 200, headers: {}, text: JSON.stringify(value) });
    if (url.endsWith("/user")) return reply({ login: "me", id: 1 });
    if (!url.includes("/gists")) throw new Error("Unexpected HTTP request");
    calls.push(method);
    if (method === "POST" || method === "PATCH") gist = JSON.parse(JSON.parse(body!).files[GIST_SYNC_FILENAME].content);
    return reply({ id: gistId, owner: { id: 1 }, public: false, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(gist) } } });
  });
  await act(async () => expect(await createGist(prefs)).toMatchObject({ ok: true }));
  act(() => app.updateConfig((config) => ({ ...config, autoGistSync: true })));
  calls.length = 0;
  const auto = (push = true) => syncGistAutomatically({
    gistId, push, trigger: "foreground", isCurrent: () => true, canPush: () => true,
    onCheck: noop, onSync: noop, onApply: noop,
  }, prefs);
  return { auto, calls, remote: () => gist, change: (changes: PreferenceSnapshot) => {
    gist = { ...gist, preferences: { ...gist.preferences, ...changes } };
  } };
}

it.each([["gist", false], ["gist", true], ["folder", false], ["folder", true]] as const)(
  "keeps a choice for %s after the other transport syncs (reopened: %s)", async (source, reopened) => {
    const { auto, calls, remote, change } = await linkGist();
    refused.add(DENSITY);
    if (source === "gist") {
      change({ "lists.density": "compact" });
      expect(await auto()).toMatchObject({ code: "storage" });
      expect(getGistSyncMeta(disk).folderPreferences).toBeUndefined();
    } else {
      file = { ...file, preferences: { ...file.preferences, "lists.density": "compact" } };
      await syncFolder(true);
      expect(error()).toBe("error");
    }
    expect([density, onDisk().density]).toEqual(["compact", "comfortable"]);
    refused.clear();
    pickDensity("comfortable");
    if (source === "gist") await syncFolder(true);
    else expect(await auto()).toMatchObject({ ok: true });
    expect(readPreferenceChoiceState(source).keys).toContain("lists.density");
    if (reopened) {
      expect(await flushAutosave(true)).toBe(true);
      unmount();
      reload();
      await openStore();
    }
    if (source === "gist") expect(await auto()).toMatchObject({ ok: true, pushed: true });
    else await syncFolder(true);
    expect([error(), onDisk().density, remote().preferences?.["lists.density"], file.preferences?.["lists.density"]])
      .toEqual([undefined, "comfortable", "comfortable", "comfortable"]);
    expect([calls, writeAttempts, fileReplacements]).toEqual(source === "gist"
      ? [["GET", "GET", "GET", "PATCH"], 1, 1] : [["GET"], 1, 1]);
  });

it("keeps the Gist interruption protection when the folder syncs first", async () => {
  const { auto, calls, remote, change } = await linkGist();
  expect(await flushAutosave(true)).toBe(true);
  saveMain = false;
  change({ "goals.newStars": 17 });
  expect(await auto(false)).toMatchObject({ ok: true });
  expect(onDisk().newStars).toBe(17);
  unmount();
  reload();
  await openStore();
  saveMain = true;
  writeCurationHabitTargets({ newStars: 5 });
  await syncFolder(true);
  expect(await auto()).toMatchObject({ code: "review" });
  expect([onDisk().newStars, remote().preferences?.["goals.newStars"], file.preferences?.["goals.newStars"], calls, writeAttempts])
    .toEqual([5, 17, 5, ["GET", "GET"], 1]);
});

it.each([[false, 5], [true, 5], [false, 9], [true, 9]] as const)(
  "takes a later folder edit after a successful retry (clear saved: %s, edit: %s)", async (saved, chosen) => {
    file = payload(NEW);
    refused.add(DENSITY);
    await syncFolder(true);
    expect([onDisk().newStars, written, writeAttempts]).toEqual([17, 0, 0]);
    refused.clear();
    writeCurationHabitTargets({ newStars: chosen });
    pickDensity("comfortable");
    await syncFolder(true);
    expect([onDisk().newStars, file.preferences?.["goals.newStars"], written, writeAttempts, fileReplacements])
      .toEqual([chosen, chosen, 1, 1, 1]);
    if (saved) expect(await flushAutosave(true)).toBe(true);
    else saveMain = false;
    expect(getGistSyncMeta(disk).folderPreferences?.seen?.["goals.newStars"]).toBe(saved ? undefined : 17);
    unmount();
    reload();
    await openStore();
    saveMain = true;
    file = { ...base, preferences: { ...base.preferences, ...NEW } };
    await syncFolder(true);
    expect(error()).toBeUndefined();
    expect([onDisk().newStars, file.preferences?.["goals.newStars"], written, writeAttempts, fileReplacements])
      .toEqual([17, 17, 2, 2, 1]);
  });

it("uses the native base when reopening with an older unversioned seen record", async () => {
  unmount();
  disk = withGistSyncMeta(disk, { folderPreferences: { seen: NEW } });
  await openStore();
  file = payload(NEW);
  await syncFolder(true);
  expect([error(), onDisk().newStars, file.preferences?.["goals.newStars"], writeAttempts])
    .toEqual([undefined, 17, 17, 1]);
});

it("keeps a newer choice made while committing the folder base", async () => {
  file = payload(NEW);
  const invoke = native.invoke.getMockImplementation()!;
  native.invoke.mockImplementation(async (command, args) => {
    if (command === "write_sync_folder") {
      native.invoke.mockImplementation(invoke);
      writeCurationHabitTargets({ newStars: 5 });
    }
    return invoke(command, args);
  });
  await syncFolder(true);
  expect([error(), onDisk().newStars, file.preferences?.["goals.newStars"], writeAttempts])
    .toEqual([undefined, 5, 17, 1]);
  expect(localStorage.getItem(PREFERENCE_CHOICES_KEY)).toContain("goals.newStars");
  expect(JSON.stringify(file)).not.toContain("baseRevision");
  await syncFolder(true);
  expect([error(), onDisk().newStars, file.preferences?.["goals.newStars"], writeAttempts])
    .toEqual([undefined, 5, 5, 2]);
});

it("requires a comparison when a partial merge outlives its main-state record", async () => {
  file = payload(NEW);
  refused.add(DENSITY);
  saveMain = false;
  await syncFolder(true);
  expect([error(), onDisk().newStars, writeAttempts]).toEqual(["error", 17, 0]);
  unmount();
  expect(getGistSyncMeta(disk).folderPreferences).toBeUndefined();
  refused.clear();
  reload();
  await openStore();
  saveMain = true;
  refused.add(PREFERENCE_CHOICES_KEY);
  writeCurationHabitTargets({ newStars: 5 });
  for (const automatic of [true, false]) {
    await syncFolder(automatic);
    expect([error(), onDisk().newStars, file.preferences?.["goals.newStars"], writeAttempts])
      .toEqual(["preferencesReview", 5, 17, 0]);
  }
});

it.each([
  [DENSITY, "a reload", { density: "comfortable", newStars: 17 }],
  [DENSITY, "the same page", { density: "comfortable", newStars: 17 }],
  [GOALS, "a reload", { density: "compact", newStars: 5 }],
  [GOALS, "the same page", { density: "compact", newStars: 5 }],
])("%s refused, then stored after %s: file and base wait for it", async (key, how, kept) => {
  [file, base] = [payload(NEW), payload(OLD)];
  refused.add(key);
  for (let i = 0; i < 3; i += 1) {
    await syncFolder(true);
    expect(error()).toBe("error");
  }
  expect([written, onDisk(), file.preferences, base.preferences]).toEqual([0, kept, NEW, OLD]);
  if (how === "a reload") reload();
  refused.clear();
  await syncFolder(true);
  expect(error()).toBeUndefined();
  expect(onDisk()).toEqual({ density: "compact", newStars: 17 });
  expect([file.preferences, base.preferences]).toMatchObject([NEW, NEW]);
});

it.each([DENSITY, GOALS, PREFERENCE_CHOICES_KEY])("%s cannot be read: nothing is written anywhere", async (key) => {
  pickDensity("compact");
  writeCurationHabitTargets({ newStars: 9 });
  unreadable.add(key);
  for (const automatic of [true, false]) {
    await syncFolder(automatic);
    expect(error()).toBe("error");
  }
  expect(written).toBe(0);
  unreadable.clear();
  expect(onDisk()).toEqual({ density: "compact", newStars: 9 });
  await syncFolder(true);
  expect(file.preferences).toMatchObject({ "lists.density": "compact", "goals.newStars": 9 });
});

it("a refused edit is not sent before it is stored", async () => {
  refused.add(DENSITY);
  pickDensity("compact");
  await syncFolder(true);
  expect([error(), written]).toEqual(["error", 0]);
  refused.clear();
  await syncFolder(true);
  expect([onDisk().density, file.preferences?.["lists.density"], written]).toEqual(["compact", "compact", 1]);
});

const look = (change: Partial<AppearancePreferences>) => JSON.stringify({ ...LOOK, ...change });
it.each<[string, () => void, () => void, PreferenceSnapshot]>([
  ["no refusal at all", noop, () => localStorage.setItem(DENSITY, "compact"), { "lists.density": "compact" }],
  ["an edit taken back", () => {
    refused.add(DENSITY);
    pickDensity("compact");
    pickDensity("comfortable");
  }, () => localStorage.setItem(DENSITY, "compact"), { "lists.density": "compact" }],
  ["an edit of another preference in the same store", () => {
    refused.add(APPEARANCE);
    pickAppearance({ ...appearance, motion: "reduce" });
  }, () => localStorage.setItem(APPEARANCE, look({ accent: "rose" })), { "appearance.accent": "rose", "appearance.motion": "reduce" }],
  ["an older edit of the same preference", () => {
    refused.add(APPEARANCE);
    pickAppearance({ ...appearance, accent: "rose" });
  }, () => localStorage.setItem(APPEARANCE, look({ accent: "cobalt" })), { "appearance.accent": "cobalt" }],
])("another tab's choice after %s is sent, not undone, also after a reload", async (_, before, other, wanted) => {
  before();
  refused.clear();
  other();
  for (let i = 0; i < 2; i += 1) {
    await syncFolder(true);
    expect(error()).toBeUndefined();
    const { accent, motion } = readAppearancePreferences();
    expect({ "lists.density": onDisk().density, "appearance.accent": accent, "appearance.motion": motion }).toMatchObject(wanted);
    expect([file.preferences, base.preferences]).toMatchObject([wanted, wanted]);
    reload();
  }
});

describe.each([
  ["the density was refused", DENSITY],
  ["the file could not be written", null],
] as const)("the value from before a merge is chosen again after %s", (_, key) => {
  it.each([false, true])("reloaded in between: %s", async (again) => {
    [file, base] = [payload(NEW), payload(OLD)];
    if (key) refused.add(key);
    else failWrite = true;
    await syncFolder(true);
    expect([error(), written, onDisk().newStars]).toEqual(["error", 0, 17]);
    refused.clear();
    failWrite = false;
    writeCurationHabitTargets({ ...readCurationHabitTargets(), newStars: 5 });
    // Seen on screen, and turned down.
    pickDensity("comfortable");
    if (again) reload();
    await syncFolder(true);
    if (error()) await syncFolder(false);
    expect(error()).toBeUndefined();
    expect(onDisk()).toEqual({ density: "comfortable", newStars: 5 });
    expect([file.preferences, base.preferences]).toMatchObject([OLD, OLD]);
    // The folder has the choice now, so a later value from another device is news again.
    file = payload(NEW);
    await syncFolder(true);
    expect(onDisk()).toEqual({ density: "compact", newStars: 17 });
  });
});
