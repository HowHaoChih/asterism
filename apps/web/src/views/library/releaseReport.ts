import { analyzeReleaseImpact, type ReleaseImpactReport, type ReleaseRadarItem } from "@asterism/core";

/**
 * The impact report of a radar entry. The radar keeps only an excerpt, but looked for breaking
 * changes in the full notes: when the excerpt lost them they still count, so the report never
 * says less than the badge on the card. The dialog then lists them as "not listed".
 */
export function releaseReport(item: ReleaseRadarItem): ReleaseImpactReport {
  const report = analyzeReleaseImpact({
    repoFullName: item.fullName,
    tagName: item.tagName,
    previousTagName: item.previousTag,
    title: item.name,
    body: item.excerpt,
    publishedAt: item.publishedAt,
    prerelease: item.isPrerelease,
  });
  if (!item.hasBreakingChanges || report.breakingCount > 0) return report;
  return {
    ...report,
    breakingCount: 1,
    impactLevel: report.impactLevel === "critical_security" ? report.impactLevel : "breaking",
  };
}
