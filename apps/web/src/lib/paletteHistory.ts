/**
 * Which palette commands are used, so the usual ones come first. Only the names of the commands, a
 * score and a time are kept in this browser: no search text, no repository and no person.
 *
 * Reading never throws and trusts nothing: a corrupt, foreign or hostile entry is dropped, and
 * the palette falls back to its fixed order.
 */
export const PALETTE_HISTORY_STORAGE_KEY = "asterism:palette-history";

/** A use counts half after this time, so an old habit makes room for a new one. */
const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
/** Below this score, about two months after a single use, a command is forgotten. */
const MIN_SCORE = 0.05;
const MAX_SCORE = 1_000;
/** More entries than there are commands; a longer list did not come from here. */
const MAX_ENTRIES = 40;
/** Room for a full list several times over. Anything longer is not worth parsing. */
const MAX_TEXT_LENGTH = 16_384;

interface CommandUse<Id extends string> {
  id: Id;
  /** The number of uses as of `at`, the older ones faded. */
  score: number;
  /** Epoch milliseconds of the last use. */
  at: number;
}

const scoreAt = ({ score, at }: CommandUse<string>, now: number) =>
  score * 0.5 ** ((now - at) / HALF_LIFE_MS);

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Touching localStorage can throw in hardened contexts.
    return null;
  }
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** The saved uses that still count, best first. */
function readUses<Id extends string>(
  known: readonly Id[],
  now: number,
  storage: Pick<Storage, "getItem"> | null,
): CommandUse<Id>[] {
  try {
    const text = storage?.getItem(PALETTE_HISTORY_STORAGE_KEY);
    if (!text || text.length > MAX_TEXT_LENGTH) return [];
    const saved: unknown = (JSON.parse(text) as { commands?: unknown } | null)?.commands;
    if (!Array.isArray(saved)) return [];
    const uses = new Map<Id, CommandUse<Id>>();
    for (const value of saved.slice(0, MAX_ENTRIES) as unknown[]) {
      if (!value || typeof value !== "object") continue;
      const { id, score, at } = value as Record<string, unknown>;
      if (!known.includes(id as Id) || uses.has(id as Id)) continue;
      if (!isFiniteNumber(score) || !isFiniteNumber(at) || score <= 0 || at <= 0) continue;
      // The clock may have been set back since.
      const use = { id: id as Id, score: Math.min(score, MAX_SCORE), at: Math.min(at, now) };
      if (scoreAt(use, now) >= MIN_SCORE) uses.set(use.id, use);
    }
    return [...uses.values()].sort((a, b) => scoreAt(b, now) - scoreAt(a, now) || b.at - a.at);
  } catch {
    return [];
  }
}

/** The commands used so far, the most used first. Only ids from `known` come back. */
export function readPaletteHistory<Id extends string>(
  known: readonly Id[],
  now: number = Date.now(),
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): Id[] {
  return readUses(known, now, storage).map(({ id }) => id);
}

/** Counts one use. Returns false when it could not be saved; the command itself still runs. */
export function recordPaletteCommand<Id extends string>(
  id: Id,
  known: readonly Id[],
  now: number = Date.now(),
  storage: Store | null = defaultStorage(),
): boolean {
  if (!storage || !known.includes(id)) return false;
  const uses = readUses(known, now, storage);
  const earlier = uses.find((use) => use.id === id);
  const score = Math.min((earlier ? scoreAt(earlier, now) : 0) + 1, MAX_SCORE);
  const commands = [{ id, score, at: now }, ...uses.filter((use) => use !== earlier)].slice(0, MAX_ENTRIES);
  try {
    storage.setItem(PALETTE_HISTORY_STORAGE_KEY, JSON.stringify({ version: 1, commands }));
    return true;
  } catch {
    // Full or blocked storage.
    return false;
  }
}

export function clearPaletteHistory(storage: Store | null = defaultStorage()): boolean {
  try {
    storage?.removeItem(PALETTE_HISTORY_STORAGE_KEY);
    return storage !== null;
  } catch {
    return false;
  }
}
