import { isCuratedListRepo, type AsterismState } from "@asterism/core";
import type { CuratorPreviewInfo } from "../components/CuratorHoverCard";

const MS_PER_DAY = 86_400_000;
/** Stars younger than this count as recent signals. */
export const RECENT_SIGNAL_DAYS = 30;
const TOP_LANGUAGE_COUNT = 3;

/** The parts of the state a preview is made of. */
export type CuratorPreviewState = Pick<AsterismState, "events" | "repos" | "decisions" | "config">;

/** Looks a login up, whatever its case. Somebody unknown still gets a card with their login. */
export type CuratorPreviewLookup = (login: string) => CuratorPreviewInfo;

interface CuratorTally {
  login: string;
  repos: Set<string>;
  recent: number;
  languages: Map<string, number>;
}

/**
 * Taste match as 0..100: the cosine similarity of the two star collections.
 *
 * The affinity score of core is weighted and has no upper bound, so it can rank people but must
 * not be printed as a percentage. This one is symmetric, bounded and needs no weights.
 * Null while the reader has no stars to compare with, or nothing is known about the curator.
 */
export function affinityPercentOf(shared: number, mine: number, theirs: number): number | null {
  if (!(mine > 0) || !(theirs > 0)) return null;
  return Math.min(100, Math.round((shared / Math.sqrt(mine * theirs)) * 100));
}

function topLanguages(languages: ReadonlyMap<string, number>): string[] {
  return [...languages]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TOP_LANGUAGE_COUNT)
    .map(([language]) => language);
}

/** One preview per curator by lower-case login: a single pass over the events, then the stars. */
export function buildCuratorPreviews(
  { events, repos, decisions, config }: CuratorPreviewState,
  now: Date,
): Map<string, CuratorPreviewInfo> {
  const me = (config.me ?? "").toLowerCase();
  // Same rule as the affinities, so the shared count agrees with the People page.
  const skipLists = config.gems?.excludeCuratedLists ?? true;
  const known = (name: string) => (Object.hasOwn(repos ?? {}, name) ? repos[name] : undefined);
  const skipped = new Map<string, boolean>();
  const isSkipped = (name: string) => {
    if (!skipLists) return false;
    let skip = skipped.get(name);
    if (skip === undefined) {
      skip = isCuratedListRepo(name, known(name));
      skipped.set(name, skip);
    }
    return skip;
  };

  const mine = new Set<string>();
  const tallies = new Map<string, CuratorTally>();
  const recentSince = now.getTime() - RECENT_SIGNAL_DAYS * MS_PER_DAY;
  for (const event of events) {
    if (!event?.login || !event.repo || isSkipped(event.repo)) continue;
    const login = event.login.toLowerCase();
    const repo = event.repo.toLowerCase();
    if (login === me) {
      mine.add(repo);
      continue;
    }
    let tally = tallies.get(login);
    if (!tally) {
      tally = { login: event.login, repos: new Set(), recent: 0, languages: new Map() };
      tallies.set(login, tally);
    }
    if (tally.repos.has(repo)) continue;
    tally.repos.add(repo);
    if (Date.parse(event.starredAt) >= recentSince) tally.recent += 1;
    const language = known(event.repo)?.language;
    if (language) tally.languages.set(language, (tally.languages.get(language) ?? 0) + 1);
  }
  for (const [repo, decision] of Object.entries(decisions ?? {})) {
    if (decision.decision === "keep" && !isSkipped(repo)) mine.add(repo.toLowerCase());
  }

  const previews = new Map<string, CuratorPreviewInfo>();
  for (const [key, tally] of tallies) {
    let shared = 0;
    for (const repo of tally.repos) if (mine.has(repo)) shared += 1;
    previews.set(key, {
      login: tally.login,
      topLanguages: topLanguages(tally.languages),
      sharedStarsCount: shared,
      recentSignalCount: tally.recent,
      affinityPercent: affinityPercentOf(shared, mine.size, tally.repos.size),
    });
  }
  for (const person of config.tastemakers ?? []) {
    const key = person.login.toLowerCase();
    if (key === me) continue;
    previews.set(key, {
      ...previews.get(key),
      login: person.login,
      name: person.displayName,
      avatarUrl: person.avatarUrl,
      bio: person.bio || person.note,
    });
  }
  return previews;
}

/** Builds the map on the first question only: no list pays for cards nobody opens. */
export function createCuratorPreviewLookup(
  state: CuratorPreviewState,
  now: Date,
): CuratorPreviewLookup {
  let previews: Map<string, CuratorPreviewInfo> | undefined;
  return (login) => {
    previews ??= buildCuratorPreviews(state, now);
    return previews.get(login.toLowerCase()) ?? { login };
  };
}
