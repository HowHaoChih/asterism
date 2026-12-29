// @vitest-environment happy-dom
/** Quick Capture on a phone: "back" keeps what was typed until it is added, cleared or cancelled. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  state: null as unknown,
  /** Holds the saved state back until it resolves. */
  loading: null as Promise<void> | null,
  saved: [] as unknown[],
  share: (() => {}) as (text: string) => void,
  app: null as unknown,
  secrets: new Map<string, string>(),
  /** The synthetic accounts by token. A token that is not listed is refused. */
  accounts: {} as Record<string, { login: string; id: number }>,
}));
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => {
        await store.loading;
        return store.state;
      },
      saveState: async (state: unknown) => {
        store.saved.push(state);
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: {
      getSecret: async (key: string) => store.secrets.get(key) ?? "",
      setSecret: async (key: string, value: string) => void store.secrets.set(key, value),
      clearSecret: async (key: string) => void store.secrets.delete(key),
    },
    http: {
      setBridgeState: () => {},
      request: async ({ url, headers }: { url: string; headers?: Record<string, string> }) => {
        const auth = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "authorization");
        const account = store.accounts[auth?.[1].replace(/^\w+ /, "") ?? ""];
        return url === "https://api.github.com/user" && account
          ? { status: 200, headers: {}, text: JSON.stringify(account) }
          : { status: 401, headers: {}, text: "{}" };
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
vi.mock("../src/hooks/useShareIngress", () => ({
  useShareIngress: (onShare: (text: string) => void) => {
    store.share = onShare;
  },
}));
/** The real store. A test signs in and out through it, as Settings does. */
vi.mock("../src/store/useAsterism", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/store/useAsterism")>();
  return { ...actual, useAsterism: () => (store.app = actual.useAsterism()) };
});
/** The host's callbacks, to call one of a form that is gone. */
const host = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("../src/components/QuickCaptureModal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/QuickCaptureModal")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    QuickCaptureModal: (props: Parameters<typeof actual.QuickCaptureModal>[0]) => {
      host.props = props;
      return createElement(actual.QuickCaptureModal, props);
    },
  };
});

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { dispatchBackNavigation } = await import("../src/lib/backNavigation");
const { QUICK_CAPTURE_STRINGS } = await import("../src/components/quickCaptureStrings");
const { MAX_READING_QUEUE_ITEMS, readReadingQueue, upsertReadingQueueItem, writeReadingQueue } = await import(
  "../src/lib/readingQueue"
);
await preloadLazyViews();

type Store = ReturnType<typeof import("../src/store/useAsterism").useAsterism>;
type ModalProps = Parameters<typeof import("../src/components/QuickCaptureModal").QuickCaptureModal>[0];
const app = () => store.app as Store;
const modal = () => host.props as ModalProps;
const A = "gho_synthetic_a";
const B = "gho_synthetic_b";
/** Another account that took over the name of A. */
const A2 = "gho_synthetic_a2";
const signIn = (token: string) => app().githubDeviceLogin.connect(token, new AbortController().signal);
const signOut = () => app().githubDeviceLogin.disconnect();

const TEXT = "- https://github.com/acme/rocket\nhalf a thought";
const readText = vi.fn(async () => "acme/clipboard");
let phone = true;

beforeEach(() => {
  phone = true;
  localStorage.clear();
  store.saved = [];
  store.loading = null;
  store.secrets.clear();
  store.accounts = {
    [A]: { login: "mock-a", id: 1 },
    [B]: { login: "mock-b", id: 2 },
    [A2]: { login: "mock-a", id: 3 },
  };
  readText.mockClear();
  const base = createDemoState();
  store.state = { ...base, config: { ...base.config, uiLanguage: "en" } };
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && (query.includes("max-width") || query === "(pointer: coarse)"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  vi.stubGlobal("navigator", new Proxy(navigator, {
    get: (target, key) => (key === "clipboard" ? { readText } : Reflect.get(target, key)),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const input = () => screen.getByTestId("quick-capture-input") as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const back = () => act(() => void dispatchBackNavigation());
const closed = () => expect(screen.queryByTestId("quick-capture")).toBeNull();

async function start(strict = false) {
  render(<App />, { reactStrictMode: strict });
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  fireEvent.click(screen.getByTestId("nav-library"));
}
async function open() {
  fireEvent.click(await screen.findByTestId("library-quick-capture"));
  return screen.findByTestId("quick-capture");
}

describe("Quick Capture on a phone", () => {
  it("has everything back after 'back', and neither reads the clipboard nor saves it", async () => {
    await start();
    await open();
    type(TEXT);
    fireEvent.change(await screen.findByTestId("quick-capture-shared-note"), { target: { value: "from the meetup" } });
    fireEvent.change(screen.getByTestId("quick-capture-shared-tags"), { target: { value: "talk" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Select acme/rocket" }));
    fireEvent.click(screen.getByRole("radio", { name: "Explore" }));
    back();
    closed();

    await open();
    expect(input().value).toBe(TEXT);
    expect((screen.getByTestId("quick-capture-shared-note") as HTMLTextAreaElement).value).toBe("from the meetup");
    expect((screen.getByTestId("quick-capture-shared-tags") as HTMLInputElement).value).toBe("talk");
    expect((screen.getByRole("radio", { name: "Explore" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("quick-capture-row").dataset.state).toBe("open");
    expect(readText).not.toHaveBeenCalled();
    expect(JSON.stringify([store.saved, { ...localStorage }, { ...sessionStorage }])).not.toContain("half a thought");
  });

  it.each([
    ["Clear", () => { fireEvent.click(screen.getByTestId("quick-capture-clear")); back(); }],
    ["Cancel", () => fireEvent.click(within(screen.getByTestId("quick-capture")).getByRole("button", { name: "Cancel" }))],
    ["the close button", () => fireEvent.click(screen.getByTestId("quick-capture-close"))],
    ["adding", () => fireEvent.click(screen.getByTestId("quick-capture-add"))],
  ])("forgets a kept draft after %s", async (_, finish) => {
    await start();
    await open();
    type(TEXT);
    back();
    await open();
    expect(input().value).toBe(TEXT);
    finish();
    closed();
    await open();
    expect(input().value).toBe("");
  });

  it("shows a shared text first and has the draft again after it", async () => {
    await start();
    await open();
    type(TEXT);
    back();
    act(() => store.share("https://github.com/acme/shared"));
    await waitFor(() => expect(input().value).toBe("https://github.com/acme/shared"));
    fireEvent.click(screen.getByTestId("quick-capture-close"));
    await open();
    expect(input().value).toBe(TEXT);
  });
});

it("starts empty again on a computer, as before", async () => {
  phone = false;
  await start();
  await open();
  type(TEXT);
  fireEvent.keyDown(input(), { key: "Escape" });
  closed();
  await open();
  expect(input().value).toBe("");
});

/** A draft with everything a form can hold. */
async function fillDraft() {
  type(TEXT);
  fireEvent.click(await screen.findByRole("button", { name: "Edit the note of acme/rocket" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Private note for acme/rocket" }), { target: { value: "own note" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Tags for acme/rocket" }), { target: { value: "own-tag" } });
  fireEvent.change(screen.getByTestId("quick-capture-shared-note"), { target: { value: "for all" } });
}
async function expectDraft(noteName = "Private note for acme/rocket") {
  expect(input().value).toBe(TEXT);
  const edit = await screen.findByRole("button", { name: "Edit the note of acme/rocket" });
  if (edit.getAttribute("aria-expanded") === "false") fireEvent.click(edit);
  expect((screen.getByRole("textbox", { name: noteName }) as HTMLInputElement).value).toBe("own note");
}
/** Nothing of an earlier session is left: not the text, nor the edits once the same text is typed again. */
async function expectNoTrace() {
  expect(input().value).toBe("");
  type(TEXT);
  fireEvent.click(await screen.findByRole("button", { name: "Edit the note of acme/rocket" }));
  expect((screen.getByRole("textbox", { name: "Private note for acme/rocket" }) as HTMLInputElement).value).not.toContain("own note");
  expect((screen.getByRole("textbox", { name: "Tags for acme/rocket" }) as HTMLInputElement).value).not.toContain("own-tag");
  expect((screen.getByTestId("quick-capture-shared-note") as HTMLTextAreaElement).value).toBe("");
}

describe("a change of the account", () => {
  const CHANGES: Record<string, { from?: string; pat?: string; change: () => unknown }> = {
    "signing in": { change: () => signIn(A) },
    "signing in as somebody else": { from: A, change: () => signIn(B) },
    "signing out": { from: A, change: () => signOut() },
    "A to B and back to A": { from: A, change: async () => { await signIn(B); await signIn(A); } },
    "the same name with another id": { from: A, change: () => signIn(A2) },
    "a new token under the same name": { pat: "synthetic-1", change: () => app().setGithubToken("synthetic-2") },
    "a first token without any name": { change: () => app().setGithubToken("synthetic-1") },
    "another profile name": { from: A, change: () => app().updateConfig((config) => ({ ...config, me: "mock-c" })) },
  };

  describe.each(Object.entries(CHANGES))("%s", (_, { from, pat, change }) => {
    const prepare = async () => {
      await start();
      if (from) await act(async () => void (await signIn(from)));
      if (pat) await act(async () => app().setGithubToken(pat));
      await open();
    };

    it("empties the open form, and neither 'back' nor a late callback brings it back", async () => {
      await prepare();
      await fillDraft();
      const old = modal();
      await act(async () => void (await change()));
      expect(input().value).toBe("");
      store.saved = [];
      act(() => {
        old.onAdd("library", [{ fullName: "acme/late", note: "own note", tags: [] }]);
        old.onAdd("queue", [{ fullName: "acme/late", note: "own note", tags: [] }]);
        old.onClose({ text: TEXT });
      });
      expect(screen.queryByTestId("quick-capture")).not.toBeNull();
      expect(readReadingQueue()).toEqual([]);
      expect(app().state.decisions["acme/late"]).toBeUndefined();
      back();
      closed();
      await open();
      await expectNoTrace();
    });

    it("drops a draft that was kept", async () => {
      await prepare();
      await fillDraft();
      back();
      await act(async () => void (await change()));
      await open();
      await expectNoTrace();
    });

    it("drops a shared text, also one that arrives through an old callback", async () => {
      await prepare();
      back();
      const oldShare = store.share;
      act(() => oldShare("acme/shared"));
      await waitFor(() => expect(input().value).toBe("acme/shared"));
      await act(async () => void (await change()));
      expect(input().value).toBe("");
      act(() => oldShare("acme/too-late"));
      expect(input().value).toBe("");
      back();
      await open();
      expect(input().value).toBe("");
      // A share of the new session is as good as ever.
      act(() => store.share("acme/new"));
      await waitFor(() => expect(input().value).toBe("acme/new"));
    });
  });

  it("does not paste into the next session what the clipboard gave the last one", async () => {
    await start();
    await open();
    let answer = (_text: string) => {};
    readText.mockImplementationOnce(() => new Promise<string>((resolve) => (answer = resolve)));
    fireEvent.click(screen.getByTestId("quick-capture-paste"));
    await act(async () => void (await signIn(A)));
    await act(async () => answer("acme/clipboard"));
    expect(input().value).toBe("");
  });

  it.each([
    ["GitHub refuses the token", () => signIn("gho_unknown")],
    ["the sign-in was cancelled", () => app().githubDeviceLogin.connect(B, AbortSignal.abort())],
  ])("keeps the open and the kept draft when %s", async (_, attempt) => {
    await start();
    await act(async () => void (await signIn(A)));
    await open();
    await fillDraft();
    await act(async () => expect(attempt()).rejects.toThrow());
    await expectDraft();
    back();
    await act(async () => expect(attempt()).rejects.toThrow());
    await open();
    await expectDraft();
  });

  it("is not the end of a text shared while the app was still loading", async () => {
    let load = () => {};
    store.loading = new Promise((resolve) => (load = resolve));
    const base = createDemoState();
    store.state = { ...base, config: { ...base.config, uiLanguage: "en", mode: "live", me: "mock-a" } };
    render(<App />);
    act(() => store.share("acme/shared"));
    await act(async () => load());
    await waitFor(() => expect(app().hydrated).toBe(true));
    await waitFor(() => expect(input().value).toBe("acme/shared"));
  });
});

describe("several drafts of one session", () => {
  const share = (text: string) => act(() => store.share(text));
  const cancel = () => fireEvent.click(screen.getByTestId("quick-capture-close"));
  const others = () => screen.queryAllByTestId("quick-capture-other-draft").map((el) => el.textContent);
  const B = "https://github.com/acme/boat";
  const note = () => (screen.getByTestId("quick-capture-shared-note") as HTMLTextAreaElement).value;

  describe.each([["signed out", false], ["signed in", true]])("%s", (_, signedIn) => {
    const prepare = async () => {
      await start();
      if (signedIn) await act(async () => void (await signIn(A)));
      await open();
      await fillDraft();
    };

    it("has the typed draft again after a shared one was edited, kept and closed", async () => {
      await prepare();
      back();
      share(B);
      expect(input().value).toBe(B);
      type(`${B} edited`);
      fireEvent.change(await screen.findByTestId("quick-capture-shared-note"), { target: { value: "note of B" } });
      back();
      await open();
      expect(input().value).toBe(`${B} edited`);
      expect(note()).toBe("note of B");
      cancel();
      await open();
      await expectDraft();
      expect(note()).toBe("for all");
      expect(others()).toEqual([]);
    });

    it("keeps what is being typed when a share comes in", async () => {
      await prepare();
      share(B);
      expect(input().value).toBe(B);
      cancel();
      await open();
      await expectDraft();
      expect(note()).toBe("for all");
    });
  });

  it("goes from one draft to another, each with its own input", async () => {
    await start();
    await open();
    await fillDraft();
    share(B);
    expect(others()).toEqual(["- https://github.com/acme/rocket"]);
    type(`${B}\nmore`);
    fireEvent.click(screen.getByTestId("quick-capture-other-draft"));
    await expectDraft();
    expect(others()).toEqual([B]);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByTestId("quick-capture").contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByTestId("quick-capture-other-draft"));
    expect(input().value).toBe(`${B}\nmore`);
    expect(readText).not.toHaveBeenCalled();
  });

  it("keeps every one of several shares, also of two at once, and adds only the one that is open", async () => {
    await start();
    await open();
    type("acme/typed");
    act(() => {
      store.share("acme/one");
      store.share("acme/two");
    });
    share("acme/three");
    // The same text again is the same draft.
    share("acme/one");
    expect(input().value).toBe("acme/one");
    expect(others()).toEqual(["acme/typed", "acme/two", "acme/three"]);
    await waitFor(() => expect((screen.getByTestId("quick-capture-add") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("quick-capture-add"));
    closed();
    const { decisions } = app().state;
    expect(decisions["acme/one"]?.decision).toBe("keep");
    for (const name of ["acme/typed", "acme/two", "acme/three"]) expect(decisions[name]).toBeUndefined();
    const left: string[] = [];
    for (let i = 0; i < 3; i++) {
      await open();
      left.push(input().value);
      cancel();
    }
    expect(left.sort()).toEqual(["acme/three", "acme/two", "acme/typed"]);
    await open();
    expect(input().value).toBe("");
  });

  it("ignores late callbacks of a form that another draft replaced", async () => {
    await start();
    await open();
    type("acme/typed");
    const old = modal();
    share(B);
    act(() => {
      old.onAdd("library", [{ fullName: "acme/typed", note: "", tags: [] }]);
      old.onClose(null);
    });
    expect(input().value).toBe(B);
    expect(others()).toEqual(["acme/typed"]);
    expect(app().state.decisions["acme/typed"]).toBeUndefined();
  });

  describe.each([["once", false], ["in StrictMode", true]])("an earlier form of the same draft, %s", (_, strict) => {
    const unwanted = [{ fullName: "acme/unwanted", note: "stale", tags: [] }];
    /** Every callback of a form that is gone. None may save, close, switch or change a draft. */
    const callAll = (old: ModalProps) => {
      const other = old.otherDrafts?.[0]?.id ?? 1;
      act(() => void old.onAdd("library", unwanted));
      act(() => void old.onAdd("queue", unwanted));
      act(() => old.onClose({ text: "acme/stale" }));
      act(() => old.onClose(null));
      act(() => old.onOpenDraft?.(other));
      expect(app().state.decisions["acme/unwanted"]).toBeUndefined();
      expect(readReadingQueue()).toEqual([]);
    };
    const prepare = async () => {
      await start(strict);
      await act(async () => void (await signIn(A)));
      await open();
      type("acme/typed");
    };
    const addNow = async () => {
      await waitFor(() => expect((screen.getByTestId("quick-capture-add") as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(screen.getByTestId("quick-capture-add"));
      closed();
    };

    it("stays dead after another draft was shown in between, and the new one works", async () => {
      await prepare();
      const first = modal();
      share("acme/shared");
      const second = modal();
      fireEvent.click(screen.getByTestId("quick-capture-other-draft"));
      type("acme/typed\nnew text");
      callAll(first);
      callAll(second);
      expect(input().value).toBe("acme/typed\nnew text");
      expect(others()).toEqual(["acme/shared"]);
      await addNow();
      expect(app().state.decisions["acme/typed"]?.decision).toBe("keep");
      await open();
      expect(input().value).toBe("acme/shared");
    });

    it.each([["back", back], ["cancel", cancel]])("stays dead after %s, closed and opened again", async (way, close) => {
      await prepare();
      const old = modal();
      close();
      closed();
      callAll(old);
      closed();
      await open();
      const text = way === "back" ? "acme/typed" : "";
      expect(input().value).toBe(text);
      callAll(old);
      expect(input().value).toBe(text);
      type("acme/typed\nmore");
      back();
      await open();
      expect(input().value).toBe("acme/typed\nmore");
      await addNow();
      expect(app().state.decisions["acme/typed"]?.decision).toBe("keep");
    });

    it("is dead at once, before the next form is shown", async () => {
      await prepare();
      const old = modal();
      act(() => {
        store.share("acme/shared");
        old.onAdd("library", unwanted);
        old.onClose(null);
      });
      expect(input().value).toBe("acme/shared");
      expect(others()).toEqual(["acme/typed"]);
      const shared = modal();
      act(() => {
        shared.onClose(null);
        shared.onAdd("library", unwanted);
        // What was cancelled does not come back with the next share.
        store.share("acme/next");
      });
      expect(input().value).toBe("acme/next");
      expect(others()).toEqual(["acme/typed"]);
      expect(app().state.decisions["acme/unwanted"]).toBeUndefined();
    });
  });

  it("the same text shared again leaves the open form working", async () => {
    await start();
    share(B);
    fireEvent.change(await screen.findByTestId("quick-capture-shared-note"), { target: { value: "kept" } });
    share(B);
    expect(note()).toBe("kept");
    expect(others()).toEqual([]);
    expect(screen.getByTestId("quick-capture").contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByTestId("quick-capture-add"));
    closed();
    expect(app().state.decisions["acme/boat"]?.decision).toBe("keep");
  });

  it("clearing one leaves the others", async () => {
    await start();
    await open();
    type("acme/typed");
    share(B);
    fireEvent.click(screen.getByTestId("quick-capture-clear"));
    back();
    await open();
    expect(input().value).toBe("acme/typed");
    expect(others()).toEqual([]);
  });

  it("keeps them all when a sign-in is refused or cancelled, and none after it succeeds", async () => {
    await start();
    await open();
    await fillDraft();
    share(B);
    await act(async () => expect(signIn("gho_unknown")).rejects.toThrow());
    await act(async () =>
      expect(app().githubDeviceLogin.connect(A, AbortSignal.abort())).rejects.toThrow(),
    );
    expect(input().value).toBe(B);
    expect(others()).toHaveLength(1);
    await act(async () => void (await signIn(A)));
    expect(input().value).toBe("");
    expect(others()).toEqual([]);
    share("acme/new");
    expect(others()).toEqual([]);
    await act(async () => void (await signOut()));
    expect(input().value).toBe("");
    back();
    await open();
    await expectNoTrace();
  });

  it("keeps the rest of a partly added draft while a share is handled", async () => {
    let queue = readReadingQueue(null);
    for (let i = 0; i < MAX_READING_QUEUE_ITEMS - 1; i++) queue = upsertReadingQueueItem(queue, { fullName: `old/r${i}` });
    writeReadingQueue(queue);
    await start();
    await open();
    type("acme/a - first goal\nacme/b - second goal");
    fireEvent.click(screen.getByRole("radio", { name: "Reading queue" }));
    await waitFor(() => expect((screen.getByTestId("quick-capture-add") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("quick-capture-add"));
    share(B);
    cancel();
    // Another tab finished one.
    writeReadingQueue(readReadingQueue().filter(({ fullName }) => fullName !== "old/r0"));
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "asterism:reading-queue" })));
    await open();
    expect(screen.getAllByTestId("quick-capture-row").map((row) => row.dataset.state)).toEqual(["there", "picked"]);
    fireEvent.click(screen.getByTestId("quick-capture-add"));
    closed();
    expect(readReadingQueue().filter(({ fullName }) => fullName.startsWith("acme/")).map(({ fullName, goalNote }) => [fullName, goalNote]))
      .toEqual([["acme/b", "second goal"], ["acme/a", "first goal"]]);
  });

  it.each(SUPPORTED_LOCALES)("names the other drafts in %s", async (locale) => {
    const base = createDemoState();
    store.state = { ...base, config: { ...base.config, uiLanguage: locale } };
    await start();
    await open();
    type("acme/typed");
    share(B);
    const copy = QUICK_CAPTURE_STRINGS[locale];
    const group = screen.getByRole("group", { name: copy.otherDrafts("1") });
    expect(within(group).getByRole("button", { name: copy.continueDraft("acme/typed") })).toBeTruthy();
    expect(screen.getByTestId("quick-capture").getAttribute("aria-describedby")).toContain(
      group.getAttribute("aria-labelledby"),
    );
  });
});

describe("a reading queue that cannot be saved", () => {
  /** Refuses the queue only. Everything else is stored as usual. */
  const refuseQueue = () => {
    const real = localStorage;
    vi.stubGlobal("localStorage", new Proxy(real, {
      get: (target, key) =>
        key === "setItem"
          ? (name: string, value: string) => {
              if (name === "asterism:reading-queue") throw new DOMException("full", "QuotaExceededError");
              target.setItem(name, value);
            }
          : typeof Reflect.get(target, key) === "function"
            ? Reflect.get(target, key).bind(target)
            : Reflect.get(target, key),
    }));
    return () => vi.stubGlobal("localStorage", real);
  };
  const names = () => readReadingQueue().map(({ fullName, goalNote }) => [fullName, goalNote]);
  const toQueue = () => fireEvent.click(screen.getByRole("radio", { name: "Reading queue" }));
  const add = () => fireEvent.click(screen.getByTestId("quick-capture-add"));

  it("keeps the form with every edit, says so, and adds once when it is tried again", async () => {
    await start();
    await open();
    await fillDraft();
    toQueue();
    const allow = refuseQueue();
    add();
    expect(screen.getByRole("alert").textContent).toBe(QUICK_CAPTURE_STRINGS.en.queueNotSaved);
    expect(screen.getByTestId("toast-region").textContent).not.toContain("Added to your reading queue");
    await expectDraft("Reading goal for acme/rocket");
    add();
    expect(names()).toEqual([]);

    back();
    await open();
    await expectDraft("Reading goal for acme/rocket");
    expect(screen.getByTestId("quick-capture-row").dataset.state).toBe("picked");
    allow();
    add();
    closed();
    expect(names()).toEqual([["acme/rocket", "own note"]]);
    await open();
    expect(input().value).toBe("");
  });

  it("tells what found no room and keeps that", async () => {
    let queue = readReadingQueue(null);
    for (let i = 0; i < MAX_READING_QUEUE_ITEMS - 1; i++) queue = upsertReadingQueueItem(queue, { fullName: `old/r${i}` });
    writeReadingQueue(queue);
    await start();
    await open();
    type("acme/a\nacme/b\nacme/c");
    toQueue();
    await waitFor(() => expect((screen.getByTestId("quick-capture-add") as HTMLButtonElement).disabled).toBe(false));
    add();
    expect(screen.getByTestId("toast-region").textContent).toContain(QUICK_CAPTURE_STRINGS.en.queuedPartly("1", "2"));
    expect(input().value).toBe("acme/a\nacme/b\nacme/c");
    expect(screen.getAllByTestId("quick-capture-row").map((row) => row.dataset.state)).toEqual(["there", "picked", "picked"]);
    expect(names().filter(([name]) => name.startsWith("acme/"))).toEqual([["acme/a", ""]]);
    expect((screen.getByTestId("quick-capture-add") as HTMLButtonElement).disabled).toBe(true);
    // Neither does the shortcut claim to add anything to a full queue.
    const said = screen.getByTestId("toast-region").textContent;
    fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true });
    expect(screen.getByTestId("toast-region").textContent).toBe(said);
    expect(names()).toHaveLength(MAX_READING_QUEUE_ITEMS);
  });

  it.each(SUPPORTED_LOCALES)("does not call it added in %s", (locale) => {
    const { queueNotSaved, queued } = QUICK_CAPTURE_STRINGS[locale];
    const texts = SUPPORTED_LOCALES.map((other) => QUICK_CAPTURE_STRINGS[other].queueNotSaved);
    expect(new Set(texts).size).toBe(SUPPORTED_LOCALES.length);
    expect(queueNotSaved).not.toBe(queued("1"));
  });
});
