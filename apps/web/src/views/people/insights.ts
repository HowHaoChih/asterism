/**
 * Tastemaker signal ROI: how much each followed account actually contributed to your
 * library decisions. Pure functions over `state.events` and `state.decisions`.
 */
import type { Decision, StarEvent, Tastemaker } from "@asterism/core";

export interface TastemakerInsight {
  /** Unique repositories this tastemaker starred. */
  signals: number;
  /** Of those, repositories at least one other followed tastemaker also starred. */
  consensus: number;
  /** Of those, repositories you kept. */
  kept: number;
  /** Of those, repositories you skipped. */
  skipped: number;
  /** `kept / (kept + skipped)`, or null before you have decided on any of them. */
  keepRate: number | null;
}

export type PeopleSortKey = "weight" | "signals" | "kept" | "keepRate";

export const PEOPLE_SORT_KEYS: readonly PeopleSortKey[] = ["weight", "signals", "kept", "keepRate"];

export const EMPTY_INSIGHT: TastemakerInsight = {
  signals: 0,
  consensus: 0,
  kept: 0,
  skipped: 0,
  keepRate: null,
};

/**
 * Insights keyed by the tastemaker's configured login. GitHub logins and repository names are
 * matched case-insensitively; repeated events for one repository count once. Accounts that are
 * not followed (including yourself) never contribute to consensus.
 */
export function computeTastemakerInsights(
  tastemakers: readonly Pick<Tastemaker, "login">[],
  events: readonly StarEvent[],
  decisions: Record<string, Decision>,
): Map<string, TastemakerInsight> {
  const reposByLogin = new Map<string, Set<string>>(
    tastemakers.map((t) => [t.login.toLowerCase(), new Set<string>()]),
  );
  const followersByRepo = new Map<string, number>();
  for (const event of events) {
    const starred = reposByLogin.get(event.login.toLowerCase());
    const repo = event.repo.toLowerCase();
    if (!starred || !repo || starred.has(repo)) continue;
    starred.add(repo);
    followersByRepo.set(repo, (followersByRepo.get(repo) ?? 0) + 1);
  }

  const decisionByRepo = new Map(
    Object.values(decisions).map((d) => [d.repo.toLowerCase(), d.decision]),
  );

  const result = new Map<string, TastemakerInsight>();
  for (const { login } of tastemakers) {
    const starred = reposByLogin.get(login.toLowerCase()) ?? new Set<string>();
    let consensus = 0;
    let kept = 0;
    let skipped = 0;
    for (const repo of starred) {
      if ((followersByRepo.get(repo) ?? 0) > 1) consensus++;
      const decision = decisionByRepo.get(repo);
      if (decision === "keep") kept++;
      else if (decision === "skip") skipped++;
    }
    const decided = kept + skipped;
    result.set(login, {
      signals: starred.size,
      consensus,
      kept,
      skipped,
      keepRate: decided > 0 ? kept / decided : null,
    });
  }
  return result;
}

/**
 * Highest first; ties keep the follow order. Undecided accounts sort after every account with
 * a keep rate, and an equal rate is ranked by the number of keeps behind it.
 */
export function sortTastemakers<T extends Pick<Tastemaker, "login" | "weight">>(
  tastemakers: readonly T[],
  insights: ReadonlyMap<string, TastemakerInsight>,
  key: PeopleSortKey,
): T[] {
  const of = (t: T) => insights.get(t.login) ?? EMPTY_INSIGHT;
  return [...tastemakers].sort((a, b) => {
    switch (key) {
      case "weight":
        return b.weight - a.weight;
      case "signals":
        return of(b).signals - of(a).signals;
      case "kept":
        return of(b).kept - of(a).kept;
      case "keepRate":
        return (
          (of(b).keepRate ?? -1) - (of(a).keepRate ?? -1) || of(b).kept - of(a).kept
        );
    }
  });
}
