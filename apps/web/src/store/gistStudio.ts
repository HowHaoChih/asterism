/**
 * The Gist sync studio: compare first, then merge, push or pull.
 *
 * Manual actions keep these rules:
 * - Nothing changes on either side before the reader has seen a comparison and picked a direction.
 * - The gist is downloaded again right before a change. When it is not the one that was compared,
 *   nothing happens and a new comparison is returned.
 * - A note the other side has never held is not replaced unless the reader confirmed exactly that.
 * - Only a gist GitHub calls private is read or written.
 */
import {
  buildGistSyncPayload,
  compareGistSyncBase,
  compareGistSyncPayloads,
  adoptGistRows,
  describeGistRow,
  findLostNotes,
  gistConflictId,
  listGistConflicts,
  GIST_ID_RE,
  GIST_SYNC_ERROR_CODES,
  isSafeGistAutoMerge,
  joinGistNotes,
  mergeGistCompanions,
  pullFromPrivateGist,
  pushToPrivateGist,
  sameGistSyncContent,
  summarizeGistSyncEffect,
  type AsterismState,
  type GistConflict,
  type GistConflictChoice,
  type GistSyncComparison,
  type GistSyncCompanions,
  type GistSyncEffect,
  type GistSyncError,
  type GistSyncLostNote,
  type GistSyncPayload,
  type GistSyncTombstone,
  type GistSyncTrigger,
  type IsUnchangedSinceSync,
  type PreferenceKey,
  type PreferenceSnapshot,
} from "@asterism/core";
import { flushSync } from "react-dom";
import { flushAutosave } from "./backupRestoreFlow";
import {
  commonRows,
  companionRows,
  fitMergedLists,
  readLocalLists,
  storeLocalLists,
  type FittedLists,
  type LocalLists,
  type StoredLists,
} from "./gistCompanions";
import { acknowledgePreferenceChoices, readPreferenceChoices, readPreferenceChoiceState } from "../lib/preferenceWrites";
import { applyConflictChoices } from "./gistConflicts";
import { createPrivateGist } from "./gistCreateRecovery";
import { captureGistWriteAuthorization, getGistAuthorizationRevision, getGistStudioAccess, mayHaveWrittenGist, verifyGistAccount, type GistDiscoveryResult, type GistStudioAccess } from "./gistStudioAccess";
import { clearGistSyncJournal, recordGistSyncEvent } from "./gistSyncJournal";
import { hasVerifiedGistWrite, rememberGistAutoHistoryReview, rememberGistAutoPending } from "./gistAutoStatus";
import {
  forgetOtherGist,
  getGistSyncMeta,
  isLastSeen,
  requireGistReview,
  recordNoteEdit,
  rememberGistContent,
  rowVersion,
  wasSeen,
  withGistSyncMeta,
  withoutGist,
  withPreferenceChoices,
  removeLegacyGistPushes,
} from "./gistSyncMeta";
import { applyGistPull, buildGistPushPayload, buildLocalGistPayload, recordGistSync } from "./starManager";
import type { GistSyncActionErrorCode } from "./useStarManager";

/** `merge` changes both sides, `push` only the gist and `pull` only this device. */
export type GistStudioMode = "merge" | "push" | "pull";
export const GIST_STUDIO_MODES: readonly GistStudioMode[] = ["merge", "push", "pull"];

/** Codes only the studio has; its dialog holds their copy. */
export type GistStudioOnlyCode =
  /** GitHub lets the token read the gist but not change it. */
  | "gist_sync.not_writable"
  /** The upload was sent, but its answer got lost: the gist may have changed. */
  | "gist_sync.upload_unknown"
  /** The browser does not let us read the preferences; nothing was compared or sent. */
  | "gist_sync.storage_unreadable";
export type GistStudioErrorCode = GistSyncActionErrorCode | GistStudioOnlyCode | "unknown";

/** How much of what a sync brought to this device its storage has kept. */
export type GistLocalResult = "all" | "some" | "none" | "unknown";

export interface GistStudioFailure {
  ok: false;
  code: GistStudioErrorCode;
  /** Set when a merge changed this device before its upload failed. */
  local?: GistLocalResult;
}

export interface GistStudioOutcome {
  /** What the choice does to this device and to the gist. */
  device: GistSyncEffect;
  gist: GistSyncEffect;
  /**
   * Notes and goals this choice replaces although the other side has never held them. Always empty
   * for a merge, except for two research goals that do not fit together.
   */
  atRisk: GistSyncLostNote[];
  /** Rows of the gist without room on this device; they stay in the gist. */
  leftOut: number;
}

export interface GistStudioPreview {
  gistId: string;
  /** True when this device is linked to the gist already. */
  linked: boolean;
  /** When the gist was written last. */
  remoteUpdatedAt: string;
  comparison: GistSyncComparison;
  outcomes: Record<GistStudioMode, GistStudioOutcome>;
  /** The exact content that was compared. */
  remoteText: string;
  /** Rows both sides changed; `merged` is what keeping both leaves in place. */
  conflicts: Array<GistConflict & { merged: string }>;
}

export interface GistStudioDone {
  ok: true;
  mode: GistStudioMode | "create";
  gistId: string;
  url?: string;
  device: GistSyncEffect;
  gist: GistSyncEffect;
  /** False when this device did not keep everything, or not for certain. */
  stored: boolean;
  /** How much it kept, unless `stored`. */
  local?: GistLocalResult;
}

export interface GistPreferenceAccess {
  read: () => PreferenceSnapshot;
  /**
   * Applies the given preferences, and says which of them the browser kept. `unread` are those of
   * `failed` that could not be read back.
   */
  apply: (changes: PreferenceSnapshot) => {
    saved: readonly PreferenceKey[]; failed: readonly PreferenceKey[]; unread?: readonly PreferenceKey[];
    /** Those of `failed` that the sync brought, with their values; the others are edits of the reader. */
    refused?: PreferenceSnapshot;
  };
  /** Where screen and storage are not the same. Without it, they always are. */
  unsettled?: () => {
    stored: PreferenceSnapshot;
    /** The screen shows something else than the storage holds. */
    differ: readonly PreferenceKey[];
    /** Those of `differ` that are edits of the reader; `read` answers with the edit. */
    unsaved: readonly PreferenceKey[];
    /** The storage could not be read, so `read` leaves them out. */
    unread: readonly PreferenceKey[];
  };
}

const NO_EFFECT: GistSyncEffect = { added: 0, updated: 0, removed: 0 };
const fail = (code: GistStudioErrorCode): GistStudioFailure => ({ ok: false, code });

/* ------------------------------------------------------------------ *
 * Planning: no I/O below this line until the actions
 * ------------------------------------------------------------------ */

interface LocalSide {
  state: AsterismState;
  lists: LocalLists;
  preferences: PreferenceSnapshot | undefined;
}

export const pickPreferences = (from: PreferenceSnapshot | undefined, keys: readonly PreferenceKey[]): PreferenceSnapshot =>
  Object.fromEntries(keys.flatMap((key) => (from?.[key] === undefined ? [] : [[key, from[key]]])));

/** The preferences of this device for a comparison, and what is left to store of them. */
export function readForSync(
  access: GistPreferenceAccess | undefined, base: PreferenceSnapshot | undefined, remote?: PreferenceSnapshot,
) {
  const { stored = {}, differ = [], unsaved = [], unread = [] } = access?.unsettled?.() ?? {};
  // An edit the gist has already is only missing in the storage, like anything else it brings.
  const edits = unsaved.filter((key) => !remote || remote[key] !== access?.read()[key]);
  const known = pickPreferences(stored, differ.filter((key) => !edits.includes(key)));
  const preferences = access && { ...pickPreferences(base, differ), ...access.read(), ...known };
  return {
    preferences,
    differ,
    /** The stored values behind the edits: what the next start of the app compares with. */
    behind: Object.fromEntries(edits.map((key) => [key, stored[key]])) as PreferenceSnapshot,
    unread: unread.length > 0,
  };
}

function acknowledgeGistPreferences(
  access: GistPreferenceAccess | undefined,
  choices: ReturnType<typeof readPreferenceChoiceState>,
  compared: PreferenceSnapshot | undefined,
  confirmed: PreferenceSnapshot | undefined,
  superseded: PreferenceSnapshot = {},
) {
  if (!access) return;
  const latest = readForSync(access, confirmed);
  if (latest.unread) return;
  acknowledgePreferenceChoices("gist", choices, (key) => (key in superseded && superseded[key] === latest.preferences?.[key]) ||
    (!latest.differ.includes(key) && compared?.[key] !== undefined &&
      compared[key] === confirmed?.[key] && compared[key] === latest.preferences?.[key]));
}

/** The payload this device would upload on its own. */
export function localPayload({ state, lists, preferences }: LocalSide, now: string): GistSyncPayload {
  const { readingQueue, smartCollections, preferences: cleanPreferences } = buildGistSyncPayload(
    companionRows(lists, preferences),
    { now },
  );
  return {
    ...buildLocalGistPayload(state, now),
    readingQueue,
    smartCollections,
    ...(cleanPreferences && { preferences: cleanPreferences }),
  };
}

/** What the record of the last sync says about each row of the two payloads. */
function sinceLastSync(
  state: AsterismState,
  local: GistSyncPayload,
  remote: GistSyncPayload,
): IsUnchangedSinceSync {
  const meta = getGistSyncMeta(state);
  const base = meta.companions ?? {};
  const lastSync = Date.parse(state.config.gistSync?.lastSyncedAt ?? "") || 0;
  const isOld = (at: string | undefined) => lastSync > 0 && (Date.parse(at ?? "") || 0) <= lastSync;
  const read = (payload: GistSyncPayload, isKnown: (row: [string, string]) => boolean) => {
    const known = new Set<string>();
    const edited = new Set<string>();
    const sort = (section: string, key: string, unchanged: boolean) =>
      (unchanged ? known : edited).add(`${section}\n${key}`);
    for (const row of payload.decisions) {
      sort("repo", row.repo.toLowerCase(), isKnown(rowVersion.decision(row)));
    }
    for (const row of payload.decisionAnnotations) {
      sort("repo", row.repo.toLowerCase(), isKnown(rowVersion.annotation(row)));
    }
    for (const row of payload.collections) {
      sort("collections", row.id, isKnown(rowVersion.collection(row)));
    }
    for (const row of payload.curationRules ?? []) {
      sort("curationRules", row.id, isKnown(rowVersion.curationRule(row)));
    }
    for (const row of payload.tasteMemory.preferences) {
      const key = row.id ? `id:${row.id}` : `label:${row.label.toLowerCase()}`;
      sort("taste", key, isKnown(rowVersion.preference(row)));
    }
    // No version of these is recorded; their own date has to do.
    sort("taste", "summary", isOld(payload.tasteMemory.updatedAt));
    for (const row of payload.savedViews ?? []) sort("savedViews", row.id, isOld(row.updatedAt));
    for (const row of payload.tastemakers) sort("people", row.login.toLowerCase(), isOld(row.addedAt));

    const goals = new Map(base.readingQueue?.map((row) => [row.repo.toLowerCase(), row]));
    for (const row of payload.readingQueue ?? []) {
      const before = goals.get(row.repo.toLowerCase());
      const unchanged = before?.status === row.status && before.goalNote === row.goalNote;
      sort("readingQueue", row.repo.toLowerCase(), unchanged);
    }
    const smart = new Map(base.smartCollections?.map((row) => [row.id, JSON.stringify([row.name, row.rules])]));
    for (const row of payload.smartCollections ?? []) {
      sort("smartCollections", row.id, smart.get(row.id) === JSON.stringify([row.name, row.rules]));
    }
    for (const [key, value] of Object.entries(payload.preferences ?? {})) {
      sort("preferences", key, base.preferences?.[key as keyof PreferenceSnapshot] === value);
    }
    return (section: string, key: string) => known.has(`${section}\n${key}`) && !edited.has(`${section}\n${key}`);
  };
  const sides = {
    local: read(local, (row) => isLastSeen(meta, row)),
    remote: read(remote, (row) => wasSeen(meta, row)),
  };
  return (side, section, key) =>
    sides[side](section === "notes" || section === "tags" || section === "decisions" ? "repo" : section, key);
}

/** Replaces the note of a repository, on its decision or beside it, and dates the edit. */
function withNote(state: AsterismState, repoKey: string, edit: (note: string) => string, now: string): AsterismState {
  const own = Object.keys(state.decisions).find((repo) => repo.toLowerCase() === repoKey);
  if (own) {
    const decision = state.decisions[own];
    const decisions = { ...state.decisions, [own]: { ...decision, note: edit(decision.note ?? "") } };
    return recordNoteEdit({ ...state, decisions }, decision, now);
  }
  const annotations = { ...state.decisionAnnotations };
  const name = Object.keys(annotations).find((repo) => repo.toLowerCase() === repoKey) ?? repoKey;
  annotations[name] = { ...annotations[name], note: edit(annotations[name]?.note ?? "") };
  return { ...state, decisionAnnotations: annotations };
}

function rawNote(state: AsterismState, repoKey: string): string {
  for (const rows of [state.decisions, state.decisionAnnotations ?? {}]) {
    for (const [repo, row] of Object.entries(rows)) {
      if (repo.toLowerCase() === repoKey && row.note?.trim()) return row.note;
    }
  }
  return "";
}

const payloadNote = (payload: GistSyncPayload, repoKey: string): string =>
  [...payload.decisions, ...payload.decisionAnnotations].find(
    (row) => row.note && row.repo.toLowerCase() === repoKey,
  )?.note ?? "";

/** Merges the gist into the state. Where both sides wrote a note, the newer one comes first. */
function mergeState(
  state: AsterismState,
  local: GistSyncPayload,
  remote: GistSyncPayload,
  isUnchanged: IsUnchangedSinceSync,
  now: string,
  exactNotes: boolean,
): AsterismState {
  let next = applyGistPull(state, remote, now, { keepLocalRemovals: true }).state;
  const after = buildLocalGistPayload(next, now);
  const lost = (side: "local" | "remote", payload: GistSyncPayload) =>
    findLostNotes({ ...payload, readingQueue: undefined }, after, { exactNotes }).filter(
      ({ key }) => !isUnchanged(side, "notes", key),
    );
  for (const { key } of lost("local", local)) {
    const mine = rawNote(state, key);
    next = withNote(next, key, (note) => joinGistNotes(note, mine), now);
  }
  for (const { key } of lost("remote", remote)) {
    next = withNote(next, key, (note) => joinGistNotes(note, payloadNote(remote, key)), now);
  }
  return next;
}

/**
 * Removals only the gist knows. Overwriting the gist must not forget them, or a third device would
 * bring back what was removed. One whose item this device still has is dropped: the item wins.
 */
function withRemoteRemovals(local: GistSyncPayload, remote: GistSyncPayload): GistSyncPayload {
  const lists = new Map(local.collections.map((c) => [c.id, new Set(c.repos.map((r) => r.toLowerCase()))]));
  const repos = new Set(local.decisions.map((row) => row.repo.toLowerCase()));
  const tags = new Set(
    [...local.decisions, ...local.decisionAnnotations].flatMap((row) =>
      row.tags.map((tag) => `${row.repo}\n${tag}`.toLowerCase()),
    ),
  );
  const views = new Set(local.savedViews?.map((view) => view.id));
  const people = new Set(local.tastemakers.map((row) => row.login.toLowerCase()));
  const byId = (mine: GistSyncTombstone[] | undefined, theirs: GistSyncTombstone[] | undefined, has: (id: string) => boolean) => {
    if (!theirs) return mine;
    const known = new Set(mine?.map((tomb) => tomb.id));
    return [...(mine ?? []), ...theirs.filter(({ id }) => !known.has(id) && !has(id))];
  };
  // The upload keeps one tombstone per item and applies the limit.
  const add = <T,>(mine: T[] | undefined, theirs: T[] | undefined, has: (tomb: T) => boolean) =>
    theirs ? [...(mine ?? []), ...theirs.filter((tomb) => !has(tomb))] : mine;
  const removed = new Set(local.removedTastemakers.map((tomb) => tomb.login.toLowerCase()));
  return {
    ...local,
    removedTastemakers: [
      ...local.removedTastemakers,
      ...remote.removedTastemakers.filter(
        ({ login }) => !removed.has(login.toLowerCase()) && !people.has(login.toLowerCase()),
      ),
    ],
    removedCollections: byId(local.removedCollections, remote.removedCollections, (id) => lists.has(id)),
    removedSavedViews: byId(local.removedSavedViews, remote.removedSavedViews, (id) => views.has(id)),
    decisionRemovedAt: add(local.decisionRemovedAt, remote.decisionRemovedAt, (t) => repos.has(t.repo)),
    tagRemovedAt: add(local.tagRemovedAt, remote.tagRemovedAt, (t) => tags.has(`${t.repo}\n${t.tag}`)),
    collectionMemberRemovedAt: add(
      local.collectionMemberRemovedAt,
      remote.collectionMemberRemovedAt,
      (t) => lists.get(t.collectionId)?.has(t.repo) ?? false,
    ),
  };
}

interface Plan {
  state: (state: AsterismState) => AsterismState;
  /** What goes to the gist, or null for a pull. */
  upload: GistSyncPayload | null;
  lists: FittedLists;
  /** Only the preferences that change here. */
  preferences: PreferenceSnapshot;
  outcome: GistStudioOutcome;
  local: GistSyncPayload;
  after: GistSyncPayload;
  next: AsterismState;
}

export function planSync(
  side: LocalSide, remote: GistSyncPayload, mode: GistStudioMode, now: string,
  automatic?: { base?: GistSyncPayload; folder?: true },
): Plan {
  const local = localPayload(side, now);
  const base = automatic?.base;
  const isUnchanged = base ? compareGistSyncBase(local, remote, base)
    : automatic?.folder ? () => false : sinceLastSync(side.state, local, remote);
  const merged: GistSyncCompanions =
    mode === "push"
      ? local
      : mergeGistCompanions(local, remote, {
          base: automatic?.folder ? base : getGistSyncMeta(side.state).companions,
          ...(mode === "pull" && { prefer: "gist" as const }),
        });
  const lists = fitMergedLists(side.lists, local, merged);
  const transition = (state: AsterismState): AsterismState => {
    if (mode === "push") return state;
    if (mode === "pull") return applyGistPull(state, remote, now, { preferGist: true }).state;
    return mergeState(state, local, remote, isUnchanged, now, Boolean(automatic));
  };
  const next = transition(side.state);
  const preferences = Object.fromEntries(
    Object.entries(side.preferences ? (merged.preferences ?? {}) : {}).filter(
      ([key, value]) => local.preferences?.[key as keyof PreferenceSnapshot] !== value,
    ),
  );
  const after = localPayload(
    { state: next, lists, preferences: side.preferences && { ...side.preferences, ...preferences } },
    now,
  );

  let upload: GistSyncPayload | null = null;
  if (mode !== "pull") {
    const sections: GistSyncCompanions = {
      readingQueue: merged.readingQueue,
      smartCollections: merged.smartCollections,
      // Without access to them, this device passes the preferences of the gist on.
      preferences: side.preferences ? merged.preferences : remote.preferences,
    };
    const own = { ...buildGistPushPayload(next, remote, now), ...sections };
    upload = mode === "push" ? withRemoteRemovals(own, remote) : own;
  }

  const lostHere = findLostNotes(local, after).filter(
    ({ section, key }) => !isUnchanged("local", section, key),
  );
  const lostThere = upload
    ? findLostNotes(remote, upload).filter(({ section, key }) => !isUnchanged("remote", section, key))
    : [];
  return {
    state: transition,
    local,
    after,
    next,
    upload,
    lists,
    preferences,
    outcome: {
      device: summarizeGistSyncEffect(local, after),
      gist: upload ? summarizeGistSyncEffect(remote, upload) : NO_EFFECT,
      atRisk: [...lostHere, ...lostThere],
      leftOut: lists.leftOut.queue.length + lists.leftOut.smartCollections.length,
    },
  };
}

/** Detect notes whose device-only text the shared format redacts or truncates. */
export function losesPrivateNotes(state: AsterismState, plan: Plan): boolean {
  for (const rows of [state.decisions, state.decisionAnnotations ?? {}]) {
    for (const [repo, row] of Object.entries(rows)) {
      const original = row.note?.trim();
      if (original && original !== payloadNote(plan.local, repo.toLowerCase()) &&
          !rawNote(plan.next, repo.toLowerCase()).includes(original)) return true;
    }
  }
  return false;
}

export interface GistAutoCache {
  payload?: GistSyncPayload;
  etag?: string;
  version?: string;
}

export type GistAutoFailureCode = GistStudioErrorCode | "review" | "storage" | "remote_changed" | "concurrent_write";

interface GistAutoRequest {
  gistId: string;
  cache?: GistAutoCache;
  push: boolean;
  trigger: GistSyncTrigger;
  isCurrent: () => boolean;
  canPush: () => boolean;
  onCheck: () => void;
  onSync: () => void;
  onApply: (content: GistSyncPayload) => void;
}

export type GistAutoResult =
  | { ok: true; cache: GistAutoCache; pushed: boolean; consumedEdit: boolean }
  | { ok: false; code: GistAutoFailureCode };

/** Content watched by the scheduler. No wall-clock change counts as an edit. */
export function readGistAutoContent(
  state: AsterismState,
  preferences: GistPreferenceAccess,
): GistSyncPayload {
  return localPayload(
    {
      state,
      lists: readLocalLists(),
      preferences: readForSync(preferences, getGistSyncMeta(state).companions?.preferences).preferences,
    },
    "1970-01-01T00:00:00.000Z",
  );
}

const total = ({ added, updated, removed }: GistSyncEffect) => added + updated + removed;
/** Pauses that wait for the reader; every other failure is one of the request. */
const ATTENTION_CODES: ReadonlySet<GistAutoFailureCode> = new Set([
  "review", "remote_changed", "concurrent_write", "storage", "gist_sync.upload_unknown",
  GIST_SYNC_ERROR_CODES.unauthorized, GIST_SYNC_ERROR_CODES.missingScope,
  GIST_SYNC_ERROR_CODES.publicGist, "gist_sync.not_writable",
  GIST_SYNC_ERROR_CODES.wrongOwner,
]);

/** An automatic check uses the same lock as every manual Gist action. */
export async function syncGistAutomatically(
  request: GistAutoRequest,
  preferences: GistPreferenceAccess,
): Promise<GistAutoResult> {
  const { gistId, trigger } = request;
  const changes = { device: 0, gist: 0 };
  const result = await run<GistAutoResult>("pull", async (access, isStale) => {
    const authorization = captureGistWriteAuthorization(access, () => !isStale());
    const current = () => {
      const { gistSync, autoGistSync } = access.getState().config;
      return authorization.isCurrent() && request.isCurrent() && gistSync?.gistId === gistId &&
        autoGistSync === true && hasVerifiedGistWrite(gistSync) && getGistStudioAccess() === access;
    };
    if (!current()) return fail("gist_sync.superseded");
    const account = await verifyGistAccount(access, access.credentialSignal, current);
    if (!current()) return fail("gist_sync.superseded");
    if (!account.ok) {
      if (!authorization.revokeIfRefused(account.error)) authorization.invalidatePreview();
      return readError(account.error);
    }
    const { ownerId } = account;
    const read = (etag?: string) => pullFromPrivateGist(access.http, { gistId, token: access.token, etag, ownerId });
    request.onCheck();
    const previous = request.cache?.payload;
    // Only a payload checked in this runtime supplies an owner-verified validator.
    const pulled = await read(previous ? request.cache?.etag : undefined);
    if (authorization.revokeIfRefused(pulled.error)) return readError(pulled.error);
    if (!current()) return fail("gist_sync.superseded");
    if (!pulled.ok) return readError(pulled.error);
    let push = request.push && request.canPush();
    if (pulled.notModified && !push) {
      return { ok: true, cache: request.cache!, pushed: false, consumedEdit: false };
    }
    const remote = pulled.notModified ? previous : pulled.payload;
    if (!remote) return fail(GIST_SYNC_ERROR_CODES.invalidPayload);
    const version = pulled.notModified ? request.cache?.version : pulled.version;
    const cache: GistAutoCache = { payload: remote, etag: pulled.etag, version };
    const done = (pushed: boolean, consumedEdit: boolean, nextCache: GistAutoCache = cache): GistAutoResult =>
      ({ ok: true, cache: nextCache, pushed, consumedEdit });

    const now = new Date().toISOString();
    // The commit below asks for the very state that was planned from.
    flushSync(() => access.setState((prev) => withPreferenceChoices(prev, "gist")));
    let side = sideOf(access, gistId, preferences);
    let choices = readPreferenceChoiceState("gist");
    const planFor = () => planSync(side, remote, "merge", now, { base: previous });
    let plan = planFor();
    const needsUpload = () => plan.upload !== null && !sameGistSyncContent(remote, plan.upload);
    const preferenceBlocker = () => {
      const { keys, unread } = choices;
      if (side.unread || unread) return "storage";
      // A choice can equal the old base if the new preference outlived the main state.
      if (keys.some((key) => key in plan.preferences)) return "review";
      return null;
    };
    const beforeCheck = preferenceBlocker();
    if (beforeCheck) return { ok: false, code: beforeCheck };
    let checkedVersion = version;
    if (push && needsUpload()) {
      // The Gist PATCH endpoint doesn't offer a compare-and-swap. Check again as close to the
      // write as possible, including visibility, and refuse a version we didn't plan against.
      const verified = await read(cache.etag);
      if (authorization.revokeIfRefused(verified.error)) return readError(verified.error);
      if (!current()) return fail("gist_sync.superseded");
      if (!verified.ok) return readError(verified.error);
      if (!verified.notModified && JSON.stringify(verified.payload) !== JSON.stringify(remote)) {
        return { ok: false, code: "remote_changed" };
      }
      checkedVersion = verified.version ?? checkedVersion;
      push = request.canPush();
      flushSync(() => access.setState((prev) => withPreferenceChoices(prev, "gist")));
      side = sideOf(access, gistId, preferences);
      choices = readPreferenceChoiceState("gist");
      plan = planFor();
      if (pulled.notModified && !push) return done(false, false);
      const afterCheck = preferenceBlocker();
      if (afterCheck) return { ok: false, code: afterCheck };
    }

    if (!plan.upload || !isSafeGistAutoMerge(
      plan.local, remote, plan.after, plan.upload,
      previous
        ? compareGistSyncBase(plan.local, remote, previous)
        : sinceLastSync(side.state, plan.local, remote),
      previous,
    )) return { ok: false, code: "review" };

    if (losesPrivateNotes(side.state, plan)) return { ok: false, code: "review" };
    const applied = { ...pickPreferences(side.preferences, side.differ), ...plan.preferences };

    const upload = push && needsUpload() ? plan.upload : null;
    if (!pulled.notModified || side.differ.length > 0 || !sameGistSyncContent(plan.local, plan.after)) {
      request.onSync();
      const unstored: Unstored = { refused: {} };
      const next = plan.next;
      // Commit against the snapshot we planned from. If another local operation was queued
      // first, let the scheduler recalculate against the committed state.
      flushSync(() => access.setState((prev) => prev === side.state ? next : prev));
      if (access.getState() !== next) return fail("gist_sync.busy");
      flushSync(() => {
        unstored.lists = storeLocalLists(plan.lists);
        if (Object.keys(applied).length === 0) return;
        const { failed, refused = {} } = preferences.apply(applied);
        Object.assign(unstored, { preferences: failed, refused });
      });
      const stored = Object.values(unstored.lists ?? {}).every(Boolean) && !unstored.preferences?.length;
      // What was refused is no edit later on.
      request.onApply(stored ? plan.after : readGistAutoContent(access.getState(), preferences));
      changes.device = total(summarizeGistSyncEffect(plan.local, plan.after));
      if (!stored) {
        flushSync(() => access.setState((prev) => current() && prev.config.gistSync?.gistId === gistId
          ? settle(prev, remote, plan.lists, unstored) : prev));
        if (current()) acknowledgeGistPreferences(preferences, choices, plan.local.preferences, remote.preferences);
        return { ok: false, code: "storage" };
      }
      flushSync(() => access.setState((prev) => current() && prev.config.gistSync?.gistId === gistId
        ? recordGistSync(settle(prev, remote, plan.lists, unstored), gistId, "pull", now, cache.etag, ownerId) : prev));
    }

    if (!current()) return fail("gist_sync.superseded");
    if (!upload) {
      acknowledgeGistPreferences(preferences, choices, plan.local.preferences, remote.preferences);
      return done(false, push);
    }
    request.onSync();
    const pushed = await pushToPrivateGist(access.http, upload, { gistId, token: access.token, knownPrivate: true, ownerId });
    if (authorization.revokeIfRefused(pushed.error)) return readError(pushed.error);
    if (!current()) return fail("gist_sync.superseded");
    if (pushed.error?.code === GIST_SYNC_ERROR_CODES.networkError) {
      // A failed read may retry. An unanswered PATCH needs a fresh comparison and consent.
      flushSync(() => access.setState((prev) => current() && prev.config.gistSync?.gistId === gistId
        ? requireGistReview(prev) : prev));
      authorization.invalidatePreview();
      await saveMainState();
      return fail("gist_sync.upload_unknown");
    }
    if (!pushed.ok) {
      return pushed.error?.code === GIST_SYNC_ERROR_CODES.notFound
        ? fail("gist_sync.not_writable")
        : readError(pushed.error);
    }
    if (checkedVersion && pushed.previousVersion && checkedVersion !== pushed.previousVersion) {
      // The previous revision remains available in GitHub's history for recovery.
      rememberGistAutoHistoryReview(gistId);
      return { ok: false, code: "concurrent_write" };
    }
    changes.gist = total(summarizeGistSyncEffect(remote, upload));
    flushSync(() => access.setState((prev) => current() && prev.config.gistSync?.gistId === gistId
      ? recordGistSync(settle(prev, upload, plan.lists), gistId, "push", now, undefined, ownerId, access.credentialRevision) : prev));
    if (current()) acknowledgeGistPreferences(preferences, choices, plan.local.preferences, upload.preferences);
    // The GET validator described the representation before the write.
    return done(true, true, { payload: upload });
  });
  // A request that never ran says nothing worth keeping.
  if (result.ok) {
    recordGistSyncEvent({
      trigger,
      outcome: result.pushed ? "pushed" : changes.device > 0 ? "merged" : "unchanged",
      ...changes,
    });
  } else if (result.code !== "gist_sync.busy" && result.code !== "gist_sync.superseded") {
    recordGistSyncEvent({
      trigger,
      outcome: ATTENTION_CODES.has(result.code) ? "attention" : "failed",
      ...changes,
      reason: result.code,
    });
  }
  return result;
}

function buildPreview(side: LocalSide, remote: GistSyncPayload, gistId: string, linked: boolean): GistStudioPreview {
  const now = new Date().toISOString();
  const local = localPayload(side, now);
  const outcomes = {} as Record<GistStudioMode, GistStudioOutcome>;
  for (const mode of GIST_STUDIO_MODES) outcomes[mode] = planSync(side, remote, mode, now).outcome;
  const unchanged = sinceLastSync(side.state, local, remote);
  const { after, preferences } = planSync(side, remote, "merge", now);
  const chosen = readPreferenceChoices("gist");
  const unchangedForReview: IsUnchangedSinceSync = (which, section, key) =>
    section === "preferences" && key in preferences && chosen.includes(key as PreferenceKey)
      ? false : unchanged(which, section, key);
  return {
    gistId,
    linked,
    remoteUpdatedAt: remote.updatedAt,
    comparison: compareGistSyncPayloads(local, remote, unchangedForReview),
    conflicts: listGistConflicts(local, remote, unchangedForReview).map((conflict) => ({
      ...conflict,
      merged: describeGistRow(after, conflict),
    })),
    outcomes,
    remoteText: JSON.stringify(remote),
  };
}

/** What a new gist would hold. The other side is empty, so every row counts as only here. */
export function describeLocalContent(state: AsterismState, preferences?: PreferenceSnapshot): GistSyncComparison {
  const now = new Date().toISOString();
  const side = { state, lists: readLocalLists(), preferences };
  return compareGistSyncPayloads(localPayload(side, now), buildGistSyncPayload({}, { now }));
}

/* ------------------------------------------------------------------ *
 * Actions
 * ------------------------------------------------------------------ */

function sideOf(
  access: GistStudioAccess, gistId: string, preferences?: GistPreferenceAccess, remote?: GistSyncPayload,
): LocalSide & ReturnType<typeof readForSync> {
  const state = withPreferenceChoices(forgetOtherGist(access.getState(), gistId), "gist");
  return {
    state,
    lists: readLocalLists(),
    ...readForSync(preferences, getGistSyncMeta(state).companions?.preferences, remote?.preferences),
  };
}

const previewSessions = new WeakMap<GistStudioPreview, {
  signal: AbortSignal; link?: string; linkGeneration?: number; dataGeneration: number; authorization: number;
}>();

function buildSessionPreview(
  access: GistStudioAccess, side: LocalSide, payload: GistSyncPayload, gistId: string,
): GistStudioPreview {
  const preview = buildPreview(side, payload, gistId, linkedId(access) === gistId);
  if (access.credentialSignal) previewSessions.set(preview, {
    signal: access.credentialSignal,
    link: linkedId(access),
    linkGeneration: access.getLinkGeneration?.(),
    dataGeneration: access.getGeneration(),
    authorization: getGistAuthorizationRevision(),
  });
  return preview;
}

const linkedId = (access: GistStudioAccess) => access.getState().config.gistSync?.gistId;

/** Runs a task with the store and the lock; any surprise becomes a failure value. */
async function run<T>(
  direction: "push" | "pull",
  task: (access: GistStudioAccess, isStale: () => boolean) => Promise<T | GistStudioFailure>,
): Promise<T | GistStudioFailure> {
  const access = getGistStudioAccess();
  if (!access) return fail("unknown");
  if (!access.hasAuth) return fail(GIST_SYNC_ERROR_CODES.unauthorized);
  try {
    const result = await access.runExclusive(direction, (generation) => {
      const authorization = getGistAuthorizationRevision();
      const stale = () => !access.hasAuth || access.getGeneration() !== generation ||
        getGistAuthorizationRevision() !== authorization || getGistStudioAccess() !== access;
      return task(access, stale);
    });
    // The lock answers in the store's own shape, whose message is not for the reader.
    return result;
  } catch {
    return fail("unknown");
  }
}

const readError = (error: GistSyncError | undefined): GistStudioFailure =>
  fail(error?.code ?? GIST_SYNC_ERROR_CODES.invalidPayload);

/** Downloads a gist and compares it. Changes nothing, not even the link. */
export function previewGist(
  gistId: string | undefined,
  preferences?: GistPreferenceAccess,
): Promise<GistStudioPreview | GistStudioFailure> {
  // Data an earlier sync could not store gets another try; without any, this does nothing.
  void flushAutosave().catch(() => false);
  return run("pull", async (access, isStale) => {
    const original = linkedId(access);
    const generation = access.getLinkGeneration?.();
    const id = gistId ?? original;
    if (!id) return fail("gist_sync.not_configured");
    if (!GIST_ID_RE.test(id)) return fail("gist_sync.invalid_gist_id");
    const authorization = captureGistWriteAuthorization(access, () => !isStale());
    const account = await verifyGistAccount(access, access.credentialSignal, authorization.isCurrent, gistId !== undefined);
    if (!authorization.isCurrent()) return fail("gist_sync.superseded");
    if (!account.ok) {
      if (!authorization.revokeIfRefused(account.error)) authorization.invalidatePreview();
      return readError(account.error);
    }
    const pulled = await pullFromPrivateGist(access.http, { gistId: id, token: access.token, ownerId: account.ownerId });
    if ((id === original || pulled.error?.code !== GIST_SYNC_ERROR_CODES.wrongOwner) &&
      authorization.revokeIfRefused(pulled.error)) return readError(pulled.error);
    if (isStale() || linkedId(access) !== original || access.getLinkGeneration?.() !== generation) {
      return fail("gist_sync.superseded");
    }
    if (!pulled.ok || !pulled.payload) return readError(pulled.error);
    const side = sideOf(access, id, preferences, pulled.payload);
    if (side.unread) return fail("gist_sync.storage_unreadable");
    return buildSessionPreview(access, side, pulled.payload, id);
  });
}

/** What this device could not store of a sync. */
interface Unstored {
  lists?: StoredLists;
  preferences?: readonly PreferenceKey[];
  /** Those of `preferences` that the gist brought. */
  refused?: PreferenceSnapshot;
  /** Preferences the storage does not have yet, with what it has instead. */
  behind?: PreferenceSnapshot;
}

/**
 * Records what the two sides have in common now. Each list and each preference counts on its own:
 * what was stored moves on, so that a later change of it is an edit, and what was not stored waits.
 */
function settle(
  state: AsterismState,
  shared: GistSyncPayload,
  lists: FittedLists,
  { lists: stored = {}, preferences: failed = [], refused, behind }: Unstored = {},
): AsterismState {
  const next = rememberGistContent(state, shared);
  const before = getGistSyncMeta(next).companions;
  const { readingQueue, smartCollections, preferences } = commonRows(shared, lists);
  const queue = stored.queue === false ? before?.readingQueue : readingQueue;
  const smart = stored.smartCollections === false ? before?.smartCollections : smartCollections;
  const waiting = Object.fromEntries(failed.map((key) => [key, before?.preferences?.[key]])) as PreferenceSnapshot;
  return withGistSyncMeta(next, {
    companions: {
      ...(queue && { readingQueue: queue }),
      ...(smart && { smartCollections: smart }),
      ...(preferences && { preferences: { ...preferences, ...waiting, ...behind } }),
    },
    // An upload alone says nothing new about them.
    ...(refused && { refusedPreferences: refused }),
  });
}

/**
 * Creates a private gist with the data of this device and links it. After a creation without a clear
 * answer this needs a new search and `acceptedAttempt`, the one the reader agreed to repeat.
 */
export function createGist(
  preferences?: GistPreferenceAccess, acceptedAttempt?: string,
): Promise<GistStudioDone | GistStudioFailure> {
  return run<GistStudioDone>("push", async (access, isStale) => {
    if (linkedId(access)) return fail("gist_sync.superseded");
    const now = new Date().toISOString();
    const side = sideOf(access, "", preferences);
    if (side.unread) return fail("gist_sync.storage_unreadable");
    const upload = localPayload(side, now);
    const linkGeneration = access.getLinkGeneration?.();
    const current = () => !isStale() && !linkedId(access) && access.getLinkGeneration?.() === linkGeneration;
    const authorization = captureGistWriteAuthorization(access, current);
    const pushed = await createPrivateGist(access.http, upload, access.token, access.credentialSignal, current, acceptedAttempt);
    if (authorization.revokeIfRefused(pushed.error)) return fail(pushed.error?.code ?? GIST_SYNC_ERROR_CODES.invalidPayload);
    if (!current()) return fail("gist_sync.superseded");
    if (!pushed.ok || !pushed.gistId) {
      const failure = fail(pushed.error?.code ?? GIST_SYNC_ERROR_CODES.invalidPayload);
      // GitHub answers 404, not 403, when a classic token without the scope creates a gist.
      return failure.code === GIST_SYNC_ERROR_CODES.notFound ? fail(GIST_SYNC_ERROR_CODES.missingScope) : failure;
    }
    const { gistId, url } = pushed;
    const lists = fitMergedLists(side.lists, upload, upload);
    access.setState((prev) => prev.config.gistSync?.gistId || isStale() ? prev :
      recordGistSync(settle(forgetOtherGist(prev, gistId), upload, lists, { behind: side.behind, refused: {} }), gistId, "push", now, undefined,
        pushed.ownerId, access.credentialRevision),
    );
    return {
      ok: true,
      mode: "create",
      gistId,
      ...(url && { url }),
      device: NO_EFFECT,
      gist: summarizeGistSyncEffect(buildGistSyncPayload({}, { now }), upload),
      stored: true,
    };
  }).then(recordManualSync);
}

export interface GistSyncRequest {
  /** What the reader looked at. */
  preview: GistStudioPreview;
  mode: GistStudioMode;
  /** The reader agreed to replace the notes listed for this mode. */
  acknowledged: boolean;
  /** For a merge: the side to take per conflict. A missing one keeps both. */
  choices?: Record<string, GistConflictChoice>;
  /** The search a gist that is not linked yet was picked from. It has the last word on linking it. */
  found?: GistDiscoveryResult;
}

/** The gist or this device changed since the comparison; nothing was done. */
export interface GistStudioOutdated {
  ok: false;
  code: "outdated";
  preview: GistStudioPreview;
}

/** Previews whose upload may have arrived. The yes given for them is used up. */
const spentPreviews = new WeakSet<GistStudioPreview>();
const SAVE_TIMEOUT_MS = 10_000;

/** Whether the main state is stored now; null when the storage does not answer in time. */
async function saveMainState(): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), SAVE_TIMEOUT_MS); });
  try {
    return await Promise.race([flushAutosave(true), late]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** The part of a payload that is kept in the main state. */
const mainContent = (payload: GistSyncPayload): GistSyncPayload =>
  ({ ...payload, readingQueue: undefined, smartCollections: undefined, preferences: undefined });

const riskKey = ({ section, key }: GistSyncLostNote) => `${section}\n${key}`;

/** Carries out the choice made for a comparison, and links the gist. */
export function syncGist(
  { preview, mode, acknowledged, choices = {}, found }: GistSyncRequest,
  preferences?: GistPreferenceAccess,
): Promise<GistStudioDone | GistStudioFailure | GistStudioOutdated> {
  const { gistId } = preview;
  if (spentPreviews.has(preview)) return Promise.resolve(fail("gist_sync.upload_unknown"));
  const result = run<GistStudioDone | GistStudioOutdated>(mode === "pull" ? "pull" : "push", async (access, isStale) => {
    const previewSession = previewSessions.get(preview);
    const original = linkedId(access);
    const generation = access.getLinkGeneration?.();
    if (previewSession && (previewSession.signal.aborted || previewSession.link !== original ||
      previewSession.linkGeneration !== generation || previewSession.dataGeneration !== access.getGeneration() ||
      previewSession.authorization !== getGistAuthorizationRevision())) {
      return fail("gist_sync.superseded");
    }
    const choice = original === undefined ? found : undefined;
    if (choice && !choice.isCurrent()) return fail("gist_sync.superseded");
    // Linked to another gist in the meantime.
    if ((linkedId(access) ?? gistId) !== gistId) return fail("gist_sync.superseded");
    const authorization = captureGistWriteAuthorization(access, () => !isStale());
    const account = await verifyGistAccount(access, access.credentialSignal, authorization.isCurrent, true);
    if (!authorization.isCurrent()) return fail("gist_sync.superseded");
    if (!account.ok) {
      if (!authorization.revokeIfRefused(account.error)) authorization.invalidatePreview();
      return readError(account.error);
    }
    const { ownerId } = account;
    const pulled = await pullFromPrivateGist(access.http, { gistId, token: access.token, ownerId });
    if (authorization.revokeIfRefused(pulled.error)) return readError(pulled.error);
    if (isStale() || linkedId(access) !== original || access.getLinkGeneration?.() !== generation) {
      return fail("gist_sync.superseded");
    }
    if (!pulled.ok || !pulled.payload) return readError(pulled.error);
    const remote = pulled.payload;
    const now = new Date().toISOString();
    const current = sideOf(access, gistId, preferences, remote);
    if (current.unread) return fail("gist_sync.storage_unreadable");
    const picked = mode === "merge"
      ? preview.conflicts.filter((row) => (choices[gistConflictId(row)] ?? "both") !== "both")
      : [];
    // A row decided one by one has to read as it did when it was decided.
    const mine = localPayload(current, now);
    const moved = picked.some((row) => describeGistRow(mine, row) !== row.local);
    const resolve = applyConflictChoices(picked, choices, remote, now);
    const side: LocalSide = {
      state: resolve.state(current.state),
      lists: resolve.lists(current.lists),
      preferences: current.preferences && resolve.preferences(current.preferences),
    };
    const target = picked.length > 0 ? adoptGistRows(remote, localPayload(side, now), picked) : remote;
    const plan = planSync(side, target, mode, now);
    const chosenPreferences = Object.fromEntries(
      Object.entries(side.preferences ?? {}).filter(
        ([key, value]) => current.preferences?.[key as keyof PreferenceSnapshot] !== value,
      ),
    );
    // Also what already looks merged on screen, but is not in the storage.
    const applied = { ...pickPreferences(side.preferences, current.differ), ...plan.preferences, ...chosenPreferences };
    const agreed = new Set(acknowledged ? preview.outcomes[mode].atRisk.map(riskKey) : []);
    if (
      JSON.stringify(remote) !== preview.remoteText ||
      moved ||
      !plan.outcome.atRisk.every((note) => agreed.has(riskKey(note)))
    ) {
      return { ok: false, code: "outdated", preview: buildSessionPreview(access, current, remote, gistId) };
    }

    // Nothing was written so far. An overwrite links the gist after GitHub has taken it.
    if (choice && mode !== "push" && !choice.select(gistId)) return fail("gist_sync.superseded");
    const linkedNow = linkedId(access);
    const comparedChoices = readPreferenceChoiceState("gist");
    const unstored: Unstored = {};
    let keeping: Promise<GistLocalResult | undefined> | undefined;
    if (linkedNow !== gistId) {
      rememberGistAutoPending();
      rememberGistAutoHistoryReview();
    }
    if (mode !== "push") {
      unstored.lists = storeLocalLists(plan.lists);
      unstored.refused = {};
      const kept: Array<boolean | null> = Object.values(unstored.lists);
      if (preferences && Object.keys(applied).length > 0) {
        const { saved, failed, unread, refused = {} } = flushSync(() => preferences.apply(applied));
        Object.assign(unstored, { preferences: failed, refused });
        kept.push(...saved.map(() => true), ...failed.map((key) => (unread?.includes(key) ? null : false)));
      }
      flushSync(() => access.setState((prev) => {
        if (isStale() || prev.config.gistSync?.gistId !== linkedNow) return prev;
        const target = original === gistId ? prev : withoutGist(prev);
        const next = plan.state(resolve.state(forgetOtherGist(target, gistId)));
        return recordGistSync(settle(withPreferenceChoices(next, "gist"), remote, plan.lists, unstored), gistId, "pull", now, undefined, ownerId);
      }));
      const changed = !sameGistSyncContent(mainContent(mine), mainContent(plan.after));
      keeping = saveMainState().then((saved) => {
        if (changed || !saved) kept.push(saved);
        if (kept.length === 0) return undefined;
        if (kept.every(Boolean)) return "all";
        if (kept.includes(true) && kept.includes(false)) return "some";
        return kept.includes(null) ? "unknown" : "none";
      });
    }

    let url: string | undefined;
    if (plan.upload) {
      const authorizedLink = access.getState().config.gistSync;
      const writeAuthorization = captureGistWriteAuthorization(access, () => !isStale());
      const currentLink = () => writeAuthorization.isCurrent() && access.getState().config.gistSync === authorizedLink;
      if (!currentLink() || authorizedLink?.gistId !== (mode === "push" ? original : gistId) ||
        (mode === "push" && choice && !choice.isCurrent())) {
        return fail("gist_sync.superseded");
      }
      const { upload } = plan;
      const pushed = await pushToPrivateGist(access.http, upload, {
        gistId,
        token: access.token,
        // Downloaded a moment ago, which a public gist would have refused.
        knownPrivate: true,
        ownerId,
      });
      const revoked = writeAuthorization.revokeIfRefused(pushed.error);
      if (!revoked && !currentLink()) {
        return fail(mayHaveWrittenGist(pushed) ? "gist_sync.write_unconfirmed" : "gist_sync.superseded");
      }
      if (pushed.error?.code === GIST_SYNC_ERROR_CODES.networkError) {
        // It may have arrived. Until the reader has compared again and agreed, nothing is written:
        // this preview is used up, and automatic sync needs a verified link.
        spentPreviews.add(preview);
        flushSync(() => access.setState((prev) => {
          const { gistSync } = prev.config;
          if (!gistSync || gistSync !== authorizedLink || isStale()) return prev;
          const link = { ...gistSync, etag: undefined, writeVerified: false, reviewRequired: true };
          return { ...prev, config: { ...prev.config, gistSync: link } };
        }));
        const local = await keeping;
        return { ...fail("gist_sync.upload_unknown"), ...(local && { local }) };
      }
      if (!pushed.ok) {
        const failure = readError(pushed.error);
        // It could be read just now, so it exists: the token may not write to it.
        const code = failure.code === GIST_SYNC_ERROR_CODES.notFound ? "gist_sync.not_writable" : failure.code;
        const local = await keeping;
        return { ...fail(code), ...(local && { local }) };
      }
      url = pushed.url;
      if (choice && mode === "push" && !choice.select(gistId)) return fail("gist_sync.write_unconfirmed");
      const link = access.getState().config.gistSync;
      access.setState((prev) => !isStale() && prev.config.gistSync === link
        ? recordGistSync(
          settle(forgetOtherGist(removeLegacyGistPushes(prev), gistId), upload, plan.lists,
            mode === "push" ? { behind: current.behind, refused: {} } : { ...unstored, refused: undefined }),
          gistId, "push", now, undefined, ownerId, access.credentialRevision,
        ) : prev);
    }
    const local = await keeping;
    if (!isStale() && linkedId(access) === gistId) {
      // A manual confirmation can explicitly replace an earlier choice, even if storage refused
      // that replacement. That older choice is not an answer to the new refusal.
      const replaced = pickPreferences(current.preferences,
        (unstored.preferences ?? []).filter((key) => key in plan.preferences || key in chosenPreferences));
      acknowledgeGistPreferences(preferences, comparedChoices, plan.after.preferences,
        (plan.upload ?? remote).preferences, replaced);
    }
    const stored = local === undefined || local === "all";
    return {
      ok: true,
      mode,
      gistId,
      ...(url && { url }),
      device: plan.outcome.device,
      gist: plan.outcome.gist,
      stored,
      ...(!stored && { local }),
    };
  });
  return result.then(recordManualSync);
}

/** Logs a manual write. A comparison that changed nothing is not an entry. */
function recordManualSync<T extends GistStudioDone | GistStudioFailure | GistStudioOutdated>(result: T): T {
  if (result.ok) {
    // Rows that were not stored are no change to look back on.
    const device = result.stored ? total(result.device) : 0;
    const gist = total(result.gist);
    // Everything waiting went up with a merge or an overwrite.
    if (result.mode !== "pull") {
      rememberGistAutoPending();
      rememberGistAutoHistoryReview();
    }
    recordGistSyncEvent({
      trigger: "manual",
      outcome: gist > 0 ? "pushed" : !result.stored ? "failed" : device > 0 ? "merged" : "unchanged",
      device,
      gist,
      ...(!result.stored && { reason: "storage" }),
    });
  } else if (result.code !== "outdated" && result.code !== "gist_sync.superseded" &&
    // The log belongs to the sign-in that is active now, not to the one that uploaded.
    result.code !== "gist_sync.write_unconfirmed") {
    recordGistSyncEvent({ trigger: "manual", outcome: "failed", device: 0, gist: 0, reason: result.code });
  }
  return result;
}

export { withoutGist } from "./gistSyncMeta";

/**
 * Forgets the gist on this device. The gist itself, and everything saved here, stay as they are.
 * Also ends the automatic backup, and drops a queued one: it would create a new gist. Refused while
 * a sync runs, which would link the gist again when it ends.
 */
export async function unlinkGist(): Promise<{ ok: true } | GistStudioFailure> {
  const access = getGistStudioAccess();
  if (!access) return fail("unknown");
  return access.runExclusive("push", async () => {
    rememberGistAutoPending();
    rememberGistAutoHistoryReview();
    clearGistSyncJournal();
    access.setState(withoutGist);
    return { ok: true as const };
  });
}
