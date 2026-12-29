// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureSyncFolder, readSyncFolderView, refreshSyncFolder, type SyncFolderStatus } from "../src/lib/desktopSyncFolder";
import SyncFolderSection from "../src/views/settings/SyncFolderSection";

const mock = vi.hoisted(() => ({ invoke: vi.fn(), desktop: true }));
vi.mock("../src/adapters/tauri", async (original) => ({
  ...(await original<typeof import("../src/adapters/tauri")>()),
  isTauriRuntime: () => mock.desktop,
  loadTauriInvoke: async () => mock.invoke,
}));

const bound: SyncFolderStatus = {
  path: "/Users/test/Original", automatic: true, exists: true, file: null,
  conflicts: 0, pendingConflicts: 0, syncedAt: null, problem: null,
};
const deepPath = "/Users/test/Library/Mobile Documents/com~apple~CloudDocs/測試/Deep Folder";

beforeEach(async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  mock.desktop = true;
  mock.invoke.mockReset().mockResolvedValue(bound);
  await configureSyncFolder({ action: "bind", path: bound.path! });
  mock.invoke.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.platform;
});

async function openPanel() {
  render(<SyncFolderSection locale="en" />);
  fireEvent.click(screen.getByRole("button", { name: "Manage folder · Sync Folder" }));
  return screen.findByRole<HTMLInputElement>("textbox", { name: "Folder path" });
}

it.each([
  ["en", /Compare the preferences/],
  ["zh-TW", /比對兩部裝置的偏好/],
  ["zh-CN", /比对两台设备的偏好/],
  ["ja", /両方の端末の設定を比較/],
  ["ko", /두 기기의 설정을 비교/],
] as const)("announces the preference comparison in %s", async (locale, message) => {
  mock.invoke.mockResolvedValueOnce({ ...bound, problem: "sync_folder_preferences_review" });
  await refreshSyncFolder();
  render(<SyncFolderSection locale={locale} />);
  fireEvent.click(screen.getByRole("button"));
  expect((await screen.findByRole("alert")).textContent).toMatch(message);
});

it("leaves the manual draft and saved sync status untouched on native cancellation", async () => {
  mock.invoke.mockResolvedValueOnce(null);
  const view = readSyncFolderView();
  const input = await openPanel();
  fireEvent.change(input, { target: { value: "/Users/test/Draft" } });
  const choose = screen.getByRole("button", { name: "Choose folder…" });
  fireEvent.click(choose);

  await waitFor(() => {
    expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("pick_sync_folder");
    expect(choose.getAttribute("aria-disabled")).toBe("false");
  });
  expect(input.value).toBe("/Users/test/Draft");
  expect(readSyncFolderView()).toBe(view);
  expect(document.activeElement).toBe(choose);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("clears the picker error on retry, blocks repeated activation and restores focus on cancel", async () => {
  const input = await openPanel();
  const choose = screen.getByRole("button", { name: "Choose folder…" });
  fireEvent.change(input, { target: { value: "/Users/test/Draft" } });
  mock.invoke.mockRejectedValueOnce("sync_folder_invalid_path");
  fireEvent.click(screen.getByRole("button", { name: "Change folder" }));
  const validation = await screen.findByRole("alert");
  expect(validation.textContent).toMatch(/System directories and links are blocked/);
  const view = readSyncFolderView();

  mock.invoke.mockRejectedValueOnce("sync_folder_picker_unavailable");
  fireEvent.click(choose);
  const pickerError = await screen.findByText(/picker could not open/);
  expect(document.activeElement).toBe(choose);
  expect(input.getAttribute("aria-describedby")).toBe(`sync-folder-path-hint ${pickerError.id}`);
  expect(choose.getAttribute("aria-describedby")).toBe(pickerError.id);

  let resolvePicker!: (selection: null) => void;
  const pending = new Promise<null>((resolve) => { resolvePicker = resolve; });
  mock.invoke.mockClear().mockReturnValueOnce(pending);
  act(() => {
    fireEvent.click(choose);
    fireEvent.click(choose);
  });
  await waitFor(() => expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("pick_sync_folder"));
  expect(choose.getAttribute("aria-disabled")).toBe("true");
  expect(screen.queryByText(/picker could not open/)).toBeNull();
  expect(input.getAttribute("aria-describedby")).toBe("sync-folder-path-hint");
  expect(choose.hasAttribute("aria-describedby")).toBe(false);
  expect(screen.getByRole("alert")).toBe(validation);
  choose.blur();
  await act(async () => resolvePicker(null));

  expect(choose.getAttribute("aria-disabled")).toBe("false");
  expect(document.activeElement).toBe(choose);
  expect(screen.getByRole("alert")).toBe(validation);
  expect(input.value).toBe("/Users/test/Draft");
  expect(readSyncFolderView()).toBe(view);
});

it("fills in a deep iCloud path verbatim and binds it only after confirmation", async () => {
  mock.invoke.mockResolvedValueOnce(deepPath).mockResolvedValueOnce({ ...bound, path: deepPath, automatic: false });
  const input = await openPanel();
  fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));

  await waitFor(() => expect(input.value).toBe(deepPath));
  expect(document.activeElement).toBe(input);
  expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("pick_sync_folder");
  expect(readSyncFolderView().status).toEqual(bound);

  fireEvent.click(screen.getByRole("button", { name: "Change folder" }));
  await waitFor(() => expect(readSyncFolderView().status?.path).toBe(deepPath));
  expect(mock.invoke.mock.calls).toEqual([
    ["pick_sync_folder"],
    ["configure_sync_folder", { change: { action: "bind", path: deepPath } }],
  ]);
});

it.each([
  ["sync_folder_invalid_path", /System directories and links are blocked/],
  ["sync_folder_missing", /files are downloaded/],
  ["sync_folder_io", /Check access and try again/],
  ["sync_folder_picker_unavailable", /picker could not open/],
] as const)("explains %s and keeps manual entry available", async (reason, message) => {
  mock.invoke.mockRejectedValueOnce(reason);
  const input = await openPanel();
  fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(message);
  expect(input.value).toBe(bound.path);
  expect(readSyncFolderView().status).toEqual(bound);
  expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("pick_sync_folder");
  fireEvent.change(input, { target: { value: "/Users/test/Manual" } });
  expect(input.value).toBe("/Users/test/Manual");
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each([
  ["Win32", true, ""],
  ["Linux x86_64", true, ""],
  ["MacIntel", true, "ios"],
  ["MacIntel", false, ""],
] as const)("keeps the picker off other runtimes (%s, native=%s, mobile=%s)", async (platform, native, mobile) => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  mock.desktop = native;
  if (mobile) document.documentElement.dataset.platform = mobile;
  const input = await openPanel();
  expect(input.readOnly).toBe(false);
  expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull();
});
