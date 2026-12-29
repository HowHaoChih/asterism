// @vitest-environment happy-dom
/**
 * The "GitHub account two-way sync" UI: the three switches, the Star Lists button,
 * the offline queue status, the follow-sync badge and the guarded unstar action.
 */
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig, AsterismState, GithubListsSyncResult, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { createTranslator, ensureLocaleLoaded, t } from "../src/i18n";
import type { FollowSyncState } from "../src/store/githubFollowSync";
import { GistAutoSyncControl } from "../src/views/settings/GistAutoSyncControl";
import { GitHubSection } from "../src/views/settings/GitHubSection";
import { PeopleView } from "../src/views/PeopleView";
import { LibraryRepoCard } from "../src/views/library/LibraryRepoCard";
import type { LibraryEntry } from "../src/views/library/model";

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
});
afterEach(cleanup);

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...createDemoState().config, mode: "live", ...overrides };
}

function baseState(config: Partial<AppConfig> = {}): AsterismState {
  return { ...createDemoState(), config: baseConfig(config) };
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

/** A successful Star Lists sync that reports three lists changed. */
function listsResult(overrides: Partial<GithubListsSyncResult> = {}): GithubListsSyncResult {
  return {
    ok: true,
    partial: false,
    cancelled: false,
    mergedCollections: [],
    plan: {
      mergedCollections: [],
      listsToCreateOnGithub: [],
      repoListAssignmentsToPush: [],
      summary: { importedLists: 1, createdRemoteLists: 2, updatedRepos: 3, totalLists: 6 },
      warnings: [],
    },
    summary: { importedLists: 1, createdRemoteLists: 2, updatedRepos: 3, totalLists: 6 },
    warnings: [],
    ...overrides,
  } as GithubListsSyncResult;
}

function renderGitHub(
  overrides: Partial<Parameters<typeof GitHubSection>[0]> = {},
  locale: SupportedLocale = "en",
) {
  const onUpdateConfig = vi.fn();
  const props = {
    tr: createTranslator(locale),
    locale,
    state: baseState(),
    githubToken: "",
    localBridge: {
      available: false,
      hasGithubToken: false,
      followConfig: null,
    } as Parameters<typeof GitHubSection>[0]["localBridge"],
    onUpdateConfig,
    onSetGithubToken: async () => {},
    onVerifyGitHub: async () => ({ login: null, remaining: null, limit: null }),
    onSync: () => {},
    ...overrides,
  };
  const view = render(<GitHubSection {...props} />);
  return { ...view, props, onUpdateConfig };
}

describe("GitHub account two-way sync switches", () => {
  it("shows the keep, follow and lists switches", () => {
    const view = renderGitHub();
    expect(view.getByTestId("github-star-sync-switch")).toBeTruthy();
    expect(view.getByTestId("github-follow-sync-switch")).toBeTruthy();
    expect(view.getByTestId("github-lists-sync-switch")).toBeTruthy();
  });

  it("turns the follow sync off", async () => {
    const view = renderGitHub();
    const toggle = view.getByTestId("github-follow-sync-switch") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(view.onUpdateConfig).toHaveBeenCalledTimes(1);
    const updater = view.onUpdateConfig.mock.calls[0][0] as (c: AppConfig) => AppConfig;
    expect(updater(baseConfig()).syncFollowToGithub).toBe(false);
  });

  it("keeps the lists sync off by default and can be turned on", async () => {
    const view = renderGitHub();
    const toggle = view.getByTestId("github-lists-sync-switch") as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await act(async () => {
      fireEvent.click(toggle);
    });
    const updater = view.onUpdateConfig.mock.calls[0][0] as (c: AppConfig) => AppConfig;
    expect(updater(baseConfig()).syncListsToGithub).toBe(true);
  });

  it("runs the Star Lists sync and reports what changed", async () => {
    const onSyncStarLists = vi.fn(async () => listsResult());
    const view = renderGitHub({
      state: baseState({ syncListsToGithub: true }),
      onSyncStarLists,
    });
    await click(view.getByTestId("github-lists-sync-now"));
    expect(onSyncStarLists).toHaveBeenCalledTimes(1);
    expect(view.getByTestId("github-lists-sync-result").textContent).toContain(
      t("en", "settings.github.listsSyncScope", {
        imported: 1,
        created: 2,
        updated: 3,
      }),
    );
  });

  it("explains a missing token scope instead of failing silently", async () => {
    const onSyncStarLists = vi.fn(async () =>
      listsResult({
        ok: false,
        error: { code: "missing_scope", message: "no scope" },
      }),
    );
    const view = renderGitHub({
      state: baseState({ syncListsToGithub: true }),
      onSyncStarLists,
    });
    await click(view.getByTestId("github-lists-sync-now"));
    expect(view.getByTestId("github-lists-sync-result").textContent).toBe(
      t("en", "settings.github.listsSyncMissingScope"),
    );
  });

  it("shows the queue status only when something is waiting", async () => {
    const quiet = renderGitHub({ pendingSyncCount: { pending: 0, deadLetter: 0, total: 0 } });
    expect(quiet.queryByTestId("github-sync-queue-status")).toBeNull();
    cleanup();

    const onDrain = vi.fn(async () => null);
    const busy = renderGitHub({
      pendingSyncCount: { pending: 2, deadLetter: 1, total: 3 },
      onDrainSyncQueue: onDrain,
    });
    expect(busy.getByTestId("github-sync-queue-status").textContent).toContain(
      t("en", "settings.github.queuePending", { pending: 2, failed: 1 }),
    );
    await click(busy.getByTestId("github-sync-queue-retry"));
    expect(onDrain).toHaveBeenCalledTimes(1);
  });

  it("announces queue changes and keeps focus through replacing and clearing the retry controls", async () => {
    const onRetryFailed = vi.fn(async () => undefined);
    const view = renderGitHub({
      pendingSyncCount: { pending: 0, deadLetter: 1, total: 1 },
      onRetryDeadLetterSyncOps: onRetryFailed,
      onDrainSyncQueue: async () => undefined,
    });
    const status = within(view.getByTestId("github-sync-queue-status")).getByRole("status");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    const failed = view.getByTestId("github-sync-queue-retry-failed");
    failed.focus();
    await click(failed);
    view.rerender(<GitHubSection {...view.props} drainingSyncQueue />);
    expect(document.activeElement).toBe(failed);
    expect(failed.getAttribute("aria-disabled")).toBe("true");
    await click(failed);
    expect(onRetryFailed).toHaveBeenCalledTimes(1);

    view.rerender(<GitHubSection {...view.props} pendingSyncCount={{ pending: 1, deadLetter: 0, total: 1 }} />);
    expect(within(view.getByTestId("github-sync-queue-status")).getByRole("status")).toBe(status);
    expect(status.textContent).toBe(t("en", "settings.github.queuePending", { pending: 1, failed: 0 }));
    expect(document.activeElement).toBe(view.getByTestId("github-sync-queue-retry"));

    view.rerender(<GitHubSection {...view.props} pendingSyncCount={{ pending: 0, deadLetter: 0, total: 0 }} />);
    expect(document.activeElement).toBe(view.getByTestId("github-stars-sync-now"));
    expect(status.textContent).toBe(t("en", "settings.github.queuePending", { pending: 0, failed: 0 }));
  });

  it("leaves focus where the user moved it during a retry", () => {
    const view = renderGitHub({
      pendingSyncCount: { pending: 0, deadLetter: 1, total: 1 },
      onRetryDeadLetterSyncOps: async () => undefined,
      onDrainSyncQueue: async () => undefined,
    });
    view.getByTestId("github-sync-queue-retry-failed").focus();
    const switchControl = view.getByTestId("github-star-sync-switch");
    switchControl.focus();
    view.rerender(<GitHubSection {...view.props} pendingSyncCount={{ pending: 1, deadLetter: 0, total: 1 }} />);
    expect(document.activeElement).toBe(switchControl);
  });

  it.each(LOCALES)("translates the group copy (%s)", (locale) => {
    const view = renderGitHub({}, locale);
    expect(view.getByTestId("github-account-sync-group").textContent).toContain(
      t(locale, "settings.github.syncGroup.title"),
    );
    expect(t(locale, "settings.github.keepAgain", { repo: "fixture/repo" })).toContain("fixture/repo");
    expect(t(locale, "settings.github.keepAgainAction")).toBeTruthy();
  });
});

describe("private Gist Auto-sync control", () => {
  function renderGist(
    overrides: Partial<Parameters<typeof GistAutoSyncControl>[0]> = {},
    locale: SupportedLocale = "en",
  ) {
    const onUpdateConfig = vi.fn();
    const props: Parameters<typeof GistAutoSyncControl>[0] = {
      tr: createTranslator(locale),
      locale,
      config: baseConfig(),
      hasAuth: true,
      onOpenGithubSettings: vi.fn(),
      onUpdateConfig,
      ...overrides,
    };
    const view = render(<GistAutoSyncControl {...props} />);
    return { ...view, props, onUpdateConfig };
  }

  it("is disabled until a gist id is configured", () => {
    const view = renderGist();
    const toggle = view.getByTestId("gist-auto-sync-switch") as HTMLInputElement;
    expect(toggle.disabled).toBe(true);
    expect(view.getByText(t("en", "settings.gist.autoSyncNeedsGist"))).toBeTruthy();
  });

  it("requires a verified write to the linked Gist", () => {
    const view = renderGist({ config: baseConfig({ gistSync: { gistId: "abc123def456" } }) });
    expect((view.getByTestId("gist-auto-sync-switch") as HTMLInputElement).disabled).toBe(true);
    expect(view.getByText(t("en", "settings.gist.autoVerifyWrite"))).toBeTruthy();
  });

  it("can be turned on after writing to the linked Gist", async () => {
    const view = renderGist({
      config: baseConfig({ gistSync: { gistId: "abc123def456", lastDirection: "push" } }),
    });
    const toggle = view.getByTestId("gist-auto-sync-switch") as HTMLInputElement;
    expect(toggle.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(toggle);
    });
    const updater = view.onUpdateConfig.mock.calls[0][0] as (c: AppConfig) => AppConfig;
    expect(updater(view.props.config)).toMatchObject({ autoGistSync: true, gistSync: { writeVerified: true } });
  });
});

describe("People view follow sync", () => {
  function renderPeople(
    overrides: Partial<Parameters<typeof PeopleView>[0]> = {},
    locale: SupportedLocale = "en",
  ) {
    const base = createDemoState();
    const state: AsterismState = {
      ...base,
      config: {
        ...base.config,
        mode: "live",
        tastemakers: [{ login: "karpathy", note: "", weight: 1 }],
      },
    };
    const props = {
      slice: {
        mode: "live" as const,
        me: "me",
        tastemakers: state.config.tastemakers,
        excludedPeople: {},
        excludeCuratedLists: true,
        events: [],
        decisions: {},
        repos: {},
        suggestions: [],
        tasteMemory: state.tasteMemory,
        showColdStart: false,
        githubLogin: "me",
      },
      locale,
      affinities: [],
      reflecting: false,
      onAddTastemaker: () => true,
      onRemoveTastemaker: () => {},
      onUpdateWeight: () => {},
      onDismissSuggestion: () => {},
      onRestoreExcluded: () => {},
      onRefreshTasteMemory: () => {},
      onTogglePreference: () => {},
      onAddPreference: () => {},
      onRemovePreference: () => {},
      ...overrides,
    };
    const view = render(<PeopleView {...props} />);
    return { ...view, props };
  }

  it("shows a retry badge for a failed follow sync", async () => {
    const onRetryFollowSync = vi.fn();
    const followSyncStatus: FollowSyncState = {
      karpathy: {
        login: "karpathy",
        action: "follow",
        status: "failed",
        code: "network_error",
        updatedAt: new Date().toISOString(),
      },
    };
    const view = renderPeople({ followSyncStatus, onRetryFollowSync });
    const badge = view.getByTestId("people-follow-sync-karpathy");
    expect(badge.textContent).toContain(t("en", "people.followSync.retry"));
    await click(badge);
    expect(onRetryFollowSync).toHaveBeenCalledWith("karpathy");
  });

  it("shows a spinner while the follow sync runs", () => {
    const followSyncStatus: FollowSyncState = {
      karpathy: {
        login: "karpathy",
        action: "follow",
        status: "syncing",
        updatedAt: new Date().toISOString(),
      },
    };
    const view = renderPeople({ followSyncStatus });
    expect(view.getByTestId("people-follow-sync-karpathy")).toBeTruthy();
  });

  it("syncs every tracked person to GitHub and reports the result", async () => {
    const onSyncAllFollowingToGithub = vi.fn(async () => ({
      ok: true,
      total: 1,
      synced: ["karpathy"],
      alreadyFollowing: [],
      failed: [],
      remaining: [],
      stopped: null,
    }));
    const view = renderPeople({ onSyncAllFollowingToGithub });
    await click(view.getByTestId("people-sync-following"));
    expect(onSyncAllFollowingToGithub).toHaveBeenCalledTimes(1);
    expect(view.getByTestId("people-sync-following-result").textContent).toContain(
      t("en", "people.syncFollowingDone", { synced: 1, remaining: 0 }),
    );
  });
});

describe("library unstar action", () => {
  function renderCard(overrides: Partial<Parameters<typeof LibraryRepoCard>[0]> = {}) {
    const entry = {
      fullName: "owner/repo",
      description: "A repo",
      language: "TypeScript",
      stars: 10,
      topics: [],
      pushedAt: "2026-12-01T00:00:00.000Z",
      archived: false,
      note: "",
      tags: [],
      lists: [],
      curators: [],
      kept: false,
      starred: true,
      star: {
        fullName: "owner/repo",
        description: "A repo",
        language: "TypeScript",
        stars: 10,
        topics: [],
        pushedAt: "2026-12-01T00:00:00.000Z",
        archived: false,
        htmlUrl: "https://github.com/owner/repo",
        note: "",
        tags: [],
        collections: [],
        curators: [],
        usageStatus: "inbox",
        fromAsterismKeep: false,
        fromGithubStar: true,
      },
    } as unknown as LibraryEntry;
    const props = {
      tr: createTranslator("en"),
      entry,
      repo: undefined,
      collections: [],
      selected: false,
      onToggleSelected: () => {},
      onOpen: () => {},
      onUpdateNote: () => {},
      onRemove: () => {},
      ...overrides,
    };
    const view = render(<ul><LibraryRepoCard {...props} /></ul>);
    return { ...view, props };
  }

  it("asks before it removes the GitHub star", async () => {
    const onUnstarFromGithub = vi.fn();
    const view = renderCard({ onUnstarFromGithub });
    await click(view.getByRole("button", { name: t("en", "library.row.more", { repo: "owner/repo" }) }));
    await click(view.getByTestId("library-unstar-github-owner/repo"));
    // The confirmation is shown, and nothing was removed yet.
    expect(view.getByTestId("library-unstar-github-confirm")).toBeTruthy();
    expect(onUnstarFromGithub).not.toHaveBeenCalled();

    const confirm = view.getByTestId("library-unstar-github-confirm");
    const buttons = Array.from(confirm.querySelectorAll("button"));
    const yes = buttons.find((b) =>
      b.textContent?.includes(t("en", "library.unstarGithubConfirmAction")),
    );
    expect(yes).toBeTruthy();
    await click(yes as HTMLButtonElement);
    expect(onUnstarFromGithub).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the confirmation is cancelled", async () => {
    const onUnstarFromGithub = vi.fn();
    const view = renderCard({ onUnstarFromGithub });
    await click(view.getByRole("button", { name: t("en", "library.row.more", { repo: "owner/repo" }) }));
    await click(view.getByTestId("library-unstar-github-owner/repo"));
    const confirm = view.getByTestId("library-unstar-github-confirm");
    const buttons = Array.from(confirm.querySelectorAll("button"));
    const cancel = buttons.find((b) =>
      b.textContent?.includes(t("en", "library.unstarGithubCancel")),
    );
    await click(cancel as HTMLButtonElement);
    expect(onUnstarFromGithub).not.toHaveBeenCalled();
  });
});
