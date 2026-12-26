import { useState, useSyncExternalStore } from "react";
import type { SupportedLocale } from "@asterism/core";
import type { SyncFolderCopy } from "./SyncFolderSection";
import { configureSyncFolder, readSyncFolderView, refreshSyncFolder, subscribeSyncFolder, syncFolder, syncFolderError } from "../../lib/desktopSyncFolder";
import { SettingsRow, Switch } from "./controls";

export default function SyncFolderPanel({ copy, locale }: { copy: SyncFolderCopy; locale: SupportedLocale }) {
  const { status, busy, error, synced } = useSyncExternalStore(subscribeSyncFolder, readSyncFolderView);
  const [edit, setEdit] = useState<string | null>(null);
  const currentPath = status?.path ?? "";
  const input = edit ?? currentPath;
  const tr = (key: keyof SyncFolderCopy, args: Record<string, string | number> = {}) =>
    copy[key].replace(/\{(\w+)\}/g, (slot, name: string) => String(args[name] ?? slot));
  const time = (value: number) => new Date(value).toLocaleString(locale);
  const problem = error ?? (status?.problem ? syncFolderError(status.problem) : undefined);

  return (
    <>
      <form className="space-y-2 px-4 py-3" onSubmit={(event) => {
        event.preventDefault();
        void configureSyncFolder({ action: "bind", path: input });
      }}>
        <label htmlFor="sync-folder-path" className="block text-[13px] font-medium">{tr("path")}</label>
        <input
          id="sync-folder-path"
          className="field-input w-full"
          value={input}
          onChange={(event) => setEdit(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="sync-folder-path-hint"
        />
        <p id="sync-folder-path-hint" className="text-[12px] text-[var(--ink-muted)]">{tr("hint")}</p>
        <div className="settings-actions">
          <button type="submit" className="btn-secondary" disabled={busy || !input || input === currentPath}>
            {tr(currentPath ? "change" : "bind")}
          </button>
          {currentPath && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
              setEdit(null);
              void configureSyncFolder({ action: "clear" });
            }}>
              {tr("clear")}
            </button>
          )}
        </div>
      </form>
      {currentPath && (
        <>
          <SettingsRow label={tr("auto")} desc={tr("autoDesc")} control="fit">
            <Switch aria-label={tr("auto")} checked={status?.automatic ?? false} disabled={busy}
              onChange={(event) => void configureSyncFolder({ action: "automatic", enabled: event.target.checked })} />
          </SettingsRow>
          <div className="space-y-2 px-4 py-3">
            <div className="settings-actions">
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void syncFolder()}>
                {tr("sync")}
              </button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => void refreshSyncFolder()}>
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
