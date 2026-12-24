import { useMemo, useSyncExternalStore } from "react";
import { GitHubApiError, type ContributionRepo, type SupportedLocale } from "@asterism/core";
import { ContributionRadarModal } from "../../components/ContributionRadarModal";
import { translateError } from "../../i18n/coreErrors";
import { scanContributions } from "../../lib/contributionScan";
import { getGithubSearch, subscribeGithubSearch } from "../../store/githubSearch";
import {
  getLibrarySource,
  subscribeLibrarySource,
  type LibrarySource,
} from "../../store/librarySource";
import { buildUnifiedStarLibrary } from "../../store/starCollections";

/** What the reader starred on GitHub, without notes and tags and without what is only kept here. */
export function contributionStars(source: LibrarySource): ContributionRepo[] {
  return buildUnifiedStarLibrary(source)
    .filter((item) => item.fromGithubStar)
    .map((item) => {
      const repo = Object.hasOwn(source.repos, item.fullName) ? source.repos[item.fullName] : undefined;
      return {
        fullName: item.fullName,
        language: item.language,
        topics: item.topics,
        archived: item.archived,
        openIssues: repo?.openIssues ?? null,
        pushedAt: repo?.pushedAt ?? null,
      };
    });
}

interface ContributionRadarHostProps {
  locale: SupportedLocale;
  demo: boolean;
  onOpenSettings?: () => void;
  onClose: () => void;
}

/** Connects the radar to the starred library and the GitHub connection. */
export function ContributionRadarHost({ locale, demo, onOpenSettings, onClose }: ContributionRadarHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const search = useSyncExternalStore(subscribeGithubSearch, getGithubSearch);
  const starred = useMemo(() => (source ? contributionStars(source) : []), [source]);
  return (
    <ContributionRadarModal
      locale={locale}
      starred={starred}
      scan={search && !demo ? (scope, signal) => scanContributions(search, starred, scope, signal) : undefined}
      blocked={demo ? "demo" : "disconnected"}
      describeError={(error) => {
        const kind = error instanceof GitHubApiError ? error.kind : "other";
        if (kind === "network") return { kind: "offline" };
        if (kind === "rate_limit") return { kind: "rateLimited" };
        return { kind: "failed", text: translateError(locale, error) };
      }}
      onOpenSettings={onOpenSettings}
      onClose={onClose}
    />
  );
}
