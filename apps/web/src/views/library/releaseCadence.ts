import {
  analyzeReleaseCadence,
  parseSemverTag,
  type RepoReleaseCadenceProfile,
  type ReleaseRadarState,
  type RepoReleaseSeriesInput,
  type SupportedLocale,
  type WeeklyUpgradeBriefReport,
} from "@asterism/core";
import { repoKey } from "../../store/starCollections";
import { releaseTier } from "./model";
import { releaseReport } from "./releaseReport";

/**
 * The weekly brief of everything the radar knows. The radar keeps the latest release of each
 * repository, and only those of the last 90 days. A repository whose last known release is older
 * has a tag without a date: it joins the brief as one to audit. Repositories that never
 * published a release, or could not be read, say nothing about maintenance and stay out.
 */
export function radarCadenceReport(
  radar: ReleaseRadarState | undefined,
  locale: SupportedLocale,
  now: Date = new Date(),
): WeeklyUpgradeBriefReport {
  const dated = new Set<string>();
  const series: RepoReleaseSeriesInput[] = [];
  for (const item of radar?.items ?? []) {
    dated.add(repoKey(item.fullName));
    const tier = releaseTier(item);
    series.push({
      fullName: item.fullName,
      currentVersionTag: item.previousTag,
      releases: [
        {
          tagName: item.tagName,
          publishedAt: item.publishedAt,
          prerelease: item.isPrerelease,
          isSecurityAdvisory: releaseReport(item).impactLevel === "critical_security",
          // The same releases as the "major" and "breaking" badges of the cards.
          isBreaking: tier === "breaking" || tier === "major",
        },
      ],
    });
  }

  const quietTags = new Map<string, string>();
  for (const [key, seen] of Object.entries(radar?.seen ?? {})) {
    if (!seen.lastSeenTag || dated.has(key)) continue;
    quietTags.set(key, seen.lastSeenTag);
    series.push({ fullName: seen.fullName ?? key, releases: [] });
  }

  const report = analyzeReleaseCadence(series, { locale, now });
  // The engine only takes dated releases, but the last known tag is still worth showing.
  const withTag = (profile: RepoReleaseCadenceProfile): RepoReleaseCadenceProfile => {
    const tag = quietTags.get(repoKey(profile.fullName));
    if (!tag) return profile;
    const prerelease = Boolean(parseSemverTag(tag)?.prerelease.length);
    return { ...profile, latestReleaseTag: tag, latestStableTag: prerelease ? null : tag };
  };
  return {
    ...report,
    profiles: report.profiles.map(withTag),
    staleAuditRepos: report.staleAuditRepos.map(withTag),
  };
}
