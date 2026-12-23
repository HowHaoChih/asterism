// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  BackupRestoreModal,
  type BackupDiffPreviewView,
  type BackupRestoreModalProps,
  type BackupSnapshotItem,
} from "../src/components/BackupRestoreModal";

afterEach(cleanup);

const T = 1_760_000_000_000;
const A = "state-backup-1760000000000.json";
const B = "state-backup-1759990000000.json";

const SNAPSHOTS: readonly BackupSnapshotItem[] = [
  { id: A, sizeBytes: 2048, createdUnixMs: T },
  { id: B, sizeBytes: 500, createdUnixMs: T - 10_000_000 },
];

function preview(overrides: Partial<BackupDiffPreviewView> = {}): BackupDiffPreviewView {
  return {
    risk: "safe",
    starsAdded: 12,
    starsRemoved: 3,
    starsUnchanged: 140,
    notesAdded: 4,
    notesRemoved: 5,
    notesModified: 6,
    tastemakersAdded: 7,
    tastemakersRemoved: 8,
    rulesAdded: 9,
    rulesRemoved: 10,
    summaryLine: "12 stars added",
    ...overrides,
  };
}

function deferred<T>() {
  let resolvePromise!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolvePromise = res;
    reject = rej;
  });
  return { promise, resolve: resolvePromise, reject };
}

function setup(overrides: Partial<BackupRestoreModalProps> = {}) {
  const props = {
    open: true,
    snapshots: SNAPSHOTS,
    locale: "en",
    onCreateSnapshot: vi.fn(),
    onInspectSnapshot: vi.fn((_id: string): BackupDiffPreviewView | Promise<BackupDiffPreviewView> => preview()),
    onRestoreSnapshot: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  const view = render(<BackupRestoreModal {...props} />);
  const update = (next: Partial<BackupRestoreModalProps>) =>
    view.rerender(<BackupRestoreModal {...props} {...next} />);
  return { ...props, update };
}

const flush = () => act(async () => {});
const radio = (id: string) =>
  screen.getByTestId(`backup-restore-item-${id}`).querySelector("input") as HTMLInputElement;
const pick = async (id: string) => {
  fireEvent.click(radio(id));
  await flush();
};
const button = (name: string) => screen.getByTestId(`backup-restore-${name}`) as HTMLButtonElement;
const submit = () => button("submit");
const confirmBox = () => screen.queryByTestId("backup-restore-confirm") as HTMLInputElement | null;
const text = (id: string) => screen.getByTestId(`backup-restore-${id}`).textContent ?? "";

describe("BackupRestoreModal: opening and closing", () => {
  it("renders nothing while closed", () => {
    setup({ open: false });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.textContent).toBe("");
  });

  it("is a labelled modal dialog", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: "Local snapshots and restore" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it("closes on Escape", () => {
    const { onClose } = setup();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with the close button and with Cancel", () => {
    const { onClose } = setup();
    fireEvent.click(button("close"));
    fireEvent.click(button("cancel"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes on a backdrop click but not on a click inside", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("backup-restore-backdrop"));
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
    const last = button("cancel");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(button("close"));
  });

  it("starts without a selection when it is opened again", async () => {
    const { update } = setup();
    await pick(A);
    update({ open: false });
    update({ open: true });
    expect(radio(A).checked).toBe(false);
    expect(screen.getByTestId("backup-restore-pick")).toBeTruthy();
  });
});

describe("BackupRestoreModal: creating snapshots", () => {
  it("guides an empty list to the first snapshot", () => {
    const { onCreateSnapshot } = setup({ snapshots: [] });
    expect(text("empty")).toContain("No snapshots yet");
    expect(screen.queryByTestId("backup-restore-submit")).toBeNull();
    expect(button("create").textContent).toBe("Create first snapshot");
    fireEvent.click(button("create"));
    expect(onCreateSnapshot).toHaveBeenCalledTimes(1);
  });

  it("creates a snapshot from the list", () => {
    const { onCreateSnapshot } = setup();
    expect(button("create").textContent).toBe("Create snapshot now");
    fireEvent.click(button("create"));
    expect(onCreateSnapshot).toHaveBeenCalledTimes(1);
  });

  it("ignores a second click while a snapshot is being created", async () => {
    const work = deferred<void>();
    const onCreateSnapshot = vi.fn(() => work.promise);
    setup({ onCreateSnapshot });
    act(() => {
      button("create").click();
      button("create").click();
    });
    expect(onCreateSnapshot).toHaveBeenCalledTimes(1);
    expect(button("create").disabled).toBe(true);
    await act(async () => work.resolve());
    expect(button("create").disabled).toBe(false);
  });

  it("disables creating and restoring while isCreating is set", async () => {
    const { update } = setup();
    await pick(A);
    expect(submit().disabled).toBe(false);
    update({ isCreating: true });
    expect(button("create").disabled).toBe(true);
    expect(button("create").textContent).toBe("Creating…");
    expect(submit().disabled).toBe(true);
  });

  it("reports a rejected creation without its technical details", async () => {
    setup({ onCreateSnapshot: vi.fn(() => Promise.reject(new Error("C:/secret/path"))) });
    fireEvent.click(button("create"));
    await flush();
    expect(text("error")).toBe("Could not create the snapshot. Try again.");
    expect(button("create").disabled).toBe(false);
  });
});

describe("BackupRestoreModal: snapshot list", () => {
  it("shows the time, size and id of each snapshot", () => {
    setup();
    const row = screen.getByTestId(`backup-restore-item-${A}`).textContent ?? "";
    expect(row).toContain(
      new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" }).format(new Date(T)),
    );
    expect(row).toContain("2 KB");
    expect(row).toContain(A);
  });

  it("sorts by time, marks the latest and keeps five", () => {
    const snapshots = [3, 1, 6, 2, 5, 4].map((n) => ({
      id: `s${n}`,
      sizeBytes: n,
      createdUnixMs: T + n,
    }));
    setup({ snapshots });
    const ids = screen.getAllByRole("radio").map((el) => (el as HTMLInputElement).value);
    expect(ids).toEqual(["s6", "s5", "s4", "s3", "s2"]);
    expect(screen.getByTestId("backup-restore-item-s6").textContent).toContain("Latest");
    expect(screen.getAllByText("Latest")).toHaveLength(1);
    expect(snapshots[0]?.id).toBe("s3");
  });

  it.each([
    [0, "0 B"],
    [1023, "1023 B"],
    [1024, "1 KB"],
    [1536, "1.5 KB"],
    [1024 * 1024 - 1, "1 MB"],
    [5.25 * 1024 * 1024, "5.3 MB"],
    [64 * 1024 * 1024, "64 MB"],
    [-1, "Unknown size"],
    [Number.NaN, "Unknown size"],
    [Number.POSITIVE_INFINITY, "Unknown size"],
  ])("formats %s bytes as %s", (sizeBytes, expected) => {
    setup({ snapshots: [{ id: "s", sizeBytes, createdUnixMs: T }] });
    expect(text("size-s")).toBe(expected);
  });

  it.each([Number.NaN, -5, 1e300])("survives the broken time %s", (createdUnixMs) => {
    setup({ snapshots: [{ id: "s", sizeBytes: 1, createdUnixMs }] });
    expect(text("item-s")).toContain("Unknown time");
  });

  it("drops duplicate and broken entries", () => {
    const snapshots = [SNAPSHOTS[0], SNAPSHOTS[0], null, { id: "", sizeBytes: 1, createdUnixMs: T }];
    setup({ snapshots: snapshots as unknown as BackupSnapshotItem[] });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });
});

describe("BackupRestoreModal: diff preview", () => {
  it("asks for a selection first", () => {
    const { onInspectSnapshot } = setup();
    expect(text("pick")).toContain("Select a snapshot");
    expect(submit().disabled).toBe(true);
    expect(onInspectSnapshot).not.toHaveBeenCalled();
  });

  it("shows a loading state until the async preview arrives", async () => {
    const work = deferred<BackupDiffPreviewView>();
    const onInspectSnapshot = vi.fn(() => work.promise);
    setup({ onInspectSnapshot });
    await pick(A);
    expect(onInspectSnapshot).toHaveBeenCalledWith(A);
    expect(screen.getByTestId("backup-restore-loading")).toBeTruthy();
    expect(submit().disabled).toBe(true);
    await act(async () => work.resolve(preview()));
    expect(screen.queryByTestId("backup-restore-loading")).toBeNull();
    expect(text("summary")).toBe("12 stars added");
    expect(submit().disabled).toBe(false);
  });

  it("shows every count under its own label", async () => {
    setup();
    await pick(A);
    expect(text("diff-stars")).toBe("Stars+ Added 12− Removed 3= Unchanged 140");
    expect(text("diff-notes")).toBe("Notes+ Added 4~ Modified 6− Lost 5");
    expect(text("diff-tastemakers")).toBe("Curators+ Added 7− Removed 8");
    expect(text("diff-rules")).toBe("Rules+ Added 9− Removed 10");
  });

  it("shows broken counts as zero", async () => {
    setup({ onInspectSnapshot: () => preview({ starsAdded: Number.NaN, starsRemoved: -4 }) });
    await pick(A);
    expect(text("diff-stars")).toContain("Added 0");
    expect(text("diff-stars")).toContain("Removed 0");
  });

  it.each([
    ["no_change", "No change", false],
    ["safe", "Safe", false],
    ["moderate", "Needs care", false],
    ["destructive", "High risk", true],
  ] as const)("labels the risk %s with text and a symbol", async (risk, label, needsConfirmation) => {
    setup({ onInspectSnapshot: () => preview({ risk }) });
    await pick(A);
    const badge = screen.getByTestId("backup-restore-risk");
    expect(badge.textContent).toBe(label);
    expect(badge.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(text("status")).toContain(label);
    expect(confirmBox() !== null).toBe(needsConfirmation);
    expect(submit().disabled).toBe(needsConfirmation);
  });

  it("ignores a late answer for a snapshot that is no longer selected", async () => {
    const first = deferred<BackupDiffPreviewView>();
    const second = deferred<BackupDiffPreviewView>();
    setup({ onInspectSnapshot: (id) => (id === A ? first.promise : second.promise) });
    await pick(A);
    await pick(B);
    await act(async () => second.resolve(preview({ risk: "destructive", summaryLine: "from B" })));
    await act(async () => first.resolve(preview({ risk: "safe", summaryLine: "from A" })));
    expect(text("summary")).toBe("from B");
    expect(submit().disabled).toBe(true);
  });

  it("does not compare again when the host re-renders with new callbacks", async () => {
    const { onInspectSnapshot, update } = setup();
    await pick(A);
    const other = vi.fn(() => preview());
    update({ onInspectSnapshot: other });
    await flush();
    expect(onInspectSnapshot).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });

  it("asks for confirmation when the preview fails, and can retry", async () => {
    const onInspectSnapshot = vi
      .fn<(id: string) => Promise<BackupDiffPreviewView>>()
      .mockRejectedValueOnce(new Error("disk path"))
      .mockResolvedValueOnce(preview());
    setup({ onInspectSnapshot });
    await pick(A);
    expect(text("no-preview")).toContain("effect of this restore is unknown");
    expect(document.body.textContent).not.toContain("disk path");
    expect(submit().disabled).toBe(true);
    fireEvent.click(confirmBox()!);
    expect(submit().disabled).toBe(false);
    fireEvent.click(button("retry"));
    await flush();
    expect(text("risk")).toBe("Safe");
    expect(confirmBox()).toBeNull();
  });

  it("treats a preview with an unknown risk as failed", async () => {
    setup({ onInspectSnapshot: () => ({ ...preview(), risk: "whatever" }) as unknown as BackupDiffPreviewView });
    await pick(A);
    expect(text("risk")).toBe("Unknown effect");
    expect(submit().disabled).toBe(true);
  });

  it("asks for confirmation when the host offers no preview", async () => {
    setup({ onInspectSnapshot: undefined });
    await pick(A);
    expect(text("no-preview")).toContain("No preview is available");
    expect(screen.queryByTestId("backup-restore-retry")).toBeNull();
    expect(submit().disabled).toBe(true);
  });
});

describe("BackupRestoreModal: restoring", () => {
  const destructive = () => preview({ risk: "destructive" });

  it("restores a safe snapshot directly", async () => {
    const { onRestoreSnapshot } = setup();
    await pick(B);
    fireEvent.click(submit());
    await flush();
    expect(onRestoreSnapshot).toHaveBeenCalledTimes(1);
    expect(onRestoreSnapshot).toHaveBeenCalledWith(B);
  });

  it("restores a destructive snapshot only after the box is ticked", async () => {
    const { onRestoreSnapshot } = setup({ onInspectSnapshot: destructive });
    await pick(A);
    fireEvent.click(submit());
    expect(onRestoreSnapshot).not.toHaveBeenCalled();
    fireEvent.click(confirmBox()!);
    fireEvent.click(submit());
    await flush();
    expect(onRestoreSnapshot).toHaveBeenCalledWith(A);
  });

  it("locks the restore again when the box is cleared", async () => {
    setup({ onInspectSnapshot: destructive });
    await pick(A);
    fireEvent.click(confirmBox()!);
    expect(submit().disabled).toBe(false);
    fireEvent.click(confirmBox()!);
    expect(submit().disabled).toBe(true);
  });

  it("forgets the confirmation when another snapshot is selected, also on the way back", async () => {
    setup({ onInspectSnapshot: destructive });
    await pick(A);
    fireEvent.click(confirmBox()!);
    await pick(B);
    expect(confirmBox()!.checked).toBe(false);
    expect(submit().disabled).toBe(true);
    await pick(A);
    expect(confirmBox()!.checked).toBe(false);
    expect(submit().disabled).toBe(true);
  });

  it("forgets the confirmation when the selected snapshot is rotated out", async () => {
    const { update } = setup({ onInspectSnapshot: destructive });
    await pick(B);
    fireEvent.click(confirmBox()!);
    update({ snapshots: [SNAPSHOTS[0]!] });
    await flush();
    expect(submit().disabled).toBe(true);
    update({ snapshots: SNAPSHOTS });
    await flush();
    expect(radio(B).checked).toBe(false);
    expect(confirmBox()).toBeNull();
  });

  it("disables everything that could interfere while isRestoring is set", async () => {
    const { update } = setup({ onInspectSnapshot: destructive });
    await pick(A);
    fireEvent.click(confirmBox()!);
    update({ isRestoring: true });
    expect(submit().disabled).toBe(true);
    expect(submit().textContent).toBe("Restoring…");
    expect(button("create").disabled).toBe(true);
    expect(radio(B).disabled).toBe(true);
    expect(confirmBox()!.disabled).toBe(true);
  });

  it("ignores a second click while a restore is running", async () => {
    const work = deferred<void>();
    const onRestoreSnapshot = vi.fn(() => work.promise);
    setup({ onRestoreSnapshot });
    await pick(A);
    act(() => {
      submit().click();
      submit().click();
    });
    expect(onRestoreSnapshot).toHaveBeenCalledTimes(1);
    await act(async () => work.resolve());
  });

  it("compares again and asks again after a restore", async () => {
    const onInspectSnapshot = vi.fn(destructive);
    setup({ onInspectSnapshot });
    await pick(A);
    fireEvent.click(confirmBox()!);
    fireEvent.click(submit());
    await flush();
    expect(onInspectSnapshot).toHaveBeenCalledTimes(2);
    expect(confirmBox()!.checked).toBe(false);
    expect(submit().disabled).toBe(true);
  });

  it("reports a rejected restore", async () => {
    setup({ onRestoreSnapshot: vi.fn(() => Promise.reject(new Error("boom"))) });
    await pick(A);
    fireEvent.click(submit());
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Could not restore the snapshot. Try again.");
    expect(submit().disabled).toBe(false);
  });

  it("shows the error message of the host, and none when it is empty", () => {
    const { update } = setup({ errorMessage: "Backup not found" });
    expect(screen.getByRole("alert").textContent).toBe("Backup not found");
    update({ errorMessage: null });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("BackupRestoreModal: languages, safety and accessibility", () => {
  it.each([
    ["zh-TW", "zh-TW", "還原此快照", "我了解此還原將移除部分現有資料並已自動備份現況"],
    ["zh-CN", "zh-CN", "还原此快照", "我了解此还原将移除部分现有数据并已自动备份现状"],
    ["en", "en", "Restore this snapshot", "I understand this restore removes some of my current data"],
    ["ja", "ja", "このスナップショットを復元", "現在の状態が自動でバックアップされる"],
    ["ko", "ko", "이 스냅샷 복원", "현재 상태가 자동으로 백업됨"],
    ["fr-FR", "en", "Restore this snapshot", "I understand"],
    ["ja-JP", "ja", "このスナップショットを復元", "理解しました"],
    ["zh-Hant-HK", "zh-TW", "還原此快照", "我了解"],
  ])("speaks %s", async (locale, lang, restoreLabel, confirmation) => {
    setup({ locale, onInspectSnapshot: () => preview({ risk: "destructive" }) });
    await pick(A);
    expect(screen.getByRole("dialog").getAttribute("lang")).toBe(lang);
    expect(submit().textContent).toBe(restoreLabel);
    expect(confirmBox()!.closest("label")?.textContent).toContain(confirmation);
  });

  it("renders hostile text as text", async () => {
    const hostile = '<img src=x onerror="alert(1)">';
    setup({
      snapshots: [{ id: hostile, sizeBytes: 1, createdUnixMs: T }],
      errorMessage: hostile,
      onInspectSnapshot: () => preview({ summaryLine: hostile }),
    });
    await pick(hostile);
    expect(document.querySelector("img")).toBeNull();
    expect(text("summary")).toBe(hostile);
    expect(text("error")).toBe(hostile);
  });

  it("never uses dangerouslySetInnerHTML", () => {
    const source = readFileSync(resolve(__dirname, "../src/components/BackupRestoreModal.tsx"), "utf8");
    expect(source).not.toContain("dangerouslySetInnerHTML");
  });

  it("gives every button a type, a visible focus ring and a name that contains its label", async () => {
    setup({ onInspectSnapshot: () => Promise.reject(new Error("no")) });
    await pick(A);
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(5);
    for (const element of buttons) {
      expect(element.getAttribute("type")).toBe("button");
      expect(element.className).toContain("focus-visible:outline");
      const visible = element.textContent ?? "";
      const name = element.getAttribute("aria-label") ?? visible;
      expect(name).not.toBe("");
      expect(name).toContain(visible);
    }
  });

  it("names the radios and the checkbox by their visible labels", async () => {
    setup({ onInspectSnapshot: () => preview({ risk: "destructive" }) });
    await pick(A);
    expect(screen.getByRole("radio", { name: new RegExp(A) })).toBe(radio(A));
    expect(screen.getByRole("checkbox", { name: /^I understand this restore/ })).toBe(confirmBox());
    expect(screen.getByRole("group", { name: "Recent snapshots" })).toBeTruthy();
  });
});
