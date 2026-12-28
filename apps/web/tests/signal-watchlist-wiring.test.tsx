// @vitest-environment happy-dom
/** The signal watchlist: its storage, the signals it reads, and the dialog in the real App. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  SUPPORTED_LOCALES,
  type AsterismState,
  type ReleaseRadarItem,
  type Repo,
  type StarEvent,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: null as unknown }));
const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn(async (_event: string, _handler: () => void) => () => {}));
vi.mock("@tauri-apps/api/core", () => ({ invoke, transformCallback: () => 0 }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async () => ({ status: 500, headers: {}, text: "" }),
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
const { SIGNAL_WATCHLIST_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions } = await import("../src/components/CommandPalette");
const { reasonLabel } = await import("../src/components/SignalWatchlistHost");
const { SIGNAL_WATCHLIST_DIALOG_STRINGS } = await import("../src/components/SignalWatchlistDialog");
const { signalWatchlistCopy } = await import("../src/components/SignalWatchlistPanel");
const { useSignalWatchlist } = await import("../src/hooks/useSignalWatchlist");
const storage = await import("../src/lib/signalWatchlistStorage");
const evaluation = await import("../src/views/watchlist/evaluate");
await preloadLazyViews();

const KEY = storage.SIGNAL_WATCHLIST_STORAGE_KEY;
const [RUST, SECURITY] = storage.EXAMPLE_WATCH_IDS;
const NOW = new Date("2026-12-20T00:00:00Z");
/** Put together at run time, so that no credential-shaped text is in the repository. */
const FAKE_TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");
const PRIVATE_NOTE = "only for my eyes";

const saved = () => JSON.parse(localStorage.getItem(KEY)!);
const makeRepo = (fullName: string, extra: Partial<Repo> = {}): Repo => ({
  fullName,
  description: "A tool",
  language: "Rust",
  stars: 100,
  topics: ["cli"],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  license: "MIT",
  ...extra,
});
const star = (repo: string, login: string, starredAt = "2026-12-19T00:00:00Z"): StarEvent => ({
  repo,
  login,
  starredAt,
  starsWhenSeen: null,
});
const release = (fullName: string, extra: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem => ({
  fullName,
  tagName: "v1.2.0",
  name: "v1.2.0",
  publishedAt: "2026-12-18T00:00:00Z",
  url: `https://github.com/${fullName}/releases`,
  isPrerelease: false,
  previousTag: "v1.1.0",
  impact: "minor",
  isMajorVersion: false,
  hasBreakingChanges: false,
  excerpt: "New commands.",
  isNewSinceLastCheck: true,
  ...extra,
});
const SECURITY_RELEASE: Partial<ReleaseRadarItem> = {
  excerpt: "Security: fixes CVE-2026-12345, a critical vulnerability.",
};
const makeSource = (extra: Partial<Parameters<typeof evaluation.buildSignalEvents>[0]> = {}) => ({
  starEvents: [star("acme/one", "ann"), star("acme/one", "bob")],
  myRepos: new Set<string>(),
  repos: { "acme/one": makeRepo("acme/one") },
  decisions: {},
  releaseRadar: undefined,
  now: NOW,
  ...extra,
});

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset().mockResolvedValue(true);
  listen.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  delete document.documentElement.dataset.platform;
});

describe("watchlist storage", () => {
  it("starts with two example rules and notifications off", () => {
    const state = storage.readSignalWatchlist();
    expect(state.watches.map(({ id, enabled }) => [id, enabled])).toEqual([
      [RUST, true],
      [SECURITY, true],
    ]);
    expect(state.notifyDesktop).toBe(false);
  });

  it.each(["{", "null", "[]", "7", '"x"', '{"__proto__":{"polluted":1},"watches":[]}'])(
    "falls back to the examples for the broken payload %s",
    (payload) => {
      localStorage.setItem(KEY, payload);
      expect(storage.readSignalWatchlist()).toEqual(storage.defaultSignalWatchlist());
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    },
  );

  it("drops broken entries one by one and repairs broken fields", () => {
    localStorage.setItem(
      KEY,
      `{"watches":[null,{"id":"bad id!","name":"x"},{"id":"a","name":""},
        {"id":"p","name":"p","__proto__":{"polluted":1}},
        {"id":"ok","name":" Go\\u202e tools ","enabled":"yes","languages":["Go","Go",7],
         "minCurators":-1,"maxStars":9.7,"priority":"urgent","eventKinds":["nope","curator_star"]},
        {"id":"ok","name":"again"}],
       "seenAlertKeys":["__proto__",3,"k","k"],"notifyDesktop":"true"}`,
    );
    const state = storage.readSignalWatchlist();
    expect(state.watches).toEqual([
      {
        id: "ok",
        name: "Go tools",
        enabled: false,
        eventKinds: ["curator_star"],
        languages: ["Go"],
        topics: [],
        minCurators: null,
        maxStars: 9,
        permissiveLicenseOnly: false,
        priority: "medium",
      },
    ]);
    expect(state.seenAlertKeys).toEqual(["__proto__", "k"]);
    expect(state.notifyDesktop).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("survives a storage that throws, or none at all", () => {
    const broken = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(storage.readSignalWatchlist(broken)).toEqual(storage.defaultSignalWatchlist());
    expect(() => storage.writeSignalWatchlist(storage.defaultSignalWatchlist(), broken)).not.toThrow();
    expect(storage.readSignalWatchlist(null)).toEqual(storage.defaultSignalWatchlist());
  });

  it("keeps deleted examples away and forgets the alerts of a deleted rule", () => {
    let state = storage.markAlertsSeen(storage.defaultSignalWatchlist(), [`${RUST}::a`, "other::b"]);
    state = storage.removeWatch(storage.removeWatch(state, RUST), SECURITY);
    storage.writeSignalWatchlist(state);
    expect(storage.readSignalWatchlist()).toMatchObject({ watches: [], seenAlertKeys: ["other::b"] });
  });

  it("limits the rules and keeps the newest alert keys", () => {
    let state = storage.defaultSignalWatchlist();
    const draft = { name: "x" } as Parameters<typeof storage.addWatch>[1];
    expect(storage.addWatch(state, { ...draft, name: "  " })).toBe(state);
    for (let i = 0; i < 60; i++) state = storage.addWatch(state, draft, `w-${i}`);
    expect(state.watches).toHaveLength(storage.MAX_WATCH_RULES);
    const keys = Array.from({ length: storage.MAX_ALERT_KEYS + 5 }, (_, i) => `k${i}`);
    const seen = storage.markAlertsSeen(state, keys).seenAlertKeys;
    expect(seen).toHaveLength(storage.MAX_ALERT_KEYS);
    expect(seen.at(-1)).toBe(keys.at(-1));
  });
});

describe("signals for the watch rules", () => {
  it("counts each curator once and leaves out old, own and decided repositories", () => {
    const names = ["acme/one", "acme/old", "acme/mine", "acme/skipped"];
    const events = evaluation.buildSignalEvents(
      makeSource({
        starEvents: [
          star("acme/one", "ann", "2026-10-01T00:00:00Z"),
          star("acme/one", "Ann"),
          star("acme/one", "bob", "2026-12-10T00:00:00Z"),
          star("acme/old", "ann", "2026-10-01T00:00:00Z"),
          star("acme/mine", "ann"),
          star("acme/skipped", "ann"),
        ],
        repos: Object.fromEntries(names.map((name) => [name, makeRepo(name)])),
        myRepos: new Set(["Acme/Mine"]),
        decisions: {
          "acme/skipped": { repo: "acme/skipped", decision: "skip", decidedAt: "", note: PRIVATE_NOTE },
        } as AsterismState["decisions"],
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "curator_star",
      repoFullName: "acme/one",
      curatorCount: 2,
      licenseSpdx: "MIT",
      occurredAt: "2026-12-19T00:00:00Z",
    });
    expect(JSON.stringify(events)).not.toContain(PRIVATE_NOTE);
  });

  it("tells security releases from ordinary ones, for starred repositories too", () => {
    const events = evaluation.buildSignalEvents(
      makeSource({
        starEvents: [],
        myRepos: new Set(["acme/one", "acme/two"]),
        releaseRadar: {
          items: [
            release("acme/one", SECURITY_RELEASE),
            release("acme/two"),
            release("acme/old", { publishedAt: "2026-09-01T00:00:00Z" }),
          ],
          seen: {},
        },
      }),
    );
    expect(events.map(({ kind }) => kind)).toEqual(["security_advisory", "release_published"]);
  });

  it("marks every match as read, also those past the display limit", () => {
    const names = Array.from({ length: 130 }, (_, i) => `acme/r${i}`);
    const events = evaluation.buildSignalEvents(
      makeSource({
        starEvents: names.flatMap((name) => [star(name, "ann"), star(name, "bob")]),
        repos: Object.fromEntries(names.map((name) => [name, makeRepo(name)])),
      }),
    );
    const state = storage.defaultSignalWatchlist();
    expect(evaluation.evaluateUnread(events, state, "en").alerts).toHaveLength(100);
    const read = storage.markAlertsSeen(state, evaluation.allUnreadKeys(events, state));
    expect(evaluation.evaluateUnread(events, read, "en").alerts).toHaveLength(0);
  });

  it("puts any number of alerts into one notification, without credentials", () => {
    const names = ["a/a", "b/b", "c/c", "d/d"];
    const pending = (count: number) =>
      evaluation.pendingNotifications(
        evaluation.buildSignalEvents(
          makeSource({
            starEvents: names.slice(0, count).flatMap((n) => [star(n, "ann"), star(n, "bob")]),
            repos: Object.fromEntries(
              names.map((n) => [n, makeRepo(n, { description: `Key ${FAKE_TOKEN}` })]),
            ),
          }),
        ),
        storage.defaultSignalWatchlist(),
        "en",
      );
    expect(evaluation.notificationFor([], "en")).toBeNull();
    const single = evaluation.notificationFor(pending(1), "en")!;
    expect(single.title).toContain("a/a");
    expect(single.body).toContain("[redacted]");
    expect(JSON.stringify(single)).not.toContain(FAKE_TOKEN);
    for (const locale of SUPPORTED_LOCALES) {
      const summary = evaluation.notificationFor(pending(4), locale)!;
      expect(summary.title).toContain("4");
      expect(summary.body).toBe("a/a, b/b, c/c…");
    }
  });

  it("has names, labels and reasons in all five languages", () => {
    const { watches } = storage.defaultSignalWatchlist();
    const perLocale = SUPPORTED_LOCALES.map((locale) => [
      ...evaluation.localizeWatches(watches, locale).map(({ name }) => name),
      SIGNAL_WATCHLIST_LABEL[locale],
      ...Object.values(SIGNAL_WATCHLIST_DIALOG_STRINGS[locale]),
    ]);
    for (const texts of perLocale) expect(texts.every(Boolean)).toBe(true);
    expect(new Set(perLocale.map(String)).size).toBe(SUPPORTED_LOCALES.length);
    for (const locale of SUPPORTED_LOCALES) {
      expect(paletteActions(locale).find(({ id }) => id === "watchlist")?.label).toBe(
        SIGNAL_WATCHLIST_LABEL[locale],
      );
    }
    const copy = signalWatchlistCopy("en");
    expect(
      ["kind:curator_star", "lang:Rust", "curators>=2", "stars<=9", "stars>=1", "license:MIT", "archived"].map(
        (reason) => reasonLabel(reason, copy),
      ),
    ).toEqual(["Curator star", "Languages: Rust", "Min curators: 2", "Star ceiling: 9", "★ ≥ 1", "MIT", "archived"]);
  });
});

describe("desktop notifications", () => {
  type Source = Parameters<typeof useSignalWatchlist>[0]["source"];
  let current: ReturnType<typeof useSignalWatchlist>;
  function Probe({ source, syncing = false }: { source: Source; syncing?: boolean }) {
    current = useSignalWatchlist({ ready: true, syncing, locale: "en", source });
    return null;
  }
  const sent = () => invoke.mock.calls.filter(([command]) => command === "desktop_notify_signals");
  const macSubmissions = () => sent().filter(([, args]) => args.checkPermission !== true);
  const onDesktop = () => Object.assign(window, { __TAURI_INTERNALS__: {} });
  /** The start, then three more repositories that several curators starred. */
  const before = makeSource();
  const names = ["acme/one", "acme/two", "acme/three", "acme/four"];
  const after = makeSource({
    starEvents: names.flatMap((name) => [star(name, "ann"), star(name, "bob")]),
    repos: Object.fromEntries(names.map((name) => [name, makeRepo(name)])),
  });
  const start = async (source = before) => {
    const view = render(<Probe source={source} />);
    await waitFor(() => expect(current.ready).toBe(true));
    return view;
  };

  it("stays silent until it is turned on, and then about what is there already", async () => {
    onDesktop();
    const view = await start();
    expect(current.alerts).toHaveLength(1);
    view.rerender(<Probe source={after} />);
    await waitFor(() => expect(current.alerts).toHaveLength(4));
    act(() => current.setNotifyDesktop(true));
    expect(current.notifyDesktop).toBe(true);
    expect(sent()).toHaveLength(0);
  });

  it.each(["desktop", "android"])("sends one %s notification for new alerts after sync", async (platform) => {
    onDesktop();
    if (platform === "android") document.documentElement.dataset.platform = "android";
    const view = await start();
    act(() => current.setNotifyDesktop(true));
    view.rerender(<Probe source={after} syncing />);
    await waitFor(() => expect(current.alerts).toHaveLength(4));
    expect(sent()).toHaveLength(0);
    view.rerender(<Probe source={after} />);
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0][1]).toEqual({
      title: "Signal watchlist: 3 new high priority alerts",
      body: "acme/four, acme/three, acme/two",
    });
    // Neither another scan nor a restart repeats it.
    view.rerender(<Probe source={{ ...after }} />);
    view.unmount();
    await start(after);
    expect(current.alerts).toHaveLength(4);
    expect(sent()).toHaveLength(1);
  });

  it("leaves out alerts of lower priority and those of a rule just added", async () => {
    onDesktop();
    storage.writeSignalWatchlist({ ...storage.defaultSignalWatchlist(), watches: [], notifyDesktop: true });
    const view = await start();
    const draft = {
      name: "All",
      languages: [],
      topics: [],
      minCurators: null,
      maxStars: null,
      permissiveLicenseOnly: false,
    };
    act(() => current.createWatch({ ...draft, priority: "high" }));
    expect(current.alerts).toHaveLength(1);
    act(() => current.deleteWatch(current.watches[0].id));
    act(() => current.createWatch({ ...draft, priority: "medium" }));
    view.rerender(<Probe source={after} />);
    await waitFor(() => expect(current.alerts).toHaveLength(4));
    expect(sent()).toHaveLength(0);
  });

  it("never notifies in the browser", async () => {
    storage.writeSignalWatchlist({ ...storage.defaultSignalWatchlist(), notifyDesktop: true });
    await start(after);
    expect(current.alerts).toHaveLength(4);
    expect(sent()).toHaveLength(0);
  });

  function onMac(permission: string, submit: () => Promise<unknown> = async () => ({ status: "scheduled" })) {
    onDesktop();
    vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh", maxTouchPoints: 0 });
    vi.spyOn(Date, "now").mockReturnValue(NOW.getTime());
    invoke.mockImplementation(async (_command, args) =>
      args.checkPermission ? { status: permission } : submit(),
    );
    return { setPermission: (status: string) => { permission = status; } };
  }

  const permissionChanged = () => act(() => {
    const handler = listen.mock.calls.find(([event]) => event === "asterism:notification-permission-changed")?.[1];
    expect(handler).toBeDefined();
    handler?.();
  });

  it("notifies once for a newly discovered 30-hour-old release and keeps pre-opt-in releases quiet", async () => {
    onMac("permission-granted");
    const known = release("acme/known-release", { ...SECURITY_RELEASE, publishedAt: "2026-12-17T22:00:00Z" });
    const discovered = release("acme/new-release", { ...SECURITY_RELEASE, publishedAt: "2026-12-18T18:00:00Z" });
    const releaseSource = (items: ReleaseRadarItem[]) => makeSource({
      starEvents: [],
      myRepos: new Set(items.map(({ fullName }) => fullName)),
      releaseRadar: { items, seen: {} },
    });
    const view = await start(releaseSource([known]));
    expect(current.alerts).toHaveLength(1);
    const [knownAlert] = current.alerts;
    act(() => current.setNotifyDesktop(true));
    await waitFor(() => expect(current.macNotificationStatus).toBe("permission-granted"));
    expect(macSubmissions()).toHaveLength(0);
    expect(storage.readSignalWatchlist().quietAlertKeys).toEqual([knownAlert.alertKey]);

    view.rerender(<Probe source={releaseSource([known, discovered])} />);
    await waitFor(() => expect(current.macNotificationStatus).toBe("scheduled"));
    const discoveredAlert = current.alerts.find(({ repoFullName }) => repoFullName === discovered.fullName)!;
    expect(storage.readSignalWatchlist().notifiedAlertKeys).toEqual([discoveredAlert.alertKey]);
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(macSubmissions()).toHaveLength(1);
  });

  it("keeps macOS alerts pending before consent, then schedules one bounded unread summary", async () => {
    const system = onMac("permission-not-determined");
    const view = await start();
    act(() => current.setNotifyDesktop(true));
    const extra = ["acme/already-read", ...Array.from({ length: 24 }, (_, i) => `acme/pending-${i}`)];
    view.rerender(<Probe source={makeSource({
      repos: { ...after.repos, ...Object.fromEntries(extra.map((name) => [name, makeRepo(name)])) },
      starEvents: [
        ...after.starEvents,
        ...extra.flatMap((name) => ["ann", "bob"].map((login) => star(name, login, "2026-12-18T00:00:00Z"))),
      ],
    })} />);
    await waitFor(() => {
      expect(current.macNotificationStatus).toBe("permission-not-determined");
      expect(current.alerts).toHaveLength(29);
    });
    const read = current.alerts.find(({ repoFullName }) => repoFullName === extra[0])!.alertKey;
    act(() => current.acknowledge(read));
    expect(storage.readSignalWatchlist().notifiedAlertKeys).toEqual([]);
    expect(macSubmissions()).toHaveLength(0);

    system.setPermission("permission-granted");
    permissionChanged();
    await waitFor(() => expect(storage.readSignalWatchlist().notifiedAlertKeys).toHaveLength(20));
    expect(storage.readSignalWatchlist().notifiedAlertKeys).not.toContain(read);
    expect(current.alerts).toHaveLength(28);
    expect(macSubmissions()).toHaveLength(1);
    expect(macSubmissions()[0][1].title).toBe("Signal watchlist: 20 new high priority alerts");
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(macSubmissions()).toHaveLength(1);
  });

  it.each(["permission-unavailable", "outcome-unknown"])(
    "recovers from %s on a new scan without retrying on a repeat scan",
    async (failure) => {
      const submit = vi.fn()
        .mockResolvedValueOnce({ status: failure })
        .mockResolvedValue({ status: "scheduled" });
      onMac("permission-granted", submit);
      storage.writeSignalWatchlist({ ...storage.defaultSignalWatchlist(), notifyDesktop: true });
      const view = await start();
      await waitFor(() => expect(current.macNotificationStatus).toBe(failure));
      const permissionChecks = () => sent().filter(([, args]) => args.checkPermission).length;
      const previousChecks = permissionChecks();
      await act(async () => view.rerender(<Probe source={{ ...before }} />));
      expect(permissionChecks()).toBe(previousChecks);
      expect(macSubmissions()).toHaveLength(1);

      view.rerender(<Probe source={after} />);
      await waitFor(() => expect(current.macNotificationStatus).toBe("scheduled"));
      expect(permissionChecks()).toBe(previousChecks + 1);
      expect(macSubmissions()).toHaveLength(2);
      expect(storage.readSignalWatchlist().notifiedAlertKeys).toHaveLength(failure === "outcome-unknown" ? 3 : 4);
      expect(storage.readSignalWatchlist().unconfirmedAlertKeys).toHaveLength(failure === "outcome-unknown" ? 1 : 0);
    },
  );

  it("rechecks denial on focus and bounds retries of definitively refused macOS submissions", async () => {
    const system = onMac("permission-denied", async () => ({ status: "permission-unavailable" }));
    storage.writeSignalWatchlist({ ...storage.defaultSignalWatchlist(), notifyDesktop: true });
    await start();
    await waitFor(() => expect(current.macNotificationStatus).toBe("permission-denied"));
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(macSubmissions()).toHaveLength(0);

    system.setPermission("permission-granted");
    for (const expected of [1, 2]) {
      await act(async () => window.dispatchEvent(new Event("focus")));
      await waitFor(() => {
        expect(macSubmissions()).toHaveLength(expected);
        expect(current.macNotificationStatus).toBe("permission-unavailable");
      });
    }
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(macSubmissions()).toHaveLength(2);
    expect(storage.readSignalWatchlist()).toMatchObject({ notifiedAlertKeys: [], unconfirmedAlertKeys: [] });
  });

  it("deduplicates an in-flight or unknown macOS submission across refreshes and remounts", async () => {
    let complete: (result: unknown) => void = () => {};
    const result = new Promise((resolve) => { complete = resolve; });
    onMac("permission-granted", () => result);
    storage.writeSignalWatchlist({ ...storage.defaultSignalWatchlist(), notifyDesktop: true });
    const view = await start();
    await waitFor(() => expect(macSubmissions()).toHaveLength(1));
    expect(storage.readSignalWatchlist().notifiedAlertKeys).toEqual([]);
    expect(storage.readSignalWatchlist().unconfirmedAlertKeys).toHaveLength(1);
    await act(async () => window.dispatchEvent(new Event("focus")));
    view.rerender(<Probe source={{ ...before }} />);
    expect(macSubmissions()).toHaveLength(1);
    await act(async () => complete({ status: "outcome-unknown" }));
    view.unmount();
    await start();
    await waitFor(() => expect(current.macNotificationStatus).toBe("permission-granted"));
    expect(macSubmissions()).toHaveLength(1);
    expect(storage.readSignalWatchlist().notifiedAlertKeys).toEqual([]);
    expect(storage.readSignalWatchlist().unconfirmedAlertKeys).toHaveLength(1);
  });
});

describe("the watchlist in the app", () => {
  beforeEach(() => {
    const base = createDemoState();
    const [ann, bob] = base.config.tastemakers;
    const latest = base.events.reduce((max, { starredAt }) => (starredAt > max ? starredAt : max), "");
    store.state = {
      ...base,
      config: { ...base.config, uiLanguage: "en" },
      // Only what this test adds: the demo snapshot may change.
      events: [star("acme/one", ann.login, latest), star("acme/one", bob.login, latest)],
      decisions: {},
      repos: { ...base.repos, "acme/one": makeRepo("acme/one") },
      releaseRadar: {
        items: [release("acme/safe", { ...SECURITY_RELEASE, publishedAt: latest })],
        seen: {},
      },
    } satisfies AsterismState;
  });

  const entry = () => screen.getByTestId("open-signal-watchlist");
  async function openDialog() {
    render(<App />);
    await screen.findByTestId("open-signal-watchlist", {}, { timeout: 10_000 });
    await waitFor(() => expect(entry().textContent).toBe("Signal watchlist2"));
    entry().focus();
    fireEvent.click(entry());
    return screen.findByTestId("signal-watchlist-dialog");
  }

  it("counts unread alerts, marks them as read and remembers that", async () => {
    const dialog = await openDialog();
    expect(within(dialog).queryByTestId("signal-watchlist-notify")).toBeNull();
    const alerts = within(dialog).getAllByTestId("signal-watchlist-alert");
    expect(alerts).toHaveLength(2);
    expect(dialog.textContent).toContain("Languages: Rust");
    expect(dialog.textContent).not.toContain("lang:Rust");

    fireEvent.click(within(alerts[0]).getByTestId("signal-watchlist-acknowledge-one"));
    expect(entry().textContent).toBe("Signal watchlist1");
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(dialog).getByTestId("signal-watchlist-acknowledge-all"));
    // Quiet: no zero.
    expect(entry().textContent).toBe("Signal watchlist");
    expect(saved().seenAlertKeys).toHaveLength(2);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("signal-watchlist-dialog")).toBeNull();
    expect(document.activeElement).toBe(entry());
  });

  it("creates, switches off and deletes rules", async () => {
    const dialog = await openDialog();
    const ui = within(dialog);
    fireEvent.click(ui.getByTestId("signal-watchlist-tab-watches"));
    expect(ui.getAllByTestId("signal-watchlist-watch")).toHaveLength(2);
    fireEvent.change(ui.getByTestId("signal-watchlist-form-name"), { target: { value: "CLI" } });
    fireEvent.change(ui.getByTestId("signal-watchlist-form-topics"), { target: { value: "cli" } });
    fireEvent.submit(ui.getByTestId("signal-watchlist-form"));
    expect(ui.getAllByTestId("signal-watchlist-watch")).toHaveLength(3);
    expect(entry().textContent).toBe("Signal watchlist3");
    expect(saved().watches[2]).toMatchObject({ name: "CLI", topics: ["cli"], enabled: true });

    fireEvent.click(ui.getAllByTestId("signal-watchlist-watch-toggle")[2]);
    expect(entry().textContent).toBe("Signal watchlist2");
    expect(saved().watches[2].enabled).toBe(false);
    for (let left = 3; left > 0; left--) {
      fireEvent.click(ui.getAllByTestId("signal-watchlist-watch-delete")[0]);
    }
    expect(ui.getByTestId("signal-watchlist-watches-empty")).toBeTruthy();
    expect(entry().textContent).toBe("Signal watchlist");
    expect(saved().watches).toEqual([]);
  });

  it("opens the project of an alert in the drawer", async () => {
    const dialog = await openDialog();
    const link = within(dialog)
      .getAllByTestId("signal-watchlist-alert-repo")
      .find((el) => el.textContent === "acme/one")!;
    fireEvent.click(link);
    expect(screen.queryByTestId("signal-watchlist-dialog")).toBeNull();
    const drawer = await screen.findByRole("dialog");
    expect(drawer.textContent).toContain("acme/one");
  });

  it.each(["desktop", "android", "ios"])("offers the notification switch according to native platform (%s)", async (platform) => {
    Object.assign(window, {
      __TAURI_INTERNALS__: { transformCallback: () => 0, invoke },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    });
    if (platform !== "desktop") document.documentElement.dataset.platform = platform;
    const dialog = await openDialog();
    if (platform === "ios") {
      expect(within(dialog).queryByTestId("signal-watchlist-notify")).toBeNull();
      return;
    }
    const box = within(dialog).getByTestId("signal-watchlist-notify") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    expect(saved().notifyDesktop).toBe(true);
    fireEvent.click(box);
    expect(saved().notifyDesktop).toBe(false);
  });

  it("links the macOS authorization guidance to the watchlist switch", async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh", maxTouchPoints: 0 });
    invoke.mockResolvedValue({ status: "permission-denied" });
    const dialog = await openDialog();
    const box = within(dialog).getByTestId("signal-watchlist-notify");
    const description = () => document.getElementById(box.getAttribute("aria-describedby")!)?.textContent;
    expect(description()).toContain("Manage notification permission");
    fireEvent.click(box);
    await waitFor(() => expect(description()).toContain("System Settings → Notifications"));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "desktop_notify_signals")).toEqual([
      ["desktop_notify_signals", { title: "", body: "", checkPermission: true }],
    ]);
    fireEvent.click(box);
    expect(description()).toContain("Manage notification permission");
  });
});
