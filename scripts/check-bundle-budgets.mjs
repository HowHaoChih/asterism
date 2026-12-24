#!/usr/bin/env node
/**
 * Checks the JavaScript chunks of a web build against size budgets, and looks for chunks that
 * import each other in a circle.
 *
 *   node scripts/check-bundle-budgets.mjs [assets-dir] [--require-dist]
 *
 * Without a build there is nothing to check, so the script says so and succeeds. `pnpm build`
 * passes --require-dist, which turns a missing build into a failure.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Sizes in kB as Vite prints them: 1 kB is 1,000 bytes, before gzip. */
const ENTRY_LIMIT_KB = 150;
const CHUNK_LIMIT_KB = 450;

const args = process.argv.slice(2);
const requireDist = args.includes("--require-dist");
const assetsDir = resolve(
  args.find((arg) => !arg.startsWith("--")) ??
    fileURLToPath(new URL("../apps/web/dist/assets", import.meta.url)),
);

/** Returns the first circle of static imports, or null. Dynamic `import()` does not count. */
function findImportCycle(imports) {
  const done = new Set();
  const path = [];
  const visit = (name) => {
    if (path.includes(name)) return [...path.slice(path.indexOf(name)), name];
    if (done.has(name)) return null;
    path.push(name);
    for (const next of imports.get(name)) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    path.pop();
    done.add(name);
    return null;
  };
  for (const name of imports.keys()) {
    const cycle = visit(name);
    if (cycle) return cycle;
  }
  return null;
}

function main() {
  if (!existsSync(assetsDir)) {
    const message = `No web build in ${assetsDir}`;
    if (requireDist) {
      console.error(message);
      return 1;
    }
    console.log(`${message}; skipped the bundle check. Run \`pnpm build\` first.`);
    return 0;
  }

  const sources = new Map(
    readdirSync(assetsDir)
      .filter((name) => name.endsWith(".js"))
      .map((name) => [name, readFileSync(join(assetsDir, name))]),
  );
  const chunks = [...sources]
    .map(([name, source]) => ({ name, kb: source.length / 1000 }))
    .sort((a, b) => b.kb - a.kb);

  console.log("Largest JavaScript chunks:");
  for (const { name, kb } of chunks.slice(0, 8)) console.log(`${kb.toFixed(2).padStart(9)} kB  ${name}`);

  const problems = [];
  if (!chunks.some(({ name }) => name.startsWith("index-"))) {
    problems.push(`No index-*.js entry chunk in ${assetsDir}`);
  }
  for (const { name, kb } of chunks) {
    const limit = name.startsWith("index-") ? ENTRY_LIMIT_KB : CHUNK_LIMIT_KB;
    if (kb >= limit) problems.push(`${name} is ${kb.toFixed(2)} kB; the limit is ${limit} kB`);
  }

  const imports = new Map(
    [...sources].map(([name, source]) => [
      name,
      [...source.toString("utf8").matchAll(/\b(?:from|import)\s*["']\.\/([\w.~-]+\.js)["']/g)]
        .map((match) => match[1])
        .filter((target) => sources.has(target)),
    ]),
  );
  const cycle = findImportCycle(imports);
  if (cycle) problems.push(`Chunks import each other in a circle: ${cycle.join(" -> ")}`);

  if (problems.length > 0) {
    console.error(`\nBundle check failed:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    console.error("See `codeSplitting` in apps/web/vite.config.ts.");
    return 1;
  }
  console.log(`Bundle check passed: ${chunks.length} chunks, no import circles.`);
  return 0;
}

process.exitCode = main();
