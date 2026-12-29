import { notifyGistContentChange } from "../store/gistAutoStatus";

/**
 * Reading queue: the short list of repositories the reader actually intends to
 * study this weekend — not the hundreds of stars they accumulate.
 *
 * The module is deliberately free of React and of any I/O beyond
 * `localStorage`: every exported function is pure (the storage ones take the
 * storage as an argument) so the behaviour can be tested without a browser.
 *
 * Safety rules that the UI relies on:
 *  - a queue holds at most `MAX_READING_QUEUE_ITEMS` entries,
 *  - names are compared case-insensitively, so "Acme/One" and "acme/one" are
 *    the same project,
 *  - reading storage never throws: a corrupted payload costs the reader the
 *    queue, never the app,
 *  - writing storage never throws either: a full quota must not break the UI.
 */

export type ReadingQueueStatus = "queued" | "reading" | "done";

/** Where the queue lives in `localStorage`. */
export const READING_QUEUE_STORAGE_KEY = "asterism:reading-queue";

/** How many projects a queue may hold. */
export const MAX_READING_QUEUE_ITEMS = 25;

/** Longest research goal note the queue keeps. */
export const MAX_READING_QUEUE_GOAL_NOTE_LENGTH = 200;

/** Fallback timestamp for entries that lost theirs. */
const EPOCH_ISO = "1970-01-01T00:00:00.000Z";

export interface ReadingQueueEntry {
  /** `owner/repo` of the GitHub project. */
  fullName: string;
  /** Where the project sits in the reading flow. */
  status: ReadingQueueStatus;
  /** One-line research goal, e.g. "read its SQLite FTS implementation". */
  goalNote: string;
  /** ISO timestamp of when the project was pinned. */
  addedAt: string;
  /** ISO timestamp of the last change. */
  updatedAt: string;
}

const READING_QUEUE_STATUSES: readonly ReadingQueueStatus[] = ["queued", "reading", "done"];

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

/** Control characters, bidi marks and other invisible noise. */
const INVISIBLE_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

/** Keys that must never be copied out of a parsed payload. */
const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"];

function isReadingQueueStatus(value: unknown): value is ReadingQueueStatus {
  return (
    typeof value === "string" &&
    (READING_QUEUE_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Whether a string is a usable `owner/repo`: no blanks, no control or
 * invisible characters, no traversal segments and no exotic punctuation.
 */
export function isValidReadingQueueFullName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > 140) return false;
  if (value !== value.trim()) return false;
  if (INVISIBLE_CHARS.test(value)) return false;
  if (value.includes("..")) return false;
  if (value.includes("\\") || value.includes(" ")) return false;
  const slash = value.indexOf("/");
  if (slash <= 0 || slash !== value.lastIndexOf("/")) return false;
  const owner = value.slice(0, slash);
  const repo = value.slice(slash + 1);
  if (!OWNER_PATTERN.test(owner)) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  if (repo === ".") return false;
  return true;
}

/** Trims and shortens a research goal note. */
export function normalizeReadingQueueGoalNote(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= MAX_READING_QUEUE_GOAL_NOTE_LENGTH) return text;
  const chars = Array.from(text);
  return chars.slice(0, MAX_READING_QUEUE_GOAL_NOTE_LENGTH).join("").trimEnd();
}

/** The key a name is stored under: case does not make a new project. */
function queueKey(fullName: string): string {
  return fullName.toLowerCase();
}

function hasForbiddenKey(raw: Record<string, unknown>): boolean {
  return FORBIDDEN_KEYS.some((key) =>
    Object.prototype.hasOwnProperty.call(raw, key),
  );
}

/** The local storage, or null when the browser refuses to expose it. */
function defaultStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Turns one parsed value into an entry, or null when it is not usable.
 * Fields are read one by one: the payload is never spread into a new object,
 * so a `__proto__` key cannot reach `Object.prototype`.
 */
function normalizeEntry(raw: unknown): ReadingQueueEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (hasForbiddenKey(record)) return null;
  if (!isValidReadingQueueFullName(record.fullName)) return null;
  const rawStatus = record.status;
  if (rawStatus !== undefined && !isReadingQueueStatus(rawStatus)) return null;
  const addedAt =
    typeof record.addedAt === "string" && record.addedAt.length > 0
      ? record.addedAt
      : EPOCH_ISO;
  const updatedAt =
    typeof record.updatedAt === "string" && record.updatedAt.length > 0
      ? record.updatedAt
      : addedAt;
  return {
    fullName: record.fullName,
    status: isReadingQueueStatus(rawStatus) ? rawStatus : "queued",
    goalNote: normalizeReadingQueueGoalNote(record.goalNote),
    addedAt,
    updatedAt,
  };
}

/** Removes duplicates (case-insensitively), keeping the first occurrence. */
function dedupe(items: readonly ReadingQueueEntry[]): ReadingQueueEntry[] {
  const seen = new Set<string>();
  const out: ReadingQueueEntry[] = [];
  for (const item of items) {
    const key = queueKey(item.fullName);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * The oldest finished project, which is the first one to make room.
 * Ties are broken by position: the one that sits further down goes first.
 */
function oldestCompletedIndex(items: readonly ReadingQueueEntry[]): number {
  let best = -1;
  for (let index = 0; index < items.length; index += 1) {
    if (items[index].status !== "done") continue;
    if (best === -1) {
      best = index;
      continue;
    }
    const candidate = items[index];
    const current = items[best];
    const candidateStamp = candidate.updatedAt || candidate.addedAt;
    const currentStamp = current.updatedAt || current.addedAt;
    if (candidateStamp < currentStamp || (candidateStamp === currentStamp && index > best)) {
      best = index;
    }
  }
  return best;
}

/**
 * Keeps the queue inside its limit: finished projects leave first, and when
 * nothing is finished the tail of the list goes, so the queue never overflows.
 */
function applyReadingQueueLimit(items: readonly ReadingQueueEntry[]): ReadingQueueEntry[] {
  const out = items.slice();
  while (out.length > MAX_READING_QUEUE_ITEMS) {
    const done = oldestCompletedIndex(out);
    if (done >= 0) {
      out.splice(done, 1);
      continue;
    }
    out.pop();
  }
  return out;
}

/**
 * Reads the queue from storage. A broken payload yields an empty queue instead
 * of an exception, and every unusable entry is dropped on its own.
 */
export function readReadingQueue(
  storage?: Pick<Storage, "getItem"> | null,
): ReadingQueueEntry[] {
  if (storage === null) return [];
  const store = storage ?? defaultStorage();
  if (!store) return [];
  let raw: string | null = null;
  try {
    raw = store.getItem(READING_QUEUE_STORAGE_KEY);
  } catch {
    return [];
  }
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const entries: ReadingQueueEntry[] = [];
  for (const candidate of parsed) {
    const entry = normalizeEntry(candidate);
    if (entry) entries.push(entry);
  }
  return applyReadingQueueLimit(dedupe(entries));
}

/**
 * Writes the queue to storage. A full quota or a blocked storage is swallowed:
 * the reader keeps working, the queue simply does not survive this session.
 * Returns whether the queue is stored.
 */
export function writeReadingQueue(
  items: readonly ReadingQueueEntry[],
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  if (storage === null) return false;
  const store = storage ?? defaultStorage();
  if (!store) return false;
  const payload = items.map((item) => ({
    fullName: item.fullName,
    status: isReadingQueueStatus(item.status) ? item.status : "queued",
    goalNote: normalizeReadingQueueGoalNote(item.goalNote),
    addedAt: typeof item.addedAt === "string" ? item.addedAt : EPOCH_ISO,
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : EPOCH_ISO,
  }));
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return false;
  }
  try {
    store.setItem(READING_QUEUE_STORAGE_KEY, serialized);
  } catch {
    // QuotaExceededError / SecurityError: the queue stays in memory only.
    return false;
  }
  notifyGistContentChange();
  return true;
}

/**
 * Pins a project to the queue, or updates the one already there.
 * A fresh project goes to the top of the list — it is the newest intention.
 * An invalid name is refused and the queue comes back unchanged.
 */
export function upsertReadingQueueItem(
  items: readonly ReadingQueueEntry[],
  input: { fullName: string; status?: ReadingQueueStatus; goalNote?: string; now?: string },
): ReadingQueueEntry[] {
  const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
  if (!isValidReadingQueueFullName(fullName)) return items.slice();
  const now = input.now ?? new Date().toISOString();
  const key = queueKey(fullName);
  const index = items.findIndex((item) => queueKey(item.fullName) === key);
  if (index >= 0) {
    const existing = items[index];
    const next = items.slice();
    next[index] = {
      fullName: existing.fullName,
      status: input.status ?? existing.status,
      goalNote:
        input.goalNote !== undefined
          ? normalizeReadingQueueGoalNote(input.goalNote)
          : existing.goalNote,
      addedAt: existing.addedAt,
      updatedAt: now,
    };
    return applyReadingQueueLimit(next);
  }
  const entry: ReadingQueueEntry = {
    fullName,
    status: input.status ?? "queued",
    goalNote:
      input.goalNote !== undefined
        ? normalizeReadingQueueGoalNote(input.goalNote)
        : "",
    addedAt: now,
    updatedAt: now,
  };
  return applyReadingQueueLimit([entry, ...items]);
}

export interface ReadingQueueBatchResult {
  items: ReadingQueueEntry[];
  /** How many projects joined the queue. */
  added: number;
  /** How many were in it before. */
  existing: number;
  /** How many found no room. */
  leftOut: number;
}

/**
 * Pins several projects at once, on top of the list and in the given order. Projects that are
 * already there stay as they are. Finished projects make room; unfinished ones never do.
 */
export function addReadingQueueItems(
  items: readonly ReadingQueueEntry[],
  fullNames: readonly string[],
  now: string = new Date().toISOString(),
): ReadingQueueBatchResult {
  const present = new Set(items.map((item) => queueKey(item.fullName)));
  const wanted = new Map<string, string>();
  for (const name of fullNames) {
    if (isValidReadingQueueFullName(name) && !wanted.has(queueKey(name))) {
      wanted.set(queueKey(name), name);
    }
  }
  const fresh = [...wanted].filter(([key]) => !present.has(key)).map(([, name]) => name);
  const unfinished = items.filter((item) => item.status !== "done").length;
  const accepted = fresh.slice(0, Math.max(0, MAX_READING_QUEUE_ITEMS - unfinished));
  // Each new project goes to the top, so the last one is pinned first.
  const next = accepted.reduceRight<ReadingQueueEntry[]>(
    (queue, fullName) => upsertReadingQueueItem(queue, { fullName, now }),
    items.slice(),
  );
  return {
    items: next,
    added: accepted.length,
    existing: wanted.size - fresh.length,
    leftOut: fresh.length - accepted.length,
  };
}

/** Moves a project to another stage of the reading flow. */
export function setReadingQueueStatus(
  items: readonly ReadingQueueEntry[],
  fullName: string,
  status: ReadingQueueStatus,
  now?: string,
): ReadingQueueEntry[] {
  if (typeof fullName !== "string" || !isReadingQueueStatus(status)) return items.slice();
  const key = queueKey(fullName.trim());
  const index = items.findIndex((item) => queueKey(item.fullName) === key);
  if (index < 0) return items.slice();
  const stamp = now ?? new Date().toISOString();
  const next = items.slice();
  const existing = next[index];
  next[index] = { ...existing, status, updatedAt: stamp };
  return next;
}

/** Drops a project from the queue. */
export function removeReadingQueueItem(
  items: readonly ReadingQueueEntry[],
  fullName: string,
): ReadingQueueEntry[] {
  if (typeof fullName !== "string") return items.slice();
  const key = queueKey(fullName.trim());
  return items.filter((item) => queueKey(item.fullName) !== key);
}

/** Moves a project one slot up or down; the ends of the list stay put. */
export function reorderReadingQueueItem(
  items: readonly ReadingQueueEntry[],
  fullName: string,
  direction: "up" | "down",
): ReadingQueueEntry[] {
  if (typeof fullName !== "string") return items.slice();
  if (direction !== "up" && direction !== "down") return items.slice();
  const key = queueKey(fullName.trim());
  const index = items.findIndex((item) => queueKey(item.fullName) === key);
  if (index < 0) return items.slice();
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= items.length) return items.slice();
  const next = items.slice();
  const moved = next[index];
  next[index] = next[target];
  next[target] = moved;
  return next;
}

/** Removes every finished project from the queue. */
export function clearCompletedReadingQueue(
  items: readonly ReadingQueueEntry[],
): ReadingQueueEntry[] {
  return items.filter((item) => item.status !== "done");
}
