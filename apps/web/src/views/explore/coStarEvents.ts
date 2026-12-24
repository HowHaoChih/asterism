import type { AsterismState, CoStarEventInput } from "@asterism/core";
import { isBlankRepo } from "../../store/quickCapture";
import { repoKey } from "../../store/starCollections";

/**
 * The stars of the followed curators, with what is known about each repository. Repositories the
 * user starred or already decided on count as in the library, so the radar only shows new ones.
 */
export function collectCoStarEvents({
  events,
  repos,
  decisions,
  config,
}: Pick<AsterismState, "events" | "repos" | "decisions" | "config">): CoStarEventInput[] {
  const me = config.me.trim().toLowerCase();
  const curators = new Set(config.tastemakers.map(({ login }) => login.trim().toLowerCase()));
  curators.delete(me);
  const known = new Map(Object.values(repos).map((repo) => [repoKey(repo.fullName), repo]));
  const handled = new Set(Object.keys(decisions).map(repoKey));
  for (const { login, repo } of events) {
    if (me && login.trim().toLowerCase() === me) handled.add(repoKey(repo));
  }

  const stars: CoStarEventInput[] = [];
  for (const { login, repo: name, starredAt } of events) {
    if (!curators.has(login.trim().toLowerCase())) continue;
    const key = repoKey(name);
    const repo = known.get(key);
    stars.push({
      curatorLogin: login,
      repoFullName: repo?.fullName ?? name,
      // A row that no sync has filled in yet says 0 stars, which is not a fact.
      repoStars: repo && !isBlankRepo(repo) ? repo.stars : null,
      language: repo?.language || null,
      topics: repo?.topics,
      archived: repo?.archived,
      starredAt,
      alreadyInUserLibrary: handled.has(key),
    });
  }
  return stars;
}
