// @vitest-environment happy-dom
/** What the sync dialog shows for one account does nothing once another one has signed in. */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buildGistSyncPayload, GIST_SYNC_FILENAME, type AppConfig, type AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { createTranslator } from "../src/i18n";
import { DEFAULT_APPEARANCE_PREFERENCES } from "../src/lib/appearancePreferences";
import { registerGistStudio } from "../src/store/gistStudioAccess";
import { GistSyncHost } from "../src/views/settings/GistSyncHost";

const FIRST = "a".repeat(32);
const SECOND = "b".repeat(32);
const now = "2026-12-25T00:00:00.000Z";
const gistOf = (id: string) => ({
  id, owner: { id: id === FIRST ? 11 : 22 }, public: false, description: "", created_at: now, updated_at: now,
  files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(buildGistSyncPayload({}, { now })) } },
});

afterEach(cleanup);

/** One store and one fake GitHub; signing in as another only replaces the credential. */
function setup() {
  let state: AsterismState = createDemoState();
  state = { ...state, config: { ...state.config, gistSync: undefined } as AppConfig };
  const calls: string[] = [];
  let gate: Promise<void> | null = null;
  let session = new AbortController();
  const signIn = (token: string, own: string) => {
    session.abort();
    session = new AbortController();
    act(() => void registerGistStudio({
      http: {
        request: async ({ url, method = "GET" }) => {
          const path = new URL(url).pathname;
          if (path === "/user") return { status: 200, headers: {}, text: JSON.stringify({ id: own === FIRST ? 11 : 22 }) };
          calls.push(`${token} ${method} ${path}`);
          await gate;
          // A secret gist can be read by anyone who knows its address.
          return { status: 200, headers: {}, text: JSON.stringify(path === "/gists" ? [gistOf(own)] : gistOf(path.slice(7))) };
        },
      },
      token, hasAuth: true, credentialSignal: session.signal, getState: () => state, getGeneration: () => 0,
      setState: (update) => { state = typeof update === "function" ? update(state) : update; },
      runExclusive: async (_direction, task) => task(0),
    }));
  };
  signIn("gho_first", FIRST);
  const noop = () => {};
  render(
    <GistSyncHost
      state={state} locale="en" appearance={DEFAULT_APPEARANCE_PREFERENCES}
      display={{ theme: "light", onThemeChange: noop, density: "comfortable", onDensityChange: noop }}
      onSetUiLanguage={noop} onAppearanceChange={noop}
      shared={{ safety: "", visibility: "", open: "", lastSync: "", error: (code) => code }}
      autoSync={{ tr: createTranslator("en"), config: state.config, locale: "en", hasAuth: true, onUpdateConfig: noop, onOpenGithubSettings: noop }}
      onOpenGithubSettings={noop} onSignIn={noop} onClose={noop}
    />,
  );
  return {
    calls,
    linked: () => state.config.gistSync?.gistId,
    link: () => state.config.gistSync,
    linkElsewhere: (gistId: string) => { state = { ...state, config: { ...state.config, gistSync: { gistId } } }; },
    switchAccount: () => signIn("gho_second", SECOND),
    hold: () => {
      let release = () => {};
      gate = new Promise((done) => (release = done));
      return () => { gate = null; release(); };
    },
  };
}
const click = async (name: string) => fireEvent.click(await screen.findByTestId(`gist-sync-${name}`));
const failed = () => waitFor(() => expect(screen.getByTestId("gist-sync-state").dataset.view).toBe("failed"));

it("a shown candidate leaves the screen when another account signs in, which finds its own", async () => {
  const app = setup();
  const old = await screen.findByTestId("gist-sync-preview-gist");
  app.switchAccount();
  await failed();
  // Even a click on the button that was there before does nothing.
  fireEvent.click(old);
  expect(app.calls).toEqual(["gho_first GET /gists"]);
  expect(document.body.textContent).not.toContain(FIRST);
  await click("retry");
  expect((await screen.findByTestId("gist-sync-candidate")).textContent).toContain(SECOND);
  expect(app.calls.slice(1)).toEqual(["gho_second GET /gists"]);
  expect(app.linked()).toBeUndefined();
});

it("only reads until the preview is confirmed, and links with the confirmation", async () => {
  const app = setup();
  await click("preview-gist");
  await screen.findByTestId("gist-sync-preview");
  expect(app.linked()).toBeUndefined();
  expect(app.calls).toEqual(["gho_first GET /gists", `gho_first GET /gists/${FIRST}`]);
  await click("confirm");
  await screen.findByTestId("gist-sync-done");
  expect(app.linked()).toBe(FIRST);
  expect(app.link()?.reviewRequired).toBeUndefined();
});

it.each(["before", "during"])("shows no success when the device was linked elsewhere %s the confirmation", async (when) => {
  const app = setup();
  await click("preview-gist");
  await screen.findByTestId("gist-sync-preview");
  const release = app.hold();
  if (when === "before") app.linkElsewhere(SECOND);
  await click("confirm");
  if (when === "during") {
    await vi.waitFor(() => expect(app.calls).toHaveLength(3));
    app.linkElsewhere(SECOND);
  }
  await act(async () => release());
  await failed();
  expect(screen.queryByTestId("gist-sync-done")).toBeNull();
  expect(app.linked()).toBe(SECOND);
  expect(app.calls.filter((call) => !call.includes(" GET "))).toEqual([]);
});

it("a late preview of the first account is dropped", async () => {
  const app = setup();
  await screen.findByTestId("gist-sync-candidate");
  const release = app.hold();
  await click("preview-gist");
  await vi.waitFor(() => expect(app.calls).toHaveLength(2));
  app.switchAccount();
  await act(async () => release());
  await failed();
  expect(screen.queryByTestId("gist-sync-preview")).toBeNull();
  expect(app.linked()).toBeUndefined();
});

it("a preview of the first account cannot be confirmed as the second", async () => {
  const app = setup();
  await click("preview-gist");
  await screen.findByTestId("gist-sync-preview");
  const before = app.calls.length;
  app.switchAccount();
  await failed();
  expect(screen.queryByTestId("gist-sync-confirm")).toBeNull();
  expect(app.calls).toHaveLength(before);
  expect(app.linked()).toBeUndefined();
});
