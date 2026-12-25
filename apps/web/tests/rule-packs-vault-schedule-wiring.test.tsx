// @vitest-environment happy-dom
/** Rule packs, the notes vault and the study schedule, reached through the real App. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  BUILTIN_CURATION_RULE_PACK_IDS,
  getBuiltinCurationRulePacks,
  SUPPORTED_LOCALES,
  type AsterismState,
  type CurationRule,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadBlobOptions, DownloadTextFileOptions } from "../src/lib/download";

const store = vi.hoisted(() => ({ state: null as unknown, saved: [] as unknown[] }));

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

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
const { upsertReadingQueueItem, writeReadingQueue } = await import("../src/lib/readingQueue");
const { nextStudySlot, StudyScheduleExportBar, STUDY_SCHEDULE_STRINGS } = await import(
  "../src/components/StudyScheduleExportBar"
);
const { NOTES_VAULT_STRINGS } = await import("../src/components/NotesVaultExportModal");
const { rulePackPickerCopy } = await import("../src/components/RulePackPickerPanel");
const { CurationRulePacks } = await import("../src/views/library/CurationRulePacks");
const { zipTextFiles } = await import("../src/views/library/vaultZip");
const download = await import("../src/lib/download");
// Views, then the dialogs in them, then the panels in those: each level registers the next one.
for (let level = 0; level < 3; level++) await preloadLazyViews();

const PRIVATE_NOTE = "only for my eyes";
/** Put together at run time, so that no credential-shaped text is in the repository. */
const FAKE_TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");
const NOTED = "acme/noted";
const OWN_RULE: CurationRule = {
  id: "custom-1",
  name: "My own rule",
  enabled: false,
  conditions: { keywordsAny: ["ai"] },
  actions: { addTags: ["mine"] },
};

const lastSaved = () => store.saved.at(-1) as AsterismState | undefined;
const savedRules = () => lastSaved()?.curationRules ?? [];

let downloads: DownloadTextFileOptions[];
let archives: DownloadBlobOptions[];
let copied: string[];

beforeEach(() => {
  localStorage.clear();
  store.saved = [];
  downloads = [];
  archives = [];
  copied = [];
  vi.spyOn(download, "downloadTextFile").mockImplementation((options) => {
    downloads.push(options);
  });
  vi.spyOn(download, "downloadBlob").mockImplementation((options) => {
    archives.push(options);
  });
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void copied.push(text) },
  });
  const base = createDemoState();
  const [template] = Object.values(base.repos);
  store.state = {
    ...base,
    config: { ...base.config, uiLanguage: "en" },
    curationRules: [OWN_RULE],
    repos: { ...base.repos, [NOTED]: { ...template, fullName: NOTED, topics: ["rust"] } },
    decisions: {
      [NOTED]: {
        repo: NOTED,
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: `${PRIVATE_NOTE} ${FAKE_TOKEN}`,
        tags: ["study"],
      },
    },
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openLibrary() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  fireEvent.click(screen.getByTestId("nav-library"));
  await screen.findByTestId("library-export");
}

describe("rule packs in the auto rules dialog", () => {
  async function openPacks() {
    await openLibrary();
    fireEvent.click(screen.getByTestId("library-organize"));
    fireEvent.click(screen.getByTestId("library-curation"));
    await screen.findByTestId("library-curation-dialog");
    fireEvent.click(screen.getByRole("tab", { name: /Rule packs/ }));
    await screen.findByTestId("rule-pack-picker-panel");
  }
  const card = (id: string) =>
    screen.getAllByTestId("rule-pack-card").find((el) => el.dataset.packId === id)!;

  it("installs a pack once and keeps the rules that are already there", async () => {
    await openPacks();
    expect(screen.getAllByTestId("rule-pack-card")).toHaveLength(12);
    const pack = getBuiltinCurationRulePacks("en")[0]!;
    fireEvent.click(within(card(pack.id)).getByTestId("rule-pack-install"));

    expect(card(pack.id).dataset.installed).toBe("true");
    const status = screen.getByTestId("curation-status");
    expect(status.textContent).toContain(`Installed “${pack.name}”. New rules: ${pack.rules.length}`);
    expect(document.activeElement).toBe(status);
    await waitFor(() => expect(savedRules().length).toBeGreaterThan(1));
    expect(savedRules().find((rule) => rule.id === OWN_RULE.id)).toEqual(OWN_RULE);
    const ids = savedRules().map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(pack.rules.map((rule) => rule.id)));
  });

  it("names the rule in a finding and jumps to it", async () => {
    await openPacks();
    const findings = screen.getAllByTestId("rule-pack-lint-issue");
    expect(findings.map((el) => el.dataset.code)).toEqual(["broad_keyword", "disabled_rule"]);
    expect(findings[0]!.textContent).toContain('"My own rule"');
    expect(findings[0]!.textContent).not.toContain("custom-1");

    fireEvent.click(within(findings[0]!).getByRole("button", { name: "Go to rule: My own rule" }));
    const row = screen.getByTestId("curation-rule-custom-1");
    await waitFor(() =>
      expect(document.activeElement).toBe(within(row).getByRole("checkbox")),
    );
    // Fixing the rule clears its finding.
    fireEvent.click(within(row).getByRole("checkbox"));
    fireEvent.click(screen.getByRole("tab", { name: /Rule packs/ }));
    await screen.findByTestId("rule-pack-picker-panel");
    expect(screen.getAllByTestId("rule-pack-lint-issue")).toHaveLength(1);
  });

  it("refuses a pack that does not fit instead of dropping rules", () => {
    const rules = Array.from({ length: 100 }, (_, i) => ({ ...OWN_RULE, id: `custom-${i}` }));
    const onInstall = vi.fn();
    render(
      <CurationRulePacks
        locale="en"
        rules={rules}
        ruleName={(rule) => rule.name}
        onInstall={onInstall}
        onFocusRule={() => {}}
      />,
    );
    fireEvent.click(screen.getAllByTestId("rule-pack-install")[0]!);
    expect(onInstall).toHaveBeenCalledExactlyOnceWith(null, expect.stringContaining("100 rules"));
  });

  it.each(SUPPORTED_LOCALES)("groups every pack under a translated filter in %s", (locale) => {
    render(
      <CurationRulePacks
        locale={locale}
        rules={[]}
        ruleName={(rule) => rule.name}
        onInstall={() => {}}
        onFocusRule={() => {}}
      />,
    );
    expect(screen.getByText(rulePackPickerCopy(locale).title)).toBeTruthy();
    expect(screen.getAllByTestId("rule-pack-card")).toHaveLength(
      BUILTIN_CURATION_RULE_PACK_IDS.length,
    );
    // "All" and four groups.
    expect(screen.getAllByTestId("rule-pack-category")).toHaveLength(5);
  });
});

describe("notes vault", () => {
  const strings = NOTES_VAULT_STRINGS.en;
  async function openVault() {
    await openLibrary();
    fireEvent.click(screen.getByTestId("library-export"));
    fireEvent.click(await screen.findByTestId("library-notes-vault"));
    return screen.findByTestId("notes-vault-dialog");
  }
  const zipText = () => archives.at(-1)!.blob.text();
  const downloadAll = () =>
    act(async () => fireEvent.click(screen.getByRole("button", { name: strings.downloadAll })));

  it("downloads a ZIP without private notes until they are ticked, and masks tokens", async () => {
    await openVault();
    await downloadAll();
    expect(archives[0]!.filename).toBe("Asterism-vault-vault.zip");
    expect(archives[0]!.blob.type).toBe("application/zip");
    expect(await zipText()).toContain("repos/acme--noted.md");
    expect(await zipText()).not.toContain(PRIVATE_NOTE);

    fireEvent.click(screen.getByRole("checkbox", { name: strings.includeNotes }));
    await downloadAll();
    expect(await zipText()).toContain(PRIVATE_NOTE);
    expect(await zipText()).toContain("[REDACTED]");
    expect(await zipText()).not.toContain(FAKE_TOKEN);
  });

  it("copies the whole vault as one Markdown document", async () => {
    await openVault();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: strings.copyAll })));
    expect(copied[0]).toContain("<!-- file: INDEX.md -->");
    expect(copied[0]).toContain("<!-- file: repos/acme--noted.md -->");
    expect(copied[0]).not.toContain(PRIVATE_NOTE);
  });

  it("offers nothing to download when no project has a page", async () => {
    const state = store.state as AsterismState;
    store.state = {
      ...state,
      summaries: {},
      briefs: {},
      decisions: { [NOTED]: { ...state.decisions[NOTED]!, tags: [] } },
    };
    await openVault();
    expect(screen.getByTestId("notes-vault-empty").textContent).toContain(strings.notesOffEmptyHint);
    fireEvent.click(screen.getByRole("checkbox", { name: strings.includeNotes }));
    expect(screen.queryByTestId("notes-vault-empty")).toBeNull();
  });

  it("offers the local folder only in the desktop app, with the same privacy defaults", async () => {
    await openVault();
    expect(screen.queryByTestId("notes-vault-save-folder")).toBeNull();
    cleanup();

    invoke.mockReset();
    invoke.mockImplementation(async (cmd: string) =>
      cmd === "export_markdown_vault"
        ? { folderName: "Asterism-vault-20261224-103000Z", fileCount: 3, totalBytes: 9 }
        : null,
    );
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    await openVault();
    await act(async () => fireEvent.click(screen.getByTestId("notes-vault-save-folder")));
    await waitFor(() =>
      expect(screen.getByTestId("notes-vault-status").textContent).toContain(
        "exports/Asterism-vault-20261224-103000Z",
      ),
    );
    const [, args] = invoke.mock.calls.find(([cmd]) => cmd === "export_markdown_vault")!;
    expect(args.vaultName).toBe(strings.defaultVaultTitle);
    const paths = args.files.map((file: { relativePath: string }) => file.relativePath);
    expect(paths).toEqual(expect.arrayContaining(["INDEX.md", "repos/acme--noted.md"]));
    expect(JSON.stringify(args)).not.toContain(PRIVATE_NOTE);

    await act(async () => fireEvent.click(screen.getByTestId("notes-vault-open-folder")));
    expect(invoke).toHaveBeenCalledWith("open_export_folder", {
      folderName: "Asterism-vault-20261224-103000Z",
    });
    invoke.mockRejectedValueOnce("export_folder_missing: the export folder does not exist");
    await act(async () => fireEvent.click(screen.getByTestId("notes-vault-open-folder")));
    await waitFor(() =>
      expect(screen.getByTestId("notes-vault-status").textContent).toBe(
        strings.openFolderFailed.replace("{folder}", "Asterism-vault-20261224-103000Z"),
      ),
    );
  });

  it("writes an archive whose directory matches its entries", () => {
    const zip = zipTextFiles(
      [
        { relativePath: "INDEX.md", content: "123456789" },
        { relativePath: "topics/日本.md", content: "" },
      ],
      new Date(2026, 11, 26, 10, 0, 0),
    );
    const view = new DataView(zip.buffer);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const directory = view.getUint32(end + 16, true);
    expect(view.getUint32(directory, true)).toBe(0x02014b50);
    // The published CRC-32 check value of "123456789".
    expect(view.getUint32(directory + 16, true)).toBe(0xcbf43926);
    expect(view.getUint32(view.getUint32(directory + 42, true), true)).toBe(0x04034b50);
  });
});

describe("study schedule", () => {
  const strings = STUDY_SCHEDULE_STRINGS.en;
  async function openQueue() {
    let queue = upsertReadingQueueItem([], { fullName: "acme/boat", goalNote: "read the parser" });
    queue = upsertReadingQueueItem(queue, { fullName: "acme/read", status: "done" });
    writeReadingQueue(queue);
    render(<App />);
    await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
    fireEvent.click(screen.getByTestId("open-reading-queue"));
    await screen.findByTestId("reading-queue-drawer");
  }

  it("exports the unfinished projects as a calendar", async () => {
    await openQueue();
    fireEvent.click(screen.getByRole("button", { name: strings.ics }));
    const { filename, mimeType, content } = downloads[0]!;
    expect(filename).toMatch(/^asterism-study-\d{4}-\d{2}-\d{2}\.ics$/);
    expect(mimeType).toBe("text/calendar;charset=utf-8");
    expect(content).toMatch(/^BEGIN:VCALENDAR\r\n[\s\S]*END:VCALENDAR\r\n$/);
    expect(String(content).match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(content).toContain("acme/boat");
    expect(content).not.toContain("read the parser");
    expect(screen.getByTestId("study-schedule-status").textContent).toBe(strings.exported(1));
  });

  it("copies the plan, with the goals only when asked", async () => {
    await openQueue();
    const copy = screen.getByRole("button", { name: strings.markdown });
    await act(async () => fireEvent.click(copy));
    expect(copied[0]).toContain("- [ ] ");
    expect(copied[0]).not.toContain("read the parser");
    fireEvent.click(screen.getByRole("checkbox", { name: strings.goals }));
    await act(async () => fireEvent.click(copy));
    expect(copied[1]).toContain("read the parser");
    expect(screen.getByTestId("study-schedule-status").textContent).toBe(strings.copied);
  });

  it("is absent from an empty queue and disabled when everything is read", async () => {
    render(<App />);
    await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
    fireEvent.click(screen.getByTestId("open-reading-queue"));
    await screen.findByTestId("reading-queue-drawer");
    expect(screen.queryByTestId("study-schedule-export")).toBeNull();
    cleanup();

    const items = upsertReadingQueueItem([], { fullName: "acme/read", status: "done" });
    render(<StudyScheduleExportBar items={items} locale="en" />);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: strings.ics }).disabled).toBe(true);
    expect(screen.getByTestId("study-schedule-status").textContent).toBe(strings.allDone);
  });

  it("starts on the first Saturday 10:00 that is still ahead", () => {
    const at = (day: number, hour: number) => nextStudySlot(new Date(2026, 11, day, hour));
    expect(at(24, 12)).toEqual(new Date(2026, 11, 26, 10));
    expect(at(26, 9)).toEqual(new Date(2026, 11, 26, 10));
    expect(at(26, 10)).toEqual(new Date(2027, 0, 2, 10));
  });

  it("speaks five languages", () => {
    for (const locale of SUPPORTED_LOCALES as readonly SupportedLocale[]) {
      const keys = Object.keys(STUDY_SCHEDULE_STRINGS[locale]);
      expect(keys).toEqual(Object.keys(strings));
      if (locale !== "en") expect(STUDY_SCHEDULE_STRINGS[locale].ics).not.toBe(strings.ics);
    }
  });
});
