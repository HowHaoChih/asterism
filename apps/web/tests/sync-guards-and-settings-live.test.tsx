// @vitest-environment happy-dom
/**
 * Remote writes obey their switch in Settings (Star Lists, GitHub Following), and the
 * connected Settings and Explore screens show real account data in full.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import type {
  AppConfig,
  AsterismState,
  GithubListsSyncResult,
  HttpPort,
  LlmClient,
  StoragePort,
  SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { createTranslator, ensureLocaleLoaded, t } from "../src/i18n";
import { executeSyncQueueItem } from "../src/store/offlineSyncQueue";
import { useStarManager } from "../src/store/useStarManager";
import { ExploreHeader } from "../src/views/explore/ExploreHeader";
import type { ExploreSubTab } from "../src/views/explore/types";
import { LibraryView } from "../src/views/LibraryView";
import { PeopleView } from "../src/views/PeopleView";
import { DataSection } from "../src/views/settings/DataSection";
import { GitHubSection } from "../src/views/settings/GitHubSection";
import { LlmSection } from "../src/views/settings/LlmSection";
import { useLibraryViewSlice, usePeopleViewSlice } from "../src/views/viewSlices";

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const noop = () => undefined;
const BRIDGE = {
  available: false,
  hasGithubToken: false,
  followConfig: null,
  detectedEnvVars: [],
  ollamaModels: [],
} as unknown as Parameters<typeof LlmSection>[0]["localBridge"];

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
});
afterEach(cleanup);

function liveState(config: Partial<AppConfig> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: {
      ...base.config,
      mode: "live",
      me: "me",
      tastemakers: [{ login: "karpathy", note: "", weight: 1 }],
      ...config,
    },
    starCollections: [
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/tool"] },
    ],
  } as AsterismState;
}

/** GitHub with no Star Lists yet, so a two-way sync wants to create one. */
function fakeGithub() {
  const bodies: string[] = [];
  const request = vi.fn(async (req: { body?: unknown }) => {
    const body = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? "");
    bodies.push(body);
    const data = body.includes("createUserList")
      ? { createUserList: { list: { id: "L1" } } }
      : { viewer: { lists: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } };
    return { status: 200, headers: {}, text: JSON.stringify({ data }) };
  });
  return {
    http: { request } as unknown as HttpPort,
    request,
    writes: () => bodies.filter((body) => body.includes("mutation")),
  };
}

function renderStore(config: Partial<AppConfig>) {
  const github = fakeGithub();
  const onTransientFailure = vi.fn();
  const signal = new AbortController().signal;
  const view = renderHook(() => {
    const [state, setState] = useState(() => liveState(config));
    const stateRef = useRef(state);
    stateRef.current = state;
    const manager = useStarManager({
      http: github.http,
      storage: { getCache: async () => null, setCache: async () => {} } as unknown as StoragePort,
      stateRef,
      setState,
      generationRef: useRef(0),
      githubToken: "token",
      hasInjectedGithubAuth: false,
      llmClient: { enabled: false } as unknown as LlmClient,
      captureListsWrite: () => ({ accountId: 1, token: "token", signal, grant: "test", session: "test", isCurrent: () => true, http: github.http }),
      onListsSyncDeferred: onTransientFailure,
    });
    return { state, setState, manager };
  });
  const sync = async (opts?: { mode?: "bidirectional" | "pull_only" }) => {
    let result!: GithubListsSyncResult;
    await act(async () => {
      result = await view.result.current.manager.syncGithubStarLists(opts);
    });
    return result;
  };
  return { ...github, view, sync, onTransientFailure };
}

describe("store: Star Lists writes obey the switch", () => {
  it.each([false, undefined])("sends nothing while the switch is %s", async (syncListsToGithub) => {
    const store = renderStore({ syncListsToGithub });
    const before = store.view.result.current.state;
    const result = await store.sync();
    expect(store.request).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, error: { code: "not_supported" } });
    expect(result.summary).toMatchObject({ createdRemoteLists: 0, updatedRepos: 0 });
    expect(result.mergedCollections).toBe(before.starCollections);
    expect(store.view.result.current.state).toBe(before);
    expect(store.view.result.current.manager.syncingStarLists).toBe(false);
    // A refusal is final: it must not be queued for a later retry.
    expect(store.onTransientFailure).not.toHaveBeenCalled();
  });

  it("does not let an explicit two-way mode pass the switch", async () => {
    const store = renderStore({ syncListsToGithub: false });
    await store.sync({ mode: "bidirectional" });
    expect(store.request).not.toHaveBeenCalled();
  });

  it("still allows an explicit read-only pull, without a write", async () => {
    const store = renderStore({ syncListsToGithub: false });
    const result = await store.sync({ mode: "pull_only" });
    expect(result.ok).toBe(true);
    expect(store.request).toHaveBeenCalled();
    expect(store.writes()).toEqual([]);
  });

  it("writes once the switch is on", async () => {
    const store = renderStore({ syncListsToGithub: true });
    await store.sync();
    expect(store.writes().some((body) => body.includes("createUserList"))).toBe(true);
  });

  it("reads the switch at the time of the call", async () => {
    const store = renderStore({ syncListsToGithub: true });
    act(() =>
      store.view.result.current.setState((s) => ({
        ...s,
        config: { ...s.config, syncListsToGithub: false },
      })),
    );
    await store.sync();
    expect(store.request).not.toHaveBeenCalled();
  });

  it("does not let the offline queue pass the switch or retry forever", async () => {
    const store = renderStore({ syncListsToGithub: false });
    const outcome = await executeSyncQueueItem(
      { kind: "sync_lists", target: "global" } as Parameters<typeof executeSyncQueueItem>[0],
      {
        http: store.http,
        token: "token",
        hasEnvToken: false,
        runListsSync: async () => {
          const res = await store.sync();
          return { ok: res.ok, error: res.error?.code };
        },
      },
    );
    expect(outcome).toMatchObject({ ok: false, retryable: false });
    expect(store.request).not.toHaveBeenCalled();
  });
});

describe("Settings: the Star Lists button obeys the switch", () => {
  function renderGitHub(config: Partial<AppConfig>, locale: SupportedLocale = "en", syncing = false) {
    const onSyncStarLists = vi.fn(async () => ({ ok: false }) as GithubListsSyncResult);
    render(
      <GitHubSection
        tr={createTranslator(locale)}
        locale={locale}
        state={liveState(config)}
        githubToken="token"
        localBridge={BRIDGE}
        onUpdateConfig={noop}
        onSetGithubToken={async () => {}}
        onVerifyGitHub={async () => ({ login: null, remaining: null, limit: null })}
        onSync={noop}
        onSyncStarLists={onSyncStarLists}
        syncingStarLists={syncing}
      />,
    );
    return { button: screen.getByTestId<HTMLButtonElement>("github-lists-sync-now"), onSyncStarLists };
  }

  it.each(LOCALES)("is disabled and says why while the switch is off (%s)", async (locale) => {
    const { button, onSyncStarLists } = renderGitHub({ syncListsToGithub: false }, locale);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.title).toContain(t(locale, "settings.github.listsSyncLabel"));
    expect(button.title).toContain(t(locale, "settings.desktop.shortcutOff"));
    // Readable without hovering, and tied to the button.
    const reason = document.getElementById(button.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe(t(locale, "settings.desktop.shortcutOff"));
    await act(async () => {
      fireEvent.click(button);
    });
    expect(onSyncStarLists).not.toHaveBeenCalled();
  });

  it("is disabled when the setting was never chosen", () => {
    expect(renderGitHub({ syncListsToGithub: undefined }).button.disabled).toBe(true);
  });

  it("is enabled, without the hint, while the switch is on", () => {
    const { button } = renderGitHub({ syncListsToGithub: true });
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("false");
    expect(button.title).toBe("");
    expect(document.getElementById("settings-github-lists-sync-off")).toBeNull();
  });

  it("stays disabled while a sync runs", () => {
    expect(renderGitHub({ syncListsToGithub: true }, "en", true).button.disabled).toBe(true);
  });
});

describe("Library: the Star Lists button obeys the switch", () => {
  function Library({
    config,
    locale = "en",
    onSync = noop,
    syncing = false,
  }: {
    config: Partial<AppConfig>;
    locale?: SupportedLocale;
    onSync?: () => void;
    syncing?: boolean;
  }) {
    // Through the real slice, as in the app.
    const [state, setState] = useState(() => liveState(config));
    const turnOn = () =>
      setState((s) => ({ ...s, config: { ...s.config, syncListsToGithub: true } }));
    return (
      <>
        <button data-testid="turn-on" onClick={turnOn} />
        <LibraryView
          slice={useLibraryViewSlice(state)}
          locale={locale}
          activeSummaries={{}}
          activeBriefs={{}}
          onUndoDecision={noop}
          onUpdateNote={noop}
          onOpenDrawer={noop}
          onSyncGithubLists={onSync}
          syncingGithubLists={syncing}
        />
      </>
    );
  }
  const button = () => screen.getByTestId<HTMLButtonElement>("library-sync-github-lists");

  it.each(LOCALES)("is disabled and says why while the switch is off (%s)", (locale) => {
    const onSync = vi.fn();
    render(<Library config={{ syncListsToGithub: false }} locale={locale} onSync={onSync} />);
    expect(button().disabled).toBe(true);
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().title).toContain(t(locale, "settings.github.listsSyncLabel"));
    expect(button().title).toContain(t(locale, "settings.desktop.shortcutOff"));
    fireEvent.click(button());
    expect(onSync).not.toHaveBeenCalled();
  });

  it("works as soon as the switch is turned on", () => {
    const onSync = vi.fn();
    render(<Library config={{}} onSync={onSync} />);
    expect(button().disabled).toBe(true);
    fireEvent.click(screen.getByTestId("turn-on"));
    expect(button().disabled).toBe(false);
    expect(button().title).toBe(t("en", "library.lists.sync"));
    fireEvent.click(button());
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  it("stays disabled while a sync runs", () => {
    render(<Library config={{ syncListsToGithub: true }} syncing />);
    expect(button().disabled).toBe(true);
  });
});

describe("People: the Following button obeys the switch", () => {
  function People({
    config,
    locale = "en",
    onSync,
  }: {
    config: Partial<AppConfig>;
    locale?: SupportedLocale;
    onSync: Parameters<typeof PeopleView>[0]["onSyncAllFollowingToGithub"];
  }) {
    // Through the real slice, as in the app.
    const [state] = useState(() => liveState(config));
    return (
      <PeopleView
        slice={usePeopleViewSlice(state)}
        locale={locale}
        affinities={[]}
        reflecting={false}
        onAddTastemaker={() => true}
        onRemoveTastemaker={noop}
        onUpdateWeight={noop}
        onDismissSuggestion={noop}
        onRestoreExcluded={noop}
        onRefreshTasteMemory={noop}
        onTogglePreference={noop}
        onAddPreference={noop}
        onRemovePreference={noop}
        onSyncAllFollowingToGithub={onSync}
      />
    );
  }
  const syncAll = () =>
    vi.fn(async () => ({
      ok: true,
      total: 1,
      synced: ["karpathy"],
      alreadyFollowing: [],
      remaining: [],
      stopped: null,
    }));
  const button = () => screen.getByTestId<HTMLButtonElement>("people-sync-following");

  it.each(LOCALES)("is disabled and says why while the switch is off (%s)", async (locale) => {
    const onSync = syncAll();
    render(<People config={{ syncFollowToGithub: false }} locale={locale} onSync={onSync} />);
    expect(button().disabled).toBe(true);
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().title).toContain(t(locale, "settings.github.followSyncLabel"));
    expect(button().title).toContain(t(locale, "settings.desktop.shortcutOff"));
    // Readable without hovering, and tied to the button.
    const reason = document.getElementById(button().getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe(button().title);
    await act(async () => {
      fireEvent.click(button());
    });
    expect(onSync).not.toHaveBeenCalled();
  });

  it.each([true, undefined])("works while the switch is %s", async (syncFollowToGithub) => {
    const onSync = syncAll();
    render(<People config={{ syncFollowToGithub }} onSync={onSync} />);
    expect(button().disabled).toBe(false);
    expect(button().title).toBe("");
    expect(document.getElementById("people-sync-following-off")).toBeNull();
    await act(async () => {
      fireEvent.click(button());
    });
    expect(onSync).toHaveBeenCalledTimes(1);
  });
});

describe("connected Settings at 768px and 390px", () => {
  const MODEL = "MiniMax-M3.1-highspeed-preview";
  const BASE_URL = "https://api.minimaxi.com/v1";

  function renderLlm() {
    const { config } = liveState();
    render(
      <LlmSection
        tr={createTranslator("en")}
        locale="en"
        config={{ ...config, llm: { ...config.llm, model: MODEL, baseUrl: BASE_URL } }}
        llmApiKey="key"
        llmEnabled
        llmUsingLocalEnv={false}
        localBridge={BRIDGE}
        activeProtocol="openai-chat"
        preferManualKey
        llmStatus={null}
        onSetLlmStatus={noop}
        onSetPreferManualKey={noop}
        onSetLlmApiKey={async () => {}}
        onUpdateConfig={noop}
        onTestLlm={async () => ({ ok: true, message: "" })}
      />,
    );
  }

  it("gives the base URL the full row and its text as title", () => {
    renderLlm();
    const input = document.querySelector<HTMLInputElement>("#settings-llm-base-url")!;
    expect(input.value).toBe(BASE_URL);
    expect(input.title).toBe(BASE_URL);
    expect(input.className).toContain("sm:col-span-2");
    expect(document.querySelector('label[for="settings-llm-base-url"]')?.className).toContain(
      "sm:col-span-2",
    );
  });

  it("gives the model id the full row and its text as title", () => {
    renderLlm();
    const input = document.querySelector<HTMLInputElement>("#settings-llm-model")!;
    expect(input.title).toBe(MODEL);
    expect(input.className).toContain("sm:col-span-2");
  });

  it("shows the whole model id in the summary, with the badge below it on a phone", () => {
    renderLlm();
    const model = screen.getByTestId("llm-summary-model");
    expect(model.textContent).toBe(MODEL);
    expect(model.title).toBe(MODEL);
    expect(model.className).not.toContain("truncate");
    const row = screen.getByTestId("llm-source-badge").parentElement!;
    expect(row.contains(model)).toBe(true);
    expect(row.className).toContain("flex-col");
    expect(row.className).toContain("sm:flex-row");
  });

  it.each(LOCALES)("never squeezes the backup label (%s)", (locale) => {
    render(
      <DataSection
        tr={createTranslator(locale)}
        state={liveState()}
        recoveryBackups={[]}
        onExportRecoveryBackup={noop}
        onDiscardRecoveryBackup={noop}
        onImportJson={noop}
        onResetDemo={noop}
        onNotify={noop}
      />,
    );
    const label = t(locale, "settings.data.backupLabel");
    expect(screen.getByTitle(label).textContent).toBe(label);
    expect(screen.getByTestId("settings-data-backup").className).toContain("minmax(max-content,1fr)");
  });
});

describe("Explore header: a way out of an empty tab", () => {
  type Counts = Parameters<typeof ExploreHeader>[0]["tabCounts"];
  function Header({ counts, start = "consensus" }: { counts: Counts; start?: ExploreSubTab }) {
    const [subTab, setSubTab] = useState<ExploreSubTab>(start);
    return (
      <ExploreHeader
        locale="en"
        subTab={subTab}
        onSelectSubTab={setSubTab}
        tabCounts={counts}
        summaryAction={{
          missingSummaryRepos: [],
          summarizing: { active: false, done: 0, total: 0 },
          llmEnabled: false,
          onSummarizeVisible: noop,
        }}
      />
    );
  }
  const jump = () => screen.queryByTestId("explore-empty-tab-jump");

  it("jumps to the tab that has something and moves the focus there", () => {
    render(<Header counts={{ consensus: 0, gems: 0, forYou: 24, trending: 0 }} />);
    expect(jump()?.textContent).toBe("For You · 24");
    fireEvent.click(jump()!);
    const active = screen.getByRole("tab", { selected: true });
    expect(active.textContent).toContain("For You");
    expect(document.activeElement).toBe(active);
    expect(jump()).toBeNull();
  });

  it("stays away when the tab has rows, or when every tab is empty", () => {
    const view = render(<Header counts={{ consensus: 3, gems: 24, forYou: 24, trending: 0 }} />);
    expect(jump()).toBeNull();
    view.unmount();
    render(<Header counts={{ consensus: 0, gems: 0, forYou: null, trending: 0 }} />);
    expect(jump()).toBeNull();
  });

  it("does not call a tab empty before it was counted", () => {
    render(<Header start="for_you" counts={{ consensus: 0, gems: 24, forYou: null, trending: 0 }} />);
    expect(jump()).toBeNull();
  });

  it("leaves a finished list to the empty state, which offers the next one itself", () => {
    const view = render(<Header counts={{ consensus: 1, gems: 24, forYou: 0, trending: 0 }} />);
    view.rerender(<Header counts={{ consensus: 0, gems: 24, forYou: 0, trending: 0 }} />);
    expect(jump()).toBeNull();
  });
});
