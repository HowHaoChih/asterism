import { useCallback, useMemo, useState } from "react";
import {
  buildNotesVaultExport,
  MAX_VAULT_REPOS,
  type SupportedLocale,
  type TriageBrief,
  type VaultNoteRepoInput,
} from "@asterism/core";
import { exportMarkdownVault, isTauriRuntime, openExportFolder } from "../../adapters/tauri";
import { mobilePlatform } from "../../lib/platform";
import {
  NotesVaultExportModal,
  notesVaultFilename,
  type NotesVaultExportModalProps,
  type VaultBuildResultView,
} from "../../components/NotesVaultExportModal";
import { downloadBlob } from "../../lib/download";
import type { LibraryEntry, Translate } from "./model";
import { zipTextFiles } from "./vaultZip";

interface VaultExportHostProps {
  tr: Translate;
  locale: SupportedLocale;
  /** The repositories of the current view, saved or only starred. */
  entries: readonly LibraryEntry[];
  briefs?: Readonly<Record<string, TriageBrief>>;
  onClose: () => void;
}

const EMPTY: VaultBuildResultView["files"] = [];

const saveToFolder: NotesVaultExportModalProps["onSaveToFolder"] = async ({ files }, title) => {
  const outcome = await exportMarkdownVault(files, title);
  if (!outcome.ok) throw new Error(outcome.code);
  return outcome;
};

const openFolder: NotesVaultExportModalProps["onOpenFolder"] = async (folderName) => {
  const outcome = await openExportFolder(folderName);
  if (!outcome.ok) throw new Error(outcome.code);
};

/** Builds the notes vault from the current view and downloads it as a ZIP archive. */
export function VaultExportHost({
  tr,
  locale,
  entries,
  briefs,
  onClose,
}: VaultExportHostProps) {
  // One timestamp per opening, so the download always equals the preview.
  const [openedAt] = useState(() => new Date());
  const repos = useMemo(
    () =>
      entries.map(({ star, note, tags, summary }): VaultNoteRepoInput => {
        const brief = briefs?.[star.fullName];
        // A heuristic brief is not an AI conclusion.
        const verdict = brief?.mode === "agent" ? tr(`drawer.verdict.${brief.verdict}`) : "";
        return {
          fullName: star.fullName,
          description: star.description,
          language: star.language,
          stars: star.stars ?? undefined,
          topics: star.topics,
          customTags: tags,
          personalNote: note,
          aiVerdict: [verdict, summary || (verdict && brief?.oneLiner)].filter(Boolean).join("\n"),
          decidedAt: star.keptAt ?? star.starredAt,
        };
      }),
    [briefs, entries, tr],
  );

  const build = useCallback<NotesVaultExportModalProps["onBuildVault"]>(
    ({ includeNotes, ...options }) => {
      const input = includeNotes ? repos : repos.map((repo) => ({ ...repo, personalNote: null }));
      const { files, stats } = buildNotesVaultExport(input, {
        ...options,
        generatedAt: openedAt.toISOString(),
        maxRepos: MAX_VAULT_REPOS,
      });
      // An index of nothing is not worth a download.
      return stats.repoPageCount > 0
        ? { files, stats }
        : { files: EMPTY, stats: { ...stats, totalFiles: 0 } };
    },
    [openedAt, repos],
  );

  return (
    <NotesVaultExportModal
      open
      locale={locale}
      onBuildVault={build}
      onDownloadAll={({ files }, title) =>
        downloadBlob({
          filename: notesVaultFilename(title).replace(/\.md$/, ".zip"),
          blob: new Blob([zipTextFiles(files, openedAt)], { type: "application/zip" }),
        })
      }
      onSaveToFolder={isTauriRuntime() && !mobilePlatform() ? saveToFolder : undefined}
      onOpenFolder={isTauriRuntime() && !mobilePlatform() ? openFolder : undefined}
      onClose={onClose}
    />
  );
}
