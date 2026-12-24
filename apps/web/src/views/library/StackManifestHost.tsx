import { Suspense, useMemo, useRef, useState } from "react";
import {
  matchManifestAgainstLibrary,
  type StackStarredRepoInput,
  type SupportedLocale,
} from "@asterism/core";
import {
  StackManifestModal,
  type StackManifestReportView,
} from "../../components/StackManifestModal";
import { lazyView } from "../../lib/lazyView";

const SbomStudioHost = lazyView(() =>
  import("../../components/SbomStudioHost").then((m) => m.SbomStudioHost),
);

/**
 * The search text for a dependency nobody tracks: `owner/repo` where the name holds one, since
 * the library knows repositories and not packages.
 */
export function dependencyQuery(name: string): string {
  const [, repository] = /^github\.com\/([^/]+\/[^/]+)/i.exec(name) ?? [];
  // npm scopes are often the GitHub owner: `@vitejs/plugin-react` searches `vitejs/plugin-react`.
  return repository ?? name.replace(/^@/, "");
}

interface StackManifestHostProps {
  locale: SupportedLocale;
  /** The whole library, whatever the list on screen. */
  entries: ReadonlyArray<StackStarredRepoInput & { license?: string }>;
  onOpen: (fullName: string) => void;
  /** Searches for an untracked dependency. Without it the dialog only lists them. */
  onSearch?: (query: string) => void;
  onClose: () => void;
}

/** Connects the manifest dialog with the matcher and the library. Nothing leaves the device. */
export function StackManifestHost({
  locale,
  entries,
  onOpen,
  onSearch,
  onClose,
}: StackManifestHostProps) {
  const starred = useMemo(
    () => entries.map(({ fullName, stars, archived }) => ({ fullName, stars, archived })),
    [entries],
  );
  /** The text behind the report on screen; it names the project. */
  const analyzed = useRef("");
  const [sbom, setSbom] = useState<{ report: StackManifestReportView; manifest: string } | null>(null);
  const analyze = (content: string, filenameHint?: string): StackManifestReportView => {
    analyzed.current = content;
    const report = matchManifestAgainstLibrary(content, starred, { locale, filenameHint });
    // The matcher explains errors in English; the dialog has its own text. Only JSON can fail.
    return { ...report, parseError: report.parseError && "invalid_json" };
  };
  return (
    <>
      <StackManifestModal
        open
        locale={locale}
        onAnalyzeManifest={analyze}
        onOpenRepo={(fullName) => {
          onClose();
          onOpen(fullName);
        }}
        onSearchUntracked={
          onSearch &&
          ((name) => {
            onClose();
            onSearch(dependencyQuery(name));
          })
        }
        onExportSbom={(report) => setSbom({ report, manifest: analyzed.current })}
        onClose={onClose}
      />
      {sbom && (
        <Suspense fallback={null}>
          <SbomStudioHost
            locale={locale}
            {...sbom}
            library={entries}
            onClose={() => setSbom(null)}
          />
        </Suspense>
      )}
    </>
  );
}
