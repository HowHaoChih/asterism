import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DOC_PATH = fileURLToPath(
  new URL("../../../../docs/design-system.md", import.meta.url),
);

function readDoc(): string {
  return readFileSync(DOC_PATH, "utf8");
}

describe("index.html theme-color", () => {
  it("matches --frame-bg in both themes", () => {
    const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    const html = read("../../index.html");
    const css = read("../styles/app.css");
    for (const theme of ["dark", "light"]) {
      const frame = new RegExp(
        `\\[data-theme="${theme}"\\] \\{[^}]*?--frame-bg: (#[0-9a-f]{6});`,
      ).exec(css)?.[1];
      expect(frame).toBeDefined();
      expect(html).toContain(
        `<meta name="theme-color" content="${frame}" media="(prefers-color-scheme: ${theme})" />`,
      );
    }
  });
});

describe("docs/design-system.md token table", () => {
  it("documents the ink hierarchy values", () => {
    const doc = readDoc();
    expect(doc).toContain("| `--ink-muted` | `#a5a299` | `#5e5b53` |");
    expect(doc).toContain("| `--ink-faint` | `#9c9990` | `#66635b` |");
  });

  it("documents the framed workspace surfaces and the shared page frame", () => {
    const doc = readDoc();
    expect(doc).toContain("| `--frame-bg` (alias `--rail`) | `#08090c` | `#efece6` |");
    expect(doc).toContain("| `--surface-canvas` (alias `--bg`) | `#111319` | `#fcfbf9` |");
    for (const name of [".page-shell", ".page-chrome", ".page-header-row", ".page-tabs-row"]) {
      expect(doc).toContain(`| \`${name}\` |`);
    }
  });

  it("no longer documents the pre-3C ink hierarchy values", () => {
    const doc = readDoc();
    expect(doc).not.toContain("#85858e");
    expect(doc).not.toContain("#63636e");
    expect(doc).not.toContain("#5c5c66");
  });
});
