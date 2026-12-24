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
 * The weekly brief of everything the radar knows. The radar has a card for each repository with a
 * release in the last 90 days, and a short release history of each repository it could read. Data
 * from before the history can hold a tag without a date: such a repository joins the brief as one
 * to audit. Repositories that never published a release, or could not be read, say nothing about
 * maintenance and stay out.
 */
export function radarCadenceReport(
  radar: ReleaseRadarState | undefined,
  locale: SupportedLocale,
  now: Date = new Date(),
): WeeklyUpgradeBriefReport {
  const seen = radar?.seen ?? {};
  const onRadar = new Set<string>();
  const series: RepoReleaseSeriesInput[] = [];
  for (const item of radar?.items ?? []) {
    const key = repoKey(item.fullName);
    onRadar.add(key);
    const tier = releaseTier(item);
    series.push({
      fullName: item.fullName,
      currentVersionTag: item.previousTag,
      latestTag: item.tagName,
      releases: [
        ...(seen[key]?.releases ?? []).filter((release) => release.tagName !== item.tagName),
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

  const undatedTags = new Map<string, string>();
  for (const [key, entry] of Object.entries(seen)) {
    if (!entry.lastSeenTag || onRadar.has(key)) continue;
    const releases = entry.releases ?? [];
    if (releases.length === 0) undatedTags.set(key, entry.lastSeenTag);
    series.push({
      fullName: entry.fullName ?? key,
      // Older than the radar window, so there is nothing new to move to.
      currentVersionTag: entry.lastSeenTag,
      latestTag: entry.lastSeenTag,
      releases,
    });
  }

  const report = analyzeReleaseCadence(series, { locale, now });
  // The engine only takes dated releases, but the last known tag is still worth showing.
  const withTag = (profile: RepoReleaseCadenceProfile): RepoReleaseCadenceProfile => {
    const tag = undatedTags.get(repoKey(profile.fullName));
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
