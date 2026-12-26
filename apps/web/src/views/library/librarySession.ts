/** The deliberately small set of Library filters that can survive view unmounts. */
export type LibrarySessionSubTab = "saved" | "releases" | "clusters" | "skipped";
export type LibrarySessionSort = "recent" | "stars" | "pushed" | "name";
export type LibrarySessionScope =
  | { kind: "smart"; id: string }
  | { kind: "collection"; id: string }
  | { kind: "rules"; id: string };

export interface LibrarySessionSnapshot {
  subTab: LibrarySessionSubTab;
  scope: LibrarySessionScope;
  queryInput: string;
  tag: string | null;
  skippedTag: string | null;
  sort: LibrarySessionSort;
}

export interface LibrarySessionIdentity {
  me: string;
  mode: "demo" | "live";
}

interface StoredSession {
  identity: string;
  snapshot: LibrarySessionSnapshot;
}

let stored: StoredSession | undefined;

function identityKey(identity: LibrarySessionIdentity | null | undefined): string | null {
  const me = identity?.me.trim().toLocaleLowerCase("en-US");
  if (!me || (identity?.mode !== "demo" && identity?.mode !== "live")) return null;
  return `${identity.mode}\u0000${me}`;
}

function copySnapshot(snapshot: LibrarySessionSnapshot): LibrarySessionSnapshot {
  return { ...snapshot, scope: { ...snapshot.scope } };
}

/** Unknown identities and identity changes discard the only in-memory snapshot. */
export function restoreLibrarySession(
  identity: LibrarySessionIdentity | null | undefined,
): LibrarySessionSnapshot | null {
  const key = identityKey(identity);
  if (!key) {
    stored = undefined;
    return null;
  }
  if (stored && stored.identity !== key) stored = undefined;
  return stored ? copySnapshot(stored.snapshot) : null;
}

/** Replaces the snapshot; no user data other than these six filter values is retained. */
export function saveLibrarySession(
  identity: LibrarySessionIdentity | null | undefined,
  snapshot: LibrarySessionSnapshot,
): void {
  const key = identityKey(identity);
  if (!key) {
    stored = undefined;
    return;
  }
  if (stored && stored.identity !== key) stored = undefined;
  stored = { identity: key, snapshot: copySnapshot(snapshot) };
}

/** Test and lifecycle hook for explicitly ending the current in-memory session. */
export function clearLibrarySession(): void {
  stored = undefined;
}
