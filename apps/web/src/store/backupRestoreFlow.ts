/**
 * What a native restore needs from the running store. The native command replaces the saved state
 * underneath this window, so unsaved changes are written first, and afterwards the window stops
 * saving and loads again.
 */
import type { SupportedLocale } from "@asterism/core";
import { holdBackHistory } from "../lib/backNavigation";

interface Autosave {
  /** Writes pending changes now. */
  flush: (ensureDurable?: boolean) => Promise<boolean | void>;
  /** Saves nothing more until the page is loaded again. */
  stop: () => void;
}

const RESTORED_KEY = "asterism:backup-restored";

let autosave: Autosave | null = null;

/** Called by the store. Returns a function that unregisters it. */
export function registerAutosave(next: Autosave): () => void {
  autosave = next;
  return () => {
    if (autosave === next) autosave = null;
  };
}

/** Writes pending changes, so that a snapshot holds what the reader sees. */
export async function flushAutosave(ensureDurable = false): Promise<boolean> {
  return (await autosave?.flush(ensureDurable)) ?? false;
}

/** Loads the restored state. The page confirms the restore once it is back. */
export function reloadAfterRestore(): void {
  autosave?.stop();
  try {
    window.sessionStorage.setItem(RESTORED_KEY, "1");
  } catch {
    // Only the confirmation is lost.
  }
  holdBackHistory();
  window.location.reload();
}

/** True once after a restore. */
export function takeRestoredFlag(): boolean {
  try {
    const restored = window.sessionStorage.getItem(RESTORED_KEY) !== null;
    window.sessionStorage.removeItem(RESTORED_KEY);
    return restored;
  } catch {
    return false;
  }
}

const RESTORED: Record<SupportedLocale, string> = {
  "zh-TW": "已還原快照。還原前的資料也保留為一份快照。",
  "zh-CN": "已还原快照。还原前的数据也保留为一份快照。",
  en: "Snapshot restored. The data from before is kept as a snapshot too.",
  ja: "スナップショットを復元しました。復元前のデータもスナップショットとして残っています。",
  ko: "스냅샷을 복원했습니다. 복원 전 데이터도 스냅샷으로 보관됩니다.",
};

export function formatBackupRestored(locale: SupportedLocale): string {
  return RESTORED[locale];
}
