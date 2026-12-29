// @vitest-environment happy-dom
/** Settings: the private gist card and the GitHub star sync switch. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppConfig, AsterismState, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { registerGistStudioOpener } from "../src/components/gistOnboarding";
import { createTranslator, ensureLocaleLoaded, t } from "../src/i18n";
import { isSyncKeepToGithubEnabled } from "../src/store/githubStarSync";
import type { GistSyncActionResult } from "../src/store/useStarManager";
import { GIST_ERROR_KEYS, GistSyncSection } from "../src/views/settings/GistSyncSection";
import { GitHubSection } from "../src/views/settings/GitHubSection";
import { SettingsView, type SettingsViewProps } from "../src/views/SettingsView";

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const GIST_ID = "abc123def456";

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
});
afterEach(cleanup);

function baseConfig(gistSync?: AppConfig["gistSync"]): AppConfig {
  return { ...createDemoState().config, ...(gistSync ? { gistSync } : {}) };
}

function renderGist(
  overrides: Partial<Parameters<typeof GistSyncSection>[0]> = {},
  locale: SupportedLocale = "en",
) {
  const onPush = vi.fn<() => Promise<GistSyncActionResult>>(async () => ({
    ok: true,
    direction: "push",
    gistId: GIST_ID,
    syncedAt: "2026-12-22T00:00:00.000Z",
    url: "https://gist.github.com/me/abc123def456",
  }));
  const onPull = vi.fn<(id?: string) => Promise<GistSyncActionResult>>(async () => ({
    ok: true,
    direction: "pull",
    gistId: GIST_ID,
    syncedAt: "2026-12-22T00:00:00.000Z",
    diff: {
      addedDecisions: 2,
      updatedDecisions: 1,
      updatedNotes: 4,
      addedAnnotations: 1,
      mergedTags: 6,
      addedTastemakers: 7,
      addedCollections: 1,
      addedSmartLists: 1,
    },
  }));
  const props = {
    tr: createTranslator(locale),
    locale,
    config: baseConfig(),
    onPushGistSync: onPush,
    onPullGistSync: onPull,
    ...overrides,
  };
  const view = render(<GistSyncSection {...props} />);
  return { ...view, props, onPush, onPull };
}

const button = (view: ReturnType<typeof render>, id: string) =>
  view.getByTestId(id) as HTMLButtonElement;

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

const LINKED = baseConfig({ gistId: GIST_ID });

describe("GistSyncSection", () => {
  it.each(LOCALES)("starts setting up in the sync dialog, and offers nothing else (%s)", (locale) => {
    const open = vi.fn();
    const unregister = registerGistStudioOpener(open);
    const view = renderGist({}, locale);
    expect(view.getByTestId("gist-not-set-up").textContent).toContain(t(locale, "settings.gist.notSetUp"));
    expect(view.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(view.getByTestId("gist-set-up"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(view.onPush).not.toHaveBeenCalled();
    unregister();
  });

  it("pushes to the linked gist", async () => {
    const view = renderGist({ config: LINKED });
    await click(button(view, "gist-push"));
    expect(view.onPush).toHaveBeenCalledTimes(1);
    const outcome = view.getByTestId("gist-outcome");
    expect(outcome.textContent).toContain(t("en", "settings.gist.pushed"));
    expect(outcome.querySelector("a")?.getAttribute("href")).toBe(
      "https://gist.github.com/me/abc123def456",
    );
  });

  it("pulls the linked gist and reports what was merged; its id cannot be typed over", async () => {
    const view = renderGist({ config: LINKED });
    expect((view.getByTestId("gist-id-input") as HTMLInputElement).readOnly).toBe(true);
    await click(button(view, "gist-pull"));
    expect(view.onPull).toHaveBeenCalledWith(GIST_ID);
    const outcome = view.getByTestId("gist-outcome");
    expect(outcome.textContent).toContain(
      "Merged 3 decisions, 5 notes, 6 tag updates, 7 people and 2 lists.",
    );
    expect(outcome.querySelector("a")?.getAttribute("href")).toBe(
      `https://gist.github.com/${GIST_ID}`,
    );
  });

  it("shows the stored id and last sync, and follows an id created later", () => {
    const view = renderGist();
    const lastSyncedAt = "2026-12-22T00:00:00.000Z";
    view.rerender(
      <GistSyncSection
        {...view.props}
        config={baseConfig({ gistId: GIST_ID, lastSyncedAt, lastDirection: "pull" })}
      />,
    );
    expect((view.getByTestId("gist-id-input") as HTMLInputElement).value).toBe(GIST_ID);
    expect(view.getByTestId("gist-last-sync").textContent).toBe(
      t("en", "settings.gist.lastPull", { time: new Date(lastSyncedAt).toLocaleString("en") }),
    );
    expect(button(view, "gist-push").disabled).toBe(false);
  });

  it("disables both actions while a sync is running", () => {
    const view = renderGist({ config: LINKED, gistSyncing: "push" });
    expect(button(view, "gist-push").disabled).toBe(true);
    expect(button(view, "gist-pull").disabled).toBe(true);
    expect(button(view, "gist-push").textContent).toContain(t("en", "settings.gist.pushing"));
  });

  it.each(LOCALES)("translates every error code (%s)", async (locale) => {
    const seen = new Set<string>();
    for (const [code, key] of Object.entries(GIST_ERROR_KEYS)) {
      const view = renderGist(
        {
          config: LINKED,
          onPushGistSync: async () => ({
            ok: false,
            code: code as keyof typeof GIST_ERROR_KEYS,
            message: "raw english message",
          }),
        },
        locale,
      );
      await click(button(view, "gist-push"));
      const text = view.getByTestId("gist-outcome").textContent ?? "";
      expect(text).toBe(t(locale, key));
      expect(text).not.toContain("settings.gist");
      // A missing key would silently fall back to zh-TW.
      if (locale !== "zh-TW") expect(text).not.toBe(t("zh-TW", key));
      seen.add(text);
      cleanup();
    }
    expect(seen.size).toBe(17);
  });

  it("shows a generic message when the action throws", async () => {
    const view = renderGist({
      config: LINKED,
      onPushGistSync: async () => {
        throw new Error("boom");
      },
    });
    await click(button(view, "gist-push"));
    expect(view.getByTestId("gist-outcome").textContent).toBe(t("en", "settings.gist.error.unknown"));
    expect(button(view, "gist-push").disabled).toBe(false);
  });
});

describe("star sync switch", () => {
  it("is on by default and writes config.syncKeepToGithub", () => {
    let state: AsterismState = createDemoState();
    const onUpdateConfig = vi.fn((updater: (cfg: AppConfig) => AppConfig) => {
      state = { ...state, config: updater(state.config) };
    });
    const element = () => (
      <GitHubSection
        tr={createTranslator("en")}
        locale="en"
        state={state}
        githubToken=""
        localBridge={{
          checked: true,
          available: false,
          detectedEnvVars: [],
          ollamaModels: [],
          hasGithubToken: false,
          followConfig: null,
        }}
        onUpdateConfig={onUpdateConfig}
        onSetGithubToken={async () => {}}
        onVerifyGitHub={async () => ({ login: null, remaining: null, limit: null })}
        onSync={() => {}}
      />
    );
    const view = render(element());
    const toggle = view.getByTestId("github-star-sync-switch") as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    fireEvent.click(toggle);
    expect(isSyncKeepToGithubEnabled(state.config)).toBe(false);
    view.rerender(element());
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(isSyncKeepToGithubEnabled(state.config)).toBe(true);
  });
});

describe("SettingsView frame", () => {
  const props = (): SettingsViewProps => ({
    state: createDemoState(),
    locale: "en",
    githubToken: "",
    llmApiKey: "",
    llmEnabled: false,
    llmUsingLocalEnv: false,
    localBridge: {
      checked: true,
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    },
    onSetUiLanguage: () => {},
    onSetGithubToken: async () => {},
    onSetLlmApiKey: async () => {},
    onUpdateConfig: () => {},
    onVerifyGitHub: async () => ({ login: null, remaining: null, limit: null }),
    onTestLlm: async () => ({ ok: true, message: "" }),
    onSync: () => {},
    recoveryBackups: [],
    onExportRecoveryBackup: () => {},
    onDiscardRecoveryBackup: () => {},
    onImportJson: () => {},
    onApplyLocalFollowConfig: () => {},
    onApplyLocalLlmProfile: () => {},
    onRefreshLocalBridge: async () => {},
    onResetDemo: () => {},
    onNotify: () => {},
  });

  it("uses the shared page chrome", () => {
    const { container } = render(<SettingsView {...props()} />);
    expect(
      container.querySelector("header.page-chrome > .page-shell > .page-header-row > h1.heading-page"),
    ).toBeTruthy();
  });

  it("renders the gist card only when both callbacks are wired", () => {
    const without = render(<SettingsView {...props()} />);
    expect(without.queryByTestId("gist-set-up")).toBeNull();
    cleanup();
    const wired = render(
      <SettingsView
        {...props()}
        onPushGistSync={vi.fn()}
        onPullGistSync={vi.fn()}
        gistSyncing={null}
      />,
    );
    expect(wired.getByTestId("gist-set-up")).toBeTruthy();
  });
});
