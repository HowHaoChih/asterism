// @vitest-environment happy-dom
/** What the sync dialog says about each preference that a merge brings, through the real preference storage. */
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  buildGistSyncPayload, GIST_SYNC_FILENAME, type AppConfig, type AsterismState, type PreferenceSnapshot,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { LIST_DENSITY_STORAGE_KEY, readListDensity, writeListDensity } from "../src/components/ListDensityToggle";
import { createTranslator } from "../src/i18n";
import { DEFAULT_APPEARANCE_PREFERENCES } from "../src/lib/appearancePreferences";
import { CURATION_HABIT_GOALS_STORAGE_KEY, readCurationHabitTargets } from "../src/lib/curationHabitStorage";
import { registerAutosave } from "../src/store/backupRestoreFlow";
import { registerGistStudio } from "../src/store/gistStudioAccess";
import { getGistSyncMeta, withGistSyncMeta } from "../src/store/gistSyncMeta";
import { GistSyncHost } from "../src/views/settings/GistSyncHost";

const GIST = "a".repeat(32);
const now = "2026-12-25T00:00:00.000Z";
const DENSITY = LIST_DENSITY_STORAGE_KEY;
const GOALS = CURATION_HABIT_GOALS_STORAGE_KEY;
const BOTH: PreferenceSnapshot = { "lists.density": "compact", "goals.newStars": 17 };
/** What this device and the gist had in common after the last sync; the other device changed some of it since. */
const BASE: PreferenceSnapshot = { "lists.density": "comfortable", "goals.newStars": 5 };
const TEXT = {
  all: "is saved on this device",
  some: "saved only part",
  none: "was not saved on this device",
};
const noop = () => {};

let state: AsterismState;
let cleanups: Array<() => void> = [];
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  cleanups.splice(0).forEach((undo) => undo());
});

function Host() {
  const [density, setDensity] = useState(readListDensity);
  return (
    <GistSyncHost
      state={state} locale="en" appearance={DEFAULT_APPEARANCE_PREFERENCES}
      display={{
        theme: "system", onThemeChange: noop, density,
        onDensityChange: (next) => { setDensity(next); writeListDensity(next); },
      }}
      onSetUiLanguage={noop} onAppearanceChange={noop}
      shared={{ safety: "", visibility: "", open: "", lastSync: "", error: (code) => code }}
      autoSync={{ tr: createTranslator("en"), config: state.config, locale: "en", hasAuth: true, onUpdateConfig: noop, onOpenGithubSettings: noop }}
      onOpenGithubSettings={noop} onSignIn={noop} onClose={noop}
    />
  );
}

/** A linked device whose main state has everything already: only preferences can change here. */
function start(preferences: PreferenceSnapshot, upload: "taken" | 403 | "lost") {
  const demo = createDemoState();
  state = withGistSyncMeta(
    { ...demo, config: { ...demo.config, gistSync: { gistId: GIST, ownerId: 1, writeVerified: true } } as AppConfig },
    { companions: { preferences: BASE } },
  );
  const gist = {
    id: GIST, owner: { id: 1 }, public: false, description: "", created_at: now, updated_at: now,
    files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify({ ...buildGistSyncPayload({}, { now }), preferences: { ...BASE, ...preferences } }) } },
  };
  const patches: string[] = [];
  cleanups.push(registerAutosave({ flush: async () => true, stop: noop }));
  cleanups.push(registerGistStudio({
    http: {
      request: async ({ url, method = "GET", body }) => {
        if (method === "PATCH") {
          patches.push(body ?? "");
          if (upload === "lost") throw new Error("connection reset");
          if (upload === 403) return { status: 403, headers: {}, text: "{}" };
        }
        const { pathname } = new URL(url);
        const answer = pathname === "/user" ? { login: "reader", id: 1 } : pathname === "/gists" ? [gist] : gist;
        return { status: 200, headers: {}, text: JSON.stringify(answer) };
      },
    },
    token: "gho_reader", hasAuth: true, getState: () => state, getGeneration: () => 0,
    setState: (update) => { state = typeof update === "function" ? update(state) : update; },
    runExclusive: async (_direction, task) => task(0),
  }));
  return patches;
}

/** The browser refuses to store these keys from now on. */
function refuse(keys: readonly string[]) {
  const real = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => real.getItem(key),
    removeItem: (key: string) => real.removeItem(key),
    setItem: (key: string, value: string) => {
      if (keys.includes(key)) throw new DOMException("full", "QuotaExceededError");
      real.setItem(key, value);
    },
  });
}

const CASES: Array<[string, PreferenceSnapshot, readonly string[], keyof typeof TEXT]> = [
  ["both stored", BOTH, [], "all"],
  ["density refused, goal stored", BOTH, [DENSITY], "some"],
  ["density stored, goal refused", BOTH, [GOALS], "some"],
  ["both refused", BOTH, [DENSITY, GOALS], "none"],
  // A refused key that nothing had to be written to says nothing about this merge.
  ["density stored, goal unchanged", { "lists.density": "compact" }, [GOALS], "all"],
  ["density refused, goal unchanged", { "lists.density": "compact" }, [DENSITY], "none"],
  ["goal stored, density unchanged", { "goals.newStars": 17 }, [DENSITY], "all"],
  ["goal refused, density unchanged", { "goals.newStars": 17 }, [GOALS], "none"],
];
it.each((["taken", 403, "lost"] as const).flatMap((upload) => CASES.map((row) => [upload, ...row] as const)))(
  "upload %s: %s",
  async (upload, _, preferences, refused, local) => {
    const patches = start(preferences, upload);
    render(<Host />);
    await screen.findByTestId("gist-sync-preview");
    expect(patches).toEqual([]);
    refuse(refused);
    fireEvent.click(screen.getByTestId("gist-sync-confirm"));

    if (upload === "taken") {
      await screen.findByTestId("gist-sync-done");
      const notice = screen.queryByTestId("gist-sync-not-stored");
      if (local === "all") expect(notice).toBeNull();
      else expect(notice?.textContent).toContain(TEXT[local]);
    } else {
      const notice = await screen.findByTestId("gist-sync-local");
      expect(notice.textContent).toContain(TEXT[local]);
      expect(screen.queryByTestId("gist-sync-done")).toBeNull();
    }
    expect(patches).toHaveLength(1);

    // What the browser kept, preference by preference.
    expect(readListDensity()).toBe(
      preferences["lists.density"] && !refused.includes(DENSITY) ? "compact" : "comfortable",
    );
    expect(readCurationHabitTargets().newStars === 17).toBe(
      preferences["goals.newStars"] !== undefined && !refused.includes(GOALS),
    );
    // Each preference that was kept moves its base on; a refused one waits.
    expect(getGistSyncMeta(state).companions?.preferences).toMatchObject({
      "lists.density": refused.includes(DENSITY) ? BASE["lists.density"] : { ...BASE, ...preferences }["lists.density"],
      "goals.newStars": refused.includes(GOALS) ? BASE["goals.newStars"] : { ...BASE, ...preferences }["goals.newStars"],
    });
  },
);
