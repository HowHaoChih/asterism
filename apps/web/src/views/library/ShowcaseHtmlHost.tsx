import { useCallback, useMemo, useState } from "react";
import { buildCollectionShowcaseHtml, type Repo, type SupportedLocale } from "@asterism/core";
import {
  CollectionShowcaseHtmlModal,
  type ShowcaseHtmlBuildRequest,
  type ShowcaseModalRepoItem,
} from "../../components/CollectionShowcaseHtmlModal";
import type { LibraryEntry } from "./model";

interface ShowcaseHtmlHostProps {
  locale: SupportedLocale;
  /** The repositories of the current view, saved or only starred. */
  entries: readonly LibraryEntry[];
  repos: Record<string, Repo>;
  /** Suggested as the curator; only published when the reader ticks the box. */
  me: string;
  onClose: () => void;
}

/** Builds a public page from the current view. Notes, tags and briefs are not even passed on. */
export function ShowcaseHtmlHost({ locale, entries, repos, me, onClose }: ShowcaseHtmlHostProps) {
  // One timestamp per opening, so the download always equals the preview.
  const [generatedAt] = useState(() => new Date().toISOString());
  const items = useMemo(
    () =>
      entries.map(
        ({ fullName, star }): ShowcaseModalRepoItem => ({
          fullName,
          description: star.description,
          language: star.language,
          stars: star.stars,
          licenseSpdx: repos[fullName]?.license,
          topics: star.topics,
          archived: star.archived,
        }),
      ),
    [entries, repos],
  );
  const build = useCallback(
    (request: ShowcaseHtmlBuildRequest) =>
      buildCollectionShowcaseHtml(items, { ...request, locale, generatedAt }),
    [generatedAt, items, locale],
  );
  return (
    <CollectionShowcaseHtmlModal
      open
      locale={locale}
      repos={items}
      defaultCuratorHandle={me}
      onBuildHtml={build}
      onClose={onClose}
    />
  );
}
