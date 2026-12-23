import { DEMO_FINGERPRINT_DATA } from "./fingerprintData.ts";

function norm(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase();
}

/**
 * Stable hash for a fingerprint key. The demo snapshot lives in a lazy-loaded
 * chunk, so the fingerprint stores only these hashes in `fingerprintData.ts`
 * and matches caller-computed keys against them synchronously.
 */
function hashDemoKey(key: string): string {
  let h1 = 0xdeadbeef ^ key.length;
  let h2 = 0x41c6ce57 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Stable key for a star event; identical events share the key regardless of casing. */
export function demoEventKey(login: string, repo: string, starredAt: string): string {
  return norm(login) + "|" + norm(repo) + "|" + (starredAt ?? "").trim();
}

/** Stable key for a repo full name. */
export function demoRepoKey(fullName: string): string {
  return norm(fullName);
}

/**
 * Stable key for a tracked person. The note and weight are part of the key so a
 * user who re-tuned a demo tastemaker is no longer treated as demo data.
 */
export function demoTastemakerKey(login: string, note: string, weight: number): string {
  return norm(login) + "|" + (note ?? "").trim() + "|" + (Number(weight) || 0);
}

/** Stable key for a suggested person (login plus the shared repo list). */
export function demoSuggestionKey(login: string, shared?: string[]): string {
  const repos = (shared ?? []).map(norm).sort().join(",");
  return norm(login) + "|" + repos;
}

/**
 * Stable key for a decision. Notes, tags and action ids are part of the key so
 * only a decision that is completely identical to the shipped seed decision can
 * ever match it; any annotation made by the user is treated as user data.
 */
export function demoDecisionKey(
  repo: string,
  decidedAt: string,
  decision: string,
  reason?: string,
  note?: string,
  tags?: string[],
  actionId?: string,
  reasonCode?: string,
): string {
  return JSON.stringify({
    repo: norm(repo),
    decidedAt: (decidedAt ?? "").trim(),
    decision,
    reasonCode: reasonCode ?? null,
    reason: reason ?? null,
    note: note ?? null,
    tags: tags ?? null,
    actionId: actionId ?? null,
  });
}

/**
 * Read-only set of raw fingerprint keys backed by hashed entries. Cleanup code
 * only needs membership and size, both of which stay exact without shipping the
 * demo snapshot strings in the main bundle.
 */
export interface DemoFingerprintKeySet {
  readonly size: number;
  has(value: string): boolean;
}

class HashedKeySet implements DemoFingerprintKeySet {
  private readonly hashes: ReadonlySet<string>;

  constructor(hashes: readonly string[]) {
    this.hashes = new Set(hashes);
  }

  get size(): number {
    return this.hashes.size;
  }

  has(value: string): boolean {
    return this.hashes.has(hashDemoKey(value));
  }
}

export interface DemoFingerprint {
  /** Login of the built-in demo account. */
  me: string;
  /** Keys of the star events shipped with the demo snapshot. */
  eventKeys: DemoFingerprintKeySet;
  /** Full names of every repo shipped with the demo snapshot (including trending seeds). */
  repoKeys: DemoFingerprintKeySet;
  /** Keys of the tastemakers shipped with the demo snapshot. */
  tastemakerKeys: DemoFingerprintKeySet;
  /** Logins of the tastemakers shipped with the demo snapshot. */
  tastemakerLogins: DemoFingerprintKeySet;
  /** Keys of the suggestions shipped with the demo snapshot. */
  suggestionKeys: DemoFingerprintKeySet;
  /** Repo names listed by the demo trending seed. */
  trendingRepoKeys: DemoFingerprintKeySet;
  /** Keys of the decisions shipped with the demo snapshot. */
  seedDecisionKeys: DemoFingerprintKeySet;
  /** The demo snapshot's own lastSyncedAt value. */
  lastSyncedAt: string;
  /** The demo trending seed's own timestamp. */
  trendingUpdatedAt: string;
}

let cachedFingerprint: DemoFingerprint | null = null;

/**
 * Fingerprint of the built-in demo snapshot, derived from the snapshot state itself
 * (events, repos, tastemakers, suggestions, trending seed and the seeded decision).
 *
 * `excludedPeople` is deliberately not part of the fingerprint because its wording
 * changes between releases; cleanup keys off events/repos/tastemakers instead.
 *
 * The hashed manifest in `fingerprintData.ts` is generated from `snapshot.ts`;
 * `packages/core/tests/demo-fingerprint.test.ts` keeps both in lockstep.
 */
export function getDemoFingerprint(): DemoFingerprint {
  if (cachedFingerprint) return cachedFingerprint;
  const data = DEMO_FINGERPRINT_DATA;
  cachedFingerprint = {
    me: data.me,
    eventKeys: new HashedKeySet(data.hashes.eventKeys),
    repoKeys: new HashedKeySet(data.hashes.repoKeys),
    tastemakerKeys: new HashedKeySet(data.hashes.tastemakerKeys),
    tastemakerLogins: new HashedKeySet(data.hashes.tastemakerLogins),
    suggestionKeys: new HashedKeySet(data.hashes.suggestionKeys),
    trendingRepoKeys: new HashedKeySet(data.hashes.trendingRepoKeys),
    seedDecisionKeys: new HashedKeySet(data.hashes.seedDecisionKeys),
    lastSyncedAt: data.lastSyncedAt,
    trendingUpdatedAt: data.trendingUpdatedAt,
  };
  return cachedFingerprint;
}
