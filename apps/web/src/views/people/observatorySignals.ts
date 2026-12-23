/** Turns the store data into the inputs of the three observatory panels. Pure and local. */
import {
  isCuratedListRepo,
  topicGalaxyId,
  type CuratorStarEventInput,
  type Decision,
  type MilestoneRepoInput,
  type Repo,
  type StarEvent,
  type TopicGraphRepoInput,
} from "@asterism/core";
import { nameKey, ownStars } from "./tasteProfile";

export interface ObservatorySource {
  me: string;
  tastemakers: ReadonlyArray<{ login: string }>;
  events: readonly StarEvent[];
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
  excludeCuratedLists: boolean;
}

type Library = Pick<ObservatorySource, "me" | "events" | "decisions" | "repos">;

const repoOf = (repos: Record<string, Repo>, name: string): Repo | undefined =>
  Object.hasOwn(repos, name) ? repos[name] : undefined;

/**
 * Every star and save of the user. A repository can appear twice; the milestone engine keeps
 * the earliest date.
 */
export function buildMilestoneInputs(source: Library): MilestoneRepoInput[] {
  const input = (fullName: string, starredAt: string, seen: number | null): MilestoneRepoInput => {
    const repo = repoOf(source.repos, fullName);
    return {
      fullName,
      starredAt,
      currentStars: repo?.stars,
      starsAtDiscovery: seen,
      language: repo?.language || null,
    };
  };
  return [
    ...ownStars(source).map((star) => input(star.repo, star.starredAt, star.starsWhenSeen)),
    ...Object.values(source.decisions)
      .filter(({ decision }) => decision === "keep")
      .map(({ repo, decidedAt }) => input(repo, decidedAt, null)),
  ];
}

/** The repositories behind the taste profile, so the galaxy and its figures agree. */
export function buildGalaxyInputs(
  source: Library & Pick<ObservatorySource, "excludeCuratedLists">,
): TopicGraphRepoInput[] {
  const names = new Map<string, string>();
  for (const { fullName } of buildMilestoneInputs(source)) {
    if (!names.has(nameKey(fullName))) names.set(nameKey(fullName), fullName);
  }
  return [...names.values()].flatMap((fullName) => {
    const repo = repoOf(source.repos, fullName);
    if (!repo || (source.excludeCuratedLists && isCuratedListRepo(fullName, repo))) return [];
    return [{ fullName, language: repo.language, topics: repo.topics }];
  });
}

/** Stars of the followed curators; the user never counts as one of them. */
export function buildCuratorInputs({
  me,
  tastemakers,
  events,
  repos,
}: Pick<ObservatorySource, "me" | "tastemakers" | "events" | "repos">): CuratorStarEventInput[] {
  const followed = new Set(tastemakers.map(({ login }) => nameKey(login)));
  followed.delete(nameKey(me));
  return events
    .filter(({ login }) => followed.has(nameKey(login)))
    .map(({ login, repo: repoFullName, starredAt, starsWhenSeen }) => {
      const repo = repoOf(repos, repoFullName);
      return {
        curatorLogin: login,
        repoFullName,
        starredAt,
        repoStars: starsWhenSeen ?? repo?.stars ?? null,
        language: repo?.language,
        topics: repo?.topics,
      };
    });
}

const hasTopic = (
  topicId: string,
  { language, topics }: { language?: string | null; topics?: readonly string[] },
) =>
  (!!language && topicGalaxyId(language) === topicId) ||
  !!topics?.some((topic) => topicGalaxyId(topic) === topicId);

export interface TopicMatches {
  repos: string[];
  /** Most matching repositories first. */
  curators: { login: string; count: number }[];
}

/** The user's repositories of one galaxy topic, and the curators who star it most. */
export function findTopicMatches(
  topicId: string,
  library: readonly TopicGraphRepoInput[],
  curatorStars: readonly CuratorStarEventInput[],
): TopicMatches {
  const curators = new Map<string, { login: string; repos: Set<string> }>();
  for (const star of curatorStars) {
    if (!hasTopic(topicId, star)) continue;
    const key = nameKey(star.curatorLogin);
    const entry = curators.get(key) ?? { login: star.curatorLogin, repos: new Set<string>() };
    entry.repos.add(nameKey(star.repoFullName));
    curators.set(key, entry);
  }
  return {
    repos: library
      .filter((repo) => hasTopic(topicId, repo))
      .map(({ fullName }) => fullName)
      .sort((a, b) => a.localeCompare(b)),
    curators: [...curators.values()]
      .map(({ login, repos }) => ({ login, count: repos.size }))
      .sort((a, b) => b.count - a.count || a.login.localeCompare(b.login)),
  };
}

export interface CuratorPairComparison {
  shared: string[];
  onlyA: number;
  onlyB: number;
}

/** What two curators have in common, and how much each of them adds alone. */
export function compareCuratorStars(
  curatorA: string,
  curatorB: string,
  curatorStars: readonly CuratorStarEventInput[],
): CuratorPairComparison {
  const starsOf = (login: string) =>
    new Map(
      curatorStars
        .filter((star) => nameKey(star.curatorLogin) === nameKey(login))
        .map(({ repoFullName }) => [nameKey(repoFullName), repoFullName]),
    );
  const a = starsOf(curatorA);
  const b = starsOf(curatorB);
  const shared = [...a].filter(([key]) => b.has(key)).map(([, name]) => name);
  return {
    shared: shared.sort((x, y) => x.localeCompare(y)),
    onlyA: a.size - shared.length,
    onlyB: b.size - shared.length,
  };
}
