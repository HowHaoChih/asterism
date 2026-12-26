import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  BrowserStoragePort,
  CACHE_MAX_ENTRIES,
  LS_FALLBACK_KEY,
  STATE_STORAGE_FORMAT_SLICED,
  unwrapStoredState,
} from "../src/adapters/browser";
import { UNLOAD_JOURNAL_KEY } from "../src/adapters/unloadJournal";

type StoreMap = Map<string, Map<string, unknown>>;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

interface FakeWriteRecord {
  store: string;
  key: string;
  /** Approximate structured-clone payload size, enough to compare write amplification. */
  bytes: number;
}

interface FakeIdbControl {
  stores: StoreMap;
  failOpen: boolean;
  failStateWrites: boolean;
  /** Makes opening a readwrite transaction on the state store throw (e.g. quota). */
  failStateTransactions: boolean;
  failStateWritesUntilCacheEmpty: boolean;
  failCacheClear: boolean;
  clearCacheCalls: number;
  openCalls: number;
  /** Transaction counts keyed by "`storeName:mode`". */
  txCounts: Record<string, number>;
  /** Number of openCursor() calls issued against the http_cache store. */
  cacheCursorScans: number;
  /** Every successful put() call, with its approximate payload size. */
  writes: FakeWriteRecord[];
}

function createFakeIndexedDb() {
  const control: FakeIdbControl = {
    stores: new Map(),
    failOpen: false,
    failStateWrites: false,
    failStateTransactions: false,
    failStateWritesUntilCacheEmpty: false,
    failCacheClear: false,
    clearCacheCalls: 0,
    openCalls: 0,
    txCounts: {},
    cacheCursorScans: 0,
    writes: [],
  };

  function ensureStore(name: string): Map<string, unknown> {
    let store = control.stores.get(name);
    if (!store) {
      store = new Map();
      control.stores.set(name, store);
    }
    return store;
  }

  function makeRequest<T = unknown>() {
    return {
      result: undefined as T | undefined,
      error: null as DOMException | Error | null,
      onsuccess: null as ((ev?: unknown) => void) | null,
      onerror: null as ((ev?: unknown) => void) | null,
      onupgradeneeded: null as ((ev?: unknown) => void) | null,
    };
  }

  function open(_name: string, _version: number) {
    control.openCalls++;
    const req = makeRequest<any>();
    queueMicrotask(() => {
      if (control.failOpen) {
        req.error = new Error("open failed");
        req.onerror?.({ target: req });
        return;
      }
      const db = {
        objectStoreNames: {
          contains: (storeName: string) => control.stores.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          ensureStore(storeName);
          return {};
        },
        transaction: (storeName: string, mode: "readonly" | "readwrite") => {
          if (mode === "readwrite" && storeName === "state" && control.failStateTransactions) {
            throw new Error("QuotaExceededError");
          }
          const txKey = `${storeName}:${mode}`;
          control.txCounts[txKey] = (control.txCounts[txKey] ?? 0) + 1;
          const store = ensureStore(storeName);
          let pending = 0;
          let completed = false;
          const tx: any = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: () => {
              const schedule = (fn: () => void) => {
                pending++;
                queueMicrotask(() => {
                  try {
                    fn();
                  } finally {
                    pending--;
                    maybeComplete();
                  }
                });
              };
              const maybeComplete = () => {
                if (pending !== 0 || completed) return;
                queueMicrotask(() => {
                  if (pending !== 0 || completed) return;
                  completed = true;
                  tx.oncomplete?.({ target: tx });
                });
              };
              const fail = (request: any, error: Error) => {
                request.error = error;
                tx.error = error;
                queueMicrotask(() => {
                  request.onerror?.({ target: request });
                  tx.onerror?.({ target: tx });
                });
              };
              return {
                get: (key: string) => {
                  const request = makeRequest<unknown>();
                  schedule(() => {
                    request.result = store.has(key) ? clone(store.get(key)) : undefined;
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                put: (value: unknown, key: string) => {
                  const request = makeRequest<void>();
                  if (mode === "readwrite") {
                    const cacheStore = control.stores.get("http_cache");
                    const cacheNonEmpty = Boolean(cacheStore && cacheStore.size > 0);
                    const stateBlocked =
                      storeName === "state" &&
                      (control.failStateWrites ||
                        (control.failStateWritesUntilCacheEmpty && cacheNonEmpty));
                    if (stateBlocked) {
                      pending++;
                      queueMicrotask(() => {
                        pending--;
                        fail(request, new Error("QuotaExceededError"));
                      });
                      return request;
                    }
                  }
                  schedule(() => {
                    store.set(key, clone(value));
                    if (mode === "readwrite") {
                      const bytes = JSON.stringify(value)?.length ?? 0;
                      control.writes.push({ store: storeName, key, bytes });
                    }
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                delete: (key: string) => {
                  const request = makeRequest<void>();
                  schedule(() => {
                    store.delete(key);
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                clear: () => {
                  const request = makeRequest<void>();
                  if (control.failCacheClear && storeName === "http_cache") {
                    pending++;
                    queueMicrotask(() => {
                      pending--;
                      fail(request, new Error("clear failed"));
                    });
                    return request;
                  }
                  if (storeName === "http_cache") control.clearCacheCalls++;
                  schedule(() => {
                    store.clear();
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                count: () => {
                  const request = makeRequest<number>();
                  schedule(() => {
                    request.result = store.size;
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                getAllKeys: () => {
                  const request = makeRequest<unknown[]>();
                  schedule(() => {
                    request.result = Array.from(store.keys());
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                openCursor: () => {
                  if (storeName === "http_cache") control.cacheCursorScans++;
                  const request = makeRequest<any>();
                  const entries = Array.from(store.entries());
                  let index = 0;
                  const run = () => {
                    pending++;
                    queueMicrotask(() => {
                      try {
                        if (index >= entries.length) {
                          request.result = undefined;
                          request.onsuccess?.({ target: request });
                          return;
                        }
                        const [key, value] = entries[index];
                        const cursor = {
                          key,
                          value: clone(value),
                          continue: () => {
                            index++;
                            run();
                          },
                        };
                        request.result = cursor;
                        request.onsuccess?.({ target: request });
                      } finally {
                        pending--;
                        maybeComplete();
                      }
                    });
                  };
                  run();
                  return request;
                },
              };
            },
          };
          return tx;
        },
      };
      req.result = db as any;
      req.onsuccess?.({ target: req });
    });
    return req;
  }

  return { control, indexedDB: { open } };
}

function createFakeLocalStorage() {
  const map = new Map<string, string>();
  const state = { failWrites: false };
  const localStorage = {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      if (state.failWrites) throw new Error("QuotaExceededError localStorage");
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    keys: () => Array.from(map.keys()),
  };
  return { localStorage, state, map };
}

let fakeIdb: ReturnType<typeof createFakeIndexedDb>;
let fakeLs: ReturnType<typeof createFakeLocalStorage>;

beforeEach(() => {
  fakeIdb = createFakeIndexedDb();
  fakeLs = createFakeLocalStorage();
  vi.stubGlobal("indexedDB", fakeIdb.indexedDB);
  vi.stubGlobal("localStorage", fakeLs.localStorage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function sampleState(me: string): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: { ...base.config, mode: "live", me, tastemakers: [] },
    events: [],
    repos: {},
    decisions: {},
    suggestions: [],
  };
}

describe("BrowserStoragePort state envelopes & revision alignment", () => {
  it("round-trips state in a revisioned sliced envelope and unwraps legacy full envelopes and raw state", async () => {
    const port = new BrowserStoragePort();
    const state = sampleState("alice");
    await port.saveState(state);

    const storedRaw = fakeIdb.control.stores.get("state")?.get("primary") as {
      __asterismEnvelope?: number;
      storageFormat?: string;
      revision?: number;
      savedAt?: number;
    };
    expect(storedRaw.__asterismEnvelope).toBe(1);
    expect(storedRaw.storageFormat).toBe(STATE_STORAGE_FORMAT_SLICED);
    expect(storedRaw.revision).toBeGreaterThan(0);
    expect(storedRaw.savedAt).toBeGreaterThan(0);

    const loaded = await port.loadState();
    expect(loaded?.config.me).toBe("alice");

    // Legacy full envelopes (pre-sliced) remain directly unwrappable.
    const unwrapped = unwrapStoredState({
      __asterismEnvelope: 1,
      revision: 3,
      savedAt: 1234,
      state,
    });
    expect(unwrapped?.enveloped).toBe(true);
    expect(unwrapped?.revision).toBe(3);
    expect(unwrapped?.savedAt).toBe(1234);

    // Legacy raw (unenveloped) state must still be readable.
    const legacy = sampleState("legacy-user");
    fakeIdb.control.stores.get("state")?.set("primary", legacy);
    const legacyPort = new BrowserStoragePort();
    const loadedLegacy = await legacyPort.loadState();
    expect(loadedLegacy?.config.me).toBe("legacy-user");
  });

  it("chooses a newer localStorage fallback over an older IndexedDB envelope", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(sampleState("old-idb"));

    fakeIdb.control.failStateWrites = true;
    await port.saveState(sampleState("new-ls"));
    expect(fakeLs.localStorage.getItem(LS_FALLBACK_KEY)).toBeTruthy();
    fakeIdb.control.failStateWrites = false;

    const freshPort = new BrowserStoragePort();
    const loaded = await freshPort.loadState();
    expect(loaded?.config.me).toBe("new-ls");
  });

  it("clears a rejected dbPromise so later operations recover once IndexedDB opens", async () => {
    const port = new BrowserStoragePort();
    fakeIdb.control.failOpen = true;
    expect(await port.loadState()).toBeNull();
    expect(fakeIdb.control.openCalls).toBe(1);

    fakeIdb.control.failOpen = false;
    const state = sampleState("recovered");
    await port.saveState(state);
    expect(fakeIdb.control.openCalls).toBeGreaterThan(1);
    expect((await port.loadState())?.config.me).toBe("recovered");
  });

  it("clears http_cache and retries once when IndexedDB reports quota pressure", async () => {
    const port = new BrowserStoragePort();
    await port.setCache("k1", { body: { a: 1 }, savedAt: "2026-01-01T00:00:00Z" });
    await port.setCache("k2", { body: { a: 2 }, savedAt: "2026-01-01T00:00:00Z" });
    expect(fakeIdb.control.stores.get("http_cache")?.size).toBe(2);

    fakeIdb.control.failStateWritesUntilCacheEmpty = true;
    await port.saveState(sampleState("after-cache-clear"));
    expect(fakeIdb.control.clearCacheCalls).toBeGreaterThanOrEqual(1);
    expect(fakeIdb.control.stores.get("http_cache")?.size).toBe(0);
    expect((await port.loadState())?.config.me).toBe("after-cache-clear");
  });
});

describe("BrowserStoragePort incremental state persistence", () => {
  function largeState(me: string): AsterismState {
    const base = sampleState(me);
    const events = Array.from({ length: 400 }, (_, i) => ({
      login: `tastemaker-${i % 20}`,
      repo: `owner${i % 50}/repo-${i}`,
      starredAt: "2026-01-01T00:00:00Z",
      starsWhenSeen: i,
    }));
    const repos: AsterismState["repos"] = {};
    for (let i = 0; i < 250; i++) {
      const fullName = `owner${i % 50}/repo-${i}`;
      repos[fullName] = {
        fullName,
        description: `description for ${fullName}`,
        language: "TypeScript",
        stars: i * 10,
        topics: ["test"],
        createdAt: "2025-01-01T00:00:00Z",
        pushedAt: "2026-01-01T00:00:00Z",
        archived: false,
        htmlUrl: `https://github.com/${fullName}`,
      };
    }
    return { ...base, events, repos, decisions: {} };
  }

  it("writes only the sections that changed and reconstructs the full state", async () => {
    const port = new BrowserStoragePort();
    const initial = largeState("alice");
    await port.saveState(initial);
    const fullBytes = JSON.stringify(initial).length;

    fakeIdb.control.writes.length = 0;
    const decidedAt = "2026-02-01T00:00:00Z";
    const next: AsterismState = {
      ...initial,
      decisions: {
        "owner0/repo-0": {
          repo: "owner0/repo-0",
          decision: "keep",
          decidedAt,
          actionId: "dec-1",
        },
      },
    };
    await port.saveState(next);

    const stateWrites = fakeIdb.control.writes.filter((w) => w.store === "state");
    const writtenKeys = stateWrites.map((w) => w.key);
    expect(writtenKeys).toContain("primary");
    expect(writtenKeys).toContain("section:decisions");
    expect(writtenKeys).not.toContain("section:events");
    expect(writtenKeys).not.toContain("section:repos");
    expect(writtenKeys).not.toContain("section:config");
    const writtenBytes = stateWrites.reduce((sum, w) => sum + w.bytes, 0);
    expect(writtenBytes).toBeLessThan(fullBytes * 0.01);

    const loaded = await new BrowserStoragePort().loadState();
    expect(loaded).toEqual(next);
  });

  it("writes zero sections when the same state is saved again but still advances the revision", async () => {
    const port = new BrowserStoragePort();
    const state = largeState("alice");
    await port.saveState(state);
    const beforeMeta = fakeIdb.control.stores.get("state")?.get("primary") as {
      revision: number;
    };
    fakeIdb.control.writes.length = 0;
    await port.saveState(state);
    const stateWrites = fakeIdb.control.writes.filter((w) => w.store === "state");
    expect(stateWrites.map((w) => w.key)).toEqual(["primary"]);
    const afterMeta = fakeIdb.control.stores.get("state")?.get("primary") as {
      revision: number;
    };
    expect(afterMeta.revision).toBeGreaterThan(beforeMeta.revision);
    expect(await new BrowserStoragePort().loadState()).toEqual(state);
  });

  it("serializes overlapping saves and keeps the latest state", async () => {
    const port = new BrowserStoragePort();
    const first = sampleState("first");
    const second: AsterismState = { ...first, config: { ...first.config, me: "second" } };
    await Promise.all([port.saveState(first), port.saveState(second)]);
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("second");
  });

  it("keeps the last committed state readable when a save fails", async () => {
    const port = new BrowserStoragePort();
    const committed = sampleState("committed");
    await port.saveState(committed);

    fakeIdb.control.failStateWrites = true;
    fakeLs.state.failWrites = true;
    const failing: AsterismState = {
      ...committed,
      config: { ...committed.config, me: "lost" },
    };
    await expect(port.saveState(failing)).rejects.toThrow(/persist/i);
    fakeIdb.control.failStateWrites = false;
    fakeLs.state.failWrites = false;

    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("committed");

    // Recovery diffs against the last committed IDB state, not the failed one.
    fakeIdb.control.writes.length = 0;
    const recovered: AsterismState = { ...committed, decisions: {} };
    await port.saveState(recovered);
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("committed");
  });

  it("persists in-place mutations after saving and after loading", async () => {
    const port = new BrowserStoragePort();
    const state = largeState("mutation-orig");
    await port.saveState(state);

    // Same object reference mutated after the first save.
    state.config.me = "mutation-same-ref";
    await port.saveState(state);
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("mutation-same-ref");

    // Loaded object mutated in place before being saved again.
    const loaded = (await port.loadState())!;
    loaded.decisions["owner0/repo-0"] = {
      repo: "owner0/repo-0",
      decision: "keep",
      decidedAt: "2026-02-01T00:00:00Z",
      actionId: "dec-mutation",
    };
    await port.saveState(loaded);
    expect((await new BrowserStoragePort().loadState())?.decisions["owner0/repo-0"]?.actionId).toBe(
      "dec-mutation",
    );

    // Mutation between calling saveState and the queued save actually running.
    // saveState snapshots synchronously at call time, so the earlier value is saved.
    const pending = port.saveState(loaded);
    loaded.config.me = "mutation-after-call";
    await pending;
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("mutation-same-ref");
  });

  it("keeps state readable when a stale tab writes meta referencing a removed section", async () => {
    const seed = new BrowserStoragePort();
    const initial = largeState("cross-tab-seed");
    await seed.saveState(initial);

    const tabA = new BrowserStoragePort();
    const a = (await tabA.loadState())!;
    tabA.acknowledgeHydratedState(a); // the app always acknowledges what it hydrated
    const tabB = new BrowserStoragePort();
    const b = (await tabB.loadState())!;

    const { suggestions: _removed, ...aNext } = a;
    await tabA.saveState(aNext as AsterismState);

    // A stale tab's save is now refused (compare-and-swap, see the conflict tests below), so
    // emulate what an older build would have left behind: a newer meta that still lists the
    // removed section next to an updated decisions section.
    const stateStore = fakeIdb.control.stores.get("state")!;
    const staleMeta = stateStore.get("primary") as { sections: string[]; revision: number };
    stateStore.set("section:decisions", {
      "owner0/repo-0": {
        repo: "owner0/repo-0",
        decision: "skip",
        decidedAt: "2026-02-02T00:00:00Z",
        actionId: "dec-tab-b",
      },
    });
    stateStore.set("primary", {
      ...staleMeta,
      revision: staleMeta.revision + 1,
      sections: [...staleMeta.sections, "suggestions"],
    });
    void b;
    void tabB;

    const loaded = await new BrowserStoragePort().loadState();
    expect(loaded).not.toBeNull();
    expect(loaded?.config.me).toBe("cross-tab-seed");
    expect(loaded?.decisions["owner0/repo-0"]?.actionId).toBe("dec-tab-b");
    // The section removed by tab A stays removed (tombstone) instead of being resurrected,
    // and the stale meta listing it does not make the snapshot unreadable.
    expect(loaded?.suggestions).toBeUndefined();
    void initial;
  });

  it("recovers a partial sliced snapshot when a referenced section is missing", async () => {
    const port = new BrowserStoragePort();
    const state = largeState("missing-section");
    await port.saveState(state);

    fakeIdb.control.stores.get("state")?.delete("section:repos");

    const loaded = await new BrowserStoragePort().loadState();
    expect(loaded).not.toBeNull();
    expect(loaded?.config.me).toBe("missing-section");
    expect(loaded?.events).toEqual(state.events);
    expect(loaded?.decisions).toEqual(state.decisions);
  });

  it("reads a legacy full envelope and migrates it to sliced storage on the next save", async () => {
    const legacyState = largeState("legacy-envelope");
    const legacyDoc = {
      __asterismEnvelope: 1,
      revision: 7,
      savedAt: 5000,
      state: legacyState,
    };
    const stateStore = new Map<string, unknown>([["primary", legacyDoc]]);
    fakeIdb.control.stores.set("state", stateStore);

    const port = new BrowserStoragePort();
    expect(await port.loadState()).toEqual(legacyState);

    const next: AsterismState = {
      ...legacyState,
      config: { ...legacyState.config, me: "migrated" },
    };
    await port.saveState(next);

    const meta = stateStore.get("primary") as {
      storageFormat?: string;
      revision?: number;
      savedAt?: number;
      state?: unknown;
    };
    expect(meta.storageFormat).toBe(STATE_STORAGE_FORMAT_SLICED);
    expect(meta.state).toBeUndefined();
    expect(meta.revision).toBe(8);
    expect(meta.savedAt).toBeGreaterThan(5000);
    expect([...stateStore.keys()].some((k) => k.startsWith("section:"))).toBe(true);
    expect(await new BrowserStoragePort().loadState()).toEqual(next);
  });

  it("reads legacy raw state and migrates it to sliced storage on the next save", async () => {
    const legacyRaw = largeState("legacy-raw");
    fakeIdb.control.stores.set("state", new Map<string, unknown>([["primary", legacyRaw]]));

    const port = new BrowserStoragePort();
    expect(await port.loadState()).toEqual(legacyRaw);

    const next: AsterismState = {
      ...legacyRaw,
      config: { ...legacyRaw.config, me: "raw-migrated" },
    };
    await port.saveState(next);

    const meta = fakeIdb.control.stores.get("state")?.get("primary") as {
      storageFormat?: string;
    };
    expect(meta.storageFormat).toBe(STATE_STORAGE_FORMAT_SLICED);
    expect(await new BrowserStoragePort().loadState()).toEqual(next);
  });
});

describe("BrowserStoragePort failure reporting", () => {
  it("reports an error instead of silently swallowing persistence failures", async () => {
    const port = new BrowserStoragePort();
    await port.setCache("k1", { body: {}, savedAt: "2026-01-01T00:00:00Z" });
    fakeIdb.control.failStateWrites = true;
    fakeLs.state.failWrites = true;

    await expect(port.saveState(sampleState("will-fail"))).rejects.toThrow(/persist/i);
    expect(fakeIdb.control.clearCacheCalls).toBeGreaterThanOrEqual(1);
    await expect(port.loadState()).resolves.toBeNull();
  });
});

describe("BrowserStoragePort http_cache LRU", () => {
  it("bounds the cache to 300 entries and evicts least-recently-accessed keys", async () => {
    const port = new BrowserStoragePort();
    for (let i = 0; i < CACHE_MAX_ENTRIES; i++) {
      await port.setCache(`cache-${i}`, {
        body: { i },
        savedAt: "2026-01-01T00:00:00Z",
      });
    }
    expect(fakeIdb.control.stores.get("http_cache")?.size).toBe(CACHE_MAX_ENTRIES);

    // Touch cache-0 so it becomes most-recently used.
    expect(await port.getCache("cache-0")).toMatchObject({ body: { i: 0 } });

    await port.setCache("cache-new", {
      body: { fresh: true },
      savedAt: "2026-01-02T00:00:00Z",
    });
    expect(fakeIdb.control.stores.get("http_cache")?.size).toBe(CACHE_MAX_ENTRIES);
    expect(await port.getCache("cache-0")).not.toBeNull();
    expect(await port.getCache("cache-1")).toBeNull();
    expect(await port.getCache("cache-new")).not.toBeNull();
  });
});

describe("BrowserStoragePort http_cache transaction cost", () => {
  it("does not write back on every cache read", async () => {
    const port = new BrowserStoragePort();
    await port.setCache("k1", { body: { a: 1 }, savedAt: "2026-01-01T00:00:00Z" });

    const writesBefore = fakeIdb.control.txCounts["http_cache:readwrite"] ?? 0;
    for (let i = 0; i < 5; i++) {
      expect(await port.getCache("k1")).toMatchObject({ body: { a: 1 } });
    }
    const writesAfter = fakeIdb.control.txCounts["http_cache:readwrite"] ?? 0;
    expect(writesAfter - writesBefore).toBeLessThanOrEqual(1);
  });

  it("does not rescan the whole cache store on every write", async () => {
    const port = new BrowserStoragePort();
    for (let i = 0; i < 20; i++) {
      await port.setCache(`key-${i}`, { body: { i }, savedAt: "2026-01-01T00:00:00Z" });
    }
    // The in-memory index is hydrated at most once per session.
    expect(fakeIdb.control.cacheCursorScans).toBeLessThanOrEqual(1);
  });
});

describe("BrowserStoragePort data-safety", () => {
  function realisticState(me: string): AsterismState {
    const base = createDemoState();
    return {
      ...base,
      config: { ...base.config, mode: "live", me, tastemakers: [] },
      decisions: {
        "real-1": {
          repo: "real-1",
          decision: "keep",
          decidedAt: "2026-01-01T00:00:00Z",
          actionId: "real-action",
        },
      },
    };
  }

  const stateStore = () => fakeIdb.control.stores.get("state")!;

  it("returns a partial state (not null) when every listed section is missing, and never writes demo defaults back", async () => {
    await new BrowserStoragePort().saveState(realisticState("real-user"));
    const primaryBefore = JSON.stringify(stateStore().get("primary"));
    for (const key of [...stateStore().keys()]) {
      if (key.startsWith("section:")) stateStore().delete(key);
    }

    const port = new BrowserStoragePort();
    const loaded = await port.loadState();
    expect(loaded).not.toBeNull();
    expect(Object.keys(loaded as object)).toHaveLength(0);

    // What the app does next: hydrate defaults. Saving them unchanged must not persist any section.
    const demo = createDemoState();
    port.acknowledgeHydratedState(demo);
    fakeIdb.control.writes.length = 0;
    await port.saveState(demo);
    expect(fakeIdb.control.writes.filter((w) => w.key.startsWith("section:"))).toHaveLength(0);
    expect([...stateStore().keys()].filter((k) => k.startsWith("section:"))).toHaveLength(0);
    // The meta still describes the original gap rather than claiming an empty state.
    const primaryAfter = stateStore().get("primary") as { sections: string[] };
    expect(primaryAfter.sections).toEqual(
      (JSON.parse(primaryBefore) as { sections: string[] }).sections,
    );

    // A genuine user edit writes only the edited section.
    fakeIdb.control.writes.length = 0;
    await port.saveState({ ...demo, decisions: { x: demo.decisions.x ?? ({} as never) } });
    const written = fakeIdb.control.writes.filter((w) => w.key.startsWith("section:"));
    expect(written.map((w) => w.key)).toEqual(["section:decisions"]);
  });

  it("keeps a partially missing section out of the write set until the user changes it", async () => {
    const real = realisticState("partial");
    await new BrowserStoragePort().saveState(real);
    stateStore().delete("section:events");

    const port = new BrowserStoragePort();
    const loaded = (await port.loadState())!;
    expect(loaded.config.me).toBe("partial");
    expect(loaded.events).toBeUndefined();
    const hydrated = { ...loaded, events: [] } as AsterismState;
    port.acknowledgeHydratedState(hydrated);
    fakeIdb.control.writes.length = 0;
    await port.saveState({ ...hydrated, config: { ...hydrated.config, me: "partial-2" } });
    expect(
      fakeIdb.control.writes.filter((w) => w.key.startsWith("section:")).map((w) => w.key),
    ).toEqual(["section:config"]);
    expect(stateStore().has("section:events")).toBe(false);
  });

  it("adopts an orphan section's real value and keeps it after load + a later save", async () => {
    await new BrowserStoragePort().saveState(realisticState("orphan-user"));
    // Corrupt the meta so it no longer lists decisions, leaving the section key orphaned.
    const meta = stateStore().get("primary") as { sections: string[] };
    stateStore().set("primary", {
      ...meta,
      sections: meta.sections.filter((name) => name !== "decisions"),
    });

    const port = new BrowserStoragePort();
    const loaded = (await port.loadState())!;
    expect(loaded.decisions["real-1"]?.actionId).toBe("real-action");

    // Simulates hydrate + the 500ms autosave after an unrelated user change.
    port.acknowledgeHydratedState(loaded);
    await port.saveState({ ...loaded, config: { ...loaded.config, me: "orphan-user-2" } });
    expect((stateStore().get("section:decisions") as Record<string, unknown>)["real-1"]).toBeTruthy();
    const after = await new BrowserStoragePort().loadState();
    expect(after?.decisions["real-1"]?.actionId).toBe("real-action");
    expect((stateStore().get("primary") as { sections: string[] }).sections).toContain("decisions");
  });

  it("never deletes orphan keys, and tombstones a field the user removed so it is not resurrected", async () => {
    const seed = realisticState("tomb");
    seed.lastDiscoveryAt = "2026-01-01T00:00:00Z";
    const port = new BrowserStoragePort();
    await port.saveState(seed);
    stateStore().set("section:legacyField", { keep: "me" });

    const loaded = (await port.loadState())!;
    port.acknowledgeHydratedState(loaded);
    const { lastDiscoveryAt: _gone, ...without } = loaded;
    await port.saveState(without as AsterismState);
    expect(stateStore().get("section:legacyField")).toEqual({ keep: "me" });
    expect(stateStore().has("section:lastDiscoveryAt")).toBe(true);
    const reloaded = (await new BrowserStoragePort().loadState())!;
    expect(reloaded.lastDiscoveryAt).toBeUndefined();
  });

  it("refuses a stale tab's save and leaves the newer primary and sections untouched", async () => {
    await new BrowserStoragePort().saveState(realisticState("seed"));
    const tabA = new BrowserStoragePort();
    const tabB = new BrowserStoragePort();
    const a = (await tabA.loadState())!;
    const b = (await tabB.loadState())!;

    await tabA.saveState({ ...a, config: { ...a.config, me: "fresh-tab-a" } });
    const primaryAfterA = JSON.stringify(stateStore().get("primary"));
    const configAfterA = JSON.stringify(stateStore().get("section:config"));

    await expect(
      tabB.saveState({ ...b, config: { ...b.config, me: "stale-tab-b" } }),
    ).rejects.toMatchObject({ code: "storage_conflict" });
    expect(JSON.stringify(stateStore().get("primary"))).toBe(primaryAfterA);
    expect(JSON.stringify(stateStore().get("section:config"))).toBe(configAfterA);
    // The conflict must not be papered over by the localStorage fallback.
    expect(fakeLs.localStorage.getItem(LS_FALLBACK_KEY)).toBeNull();
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("fresh-tab-a");

    // After reloading, the second tab can save again.
    const tabB2 = new BrowserStoragePort();
    const b2 = (await tabB2.loadState())!;
    await tabB2.saveState({ ...b2, config: { ...b2.config, me: "tab-b-after-reload" } });
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("tab-b-after-reload");
  });

  it("still lets a single tab save repeatedly and persists in-place mutations", async () => {
    const port = new BrowserStoragePort();
    const state = realisticState("mut");
    await port.saveState(state);
    await port.loadState();
    state.decisions["real-2"] = {
      repo: "real-2",
      decision: "skip",
      decidedAt: "2026-02-01T00:00:00Z",
      actionId: "mut-action",
    };
    const pending = port.saveState(state);
    state.decisions["real-2"].actionId = "mutated-after-call";
    await pending;
    const loaded = await new BrowserStoragePort().loadState();
    expect(loaded?.decisions["real-2"]?.actionId).toBe("mut-action");
    await port.saveState(state);
    expect((await new BrowserStoragePort().loadState())?.decisions["real-2"]?.actionId).toBe(
      "mutated-after-call",
    );
  });

  it("never tombstones or deletes an orphan section the app never held (non-schema field)", async () => {
    await new BrowserStoragePort().saveState(realisticState("flag-user"));
    const orphanValue = { enabled: true, realUserValue: "keep-me" };
    stateStore().set("section:newFeatureFlag", orphanValue);

    const port = new BrowserStoragePort();
    const loaded = (await port.loadState())!;
    expect((loaded as unknown as Record<string, unknown>).newFeatureFlag).toEqual(orphanValue);
    // migrateAndNormalizeState keeps only schema fields, so the orphan vanishes from app state.
    const { newFeatureFlag: _dropped, ...normalized } = loaded as unknown as Record<string, unknown>;
    const hydrated = normalized as unknown as AsterismState;
    port.acknowledgeHydratedState(hydrated);
    await port.saveState({ ...hydrated, config: { ...hydrated.config, me: "flag-user-2" } });
    await port.saveState({ ...hydrated, config: { ...hydrated.config, me: "flag-user-3" } });

    expect(stateStore().get("section:newFeatureFlag")).toEqual(orphanValue);
  });

  it("does not let a stale localStorage fallback beat or replace a newer IndexedDB commit", async () => {
    await new BrowserStoragePort().saveState(realisticState("seed"));
    const tabA = new BrowserStoragePort();
    const tabB = new BrowserStoragePort();
    const a = (await tabA.loadState())!;
    const b = (await tabB.loadState())!;
    await tabA.saveState({ ...a, config: { ...a.config, me: "A-v2" } });

    // Tab B (stale base) hits a quota failure when opening its write transaction.
    fakeIdb.control.failStateTransactions = true;
    await expect(
      tabB.saveState({ ...b, config: { ...b.config, me: "B-stale" } }),
    ).rejects.toMatchObject({ code: "storage_conflict" });
    fakeIdb.control.failStateTransactions = false;
    expect(fakeLs.localStorage.getItem(LS_FALLBACK_KEY)).toBeNull();
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("A-v2");
  });

  it("prefers the higher revision over a newer savedAt when choosing between IndexedDB and localStorage", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(realisticState("idb-rev1"));
    await port.saveState(realisticState("idb-rev2"));
    const stale = realisticState("ls-stale");
    fakeLs.localStorage.setItem(
      LS_FALLBACK_KEY,
      JSON.stringify({
        __asterismEnvelope: 1,
        revision: 1,
        savedAt: Date.now() + 60_000,
        state: stale,
      }),
    );
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("idb-rev2");
  });

  it("does not inflate the revision across failed IndexedDB attempts", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(realisticState("r1"));
    fakeIdb.control.failStateWrites = true;
    for (let i = 0; i < 3; i++) await port.saveState(realisticState(`ls-${i}`));
    fakeIdb.control.failStateWrites = false;
    const ls = JSON.parse(fakeLs.localStorage.getItem(LS_FALLBACK_KEY)!) as { revision: number };
    expect(ls.revision).toBe(2); // one past the committed base, not 1 + attempts
  });

  it("saves unsaved changes to a bounded recovery slot on conflict without touching primary", async () => {
    await new BrowserStoragePort().saveState(realisticState("seed"));
    const winner = new BrowserStoragePort();
    const w = (await winner.loadState())!;
    const staleTabs: Array<[BrowserStoragePort, AsterismState]> = [];
    for (let i = 0; i < 5; i++) {
      const tab = new BrowserStoragePort();
      staleTabs.push([tab, (await tab.loadState())!]);
    }
    await winner.saveState({ ...w, config: { ...w.config, me: "winner" } });
    const primaryAfter = JSON.stringify(stateStore().get("primary"));

    for (const [i, [tab, st]] of staleTabs.entries()) {
      await expect(
        tab.saveState({ ...st, config: { ...st.config, me: `unsaved-${i}` } }),
      ).rejects.toMatchObject({ code: "storage_conflict" });
    }
    expect(JSON.stringify(stateStore().get("primary"))).toBe(primaryAfter);

    const probe = new BrowserStoragePort();
    const backups = await probe.listRecoveryBackups();
    expect(backups).toHaveLength(3);
    const newest = (await probe.readRecoveryBackup(backups[0]!.id))!;
    expect(newest.config.me).toMatch(/^unsaved-/);
    expect(backups[0]!.storedRevision).toBeGreaterThan(backups[0]!.baseRevision);
    await probe.discardRecoveryBackup(backups[0]!.id);
    expect(await probe.listRecoveryBackups()).toHaveLength(2);
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("winner");
  });

  it("commits above a higher-revision localStorage copy it loaded, so the user's edit survives reload", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(realisticState("idb-1"));
    await port.saveState(realisticState("idb-2")); // IndexedDB revision 2
    fakeLs.localStorage.setItem(
      LS_FALLBACK_KEY,
      JSON.stringify({
        __asterismEnvelope: 1,
        revision: 9,
        savedAt: Date.now() + 1000,
        state: realisticState("ls-v9"),
      }),
    );

    const tab = new BrowserStoragePort();
    const loaded = (await tab.loadState())!;
    expect(loaded.config.me).toBe("ls-v9");
    await tab.saveState({ ...loaded, config: { ...loaded.config, me: "user-edit" } });

    expect((stateStore().get("primary") as { revision: number }).revision).toBeGreaterThan(9);
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("user-edit");
    // IndexedDB now holds that data, so the stale fallback copy is retired.
    expect(fakeLs.localStorage.getItem(LS_FALLBACK_KEY)).toBeNull();
  });

  it("keeps the localStorage fallback when the IndexedDB write fails", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(realisticState("idb-1"));
    fakeIdb.control.failStateWrites = true;
    await port.saveState(realisticState("ls-only"));
    fakeIdb.control.failStateWrites = false;
    expect(fakeLs.localStorage.getItem(LS_FALLBACK_KEY)).not.toBeNull();
  });
});

describe("BrowserStoragePort changes journaled by a page that is going away", () => {
  it("replays them on the next load and stores them", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(sampleState("before"));
    const stored = (await port.loadState())!;
    port.acknowledgeHydratedState(stored);

    // The page unloads: the asynchronous save never gets to run.
    port.journalUnsaved({ ...stored, config: { ...stored.config, me: "typed-just-now" } });

    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("typed-just-now");
    expect(fakeLs.localStorage.getItem(UNLOAD_JOURNAL_KEY)).toBeNull();
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("typed-just-now");
  });

  it("outlives a save that was still running when the page went away", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(sampleState("before"));
    const running = port.saveState(sampleState("older"));
    port.journalUnsaved(sampleState("newest"));
    await running;

    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("newest");
  });

  it("keeps the whole state when the page goes away during the very first save", async () => {
    const port = new BrowserStoragePort();
    expect(await port.loadState()).toBeNull();
    const first = sampleState("first-run");
    const running = port.saveState(first);
    port.journalUnsaved(first);
    await running;
    fakeIdb.control.stores.get("state")!.clear(); // the unload aborted the transaction: nothing was stored

    expect(await new BrowserStoragePort().loadState()).toEqual(first);
  });

  it("is dropped by a later save of a page that stayed open", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(sampleState("before"));
    port.journalUnsaved(sampleState("journaled"));
    await port.saveState(sampleState("after"));

    expect(fakeLs.localStorage.getItem(UNLOAD_JOURNAL_KEY)).toBeNull();
    expect((await new BrowserStoragePort().loadState())?.config.me).toBe("after");
  });

  it("keeps them as a recovery backup when another tab saved since", async () => {
    const closing = new BrowserStoragePort();
    await closing.saveState(sampleState("before"));
    const other = new BrowserStoragePort();
    await other.loadState();
    await other.saveState(sampleState("other-tab"));
    closing.journalUnsaved(sampleState("closing-tab"));

    const next = new BrowserStoragePort();
    expect((await next.loadState())?.config.me).toBe("other-tab");
    const [backup] = await next.listRecoveryBackups();
    expect((await next.readRecoveryBackup(backup!.id))?.config.me).toBe("closing-tab");
  });
});
