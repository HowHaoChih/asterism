// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureSyncFolder, readSyncFolderView, type SyncFolderStatus } from "../src/lib/desktopSyncFolder";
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
  expect(screen.queryByRole("alert")).toBeNull();
});

it("fills in a deep iCloud path verbatim and binds it only after confirmation", async () => {
  mock.invoke.mockResolvedValueOnce(deepPath).mockResolvedValueOnce({ ...bound, path: deepPath, automatic: false });
  const input = await openPanel();
  fireEvent.click(screen.getByRole("button", { name: "Choose folder…" }));

  await waitFor(() => expect(input.value).toBe(deepPath));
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
