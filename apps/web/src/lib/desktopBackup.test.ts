import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TauriInvoke } from "../adapters/tauri";
import {
  isValidDesktopBackupId,
  listDesktopStateBackups,
  openDesktopBackupsFolder,
} from "./desktopBackup";

describe("desktopBackup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates generated snapshot ids and rejects traversal inputs", () => {
    expect(isValidDesktopBackupId("state-backup-1700000000000.json")).toBe(true);
    expect(isValidDesktopBackupId("state-backup-1700000000000-12.json")).toBe(true);
    expect(isValidDesktopBackupId("state-backup-17000000000000000-9999.json")).toBe(true);

    for (const bad of [
      "",
      "../state-backup-1700000000000.json",
      "..\\state-backup-1700000000000.json",
      "state-backup-1700000000000.json\0",
      "state-backup-123.json",
      "state-backup-1700000000000-12345.json",
      "state.json",
    ]) {
      expect(isValidDesktopBackupId(bad), bad).toBe(false);
    }
  });

  it("returns unavailable outside Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    await expect(listDesktopStateBackups()).resolves.toBeNull();
    await expect(openDesktopBackupsFolder()).resolves.toEqual({
      ok: false,
      code: "backup_unavailable",
      message: "State backups need the desktop app.",
    });
  });

  it("invokes open_backups_folder and parses structured backup error codes", async () => {
    const okInvoke = vi.fn(async () => undefined) as unknown as TauriInvoke;
    await expect(openDesktopBackupsFolder(okInvoke)).resolves.toEqual({ ok: true });
    expect(okInvoke).toHaveBeenCalledExactlyOnceWith("open_backups_folder");

    const linkRefused = vi.fn(async () => {
      throw new Error("backup_link_refused: symbolic links are not allowed");
    }) as unknown as TauriInvoke;
    await expect(openDesktopBackupsFolder(linkRefused)).resolves.toEqual({
      ok: false,
      code: "backup_link_refused",
      message: "symbolic links are not allowed",
    });

    const unexpected = vi.fn(async () => {
      throw "ipc closed";
    }) as unknown as TauriInvoke;
    await expect(openDesktopBackupsFolder(unexpected)).resolves.toEqual({
      ok: false,
      code: "backup_failed",
      message: "ipc closed",
    });
  });
});
