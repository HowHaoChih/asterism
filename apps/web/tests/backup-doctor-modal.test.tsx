// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  BACKUP_DOCTOR_MAX_BYTES,
  BackupDoctorModal,
  type BackupDoctorModalProps,
  type BackupDoctorReportView,
  type NormalizedBackupArchiveView,
} from "../src/components/BackupDoctorModal";

afterEach(cleanup);

// React needs to know that this file drives updates through act().
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A suspected secret is assembled at run time so that no credential pattern is
 * ever written to this file. Push Protection must never see one.
 */
const FAKE_SECRET = ["gh", "p", "_", "TESTONLY", "0".repeat(36)].join("");

const SOURCE_PATH = resolve(__dirname, "../src/components/BackupDoctorModal.tsx");

function readSource(): string {
  return readFileSync(SOURCE_PATH, "utf8");
}

const GOOD_BACKUP = JSON.stringify({
  schemaVersion: 1,
  exportedAt: "2026-01-02T03:04:05.000Z",
  repos: [{ id: "one", fullName: "asterism/one" }],
  tastemakers: ["asterism"],
  lists: ["reading-queue"],
});

const BROKEN_BACKUP = "{ this is not json";

const SECRET_BACKUP = JSON.stringify({
  schemaVersion: 1,
  repos: [{ id: "one", fullName: "asterism/one", apiToken: FAKE_SECRET }],
  tastemakers: [],
  lists: [],
});

function repairedArchive(): NormalizedBackupArchiveView {
  return {
    schemaVersion: 1,
    exportedAt: "2026-01-02T03:04:05.000Z",
    repos: [{ id: "one", fullName: "asterism/one" }],
    tastemakers: ["asterism"],
    lists: ["reading-queue"],
  };
}

function report(overrides: Partial<BackupDoctorReportView> = {}): BackupDoctorReportView {
  return {
    validJson: true,
    canRecover: true,
    healthScore: 92,
    issues: [],
    countsBySeverity: { error: 0, warning: 0, info: 0 },
    stats: {
      inputRepos: 1,
      recoveredRepos: 1,
      droppedRepos: 0,
      duplicatesMerged: 0,
      danglingListsFixed: 0,
      secretsRedacted: 0,
      prototypeKeysStripped: 0,
    },
    repaired: repairedArchive(),
    summaryText: "Backup repaired: 1 repositories recovered, 0 broken entries dropped.",
    ...overrides,
  };
}

function reportWithIssues(): BackupDoctorReportView {
  return report({
    healthScore: 46,
    issues: [
      { code: "invalid_repo", severity: "error", path: "repos[2]", message: "A repository entry is not an object." },
      { code: "duplicate_repo", severity: "warning", path: "repos[3]", message: "A duplicate repository was merged." },
      { code: "schema_hint", severity: "info", path: "$", message: "The backup uses an older schema version." },
    ],
    countsBySeverity: { error: 1, warning: 1, info: 1 },
    summaryText: "Backup repaired: 2 repositories recovered, 1 broken entries dropped.",
  });
}

function fakeFile(name: string, size: number, text: string | (() => string)): File {
  return {
    name,
    size,
    type: "application/json",
    text: async () => (typeof text === "function" ? text() : text),
  } as unknown as File;
}

function setup(overrides: Partial<BackupDoctorModalProps> = {}) {
  const props = {
    open: true,
    locale: "en",
    onDiagnose: vi.fn((_raw: string, _options: { redactSecrets: boolean }): BackupDoctorReportView =>
      report(),
    ),
    onImportRepaired: vi.fn(),
    onDownloadRepaired: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  const view = render(<BackupDoctorModal {...props} />);
  const update = (next: Partial<BackupDoctorModalProps>) =>
    view.rerender(<BackupDoctorModal {...props} {...next} />);
  return { ...props, update };
}

const flush = () => act(async () => {});

const byId = (id: string) => screen.getByTestId(id);
const maybeById = (id: string) => screen.queryByTestId(id);
const textarea = () => screen.getByTestId("backup-doctor-textarea") as HTMLTextAreaElement;
const fileInput = () => screen.getByTestId("backup-doctor-file") as HTMLInputElement;
const redactBox = () => screen.getByTestId("backup-doctor-redact") as HTMLInputElement;
const downloadButton = () => screen.getByTestId("backup-doctor-download") as HTMLButtonElement;
const importButton = () => screen.getByTestId("backup-doctor-import") as HTMLButtonElement;

function paste(value: string) {
  fireEvent.change(textarea(), { target: { value } });
}

async function chooseFile(file: File) {
  fireEvent.change(fileInput(), { target: { files: [file] } });
  await flush();
}

/* -------------------------------------------------------------------------- */

describe("BackupDoctorModal: opening and closing", () => {
  it("renders nothing while closed", () => {
    setup({ open: false });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toBe("");
  });

  it("is a labelled modal dialog", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: "Backup health studio" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("closes on Escape", () => {
    const { onClose } = setup();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with the close button", () => {
    const { onClose } = setup();
    fireEvent.click(byId("backup-doctor-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a backdrop click but not on a click inside", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(byId("backup-doctor-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the dialog and gives it back on close", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { update } = setup();
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    update({ open: false });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("keeps Tab inside the dialog", () => {
    setup();
    paste(GOOD_BACKUP);
    const last = importButton();
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(byId("backup-doctor-close"));
  });

  it("shows the idle state before anything is pasted", () => {
    setup();
    expect(byId("backup-doctor-idle")).toBeTruthy();
    expect(maybeById("backup-doctor-report")).toBeNull();
  });
});

describe("BackupDoctorModal: privacy and input", () => {
  it("shows the on-device privacy badge", () => {
    setup();
    expect(byId("backup-doctor-privacy").textContent).toContain(
      "100% on-device check",
    );
  });

  it("turns the redaction checkbox on by default", () => {
    setup();
    expect(redactBox().checked).toBe(true);
  });

  it("labels the redaction checkbox", () => {
    setup();
    expect(byId("backup-doctor-redact").closest("label")?.textContent).toContain(
      "Redact suspected secrets automatically",
    );
  });

  it("diagnoses pasted JSON right away", () => {
    const { onDiagnose } = setup();
    paste(GOOD_BACKUP);
    expect(onDiagnose).toHaveBeenCalledTimes(1);
    expect(byId("backup-doctor-report")).toBeTruthy();
  });

  it("hands the pasted text and the redaction flag to the doctor", () => {
    const { onDiagnose } = setup();
    paste(GOOD_BACKUP);
    expect(onDiagnose).toHaveBeenCalledWith(GOOD_BACKUP, { redactSecrets: true });
  });

  it("runs the doctor again when the redaction is switched off", () => {
    const { onDiagnose } = setup();
    paste(GOOD_BACKUP);
    fireEvent.click(redactBox());
    expect(onDiagnose).toHaveBeenCalledTimes(2);
    expect(onDiagnose).toHaveBeenLastCalledWith(GOOD_BACKUP, { redactSecrets: false });
  });

  it("runs the doctor again when the redaction is switched back on", () => {
    const { onDiagnose } = setup();
    paste(GOOD_BACKUP);
    fireEvent.click(redactBox());
    fireEvent.click(redactBox());
    expect(onDiagnose).toHaveBeenCalledTimes(3);
    expect(onDiagnose).toHaveBeenLastCalledWith(GOOD_BACKUP, { redactSecrets: true });
  });

  it("reads a .json file into the input", async () => {
    const { onDiagnose } = setup();
    await chooseFile(fakeFile("backup.json", GOOD_BACKUP.length, GOOD_BACKUP));
    expect(onDiagnose).toHaveBeenCalledWith(GOOD_BACKUP, { redactSecrets: true });
    expect(textarea().value).toBe(GOOD_BACKUP);
  });

  it("shows the name of the file that was read", async () => {
    setup();
    await chooseFile(fakeFile("my-backup.json", GOOD_BACKUP.length, GOOD_BACKUP));
    expect(byId("backup-doctor-source").textContent).toContain("my-backup.json");
  });

  it("refuses a file that is not a .json backup", async () => {
    const { onDiagnose } = setup();
    await chooseFile(fakeFile("backup.txt", 10, GOOD_BACKUP));
    expect(onDiagnose).not.toHaveBeenCalled();
    expect(byId("backup-doctor-notice").textContent).toContain("Please choose a .json");
  });

  it("refuses a file larger than 32 MiB without reading it", async () => {
    const { onDiagnose } = setup();
    let read = false;
    const file = fakeFile("huge.json", BACKUP_DOCTOR_MAX_BYTES + 1, () => {
      read = true;
      return "";
    });
    await chooseFile(file);
    expect(read).toBe(false);
    expect(onDiagnose).not.toHaveBeenCalled();
    expect(byId("backup-doctor-notice").textContent).toContain("32 MiB");
  });

  it("uses a 32 MiB limit", () => {
    expect(BACKUP_DOCTOR_MAX_BYTES).toBe(32 * 1024 * 1024);
  });

  it("warns instead of crashing when the file cannot be read", async () => {
    setup();
    await chooseFile(fakeFile("broken.json", 10, () => {
      throw new Error("unreadable");
    }));
    expect(byId("backup-doctor-notice").textContent).toContain("could not be read");
  });

  it("clears the report when the input is emptied", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-report")).toBeTruthy();
    paste("");
    expect(maybeById("backup-doctor-report")).toBeNull();
    expect(byId("backup-doctor-idle")).toBeTruthy();
  });

  it("falls back to the built-in doctor when the host has none", () => {
    setup({ onDiagnose: undefined });
    paste(BROKEN_BACKUP);
    expect(byId("backup-doctor-report")).toBeTruthy();
    expect(downloadButton().disabled).toBe(true);
  });

  it("falls back to the built-in doctor when the host doctor throws", () => {
    setup({
      onDiagnose: vi.fn(() => {
        throw new Error("boom");
      }),
    });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-report")).toBeTruthy();
    expect(byId("backup-doctor-diagnose-failed")).toBeTruthy();
  });
});

describe("BackupDoctorModal: health score and statistics", () => {
  it("shows the health score as a progress bar", () => {
    setup();
    paste(GOOD_BACKUP);
    const bar = byId("backup-doctor-health");
    expect(bar.getAttribute("role")).toBe("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("92");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  it("shows the score value next to the bar", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-health-value").textContent).toBe("92");
  });

  it("clamps a score above 100", () => {
    setup({ onDiagnose: vi.fn(() => report({ healthScore: 140 })) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-health").getAttribute("aria-valuenow")).toBe("100");
  });

  it("clamps a score below 0", () => {
    setup({ onDiagnose: vi.fn(() => report({ healthScore: -20 })) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-health").getAttribute("aria-valuenow")).toBe("0");
  });

  it("turns a NaN score into 0 instead of rendering NaN", () => {
    setup({ onDiagnose: vi.fn(() => report({ healthScore: Number.NaN })) });
    paste(GOOD_BACKUP);
    const value = byId("backup-doctor-health").getAttribute("aria-valuenow");
    expect(value).toBe("0");
    expect(String(value)).not.toContain("NaN");
  });

  it("labels the health state", () => {
    setup({ onDiagnose: vi.fn(() => report({ healthScore: 92 })) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-report").textContent).toContain("Healthy");
  });

  it("labels a damaged health state", () => {
    setup({ onDiagnose: vi.fn(() => report({ healthScore: 12 })) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-report").textContent).toContain("Needs repair");
  });

  it("shows the summary of the check", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-summary").textContent).toContain("1 repositories recovered");
  });

  it("shows every statistic of the check", () => {
    setup({
      onDiagnose: vi.fn(() =>
        report({
          stats: {
            inputRepos: 9,
            recoveredRepos: 6,
            droppedRepos: 3,
            duplicatesMerged: 2,
            danglingListsFixed: 1,
            secretsRedacted: 4,
            prototypeKeysStripped: 5,
          },
        }),
      ),
    });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-stat-input").textContent).toContain("9");
    expect(byId("backup-doctor-stat-recovered").textContent).toContain("6");
    expect(byId("backup-doctor-stat-dropped").textContent).toContain("3");
    expect(byId("backup-doctor-stat-merged").textContent).toContain("2");
    expect(byId("backup-doctor-stat-dangling").textContent).toContain("1");
    expect(byId("backup-doctor-stat-redacted").textContent).toContain("4");
    expect(byId("backup-doctor-stat-prototype").textContent).toContain("5");
  });

  it("names every statistic", () => {
    setup();
    paste(GOOD_BACKUP);
    const stats = byId("backup-doctor-stats");
    expect(stats.textContent).toContain("Repos recovered");
    expect(stats.textContent).toContain("Bad entries dropped");
    expect(stats.textContent).toContain("Duplicates merged");
    expect(stats.textContent).toContain("Dangling links fixed");
    expect(stats.textContent).toContain("Secrets redacted");
    expect(stats.textContent).toContain("Prototype keys stripped");
  });
});

describe("BackupDoctorModal: severity filters", () => {
  it("shows four severity pills", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-filters").querySelectorAll("button")).toHaveLength(4);
    expect(byId("backup-doctor-filter-all")).toBeTruthy();
    expect(byId("backup-doctor-filter-error")).toBeTruthy();
    expect(byId("backup-doctor-filter-warning")).toBeTruthy();
    expect(byId("backup-doctor-filter-info")).toBeTruthy();
  });

  it("marks the active pill with aria-pressed", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-filter-all").getAttribute("aria-pressed")).toBe("true");
    expect(byId("backup-doctor-filter-error").getAttribute("aria-pressed")).toBe("false");
  });

  it("moves the pressed state to the pill that was clicked", () => {
    setup();
    paste(GOOD_BACKUP);
    fireEvent.click(byId("backup-doctor-filter-error"));
    expect(byId("backup-doctor-filter-error").getAttribute("aria-pressed")).toBe("true");
    expect(byId("backup-doctor-filter-all").getAttribute("aria-pressed")).toBe("false");
  });

  it("counts the issues on every pill", () => {
    setup({ onDiagnose: vi.fn(() => reportWithIssues()) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-filter-all").textContent).toContain("3");
    expect(byId("backup-doctor-filter-error").textContent).toContain("1");
    expect(byId("backup-doctor-filter-warning").textContent).toContain("1");
    expect(byId("backup-doctor-filter-info").textContent).toContain("1");
  });

  it("shows every issue by default", () => {
    setup({ onDiagnose: vi.fn(() => reportWithIssues()) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-issues").querySelectorAll("li")).toHaveLength(3);
  });

  it("shows only the errors", () => {
    setup({ onDiagnose: vi.fn(() => reportWithIssues()) });
    paste(GOOD_BACKUP);
    fireEvent.click(byId("backup-doctor-filter-error"));
    const items = byId("backup-doctor-issues").querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-severity")).toBe("error");
  });

  it("shows only the warnings", () => {
    setup({ onDiagnose: vi.fn(() => reportWithIssues()) });
    paste(GOOD_BACKUP);
    fireEvent.click(byId("backup-doctor-filter-warning"));
    const items = byId("backup-doctor-issues").querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-severity")).toBe("warning");
  });

  it("shows only the notes", () => {
    setup({ onDiagnose: vi.fn(() => reportWithIssues()) });
    paste(GOOD_BACKUP);
    fireEvent.click(byId("backup-doctor-filter-info"));
    const items = byId("backup-doctor-issues").querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-severity")).toBe("info");
  });

  it("says when a filter has nothing waiting", () => {
    setup({
      onDiagnose: vi.fn(() =>
        report({
          issues: [{ code: "one", severity: "error", path: "repos[0]", message: "Broken entry." }],
          countsBySeverity: { error: 1, warning: 0, info: 0 },
        }),
      ),
    });
    paste(GOOD_BACKUP);
    fireEvent.click(byId("backup-doctor-filter-warning"));
    expect(byId("backup-doctor-no-findings")).toBeTruthy();
  });

  it("shows the severity, the path and the message of an issue", () => {
    setup({ onDiagnose: vi.fn(() => reportWithIssues()) });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-severity-0").textContent).toContain("Error");
    expect(byId("backup-doctor-path-0").textContent).toBe("repos[2]");
    expect(byId("backup-doctor-message-0").textContent).toContain("not an object");
  });

  it("shows a healthy state when there is nothing to fix", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-healthy").textContent).toContain("This backup is healthy");
    expect(maybeById("backup-doctor-issues")).toBeNull();
  });

  it("keeps the healthy state for an empty backup", () => {
    setup({ onDiagnose: undefined });
    paste(JSON.stringify({ schemaVersion: 1, repos: [], tastemakers: [], lists: [] }));
    expect(byId("backup-doctor-report")).toBeTruthy();
    expect(downloadButton().disabled).toBe(false);
  });
});

describe("BackupDoctorModal: repairing and importing", () => {
  it("disables the repair buttons for broken JSON", () => {
    setup({ onDiagnose: undefined });
    paste(BROKEN_BACKUP);
    expect(downloadButton().disabled).toBe(true);
    expect(importButton().disabled).toBe(true);
  });

  it("disables the repair buttons when the archive cannot be recovered", () => {
    setup({
      onDiagnose: vi.fn(() =>
        report({ validJson: true, canRecover: false, repaired: null }),
      ),
    });
    paste(GOOD_BACKUP);
    expect(downloadButton().disabled).toBe(true);
    expect(importButton().disabled).toBe(true);
  });

  it("disables the repair buttons when the repaired archive is missing", () => {
    setup({ onDiagnose: vi.fn(() => report({ repaired: null })) });
    paste(GOOD_BACKUP);
    expect(downloadButton().disabled).toBe(true);
    expect(importButton().disabled).toBe(true);
  });

  it("downloads the repaired archive as a .json file", () => {
    const { onDownloadRepaired } = setup();
    paste(GOOD_BACKUP);
    fireEvent.click(downloadButton());
    expect(onDownloadRepaired).toHaveBeenCalledTimes(1);
    const [jsonText, filename] = (onDownloadRepaired as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(typeof jsonText).toBe("string");
    expect(String(filename).endsWith(".json")).toBe(true);
    expect(JSON.parse(String(jsonText)).repos).toHaveLength(1);
  });

  it("hands the repaired archive to the import callback", async () => {
    const { onImportRepaired } = setup();
    paste(GOOD_BACKUP);
    await act(async () => {
      fireEvent.click(importButton());
    });
    expect(onImportRepaired).toHaveBeenCalledTimes(1);
    expect((onImportRepaired as ReturnType<typeof vi.fn>).mock.calls[0][0]).toEqual(
      repairedArchive(),
    );
  });

  it("waits for an async import before it finishes", async () => {
    let resolveImport: (() => void) | null = null;
    const onImportRepaired = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveImport = resolve;
        }),
    );
    setup({ onImportRepaired });
    paste(GOOD_BACKUP);
    await act(async () => {
      fireEvent.click(importButton());
    });
    expect(importButton().getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      if (resolveImport) resolveImport();
    });
    expect(importButton().getAttribute("aria-busy")).toBe("false");
  });

  it("reports a failed import", async () => {
    setup({
      onImportRepaired: vi.fn(() => Promise.reject(new Error("nope"))),
    });
    paste(GOOD_BACKUP);
    await act(async () => {
      fireEvent.click(importButton());
    });
    expect(byId("backup-doctor-import-error")).toBeTruthy();
  });

  it("does not import when the archive cannot be recovered", async () => {
    const { onImportRepaired } = setup({
      onDiagnose: vi.fn(() => report({ canRecover: false, repaired: null })),
    });
    paste(GOOD_BACKUP);
    fireEvent.click(importButton());
    expect(onImportRepaired).not.toHaveBeenCalled();
  });

  it("survives an import without a host handler", async () => {
    setup({ onImportRepaired: undefined });
    paste(GOOD_BACKUP);
    await act(async () => {
      fireEvent.click(importButton());
    });
    expect(byId("backup-doctor-notice").textContent).toContain("No import handler");
  });

  it("survives a download without a host handler", () => {
    setup({ onDownloadRepaired: undefined });
    paste(GOOD_BACKUP);
    expect(() => fireEvent.click(downloadButton())).not.toThrow();
  });

  it("survives a download handler that throws", () => {
    setup({
      onDownloadRepaired: vi.fn(() => {
        throw new Error("nope");
      }),
    });
    paste(GOOD_BACKUP);
    expect(() => fireEvent.click(downloadButton())).not.toThrow();
  });

  it("keeps the suspected secret out of the downloaded archive", () => {
    const { onDownloadRepaired } = setup({ onDiagnose: undefined });
    paste(SECRET_BACKUP);
    fireEvent.click(downloadButton());
    const call = (onDownloadRepaired as ReturnType<typeof vi.fn>).mock.calls[0];
    const jsonText = String(call[0]);
    expect(jsonText).not.toContain(FAKE_SECRET);
    expect(jsonText).toContain("[redacted]");
  });
});

describe("BackupDoctorModal: the built-in doctor", () => {
  it("never throws for broken JSON", () => {
    setup({ onDiagnose: undefined });
    expect(() => paste(BROKEN_BACKUP)).not.toThrow();
    expect(byId("backup-doctor-report")).toBeTruthy();
  });

  it("marks broken JSON as unrecoverable", () => {
    setup({ onDiagnose: undefined });
    paste(BROKEN_BACKUP);
    expect(byId("backup-doctor-health").getAttribute("aria-valuenow")).toBe("0");
    expect(downloadButton().disabled).toBe(true);
  });

  it("merges duplicate repositories", () => {
    setup({ onDiagnose: undefined });
    paste(
      JSON.stringify({
        repos: [
          { id: "one", fullName: "asterism/one" },
          { id: "one", fullName: "asterism/one" },
        ],
      }),
    );
    expect(byId("backup-doctor-stat-merged").textContent).toContain("1");
    expect(byId("backup-doctor-stat-recovered").textContent).toContain("1");
  });

  it("drops the broken entries", () => {
    setup({ onDiagnose: undefined });
    paste(JSON.stringify({ repos: [{ id: "one" }, "not an object", 42] }));
    expect(byId("backup-doctor-stat-dropped").textContent).toContain("2");
    expect(byId("backup-doctor-stat-recovered").textContent).toContain("1");
  });

  it("counts the redacted secrets", () => {
    setup({ onDiagnose: undefined });
    paste(SECRET_BACKUP);
    expect(byId("backup-doctor-stat-redacted").textContent).toContain("1");
  });

  it("keeps the suspected secret out of the report", () => {
    setup({ onDiagnose: undefined });
    paste(SECRET_BACKUP);
    expect(byId("backup-doctor-issues").textContent).not.toContain(FAKE_SECRET);
  });

  it("strips the prototype pollution keys", () => {
    setup({ onDiagnose: undefined });
    const polluted =
      '{"schemaVersion":1,"repos":[],"extra":{"__proto__":{"admin":true},"constructor":{"x":1}}}';
    paste(polluted);
    const value = byId("backup-doctor-stat-prototype").querySelector("dd")?.textContent;
    expect(value).toBe("2");
  });

  it("reports a healthy score for a perfect backup", () => {
    setup({ onDiagnose: undefined });
    paste(GOOD_BACKUP);
    expect(Number(byId("backup-doctor-health").getAttribute("aria-valuenow"))).toBeGreaterThan(85);
    expect(byId("backup-doctor-healthy")).toBeTruthy();
  });

  it("repairs a backup without a host handler", () => {
    const { onDownloadRepaired } = setup({ onDiagnose: undefined });
    paste(GOOD_BACKUP);
    fireEvent.click(downloadButton());
    const jsonText = String((onDownloadRepaired as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    const parsed = JSON.parse(jsonText);
    expect(parsed.repos).toHaveLength(1);
    expect(parsed.schemaVersion).toBe(1);
  });
});

describe("BackupDoctorModal: locales", () => {
  const cases: readonly { locale: string; title: string; redact: string; download: string }[] = [
    {
      locale: "zh-TW",
      title: "備份檔體檢工作室",
      redact: "自動遮罩疑似金鑰（預設開啟）",
      download: "下載修復後備份（.json）",
    },
    {
      locale: "zh-CN",
      title: "备份体检工作室",
      redact: "自动遮罩疑似密钥（默认开启）",
      download: "下载修复后备份（.json）",
    },
    {
      locale: "en",
      title: "Backup health studio",
      redact: "Redact suspected secrets automatically (on by default)",
      download: "Download repaired backup (.json)",
    },
    {
      locale: "ja",
      title: "バックアップ健診スタジオ",
      redact: "疑わしい秘密値を自動マスク（初期値はオン）",
      download: "修復済みバックアップをダウンロード（.json）",
    },
    {
      locale: "ko",
      title: "백업 건강 검사 스튜디오",
      redact: "의심되는 비밀값 자동 마스킹(기본 켜짐)",
      download: "복구된 백업 다운로드(.json)",
    },
  ];

  for (const entry of cases) {
    it("renders the whole " + entry.locale + " dialog", () => {
      setup({ locale: entry.locale });
      paste(GOOD_BACKUP);
      expect(byId("backup-doctor-dialog").textContent).toContain(entry.title);
      expect(byId("backup-doctor-redact").closest("label")?.textContent).toContain(entry.redact);
      expect(downloadButton().textContent).toContain(entry.download);
      expect(importButton().textContent).not.toBe("");
      expect(byId("backup-doctor-privacy").textContent).not.toBe("");
    });
  }

  it("falls back to English for an unknown locale", () => {
    setup({ locale: "fr-FR" });
    expect(byId("backup-doctor-dialog").textContent).toContain("Backup health studio");
  });

  it("falls back to English for an unknown language tag", () => {
    setup({ locale: "xx" });
    expect(byId("backup-doctor-dialog").textContent).toContain("Backup health studio");
  });

  it("maps zh-Hant to Traditional Chinese", () => {
    setup({ locale: "zh-Hant" });
    expect(byId("backup-doctor-dialog").textContent).toContain("備份檔體檢工作室");
  });

  it("maps zh-Hans to Simplified Chinese", () => {
    setup({ locale: "zh-Hans" });
    expect(byId("backup-doctor-dialog").textContent).toContain("备份体检工作室");
  });

  it("marks the language of the dialog", () => {
    setup({ locale: "ja" });
    expect(byId("backup-doctor-dialog").getAttribute("lang")).toBe("ja");
  });

  it("keeps the same controls in every locale", () => {
    for (const entry of cases) {
      cleanup();
      setup({ locale: entry.locale });
      paste(GOOD_BACKUP);
      expect(byId("backup-doctor-textarea")).toBeTruthy();
      expect(byId("backup-doctor-file")).toBeTruthy();
      expect(byId("backup-doctor-redact")).toBeTruthy();
      expect(byId("backup-doctor-filters")?.querySelectorAll("button")).toHaveLength(4);
    }
  });
});

describe("BackupDoctorModal: accessibility and layout", () => {
  it("uses a modal dialog role", () => {
    setup();
    const dialog = byId("backup-doctor-dialog");
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("names the dialog with its visible heading", () => {
    setup();
    const heading = screen.getByRole("heading", { name: "Backup health studio" });
    expect(heading.textContent).toBe("Backup health studio");
  });

  it("does not use dangerouslySetInnerHTML", () => {
    expect(readSource()).not.toContain("dangerouslySetInnerHTML");
  });

  it("renders issue messages as text and never as markup", () => {
    setup({
      onDiagnose: vi.fn(() =>
        report({
          issues: [
            {
              code: "markup",
              severity: "info",
              path: "$",
              message: "<b>not bold</b>",
            },
          ],
          countsBySeverity: { error: 0, warning: 0, info: 1 },
        }),
      ),
    });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-message-0").querySelector("b")).toBeNull();
    expect(byId("backup-doctor-message-0").textContent).toContain("<b>not bold</b>");
  });

  it("keeps the visible text inside the accessible name of every control", () => {
    setup();
    paste(GOOD_BACKUP);
    const controls = Array.from(
      screen.getByRole("dialog").querySelectorAll("button, input, textarea"),
    );
    for (const control of controls) {
      const visible = (control.textContent ?? "").trim();
      if (visible === "") continue;
      const label = control.getAttribute("aria-label");
      if (!label) continue;
      expect(label).toContain(visible);
    }
  });

  it("gives the close button an accessible name", () => {
    setup();
    expect(byId("backup-doctor-close").getAttribute("aria-label")).toBe("Close");
  });

  it("uses no hardcoded colors", () => {
    const source = readSource();
    expect(source).not.toContain("rgb(");
    expect(new RegExp("#[0-9a-fA-F]{3,8}").test(source)).toBe(false);
  });

  it("uses no hardcoded tailwind palette colors", () => {
    const source = readSource();
    const palettes = [
      "text-red-",
      "bg-red-",
      "text-blue-",
      "bg-blue-",
      "text-green-",
      "bg-green-",
      "text-yellow-",
      "bg-yellow-",
      "text-gray-",
      "bg-gray-",
      "text-slate-",
      "bg-slate-",
      "text-orange-",
      "bg-orange-",
      "text-purple-",
      "bg-purple-",
    ];
    for (const palette of palettes) {
      expect(source.includes(palette)).toBe(false);
    }
  });

  it("keeps the panel narrow-screen safe", () => {
    setup();
    const dialog = byId("backup-doctor-dialog");
    expect(dialog.className).toContain("min-w-0");
    expect(dialog.className).toContain("w-full");
    expect(dialog.className).toContain("max-w-[760px]");
  });

  it("guards the scroll area against horizontal overflow", () => {
    setup();
    const scroller = byId("backup-doctor-dialog").querySelector(".overflow-x-hidden");
    expect(scroller).toBeTruthy();
  });

  it("lets a long field path wrap instead of pushing the layout wide", () => {
    setup({
      onDiagnose: vi.fn(() =>
        report({
          issues: [
            {
              code: "long",
              severity: "error",
              path: "repos[0].metadata.some.very.long.field.name.that.keeps.going",
              message: "A long path.",
            },
          ],
          countsBySeverity: { error: 1, warning: 0, info: 0 },
        }),
      ),
    });
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-path-0").className).toContain("break-all");
  });

  it("announces the summary politely", () => {
    setup();
    paste(GOOD_BACKUP);
    expect(byId("backup-doctor-summary").getAttribute("role")).toBe("status");
  });

  it("limits the file picker to json files", () => {
    setup();
    expect(fileInput().getAttribute("accept")).toContain(".json");
  });

  it("exposes the progress range to assistive technology", () => {
    setup();
    paste(GOOD_BACKUP);
    const bar = byId("backup-doctor-health");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-labelledby")).toBeTruthy();
  });

  it("keeps the filter pills as real buttons", () => {
    setup();
    paste(GOOD_BACKUP);
    for (const id of ["all", "error", "warning", "info"]) {
      const pill = byId("backup-doctor-filter-" + id);
      expect(pill.tagName).toBe("BUTTON");
      expect(pill.getAttribute("aria-pressed")).not.toBeNull();
    }
  });
});
