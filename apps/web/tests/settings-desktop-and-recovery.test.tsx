// @vitest-environment happy-dom
/** Settings: the desktop-only section, undoing an import, and retrying failed queued writes. */
import { useState } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import type { DesktopRuntimeInfo } from "../src/adapters/tauri";
import { SafetyConfirmDialog } from "../src/components/SafetyConfirmDialog";
import { ensureLocaleLoaded, t } from "../src/i18n";
import { MESSAGES } from "../src/i18n/messages";
import { resolveSafetyConfirm } from "../src/store/safetyDialog";
import { resetDraftCache } from "../src/views/settings/drafts";
import { SettingsView, type SettingsViewProps } from "../src/views/SettingsView";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const ERRORS = {
  shortcut_invalid: "settings.desktop.error.invalid",
  shortcut_reserved: "settings.desktop.error.reserved",
  shortcut_in_use: "settings.desktop.error.inUse",
  shortcut_unavailable: "settings.desktop.error.unavailable",
  shortcut_failed: "settings.desktop.error.failed",
} as const;

const INFO: DesktopRuntimeInfo = {
  appVersion: "0.1.0",
  platform: "windows",
  arch: "x86_64",
  dataDirDisplay: "~\\AppData\\Roaming\\dev.asterism.desktop",
  trayAvailable: true,
  globalShortcut: null,
};

/** Native commands by name; an Error stands for a rejected command. */
let native: Record<string, unknown>;
let config: AppConfig;
let updateConfig: SettingsViewProps["onUpdateConfig"];

beforeAll(async () => {
  await Promise.all(LOCALES.map(ensureLocaleLoaded));
});
beforeEach(() => {
  resetDraftCache();
  native = { desktop_runtime_info: INFO, desktop_open_data_dir: "C:\\Users\\someone\\data" };
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    const answer = native[cmd];
    // Rust commands reject with a plain string.
    if (answer instanceof Error) throw answer.message;
    return answer;
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  act(() => resolveSafetyConfirm(false));
  cleanup();
  vi.restoreAllMocks();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

function Harness({ shortcut, ...props }: Partial<SettingsViewProps> & { shortcut?: string | null }) {
  const [state, setState] = useState(() => {
    const demo = createDemoState();
    return { ...demo, config: { ...demo.config, desktopGlobalShortcut: shortcut } };
  });
  config = state.config;
  updateConfig = (update) => setState((s) => ({ ...s, config: update(s.config) }) as typeof s);
  const noop = () => {};
  const locale = props.locale ?? "en";
  return (
    <>
      <SettingsView
        state={state}
        locale={locale}
        githubToken=""
        llmApiKey=""
        llmEnabled={false}
        llmUsingLocalEnv={false}
        localBridge={{
          checked: true,
          available: false,
          detectedEnvVars: [],
          ollamaModels: [],
          hasGithubToken: false,
          followConfig: null,
        }}
        onSetUiLanguage={noop}
        onSetGithubToken={async () => {}}
        onSetLlmApiKey={async () => {}}
        onUpdateConfig={updateConfig}
        onVerifyGitHub={async () => ({ login: null, remaining: null, limit: null })}
        onTestLlm={async () => ({ ok: true, message: "" })}
        onSync={noop}
        recoveryBackups={[]}
        onExportRecoveryBackup={noop}
        onDiscardRecoveryBackup={noop}
        onImportJson={noop}
        onApplyLocalFollowConfig={noop}
        onApplyLocalLlmProfile={noop}
        onRefreshLocalBridge={async () => {}}
        onResetDemo={noop}
        onNotify={noop}
        {...props}
      />
      <SafetyConfirmDialog locale={locale} />
    </>
  );
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));

async function renderDesktop(props: Parameters<typeof Harness>[0] = {}) {
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  const view = render(<Harness {...props} />);
  await settle();
  return view;
}

async function click(el: HTMLElement) {
  fireEvent.click(el);
  await settle();
}

const shortcutCalls = () =>
  invoke.mock.calls.filter(([cmd]) => cmd === "desktop_set_global_shortcut").map(([, args]) => args);

describe("desktop section", () => {
  it("does not exist on the web", async () => {
    const view = render(<Harness />);
    await settle();
    expect(view.queryByTestId("settings-nav-desktop")).toBeNull();
    expect(document.getElementById("settings-section-desktop")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows the shortened folder and the runtime facts in the desktop shell", async () => {
    const view = await renderDesktop();
    expect(view.getByTestId("settings-nav-desktop")).toBeTruthy();
    expect(view.getByTestId("desktop-data-dir").textContent).toBe(INFO.dataDirDisplay);
    expect(view.getByTestId("desktop-runtime-summary").textContent).toBe(
      "v0.1.0 · windows · x86_64 · System tray on",
    );
    expect(view.getByTestId("desktop-shortcut-status").textContent).toBe("");
  });

  it("uses injected facts without asking the shell", async () => {
    const view = render(<Harness desktopRuntimeInfo={{ ...INFO, trayAvailable: false }} />);
    await settle();
    expect(view.getByTestId("desktop-runtime-summary").textContent).toContain(
      t("en", "settings.desktop.trayOff"),
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says so when the facts cannot be read", async () => {
    native.desktop_runtime_info = new Error("not ready");
    const view = await renderDesktop();
    const text = t("en", "settings.desktop.infoUnavailable");
    expect(view.getByTestId("desktop-data-dir").textContent).toBe(text);
    expect(view.getByTestId("desktop-runtime-summary").textContent).toBe(text);
  });

  it("opens the data folder without showing its full path, and reports a failure", async () => {
    const view = await renderDesktop();
    const section = document.getElementById("settings-section-desktop")!;
    await click(view.getByTestId("desktop-open-data-dir"));
    expect(invoke).toHaveBeenCalledWith("desktop_open_data_dir");
    expect(section.textContent).not.toContain("someone");
    expect(section.textContent).not.toContain(t("en", "settings.desktop.openFailed"));

    native.desktop_open_data_dir = new Error("no file manager");
    await click(view.getByTestId("desktop-open-data-dir"));
    expect(section.textContent).toContain(t("en", "settings.desktop.openFailed"));
  });
});

describe("global shortcut", () => {
  const select = (view: ReturnType<typeof render>) =>
    view.getByTestId("desktop-shortcut-select") as HTMLSelectElement;
  const status = (view: ReturnType<typeof render>) =>
    view.getByTestId("desktop-shortcut-status").textContent;
  const apply = (view: ReturnType<typeof render>) =>
    click(view.getByTestId("desktop-shortcut-apply"));

  it("registers and stores a preset only on Apply, then clears it", async () => {
    const view = await renderDesktop();
    expect([...select(view).options].map((o) => o.value)).toEqual([
      "",
      "CommandOrControl+Shift+A",
      "Alt+Shift+A",
      "CommandOrControl+Alt+A",
      "__custom__",
    ]);
    fireEvent.change(select(view), { target: { value: "Alt+Shift+A" } });
    expect(shortcutCalls()).toEqual([]);

    native.desktop_set_global_shortcut = "Alt+Shift+A";
    await apply(view);
    expect(config.desktopGlobalShortcut).toBe("Alt+Shift+A");
    expect(status(view)).toBe("Alt + Shift + A is now active.");

    fireEvent.change(select(view), { target: { value: "" } });
    native.desktop_set_global_shortcut = null;
    await apply(view);
    expect(config.desktopGlobalShortcut).toBeNull();
    expect(status(view)).toBe(t("en", "settings.desktop.shortcutCleared"));
    expect(shortcutCalls()).toEqual([{ shortcut: "Alt+Shift+A" }, { shortcut: null }]);
  });

  it("stores the canonical form of a custom shortcut", async () => {
    const view = await renderDesktop();
    fireEvent.change(select(view), { target: { value: "__custom__" } });
    const input = view.getByTestId("desktop-shortcut-custom") as HTMLInputElement;

    // An empty field must not silently turn the shortcut off.
    await apply(view);
    expect(shortcutCalls()).toEqual([]);
    expect(status(view)).toBe(t("en", "settings.desktop.error.invalid"));

    fireEvent.change(input, { target: { value: " shift+ctrl+k " } });
    expect(status(view)).toBe("");
    native.desktop_set_global_shortcut = "CommandOrControl+Shift+K";
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
    expect(shortcutCalls()).toEqual([{ shortcut: "shift+ctrl+k" }]);
    expect(config.desktopGlobalShortcut).toBe("CommandOrControl+Shift+K");
    expect(select(view).value).toBe("__custom__");
    expect(input.value).toBe("CommandOrControl+Shift+K");
  });

  it.each(LOCALES)("explains each native error and keeps the stored setting (%s)", async (locale) => {
    const view = await renderDesktop({ locale, shortcut: "Alt+Shift+A" });
    fireEvent.change(select(view), { target: { value: "CommandOrControl+Alt+A" } });
    const seen = new Set<string>();
    for (const [code, key] of Object.entries(ERRORS)) {
      native.desktop_set_global_shortcut = new Error(`${code}: English detail.`);
      await apply(view);
      expect(status(view)).toBe(t(locale, key));
      seen.add(status(view) ?? "");
    }
    expect(seen.size).toBe(5);
    native.desktop_set_global_shortcut = new Error("something without a code");
    await apply(view);
    expect(status(view)).toBe(t(locale, ERRORS.shortcut_failed));
    expect(config.desktopGlobalShortcut).toBe("Alt+Shift+A");
    expect(select(view).value).toBe("CommandOrControl+Alt+A");
  });

  it("tells when the stored shortcut is not registered", async () => {
    const notice = t("en", "settings.desktop.shortcutNotInEffect");
    const view = await renderDesktop({ shortcut: "ctrl+shift+a" });
    expect(status(view)).toBe(notice);

    native.desktop_set_global_shortcut = "CommandOrControl+Shift+A";
    await apply(view);
    expect(status(view)).toBe("Ctrl + Shift + A is now active.");

    // An import replaces the setting without registering it.
    act(() => updateConfig((cfg) => ({ ...cfg, desktopGlobalShortcut: "Alt+Shift+A" })));
    expect(select(view).value).toBe("Alt+Shift+A");
    expect(status(view)).toBe(notice);
  });

  it("accepts another spelling of the registered shortcut", async () => {
    native.desktop_runtime_info = { ...INFO, globalShortcut: "CommandOrControl+Shift+A" };
    const view = await renderDesktop({ shortcut: "shift + ctrl + a" });
    expect(status(view)).toBe("");
  });
});

describe("local data", () => {
  it("keeps the backup link mounted and its URL alive after the click", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:backup");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    let mounted = false;
    let name = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      mounted = this.isConnected;
      name = this.download;
    });
    const onNotify = vi.fn();
    const view = render(<Harness onNotify={onNotify} />);
    fireEvent.click(view.getByRole("button", { name: t("en", "settings.data.export") }));
    expect(mounted).toBe(true);
    expect(name).toMatch(/^asterism-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(revoke).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith(t("en", "settings.data.exportedToast"));
  });

  it("offers to undo an import only while that is possible", () => {
    const view = render(<Harness />);
    expect(view.queryByTestId("restore-pre-import")).toBeNull();
    view.rerender(<Harness canRestorePreImport={false} onRestorePreImport={() => {}} />);
    expect(view.queryByTestId("restore-pre-import")).toBeNull();
    view.rerender(<Harness canRestorePreImport onRestorePreImport={() => {}} />);
    expect(view.getByTestId("restore-pre-import")).toBeTruthy();
  });

  it("undoes the import only after a confirmation, then moves the focus on", async () => {
    const onRestore = vi.fn();
    function Restorable() {
      const [can, setCan] = useState(true);
      return (
        <Harness
          canRestorePreImport={can}
          onRestorePreImport={() => {
            onRestore();
            setCan(false);
          }}
        />
      );
    }
    const view = render(<Restorable />);
    const restore = view.getByRole("button", { name: t("en", "settings.data.restorePreImportBtn") });
    await click(restore);
    await click(view.getByTestId("safety-confirm-cancel"));
    expect(onRestore).not.toHaveBeenCalled();

    await click(restore);
    await click(view.getByTestId("safety-confirm-ok"));
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId("restore-pre-import")).toBeNull();
    expect(document.activeElement).toBe(
      view.getByRole("button", { name: t("en", "settings.data.import") }),
    );
  });
});

describe("failed queued writes", () => {
  const RETRY = "github-sync-queue-retry";
  const RETRY_FAILED = "github-sync-queue-retry-failed";

  it("retries them on request, and not while the queue is being delivered", async () => {
    const onRetry = vi.fn(async () => null);
    const props = {
      pendingSyncCount: { pending: 1, deadLetter: 2, total: 3 },
      onDrainSyncQueue: async () => null,
      onRetryDeadLetterSyncOps: onRetry,
    };
    const view = render(<Harness {...props} />);
    expect(view.getByTestId(RETRY)).toBeTruthy();
    expect(view.getByTestId(RETRY_FAILED).textContent).toBe("Retry failed items (2)");
    await click(view.getByTestId(RETRY_FAILED));
    expect(onRetry).toHaveBeenCalledTimes(1);

    view.rerender(<Harness {...props} drainingSyncQueue />);
    const retryFailed = view.getByTestId(RETRY_FAILED);
    expect(retryFailed.getAttribute("aria-disabled")).toBe("true");
    await click(retryFailed);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("needs both a failed write and a handler", () => {
    const view = render(<Harness pendingSyncCount={{ pending: 0, deadLetter: 1, total: 1 }} />);
    expect(view.queryByTestId(RETRY_FAILED)).toBeNull();
    view.rerender(
      <Harness
        pendingSyncCount={{ pending: 1, deadLetter: 0, total: 1 }}
        onRetryDeadLetterSyncOps={async () => null}
      />,
    );
    expect(view.queryByTestId(RETRY_FAILED)).toBeNull();
  });

  it("drops the plain retry when only failed writes are left", () => {
    const view = render(
      <Harness
        pendingSyncCount={{ pending: 0, deadLetter: 1, total: 1 }}
        onDrainSyncQueue={async () => null}
        onRetryDeadLetterSyncOps={async () => null}
      />,
    );
    expect(view.queryByTestId(RETRY)).toBeNull();
    expect(view.getByTestId(RETRY_FAILED)).toBeTruthy();
  });
});

it("translates the new copy into every locale", () => {
  const keys = (Object.keys(MESSAGES.en) as (keyof typeof MESSAGES.en)[]).filter((key) =>
    /^settings\.(?:desktop\.|data\.restorePreImport|syncQueue\.)/.test(key),
  );
  expect(keys).toHaveLength(30);
  for (const key of keys) {
    // Same placeholders, and no locale left in English.
    const slots = (text: string) => text.match(/\{\w+\}/g) ?? [];
    for (const locale of LOCALES) {
      expect(slots(MESSAGES[locale][key]), `${locale} ${key}`).toEqual(slots(MESSAGES.en[key]));
      if (locale !== "en") expect(MESSAGES[locale][key]).not.toBe(MESSAGES.en[key]);
    }
  }
});
