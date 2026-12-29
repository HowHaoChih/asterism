// @vitest-environment happy-dom
/** The sync folder and preferences the browser refused, could not read, or got from another tab. */
import { buildGistSyncPayload, type AsterismState, type PreferenceSnapshot } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LIST_DENSITY_STORAGE_KEY as DENSITY, readListDensity, writeListDensity } from "../src/components/ListDensityToggle";
import {
  APPEARANCE_STORAGE_KEY as APPEARANCE, DEFAULT_APPEARANCE_PREFERENCES, readAppearancePreferences,
  writeAppearancePreferences, type AppearancePreferences,
} from "../src/lib/appearancePreferences";
import {
  CURATION_HABIT_GOALS_STORAGE_KEY as GOALS, readCurationHabitTargets, writeCurationHabitTargets,
} from "../src/lib/curationHabitStorage";
import { configureSyncFolder, connectSyncFolder, readSyncFolderView, syncFolder } from "../src/lib/desktopSyncFolder";
import { registerAutosave } from "../src/store/backupRestoreFlow";
import { registerGistStudio } from "../src/store/gistStudioAccess";
import { syncedPreferences } from "../src/views/settings/preferencesPackAccess";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../src/adapters/tauri", async (original) => ({
  ...(await original<typeof import("../src/adapters/tauri")>()),
  isTauriRuntime: () => true,
  loadTauriInvoke: async () => native.invoke,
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

let state: AsterismState;
/** What the page shows. */
let density: "comfortable" | "compact";
let appearance: AppearancePreferences;
let refused: Set<string>;
let unreadable: Set<string>;
let file: ReturnType<typeof payload>;
let base: ReturnType<typeof payload>;
let written: number;
let cleanups: Array<() => void>;

const pickDensity = (next: typeof density) => { density = next; writeListDensity(next); };
const pickAppearance = (next: AppearancePreferences) => {
  const previous = appearance;
  appearance = next;
  writeAppearancePreferences(next, undefined, previous);
};
const noop = () => {};
const reload = () => { density = readListDensity(); appearance = readAppearancePreferences(); };
const onDisk = () => ({ density: readListDensity(), newStars: readCurationHabitTargets().newStars });

beforeEach(async () => {
  localStorage.clear();
  [refused, unreadable, written] = [new Set(), new Set(), 0];
  appearance = LOOK;
  pickDensity("comfortable");
  pickAppearance(LOOK);
  writeCurationHabitTargets({ newStars: 5 });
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
  const demo = createDemoState();
  state = {
    ...demo, demoSeed: false, config: { ...demo.config, mode: "live", tastemakers: [] },
    decisions: {}, decisionAnnotations: {}, repos: {},
  };
  [file, base] = [payload(OLD), payload(OLD)];
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: { content: string }) => {
    if (command === "read_sync_folder") return { revision: "r", main: JSON.stringify(file), conflicts: [], base };
    if (command === "write_sync_folder") {
      file = JSON.parse(args.content);
      base = file;
      written += 1;
    }
    return FOLDER;
  });
  cleanups = [
    registerAutosave({ flush: async () => true, stop: noop }),
    connectSyncFolder(syncedPreferences(() => ({
      locale: "en", appearance, onSetUiLanguage: noop, onAppearanceChange: pickAppearance,
      display: { theme: "system", onThemeChange: noop, density, onDensityChange: pickDensity },
    }))),
    registerGistStudio({
      hasAuth: false, token: "", http: { request: vi.fn() }, getState: () => state, getGeneration: () => 0,
      setState: (next) => { state = typeof next === "function" ? next(state) : next; },
      runExclusive: async (_direction, task) => task(0),
    }),
  ];
  await configureSyncFolder({ action: "bind", path: FOLDER.path });
});
afterEach(() => {
  cleanups.forEach((undo) => undo());
  vi.unstubAllGlobals();
  localStorage.clear();
});

const error = () => readSyncFolderView().error;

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

it.each([DENSITY, GOALS])("%s cannot be read: nothing is written anywhere", async (key) => {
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
