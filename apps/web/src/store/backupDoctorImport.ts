/** Turns what the backup doctor repaired into a file the normal JSON import accepts. */
import type { AsterismState, BackupDoctorReport, NormalizedBackupArchive } from "@asterism/core";
import { createCollectionId, REPO_FULL_NAME_RE } from "./starCollections";
import { applyStarImport } from "./starManager";
import { addTastemakerState } from "./stateTransitions";

/** True when a report holds nothing that an import could bring back. */
export function isEmptyArchive(report: BackupDoctorReport): boolean {
  const { repaired, repairedState } = report;
  if (repairedState || !repaired) return false;
  return repaired.repos.length + repaired.tastemakers.length + repaired.lists.length === 0;
}

/**
 * A plain archive (projects, lists and curators, without the app's own data) is added to the
 * current data. Existing notes, tags, lists and decisions are never replaced.
 */
export function mergeRepairedArchive(
  state: AsterismState,
  archive: NormalizedBackupArchive,
  now: string,
): AsterismState {
  const collections = [
    ...new Set([...archive.lists, ...archive.repos.flatMap((repo) => repo.lists)]),
  ];
  let next = applyStarImport(
    state,
    {
      format: "unknown",
      entries: archive.repos
        .filter((repo) => REPO_FULL_NAME_RE.test(repo.fullName))
        .map(({ fullName, tags, lists, note }) => ({
          fullName,
          tags,
          collections: lists,
          note: note ?? "",
        })),
      collections,
      warnings: [],
      skippedCount: 0,
    },
    now,
    collections.map(() => createCollectionId()),
  ).state;
  for (const login of archive.tastemakers) {
    const added = addTastemakerState(next, login);
    if (added.status === "added") next = added.state;
  }
  return next;
}

/** The JSON to import: the repaired app backup itself, or the current data plus the archive. */
export function repairedImportText(
  state: AsterismState,
  report: BackupDoctorReport,
  now = new Date().toISOString(),
): string | null {
  if (report.repairedState) return JSON.stringify(report.repairedState);
  if (!report.repaired || isEmptyArchive(report)) return null;
  return JSON.stringify(mergeRepairedArchive(state, report.repaired, now));
}
