import type {
  AsterismState,
  CacheEntry,
  SecretPort,
  StoragePort,
  StoredStateEnvelope,
} from "@asterism/core";
import {
  applyJournal,
  diffState,
  readUnloadJournal,
  removeUnloadJournal,
  UNLOAD_JOURNAL_KEY,
  writeUnloadJournal,
} from "./unloadJournal";
import { StorageConflictError, type RecoveryBackupInfo } from "@asterism/core";
import { compactStateForQuota, type QuotaCompactionLevel } from "../store/stateMigrations";

export const DB_NAME = "asterism_v2";
export const DB_VERSION = 1;
export const STORE_STATE = "state";
export const STORE_CACHE = "http_cache";
export const STATE_KEY = "primary";
export const LS_FALLBACK_KEY = "asterism_v2_state_fallback";
export const SECRET_PREFIX = "asterism_secret_";
const SECTION_KEY_PREFIX = "section:";
export const RECOVERY_KEY_PREFIX = "recovery/";
/** Newest recovery backups kept in IndexedDB; older ones are trimmed. */
export const RECOVERY_BACKUP_LIMIT = 3;

export const STATE_ENVELOPE_VERSION = 1;
/** Marks the split-section layout inside the `state` object store. */
export const STATE_STORAGE_FORMAT_SLICED = "sliced-v1";
export const CACHE_MAX_ENTRIES = 300;

interface StateEnvelope {
  __asterismEnvelope: typeof STATE_ENVELOPE_VERSION;
  revision: number;
  savedAt: number;
  state: AsterismState;
}

/**
 * Metadata record stored under `state/primary` for the incremental layout.
 * Each top-level field of AsterismState lives under its own `section:<name>`
 * key and is only rewritten when that field changes.
 */
interface SlicedStateMeta {
  __asterismEnvelope: typeof STATE_ENVELOPE_VERSION;
  storageFormat: typeof STATE_STORAGE_FORMAT_SLICED;
  revision: number;
  savedAt: number;
  sections: string[];
  /** Random id of the tab/port that wrote this meta (diagnostics only; revision drives conflicts). */
  writerId?: string;
}

export interface UnwrappedState {
  state: AsterismState;
  revision: number;
  savedAt: number;
  enveloped: boolean;
}

interface CacheRecord extends CacheEntry {
  /** Monotonic session tick used for LRU ordering. */
  __asterismAccessedAt?: number;
  /** Wall-clock time of the last persisted touch (write-back throttle). */
  __asterismTouchedAt?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Shrinks a state that does not fit; higher levels cut more. */
export type StateCompactor = (state: AsterismState, level: QuotaCompactionLevel) => AsterismState;

const COMPACTION_LEVELS: readonly QuotaCompactionLevel[] = [1, 2, 3];

/** The only sections a compactor may change. Everything else is written exactly as given. */
const COMPACTABLE_SECTIONS = [
  "summaries",
  "briefs",
  "summariesByLang",
  "briefsByLang",
  "starHistory",
  "events",
] as const;

/** Legacy `DOMException.code` values: 22 in the standard, 1014 in older Firefox versions. */
const QUOTA_ERROR_CODES: readonly unknown[] = [22, 1014];

/** True when a write failed because the origin's storage is full. */
export function isQuotaExceededError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  return (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    QUOTA_ERROR_CODES.includes(code)
  );
}

function joinSections(sections: Map<string, string>): string {
  return `{${[...sections].map(([name, json]) => `${JSON.stringify(name)}:${json}`).join(",")}}`;
}

/** Value stored under a `section:*` key whose field the user removed from the state. */
const SECTION_TOMBSTONE_MARKER = "__asterismSectionTombstone";

function isSectionTombstone(value: unknown): boolean {
  return isPlainObject(value) && value[SECTION_TOMBSTONE_MARKER] === true;
}

/**
 * Serializes each top-level field once. The resulting strings are immutable
 * snapshots (so later in-place mutation by the caller cannot leak into a queued
 * save) and double as the diff baseline: a section is rewritten only when its
 * string differs from the last committed one.
 */
function serializeSections(state: AsterismState): Map<string, string> {
  const record = state as unknown as Record<string, unknown>;
  const out = new Map<string, string>();
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (value === undefined) continue;
    const json = JSON.stringify(value);
    if (json === undefined) continue;
    out.set(key, json);
  }
  return out;
}

function newWriterId(): string {
  return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Revision of whatever currently sits under `state/primary` (0 for legacy/raw/absent). */
function storedRevisionOf(raw: unknown): number {
  if (isSlicedStateMeta(raw) || isStateEnvelope(raw)) return raw.revision;
  return 0;
}

function isStateEnvelope(value: unknown): value is StateEnvelope {
  return (
    isPlainObject(value) &&
    value.__asterismEnvelope === STATE_ENVELOPE_VERSION &&
    isPlainObject(value.state) &&
    typeof value.revision === "number" &&
    Number.isFinite(value.revision) &&
    typeof value.savedAt === "number" &&
    Number.isFinite(value.savedAt)
  );
}

function isSlicedStateMeta(value: unknown): value is SlicedStateMeta {
  return (
    isPlainObject(value) &&
    value.__asterismEnvelope === STATE_ENVELOPE_VERSION &&
    value.storageFormat === STATE_STORAGE_FORMAT_SLICED &&
    typeof value.revision === "number" &&
    Number.isFinite(value.revision) &&
    typeof value.savedAt === "number" &&
    Number.isFinite(value.savedAt) &&
    Array.isArray(value.sections) &&
    value.sections.every((section) => typeof section === "string")
  );
}

function sectionKey(name: string): string {
  return `${SECTION_KEY_PREFIX}${name}`;
}

/**
 * Reads both the new revisioned envelope and legacy raw AsterismState snapshots
 * (stored before envelope support was introduced).
 */
export function unwrapStoredState(raw: unknown): UnwrappedState | null {
  if (raw == null) return null;
  if (isStateEnvelope(raw)) {
    return {
      state: raw.state,
      revision: raw.revision,
      savedAt: raw.savedAt,
      enveloped: true,
    };
  }
  if (isPlainObject(raw) && "__asterismEnvelope" in raw && isPlainObject(raw.state)) {
    // Damaged revision metadata around an intact state: keep the state, but let any copy with a
    // readable revision win.
    return { state: raw.state as unknown as AsterismState, revision: 0, savedAt: 0, enveloped: false };
  }
  if (isPlainObject(raw) && (raw.version === 2 || "config" in raw || "repos" in raw)) {
    return {
      state: raw as unknown as AsterismState,
      revision: 0,
      savedAt: 0,
      enveloped: false,
    };
  }
  return null;
}

export function isNewer(
  candidate: UnwrappedState,
  current: UnwrappedState | null,
): boolean {
  if (!current) return true;
  if (candidate.savedAt !== current.savedAt) return candidate.savedAt > current.savedAt;
  if (candidate.revision !== current.revision) return candidate.revision > current.revision;
  // Prefer an explicitly revisioned envelope on exact ties.
  return candidate.enveloped && !current.enveloped;
}

/**
 * Selection between the IndexedDB copy and the localStorage fallback: the higher revision
 * wins; only equal revisions fall back to the wall-clock `savedAt`. A stale fallback with a
 * newer clock must never beat a higher-revision IndexedDB commit.
 */
function isNewerByRevision(candidate: UnwrappedState, current: UnwrappedState | null): boolean {
  if (!current) return true;
  if (candidate.revision !== current.revision) return candidate.revision > current.revision;
  return isNewer(candidate, current);
}

function openDb(): Promise<IDBDatabase> {
  // Whatever the executor throws becomes a rejection: with site data blocked, merely reading
  // `indexedDB` can raise a SecurityError.
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined" || indexedDB === null) {
      throw new Error("IndexedDB is unavailable in this environment");
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) db.createObjectStore(STORE_STATE);
      if (!db.objectStoreNames.contains(STORE_CACHE)) db.createObjectStore(STORE_CACHE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
    req.onblocked = () => reject(new Error("IndexedDB open was blocked"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = (event) => {
      // `tx.error` is still null while a request's error bubbles, so read the request's own
      // error; otherwise a full disk looks like any other failure.
      const request = event?.target as IDBRequest | null | undefined;
      reject(request?.error ?? tx.error ?? new Error("IndexedDB transaction failed"));
    };
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function readRecord<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    } catch (err) {
      reject(err);
    }
  });
}

function readRecords(
  db: IDBDatabase,
  storeName: string,
  keys: string[],
): Promise<Map<string, unknown>> {
  if (keys.length === 0) return Promise.resolve(new Map());
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const out = new Map<string, unknown>();
      let settled = false;
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      for (const key of keys) {
        const req = store.get(key);
        req.onsuccess = () => {
          out.set(key, req.result);
        };
        req.onerror = () => fail(req.error ?? new Error("IndexedDB read failed"));
      }
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(out);
      };
      tx.onerror = () => fail(tx.error ?? new Error("IndexedDB transaction failed"));
      tx.onabort = () => fail(tx.error ?? new Error("IndexedDB transaction aborted"));
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Reads the records in one transaction. If that fails, reads them one by one and leaves out the
 * unreadable ones, so a single corrupted value cannot hide all the others.
 */
async function readRecordsIsolated(
  db: IDBDatabase,
  storeName: string,
  keys: string[],
): Promise<Map<string, unknown>> {
  try {
    return await readRecords(db, storeName, keys);
  } catch {
    const out = new Map<string, unknown>();
    for (const key of keys) {
      try {
        out.set(key, await readRecord<unknown>(db, storeName, key));
      } catch {
        // the caller treats an absent record as missing
      }
    }
    // Nothing readable at all is an outage, not one damaged value.
    if (out.size === 0) throw new Error("IndexedDB read failed");
    return out;
  }
}

/**
 * Minimum milliseconds between persisted access-time updates for the same cache key.
 * Reading a cached response must not cost a write transaction on every call.
 */
export const CACHE_TOUCH_WRITE_INTERVAL_MS = 60_000;

export class BrowserStoragePort implements StoragePort {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private lastSavedAt = 0;
  private readonly writerId = newWriterId();
  /**
   * Revision of `state/primary` this port last read or wrote. A save is refused
   * (compare-and-swap inside the write transaction) when IndexedDB already holds a
   * newer revision, i.e. another tab committed in between.
   */
  private baseRevision = 0;
  /**
   * Serialized sections last committed to (or read from) the split layout. A section is
   * rewritten only when its JSON differs. Null when the store is not known to hold a
   * complete matching layout (fresh store or legacy blob): everything is written.
   */
  private committedSections: Map<string, string> | null = null;
  /**
   * Sections the store listed but could not provide (and no fallback filled in). While a
   * section still serializes to its hydrated default it is never written, so
   * defaults never overwrite data that might still be recoverable. The value is the
   * serialized hydrated default (undefined until the app acknowledges its hydrated state).
   */
  private unresolvedSections = new Map<string, string | undefined>();
  /**
   * Top-level fields the app has actually held in its state (acknowledged hydration or a
   * previous save). Only these may be tombstoned when they disappear; orphan sections the
   * app never saw (e.g. a field from a newer build) are left strictly alone.
   */
  private hydratedNames = new Set<string>();
  /** Serializes overlapping saveState calls so diffs are computed against the committed state. */
  private saveChain: Promise<void> = Promise.resolve();
  private cacheAccessSeq = 0;
  /** Session-local last-access ticks, keyed by cache key. */
  private cacheTouches = new Map<string, number>();
  /** Keys known to live in the http_cache store (hydrated once, then kept in sync). */
  private cacheKeys = new Set<string>();
  private cacheHydrated = false;
  /** Writer of the stored primary, as last read. */
  private storedWriterId: string | null = null;
  /** The last state known to be stored; the unload journal only keeps what differs from it. */
  private committedState: AsterismState | null = null;
  private requestedState: AsterismState | null = null;
  private loadedStoredState = false;
  private pendingSaves = 0;
  private journalSeq = 0;
  private readonly compactState: StateCompactor;

  constructor(options: { compactState?: StateCompactor } = {}) {
    this.compactState = options.compactState ?? compactStateForQuota;
  }

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDb().then(
        (db) => {
          // The browser may close the connection (site data cleared, storage failure). Every
          // later transaction on it would throw, so open a new one next time.
          db.onclose = () => {
            this.dbPromise = null;
          };
          return db;
        },
        (err) => {
          // Never cache a rejected promise: IndexedDB may become available later.
          this.dbPromise = null;
          throw err;
        },
      );
    }
    return this.dbPromise;
  }

  private nextCacheTick(): number {
    this.cacheAccessSeq = Math.max(this.cacheAccessSeq + 1, Date.now());
    return this.cacheAccessSeq;
  }

  /** Lists `section:*` keys that exist in the store (best effort; empty when unsupported). */
  private listSectionKeys(db: IDBDatabase): Promise<string[]> {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_STATE, "readonly");
        const store = tx.objectStore(STORE_STATE) as IDBObjectStore;
        if (typeof store.getAllKeys !== "function") {
          resolve([]);
          return;
        }
        const req = store.getAllKeys();
        req.onsuccess = () => {
          const keys = (req.result as IDBValidKey[]) ?? [];
          resolve(
            keys
              .map((key) => String(key))
              .filter((key) => key.startsWith(SECTION_KEY_PREFIX))
              .map((key) => key.slice(SECTION_KEY_PREFIX.length)),
          );
        };
        req.onerror = () => resolve([]);
        tx.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  private async readSlicedState(
    db: IDBDatabase,
    meta: Pick<SlicedStateMeta, "revision" | "savedAt" | "sections">,
  ): Promise<{
    unwrapped: UnwrappedState;
    missingSections: string[];
    sectionJson: Map<string, string>;
  }> {
    const listed = new Set(meta.sections);
    // Orphans: section keys the meta does not list (a stale tab rewrote the meta, or the
    // meta lost a section). Their stored value is real data and beats a default.
    const orphans = (await this.listSectionKeys(db)).filter((name) => !listed.has(name));
    const names = [...meta.sections, ...orphans];
    const records = await readRecordsIsolated(db, STORE_STATE, names.map(sectionKey));
    const state: Record<string, unknown> = {};
    const sectionJson = new Map<string, string>();
    const missingSections: string[] = [];
    for (const name of names) {
      const value = records.get(sectionKey(name));
      if (value === undefined) {
        // A listed section without data, or one that cannot be read: keep the rest readable
        // and let callers repair the gap with a fallback value or defaults.
        missingSections.push(name);
        continue;
      }
      if (isSectionTombstone(value)) continue; // the user removed this field
      let json: string | undefined;
      try {
        json = JSON.stringify(value);
      } catch {
        // IndexedDB can hold values JSON cannot (cycles, BigInt). This one could never be saved.
        missingSections.push(name);
        continue;
      }
      state[name] = value;
      if (json !== undefined) sectionJson.set(name, json);
    }
    return {
      unwrapped: {
        state: state as unknown as AsterismState,
        revision: meta.revision,
        savedAt: meta.savedAt,
        enveloped: true,
      },
      missingSections,
      sectionJson,
    };
  }

  private async readIdbState(): Promise<{
    unwrapped: UnwrappedState | null;
    sliced: boolean;
    missingSections: string[];
    sectionJson: Map<string, string> | null;
    storedRevision: number;
  }> {
    try {
      const db = await this.db();
      const raw = await readRecord<unknown>(db, STORE_STATE, STATE_KEY);
      const storedRevision = storedRevisionOf(raw);
      this.storedWriterId = isSlicedStateMeta(raw) ? (raw.writerId ?? null) : null;
      if (isSlicedStateMeta(raw)) {
        const read = await this.readSlicedState(db, raw);
        return {
          unwrapped: read.unwrapped,
          sliced: true,
          missingSections: read.missingSections,
          sectionJson: read.sectionJson,
          storedRevision,
        };
      }
      const unwrapped = unwrapStoredState(raw);
      if (!unwrapped) {
        // The meta record is lost or damaged. The sections hold the actual data, so rebuild from
        // them instead of reporting an empty store that defaults would then overwrite.
        const read = await this.readSlicedState(db, { revision: 0, savedAt: 0, sections: [] });
        if (Object.keys(read.unwrapped.state).length > 0) {
          return {
            unwrapped: read.unwrapped,
            sliced: true,
            missingSections: read.missingSections,
            sectionJson: read.sectionJson,
            storedRevision,
          };
        }
      }
      return {
        unwrapped,
        sliced: false,
        missingSections: [],
        sectionJson: null,
        storedRevision,
      };
    } catch {
      return {
        unwrapped: null,
        sliced: false,
        missingSections: [],
        sectionJson: null,
        storedRevision: this.baseRevision,
      };
    }
  }

  private readLsState(): UnwrappedState | null {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      if (!raw) return null;
      return unwrapStoredState(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async loadState(): Promise<AsterismState | null> {
    const selected = await this.loadLatest();
    return selected ? selected.state : null;
  }

  /**
   * Loads the persisted state together with its revision metadata so another storage
   * implementation (e.g. the desktop native store) can pick the newer of two copies.
   */
  async loadStateEnvelope(): Promise<StoredStateEnvelope | null> {
    const selected = await this.loadLatest();
    if (!selected) return null;
    return {
      state: selected.state,
      revision: selected.revision,
      savedAt: selected.savedAt,
      enveloped: selected.enveloped,
    };
  }

  /** The stored state, after any save still running and with a pending unload journal replayed. */
  private async loadLatest(): Promise<UnwrappedState | null> {
    await this.saveChain;
    const stored = await this.selectStoredState();
    this.loadedStoredState = stored !== null;
    const journal = readUnloadJournal(UNLOAD_JOURNAL_KEY);
    if (!journal) return stored;
    const revision = stored?.revision ?? 0;
    const state = applyJournal(stored?.state ?? null, journal);
    const ours = revision <= journal.baseRevision || this.storedWriterId === journal.writerId;
    if (revision > journal.revision || !ours) {
      // Another tab committed since: keep the changes recoverable instead of merging them.
      const conflict = new StorageConflictError(revision, journal.baseRevision);
      await this.writeRecoveryBackup(serializeSections(state), conflict, journal.savedAt);
      removeUnloadJournal(UNLOAD_JOURNAL_KEY);
      return stored;
    }
    if (stored) this.acknowledgeHydratedState(stored.state);
    this.loadedStoredState = true;
    try {
      await this.saveState(state);
      removeUnloadJournal(UNLOAD_JOURNAL_KEY);
    } catch (err) {
      console.warn("[asterism] could not save the replayed changes yet:", err);
    }
    return { state, revision: this.baseRevision, savedAt: this.lastSavedAt, enveloped: true };
  }

  /** Synchronous last resort for a page that is going away. */
  journalUnsaved(state: AsterismState): void {
    const written = writeUnloadJournal(UNLOAD_JOURNAL_KEY, {
      writerId: this.writerId,
      baseRevision: this.baseRevision,
      revision: this.baseRevision + this.pendingSaves + 1,
      savedAt: Math.max(Date.now(), this.lastSavedAt + 1),
      // A save still running may have stored a value that was changed back since.
      ...diffState(
        this.committedState,
        this.pendingSaves > 0 ? this.requestedState : null,
        state,
      ),
    });
    if (written) this.journalSeq += 1;
  }

  private async selectStoredState(): Promise<UnwrappedState | null> {
    const read = await this.readIdbState();
    const fromIdb = read.unwrapped;
    const fromLs = this.readLsState();
    const unresolved = new Set(read.missingSections);
    if (fromIdb && unresolved.size > 0 && fromLs) {
      // Fill genuinely missing sections from the fallback snapshot when it has
      // them, without overwriting any section that IDB still provides.
      const idbRecord = fromIdb.state as unknown as Record<string, unknown>;
      const lsRecord = fromLs.state as unknown as Record<string, unknown>;
      for (const name of [...unresolved]) {
        if (Object.prototype.hasOwnProperty.call(lsRecord, name) && lsRecord[name] !== undefined) {
          idbRecord[name] = JSON.parse(JSON.stringify(lsRecord[name]));
          unresolved.delete(name); // real data: persisted on the next save
        }
      }
    }
    // Only diff against IndexedDB's copy when it is in the split layout. Legacy full
    // envelopes / raw snapshots force a complete section write so migration cannot
    // drop a section.
    this.committedSections = read.sliced && read.sectionJson ? read.sectionJson : null;
    this.unresolvedSections = new Map([...unresolved].map((name) => [name, undefined]));
    this.hydratedNames = new Set();
    let selected: UnwrappedState | null = fromIdb;
    if (fromLs && isNewerByRevision(fromLs, selected)) {
      selected = fromLs;
    }
    // The next commit must land above whatever was loaded, not only above IndexedDB's
    // primary: otherwise a higher-revision fallback copy keeps winning on every reload
    // and silently reverts the user's edits.
    this.baseRevision = Math.max(read.storedRevision, selected?.revision ?? 0);
    if (!selected) return null;
    this.lastSavedAt = Math.max(
      this.lastSavedAt,
      fromIdb?.savedAt ?? 0,
      fromLs?.savedAt ?? 0,
    );
    return selected;
  }

  acknowledgeHydratedState(state: AsterismState): void {
    // On a first run nothing is stored yet, so the journal would have to hold everything.
    if (this.loadedStoredState) this.committedState = state;
    const record = state as unknown as Record<string, unknown>;
    for (const name of Object.keys(record)) {
      if (record[name] !== undefined) this.hydratedNames.add(name);
    }
    for (const name of this.unresolvedSections.keys()) {
      const value = record[name];
      const json = value === undefined ? undefined : JSON.stringify(value);
      if (json !== undefined) this.unresolvedSections.set(name, json);
    }
  }

  /**
   * Decides which sections this save lists, which it must write and which it must
   * tombstone. Pure with respect to storage; only first-seen default baselines mutate.
   */
  private planWrite(sections: Map<string, string>): {
    listed: string[];
    changed: Array<[string, string]>;
    removed: string[];
    committedAfter: Map<string, string>;
  } {
    const listed: string[] = [];
    const changed: Array<[string, string]> = [];
    const committedAfter = new Map<string, string>();
    for (const [name, json] of sections) {
      if (this.unresolvedSections.has(name)) {
        const baseline = this.unresolvedSections.get(name);
        if (baseline === undefined || baseline === json) {
          // Still the hydrated default (an unacknowledged first value counts as the
          // default): keep it listed so the meta keeps describing the gap, but never
          // write it.
          if (baseline === undefined) this.unresolvedSections.set(name, json);
          listed.push(name);
          continue;
        }
      }
      listed.push(name);
      committedAfter.set(name, json);
      if (!this.committedSections || this.committedSections.get(name) !== json) {
        changed.push([name, json]);
      }
    }
    // Shrinking sections go first, so on a full disk they make room for the growing ones.
    const growth = ([name, json]: [string, string]) =>
      json.length - (this.committedSections?.get(name)?.length ?? 0);
    changed.sort((a, b) => growth(a) - growth(b));
    const removed: string[] = [];
    if (this.committedSections) {
      for (const name of this.committedSections.keys()) {
        // Only a field the app really held and then dropped counts as a user removal.
        if (!sections.has(name) && this.hydratedNames.has(name)) removed.push(name);
      }
    }
    return { listed, changed, removed, committedAfter };
  }

  private async writeIdbIncremental(
    plan: ReturnType<BrowserStoragePort["planWrite"]>,
    revision: number,
    savedAt: number,
  ): Promise<void> {
    const db = await this.db();
    const meta: SlicedStateMeta = {
      __asterismEnvelope: STATE_ENVELOPE_VERSION,
      storageFormat: STATE_STORAGE_FORMAT_SLICED,
      revision,
      savedAt,
      sections: plan.listed,
      writerId: this.writerId,
    };
    // One transaction: read the current primary (compare-and-swap), then update the
    // touched sections and publish the new meta atomically. If another tab already
    // committed a newer revision nothing is written. Removed fields get a tombstone
    // instead of a delete so a stale tab's meta stays readable and the old value is
    // never resurrected as an orphan; orphan keys are never deleted.
    const tx = db.transaction(STORE_STATE, "readwrite");
    const store = tx.objectStore(STORE_STATE);
    let conflict: StorageConflictError | null = null;
    let writeError: unknown = null;
    const done = txDone(tx);
    const getReq = store.get(STATE_KEY);
    getReq.onsuccess = () => {
      const storedRevision = storedRevisionOf(getReq.result);
      if (storedRevision > this.baseRevision) {
        conflict = new StorageConflictError(storedRevision, this.baseRevision);
        return; // no writes: the transaction completes empty
      }
      try {
        for (const [name, json] of plan.changed) {
          // Parsing yields a fresh object that shares nothing with the caller's state.
          store.put(JSON.parse(json) as unknown, sectionKey(name));
        }
        for (const name of plan.removed) {
          store.put({ [SECTION_TOMBSTONE_MARKER]: true }, sectionKey(name));
        }
        store.put(meta, STATE_KEY);
      } catch (err) {
        // Thrown inside an event handler, this would be reported as a bare AbortError.
        writeError = err;
        tx.abort();
      }
    };
    try {
      await done;
    } catch (err) {
      throw writeError ?? err;
    }
    if (conflict) throw conflict;
  }

  private async clearCacheForSpace(): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE_CACHE, "readwrite");
    tx.objectStore(STORE_CACHE).clear();
    await txDone(tx);
    this.cacheKeys.clear();
    this.cacheTouches.clear();
  }

  /**
   * The given sections first, then ever smaller versions for a store that is full. The app keeps
   * its complete state in memory, so the full version is tried again on every later save.
   */
  private *quotaCandidates(sections: Map<string, string>): Generator<Map<string, string>> {
    yield sections;
    let state: AsterismState;
    try {
      state = JSON.parse(joinSections(sections)) as AsterismState;
    } catch {
      return;
    }
    for (const level of COMPACTION_LEVELS) {
      const smaller = new Map(sections);
      let saved = 0;
      try {
        const compacted = this.compactState(state, level);
        for (const name of COMPACTABLE_SECTIONS) {
          const before = sections.get(name);
          // A section still at its hydrated default must stay recognizable as such, or the
          // default would overwrite data that may be recoverable.
          if (before === undefined || this.unresolvedSections.get(name) === before) continue;
          if (compacted[name] === state[name]) continue;
          const after = JSON.stringify(compacted[name]);
          if (after === undefined || after.length >= before.length) continue;
          smaller.set(name, after);
          saved += before.length - after.length;
        }
      } catch {
        continue;
      }
      if (saved > 0) yield smaller;
    }
  }

  async saveState(state: AsterismState): Promise<void> {
    // Serialize synchronously: the save is queued behind earlier writes, and the
    // caller may mutate its state object before this save actually runs. The JSON
    // strings are the snapshot (no structuredClone of the whole state).
    const sections = serializeSections(state);
    const journalSeq = this.journalSeq;
    this.pendingSaves += 1;
    this.requestedState = state;
    const run = this.saveChain
      .then(() => this.persistState(sections))
      .then(() => {
        this.committedState = state;
        // This save was requested after the last journal was written, so it covers it.
        if (journalSeq > 0 && journalSeq === this.journalSeq) {
          removeUnloadJournal(UNLOAD_JOURNAL_KEY);
        }
      })
      .finally(() => {
        this.pendingSaves -= 1;
      });
    // Keep the queue alive after a failure; the caller still receives the rejection.
    this.saveChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Stores this tab's unsaved state in its own recovery slot after a refused save. It never
   * touches primary or any section, is never merged automatically, and only the newest
   * RECOVERY_BACKUP_LIMIT slots are kept. Best effort: failures are swallowed so the original
   * conflict still reaches the caller.
   */
  async saveRecoveryBackup(state: AsterismState, conflict: StorageConflictError): Promise<void> {
    await this.writeRecoveryBackup(serializeSections(state), conflict, Date.now());
  }

  private async writeRecoveryBackup(
    sections: Map<string, string>,
    conflict: StorageConflictError,
    savedAt: number,
  ): Promise<void> {
    try {
      const db = await this.db();
      const id = `${RECOVERY_KEY_PREFIX}${this.writerId}`;
      for (const candidate of this.quotaCandidates(sections)) {
        try {
          const tx = db.transaction(STORE_STATE, "readwrite");
          tx.objectStore(STORE_STATE).put(
            {
              kind: "asterism-recovery",
              writerId: this.writerId,
              savedAt: Math.max(Date.now(), savedAt),
              baseRevision: conflict.knownRevision,
              storedRevision: conflict.storedRevision,
              state: JSON.parse(joinSections(candidate)) as unknown,
            },
            id,
          );
          await txDone(tx);
          break;
        } catch (err) {
          if (!isQuotaExceededError(err)) throw err;
        }
      }
      await this.trimRecoveryBackups();
    } catch {
      // never mask the conflict
    }
  }

  private async recoveryKeys(db: IDBDatabase): Promise<string[]> {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_STATE, "readonly");
        const store = tx.objectStore(STORE_STATE) as IDBObjectStore;
        if (typeof store.getAllKeys !== "function") {
          resolve([]);
          return;
        }
        const req = store.getAllKeys();
        req.onsuccess = () =>
          resolve(
            ((req.result as IDBValidKey[]) ?? [])
              .map((key) => String(key))
              .filter((key) => key.startsWith(RECOVERY_KEY_PREFIX)),
          );
        req.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  private async trimRecoveryBackups(): Promise<void> {
    const infos = await this.listRecoveryBackups();
    if (infos.length <= RECOVERY_BACKUP_LIMIT) return;
    const doomed = [...infos]
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(RECOVERY_BACKUP_LIMIT);
    const db = await this.db();
    const tx = db.transaction(STORE_STATE, "readwrite");
    for (const info of doomed) tx.objectStore(STORE_STATE).delete(info.id);
    await txDone(tx);
  }

  async listRecoveryBackups(): Promise<RecoveryBackupInfo[]> {
    try {
      const db = await this.db();
      const keys = await this.recoveryKeys(db);
      const records = await readRecords(db, STORE_STATE, keys);
      const out: RecoveryBackupInfo[] = [];
      for (const key of keys) {
        const value = records.get(key);
        if (!isPlainObject(value) || value.kind !== "asterism-recovery") continue;
        out.push({
          id: key,
          savedAt: typeof value.savedAt === "number" ? value.savedAt : 0,
          baseRevision: typeof value.baseRevision === "number" ? value.baseRevision : 0,
          storedRevision: typeof value.storedRevision === "number" ? value.storedRevision : 0,
        });
      }
      return out.sort((a, b) => b.savedAt - a.savedAt);
    } catch {
      return [];
    }
  }

  async readRecoveryBackup(id: string): Promise<AsterismState | null> {
    if (!id.startsWith(RECOVERY_KEY_PREFIX)) return null;
    try {
      const db = await this.db();
      const value = await readRecord<unknown>(db, STORE_STATE, id);
      return isPlainObject(value) && isPlainObject(value.state)
        ? (value.state as unknown as AsterismState)
        : null;
    } catch {
      return null;
    }
  }

  async discardRecoveryBackup(id: string): Promise<void> {
    if (!id.startsWith(RECOVERY_KEY_PREFIX)) return;
    try {
      const db = await this.db();
      const tx = db.transaction(STORE_STATE, "readwrite");
      tx.objectStore(STORE_STATE).delete(id);
      await txDone(tx);
    } catch {
      // The backup stays and is listed again next time; callers do not expect a rejection.
    }
  }

  /**
   * IndexedDB just committed `revision`. A localStorage fallback copy at or below it is
   * now redundant (and could only resurrect older data), so drop it. Called strictly after
   * a successful IndexedDB commit; a failed write never reaches here.
   */
  private retireStaleFallback(revision: number): void {
    try {
      const ls = this.readLsState();
      if (ls && ls.revision <= revision) localStorage.removeItem(LS_FALLBACK_KEY);
    } catch {
      // best effort
    }
  }

  private async persistState(sections: Map<string, string>): Promise<void> {
    this.lastSavedAt = Math.max(Date.now(), this.lastSavedAt + 1);
    // Always one past the revision this tab last read or wrote: failed attempts must not
    // inflate the revision (a localStorage fallback with an inflated revision would beat
    // newer IndexedDB commits on the next load).
    const revision = this.baseRevision + 1;
    const savedAt = this.lastSavedAt;

    const commit = async (candidate: Map<string, string>) => {
      const plan = this.planWrite(candidate);
      await this.writeIdbIncremental(plan, revision, savedAt);
      this.committedSections = plan.committedAfter;
      this.baseRevision = revision;
      this.retireStaleFallback(revision);
      for (const name of candidate.keys()) this.hydratedNames.add(name);
      for (const name of plan.removed) this.hydratedNames.delete(name);
      for (const [name] of plan.changed) this.unresolvedSections.delete(name);
    };

    // The full state, once more after dropping the HTTP cache, then ever smaller versions.
    let idbError: unknown = null;
    const candidates = this.quotaCandidates(sections);
    let candidate = candidates.next().value as Map<string, string> | undefined;
    for (let attempt = 0; candidate; attempt++) {
      try {
        await commit(candidate);
        return;
      } catch (err) {
        // A conflict is not a storage failure: never retry it, never mask it with the
        // localStorage fallback (which would also overwrite the newer copy on reload).
        if (err instanceof StorageConflictError) {
          await this.writeRecoveryBackup(sections, err, savedAt);
          throw err;
        }
        idbError = err;
        if (attempt === 0) {
          try {
            await this.clearCacheForSpace();
          } catch {
            // IndexedDB itself may be unavailable; fall back to localStorage below.
          }
          continue;
        }
        if (!isQuotaExceededError(err)) break;
        candidate = candidates.next().value as Map<string, string> | undefined;
      }
    }

    // Keep the localStorage fallback working, but never silently swallow both failures.
    try {
      if (typeof localStorage === "undefined") {
        throw new Error("localStorage is unavailable");
      }
      // IndexedDB may be unwritable yet still readable: if another tab already committed a
      // newer revision, this stale snapshot must not reach the fallback either.
      try {
        const db = await this.db();
        const stored = storedRevisionOf(await readRecord<unknown>(db, STORE_STATE, STATE_KEY));
        if (stored > this.baseRevision) {
          const conflict = new StorageConflictError(stored, this.baseRevision);
          await this.writeRecoveryBackup(sections, conflict, savedAt);
          throw conflict;
        }
      } catch (guardErr) {
        if (guardErr instanceof StorageConflictError) throw guardErr;
        // IndexedDB unreadable: nothing newer can be proven, keep the fallback working.
      }
      // Assemble the envelope from the already-serialized sections (no second stringify).
      let quotaError: unknown = null;
      for (const smaller of this.quotaCandidates(sections)) {
        try {
          localStorage.setItem(
            LS_FALLBACK_KEY,
            `{"__asterismEnvelope":${STATE_ENVELOPE_VERSION},"revision":${revision},"savedAt":${savedAt},"state":${joinSections(smaller)}}`,
          );
          return;
        } catch (err) {
          if (!isQuotaExceededError(err)) throw err;
          quotaError = err;
        }
      }
      throw quotaError;
    } catch (lsError) {
      if (lsError instanceof StorageConflictError) throw lsError;
      const idbMsg = idbError instanceof Error ? idbError.message : String(idbError ?? "unknown");
      const lsMsg = lsError instanceof Error ? lsError.message : String(lsError);
      throw new Error(
        `Failed to persist Asterism state (IndexedDB: ${idbMsg}; localStorage fallback: ${lsMsg})`,
      );
    }
  }

  /**
   * Loads the keys currently stored in http_cache once per session, so eviction
   * can run from an in-memory index instead of scanning the whole store.
   */
  private async hydrateCacheIndex(db: IDBDatabase): Promise<void> {
    if (this.cacheHydrated) return;
    this.cacheHydrated = true;
    await new Promise<void>((resolve) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(STORE_CACHE, "readonly");
      } catch {
        resolve();
        return;
      }
      const req = tx.objectStore(STORE_CACHE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = String(cursor.key);
          const value = cursor.value as CacheRecord | undefined;
          const at =
            typeof value?.__asterismAccessedAt === "number"
              ? value.__asterismAccessedAt
              : Date.parse(value?.savedAt ?? "") || 0;
          this.cacheKeys.add(key);
          if (!this.cacheTouches.has(key)) this.cacheTouches.set(key, at);
          cursor.continue();
          return;
        }
        resolve();
      };
      req.onerror = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  /**
   * Evicts the least-recently-used cache keys using the in-memory index.
   * No full store scan happens per write: the index is hydrated once per session
   * and then maintained incrementally.
   */
  private async evictOverflow(db: IDBDatabase): Promise<void> {
    // The index is hydrated at most once per session, so no write pays for a
    // full store cursor scan; afterwards eviction runs from memory only.
    await this.hydrateCacheIndex(db);
    if (this.cacheKeys.size <= CACHE_MAX_ENTRIES) return;

    const ordered = [...this.cacheKeys].sort((a, b) => {
      const atA = this.cacheTouches.get(a) ?? 0;
      const atB = this.cacheTouches.get(b) ?? 0;
      return atA - atB || a.localeCompare(b);
    });
    const victims = ordered.slice(0, this.cacheKeys.size - CACHE_MAX_ENTRIES);
    if (!victims.length) return;

    const tx = db.transaction(STORE_CACHE, "readwrite");
    const store = tx.objectStore(STORE_CACHE);
    for (const key of victims) {
      store.delete(key);
      this.cacheKeys.delete(key);
      this.cacheTouches.delete(key);
    }
    await txDone(tx);
  }

  private async writeCacheRecord(key: string, record: CacheRecord): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORE_CACHE, "readwrite");
    const store = tx.objectStore(STORE_CACHE);
    store.put(record, key);
    this.cacheKeys.add(key);
    await txDone(tx);
  }

  async getCache(key: string): Promise<CacheEntry | null> {
    try {
      const db = await this.db();
      const record = await readRecord<CacheRecord | undefined>(db, STORE_CACHE, key);
      if (!record || typeof record !== "object" || Array.isArray(record)) return null;
      const at = this.nextCacheTick();
      this.cacheTouches.set(key, at);
      this.cacheKeys.add(key);
      // Persist the access tick at most once per interval per key: reading a cached
      // response must not cost a write transaction on every call.
      const now = Date.now();
      const lastPersisted =
        typeof record.__asterismTouchedAt === "number" ? record.__asterismTouchedAt : 0;
      if (now - lastPersisted >= CACHE_TOUCH_WRITE_INTERVAL_MS) {
        try {
          await this.writeCacheRecord(key, {
            ...record,
            __asterismAccessedAt: at,
            __asterismTouchedAt: now,
          });
        } catch {
          // reading a cached HTTP response is never allowed to fail the caller
        }
      }
      const {
        __asterismAccessedAt: _ignoredAt,
        __asterismTouchedAt: _ignoredTouched,
        ...entry
      } = record;
      return entry as CacheEntry;
    } catch {
      return null;
    }
  }

  async setCache(key: string, entry: CacheEntry): Promise<void> {
    try {
      const at = this.nextCacheTick();
      const record: CacheRecord = {
        ...entry,
        __asterismAccessedAt: at,
        __asterismTouchedAt: Date.now(),
      };
      this.cacheTouches.set(key, at);
      await this.writeCacheRecord(key, record);
      await this.evictOverflow(await this.db());
    } catch {
      // non-fatal
    }
  }
}

export class BrowserSecretPort implements SecretPort {
  async getDurableSecret(key: string): Promise<string> {
    return localStorage.getItem(`${SECRET_PREFIX}${key}`) ?? "";
  }

  async getSecret(key: string): Promise<string> {
    try {
      return await this.getDurableSecret(key);
    } catch {
      return "";
    }
  }

  async setSecret(key: string, value: string): Promise<void> {
    try {
      if (typeof localStorage === "undefined") return;
      if (value.trim()) {
        localStorage.setItem(`${SECRET_PREFIX}${key}`, value.trim());
      } else {
        localStorage.removeItem(`${SECRET_PREFIX}${key}`);
      }
    } catch {
      // ignore
    }
  }

  async clearSecret(key: string): Promise<void> {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.removeItem(`${SECRET_PREFIX}${key}`);
    } catch {
      // ignore
    }
  }
}
