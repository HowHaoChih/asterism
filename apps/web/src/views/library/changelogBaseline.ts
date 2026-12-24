/**
 * The snapshot of the library that the changelog compares with.
 *
 * It lives in `localStorage` and holds public facts only: name, stars, archived flag, SPDX
 * license, and how many tags a repository has. Notes and the tags themselves are never written.
 * Reading and writing never throw.
 */
import type { LibrarySnapshotRepoInput, Repo } from "@asterism/core";
import { isBlankRepo } from "../../store/quickCapture";
import { repoKey } from "../../store/starCollections";
import type { LibraryEntry } from "./model";

export const CHANGELOG_BASELINE_KEY = "asterism:library-changelog-baseline";

export interface BaselineRepo {
  fullName: string;
  /** Null while GitHub's metadata of the repository is unknown; the other facts are then too. */
  stars: number | null;
  archived: boolean;
  /** Empty when there is no recognized license. */
  license: string;
  tagCount: number;
}

export interface ChangelogBaseline {
  /** ISO date. */
  savedAt: string;
  repos: BaselineRepo[];
}

/** One array per repository: a library of thousands has to fit the storage quota. */
type StoredRepo = [fullName: string, stars: number | null, archived: 0 | 1, license: string, tagCount: number];

const FULL_NAME = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const SPDX_ID = /^[A-Za-z0-9.+-]{0,64}$/;

export function snapshotLibrary(
  entries: readonly LibraryEntry[],
  repos: Record<string, Repo | undefined>,
): BaselineRepo[] {
  return entries.map(({ fullName, license, tags }) => {
    const repo = repos[fullName];
    const known = repo && !isBlankRepo(repo) ? repo : undefined;
    return {
      fullName,
      stars: known?.stars ?? null,
      archived: known?.archived ?? false,
      license: (known && license) || "",
      tagCount: tags?.filter((tag) => tag.trim()).length ?? 0,
    };
  });
}

function parseRepo(raw: unknown): BaselineRepo | null {
  if (!Array.isArray(raw)) return null;
  const [fullName, stars, archived, license, tagCount] = raw as unknown[];
  if (typeof fullName !== "string" || !FULL_NAME.test(fullName)) return null;
  return {
    fullName,
    stars: typeof stars === "number" && stars >= 0 ? stars : null,
    archived: archived === 1,
    license: typeof license === "string" && SPDX_ID.test(license) ? license : "",
    tagCount: typeof tagCount === "number" && tagCount > 0 ? tagCount : 0,
  };
}

/** Null when nothing usable is stored. */
export function readBaseline(): ChangelogBaseline | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CHANGELOG_BASELINE_KEY) ?? "null") as {
      savedAt?: unknown;
      repos?: unknown;
    } | null;
    if (!raw || typeof raw.savedAt !== "string" || !Array.isArray(raw.repos)) return null;
    if (Number.isNaN(Date.parse(raw.savedAt))) return null;
    return { savedAt: raw.savedAt, repos: raw.repos.map(parseRepo).filter((repo) => repo !== null) };
  } catch {
    return null;
  }
}

/** False when the browser refuses to store it; the previous snapshot is then still there. */
export function writeBaseline({ savedAt, repos }: ChangelogBaseline): boolean {
  const rows = repos.map(
    ({ fullName, stars, archived, license, tagCount }): StoredRepo => [
      fullName,
      stars,
      archived ? 1 : 0,
      license,
      tagCount,
    ],
  );
  try {
    localStorage.setItem(CHANGELOG_BASELINE_KEY, JSON.stringify({ savedAt, repos: rows }));
    return true;
  } catch {
    return false;
  }
}

function toInput({ fullName, stars, archived, license, tagCount }: BaselineRepo): LibrarySnapshotRepoInput {
  // The engine only asks whether there are tags.
  return { fullName, stars, archived, licenseSpdx: license, tags: tagCount > 0 ? ["tag"] : [] };
}

/**
 * Both sides of the comparison. Facts missing on one side are taken from the other: metadata
 * that was synced in the meantime is not a change of the repository.
 */
export function comparableSnapshots(
  before: readonly BaselineRepo[],
  after: readonly BaselineRepo[],
): { previous: LibrarySnapshotRepoInput[]; current: LibrarySnapshotRepoInput[] } {
  const facts = (from: BaselineRepo, to: BaselineRepo): BaselineRepo => ({
    ...to,
    stars: from.stars,
    archived: from.archived,
    license: from.license,
  });
  const beforeByKey = new Map(before.map((repo) => [repoKey(repo.fullName), repo]));
  const afterByKey = new Map(after.map((repo) => [repoKey(repo.fullName), repo]));
  return {
    previous: before.map((repo) => {
      const now = afterByKey.get(repoKey(repo.fullName));
      if (!now) return toInput(repo);
      if (repo.stars === null) return toInput(facts(now, repo));
      // Libraries synced by older versions have no licenses yet.
      return toInput(repo.license ? repo : { ...repo, license: now.license });
    }),
    current: after.map((repo) => {
      const then = beforeByKey.get(repoKey(repo.fullName));
      return toInput(then && repo.stars === null ? facts(then, repo) : repo);
    }),
  };
}
