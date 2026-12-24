import { useMemo } from "react";
import { buildLicenseNotices, type Repo, type SupportedLocale } from "@asterism/core";
import { LicenseNoticeModal } from "../../components/LicenseNoticeModal";
import type { LibraryEntry } from "./model";

interface LicenseNoticeHostProps {
  locale: SupportedLocale;
  /** The repositories of the current view, saved or only starred. */
  entries: readonly LibraryEntry[];
  /** Adds what the star list does not carry: the license and the website. */
  repos: Record<string, Repo>;
  onClose: () => void;
}

/** Groups the current view by license. Notes, tags, lists and curators are not even passed on. */
export function LicenseNoticeHost({ locale, entries, repos, onClose }: LicenseNoticeHostProps) {
  const inventory = useMemo(
    () =>
      buildLicenseNotices(
        entries.map(({ fullName, star }) => ({
          fullName,
          description: star.description,
          license: repos[fullName]?.license,
          homepage: repos[fullName]?.homepage,
        })),
      ),
    [entries, repos],
  );
  return <LicenseNoticeModal open locale={locale} inventory={inventory} onClose={onClose} />;
}
