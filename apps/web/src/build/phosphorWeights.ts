import type { Plugin } from "vite";

/**
 * Phosphor icon bundle slimming.
 *
 * `@phosphor-icons/react` ships every icon with all six weights
 * (bold / duotone / fill / light / regular / thin) inside a single
 * `new Map([...])` per icon, so bundlers cannot tree-shake the weights an
 * app never renders. Asterism only renders `regular`, `bold` and `fill`,
 * which means roughly five sixths of the icon chunk was dead payload.
 *
 * This module provides a small Vite plugin that rewrites the Phosphor
 * "defs" modules at build time and keeps only the weights the app actually
 * uses. The rendered markup is byte-for-byte identical to the upstream
 * package: only unused map entries are removed.
 */

/** Weights that are actually rendered somewhere in `apps/web/src`. */
export const PHOSPHOR_ICON_WEIGHTS = ["regular", "bold", "fill"] as const;

/** Matches `.../node_modules/@phosphor-icons/react/dist/defs/<Icon>.es.js`. */
const PHOSPHOR_DEFS_RE =
  /\/node_modules\/@phosphor-icons\/react\/dist\/defs\/[^/]+\.es\.js$/;

interface WeightEntry {
  /** Weight key of the map entry, e.g. `regular`. */
  weight: string;
  /** Verbatim source text of the `[key, value]` pair. */
  text: string;
}

interface MapArray {
  /** Index of the `[` that opens the map array. */
  start: number;
  /** Index of the `]` that closes the map array. */
  end: number;
  entries: WeightEntry[];
}

/** Skip over a string literal, honouring backslash escapes. */
function skipString(code: string, index: number): number {
  const quote = code[index];
  let cursor = index + 1;
  while (cursor < code.length) {
    const char = code[cursor];
    if (char === "\\") {
      cursor += 2;
      continue;
    }
    if (char === quote) return cursor + 1;
    cursor += 1;
  }
  return code.length;
}

/** Read a balanced `[...]` group starting at `start`. */
function readBalanced(code: string, start: number): { text: string; end: number } | null {
  let depth = 0;
  let cursor = start;
  while (cursor < code.length) {
    const char = code[cursor];
    if (char === '"' || char === "'" || char === "`") {
      cursor = skipString(code, cursor);
      continue;
    }
    if (char === "[") {
      depth += 1;
    } else if (char === "]") {
      depth -= 1;
      if (depth === 0) return { text: code.slice(start, cursor + 1), end: cursor };
    }
    cursor += 1;
  }
  return null;
}

/**
 * Locate the `new Map([...])` literal of a Phosphor defs module and split it
 * into its top-level `[weight, element]` entries.
 */
export function parseWeightMap(code: string): MapArray | null {
  const marker = "new Map([";
  const markerIndex = code.indexOf(marker);
  if (markerIndex < 0) return null;
  const start = markerIndex + marker.length - 1;
  const entries: WeightEntry[] = [];
  let cursor = start + 1;
  while (cursor < code.length) {
    const char = code[cursor];
    if (char === '"' || char === "'" || char === "`") {
      cursor = skipString(code, cursor);
      continue;
    }
    if (char === "[") {
      const entry = readBalanced(code, cursor);
      if (!entry) return null;
      const weight = /^\[\s*"([a-z]+)"/.exec(entry.text)?.[1];
      if (!weight) return null;
      entries.push({ weight, text: entry.text });
      cursor = entry.end + 1;
      continue;
    }
    if (char === "]") return { start, end: cursor, entries };
    cursor += 1;
  }
  return null;
}

/**
 * Remove every map entry whose weight is not in `allowed`.
 *
 * Returns `null` when the module cannot be parsed or when nothing had to be
 * removed, so callers can keep the original source untouched.
 */
export function prunePhosphorWeights(
  code: string,
  allowed: Iterable<string>,
): string | null {
  const map = parseWeightMap(code);
  if (!map) return null;
  const keep = new Set(allowed);
  const kept = map.entries.filter((entry) => keep.has(entry.weight));
  if (kept.length === map.entries.length) return null;
  if (kept.length === 0) return null;
  const body = `[\n  ${kept.map((entry) => entry.text).join(",\n  ")}\n]`;
  return code.slice(0, map.start) + body + code.slice(map.end + 1);
}

/**
 * Vite plugin that keeps only the Phosphor weights the app renders.
 */
export function phosphorWeightsPlugin(
  allowed: readonly string[] = PHOSPHOR_ICON_WEIGHTS,
): Plugin {
  const keep = new Set(allowed);
  return {
    name: "asterism:phosphor-weights",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      const normalized = id.replace(/\\/g, "/");
      if (!PHOSPHOR_DEFS_RE.test(normalized)) return null;
      const pruned = prunePhosphorWeights(code, keep);
      if (!pruned) return null;
      return { code: pruned, map: null };
    },
  };
}
