// @vitest-environment happy-dom
/**
 * Unsaved Library notes in the real App: which events of the store end them, and how a save meets
 * a note that changed elsewhere in the meantime. All accounts, tokens and data are made up.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../src/i18n";
import { LIBRARY_MOBILE_COPY } from "../src/views/library/mobileStrings";

type Store = ReturnType<typeof import("../src/store/useAsterism").useAsterism>;
const mock = vi.hoisted(() => ({
  state: null as unknown,
  app: null as unknown,
  secrets: new Map<string, string>(),
  /** Answers of GitHub that wait for the test, by a part of their token. */
  slow: new Map<string, Promise<void>>(),
}));
const app = () => mock.app as Store;

vi.mock("../src/store/useAsterism", async (load) => {
  const module = await load<typeof import("../src/store/useAsterism")>();
  return { ...module, useAsterism: () => (mock.app = module.useAsterism()) };
});
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => mock.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: {
      getSecret: async (key: string) => mock.secrets.get(key) ?? "",
      setSecret: async (key: string, value: string) => void mock.secrets.set(key, value),
      clearSecret: async (key: string) => void mock.secrets.delete(key),
    },
    http: {
      setBridgeState: () => {},
      // "fixture-<login>-<id as JSON>-…" signs that account in; everything else is offline.
      request: async (req: { url: string; headers?: Record<string, string> }) => {
        const token = Object.values(req.headers ?? {}).join(" ");
        const [, login, id] = /fixture-([a-z]+)-([^- ]+)/.exec(token) ?? [];
        if (!req.url.endsWith("/user") || !login) return { status: 500, headers: {}, text: "" };
        for (const [part, answer] of mock.slow) if (token.includes(part)) await answer;
        const account = id === "none" ? { login } : { login, id: JSON.parse(id) };
        return { status: 200, headers: {}, text: JSON.stringify(account) };
      },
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
await preloadLazyViews();

const tr = (key: Parameters<typeof t>[1]) => t("zh-TW", key);
const copy = LIBRARY_MOBILE_COPY["zh-TW"];
const REPO = "x18n-dev/x18n";

function seed(mode: "live" | "demo" = "live", me = "alice"): AsterismState {
  const state = createDemoState();
  return {
    ...state,
    demoSeed: mode === "demo",
    config: { ...state.config, mode, me },
    decisions: {
      ...state.decisions,
      [REPO]: {
        repo: REPO,
        decision: "keep",
        decidedAt: "2026-12-01T00:00:00.000Z",
        note: "Saved",
        tags: ["cli"],
      },
    },
  };
}

const saved = () => app().state.decisions[REPO];
const go = (tab: string) => fireEvent.click(screen.getByTestId(`nav-${tab}`));
const row = () => document.querySelector<HTMLElement>(`li.library-row[data-repo="${REPO}"]`)!;
const field = () => within(row()).queryByPlaceholderText<HTMLInputElement>(tr("library.notePlaceholder"));
const tagField = () => within(row()).getByRole<HTMLInputElement>("textbox", { name: copy.addTag });
const press = (name: string) => fireEvent.click(within(row()).getByRole("button", { name }));
const save = () => press(tr("library.saveNote"));
const type = (value: string) => fireEvent.change(field()!, { target: { value } });
/** What another device or the drawer saves meanwhile. */
const elsewhere = (note: string, tags: string[]) =>
  act(() => app().updateDecisionNote(REPO, note, tags));

async function edit(): Promise<void> {
  go("library");
  await waitFor(() => expect(row()).not.toBeNull());
  if (!field()) fireEvent.click(row().querySelector(".library-note-button")!);
  await waitFor(() => expect(field()).not.toBeNull());
}

async function start(state = seed()): Promise<void> {
  mock.state = state;
  render(<App />);
  await screen.findByTestId("nav-library", {}, { timeout: 10_000 });
  await waitFor(() => expect(app().hydrated).toBe(true));
  await edit();
}

beforeEach(() => {
  localStorage.clear();
  mock.secrets.clear();
  mock.slow.clear();
  // happy-dom has neither; the reset downloads a backup first.
  URL.createObjectURL = vi.fn(() => "blob:fixture");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

const signIn = (token: string) =>
  act(async () => void (await app().githubDeviceLogin.connect(token, new AbortController().signal)));
const rename = (me: string) => act(() => app().updateConfig((config) => ({ ...config, me })));

describe("an unsaved note ends with the account it was written for", () => {
  const events: Array<[string, () => AsterismState, () => Promise<unknown> | unknown]> = [
    ["another token under the same name", () => seed(), async () => {
      await act(() => app().setGithubToken("fixture-one"));
    }],
    ["another token without a name", () => seed("live", ""), async () => {
      await act(() => app().setGithubToken("fixture-one"));
    }],
    ["a name that changes and changes back", () => seed(), () => {
      rename("bob");
      rename("alice");
    }],
    ["a mode that changes and changes back", () => seed(), () => {
      for (const mode of ["demo", "live"] as const) {
        act(() => app().updateConfig((config) => ({ ...config, mode })));
      }
    }],
  ];

  it.each(events)("%s, while the Library is closed", async (_, state, change) => {
    await start(state());
    type("Private");
    go("people");
    await change();
    await edit();
    expect(field()!.value).toBe("Saved");
  });

  it.each(events)("%s, while the form is open", async (_, state, change) => {
    await start(state());
    type("Private");
    const form = field()!.closest("form")!;
    await change();
    expect(field()).toBeNull();
    fireEvent.submit(form);
    expect(saved().note).toBe("Saved");
    await edit();
    expect(field()!.value).toBe("Saved");
  });

  it("signing out ends it, and so does signing in as somebody else and back", async () => {
    await start();
    await signIn("fixture-alice-4242-a");
    await edit();
    type("Private");
    go("people");
    await act(() => app().githubDeviceLogin.disconnect!());
    await edit();
    expect(field()!.value).toBe("Saved");

    await signIn("fixture-alice-4242-a");
    await edit();
    type("Private");
    go("people");
    await signIn("fixture-bob-101-a");
    await signIn("fixture-alice-4242-a");
    await edit();
    expect(field()!.value).toBe("Saved");
  });

  it("stays when the new token could not be stored", async () => {
    await start();
    type("Mine");
    const store = vi.spyOn(mock.secrets, "set").mockImplementation(() => {
      throw new Error("no storage");
    });
    await act(() => app().setGithubToken("fixture-one"));
    store.mockRestore();
    expect(app().githubToken).toBe("");
    expect(field()!.value).toBe("Mine");
  });

  it("stays when GitHub confirms the same account for a new token", async () => {
    await start();
    await signIn("fixture-alice-4242-a");
    await edit();
    type("Mine");
    await signIn("fixture-alice-4242-b");
    expect(field()!.value).toBe("Mine");
    go("people");
    await signIn("fixture-alice-4242-c");
    await edit();
    expect(field()!.value).toBe("Mine");
    save();
    expect(saved().note).toBe("Mine");
  });

  // The login alone is no proof: a name can be given up and taken by somebody else.
  const otherAccounts: Array<[string, string, string]> = [
    ["another id", "4242", "101"],
    ["no id before", "none", "4242"],
    ["no id after", "4242", "none"],
    ["no id at all", "none", "none"],
    ["an id that is no number", '"4242"', '"4242"'],
    ["an id that is no account", "0", "0"],
  ];
  it.each(otherAccounts)("the same login with %s ends it", async (_, before, after) => {
    await start();
    await signIn(`fixture-alice-${before}-a`);
    await edit();
    type("Private");
    const form = field()!.closest("form")!;
    await signIn(`fixture-alice-${after}-b`);
    // The sign-in itself works as before.
    expect(app().githubToken).toBe(`fixture-alice-${after}-b`);
    expect(app().state.config.me).toBe("alice");
    expect(field()).toBeNull();
    fireEvent.submit(form);
    expect(saved().note).toBe("Saved");
    await edit();
    expect(field()!.value).toBe("Saved");

    type("Private");
    go("people");
    await signIn(`fixture-alice-${before}-c`);
    await edit();
    expect(field()!.value).toBe("Saved");
  });

  it("a token pasted in between breaks the proof, also for the same account", async () => {
    await start();
    await signIn("fixture-alice-4242-a");
    await act(() => app().setGithubToken("fixture-alice-4242-pasted"));
    await edit();
    type("Private");
    go("people");
    await signIn("fixture-alice-4242-b");
    await edit();
    expect(field()!.value).toBe("Saved");
  });

  it("an answer that comes too late proves nothing and changes nothing", async () => {
    await start();
    await signIn("fixture-alice-4242-a");
    let answer = () => {};
    mock.slow.set("-late", new Promise((resolve) => (answer = resolve)));
    const late = app()
      .githubDeviceLogin.connect("fixture-alice-4242-late", new AbortController().signal)
      .then(() => "signed in", () => "refused");
    await signIn("fixture-alice-101-a");
    await edit();
    type("Of 101");
    await act(async () => {
      answer();
      expect(await late).toBe("refused");
    });
    expect(app().githubToken).toBe("fixture-alice-101-a");
    expect(field()!.value).toBe("Of 101");
    // The late id was not taken for the one of the current token.
    await signIn("fixture-alice-4242-b");
    expect(field()).toBeNull();
    await edit();
    expect(field()!.value).toBe("Saved");
  });
});

describe("saving meets a newer note", () => {
  it("a changed tag leaves a note that was synced meanwhile alone", async () => {
    await start();
    fireEvent.change(tagField(), { target: { value: "new" } });
    elsewhere("Synced", ["cli"]);
    save();
    expect(saved()).toMatchObject({ note: "Synced", tags: ["cli", "new"] });
    expect(field()).toBeNull();
  });

  it("a changed note leaves tags that were synced meanwhile alone", async () => {
    await start();
    type("Mine");
    elsewhere("Saved", ["cli", "synced"]);
    save();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli", "synced"] });
  });

  it("asks about a note that changed on both sides, and keeps the draft until then", async () => {
    await start();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    save();
    expect(saved().note).toBe("Synced");
    expect(field()!.value).toBe("Mine");
    expect(within(row()).getByRole("alert").textContent).toContain("Synced");
    // The question waits with the draft.
    go("people");
    await edit();
    expect(field()!.value).toBe("Mine");
    save();
    expect(saved().note).toBe("Synced");
    expect(document.activeElement?.textContent).toBe(copy.keepMine);
    press(copy.keepMine);
    expect(document.activeElement).toBe(field());
    expect(within(row()).queryByRole("alert")).toBeNull();
    save();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli"] });
  });

  it("asks about tags that changed on both sides, and can take the newer ones", async () => {
    await start();
    type("Mine");
    press(copy.removeTag("cli"));
    elsewhere("Saved", ["cli", "synced"]);
    save();
    expect(saved()).toMatchObject({ note: "Saved", tags: ["cli", "synced"] });
    press(copy.useNewer);
    expect(document.activeElement).toBe(tagField());
    expect(within(row()).getByRole("button", { name: copy.removeTag("synced") })).toBeTruthy();
    save();
    expect(saved()).toMatchObject({ note: "Mine", tags: ["cli", "synced"] });
  });

  it("asks again when the note changes once more after the answer", async () => {
    await start();
    type("Mine");
    elsewhere("Synced", ["cli"]);
    press(copy.keepMine);
    elsewhere("Synced again", ["cli"]);
    save();
    expect(saved().note).toBe("Synced again");
    expect(within(row()).getByRole("alert").textContent).toContain("Synced again");
  });

  it("makes no edit when nothing was changed", async () => {
    await start();
    elsewhere("Synced", ["cli", "synced"]);
    const before = app().state.decisions;
    expect(field()!.value).toBe("Synced");
    save();
    expect(app().state.decisions).toBe(before);
    expect(field()).toBeNull();
  });
});

describe("an unsaved note ends when the data is replaced, and only then", () => {
  const settings = async () => {
    go("settings");
    return screen.findByText(tr("settings.data.import"));
  };
  const button = (key: Parameters<typeof t>[1]) => screen.findByRole("button", { name: tr(key) });
  const dialogButton = async (key: Parameters<typeof t>[1]) =>
    fireEvent.click(await button(key));

  it("a reset that is declined keeps it, also when data came in meanwhile", async () => {
    await start(seed("demo", "alice"));
    type("Mine");
    await settings();
    fireEvent.click(await button("settings.data.resetBtn"));
    await button("settings.data.resetConfirm.confirm");
    elsewhere("Saved", ["cli", "synced"]);
    await dialogButton("settings.data.resetConfirm.cancel");
    await act(async () => {});
    await edit();
    expect(field()!.value).toBe("Mine");
  });

  it("a reset that is confirmed drops it", async () => {
    await start(seed("demo", createDemoState().config.me));
    type("Mine");
    await settings();
    fireEvent.click(await button("settings.data.resetBtn"));
    await dialogButton("settings.data.resetConfirm.confirm");
    await waitFor(() => expect(saved()?.note).not.toBe("Saved"));
    await edit();
    expect(field()!.value).not.toBe("Mine");
  });

  it("an import that ends while the form is open again closes it and refuses its late save", async () => {
    await start();
    await settings();
    let finish = (_text: string) => {};
    const file = new File(["{}"], "backup.json");
    file.text = () => new Promise((resolve) => (finish = resolve));
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await edit();
    type("Mine");
    const form = field()!.closest("form")!;
    const backup = seed();
    backup.decisions[REPO].note = "Imported";
    await act(async () => finish(JSON.stringify(backup)));
    await waitFor(() => expect(saved().note).toBe("Imported"));
    expect(field()).toBeNull();
    fireEvent.submit(form);
    expect(saved().note).toBe("Imported");
    await edit();
    expect(field()!.value).toBe("Imported");

    type("Mine");
    act(() => void app().restorePreImportSnapshot());
    expect(field()).toBeNull();
    expect(saved().note).toBe("Saved");
    await edit();
    expect(field()!.value).toBe("Saved");
  });

  it("an import that fails keeps it", async () => {
    await start();
    type("Mine");
    await act(async () => void (await app().importJsonConfig("not json")));
    expect(field()!.value).toBe("Mine");
  });
});
