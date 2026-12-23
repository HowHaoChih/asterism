import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./app.css", import.meta.url)), "utf8");

describe("app.css backdrop-filter", () => {
  // The production minifier keeps only the prefixed property when it comes last, which
  // removes the blur in Chromium / WebView2 while the dev server still looks right.
  it("ends every rule that uses it with the unprefixed property", () => {
    const rules = [...css.matchAll(/\{([^{}]*backdrop-filter:[^{}]*)\}/g)].map((match) => match[1]);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      const standard = [...rule.matchAll(/(?<!-)backdrop-filter:/g)].at(-1)?.index ?? -1;
      expect(standard, rule).toBeGreaterThan(rule.lastIndexOf("-webkit-backdrop-filter:"));
    }
  });
});
