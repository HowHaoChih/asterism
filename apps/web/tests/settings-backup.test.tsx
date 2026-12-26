// @vitest-environment happy-dom
/** Settings: storage health, manual snapshots and the previewed restore, on desktop and web. */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  flushAutosave,
  registerAutosave,
  reloadAfterRestore,
  takeRestoredFlag,
} from "../src/store/backupRestoreFlow";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import { BackupSection } from "../src/views/settings/BackupSection";
import { previewRestore } from "../src/views/settings/backupPreview";
import { SettingsView, type SettingsViewProps } from "../src/views/SettingsView";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const LOCALES: SupportedLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const SNAPSHOT = { id: "state-backup-1700000000000.json", sizeBytes: 2048, createdUnixMs: 1_700_000_000_000 };
const HEALTH = {
  stateExists: true,
  stateBytes: 1_572_864,
  stateRevision: 42,
  hasCorruptState: false,
  backupCount: 1,
  backupTotalBytes: 2048,
  maxBackups: 5,
  cacheEntryCount: 3,
  cacheTotalBytes: 900,
  cacheMaxEntries: 2000,
  cacheMaxBytes: 134_217_728,
  tempFileCount: 0,
};

/** Native commands by name; an Error stands for a rejected command. */
let native: Record<string, unknown>;
let current: AsterismState;
let reload: ReturnType<typeof vi.fn>;
let unregister = () => {};
let order: string[];

const calls = (cmd: string) => invoke.mock.calls.filter(([name]) => name === cmd);
const envelope = (state: AsterismState) => ({ __asterismEnvelope: 1, revision: 3, savedAt: 5, state });

beforeEach(() => {
  current = migrateAndNormalizeState(createDemoState());
  native = {
    get_storage_health: HEALTH,
    list_state_backups: [SNAPSHOT],
    read_state_backup: envelope(current),
    create_state_backup: SNAPSHOT,
    restore_state_backup: { undo: SNAPSHOT, revision: 43 },
  };
  order = [];
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    order.push(cmd);
    const answer = native[cmd];
    // Rust commands reject with a plain string.
    if (answer instanceof Error) throw answer.message;
    return answer;
  });
  reload = vi.fn();
  vi.spyOn(window.location, "reload").mockImplementation(reload as () => void);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  cleanup();
  unregister();
  unregister = () => {};
  window.sessionStorage.clear();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

async function renderSection(locale: SupportedLocale = "en") {
  const view = render(<BackupSection state={current} locale={locale} onImportJson={() => {}} />);
  await waitFor(() => expect(view.getByTestId("storage-health").getAttribute("aria-busy")).toBe("false"));
  return view;
}

async function openModal(view: Awaited<ReturnType<typeof renderSection>>) {
  fireEvent.click(view.getByTestId("backup-manage"));
  await view.findByTestId("backup-restore-dialog");
}

async function selectSnapshot(view: Awaited<ReturnType<typeof renderSection>>) {
  fireEvent.click(view.getByTestId(`backup-restore-item-${SNAPSHOT.id}`).querySelector("input")!);
  return view.findByTestId("backup-restore-preview");
}

describe("desktop", () => {
  it("shows sizes, snapshot count and revision", async () => {
    const view = await renderSection();
    expect(view.getByTestId("storage-health-state").textContent).toContain("1.5 MB");
    expect(view.getByTestId("storage-health-cache").textContent).toContain("900 B");
    expect(view.getByTestId("storage-health-snapshots").textContent).toContain("1 / 5");
    expect(view.getByTestId("storage-health-revision").textContent).toContain("42");
    expect(view.queryByTestId("storage-health-corrupt")).toBeNull();
  });

  it("keeps the place of the figures while it reads them", async () => {
    let answer = (_: unknown) => {};
    native.get_storage_health = new Promise((resolve) => (answer = resolve));
    const view = render(<BackupSection state={current} locale="en" onImportJson={() => {}} />);
    const block = view.getByTestId("storage-health");
    const boxes = () => [...block.querySelectorAll("[data-testid]")].map((el) => el.getAttribute("data-testid"));
    expect(block.getAttribute("aria-busy")).toBe("true");
    expect(block.textContent).toContain("Reading the storage status…");
    expect(block.querySelectorAll(".skeleton-line")).toHaveLength(4);
    const before = boxes();
    await act(async () => answer(HEALTH));
    expect(block.querySelectorAll(".skeleton-line")).toHaveLength(0);
    expect(boxes()).toEqual(before);
    expect(block.textContent).not.toContain("Reading the storage status…");
  });

  it("says so when the state is missing or was set aside", async () => {
    native.get_storage_health = { ...HEALTH, stateExists: false, stateBytes: 0, stateRevision: null, hasCorruptState: true };
    const view = await renderSection();
    expect(view.getByTestId("storage-health-state").textContent).toContain("None");
    expect(view.getByTestId("storage-health-revision").textContent).toContain("None");
    expect(view.getByTestId("storage-health-corrupt")).toBeTruthy();
  });

  it("can read the health again after a failure", async () => {
    native.get_storage_health = new Error("storage health check failed: C:\\Users\\ann");
    const view = await renderSection();
    expect(view.container.textContent).not.toContain("ann");
    native.get_storage_health = HEALTH;
    fireEvent.click(view.getByTestId("storage-health-retry"));
    expect((await view.findByTestId("storage-health-revision")).textContent).toContain("42");
  });

  it("saves pending changes, creates a snapshot and refreshes the numbers", async () => {
    unregister = registerAutosave({ flush: async () => void order.push("flush"), stop: () => {} });
    const view = await renderSection();
    native.get_storage_health = { ...HEALTH, backupCount: 2 };
    order = [];
    fireEvent.click(view.getByTestId("backup-create"));
    await waitFor(() => expect(view.getByTestId("backup-status").textContent).toBe("Snapshot created."));
    expect(order).toEqual(["flush", "create_state_backup", "get_storage_health"]);
    expect(view.getByTestId("storage-health-snapshots").textContent).toContain("2 / 5");
  });

  it("creates one snapshot for a double click", async () => {
    const view = await renderSection();
    fireEvent.click(view.getByTestId("backup-create"));
    fireEvent.click(view.getByTestId("backup-create"));
    await waitFor(() => expect(view.getByTestId("backup-status").textContent).toBe("Snapshot created."));
    expect(calls("create_state_backup")).toHaveLength(1);
  });

  it("explains a failed snapshot without the native message", async () => {
    const view = await renderSection();
    native.create_state_backup = new Error("backup_no_state: there is no saved state to back up");
    fireEvent.click(view.getByTestId("backup-create"));
    await waitFor(() =>
      expect(view.getByTestId("backup-status").textContent).toBe("There is no saved data to back up yet."),
    );
  });

  it("does not open the dialog when the list cannot be read", async () => {
    const view = await renderSection();
    native.list_state_backups = new Error("backup_io: denied");
    fireEvent.click(view.getByTestId("backup-manage"));
    await waitFor(() => expect(view.getByTestId("backup-status").textContent).toContain("Could not read the list"));
    expect(view.queryByTestId("backup-restore-dialog")).toBeNull();
  });

  it("opens the backups folder from the snapshot controls", async () => {
    const view = await renderSection();
    fireEvent.click(view.getByTestId("backup-open-folder"));
    await waitFor(() =>
      expect(view.getByTestId("backup-status").textContent).toBe("Backups folder opened."),
    );
    expect(calls("open_backups_folder")).toHaveLength(1);
  });

  it("explains structured backup failures without echoing raw codes or messages", async () => {
    const view = await renderSection();
    const status = () => view.getByTestId("backup-status").textContent ?? "";
    const fail = async (setup: () => void, click: () => void, expected: string, raw: string) => {
      setup();
      click();
      await waitFor(() => expect(status()).toContain(expected));
      expect(status()).not.toContain(raw);
      expect(status()).not.toContain("backup_");
      expect(status()).not.toContain("ghp_secret");
    };

    await fail(
      () => {
        native.create_state_backup = new Error(
          "backup_sensitive_data: ghp_secret token is stored in the state",
        );
      },
      () => fireEvent.click(view.getByTestId("backup-create")),
      "contains a filled-in credential field",
      "backup_sensitive_data",
    );
    await fail(
      () => {
        native.create_state_backup = new Error("backup_too_large: backup exceeds the size limit");
      },
      () => fireEvent.click(view.getByTestId("backup-create")),
      "64 MB",
      "backup_too_large",
    );
    await fail(
      () => {
        native.open_backups_folder = new Error("backup_link_refused: symbolic links are not allowed");
      },
      () => fireEvent.click(view.getByTestId("backup-open-folder")),
      "symbolic link or junction",
      "backup_link_refused",
    );
    await fail(
      () => {
        native.open_backups_folder = new Error("backup_io: ghp_secret denied");
      },
      () => fireEvent.click(view.getByTestId("backup-open-folder")),
      "read or write the backups folder",
      "backup_io",
    );
    await fail(
      () => {
        native.open_backups_folder = new Error("ghp_secret raw failure without a code");
      },
      () => fireEvent.click(view.getByTestId("backup-open-folder")),
      "Could not open the backups folder.",
      "raw failure",
    );
  });

  it("explains an unsupported snapshot when a restore is refused", async () => {
    const view = await renderSection();
    await openModal(view);
    await selectSnapshot(view);
    native.restore_state_backup = new Error("backup_unsupported: state metadata is not supported");
    fireEvent.click(view.getByTestId("backup-restore-submit"));
    const error = await view.findByTestId("backup-restore-error");
    expect(error.textContent).toContain("desktop version does not support");
    expect(error.textContent).not.toContain("backup_unsupported");
  });

  it.each(LOCALES)("has localized backup error guidance in %s", async (locale) => {
    const view = await renderSection(locale);
    native.create_state_backup = new Error("backup_sensitive_data: raw native message");
    fireEvent.click(view.getByTestId("backup-create"));
    await waitFor(() => expect(view.getByTestId("backup-status").textContent).not.toBe(""));
    const text = view.getByTestId("backup-status").textContent ?? "";
    expect(text).not.toContain("backup_sensitive_data");
    expect(text).not.toContain("raw native message");
    if (locale !== "en") expect(text).not.toContain("credential field");
  });

  it("creates a snapshot inside the dialog and lists it", async () => {
    native.list_state_backups = [];
    const view = await renderSection();
    await openModal(view);
    expect(view.getByTestId("backup-restore-empty")).toBeTruthy();
    native.list_state_backups = [SNAPSHOT];
    fireEvent.click(view.getByTestId("backup-restore-create"));
    expect(await view.findByTestId(`backup-restore-item-${SNAPSHOT.id}`)).toBeTruthy();
  });

  it("previews a snapshot that equals the current data as no change", async () => {
    const view = await renderSection();
    await openModal(view);
    expect((await selectSnapshot(view)).dataset.risk).toBe("no_change");
    expect(calls("read_state_backup")).toEqual([["read_state_backup", { id: SNAPSHOT.id }]]);
    expect(calls("restore_state_backup")).toHaveLength(0);
  });

  it("restores a destructive snapshot only after a confirmation, then reloads", async () => {
    unregister = registerAutosave({
      flush: async () => void order.push("flush"),
      stop: () => void order.push("stop"),
    });
    reload.mockImplementation(() => void order.push("reload"));
    native.read_state_backup = envelope({ ...current, repos: {}, trending: { repoNames: ["a/b"], updatedAt: null } });
    const view = await renderSection();
    await openModal(view);
    expect((await selectSnapshot(view)).dataset.risk).toBe("destructive");
    const submit = view.getByTestId("backup-restore-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(view.getByTestId("backup-restore-confirm"));
    order = [];
    fireEvent.click(submit);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(order).toEqual(["flush", "restore_state_backup", "stop", "reload"]);
    expect(calls("restore_state_backup")).toEqual([["restore_state_backup", { id: SNAPSHOT.id }]]);
    expect(view.queryByTestId("backup-restore-dialog")).toBeNull();
    expect(view.getByTestId("backup-status").textContent).toContain("Snapshot restored");
    expect(takeRestoredFlag()).toBe(true);
    expect(takeRestoredFlag()).toBe(false);
  });

  it("keeps the dialog open and does not reload when the restore fails", async () => {
    const view = await renderSection();
    await openModal(view);
    await selectSnapshot(view);
    native.restore_state_backup = new Error("backup_not_found: backup not found");
    native.list_state_backups = [];
    fireEvent.click(view.getByTestId("backup-restore-submit"));
    expect((await view.findByTestId("backup-restore-error")).textContent).toContain("no longer exists");
    await waitFor(() => expect(view.getByTestId("backup-restore-empty")).toBeTruthy());
    expect(reload).not.toHaveBeenCalled();
    expect(takeRestoredFlag()).toBe(false);
  });

  it("treats a snapshot it cannot read as an unknown risk", async () => {
    native.read_state_backup = new Error("backup_invalid_data: backup is not a JSON object");
    const view = await renderSection();
    await openModal(view);
    expect((await selectSnapshot(view)).dataset.risk).toBe("unknown");
    expect((view.getByTestId("backup-restore-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  describe("maintenance", () => {
    const COMPACTED = {
      maxAgeDays: 30,
      removedCacheFiles: 1200,
      removedTempFiles: 3,
      prunedBackupFiles: 1,
      freedBytes: 1_572_864,
      remainingCacheBytes: 0,
      remainingBackupCount: 5,
    };
    const REPORT = { generatedUnixMs: 1, appVersion: "0.1.0", os: "windows", arch: "x86_64", storageHealth: HEALTH, recentErrors: [] };
    const statusText = (view: Awaited<ReturnType<typeof renderSection>>) =>
      view.getByTestId("maintenance-status").textContent;
    const stubClipboard = (writeText: (text: string) => Promise<void>) =>
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    it("compacts with a 30 day limit, says what was freed and refreshes the numbers", async () => {
      native.compact_storage = COMPACTED;
      const view = await renderSection();
      native.get_storage_health = { ...HEALTH, cacheTotalBytes: 0 };
      order = [];
      fireEvent.click(view.getByTestId("storage-compact"));
      fireEvent.click(view.getByTestId("storage-compact"));
      await waitFor(() => expect(statusText(view)).toBe("Freed 1.5 MB. Files removed: 1,204."));
      expect(order).toEqual(["compact_storage", "get_storage_health"]);
      expect(calls("compact_storage")[0]![1]).toEqual({ maxAgeDays: 30 });
      expect(view.getByTestId("storage-health-cache").textContent).toContain("0 B");
    });

    it("says when nothing had to go, and when it failed", async () => {
      native.compact_storage = { ...COMPACTED, removedCacheFiles: 0, removedTempFiles: 0, prunedBackupFiles: 0, freedBytes: 0 };
      const view = await renderSection();
      fireEvent.click(view.getByTestId("storage-compact"));
      await waitFor(() => expect(statusText(view)).toBe("Nothing to clean up."));
      native.compact_storage = new Error("C:\\Users\\ann is locked");
      fireEvent.click(view.getByTestId("storage-compact"));
      await waitFor(() => expect(statusText(view)).toBe("Could not compact the storage. Try again."));
      expect(view.container.textContent).not.toContain("ann");
    });

    it("copies the diagnostics as JSON and asks for a look before posting", async () => {
      const writeText = vi.fn(async (_text: string) => {});
      stubClipboard(writeText);
      native.export_diagnostics_report = REPORT;
      const view = await renderSection();
      fireEvent.click(view.getByTestId("diagnostics-copy"));
      await waitFor(() => expect(statusText(view)).toContain("Credentials and paths are removed"));
      expect(JSON.parse(writeText.mock.calls[0]![0])).toEqual(REPORT);
    });

    it("keeps a report the clipboard refused for the next click", async () => {
      const writeText = vi.fn(async (_text: string) => {}).mockRejectedValueOnce(new Error("denied"));
      stubClipboard(writeText);
      native.export_diagnostics_report = REPORT;
      const view = await renderSection();
      fireEvent.click(view.getByTestId("diagnostics-copy"));
      await waitFor(() => expect(statusText(view)).toContain("Press the button again"));
      fireEvent.click(view.getByTestId("diagnostics-copy"));
      await waitFor(() => expect(statusText(view)).toContain("Diagnostics copied"));
      expect(calls("export_diagnostics_report")).toHaveLength(1);
    });

    it("copies nothing when there is no report", async () => {
      const writeText = vi.fn(async (_text: string) => {});
      stubClipboard(writeText);
      native.export_diagnostics_report = new Error("nope");
      const view = await renderSection();
      fireEvent.click(view.getByTestId("diagnostics-copy"));
      await waitFor(() => expect(statusText(view)).toContain("Could not create"));
      expect(writeText).not.toHaveBeenCalled();
    });
  });

  it.each(LOCALES)("has its own text in %s", async (locale) => {
    const view = await renderSection(locale);
    if (locale !== "en") {
      expect(view.getByTestId("backup-create").textContent).not.toBe("Create snapshot now");
      expect(view.getByTestId("storage-compact").textContent).not.toBe("Compact cache and temp files");
      expect(view.getByTestId("diagnostics-copy").textContent).not.toBe("Copy redacted diagnostics");
    }
    expect(view.container.textContent).not.toContain("undefined");
  });
});

describe("web", () => {
  const noop = () => {};
  const props = (): SettingsViewProps => ({
    state: current,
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
    onSetUiLanguage: noop,
    onSetGithubToken: async () => {},
    onSetLlmApiKey: async () => {},
    onUpdateConfig: noop,
    onVerifyGitHub: async () => ({ login: null, remaining: null, limit: null }),
    onTestLlm: async () => ({ ok: true, message: "" }),
    onSync: noop,
    recoveryBackups: [],
    onExportRecoveryBackup: noop,
    onDiscardRecoveryBackup: noop,
    onImportJson: noop,
    onApplyLocalFollowConfig: noop,
    onApplyLocalLlmProfile: noop,
    onRefreshLocalBridge: async () => {},
    onResetDemo: noop,
    onNotify: noop,
  });

  it("points to the JSON export and calls no native command", async () => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(<SettingsView {...props()} />);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
    expect(view.getByTestId("backup-web").textContent).toContain("desktop app feature");
    expect(view.queryByTestId("backup-create")).toBeNull();
    expect(view.queryByTestId("backup-open-folder")).toBeNull();
    expect(view.queryByTestId("storage-compact")).toBeNull();
    expect(view.queryByTestId("diagnostics-copy")).toBeNull();
    fireEvent.click(view.getByTestId("backup-go-to-data"));
    expect(document.activeElement?.id).toBe("settings-section-data");
    expect(invoke).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("shows the desktop controls in the desktop shell", async () => {
    const view = render(<SettingsView {...props()} />);
    expect(await view.findByTestId("storage-health-revision")).toBeTruthy();
    expect(view.getByTestId("settings-nav-backup").textContent).toBe("Local snapshots");
    expect(view.queryByTestId("backup-web")).toBeNull();
  });
});

describe("previewRestore", () => {
  const RULE = { id: "r", name: "Rule", enabled: true, conditions: { minStars: 10 }, actions: { addTags: ["x"] } };
  const withRule = (minStars: number) =>
    migrateAndNormalizeState({
      ...current,
      curationRules: [{ ...RULE, conditions: { minStars } }],
    } as unknown as AsterismState);

  it("does not call a restore safe or unchanged when it replaces rule conditions", () => {
    const before = withRule(10);
    const after = withRule(500);
    expect(before.curationRules).not.toEqual(after.curationRules);
    expect(previewRestore(before, after, "en")).toMatchObject({ risk: "moderate" });
    const oneMore = { ...after, repos: { ...after.repos, "new/repo": { ...Object.values(after.repos)[0]!, fullName: "new/repo" } } };
    expect(previewRestore(before, oneMore, "en")).toMatchObject({ risk: "moderate", starsAdded: 1 });
  });

  it("reports preferences that would be replaced", () => {
    const stored = { ...current, config: { ...current.config, gems: { ...current.config.gems, minStars: 7 } } };
    expect(previewRestore(current, stored, "en").risk).toBe("moderate");
  });

  it("counts a note kept without a decision, and never shows its text", () => {
    const now = { ...current, decisionAnnotations: { "a/b": { note: "secret plan" } } };
    const preview = previewRestore(now, current, "en");
    expect(preview.notesRemoved).toBe(1);
    expect(JSON.stringify(preview)).not.toContain("secret");
  });

  it("refuses a version the app could not load", () => {
    expect(() => previewRestore(current, { ...current, version: 99 }, "en")).toThrow();
    expect(previewRestore(current, { ...current, version: undefined } as never, "en").risk).toBe("no_change");
  });
});

describe("reload after a restore", () => {
  it("still reloads without a running store", async () => {
    await flushAutosave();
    reloadAfterRestore();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
