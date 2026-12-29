// @vitest-environment happy-dom
/**
 * A preference the browser refused to store, compared again on the same page: what the dialog says,
 * what is written where, and what the next start of the app makes of it. The preferences go through
 * their real storage and the gist through a fake GitHub that keeps what it is sent.
 */
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGistSyncPayload, GIST_SYNC_FILENAME, SUPPORTED_LOCALES,
  type AppConfig, type AsterismState, type PreferenceSnapshot, type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { LIST_DENSITY_STORAGE_KEY, readListDensity, writeListDensity } from "../src/components/ListDensityToggle";
import { createTranslator } from "../src/i18n";
import { useAppearance } from "../src/hooks/useAppearance";
import {
  APPEARANCE_STORAGE_KEY, DEFAULT_APPEARANCE_PREFERENCES, readAppearancePreferences, writeAppearancePreferences,
  type AppearancePreferences,
} from "../src/lib/appearancePreferences";
import {
  CURATION_HABIT_GOALS_STORAGE_KEY, readCurationHabitTargets, writeCurationHabitTargets,
} from "../src/lib/curationHabitStorage";
import { PREFERENCE_CHOICES_KEY, readPreferenceChoices } from "../src/lib/preferenceWrites";
import { registerAutosave } from "../src/store/backupRestoreFlow";
import { registerGistStudio } from "../src/store/gistStudioAccess";
import { getGistSyncMeta, normalizeGistSyncMeta, withGistSyncMeta } from "../src/store/gistSyncMeta";
import { GIST_SYNC_STRINGS } from "../src/components/gistSyncStrings";
import { getGistAutoStatus, GIST_AUTO_RETRY } from "../src/store/gistAutoStatus";
import { GistAutoSyncRuntime } from "../src/store/GistAutoSyncRuntime";
import { GistSyncHost } from "../src/views/settings/GistSyncHost";

const GIST = "a".repeat(32);
const now = "2026-12-25T00:00:00.000Z";
const DENSITY = LIST_DENSITY_STORAGE_KEY;
const GOALS = CURATION_HABIT_GOALS_STORAGE_KEY;
const BASE: PreferenceSnapshot = { "lists.density": "comfortable", "goals.newStars": 5 };
const REMOTE: PreferenceSnapshot = { "lists.density": "compact", "goals.newStars": 17 };
const noop = () => {};

let state: AsterismState;
let gist: { files: Record<string, { content: string }> } & Record<string, unknown>;
let answer: "taken" | 403 | "lost";
let calls: string[];
let refused: Set<string>;
let unreadable: Set<string>;
let writes: string[];
let onWrite: (key: string) => void;
let account: { id: number } | "offline";
/** The next answers of the account check, before `account` counts again. */
let accountAnswers: number[];
let lang: SupportedLocale;
let cleanups: Array<() => void> = [];

const gistPreferences = () => JSON.parse(gist.files[GIST_SYNC_FILENAME].content).preferences as PreferenceSnapshot;
const changeGist = (preferences: PreferenceSnapshot) => {
  const payload = JSON.parse(gist.files[GIST_SYNC_FILENAME].content);
  payload.preferences = { ...payload.preferences, ...preferences };
  gist = { ...gist, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(payload) } } };
};
const base = () => getGistSyncMeta(state).companions?.preferences;
const onDisk = () => ({ density: readListDensity(), newStars: readCurationHabitTargets().newStars });
/** The shared base when the refused preference waits at its old value and the stored one has moved on. */
const baseOf = ({ density, newStars }: { density: string; newStars: number }) =>
  ({ "lists.density": density, "goals.newStars": newStars });
const patches = () => calls.filter((method) => method === "PATCH").length;

beforeEach(() => {
  localStorage.clear();
  [calls, writes, answer, account, accountAnswers, lang] = [[], [], "taken", { id: 1 }, [], "en"];
  onWrite = noop;
  [refused, unreadable] = [new Set(), new Set()];
  const demo = createDemoState();
  state = withGistSyncMeta(
    { ...demo, config: { ...demo.config, mode: "live", autoGistSync: false,
      gistSync: { gistId: GIST, ownerId: 1, writeVerified: true } } as AppConfig },
    { companions: { preferences: BASE } },
  );
  gist = {
    id: GIST, owner: { id: 1 }, public: false, description: "", created_at: now, updated_at: now,
    files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify({ ...buildGistSyncPayload({}, { now }), preferences: REMOTE }) } },
  };
  const real = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (unreadable.has(key)) throw new DOMException("blocked", "SecurityError");
      return real.getItem(key);
    },
    removeItem: (key: string) => real.removeItem(key),
    setItem: (key: string, value: string) => {
      if (key === DENSITY || key === GOALS) writes.push(key);
      if (refused.has(key)) throw new DOMException("full", "QuotaExceededError");
      real.setItem(key, value);
      onWrite(key);
    },
    clear: () => real.clear(),
  });
  cleanups = [
    registerAutosave({ flush: async () => true, stop: noop }),
    registerGistStudio({
      http: {
        request: async ({ url, method = "GET", body }) => {
          const { pathname } = new URL(url);
          if (pathname === "/user") {
            const status = accountAnswers.shift() ?? 200;
            if (status !== 200) return { status, headers: {}, text: "{}" };
            if (account === "offline") throw new Error("network unreachable");
            return { status: 200, headers: {}, text: JSON.stringify({ login: "reader", ...account }) };
          }
          calls.push(method);
          if (pathname === "/gists") return { status: 200, headers: {}, text: JSON.stringify([gist]) };
          if (method === "PATCH") {
            if (answer === 403) return { status: 403, headers: {}, text: "{}" };
            gist = { ...gist, files: JSON.parse(body!).files };
            if (answer === "lost") throw new Error("connection reset");
          }
          return { status: 200, headers: {}, text: JSON.stringify(gist) };
        },
      },
      token: "gho_reader", hasAuth: true, getState: () => state, getGeneration: () => 0,
      setState: (update) => { state = typeof update === "function" ? update(state) : update; },
      runExclusive: async (_direction, task) => task(0),
    }),
  ];
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  cleanups.splice(0).forEach((undo) => undo());
  localStorage.clear();
});

let dialog: (open: boolean) => void;
let pickAppearance: (change: Partial<AppearancePreferences>) => void;
let pickDensity: (next: "comfortable" | "compact") => void;
/** The app as far as the preferences go: a mount reads them from the storage, as a start does. */
function App({ auto = false }) {
  const [density, setDensity] = useState(() => readListDensity());
  const [appearance, changeAppearance] = useAppearance("light");
  pickAppearance = (change) => changeAppearance({ ...appearance, ...change });
  const [open, setOpen] = useState(!auto);
  dialog = setOpen;
  const onDensityChange = (next: "comfortable" | "compact") => { setDensity(next); writeListDensity(next); };
  pickDensity = onDensityChange;
  const shared = {
    state, locale: lang, appearance, onSetUiLanguage: noop, onAppearanceChange: changeAppearance,
    display: { theme: "system" as const, onThemeChange: noop, density, onDensityChange },
  };
  return (
    <>
      <output data-testid="screen">{density}</output>
      {auto && <GistAutoSyncRuntime {...shared} gistId={GIST} />}
      {open && (
        <GistSyncHost
          {...shared}
          shared={{ safety: "", visibility: "", open: "", lastSync: "", error: (code) => code }}
          autoSync={{ tr: createTranslator("en"), config: state.config, locale: "en", hasAuth: true, onUpdateConfig: noop, onOpenGithubSettings: noop }}
          onOpenGithubSettings={noop} onSignIn={noop} onClose={noop}
        />
      )}
    </>
  );
}
const start = () => void render(<App />);
/** The page is gone, and the faults of its storage with it. */
const reload = () => {
  cleanup();
  refused.clear();
  unreadable.clear();
  const { gistSyncMeta, ...saved } = JSON.parse(JSON.stringify(state));
  state = withGistSyncMeta(saved, normalizeGistSyncMeta(gistSyncMeta) ?? {});
  start();
};
const compared = () => screen.findByTestId("gist-sync-confirm");
/** Compares again on the same page, without a write of any kind. */
async function compareAgain(differs = true) {
  const before = [patches(), writes.length];
  const reads = calls.length;
  const retry = screen.queryByTestId("gist-sync-retry") ??
    (screen.queryByTestId("gist-sync-local") && screen.getByTestId("gist-sync-compare-again"));
  if (retry) fireEvent.click(retry);
  else {
    act(() => dialog(false));
    act(() => dialog(true));
  }
  await waitFor(() => expect(calls.length).toBeGreaterThan(reads));
  if (differs) await compared();
  else await screen.findByTestId("gist-sync-identical");
  expect([patches(), writes.length]).toEqual(before);
}
async function confirm(view: "done" | "local" | "problem") {
  fireEvent.click(await compared());
  return screen.findByTestId(`gist-sync-${view}`);
}
const VIEW = { taken: "done", 403: "local", lost: "local" } as const;

const SIDES = [
  ["density", DENSITY, { density: "comfortable", newStars: 17 }],
  ["weekly goal", GOALS, { density: "compact", newStars: 5 }],
] as const;
describe.each(SIDES)("the %s was refused", (_, key, kept) => {
  it.each(["taken", 403, "lost"] as const)("upload %s: still refused, then stored", async (upload) => {
    start();
    await compared();
    expect(writes).toEqual([]);
    refused.add(key);
    answer = upload;
    expect((await confirm(VIEW[upload])).textContent).toContain("saved only part");
    expect([calls, onDisk()]).toEqual([["GET", "GET", "PATCH"], kept]);
    expect(base()).toMatchObject(baseOf(kept));

    // The same page, and the storage still refuses: nothing of it may count as merged.
    answer = "taken";
    await compareAgain();
    const sent = patches();
    expect((await confirm("done")).textContent).toContain("was not saved on this device");
    expect(screen.getByTestId("gist-sync-not-stored")).toBeTruthy();
    expect(onDisk()).toEqual(kept);
    expect(base()).toMatchObject(baseOf(kept));
    // One upload for one yes.
    expect(patches() - sent).toBe(1);
    expect(gistPreferences()).toMatchObject(REMOTE);

    // The storage works again: the way the dialog names brings the rest.
    refused.clear();
    await compareAgain();
    await confirm("done");
    expect(screen.queryByTestId("gist-sync-not-stored")).toBeNull();
    expect(onDisk()).toEqual({ density: "compact", newStars: 17 });
    expect(base()).toMatchObject(REMOTE);
    const total = patches();

    expect(total).toBe(3);

    reload();
    await screen.findByTestId("gist-sync-identical");
    expect([patches(), onDisk()]).toEqual([total, { density: "compact", newStars: 17 }]);
    expect(gistPreferences()).toMatchObject(REMOTE);
  });

  it("a reload after the second refusal takes the stored value for no edit", async () => {
    start();
    await compared();
    refused.add(key);
    await confirm("done");
    await compareAgain();
    await confirm("done");
    expect(patches()).toBe(2);
    reload();
    await compared();
    expect(onDisk()).toEqual(kept);
    await confirm("done");
    expect([patches(), onDisk()]).toEqual([3, { density: "compact", newStars: 17 }]);
    expect(gistPreferences()).toMatchObject(REMOTE);
  });
});

it.each(SUPPORTED_LOCALES)("says that nothing was sent when the account could not be checked, and takes no old yes: %s", async (locale) => {
  lang = locale;
  start();
  await compared();
  account = "offline";
  fireEvent.click(await compared());
  expect((await screen.findByTestId("gist-sync-not-sent")).textContent).toBe(GIST_SYNC_STRINGS[locale].notSentCompare);
  expect(document.body.textContent).not.toContain(GIST_SYNC_STRINGS[locale].notSent);
  expect(screen.getByTestId("gist-sync-retry").textContent).toBe(GIST_SYNC_STRINGS[locale].compareAgain);
  expect(screen.queryByTestId("gist-sync-confirm")).toBeNull();
  expect([calls, writes, base()]).toEqual([["GET"], [], BASE]);
  account = { id: 1 };
  await compareAgain();
  await confirm("done");
  expect(patches()).toBe(1);
});

it("a refusal by the last account check before a creation leaves the focus on the heading", async () => {
  state = { ...state, config: { ...state.config, gistSync: undefined } as AppConfig };
  gist = { ...gist, files: {} };
  accountAnswers = [200, 200, 403];
  start();
  const create = await screen.findByTestId("gist-sync-create");
  await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
  create.focus();
  fireEvent.click(create);
  await screen.findByTestId("gist-sync-problem");
  expect(accountAnswers).toEqual([]);
  expect(calls).not.toContain("POST");
  expect(screen.queryByTestId("gist-sync-create")).toBeNull();
  await waitFor(() => expect(document.activeElement?.tagName).toBe("H3"));
});

it("an upload without an answer is not shown again once another account answers", async () => {
  start();
  await compared();
  answer = "lost";
  await confirm("local");
  const [sent, stored] = [patches(), writes.length];
  account = { id: 2 };
  fireEvent.click(screen.getByTestId("gist-sync-retry"));
  await waitFor(() => expect(state.config.gistSync).toBeUndefined());
  await waitFor(() => expect(screen.queryByTestId("gist-sync-local")).toBeNull());
  expect(screen.queryByTestId("gist-sync-confirm")).toBeNull();
  expect([patches(), writes.length]).toEqual([sent, stored]);
});

it("a value taken back in the gist is not uploaded again from the screen", async () => {
  start();
  await compared();
  refused.add(DENSITY);
  await confirm("done");
  expect(screen.getByTestId("screen").textContent).toBe("compact");
  changeGist({ "lists.density": "comfortable" });
  // The storage has that value already; what the screen still shows was never an edit.
  await compareAgain(false);
  expect(gistPreferences()["lists.density"]).toBe("comfortable");
  expect(patches()).toBe(1);
});

it("a new edit after the refusal is kept, stored and uploaded", async () => {
  start();
  await compared();
  refused.add(DENSITY);
  await confirm("done");
  writeCurationHabitTargets({ ...readCurationHabitTargets(), newStars: 20 });
  refused.clear();
  await compareAgain();
  await confirm("done");
  expect(onDisk()).toEqual({ density: "compact", newStars: 20 });
  expect(gistPreferences()).toMatchObject({ "lists.density": "compact", "goals.newStars": 20 });
});

it("an edit the browser refused stays an edit, and is stored once it can be", async () => {
  changeGist(BASE);
  start();
  await compared();
  refused.add(DENSITY);
  act(() => pickDensity("compact"));
  await compareAgain();
  expect((await confirm("done")).textContent).toContain("was not saved on this device");
  expect(gistPreferences()["lists.density"]).toBe("compact");
  expect(base()).toMatchObject(BASE);
  // Not the reader's old value, and not one of the gist: the edit is still there to be stored.
  refused.clear();
  await compareAgain();
  await confirm("done");
  expect(onDisk().density).toBe("compact");
  expect(base()).toMatchObject({ "lists.density": "compact" });
});

it("a choice made in another tab is read from the storage, not undone from this screen", async () => {
  changeGist(BASE);
  start();
  await compared();
  localStorage.setItem(DENSITY, "compact");
  await compareAgain();
  await confirm("done");
  expect(onDisk().density).toBe("compact");
  expect(gistPreferences()["lists.density"]).toBe("compact");
});

describe.each(SIDES)("the stored %s cannot be read", (_, key) => {
  beforeEach(() => {
    localStorage.setItem(DENSITY, "compact");
    writeCurationHabitTargets({ newStars: 17 });
    state = withGistSyncMeta(state, { companions: { preferences: REMOTE } });
  });
  afterEach(() => {
    expect([patches(), base()]).toEqual([0, REMOTE]);
    expect(gistPreferences()).toMatchObject(REMOTE);
    unreadable.clear();
    expect(onDisk()).toEqual({ density: "compact", newStars: 17 });
  });

  it("before a comparison: says so instead of comparing the defaults", async () => {
    unreadable.add(key);
    start();
    await waitFor(() => expect(document.body.textContent).toContain("could not read the preferences"));
    expect(screen.queryByTestId("gist-sync-confirm")).toBeNull();
  });

  it("after a comparison: the yes changes nothing", async () => {
    changeGist({ "goals.queueReviews": 9 });
    start();
    await compared();
    unreadable.add(key);
    const before = writes.length;
    expect((await confirm("problem")).textContent).toContain("could not read the preferences");
    expect(writes.length).toBe(before);
  });
});

it.each([
  [DENSITY, { density: "comfortable", newStars: 17 }], [GOALS, { density: "compact", newStars: 5 }],
])("%s cannot be read back after the write: neither stored nor refused", async (key, known) => {
  start();
  await compared();
  onWrite = (written) => { if (written === key) unreadable.add(key); };
  expect((await confirm("done")).textContent).toContain("not known yet");
  expect(base()).toMatchObject(baseOf(known));
  // It was stored after all, which the next comparison can tell.
  unreadable.clear();
  onWrite = noop;
  await compareAgain(false);
  expect(screen.getByTestId("gist-sync-identical")).toBeTruthy();
  expect([patches(), onDisk()]).toEqual([1, { density: "compact", newStars: 17 }]);
});

const inOtherTab = (key: string, value: string) => {
  const oldValue = localStorage.getItem(key);
  localStorage.setItem(key, value);
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: value })));
};
const look = (change: Partial<AppearancePreferences>) =>
  JSON.stringify({ ...DEFAULT_APPEARANCE_PREFERENCES, ...change });

/** This page was refused once; afterwards there is room again and another tab stores a choice. */
const OVERTAKEN: Array<[string, () => void, () => void, () => void]> = [
  ["an edit taken back here", () => {
    refused.add(DENSITY);
    act(() => pickDensity("compact"));
    act(() => pickDensity("comfortable"));
  }, () => inOtherTab(DENSITY, "compact"), () => {
    expect(onDisk().density).toBe("compact");
    expect(gistPreferences()["lists.density"]).toBe("compact");
  }],
  ["an edit of another preference in the same store", () => {
    refused.add(APPEARANCE_STORAGE_KEY);
    act(() => pickAppearance({ motion: "reduce" }));
  }, () => inOtherTab(APPEARANCE_STORAGE_KEY, look({ accent: "rose" })), () => {
    // The accent is the other tab's, and the motion picked here is still an edit.
    expect(readAppearancePreferences()).toMatchObject({ accent: "rose", motion: "reduce" });
    expect(gistPreferences()).toMatchObject({ "appearance.accent": "rose", "appearance.motion": "reduce" });
  }],
  ["an older edit of the same preference", () => {
    refused.add(APPEARANCE_STORAGE_KEY);
    act(() => pickAppearance({ accent: "rose" }));
  }, () => inOtherTab(APPEARANCE_STORAGE_KEY, look({ accent: "cobalt" })), () => {
    expect(readAppearancePreferences().accent).toBe("cobalt");
    expect(gistPreferences()["appearance.accent"]).toBe("cobalt");
  }],
  ["an older edit, with the other tab back at the first value", () => {
    refused.add(APPEARANCE_STORAGE_KEY);
    act(() => pickAppearance({ accent: "rose" }));
  }, () => {
    inOtherTab(APPEARANCE_STORAGE_KEY, look({ accent: "cobalt" }));
    inOtherTab(APPEARANCE_STORAGE_KEY, look({}));
  }, () => {
    expect(readAppearancePreferences().accent).toBe(DEFAULT_APPEARANCE_PREFERENCES.accent);
    expect(gistPreferences()["appearance.accent"]).not.toBe("rose");
  }],
  ["another preference, stored before the refusal and not seen here", () => {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, look({ accent: "rose" }));
    refused.add(APPEARANCE_STORAGE_KEY);
    act(() => pickAppearance({ motion: "reduce" }));
  }, noop, () => {
    expect(readAppearancePreferences()).toMatchObject({ accent: "rose", motion: "reduce" });
    expect(gistPreferences()).toMatchObject({ "appearance.accent": "rose", "appearance.motion": "reduce" });
  }],
];
describe("another tab stored a choice after this page was refused", () => {
  beforeEach(() => {
    writeAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES);
    const { accent, motion } = DEFAULT_APPEARANCE_PREFERENCES;
    const agreed = { ...BASE, "appearance.accent": accent, "appearance.motion": motion } as PreferenceSnapshot;
    state = withGistSyncMeta(state, { companions: { preferences: agreed } });
    changeGist(agreed);
  });

  it.each(OVERTAKEN)("manual sync: %s does not undo it", async (_, before, other, check) => {
    // Something to merge, so that there is a yes to give.
    changeGist({ "goals.newStars": 17 });
    start();
    await compared();
    before();
    refused.clear();
    other();
    await compareAgain();
    expect(patches()).toBe(0);
    await confirm("done");
    expect(screen.queryByTestId("gist-sync-not-stored")).toBeNull();
    expect(patches()).toBe(1);
    check();
    expect(base()).toMatchObject(gistPreferences());
    reload();
    await screen.findByTestId("gist-sync-identical");
    check();
    expect(patches()).toBe(1);
  });

  it.each(OVERTAKEN)("automatic sync: %s does not undo it", async (_, before, other, check) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    state = { ...state, config: { ...state.config, autoGistSync: true } as AppConfig };
    render(<App auto />);
    await settled("synced");
    before();
    refused.clear();
    other();
    act(() => writeCurationHabitTargets({ ...readCurationHabitTargets(), newStars: 6 }));
    act(() => void window.dispatchEvent(new Event("focus")));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await settled("synced");
    check();
    expect(gistPreferences()["goals.newStars"]).toBe(6);
    expect(patches()).toBe(1);
    expect(base()).toMatchObject(gistPreferences());
    cleanup();
    render(<App auto />);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await settled("synced");
    check();
    expect(patches()).toBe(1);
  });
});

const settled = async (phase: string) => {
  for (let i = 0; i < 60 && getGistAutoStatus().phase !== phase; i += 1) {
    await act(() => vi.advanceTimersByTimeAsync(250));
  }
  expect(getGistAutoStatus().phase).toBe(phase);
};
describe("automatic sync", () => {
  it.each(SIDES)("a refused %s is no edit to upload, before or after a reload", async (_, key, kept) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    state = { ...state, config: { ...state.config, autoGistSync: true } as AppConfig };
    refused.add(key);
    render(<App auto />);
    await settled("paused_attention");
    expect(getGistAutoStatus().error).toBe("storage");
    expect(onDisk()).toEqual(kept);
    // Asked to try again on the same page, with the storage still full, and well past the edit delay.
    act(() => void window.dispatchEvent(new Event(GIST_AUTO_RETRY)));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await settled("paused_attention");
    expect([patches(), onDisk()]).toEqual([0, kept]);
    expect(base()).toMatchObject(baseOf(kept));

    cleanup();
    refused.clear();
    render(<App auto />);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await settled("synced");
    expect(onDisk()).toEqual({ density: "compact", newStars: 17 });
    expect(gistPreferences()).toMatchObject(REMOTE);
    expect(base()).toMatchObject(REMOTE);
  });
});

/**
 * A merge that was stored only in part, and then the reader goes back to the value from before it.
 * Only the shared base can tell that choice from a device that has not seen the new value.
 */
describe("the value from before a partial merge is chosen again", () => {
  const goal = (newStars: number) => ({ ...readCurationHabitTargets(), newStars });
  const goalText = (newStars: number) => JSON.stringify({ version: 1, ...goal(newStars) });
  type Back = [string, () => void];
  const STORED: readonly Back[] = [
    ["here", () => act(() => void writeCurationHabitTargets(goal(5)))],
    ["in another tab", () => inOtherTab(GOALS, goalText(5))],
  ];
  // The new density was shown but never stored: the storage does not move at all.
  const REFUSED: readonly Back[] = [
    ["here", () => act(() => pickDensity("comfortable"))],
    ["in another tab, there and back", () => {
      inOtherTab(DENSITY, "compact");
      inOtherTab(DENSITY, "comfortable");
      // Its own page notes the choice as well, for whichever tab syncs next.
      inOtherTab(PREFERENCE_CHOICES_KEY, JSON.stringify(["lists.density"]));
    }],
  ];
  const CASES = [
    ...STORED.map(([where, back]) => ["the stored goal", where, back, { density: "compact", newStars: 5 }] as const),
    ...REFUSED.map(([where, back]) => ["the refused density", where, back, { density: "comfortable", newStars: 17 }] as const),
  ];
  const fake = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  const allowAuto = () => {
    state = { ...state, config: { ...state.config, autoGistSync: true } as AppConfig };
  };
  const check = (wanted: { density: string; newStars: number }) => {
    expect(onDisk()).toEqual(wanted);
    expect(gistPreferences()).toMatchObject(baseOf(wanted));
    expect(base()).toMatchObject(baseOf(wanted));
  };

  describe.each([false, true])("reloaded before the next sync: %s", (again) => {
    it.each(CASES)("%s, %s, manual sync", async (_, __, back, wanted) => {
      start();
      await compared();
      refused.add(DENSITY);
      await confirm("done");
      expect(onDisk()).toEqual({ density: "comfortable", newStars: 17 });
      expect(base()).toMatchObject({ "lists.density": "comfortable", "goals.newStars": 17 });
      refused.clear();
      back();
      if (again) {
        reload();
        await compared();
      } else await compareAgain();
      expect(patches()).toBe(1);
      await confirm("done");
      check(wanted);
      expect(patches()).toBe(2);
    });

    it.each(CASES)("%s, %s, automatic sync only", async (_, __, back, wanted) => {
      fake();
      allowAuto();
      refused.add(DENSITY);
      render(<App auto />);
      await settled("paused_attention");
      expect([patches(), base()]).toMatchObject([0, { "lists.density": "comfortable", "goals.newStars": 17 }]);
      refused.clear();
      back();
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      if (again) {
        cleanup();
        render(<App auto />);
      } else act(() => void window.dispatchEvent(new Event(GIST_AUTO_RETRY)));
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      await settled("synced");
      check(wanted);
      expect(patches()).toBe(1);
    });
  });

  it.each(CASES)("%s, %s, automatic sync after a manual one", async (_, __, back, wanted) => {
    start();
    await compared();
    refused.add(DENSITY);
    await confirm("done");
    refused.clear();
    back();
    cleanup();
    fake();
    allowAuto();
    render(<App auto />);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    if (getGistAutoStatus().phase !== "synced") act(() => void window.dispatchEvent(new Event(GIST_AUTO_RETRY)));
    await settled("synced");
    expect(onDisk()).toEqual(wanted);
  });

  it.each([403, "lost"] as const)("after an upload that ended with %s", async (upload) => {
    start();
    await compared();
    refused.add(DENSITY);
    answer = upload;
    await confirm("local");
    answer = "taken";
    refused.clear();
    act(() => void writeCurationHabitTargets(goal(5)));
    await compareAgain();
    expect(patches()).toBe(1);
    await confirm("done");
    check({ density: "compact", newStars: 5 });
    expect(patches()).toBe(2);
  });

  it("while only the reading queue was refused", async () => {
    const payload = JSON.parse(gist.files[GIST_SYNC_FILENAME].content);
    payload.readingQueue = [{ repo: "acme/queued", status: "queued", goalNote: "Goal", addedAt: now, updatedAt: now }];
    gist = { ...gist, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(payload) } } };
    start();
    await compared();
    refused.add("asterism:reading-queue");
    await confirm("done");
    refused.clear();
    act(() => void writeCurationHabitTargets(goal(5)));
    await compareAgain();
    await confirm("done");
    check({ density: "compact", newStars: 5 });
    expect(localStorage.getItem("asterism:reading-queue")).toContain("acme/queued");
  });
});

it("an edit made while the storage can neither be read nor written stays an edit", async () => {
  localStorage.setItem(DENSITY, "compact");
  changeGist({ "lists.density": "compact" });
  state = withGistSyncMeta(state, { companions: { preferences: { ...BASE, "lists.density": "compact" } } });
  start();
  await compared();
  unreadable.add(DENSITY);
  refused.add(DENSITY);
  act(() => pickDensity("comfortable"));
  unreadable.clear();
  refused.clear();
  await compareAgain();
  await confirm("done");
  expect(onDisk()).toEqual({ density: "comfortable", newStars: 17 });
  expect(gistPreferences()["lists.density"]).toBe("comfortable");
});

it("a choice from before a refusal does not answer the refused value", async () => {
  start();
  await compared();
  act(() => pickDensity("compact"));
  act(() => pickDensity("comfortable"));
  expect(localStorage.getItem(PREFERENCE_CHOICES_KEY)).toContain("lists.density");
  refused.add(DENSITY);
  await confirm("done");
  expect(readPreferenceChoices("gist")).not.toContain("lists.density");
  refused.clear();
  reload();
  await confirm("done");
  expect(onDisk().density).toBe("compact");
});
