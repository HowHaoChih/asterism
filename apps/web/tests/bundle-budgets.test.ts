/** The bundle check that runs after `pnpm build`, on small made-up builds. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = resolve(import.meta.dirname, "../../../scripts/check-bundle-budgets.mjs");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bundle-budgets-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function check(files: Record<string, string> | null, ...flags: string[]) {
  const assets = join(root, "assets");
  if (files) {
    mkdirSync(assets);
    for (const [name, source] of Object.entries(files)) writeFileSync(join(assets, name), source);
  }
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, assets, ...flags], {
    encoding: "utf8",
  });
  return { status, stdout, stderr };
}
const bytes = (count: number) => "x".repeat(count);

describe("bundle check", () => {
  it("accepts chunks just below their limits", () => {
    const result = check({ "index-a.js": bytes(149_999), "vendor-b.js": bytes(449_999), "index-c.css": bytes(900_000) });
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(result.stdout).toContain("2 chunks");
  });

  it.each([
    ["index-a.js", 150_000, "the limit is 150 kB"],
    ["vendor-core-b.js", 450_000, "the limit is 450 kB"],
  ])("rejects %s at %i bytes", (name, size, message) => {
    const result = check({ "index-z.js": "", [name]: bytes(size) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(name);
    expect(result.stderr).toContain(message);
  });

  it("rejects chunks that import each other, however long the circle", () => {
    const result = check({
      "index-a.js": 'import{a}from"./b-1.js";',
      "b-1.js": 'import"./c-2.js";export{a}from"./c-2.js";',
      "c-2.js": 'import{x as y}from"./b-1.js";',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("b-1.js -> c-2.js -> b-1.js");
  });

  it("allows a lazy chunk to import the chunk that loads it", () => {
    const result = check({
      "index-a.js": 'const view=()=>import("./view-b.js");export{view};',
      "view-b.js": 'import{view}from"./index-a.js";',
    });
    expect(result).toMatchObject({ status: 0, stderr: "" });
  });

  it("skips a missing build unless one is required", () => {
    expect(check(null)).toMatchObject({ status: 0, stderr: "" });
    expect(check(null, "--require-dist").status).toBe(1);
  });

  it("rejects a build without an entry chunk", () => {
    expect(check({}).status).toBe(1);
  });
});
