import { useCallback, useRef } from "react";
import {
  diagnoseAndRepairBackupArchive,
  type AsterismState,
  type BackupDoctorReport,
  type SupportedLocale,
} from "@asterism/core";
import { BackupDoctorModal, type BackupDoctorReportView } from "../../components/BackupDoctorModal";
import { downloadTextFile } from "../../lib/download";
import { canShareFileOnMobile, shareOrDownloadTextFile } from "../../lib/mobileShare";
import { isEmptyArchive, repairedImportText } from "../../store/backupDoctorImport";
import type { ImportJson } from "./types";

const NOTHING_FOUND: Record<SupportedLocale, string> = {
  "zh-TW": "這份 JSON 裡找不到專案、清單或策展人，沒有可以還原的內容。請確認選到的是 Asterism 的備份檔。",
  "zh-CN": "这份 JSON 里找不到项目、清单或策展人，没有可以还原的内容。请确认选择的是 Asterism 的备份文件。",
  en: "This JSON holds no projects, lists or curators, so there is nothing to restore. Check that it is an Asterism backup.",
  ja: "この JSON にはプロジェクト、リスト、キュレーターが見つからず、復元できる内容がありません。Asterism のバックアップか確認してください。",
  ko: "이 JSON에는 프로젝트, 목록, 큐레이터가 없어 복원할 내용이 없습니다. Asterism 백업 파일인지 확인하세요.",
};

export interface BackupDoctorHostProps {
  state: AsterismState;
  locale: SupportedLocale;
  onImportJson: ImportJson;
  onImported: () => void;
  onClose: () => void;
}

/** Runs the doctor for the dialog and hands its result to the download and the JSON import. */
export function BackupDoctorHost({
  state,
  locale,
  onImportJson,
  onImported,
  onClose,
}: BackupDoctorHostProps) {
  /** The report on screen. The dialog only knows its project list, not the whole backup. */
  const reportRef = useRef<BackupDoctorReport | null>(null);

  const handleDiagnose = useCallback(
    (rawJson: string, { redactSecrets }: { redactSecrets: boolean }): BackupDoctorReportView => {
      reportRef.current = null;
      const report = diagnoseAndRepairBackupArchive(rawJson, { locale, redactSecrets });
      reportRef.current = report;
      if (!isEmptyArchive(report)) return report;
      const message = NOTHING_FOUND[locale];
      return {
        ...report,
        canRecover: false,
        healthScore: 0,
        issues: [{ code: "nothing_to_restore", severity: "error", path: "root", message }, ...report.issues],
        summaryText: message,
      };
    },
    [locale],
  );

  const handleDownload = (jsonText: string, filename: string) => {
    const full = reportRef.current?.repairedState;
    const options = {
      filename,
      content: full ? JSON.stringify(full, null, 2) : jsonText,
      mimeType: "application/json",
    };
    if (canShareFileOnMobile()) return shareOrDownloadTextFile(options);
    downloadTextFile(options);
  };

  const handleImport = async () => {
    const text = reportRef.current && repairedImportText(state, reportRef.current);
    if (!text) throw new Error("nothing to import");
    const outcome = await onImportJson(text);
    // The dialog then says that the import failed and stays open.
    if (outcome && !outcome.ok) throw new Error(outcome.error);
    onImported();
  };

  return (
    <BackupDoctorModal
      open
      locale={locale}
      onDiagnose={handleDiagnose}
      onDownloadRepaired={handleDownload}
      onImportRepaired={handleImport}
      onClose={onClose}
    />
  );
}
