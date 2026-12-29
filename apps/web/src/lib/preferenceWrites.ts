/**
 * What the helpers of the preferences do not tell: which values the browser refused to store, and
 * whether it could be read at all. A refused value still holds on this page, where it looks the same
 * as an old one that another tab has replaced in the storage since.
 */
import { PREFERENCE_KEYS, type PreferenceKey, type PreferenceSnapshot } from "@asterism/core";

type Reader = Pick<Storage, "getItem" | "setItem">;
/** Reads the preferences of one store, from the browser or from the given storage. */
type ReadStore = (storage?: Reader) => PreferenceSnapshot;

interface Refusal {
  value: unknown;
  /** What the storage held at that moment. Anything else in it was chosen later, in another tab. */
  before?: unknown;
  /** The storage could not be read at that moment either, so `before` is not known. */
  unread?: boolean;
  /** Missing for a value that a sync brought. */
  read?: ReadStore;
}

const refusals = new Map<PreferenceKey, Refusal>();

/**
 * The latest stored choice per preference, tracked by an opaque revision. Gist and folder sync
 * acknowledge revisions independently. The two records share across tabs and contain no values.
 */
export const PREFERENCE_CHOICES_KEY = "asterism:preference-choices";
export const PREFERENCE_CHOICE_ACKS_KEY = "asterism:preference-choice-acks";
export type PreferenceSync = "gist" | "folder";
type Revisions = Partial<Record<PreferenceKey, string>>;
type ChoiceState = { keys: PreferenceKey[]; revisions: Revisions; unread: boolean };
const unsavedChoices = new Map<PreferenceKey, { revision: string; previous?: string }>();
const memoryAcks: Record<PreferenceSync, Revisions> = { gist: {}, folder: {} };
let onChoice: () => void = () => {};
let syncing = false;

function choiceRevisions(value: unknown): Revisions {
  if (Array.isArray(value)) return Object.fromEntries(PREFERENCE_KEYS.filter((key) => value.includes(key)).map((key) => [key, "legacy"]));
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return Object.fromEntries(PREFERENCE_KEYS.flatMap((key) => {
    const revision = record[key];
    return typeof revision === "string" && (revision === "legacy" || /^[a-f0-9]{32}$/.test(revision)) ? [[key, revision]] : [];
  }));
}

function readRecord(key: string): { value?: unknown; unread: boolean } {
  try {
    return { value: JSON.parse(localStorage.getItem(key) ?? "null"), unread: false };
  } catch {
    return { unread: true };
  }
}

function readRevisions() {
  const record = readRecord(PREFERENCE_CHOICES_KEY);
  const revisions = choiceRevisions(record.value);
  for (const [key, { revision, previous }] of unsavedChoices) {
    if (revisions[key] === previous) revisions[key] = revision;
    else if (!record.unread) unsavedChoices.delete(key);
  }
  return { revisions, unread: record.unread };
}

function readAcks() {
  const { value } = readRecord(PREFERENCE_CHOICE_ACKS_KEY);
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return { gist: choiceRevisions(record.gist), folder: choiceRevisions(record.folder) };
}

export function readPreferenceChoiceState(sync: PreferenceSync): ChoiceState {
  const choices = readRevisions();
  const acks = readAcks();
  const keys = PREFERENCE_KEYS.filter((key) => {
    const revision = choices.revisions[key];
    return revision !== undefined && acks[sync][key] !== revision && memoryAcks[sync][key] !== revision;
  });
  return { keys, revisions: choices.revisions, unread: choices.unread };
}

export const readPreferenceChoices = (sync: PreferenceSync): PreferenceKey[] => readPreferenceChoiceState(sync).keys;

/** Acknowledgments are separate writes. An old response cannot erase a newer choice from another tab. */
export function acknowledgePreferenceChoices(sync: PreferenceSync, compared: ChoiceState, matches: (key: PreferenceKey) => boolean): void {
  if (compared.unread) return;
  const latest = readPreferenceChoiceState(sync);
  if (latest.unread) return;
  const acks = readAcks();
  const confirmed = compared.keys.filter((key) => latest.revisions[key] === compared.revisions[key] && matches(key));
  if (confirmed.length === 0) return;
  for (const key of confirmed) acks[sync][key] = compared.revisions[key];
  try {
    localStorage.setItem(PREFERENCE_CHOICE_ACKS_KEY, JSON.stringify(acks));
  } catch {
    for (const key of confirmed) memoryAcks[sync][key] = compared.revisions[key];
  }
  for (const key of confirmed) {
    const revision = unsavedChoices.get(key)?.revision;
    if (revision && (["gist", "folder"] as const).every((side) => acks[side][key] === revision || memoryAcks[side][key] === revision)) {
      unsavedChoices.delete(key);
    }
  }
}

/** Called after a choice, also one of another tab. */
export function listenForPreferenceChoices(listener: () => void): void {
  onChoice = listener;
}

function notePreferenceChoices(keys: readonly PreferenceKey[]): void {
  if (syncing || keys.length === 0) return;
  const { revisions } = readRevisions();
  const revision = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const next = { ...revisions };
  for (const key of keys) next[key] = revision;
  try {
    localStorage.setItem(PREFERENCE_CHOICES_KEY, JSON.stringify(next));
    unsavedChoices.clear();
  } catch {
    for (const key of keys) {
      const pending = unsavedChoices.get(key);
      unsavedChoices.set(key, { revision, previous: pending ? pending.previous : revisions[key] });
    }
  }
  onChoice();
}

/** What a sync writes is not a choice of the reader. */
export function writeAsSync<T>(write: () => T): T {
  syncing = true;
  try {
    return write();
  } finally {
    syncing = false;
  }
}

/**
 * Called after each write. `wanted` is everything the write contained; `previous`, for a store with
 * several preferences, is what this page had before, so that only the changed ones count as edits.
 */
export function notePreferenceWrite(
  kept: boolean, wanted: PreferenceSnapshot, read: ReadStore, previous?: PreferenceSnapshot,
): void {
  let unread = false;
  const stored = kept ? wanted : read(observedStorage((raw) => { unread ||= raw === undefined; }));
  const keys = Object.keys(wanted) as PreferenceKey[];
  const chosen = keys.filter((key) => (previous ? previous[key] !== wanted[key] : keys.length === 1));
  for (const key of keys) {
    if (!unread && wanted[key] === stored[key]) refusals.delete(key);
    else if (!previous || previous[key] !== wanted[key]) {
      refusals.set(key, { value: wanted[key], read, ...(unread ? { unread } : { before: stored[key] }) });
    }
  }
  if (!unread) notePreferenceChoices(chosen.filter((key) => wanted[key] === stored[key]));
}

/** A value that a sync brought and the browser refused, or null once it is stored. */
export function noteSyncedPreference(key: PreferenceKey, refused: { value: unknown } | null): void {
  if (refused) refusals.set(key, { value: refused.value });
  else refusals.delete(key);
}

/**
 * Why the page shows something else than the storage holds: an `edit` that was refused, a value of a
 * `sync` that was, or null when the storage is simply newer.
 */
export function refusedPreference(key: PreferenceKey, shown: unknown, stored: unknown): "edit" | "sync" | null {
  const refusal = refusals.get(key);
  if (!refusal) return null;
  // Nobody has changed the storage since, or its event would have been here.
  if (refusal.unread) refusals.set(key, { ...refusal, before: stored, unread: undefined });
  else if (refusal.read && refusal.before !== stored) {
    refusals.delete(key);
    return null;
  }
  if (shown === stored) {
    refusals.delete(key);
    return null;
  }
  if (refusal.value !== shown) return null;
  return refusal.read ? "edit" : "sync";
}

if (typeof window !== "undefined") {
  // Another tab may end where it began, which the storage alone would not show.
  window.addEventListener("storage", (event) => {
    if (event.key === null) return;
    if (event.key === PREFERENCE_CHOICES_KEY && event.newValue) onChoice();
    for (const [key, { before, read, unread }] of refusals) {
      let concerned = false;
      const now = read?.({
        getItem: (name) => {
          concerned ||= name === event.key;
          return name === event.key ? event.newValue : null;
        },
        setItem() {},
      });
      if (concerned && (unread || now?.[key] !== before)) refusals.delete(key);
    }
  });
}

/**
 * The browser storage for a reading helper, which answers with a default when a read fails. `onRead`
 * gets the raw value, or undefined when the browser did not let us read it.
 */
export function observedStorage(onRead: (raw: string | null | undefined) => void): Reader {
  return {
    getItem(key) {
      try {
        const raw = localStorage.getItem(key);
        onRead(raw);
        return raw;
      } catch (error) {
        onRead(undefined);
        throw error;
      }
    },
    setItem() {},
  };
}
