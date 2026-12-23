import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PHOSPHOR_ICON_WEIGHTS,
  parseWeightMap,
  prunePhosphorWeights,
} from "./phosphorWeights";

const SRC_DIR = fileURLToPath(new URL("..", import.meta.url));

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectSourceFiles(full));
      continue;
    }
    if (full.endsWith(".ts") || full.endsWith(".tsx")) files.push(full);
  }
  return files;
}

/** Collect every weight literal used on a Phosphor icon in the app sources. */
function collectUsedWeights(): string[] {
  const used = new Set<string>();
  for (const file of collectSourceFiles(SRC_DIR)) {
    if (file.endsWith("phosphorWeights.ts")) continue;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/weight\s*=\s*"([^"]+)"/g)) {
      used.add(match[1]!);
    }
    for (const match of source.matchAll(/weight\s*=\s*\{([^}]*)\}/g)) {
      for (const inner of match[1]!.matchAll(/"([a-z]+)"/g)) {
        used.add(inner[1]!);
      }
    }
  }
  return [...used].sort();
}

/** Locate the installed Phosphor defs directory, if the package is present. */
function resolvePhosphorDefsDir(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("@phosphor-icons/react/package.json");
    const dir = join(dirname(pkg), "dist", "defs");
    return existsSync(dir) ? dir : null;
  } catch {
    return null;
  }
}

const SAMPLE_DEFS = `import * as e from "react";
const a = /* @__PURE__ */ new Map([
  [
    "bold",
    /* @__PURE__ */ e.createElement(e.Fragment, null, /* @__PURE__ */ e.createElement("path", { d: "M1,1" }))
  ],
  [
    "duotone",
    /* @__PURE__ */ e.createElement(e.Fragment, null, /* @__PURE__ */ e.createElement("path", { d: "M2,2", opacity: "0.2" }))
  ],
  [
    "fill",
    /* @__PURE__ */ e.createElement(e.Fragment, null, /* @__PURE__ */ e.createElement("path", { d: "M3,3" }))
  ],
  [
    "light",
    /* @__PURE__ */ e.createElement(e.Fragment, null, /* @__PURE__ */ e.createElement("path", { d: "M4,4" }))
  ],
  [
    "regular",
    /* @__PURE__ */ e.createElement(e.Fragment, null, /* @__PURE__ */ e.createElement("path", { d: "M5,5" }))
  ],
  [
    "thin",
    /* @__PURE__ */ e.createElement(e.Fragment, null, /* @__PURE__ */ e.createElement("path", { d: "M6,6" }))
  ]
]);
export {
  a as default
};
`;

describe("phosphorWeights", () => {
  it("parses every weight entry of a defs module", () => {
    const map = parseWeightMap(SAMPLE_DEFS);
    expect(map).not.toBeNull();
    expect(map!.entries.map((entry) => entry.weight)).toEqual([
      "bold",
      "duotone",
      "fill",
      "light",
      "regular",
      "thin",
    ]);
  });

  it("returns null for sources without a weight map", () => {
    expect(parseWeightMap("export const a = 1;")).toBeNull();
    expect(prunePhosphorWeights("export const a = 1;", ["regular"])).toBeNull();
  });

  it("keeps only the allowed weights", () => {
    const pruned = prunePhosphorWeights(SAMPLE_DEFS, PHOSPHOR_ICON_WEIGHTS);
    expect(pruned).not.toBeNull();
    const map = parseWeightMap(pruned!);
    expect(map!.entries.map((entry) => entry.weight)).toEqual([
      "bold",
      "fill",
      "regular",
    ]);
    expect(pruned).toContain('"M1,1"');
    expect(pruned).toContain('"M5,5"');
    expect(pruned).not.toContain('"M2,2"');
    expect(pruned).not.toContain('"M4,4"');
    expect(pruned).not.toContain('"M6,6"');
  });

  it("leaves modules untouched when every weight is allowed", () => {
    expect(prunePhosphorWeights(SAMPLE_DEFS, [
      "bold",
      "duotone",
      "fill",
      "light",
      "regular",
      "thin",
    ])).toBeNull();
  });


  it("keeps upstream path data byte-identical for a real icon", () => {
    const defsDir = resolvePhosphorDefsDir();
    if (!defsDir) return;
    for (const icon of ["Check", "Star", "Warning"]) {
      const file = join(defsDir, `${icon}.es.js`);
      if (!existsSync(file)) continue;
      const original = readFileSync(file, "utf8");
      const parsed = parseWeightMap(original);
      expect(parsed).not.toBeNull();
      const pruned = prunePhosphorWeights(original, PHOSPHOR_ICON_WEIGHTS);
      expect(pruned).not.toBeNull();
      const prunedMap = parseWeightMap(pruned!);
      const kept = prunedMap!.entries.map((entry) => entry.weight);
      expect(kept).toEqual(
        parsed!.entries
          .map((entry) => entry.weight)
          .filter((weight) => (PHOSPHOR_ICON_WEIGHTS as readonly string[]).includes(weight)),
      );
      for (const entry of prunedMap!.entries) {
        expect(original).toContain(entry.text);
      }
      for (const entry of parsed!.entries) {
        if (kept.includes(entry.weight)) continue;
        expect(pruned!).not.toContain(entry.text);
      }
    }
  });

  it("guards the weights rendered by the app", () => {
    const used = collectUsedWeights();
    expect(used.length).toBeGreaterThan(0);
    for (const weight of used) {
      expect(PHOSPHOR_ICON_WEIGHTS).toContain(weight);
    }
  });
});
