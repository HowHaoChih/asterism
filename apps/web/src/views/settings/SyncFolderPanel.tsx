import { useRef, useState, useSyncExternalStore } from "react";
import type { SupportedLocale } from "@asterism/core";
import type { SyncFolderCopy } from "./SyncFolderSection";
import { isTauriRuntime, loadTauriInvoke } from "../../adapters/tauri";
import { configureSyncFolder, readSyncFolderView, refreshSyncFolder, subscribeSyncFolder, syncFolder, syncFolderError } from "../../lib/desktopSyncFolder";
import { isApplePlatform, mobilePlatform } from "../../lib/platform";
import { SettingsRow, Switch } from "./controls";

export default function SyncFolderPanel({ copy, locale }: { copy: SyncFolderCopy; locale: SupportedLocale }) {
  const { status, busy, error, synced } = useSyncExternalStore(subscribeSyncFolder, readSyncFolderView);
  const [edit, setEdit] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState<keyof SyncFolderCopy>();
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerPending = useRef(false);
  const canPick = isTauriRuntime() && !mobilePlatform() && isApplePlatform();
  const currentPath = status?.path ?? "";
  const input = edit ?? currentPath;
  const tr = (key: keyof SyncFolderCopy, args: Record<string, string | number> = {}) =>
    copy[key].replace(/\{(\w+)\}/g, (slot, name: string) => String(args[name] ?? slot));
  const time = (value: number) => new Date(value).toLocaleString(locale);
  const problem = error ?? (status?.problem ? syncFolderError(status.problem) : undefined);

  async function pickFolder(trigger: HTMLButtonElement) {
    if (pickerPending.current || readSyncFolderView().busy) return;
    pickerPending.current = true;
    setPicking(true);
    setPickerError(undefined);
    let focusTarget: HTMLElement | null = trigger;
    try {
      const invoke = await loadTauriInvoke();
      const path = await invoke<string | null>("pick_sync_folder");
      if (path === null) return;
      setEdit(path);
      focusTarget = inputRef.current;
    } catch (cause) {
      setPickerError(syncFolderError(cause, "pickerUnavailable"));
    } finally {
      pickerPending.current = false;
      setPicking(false);
      focusTarget?.focus({ preventScroll: true });
    }
  }

  return (
    <>
      <form className="space-y-2 px-4 py-3" onSubmit={(event) => {
        event.preventDefault();
        if (busy || picking || !input || input === currentPath) return;
        setPickerError(undefined);
        void configureSyncFolder({ action: "bind", path: input });
      }}>
        <label htmlFor="sync-folder-path" className="block text-[13px] font-medium">{tr("path")}</label>
        <input
          id="sync-folder-path"
          ref={inputRef}
          className="field-input w-full"
          value={input}
          onChange={(event) => {
            setEdit(event.target.value);
            setPickerError(undefined);
          }}
          readOnly={picking}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={pickerError ? "sync-folder-path-hint sync-folder-picker-error" : "sync-folder-path-hint"}
        />
        <p id="sync-folder-path-hint" className="text-[12px] text-[var(--ink-muted)]">{tr(canPick ? "pickerHint" : "hint")}</p>
        <div className="settings-actions">
          {canPick && (
            <button
              type="button"
              className="btn-secondary aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:shadow-none"
              aria-disabled={busy || picking}
              aria-describedby={pickerError ? "sync-folder-picker-error" : undefined}
              onClick={(event) => void pickFolder(event.currentTarget)}
            >
              {tr("choose")}
            </button>
          )}
          <button type="submit" className="btn-secondary" disabled={busy || picking || !input || input === currentPath}>
            {tr(currentPath ? "change" : "bind")}
          </button>
          {currentPath && (
            <button type="button" className="btn-secondary" disabled={busy || picking} onClick={() => {
              setEdit(null);
              setPickerError(undefined);
              void configureSyncFolder({ action: "clear" });
            }}>
              {tr("clear")}
            </button>
          )}
        </div>
        {pickerError && <p id="sync-folder-picker-error" role="alert" className="text-[13px] text-[var(--status-danger)]">{tr(pickerError)}</p>}
      </form>
      {currentPath && (
        <>
          <SettingsRow label={tr("auto")} desc={tr("autoDesc")} control="fit">
            <Switch aria-label={tr("auto")} checked={status?.automatic ?? false} disabled={busy || picking}
              onChange={(event) => void configureSyncFolder({ action: "automatic", enabled: event.target.checked })} />
          </SettingsRow>
          <div className="space-y-2 px-4 py-3">
            <div className="settings-actions">
              <button type="button" className="btn-primary" disabled={busy || picking} onClick={() => void syncFolder()}>
                {tr("sync")}
              </button>
              <button type="button" className="btn-secondary" disabled={busy || picking} onClick={() => void refreshSyncFolder()}>
                {tr("refresh")}
              </button>
            </div>
            <div role="status" className="space-y-1 text-[12px] text-[var(--ink-muted)]">
              {busy && <p>{tr("working")}</p>}
              {status?.file && <p>{tr("file", {
                time: status.file.modifiedAt !== null ? time(status.file.modifiedAt) : "—",
                size: status.file.bytes.toLocaleString(locale),
              })}</p>}
              {status?.exists && !status.file && !problem && <p>{tr("noFile")}</p>}
              {status?.syncedAt != null && <p>{tr("lastSync", { time: time(status.syncedAt) })}</p>}
              {Boolean(status?.pendingConflicts) && <p>{tr("pending", { count: status?.pendingConflicts ?? 0 })}</p>}
              {status && status.conflicts > 0 && status.pendingConflicts === 0 && <p>{tr("merged")}</p>}
              {synced === 0 && <p>{tr("done")}</p>}
            </div>
          </div>
        </>
      )}
      {problem && <p role="alert" className="px-4 py-3 text-[13px] text-[var(--status-danger)]">{tr(problem)}</p>}
    </>
  );
}
