import {
  LAST_VISIT_MAX_REPOS,
  createLastVisitSnapshot,
  type LastVisitRepo,
  type LastVisitSnapshot,
} from "@asterism/core";

/**
 * Remembers what the library looked like when the last visit was marked as seen: public facts
 * about the projects (names, stars, licenses, dates), never a note, a tag or a decision.
 *
 * Reading never throws and trusts nothing: every row is checked on its own, so a corrupt or
 * foreign payload costs the reader one comparison, never the app.
 */
export const LAST_VISIT_STORAGE_KEY = "asterism:last-visit";

/** Longer than any payload written here; it is not worth parsing. */
export const LAST_VISIT_MAX_CHARS = 2_500_000;

type Store = Pick<Storage, "getItem" | "setItem">;

/** name, archived, stars, license, pushed (s), release tag, released (s), major, vitality, saved (s) */
type Row = [
  string,
  0 | 1 | null,
  number | null,
  string | null,
  number | null,
  string | null,
  number | null,
  0 | 1,
  number | null,
  number | null,
];

/** One key per library: the demo and each account have their own last visit. */
export function lastVisitStorageKey(scope: string): string {
  const safe = scope.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);
  return `${LAST_VISIT_STORAGE_KEY}:${safe || "default"}`;
}

function defaultStorage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// Whole seconds are as exact as GitHub is, and half as long as an ISO timestamp.
const toSeconds = (iso: string | null | undefined): number | null =>
  iso ? Math.floor(Date.parse(iso) / 1000) : null;
const fromSeconds = (value: unknown): string | null => {
  if (typeof value !== "number" || !(Math.abs(value) < 1e11)) return null;
  return new Date(value * 1000).toISOString();
};

const toRow = (repo: LastVisitRepo): Row => [
  repo.fullName,
  typeof repo.archived === "boolean" ? (repo.archived ? 1 : 0) : null,
  repo.stars ?? null,
  repo.license ?? null,
  toSeconds(repo.pushedAt),
  repo.latestRelease?.tagName ?? null,
  toSeconds(repo.latestRelease?.publishedAt),
  repo.latestRelease?.isMajor ? 1 : 0,
  repo.vitality ?? null,
  toSeconds(repo.savedAt),
];

function fromRow(row: unknown): LastVisitRepo | null {
  if (!Array.isArray(row)) return null;
  const [fullName, archived, stars, license, pushed, tagName, released, major, vitality, saved] =
    row as unknown[];
  // `createLastVisitSnapshot` checks the values; here they only get their names back.
  return {
    fullName,
    archived: archived === 1 ? true : archived === 0 ? false : null,
    stars,
    license,
    pushedAt: fromSeconds(pushed),
    latestRelease: { tagName, publishedAt: fromSeconds(released), isMajor: major === 1 },
    vitality,
    savedAt: fromSeconds(saved),
  } as LastVisitRepo;
}

/** The last visit, or null when there is none that can be read. */
export function readLastVisit(
  scope: string,
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): LastVisitSnapshot | null {
  try {
    const text = storage?.getItem(lastVisitStorageKey(scope));
    if (!text || text.length > LAST_VISIT_MAX_CHARS) return null;
    const saved = JSON.parse(text) as { visitAt?: unknown; truncated?: unknown; repos?: unknown } | null;
    if (!saved || !Array.isArray(saved.repos)) return null;
    const rows = saved.repos.slice(0, LAST_VISIT_MAX_REPOS).flatMap((row) => fromRow(row) ?? []);
    const snapshot = createLastVisitSnapshot(rows, saved.visitAt as string);
    // Nothing is ever saved without a project, so an empty list is a broken one.
    return snapshot.repos.length === 0
      ? null
      : { ...snapshot, truncated: saved.truncated === true || saved.repos.length > LAST_VISIT_MAX_REPOS };
  } catch {
    // Blocked storage or broken JSON: this counts as a first visit.
    return null;
  }
}

/** Saves the visit in place of the last one. Returns false when the browser refuses to store it. */
export function writeLastVisit(
  scope: string,
  snapshot: LastVisitSnapshot,
  storage: Store | null = defaultStorage(),
): boolean {
  // An empty library is one that is not loaded yet, or gone; it must not replace a real visit.
  if (!storage || !snapshot.visitAt || snapshot.repos.length === 0) return false;
  try {
    const text = JSON.stringify({
      version: 1,
      visitAt: snapshot.visitAt,
      truncated: snapshot.truncated,
      repos: snapshot.repos.slice(0, LAST_VISIT_MAX_REPOS).map(toRow),
    });
    if (text.length > LAST_VISIT_MAX_CHARS) return false;
    storage.setItem(lastVisitStorageKey(scope), text);
    return true;
  } catch {
    return false;
  }
}
