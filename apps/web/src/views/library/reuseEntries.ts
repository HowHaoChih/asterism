import type { LibraryEntry } from "./model";

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length &&
    names.every((name) => name in right && sameValue(left[name], right[name]))
  );
}

/**
 * `next` with the objects of `previous` for every row that did not change. Search indexes and
 * rendered rows belong to these objects, so an edit of one repository leaves the others alone.
 */
export function reuseEntries(
  previous: readonly LibraryEntry[],
  next: readonly LibraryEntry[],
): readonly LibraryEntry[] {
  if (previous.length === 0) return next;
  const known = new Map(previous.map((entry) => [entry.fullName, entry]));
  const entries = next.map((entry) => {
    const old = known.get(entry.fullName);
    return old && sameValue(old, entry) ? old : entry;
  });
  const unchanged =
    entries.length === previous.length && entries.every((entry, i) => entry === previous[i]);
  return unchanged ? previous : entries;
}
