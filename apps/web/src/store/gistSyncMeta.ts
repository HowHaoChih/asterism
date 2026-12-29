/**
 * What private gist sync must remember between two runs: removals, and which version of each row
 * this device has already seen in the gist. Stored with the state, never uploaded as such.
 */
import {
  buildGistSyncPayload,
  normalizePreferenceSnapshot,
  GIST_ID_RE,
  GIST_SYNC_MAX_TOMBSTONES,
  type AsterismState,
  type Decision,
  type GistSyncCollectionMemberTombstone,
  type GistSyncCompanions,
  type GistSyncDecisionTombstone,
  type GistSyncPayload,
  type GistSyncTagTombstone,
  type GistSyncTastemakerTombstone,
  type GistSyncTombstone,
  type PreferenceKey,
  type PreferenceSnapshot,
  type StarCollection,
} from "@asterism/core";
import { readPreferenceChoices, type PreferenceSync } from "../lib/preferenceWrites";
import { isDemoSeedState } from "./demoCleanup";

export interface GistSyncMeta {
  removedCollections?: GistSyncTombstone[];
  removedSavedViews?: GistSyncTombstone[];
  removedTastemakers?: GistSyncTastemakerTombstone[];
  /** Undone decisions, removed tags and removed list members, with lowercased names. */
  decisionRemovedAt?: GistSyncDecisionTombstone[];
  tagRemovedAt?: GistSyncTagTombstone[];
  collectionMemberRemovedAt?: GistSyncCollectionMemberTombstone[];
  /**
   * When the note or tags of a decision last changed, by lowercased repository. Kept apart from
   * `decidedAt`, which orders the library: editing a note must not move the row.
   */
  noteEditedAt?: Record<string, string>;
  /**
   * Hashes of the versions of a row last seen in the gist, newest last. A remote row found here
   * is not news: whatever differs locally was changed on this device.
   */
  seenRows?: Record<string, string[]>;
  /**
   * The reading queue, smart collections and preferences this device and the gist had in common
   * after the last sync. Kept as rows, not as hashes: a merge has to know what is gone.
   */
  companions?: GistSyncCompanions;
  /** Preferences of the gist this device showed but could not store. */
  refusedPreferences?: PreferenceSnapshot;
  /** The same for the sync folder, and what this device has stored from it since its last base. */
  folderPreferences?: { baseRevision?: string; seen?: PreferenceSnapshot; refused?: PreferenceSnapshot };
}

export type GistSyncMetaState = AsterismState & { gistSyncMeta?: GistSyncMeta };

export type RemovedRowKind = "removedCollections" | "removedSavedViews";

/** Newest tombstones kept per list. */
const MAX_TOMBSTONES = 1000;
/** Older versions are kept to recognize a device that uploads an outdated copy. */
const MAX_SEEN_VERSIONS = 3;
const SEEN_KEY_RE = /^[dacpr]:./;
const HASH_RE = /^[0-9a-z]{1,7}$/;

export function getGistSyncMeta(state: AsterismState): GistSyncMeta {
  return (state as GistSyncMetaState).gistSyncMeta ?? {};
}

export function withGistSyncMeta(state: AsterismState, patch: GistSyncMeta): AsterismState {
  const next: GistSyncMetaState = { ...state, gistSyncMeta: { ...getGistSyncMeta(state), ...patch } };
  return next;
}

/**
 * The state with the choices the reader has made since the last sync. Where a sync had brought a
 * value that could not be stored, the choice was made against that value: it becomes the common
 * base, so that also a return to the value from before counts as an edit.
 */
export function withPreferenceChoices(state: AsterismState, sync: PreferenceSync): AsterismState {
  const keys = readPreferenceChoices(sync);
  const { companions, refusedPreferences, folderPreferences } = getGistSyncMeta(state);
  const split = (refused: PreferenceSnapshot = {}) => {
    const rows = Object.entries(refused);
    const isChosen = ([key]: [string, unknown]) => keys.includes(key as PreferenceKey);
    return {
      answered: Object.fromEntries(rows.filter(isChosen)) as PreferenceSnapshot,
      waiting: Object.fromEntries(rows.filter((row) => !isChosen(row))) as PreferenceSnapshot,
    };
  };
  const { answered, waiting } = split(sync === "gist" ? refusedPreferences : folderPreferences?.refused);
  if (Object.keys(answered).length === 0) return state;
  if (sync === "folder" && folderPreferences) {
    return withGistSyncMeta(state, {
      folderPreferences: { ...folderPreferences, seen: { ...folderPreferences.seen, ...answered }, refused: waiting },
    });
  }
  return withGistSyncMeta(state, {
    ...(companions && {
      companions: { ...companions, preferences: { ...companions.preferences, ...answered } },
    }),
    refusedPreferences: waiting,
  });
}

/** An import leaves the preferences of this browser alone, so what it could not store stays known. */
export function keepDevicePreferences(imported: AsterismState, running: AsterismState): AsterismState {
  const theirs = getGistSyncMeta(imported);
  const { refusedPreferences, folderPreferences } = getGistSyncMeta(running);
  if (!refusedPreferences && !folderPreferences && !theirs.refusedPreferences && !theirs.folderPreferences) return imported;
  return withGistSyncMeta(imported, { refusedPreferences, folderPreferences });
}

const timeOf = (value: string | undefined): number => Date.parse(value ?? "") || 0;

/** `now`, or just after `previous` when the clock that wrote `previous` runs ahead of ours. */
export function laterThan(previous: string | undefined, now: string): string {
  const before = timeOf(previous);
  return timeOf(now) > before ? now : new Date(before + 1).toISOString();
}

/** The date a decision competes with in a merge: its last change of any kind. */
export function decisionChangedAt(meta: GistSyncMeta, decision: Decision): string {
  const editedAt = meta.noteEditedAt?.[decision.repo.toLowerCase()];
  return timeOf(editedAt) > timeOf(decision.decidedAt) ? editedAt! : decision.decidedAt;
}

export function recordNoteEdit(state: AsterismState, decision: Decision, now: string): AsterismState {
  return recordNoteEdits(state, [decision], now);
}

/**
 * Dates an edit of the note or tags. `decisions` are the rows before the edit and `state` holds
 * them after it, so that the tags taken off are recorded as removed at the same time.
 */
export function recordNoteEdits(
  state: AsterismState,
  decisions: readonly Decision[],
  now: string,
): AsterismState {
  if (decisions.length === 0) return state;
  const meta = getGistSyncMeta(state);
  const noteEditedAt = { ...meta.noteEditedAt };
  const removed: GistSyncTagTombstone[] = [];
  for (const decision of decisions) {
    const at = laterThan(decisionChangedAt(meta, decision), now);
    noteEditedAt[decision.repo.toLowerCase()] = at;
    const after = state.decisions[decision.repo];
    if (after) removed.push(...removedTags(decision.repo, decision.tags, after.tags, at));
  }
  const next = withGistSyncMeta(state, { noteEditedAt });
  return settleReturned(recordRemovals(next, "tagRemovedAt", removed), now);
}

/* ------------------------------------------------------------------ *
 * Removals inside a row
 * ------------------------------------------------------------------ */

interface ItemTombstones {
  decisionRemovedAt: GistSyncDecisionTombstone;
  tagRemovedAt: GistSyncTagTombstone;
  collectionMemberRemovedAt: GistSyncCollectionMemberTombstone;
}

const nameKey = (name: string) => name.trim().toLowerCase();
export const tagKey = (repo: string, tag: string) => `${nameKey(repo)}\n${nameKey(tag)}`;
const memberKey = (collectionId: string, repo: string) => `${collectionId}\n${nameKey(repo)}`;

const removalKey: { [K in keyof ItemTombstones]: (tomb: ItemTombstones[K]) => string } = {
  decisionRemovedAt: (tomb) => nameKey(tomb.repo),
  tagRemovedAt: (tomb) => tagKey(tomb.repo, tomb.tag),
  collectionMemberRemovedAt: (tomb) => memberKey(tomb.collectionId, tomb.repo),
};

function removedTags(
  repo: string,
  before: readonly string[] | undefined,
  after: readonly string[] | undefined,
  removedAt: string,
): GistSyncTagTombstone[] {
  const kept = new Set((after ?? []).map(nameKey));
  return (before ?? [])
    .map(nameKey)
    .filter((tag) => tag && !kept.has(tag))
    .map((tag) => ({ repo: nameKey(repo), tag, removedAt }));
}

/** Adds tombstones, one per item and only the newest ones up to the limit. */
function recordRemovals<K extends keyof ItemTombstones>(
  state: AsterismState,
  kind: K,
  added: ReadonlyArray<ItemTombstones[K]>,
): AsterismState {
  // Demo rows never leave the device, and their removal must not reach the user's real ones.
  if (added.length === 0 || isDemoSeedState(state)) return state;
  const known = (getGistSyncMeta(state)[kind] ?? []) as unknown as ReadonlyArray<
    ItemTombstones[K]
  >;
  const byKey = new Map([...known, ...added].map((tomb) => [removalKey[kind](tomb), tomb]));
  let tombstones = [...byKey.values()];
  if (tombstones.length > GIST_SYNC_MAX_TOMBSTONES) {
    tombstones = tombstones
      .sort((a, b) => timeOf(b.removedAt) - timeOf(a.removedAt))
      .slice(0, GIST_SYNC_MAX_TOMBSTONES);
  }
  return withGistSyncMeta(state, { [kind]: tombstones });
}

/** Records that `decision` was undone. */
export function recordUndoneDecision(
  state: AsterismState,
  decision: Decision,
  now: string,
): AsterismState {
  const removedAt = laterThan(decisionChangedAt(getGistSyncMeta(state), decision), now);
  return recordRemovals(state, "decisionRemovedAt", [{ repo: nameKey(decision.repo), removedAt }]);
}

/** Records the tags an edit took off a repository without a decision, or that they came back. */
export function recordAnnotationTags(
  state: AsterismState,
  repo: string,
  before: readonly string[] | undefined,
  after: readonly string[],
  now: string,
): AsterismState {
  return recordAnnotationTagEdits(state, [{ repo, before, after }], now);
}

/** `recordAnnotationTags` for many repositories in one pass over the state. */
export function recordAnnotationTagEdits(
  state: AsterismState,
  edits: ReadonlyArray<{
    repo: string;
    before: readonly string[] | undefined;
    after: readonly string[];
  }>,
  now: string,
): AsterismState {
  if (edits.length === 0) return state;
  const removed = edits.flatMap(({ repo, before, after }) => removedTags(repo, before, after, now));
  return settleReturned(recordRemovals(state, "tagRemovedAt", removed), now);
}

/** Records the repositories missing from the lists in `state` that were in `before`. */
export function recordRemovedMembers(
  state: AsterismState,
  before: readonly StarCollection[],
  now: string,
): AsterismState {
  const previous = new Map(before.map((collection) => [collection.id, collection]));
  const removed: GistSyncCollectionMemberTombstone[] = [];
  for (const collection of state.starCollections ?? []) {
    const old = previous.get(collection.id);
    if (!old || old === collection) continue;
    const kept = new Set(collection.repoFullNames.map(nameKey));
    for (const repo of old.repoFullNames.map(nameKey)) {
      if (kept.has(repo)) continue;
      removed.push({ collectionId: collection.id, repo, removedAt: collection.updatedAt ?? now });
    }
  }
  return recordRemovals(state, "collectionMemberRemovedAt", removed);
}

/**
 * Drops the tombstones of everything the state contains again. A removal takes the item out at
 * once, so whatever is present was added after it. Its row is dated after the removal, or the copy
 * of the tombstone on another device would win. Without `now`, the earliest such date is used.
 */
export function settleReturned(state: AsterismState, now?: string): AsterismState {
  const meta = getGistSyncMeta(state);
  const undone = meta.decisionRemovedAt ?? [];
  const untagged = meta.tagRemovedAt ?? [];
  const takenOut = meta.collectionMemberRemovedAt ?? [];
  if (undone.length + untagged.length + takenOut.length === 0) return state;

  const noteEditedAt = { ...meta.noteEditedAt };
  const returnedAt = (tomb: { removedAt: string }) =>
    laterThan(tomb.removedAt, now ?? tomb.removedAt);
  const dateDecision = (decision: Decision, tomb: { removedAt: string }) => {
    const at = returnedAt(tomb);
    if (timeOf(decisionChangedAt({ noteEditedAt }, decision)) < timeOf(at)) {
      noteEditedAt[decision.repo.toLowerCase()] = at;
    }
  };

  const decisions = new Map(Object.values(state.decisions).map((row) => [nameKey(row.repo), row]));
  const annotations = new Map(
    untagged.length > 0
      ? Object.entries(state.decisionAnnotations ?? {}).map(([repo, row]) => [nameKey(repo), row])
      : [],
  );
  const decisionRemovedAt = undone.filter((tomb) => {
    const decision = decisions.get(nameKey(tomb.repo));
    if (decision) dateDecision(decision, tomb);
    return !decision;
  });
  const tagRemovedAt = untagged.filter((tomb) => {
    const decision = decisions.get(nameKey(tomb.repo));
    const { tags } = decision ?? annotations.get(nameKey(tomb.repo)) ?? {};
    const returned = tags?.some((tag) => nameKey(tag) === nameKey(tomb.tag)) ?? false;
    if (returned && decision) dateDecision(decision, tomb);
    return !returned;
  });

  const members = new Map<string, Set<string>>();
  const listDates = new Map<string, string>();
  const collections = new Map((state.starCollections ?? []).map((c) => [c.id, c]));
  const collectionMemberRemovedAt = takenOut.filter((tomb) => {
    const collection = collections.get(tomb.collectionId);
    if (!collection) return true;
    let names = members.get(collection.id);
    if (!names) {
      names = new Set(collection.repoFullNames.map(nameKey));
      members.set(collection.id, names);
    }
    if (!names.has(nameKey(tomb.repo))) return true;
    const known = listDates.get(collection.id) ?? collection.updatedAt ?? collection.createdAt;
    const at = returnedAt(tomb);
    if (timeOf(known) < timeOf(at)) listDates.set(collection.id, at);
    return false;
  });

  if (
    decisionRemovedAt.length === undone.length &&
    tagRemovedAt.length === untagged.length &&
    collectionMemberRemovedAt.length === takenOut.length
  ) {
    return state;
  }
  const next =
    listDates.size === 0
      ? state
      : {
          ...state,
          starCollections: state.starCollections?.map((c) =>
            listDates.has(c.id) ? { ...c, updatedAt: listDates.get(c.id) } : c,
          ),
        };
  return withGistSyncMeta(next, {
    ...(Object.keys(noteEditedAt).length > 0 ? { noteEditedAt } : {}),
    ...(meta.decisionRemovedAt ? { decisionRemovedAt } : {}),
    ...(meta.tagRemovedAt ? { tagRemovedAt } : {}),
    ...(meta.collectionMemberRemovedAt ? { collectionMemberRemovedAt } : {}),
  });
}

function newestFirst<T extends { removedAt: string }>(tombstones: readonly T[]): T[] {
  return [...tombstones]
    .sort((a, b) => timeOf(b.removedAt) - timeOf(a.removedAt))
    .slice(0, MAX_TOMBSTONES);
}

/** Records the removal of a collection or view that was last changed at `changedAt`. */
export function recordRemovedRow(
  state: AsterismState,
  kind: RemovedRowKind,
  id: string,
  changedAt: string | undefined,
  now: string,
): AsterismState {
  const others = (getGistSyncMeta(state)[kind] ?? []).filter((tomb) => tomb.id !== id);
  return withGistSyncMeta(state, {
    [kind]: newestFirst([{ id, removedAt: laterThan(changedAt, now) }, ...others]),
  });
}

export function recordRemovedTastemaker(
  state: AsterismState,
  login: string,
  now: string,
): AsterismState {
  const key = login.trim().toLowerCase();
  const before = getGistSyncMeta(state).removedTastemakers ?? [];
  const previous = before.find((tomb) => tomb.login.toLowerCase() === key);
  // Someone added back counts as added 1 ms after the removal, so this one must be later still.
  const readdedAt = previous && laterThan(previous.removedAt, previous.removedAt);
  return withGistSyncMeta(state, {
    removedTastemakers: newestFirst([
      { login: key, removedAt: laterThan(readdedAt, now) },
      ...before.filter((tomb) => tomb !== previous),
    ]),
  });
}

/* ------------------------------------------------------------------ *
 * Rows seen in the gist
 * ------------------------------------------------------------------ */

/** FNV-1a. Tells versions of one row apart; not for security. */
function hash(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

type Row<K extends "decisions" | "decisionAnnotations" | "collections"> = GistSyncPayload[K][number];
type CurationRuleRow = NonNullable<GistSyncPayload["curationRules"]>[number];
type PreferenceRow = GistSyncPayload["tasteMemory"]["preferences"][number];

/** [key, hash] of a row, per kind. The spelling of the repository name does not count. */
export const rowVersion = {
  decision: (d: Row<"decisions">): [string, string] => [
    `d:${d.repo.toLowerCase()}`,
    hash([d.status, d.decidedAt, d.note, d.tags, d.reasonCode]),
  ],
  annotation: (a: Row<"decisionAnnotations">): [string, string] => [
    `a:${a.repo.toLowerCase()}`,
    hash([a.note, a.tags]),
  ],
  collection: (c: Row<"collections">): [string, string] => [
    `c:${c.id}`,
    hash([c.name, c.repos, c.updatedAt]),
  ],
  preference: (p: PreferenceRow): [string, string] => [
    `p:${p.id || p.label.toLowerCase()}`,
    hash([p.label, p.kind, p.keywords, p.enabled]),
  ],
  // Payload rules are normalized, which also fixes the order of their fields.
  curationRule: (r: CurationRuleRow): [string, string] => [`r:${r.id}`, hash(r)],
};

export function wasSeen(meta: GistSyncMeta, [key, version]: [string, string]): boolean {
  return meta.seenRows?.[key]?.includes(version) ?? false;
}

/** True when the row is exactly the version the gist held last time. */
export function isLastSeen(meta: GistSyncMeta, [key, version]: [string, string]): boolean {
  return meta.seenRows?.[key]?.at(-1) === version;
}

/**
 * What was seen in one gist says nothing about another one: its rows would look removed here.
 * Unchanged when `gistId` is the gist in use.
 */
export function forgetOtherGist(state: AsterismState, gistId: string | undefined): AsterismState {
  const { seenRows, companions, refusedPreferences, ...meta } = getGistSyncMeta(state);
  if (state.config.gistSync?.gistId === gistId || (!seenRows && !companions && !refusedPreferences)) return state;
  const next: GistSyncMetaState = { ...state, gistSyncMeta: meta };
  return next;
}

/** Keep repository, following and list operations intact when retiring unsafe Gist writes. */
export function removeLegacyGistPushes(state: AsterismState): AsterismState {
  const { syncQueue } = state;
  if (!syncQueue?.items.some((item) => item.kind === "push_gist")) return state;
  const items = syncQueue.items.filter((item) => item.kind !== "push_gist");
  return { ...state, syncQueue: { ...syncQueue, items } };
}

export function requireGistReview(state: AsterismState): AsterismState {
  const { config } = state;
  if (!config.gistSync?.gistId) return state;
  return {
    ...state,
    config: {
      ...config,
      autoGistSync: false,
      gistSync: { ...config.gistSync, etag: undefined, writeVerified: false, reviewRequired: true },
    },
  };
}

/**
 * For a stored state that may be older than the one that was lost: a permission in it may have been
 * withdrawn since. It is read before migration, so parts may be missing or malformed. Mirrors
 * `revoke_gist_permission` in the desktop shell's `storage.rs`; both are tested with
 * `shared/gist-restore-cases.json`.
 */
export function revokeStoredGistPermission(state: AsterismState): AsterismState {
  const next = structuredClone(state);
  const { config, syncQueue } = next as Partial<AsterismState>;
  if (config?.autoGistSync) config.autoGistSync = false;
  const link = config?.gistSync;
  if (link && typeof link === "object") {
    delete link.etag;
    link.writeVerified = false;
    link.reviewRequired = true;
  }
  if (!Array.isArray(syncQueue?.items)) return next;
  if (typeof link?.gistId === "string" && GIST_ID_RE.test(link.gistId)) {
    syncQueue.items = syncQueue.items.filter((item) => item?.kind !== "push_gist");
    return next;
  }
  // It may have created a Gist, which hydration has to see to guard against a second one. A
  // given-up operation is never sent.
  for (const item of syncQueue.items) {
    if (item?.kind !== "push_gist") continue;
    item.status = "dead_letter";
    delete item.nextRetryAt;
  }
  return next;
}

/** The state without its gist link. */
export function withoutGist(state: AsterismState): AsterismState {
  const { gistSync: _gistSync, ...config } = state.config;
  return removeLegacyGistPushes(forgetOtherGist({ ...state, config: { ...config, autoGistSync: false } }, ""));
}

/** Remembers `payload` as the current content of the gist. */
export function rememberGistContent(state: AsterismState, payload: GistSyncPayload): AsterismState {
  const seenRows = { ...getGistSyncMeta(state).seenRows };
  const versions = [
    ...payload.decisions.map(rowVersion.decision),
    ...payload.decisionAnnotations.map(rowVersion.annotation),
    ...payload.collections.map(rowVersion.collection),
    ...payload.tasteMemory.preferences.map(rowVersion.preference),
    ...(payload.curationRules ?? []).map(rowVersion.curationRule),
  ];
  for (const [key, version] of versions) {
    const known = seenRows[key] ?? [];
    if (known.at(-1) === version) continue;
    seenRows[key] = [...known.filter((v) => v !== version), version].slice(-MAX_SEEN_VERSIONS);
  }
  return withGistSyncMeta(state, { seenRows });
}

/* ------------------------------------------------------------------ *
 * Storage
 * ------------------------------------------------------------------ */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readTombstones<K extends "id" | "login">(
  value: unknown,
  field: K,
): Array<Record<K, string> & { removedAt: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Array<Record<K, string> & { removedAt: string }> = [];
  for (const row of value) {
    if (!isRecord(row)) continue;
    const name = row[field];
    const { removedAt } = row;
    if (typeof name !== "string" || !name.trim()) continue;
    if (typeof removedAt !== "string" || !timeOf(removedAt)) continue;
    out.push({ [field]: name, removedAt } as Record<K, string> & { removedAt: string });
  }
  return out.length > 0 ? newestFirst(out) : undefined;
}

function readPreferences(value: unknown): PreferenceSnapshot | undefined {
  if (!isRecord(value)) return undefined;
  const clean = normalizePreferenceSnapshot(value);
  return Object.keys(clean).length > 0 ? clean : undefined;
}

/** Reads the record from storage or a backup; damaged rows are dropped. */
export function normalizeGistSyncMeta(value: unknown): GistSyncMeta | undefined {
  if (!isRecord(value)) return undefined;
  const out: GistSyncMeta = {};
  const removedCollections = readTombstones(value.removedCollections, "id");
  if (removedCollections) out.removedCollections = removedCollections;
  const removedSavedViews = readTombstones(value.removedSavedViews, "id");
  if (removedSavedViews) out.removedSavedViews = removedSavedViews;
  const removedTastemakers = readTombstones(value.removedTastemakers, "login");
  if (removedTastemakers) out.removedTastemakers = removedTastemakers;
  const rows = (list: unknown) => (Array.isArray(list) ? list : []);
  // The payload builder drops damaged and unsafe rows, keeps one per item and applies the limit.
  const base = isRecord(value.companions) ? value.companions : {};
  const optionalRows = (list: unknown) => (Array.isArray(list) ? list : undefined);
  const {
    decisionRemovedAt,
    tagRemovedAt,
    collectionMemberRemovedAt,
    readingQueue,
    smartCollections,
    preferences,
  } = buildGistSyncPayload({
    readingQueue: optionalRows(base.readingQueue),
    smartCollections: optionalRows(base.smartCollections),
    preferences: base.preferences,
    decisionRemovedAt: rows(value.decisionRemovedAt),
    tagRemovedAt: rows(value.tagRemovedAt),
    collectionMemberRemovedAt: rows(value.collectionMemberRemovedAt),
  });
  if (decisionRemovedAt?.length) out.decisionRemovedAt = decisionRemovedAt;
  if (tagRemovedAt?.length) out.tagRemovedAt = tagRemovedAt;
  if (collectionMemberRemovedAt?.length) out.collectionMemberRemovedAt = collectionMemberRemovedAt;
  if (readingQueue || smartCollections || preferences) {
    out.companions = {
      ...(readingQueue && { readingQueue }),
      ...(smartCollections && { smartCollections }),
      ...(preferences && { preferences }),
    };
  }
  const refusedPreferences = readPreferences(value.refusedPreferences);
  if (refusedPreferences) out.refusedPreferences = refusedPreferences;
  if (isRecord(value.folderPreferences)) {
    const { baseRevision, seen: rawSeen, refused: rawRefused } = value.folderPreferences;
    const seen = readPreferences(rawSeen);
    const refused = readPreferences(rawRefused);
    if (seen || refused) out.folderPreferences = {
      ...(typeof baseRevision === "string" && /^[0-9a-f]{64}$/.test(baseRevision) && { baseRevision }),
      ...(seen && { seen }), ...(refused && { refused }),
    };
  }
  if (isRecord(value.noteEditedAt)) {
    const valid = Object.entries(value.noteEditedAt).filter(
      (entry): entry is [string, string] =>
        entry[0].includes("/") && typeof entry[1] === "string" && timeOf(entry[1]) > 0,
    );
    if (valid.length > 0) out.noteEditedAt = Object.fromEntries(valid);
  }
  if (isRecord(value.seenRows)) {
    const seenRows: Record<string, string[]> = {};
    for (const [key, versions] of Object.entries(value.seenRows)) {
      if (!SEEN_KEY_RE.test(key) || !Array.isArray(versions)) continue;
      const valid = versions.filter((v): v is string => typeof v === "string" && HASH_RE.test(v));
      if (valid.length > 0) seenRows[key] = valid.slice(-MAX_SEEN_VERSIONS);
    }
    if (Object.keys(seenRows).length > 0) out.seenRows = seenRows;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
