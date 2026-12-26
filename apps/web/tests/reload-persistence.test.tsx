// @vitest-environment happy-dom
/**
 * What the reader just did must survive a hot reload, a page reload and a closing window:
 * the desktop storage port against a stand-in for the Rust commands, and the real store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { Activity } from "react";
import { MemoryStoragePort, type AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { TauriStoragePort, type TauriInvoke } from "../src/adapters/tauri";

const disk: { current: unknown } = { current: null };
const journaled: AsterismState[] = [];
/** When true, saves never finish, as in a page that is being torn down. */
let stallSaves = false;

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => disk.current,
      saveState: async (state: unknown) => {
        if (stallSaves) return new Promise<void>(() => {});
        disk.current = JSON.parse(JSON.stringify(state));
      },
      journalUnsaved: (state: AsterismState) => void journaled.push(state),
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: async () => ({ status: 404, headers: {}, text: "" }) },
    bootstrap: async () => ({
      checked: true,
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");

beforeEach(() => {
  disk.current = createDemoState();
  journaled.length = 0;
  stallSaves = false;
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let store: ReturnType<typeof useAsterism>;
function Store() {
  store = useAsterism();
  return null;
}
/** `Activity` removes and re-adds effects while keeping state, as Fast Refresh does. */
const view = (mode: "visible" | "hidden") => (
  <Activity mode={mode}>
    <Store />
  </Activity>
);

async function mount() {
  const rendered = render(view("visible"));
  await waitFor(() => expect(store.hydrated).toBe(true));
  return rendered;
}

const saved = () => disk.current as AsterismState;
const edit = (me: string) => act(() => store.updateConfig((cfg) => ({ ...cfg, me })));

describe("store across reloads", () => {
  it("keeps an unsaved change when effects run again, instead of reading storage over it", async () => {
    const { rerender } = await mount();
    stallSaves = true;
    edit("written before the hot reload");

    rerender(view("hidden"));
    await act(async () => rerender(view("visible")));

    expect(store.state.config.me).toBe("written before the hot reload");
  });

  it.each(["pagehide", "beforeunload"])("journals unsaved changes synchronously on %s", async (name) => {
    await mount();
    stallSaves = true;
    edit("typed just before leaving");

    window.dispatchEvent(new Event(name));

    expect(journaled.at(-1)?.config.me).toBe(
      "typed just before leaving",
    );
  });

  it("journals unsaved changes when the component is torn down", async () => {
    const { unmount } = await mount();
    edit("typed just before the remount");

    unmount();

    expect(journaled.at(-1)?.config.me).toBe("typed just before the remount");
  });

  it("writes nothing to the journal when everything is saved", async () => {
    await mount();
    window.dispatchEvent(new Event("pagehide"));
    expect(journaled).toEqual([]);
  });

  it("saves a user action at once, without waiting for the debounce", async () => {
    await mount();
    vi.useFakeTimers();
    edit("saved at once");
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));

    expect(saved().config.me).toBe("saved at once");
  });
});

/** The revision check of `storage.rs`, answering after a turn like a real command. */
function fakeNative() {
  const file: { doc: { revision: number; state: AsterismState } | null } = { doc: null };
  let hang = false;
  const invoke = (async (cmd: string, args?: Record<string, unknown>) => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (cmd === "storage_load_state") return file.doc && structuredClone(file.doc);
    if (cmd !== "storage_save_state") throw `command ${cmd} not allowed`;
    if (hang) return new Promise(() => {});
    const stored = file.doc?.revision ?? 0;
    if (stored > (args!.expectedRevision as number)) {
      throw `storage_conflict: stored revision ${stored} is newer than expected`;
    }
    file.doc = structuredClone(args!.value) as NonNullable<typeof file.doc>;
    return undefined;
  }) as TauriInvoke;
  return { file, invoke, hangSaves: () => void (hang = true) };
}

const named = (state: AsterismState, me: string): AsterismState => ({
  ...state,
  config: { ...state.config, me },
});

describe("TauriStoragePort across reloads", () => {
  it("does not refuse its own save while the previous one is still running", async () => {
    const native = fakeNative();
    const port = new TauriStoragePort(native.invoke, new MemoryStoragePort());
    const state = createDemoState();

    await Promise.all([port.saveState(named(state, "first")), port.saveState(named(state, "second"))]);

    expect(native.file.doc?.state.config.me).toBe("second");
  });

  it("brings back what a reload interrupted, over the older state.json", async () => {
    const native = fakeNative();
    const mirror = new MemoryStoragePort();
    const port = new TauriStoragePort(native.invoke, mirror);
    await port.saveState(named(createDemoState(), "before"));
    const stored = (await port.loadState())!;
    port.acknowledgeHydratedState(stored);

    native.hangSaves();
    const next = named(stored, "typed-just-now");
    void port.saveState(next);
    port.journalUnsaved(next);

    const fresh = fakeNative();
    fresh.file.doc = native.file.doc;
    // The interrupted page is gone, and with it the save that would otherwise be waited for.
    vi.resetModules();
    const { TauriStoragePort: Reloaded } = await import("../src/adapters/tauri");
    const reloaded = new Reloaded(fresh.invoke, mirror);

    expect((await reloaded.loadState())?.config.me).toBe("typed-just-now");
    expect(fresh.file.doc?.state.config.me).toBe("typed-just-now");
    expect((await reloaded.loadState())?.config.me).toBe("typed-just-now");
  });

  it("keeps the whole state when the window closes during the very first save", async () => {
    // The test above leaves a save hanging in the module, which a load would wait for.
    vi.resetModules();
    const { TauriStoragePort: FirstRun } = await import("../src/adapters/tauri");
    const native = fakeNative();
    const port = new FirstRun(native.invoke, new MemoryStoragePort());
    expect(await port.loadState()).toBeNull();
    native.hangSaves();
    const first = createDemoState();
    void port.saveState(first);
    port.journalUnsaved(first);

    const fresh = fakeNative();
    vi.resetModules();
    const { TauriStoragePort: Reloaded } = await import("../src/adapters/tauri");
    const reloaded = new Reloaded(fresh.invoke, new MemoryStoragePort());

    const restored = await reloaded.loadState();
    expect(Object.keys(restored ?? {}).sort()).toEqual(Object.keys(first).sort());
    expect(restored?.config.uiLanguage).toBe(first.config.uiLanguage);
  });

  it("reports a save that reached neither the native file nor the webview copy", async () => {
    const mirror = new MemoryStoragePort();
    vi.spyOn(mirror, "saveState").mockRejectedValue(new Error("quota"));
    const port = new TauriStoragePort(
      (async () => {
        throw "disk full";
      }) as TauriInvoke,
      mirror,
    );
    await expect(port.saveState(createDemoState())).rejects.toThrow("quota");
  });
});
