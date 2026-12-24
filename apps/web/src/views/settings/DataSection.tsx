import { useEffect, useRef, type ChangeEvent } from "react";
import {
  ArrowCounterClockwise,
  DownloadSimple,
  UploadSimple,
} from "@phosphor-icons/react";
import type { AsterismState, RecoveryBackupInfo } from "@asterism/core";
import { downloadTextFile } from "../../lib/download";
import { requestSafetyConfirm } from "../../store/safetyDialog";
import type { ImportJson, Translator } from "./types";
import { SettingsGroup, SettingsRow } from "./controls";

interface DataSectionProps {
  tr: Translator;
  state: AsterismState;
  recoveryBackups: RecoveryBackupInfo[];
  onExportRecoveryBackup: (id: string) => void;
  onDiscardRecoveryBackup: (id: string) => void;
  onImportJson: ImportJson;
  /** True while the data from before the last import can still be brought back. */
  canRestorePreImport?: boolean;
  onRestorePreImport?: () => void;
  onResetDemo: () => void;
  onNotify: (msg: string) => void;
}

export function DataSection({
  tr,
  state,
  recoveryBackups,
  onExportRecoveryBackup,
  onDiscardRecoveryBackup,
  onImportJson,
  canRestorePreImport = false,
  onRestorePreImport,
  onResetDemo,
  onNotify,
}: DataSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoredRef = useRef(false);

  // Restoring removes its own row, so the keyboard focus moves to the import button.
  useEffect(() => {
    if (canRestorePreImport || !restoredRef.current) return;
    restoredRef.current = false;
    importButtonRef.current?.focus({ preventScroll: true });
  }, [canRestorePreImport]);

  const handleRestorePreImport = async () => {
    const confirmed = await requestSafetyConfirm({
      title: tr("settings.data.restorePreImportConfirmTitle"),
      body: tr("settings.data.restorePreImportConfirmBody"),
      confirmLabel: tr("settings.data.restorePreImportConfirmOk"),
      cancelLabel: tr("settings.data.resetConfirm.cancel"),
      tone: "danger",
    });
    if (!confirmed) return;
    restoredRef.current = true;
    onRestorePreImport?.();
  };

  const handleExport = () => {
    downloadTextFile({
      filename: `asterism-backup-${new Date().toISOString().slice(0, 10)}.json`,
      content: JSON.stringify(state, null, 2),
      mimeType: "application/json",
    });
    onNotify(tr("settings.data.exportedToast"));
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      void onImportJson(text);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tr("settings.data.importFailed"));
    } finally {
      e.target.value = "";
    }
  };

  return (
    <>
      <SettingsGroup title={tr("settings.data.title")} desc={tr("settings.data.desc")}>
        {/* The label keeps its full width; the two long buttons wrap instead. */}
        <div
          className="grid min-h-[52px] gap-x-6 gap-y-2 px-4 py-2.5 sm:grid-cols-[minmax(max-content,1fr)_minmax(0,auto)] sm:items-center"
          data-testid="settings-data-backup"
        >
          <span className="min-w-0 text-[13px] font-medium" title={tr("settings.data.backupLabel")}>
            {tr("settings.data.backupLabel")}
          </span>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <button type="button" onClick={handleExport} className="btn-secondary" style={{ height: 32 }}>
              <DownloadSimple size={14} weight="regular" />
              {tr("settings.data.export")}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              ref={importButtonRef}
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-secondary"
              style={{ height: 32 }}
            >
              <UploadSimple size={14} weight="regular" />
              {tr("settings.data.import")}
            </button>
          </div>
        </div>

        {canRestorePreImport && onRestorePreImport && (
          <SettingsRow
            label={tr("settings.data.restorePreImport")}
            desc={tr("settings.data.restorePreImportDesc")}
            control="fit"
            testId="restore-pre-import"
          >
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleRestorePreImport()}
                className="btn-secondary"
                style={{ height: 32 }}
              >
                <ArrowCounterClockwise size={14} weight="regular" />
                {tr("settings.data.restorePreImportBtn")}
              </button>
            </div>
          </SettingsRow>
        )}

        {recoveryBackups.length > 0 && (
          <div className="space-y-2 px-4 py-3" data-testid="recovery-backups">
            <h3 className="m-0 text-[13px] font-medium">{tr("settings.data.recovery.title")}</h3>
            <p className="m-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
              {tr("settings.data.recovery.desc")}
            </p>
            <ul className="m-0 list-none space-y-2 p-0">
              {recoveryBackups.map((backup) => (
                <li key={backup.id} className="flex flex-wrap items-center justify-end gap-2">
                  <span className="mr-auto text-[12.5px]">
                    {tr("settings.data.recovery.item", {
                      time: new Date(backup.savedAt).toLocaleString(),
                    })}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: 32 }}
                    onClick={() => onExportRecoveryBackup(backup.id)}
                  >
                    <DownloadSimple size={14} weight="regular" />
                    {tr("settings.data.recovery.export")}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ height: 32 }}
                    onClick={() => onDiscardRecoveryBackup(backup.id)}
                  >
                    {tr("settings.data.recovery.discard")}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title={tr("settings.data.dangerTitle")} tone="danger">
        <SettingsRow label={tr("settings.data.resetPrompt")} control="fit">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onResetDemo}
              className="btn-secondary"
              style={{ height: 32, color: "var(--status-danger)" }}
            >
              <ArrowCounterClockwise size={14} weight="regular" />
              {tr("settings.data.resetBtn")}
            </button>
          </div>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
