import { useMemo } from "react";
import {
  buildSbomInventory,
  readManifestProject,
  sbomDependenciesFromReport,
  type SbomLibraryRepo,
  type SupportedLocale,
} from "@asterism/core";
import { SbomStudioModal } from "./SbomStudioModal";
import type { StackManifestReportView } from "./StackManifestModal";

interface SbomStudioHostProps {
  locale: SupportedLocale;
  /** The matcher's report about `manifest`. */
  report: StackManifestReportView;
  manifest: string;
  /** Licenses and archive states come from here. */
  library: readonly SbomLibraryRepo[];
  onClose: () => void;
}

/** Turns a matched manifest into a bill of materials. Nothing leaves the device. */
export function SbomStudioHost({ locale, report, manifest, library, onClose }: SbomStudioHostProps) {
  const inventory = useMemo(() => {
    const { name, version } = readManifestProject(manifest, report.ecosystem);
    return buildSbomInventory(sbomDependenciesFromReport(report, library), {
      projectName: name,
      projectVersion: version,
    });
  }, [report, manifest, library]);
  return <SbomStudioModal open locale={locale} inventory={inventory} onClose={onClose} />;
}
