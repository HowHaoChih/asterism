import {
  createDesktopStateBackup,
  isTauriRuntime,
  listDesktopStateBackups,
  loadTauriInvoke,
  readDesktopStateBackup,
  restoreDesktopStateBackup,
  type DesktopBackupContent,
  type DesktopBackupFailure,
  type DesktopBackupResult,
  type DesktopRestoreResult,
  type DesktopStateBackup,
  type TauriInvoke,
} from "../adapters/tauri";

export type {
  DesktopBackupContent,
  DesktopBackupFailure,
  DesktopBackupResult,
  DesktopRestoreResult,
  DesktopStateBackup,
};

/**
 * Matches `backup::parse_backup_id` in `apps/desktop/src-tauri/src/backup.rs`.
 * Accepts only app-generated snapshot names and rejects separators, `..`, or control characters.
 */
const BACKUP_ID_RE = /^state-backup-[0-9]{13,17}(?:-[0-9]{1,4})?\.json$/;

export function isValidDesktopBackupId(id: string): boolean {
  return BACKUP_ID_RE.test(id);
}

export type DesktopOpenBackupsFolderResult = { ok: true } | DesktopBackupFailure;

/**
 * Opens the desktop app's own `backups/` folder in the system file manager.
 * Outside the Tauri desktop shell this returns `backup_unavailable` without invoking native code.
 * Never rejects.
 */
export async function openDesktopBackupsFolder(
  source?: TauriInvoke,
): Promise<DesktopOpenBackupsFolderResult> {
  if (!source && !isTauriRuntime()) {
    return {
      ok: false,
      code: "backup_unavailable",
      message: "State backups need the desktop app.",
    };
  }
  try {
    const invoke = source ?? (await loadTauriInvoke());
    await invoke("open_backups_folder");
    return { ok: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const [, code, message] = /^(backup_[a-z_]+): ([\s\S]*)$/.exec(raw) ?? [];
    return code ? { ok: false, code, message } : { ok: false, code: "backup_failed", message: raw };
  }
}

export {
  createDesktopStateBackup,
  listDesktopStateBackups,
  readDesktopStateBackup,
  restoreDesktopStateBackup,
};
