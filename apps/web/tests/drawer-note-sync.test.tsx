// @vitest-environment happy-dom
/**
 * The note and tags in the triage drawer, in the real App, while something else changes the same
 * repository. All accounts, tokens and data are made up; GitHub is a function in this file.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GIST_SYNC_FILENAME, SUPPORTED_LOCALES, type AsterismState, type Decision, type GistSyncPayload } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/i18n";
import { currentNoteDraftSession, readDrawerNoteDraft, readNoteDraft, writeDrawerNoteDraft, writeNoteDraft } from "../src/store/noteDrafts";
import { buildLocalGistPayload } from "../src/store/starManager";
import { applyDecisionNote, applyDecisionNoteEdit } from "../src/store/stateTransitions";
import { LIBRARY_MOBILE_COPY } from "../src/views/library/mobileStrings";

type Store = ReturnType<typeof import("../src/store/useAsterism").useAsterism>;
const GIST = "a".repeat(32);
const mock = vi.hoisted(() => ({
  state: null as unknown,
  app: null as unknown,
  secrets: new Map<string, string>(),
  remote: null as unknown,
  revision: 0,
  accountId: 1,
  calls: [] as string[],
  patched: [] as unknown[],
}));
const app = () => mock.app as Store;

vi.mock("../src/store/useAsterism", async (load) => {
  const module = await load<typeof import("../src/store/useAsterism")>();
  return { ...module, useAsterism: () => (mock.app = module.useAsterism()) };
});
const gistBody = () => JSON.stringify({
  id: "a".repeat(32), owner: { id: 1 }, public: false, description: "",
  created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
  history: [{ version: String(mock.revision).padStart(40, "0") }],
  files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(mock.remote) } },
});
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => mock.state, saveState: async () => {},
      getCache: async () => null, setCache: async () => {},
    },
    secrets: {
      getSecret: async (key: string) => mock.secrets.get(key) ?? "",
      setSecret: async (key: string, value: string) => void mock.secrets.set(key, value),
      clearSecret: async (key: string) => void mock.secrets.delete(key),
    },
    http: {
      setBridgeState: () => {},
      request: async (req: { url: string; method?: string; body?: string; headers?: Record<string, string> }) => {
        const path = new URL(req.url).pathname;
        mock.calls.push(`${req.method ?? "GET"} ${path}`);
        const login = /fixture-([a-z]+)/.exec(JSON.stringify(req.headers ?? {}))?.[1];
        if (path === "/user" && login) {
          return { status: 200, headers: {}, text: JSON.stringify({ login, id: mock.accountId }) };
        }
        if (mock.remote && path.startsWith("/gists/")) {
          if (req.method === "PATCH") {
            mock.remote = JSON.parse(JSON.parse(req.body!).files[GIST_SYNC_FILENAME].content);
            mock.revision += 1;
            mock.patched.push(mock.remote);
          }
          return { status: 200, headers: {}, text: gistBody() };
        }
        return { status: 500, headers: {}, text: "" };
      },
    },
    bootstrap: async () => ({
      available: false, detectedEnvVars: [], ollamaModels: [], hasGithubToken: false, followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { TriageDrawer } = await import("../src/components/TriageDrawer");
const { preloadLazyViews } = await import("../src/lib/lazyView");
await preloadLazyViews();

const tr = (key: Parameters<typeof t>[1], vars?: Parameters<typeof t>[2]) => t("zh-TW", key, vars);
const REPO = "x18n-dev/x18n";

function seed(): AsterismState {
  const state = createDemoState();
  return {
    ...state,
    demoSeed: false,
    config: { ...state.config, mode: "live", me: "alice" },
    decisions: {
      ...state.decisions,
      [REPO]: { repo: REPO, decision: "keep", decidedAt: "2026-12-01T00:00:00.000Z", note: "Saved", tags: ["cli"] },
    },
  };
}
const saved = () => app().state.decisions[REPO];
const section = () => within(screen.getByTestId("drawer-notes"));
const note = () => section().getByRole<HTMLTextAreaElement>("textbox", { name: tr("drawer.notes.noteAria") });
const tag = () => section().getByRole<HTMLInputElement>("textbox", { name: tr("drawer.tags.aria") });
const type = (value: string) => fireEvent.change(note(), { target: { value } });
const blur = async () => {
  act(() => note().focus());
  await act(async () => note().blur());
};
const copy = LIBRARY_MOBILE_COPY["zh-TW"];
const press = (name: string) => act(async () => section().getByRole("button", { name }).click());
const signIn = (token: string) =>
  act(async () => void (await app().githubDeviceLogin.connect(token, new AbortController().signal)));
const addTag = (value: string) => {
  fireEvent.change(tag(), { target: { value } });
  fireEvent.keyDown(tag(), { key: "Enter" });
};
const removeTag = (name: string) =>
  fireEvent.click(section().getByRole("button", { name: tr("drawer.tags.remove", { tag: name }) }));
const close = async () => {
  fireEvent.click(screen.getAllByRole("button", { name: tr("drawer.closeAria") })[0]);
  await waitFor(() => expect(screen.queryByTestId("drawer-notes")).toBeNull());
};
/** What a background change saves meanwhile, without the Gist. */
const elsewhere = (text: string, tags: string[]) => act(() => app().updateDecisionNote(REPO, text, tags));
const libraryRow = () => document.querySelector<HTMLElement>(`li.library-row[data-repo="${REPO}"]`)!;
const libraryField = () => within(libraryRow()).getByPlaceholderText<HTMLInputElement>(tr("library.notePlaceholder"));
const openLibraryNote = () => fireEvent.click(libraryRow().querySelector(".library-note-button")!);

async function openDrawer() {
  fireEvent.click(screen.getByTestId("nav-library"));
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`li.library-row[data-repo="${REPO}"]`);
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.click(row.querySelector<HTMLElement>("button.library-row-name")!);
  await screen.findByTestId("drawer-notes", {}, { timeout: 5000 });
}
async function start(state = seed()) {
  mock.state = state;
  render(<App />);
  await screen.findByTestId("nav-library", {}, { timeout: 10_000 });
  await waitFor(() => expect(app().hydrated).toBe(true));
}

beforeEach(() => {
  localStorage.clear();
  mock.secrets.clear();
  mock.remote = null;
  mock.revision = 0;
  mock.accountId = 1;
  mock.calls = [];
  mock.patched = [];
  URL.createObjectURL = vi.fn(() => "blob:fixture");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe("automatic Gist sync while the drawer is open", () => {
  /** Linked, verified and signed in, as after switching automatic sync on in Settings. */
  async function linked() {
    const state = seed();
    state.config = {
      ...state.config,
      autoGistSync: true,
      gistSync: { gistId: GIST, ownerId: 1, writeVerified: true, lastDirection: "push", lastSyncedAt: "2026-12-02T00:00:00.000Z" },
    } as AsterismState["config"];
    mock.secrets.set("github_token", "fixture-alice-a");
    mock.remote = buildLocalGistPayload(state, "2026-12-02T00:00:00.000Z");
    await start(state);
    await waitFor(() => expect(mock.calls).toContain(`GET /gists/${GIST}`), { timeout: 5000 });
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    await openDrawer();
  }
  /** Another device uploads; this one checks again, as when the connection returns. */
  async function otherDevice(patch: { note?: string; tags?: string[] }) {
    const before = mock.remote as GistSyncPayload;
    mock.revision += 1;
    const updatedAt = new Date(Date.UTC(2026, 11, 20, 0, 0, mock.revision)).toISOString();
    mock.remote = {
      ...before,
      updatedAt,
      decisions: before.decisions.map((row) =>
        row.repo.toLowerCase() === REPO ? { ...row, ...patch, decidedAt: updatedAt } : row),
    };
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(saved()).toMatchObject(patch), { timeout: 5000 });
  }

  const snapshot = () => ({
    library: readNoteDraft(currentNoteDraftSession(), REPO)?.note?.to,
    drawer: screen.queryByTestId("drawer-notes") ? note().value : readDrawerNoteDraft(currentNoteDraftSession(), REPO)?.to,
    saved: saved().note,
    remote: (mock.remote as GistSyncPayload).decisions.find((row) => row.repo.toLowerCase() === REPO)?.note,
    patches: mock.calls.filter((call) => call.startsWith("PATCH ")).length,
  });

  it("keeps the Library draft when closing a conflicting drawer draft for the same repo", async () => {
    await linked();
    await close();
    openLibraryNote();
    fireEvent.change(libraryField(), { target: { value: "Library draft" } });
    fireEvent.keyDown(libraryField(), { key: "Escape" });
    await openDrawer();
    type("Drawer draft");
    expect(snapshot()).toEqual({ library: "Library draft", drawer: "Drawer draft", saved: "Saved", remote: "Saved", patches: 0 });
    await otherDevice({ note: "S1" });
    expect(snapshot()).toEqual({ library: "Library draft", drawer: "Drawer draft", saved: "S1", remote: "S1", patches: 0 });
    await close();
    expect(snapshot()).toEqual({ library: "Library draft", drawer: "Drawer draft", saved: "S1", remote: "S1", patches: 0 });
    openLibraryNote();
    expect(libraryField().value).toBe("Library draft");
    fireEvent.keyDown(libraryField(), { key: "Escape" });
    await openDrawer();
    expect(note().value).toBe("Drawer draft");
    await press(copy.useNewer);
    await close();
    expect(snapshot()).toEqual({ library: "Library draft", drawer: undefined, saved: "S1", remote: "S1", patches: 0 });
  });

  it("keeps a reopened drawer draft when sync returns to its original base", async () => {
    await linked();
    type("Mine");
    expect(snapshot()).toEqual({ library: undefined, drawer: "Mine", saved: "Saved", remote: "Saved", patches: 0 });
    await otherDevice({ note: "S1" });
    await close();
    expect(snapshot()).toMatchObject({ drawer: "Mine", saved: "S1", remote: "S1", patches: 0 });
    await openDrawer();
    expect(note().value).toBe("Mine");
    await otherDevice({ note: "Saved" });
    expect(snapshot()).toMatchObject({ drawer: "Mine", saved: "Saved", remote: "Saved", patches: 0 });
    await close();
    expect(snapshot()).toMatchObject({ drawer: "Mine", saved: "Saved", remote: "Saved", patches: 0 });
    await openDrawer();
    expect(note().value).toBe("Mine");
    expect(section().getByRole("alert").textContent).toContain("Saved");
    await blur();
    await act(async () => { await new Promise((done) => setTimeout(done, 10_000)); });
    expect(snapshot()).toEqual({ library: undefined, drawer: "Mine", saved: "Saved", remote: "Saved", patches: 0 });
  }, 30_000);

  it("asks again after a choice when the saved note changes again, and keeps synced tags", async () => {
    await linked();
    type("Mine");
    await otherDevice({ note: "S1" });
    await press(copy.keepMine);
    expect(section().queryByRole("alert")).toBeNull();
    await otherDevice({ note: "S2", tags: ["cli", "synced"] });
    expect(section().getByRole("alert").textContent).toContain("S2");
    await blur();
    await close();
    expect(snapshot()).toMatchObject({ drawer: "Mine", saved: "S2", remote: "S2", patches: 0 });
    await openDrawer();
    await press(copy.keepMine);
    await close();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli", "synced"] });
    await waitFor(() => expect(mock.patched).toHaveLength(1), { timeout: 15_000 });
    expect(snapshot()).toEqual({ library: undefined, drawer: undefined, saved: "Mine", remote: "Mine", patches: 1 });
  }, 30_000);

  it("closing the untouched drawer keeps the synced note here and in the Gist", async () => {
    await linked();
    await otherDevice({ note: "Synced" });
    await close();
    // Long enough for the upload that an edit causes after 8 s.
    await act(async () => { await new Promise((done) => setTimeout(done, 10_000)); });
    const remote = (mock.remote as GistSyncPayload).decisions.find((row) => row.repo.toLowerCase() === REPO)!;
    expect({ here: saved().note, gist: remote.note, uploads: mock.patched.length })
      .toEqual({ here: "Synced", gist: "Synced", uploads: 0 });
  }, 30_000);

  it("adding a tag keeps the synced note", async () => {
    await linked();
    await otherDevice({ note: "Synced" });
    addTag("new");
    expect(saved()).toMatchObject({ note: "Synced", tags: ["cli", "new"] });
  });

  it("saving a changed note keeps the synced tags", async () => {
    await linked();
    type("Mine");
    await otherDevice({ tags: ["cli", "synced"] });
    await blur();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli", "synced"] });
  });
});

describe("another change while the drawer is open", () => {
  it("an untouched note shows the newer one", async () => {
    await start(); await openDrawer();
    elsewhere("Synced", ["cli"]);
    expect(note().value).toBe("Synced");
  });
  it("focusing and leaving the untouched note saves nothing", async () => {
    await start(); await openDrawer();
    elsewhere("Synced", ["cli"]);
    await blur();
    expect(saved().note).toBe("Synced");
  });
  it("removing a tag keeps the newer note", async () => {
    await start(); await openDrawer();
    elsewhere("Synced", ["cli", "synced"]);
    removeTag("cli");
    expect(saved()).toMatchObject({ note: "Synced", tags: ["synced"] });
  });
  it("adding a tag keeps newer tags", async () => {
    await start(); await openDrawer();
    fireEvent.change(tag(), { target: { value: "new" } });
    elsewhere("Saved", ["cli", "synced"]);
    fireEvent.keyDown(tag(), { key: "Enter" });
    expect(saved()).toMatchObject({ note: "Saved", tags: ["cli", "synced", "new"] });
  });
  it("a note changed on both sides is not overwritten without asking, on blur", async () => {
    await start(); await openDrawer();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    await blur();
    expect(saved().note).toBe("Synced");
    expect(note().value).toBe("Mine");
  });
  it("a note changed on both sides is not overwritten without asking, on a tag", async () => {
    await start(); await openDrawer();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    addTag("new");
    expect(saved().note).toBe("Synced");
  });
  it("closing with a note changed on both sides loses neither", async () => {
    await start(); await openDrawer();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    await close();
    expect(saved().note).toBe("Synced");
    await openDrawer();
    expect(note().value).toBe("Mine");
  });
  it("a kept note is saved over the newer one, which was shown", async () => {
    await start(); await openDrawer();
    type("Mine");
    elsewhere("Synced", ["cli", "synced"]);
    const alert = section().getByRole("alert");
    expect(alert.textContent).toContain("Synced");
    await press(copy.keepMine);
    expect(section().queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(note());
    await close();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli", "synced"] });
    await openDrawer();
    expect(section().queryByRole("alert")).toBeNull();
  });
  it("the newer note can be taken, also after closing and opening again", async () => {
    await start(); await openDrawer();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    await close();
    await openDrawer();
    // Found again, but not touched: leaving decides nothing.
    await close();
    await openDrawer();
    expect(note().value).toBe("Mine");
    await press(copy.useNewer);
    expect(note().value).toBe("Synced");
    await close();
    await openDrawer();
    expect(section().queryByRole("alert")).toBeNull();
    expect([note().value, saved().note]).toEqual(["Synced", "Synced"]);
  });
  it("a found note that is typed on and kept does not come back", async () => {
    await start(); await openDrawer();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    await close();
    await openDrawer();
    type("Mine, longer");
    await press(copy.keepMine);
    await close();
    expect(saved().note).toBe("Mine, longer");
    elsewhere("Synced again", ["cli"]);
    await openDrawer();
    expect(section().queryByRole("alert")).toBeNull();
    expect(note().value).toBe("Synced again");
  });
  it("asks when the focus is taken away by a dialog that opens", async () => {
    const errors = vi.spyOn(console, "error");
    await start(); await openDrawer();
    act(() => note().focus());
    type("Mine");
    elsewhere("Synced", ["cli"]);
    // The question before a reset, which a shared link or the tray can equally put on top.
    await act(async () => void app().resetToDemo());
    const cancel = await screen.findByRole("button", { name: tr("settings.data.resetConfirm.cancel") });
    expect(document.activeElement).not.toBe(note());
    expect([saved().note, note().value]).toEqual(["Synced", "Mine"]);
    expect(errors.mock.calls.filter(([text]) => String(text).includes("flushSync"))).toEqual([]);
    errors.mockRestore();
    await act(async () => cancel.click());
    expect(note().value).toBe("Mine");
  });
  it("a draft of the Library is neither saved nor lost by the drawer", async () => {
    await start(); await openDrawer(); await close();
    openLibraryNote();
    fireEvent.change(libraryField(), { target: { value: "Unsaved" } });
    fireEvent.keyDown(libraryField(), { key: "Escape" });
    await openDrawer();
    expect(note().value).toBe("Saved");
    await blur();
    await close();
    expect(saved().note).toBe("Saved");
    openLibraryNote();
    expect(libraryField().value).toBe("Unsaved");
  });
  it("cancelling the Library form leaves the drawer conflict and saved values alone", async () => {
    await start(); await openDrawer(); await close();
    openLibraryNote();
    fireEvent.change(libraryField(), { target: { value: "Library draft" } });
    fireEvent.keyDown(libraryField(), { key: "Escape" });
    await openDrawer();
    type("Drawer draft");
    elsewhere("S1", ["cli"]);
    await close();
    openLibraryNote();
    fireEvent.click(within(libraryRow()).getByRole("button", { name: tr("library.cancel") }));
    expect(readNoteDraft(currentNoteDraftSession(), REPO)).toBeUndefined();
    await openDrawer();
    expect([note().value, saved().note]).toEqual(["Drawer draft", "S1"]);
  });
  it("without any change nothing is saved", async () => {
    await start(); await openDrawer();
    const before = app().state.decisions;
    await blur();
    await close();
    expect(app().state.decisions).toBe(before);
  });
  it("a typed note is saved on closing", async () => {
    await start(); await openDrawer();
    type("Mine");
    await close();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli"] });
  });
});

describe("the data or the account is replaced while the drawer is open", () => {
  /** Chosen in Settings; the file is still being read when the drawer opens. */
  async function slowImport() {
    fireEvent.click(screen.getByTestId("nav-settings"));
    await screen.findByText(tr("settings.data.import"));
    let finish = (_text: string) => {};
    const file = new File(["{}"], "backup.json");
    file.text = () => new Promise((resolve) => (finish = resolve));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await openDrawer();
    return (backup: AsterismState) => act(async () => finish(JSON.stringify(backup)));
  }
  it.each(["another account", "signing out", "an import", "a reset"])(
    "%s clears both parked drafts and rejects writes from their old session",
    async (boundary) => {
      await start();
      await signIn("fixture-alice-a");
      await openDrawer();
      await close();
      openLibraryNote();
      fireEvent.change(libraryField(), { target: { value: "Library draft" } });
      fireEvent.keyDown(libraryField(), { key: "Escape" });
      await openDrawer();
      type("Drawer draft");
      elsewhere("S1", ["cli"]);
      await close();
      const old = currentNoteDraftSession();
      const library = readNoteDraft(old, REPO)!;
      const drawer = readDrawerNoteDraft(old, REPO)!;
      expect([library.note?.to, drawer.to]).toEqual(["Library draft", "Drawer draft"]);

      if (boundary === "another account") {
        mock.accountId = 2;
        await signIn("fixture-bob-a");
      } else if (boundary === "signing out") {
        await act(() => app().githubDeviceLogin.disconnect!());
      } else if (boundary === "an import") {
        const finish = await slowImport();
        await finish(seed());
        await waitFor(() => expect(saved().note).toBe("Saved"));
      } else {
        await act(async () => void app().resetToDemo());
        fireEvent.click(await screen.findByRole("button", { name: tr("settings.data.resetConfirm.confirm") }));
        await waitFor(() => expect(app().state.config.mode).toBe("demo"));
      }

      const current = currentNoteDraftSession();
      expect(current).not.toBe(old);
      writeNoteDraft(old, REPO, library);
      writeDrawerNoteDraft(old, REPO, drawer);
      expect([readNoteDraft(current, REPO), readDrawerNoteDraft(current, REPO)]).toEqual([undefined, undefined]);
      expect(mock.calls.filter((call) => call.startsWith("PATCH "))).toEqual([]);
    },
  );
  it("an import is not undone by closing the untouched drawer", async () => {
    await start();
    const finish = await slowImport();
    const backup = seed();
    backup.decisions[REPO].note = "Imported";
    await finish(backup);
    await waitFor(() => expect(saved().note).toBe("Imported"));
    await close();
    expect(saved().note).toBe("Imported");
  });
  it("a typed note does not follow into imported data without that decision", async () => {
    await start();
    const finish = await slowImport();
    type("Private");
    const backup = seed();
    delete backup.decisions[REPO];
    await finish(backup);
    await waitFor(() => expect(saved()).toBeUndefined());
    expect(app().state.decisionAnnotations?.[REPO]?.note).toBeUndefined();
  });
  it("nor does the first note of a repository", async () => {
    const before = seed();
    before.decisions[REPO].note = "";
    await start(before);
    const finish = await slowImport();
    type("Private");
    const backup = seed();
    delete backup.decisions[REPO];
    await finish(backup);
    await waitFor(() => expect(saved()).toBeUndefined());
    expect(app().state.decisionAnnotations?.[REPO]?.note).toBeUndefined();
  });
  it("a typed note is not saved after another account signed in", async () => {
    await start(); await openDrawer();
    type("Private");
    await signIn("fixture-bob-a");
    expect(app().state.config.me).toBe("bob");
    if (screen.queryByTestId("drawer-notes")) await close();
    expect(saved().note).toBe("Saved");
  });
  it.each([["the same account", 1, "Private"], ["another account with the same name", 2, "Saved"]])(
    "signing in again as %s",
    async (_, id, kept) => {
      await start();
      await signIn("fixture-alice-a");
      await openDrawer();
      type("Private");
      act(() => note().focus());
      mock.accountId = id;
      await signIn("fixture-alice-b");
      expect(note().value).toBe(kept);
      expect(document.activeElement).toBe(note());
      await close();
      expect(saved().note).toBe(kept);
    },
  );
  it("a typed note does not follow into the reset data", async () => {
    await start(); await openDrawer();
    type("Private");
    await act(async () => void app().resetToDemo());
    fireEvent.click(await screen.findByRole("button", { name: tr("settings.data.resetConfirm.confirm") }));
    await waitFor(() => expect(app().state.config.mode).toBe("demo"));
    if (screen.queryByTestId("drawer-notes")) await close();
    expect(JSON.stringify([app().state.decisions, app().state.decisionAnnotations])).not.toContain("Private");
  });
  it("a typed note does not follow into the data from before an import", async () => {
    await start();
    const finish = await slowImport();
    const backup = seed();
    backup.decisions[REPO].note = "Imported";
    await finish(backup);
    await waitFor(() => expect(note().value).toBe("Imported"));
    type("Private");
    await act(async () => void app().restorePreImportSnapshot());
    expect(note().value).toBe("Saved");
    await close();
    expect(saved().note).toBe("Saved");
  });
});

describe("another repository in the same drawer (component)", () => {
  const OTHER = "acme/other";
  let set: (update: (state: AsterismState) => AsterismState) => void;
  let show: (repo: string) => void;
  let current: AsterismState;
  function Host() {
    const [state, setState] = useState<AsterismState>(() => {
      const base = seed();
      const row: Decision = { repo: OTHER, decision: "keep", decidedAt: "2026-12-01T00:00:00Z", note: "Other", tags: [] };
      return {
        ...base,
        repos: { ...base.repos, [OTHER]: { ...base.repos[REPO], fullName: OTHER } },
        decisions: { ...base.decisions, [OTHER]: row },
      };
    });
    const [repo, setRepo] = useState(REPO);
    set = setState; show = setRepo; current = state;
    return (
      <TriageDrawer
        repo={state.repos[repo]} brief={null} starredBy={[]} decision={state.decisions[repo]}
        loading={false} llmEnabled={false} locale="zh-TW"
        onClose={() => {}} onRefresh={() => {}} onDecide={() => {}} onUndo={() => {}} tastemakers={[]}
        onUpdateNote={(name, edit) => setState((prev) => applyDecisionNoteEdit(prev, name, edit) ?? prev)}
      />
    );
  }
  it("a typed note goes to its own repository", async () => {
    render(<Host />);
    type("Mine");
    await act(async () => show(OTHER));
    expect(note().value).toBe("Other");
    expect([current.decisions[REPO].note, current.decisions[OTHER].note]).toEqual(["Mine", "Other"]);
  });
  it("leaving an untouched repository keeps its newer note", async () => {
    render(<Host />);
    act(() => set((prev) => applyDecisionNote(prev, REPO, "Synced", ["cli"])));
    await act(async () => show(OTHER));
    expect([current.decisions[REPO].note, current.decisions[OTHER].note]).toEqual(["Synced", "Other"]);
  });
});

describe("the question in every language (component)", () => {
  it.each(SUPPORTED_LOCALES)("%s", async (locale) => {
    const words = LIBRARY_MOBILE_COPY[locale];
    const row: Decision = { repo: REPO, decision: "keep", decidedAt: "2026-12-01T00:00:00Z", note: "Saved", tags: [] };
    const onUpdateNote = vi.fn(() => false);
    const drawer = (decision: Decision) => (
      <TriageDrawer
        repo={seed().repos[REPO]} brief={null} starredBy={[]} decision={decision} loading={false}
        llmEnabled={false} locale={locale} onClose={() => {}} onRefresh={() => {}} onDecide={() => {}}
        onUndo={() => {}} tastemakers={[]} onUpdateNote={onUpdateNote}
      />
    );
    const view = render(drawer(row));
    const field = () => section().getAllByRole<HTMLTextAreaElement>("textbox")[0];
    fireEvent.change(field(), { target: { value: "Mine" } });
    view.rerender(drawer({ ...row, note: "" }));
    const alert = section().getByRole("alert");
    expect(alert.textContent).toBe(`${words.noteChanged} ${words.emptyValue}`);
    for (const name of [words.keepMine, words.useNewer]) {
      expect(section().getByRole("button", { name }).getAttribute("aria-describedby")).toBe(alert.id);
    }
    fireEvent.click(section().getByRole("button", { name: words.useNewer }));
    expect(field().value).toBe("");
    expect(onUpdateNote).not.toHaveBeenCalled();
  });
});
