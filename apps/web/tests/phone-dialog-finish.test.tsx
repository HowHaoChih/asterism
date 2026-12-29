// @vitest-environment happy-dom
/** Quick Capture on a phone: "back" keeps what was typed until it is added, cleared or cancelled. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  state: null as unknown,
  saved: [] as unknown[],
  share: (() => {}) as (text: string) => void,
  signIn: (() => {}) as (account: { me: string; token: string }) => void,
}));
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async (state: unknown) => {
        store.saved.push(state);
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: async () => ({ status: 500, headers: {}, text: "" }) },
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
/** The real store, with an account that a test can replace without any credential. */
vi.mock("../src/store/useAsterism", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/store/useAsterism")>();
  const { useState } = await import("react");
  return {
    ...actual,
    useAsterism: () => {
      const app = actual.useAsterism();
      const [account, setAccount] = useState<{ me: string; token: string } | null>(null);
      store.signIn = setAccount;
      if (!account) return app;
      const config = { ...app.state.config, me: account.me };
      return { ...app, githubToken: account.token, state: { ...app.state, config } };
    },
  };
});

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { dispatchBackNavigation } = await import("../src/lib/backNavigation");
await preloadLazyViews();

const TEXT = "- https://github.com/acme/rocket\nhalf a thought";
const readText = vi.fn(async () => "acme/clipboard");
let phone = true;

beforeEach(() => {
  phone = true;
  localStorage.clear();
  store.saved = [];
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

async function start() {
  render(<App />);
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

  it.each([
    ["another name", { me: "someone-else", token: "" }],
    ["another sign-in", { me: createDemoState().config.me, token: "synthetic" }],
  ])("does not hand a draft over to %s", async (_, account) => {
    await start();
    await open();
    type(TEXT);
    back();
    act(() => store.signIn(account));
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
