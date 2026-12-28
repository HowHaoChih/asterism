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
  id, public: false, description: "", created_at: now, updated_at: now,
  files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(buildGistSyncPayload({}, { now })) } },
});

afterEach(cleanup);

/** One store and one fake GitHub; signing in as another only replaces the credential. */
function setup() {
  let state: AsterismState = createDemoState();
  state = { ...state, config: { ...state.config, gistSync: undefined } as AppConfig };
  const calls: string[] = [];
  let gate: Promise<void> | null = null;
  const signIn = (token: string, own: string) =>
    registerGistStudio({
      http: {
        request: async ({ url, method = "GET" }) => {
          const path = new URL(url).pathname;
          calls.push(`${token} ${method} ${path}`);
          await gate;
          // A secret gist can be read by anyone who knows its address.
          return { status: 200, headers: {}, text: JSON.stringify(path === "/gists" ? [gistOf(own)] : gistOf(path.slice(7))) };
        },
      },
      token, hasAuth: true, getState: () => state, getGeneration: () => 0,
      setState: (update) => { state = typeof update === "function" ? update(state) : update; },
      runExclusive: async (_direction, task) => task(0),
    });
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

it("a shown candidate cannot be read or linked by the next account, which finds its own", async () => {
  const app = setup();
  await screen.findByTestId("gist-sync-candidate");
  app.switchAccount();
  await click("preview-gist");
  await failed();
  expect(app.calls).toEqual(["gho_first GET /gists"]);
  expect(document.body.textContent).not.toContain(FIRST);
  await click("retry");
  expect((await screen.findByTestId("gist-sync-candidate")).textContent).toContain(SECOND);
  expect(app.calls.slice(1)).toEqual(["gho_second GET /gists"]);
  expect(app.linked()).toBeUndefined();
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
  await click("confirm");
  await failed();
  expect(app.calls).toHaveLength(before);
  expect(app.linked()).toBeUndefined();
});
