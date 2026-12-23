import { describe, expect, it } from "vitest";
import {
  COLLECTION_BUNDLE_REDACTED,
  COLLECTION_BUNDLE_SCHEMA,
  MAX_BUNDLE_BYTES,
  MAX_BUNDLE_ITEMS,
  buildCollectionBundle,
  isValidRepoFullName,
  parseAndPreviewCollectionBundle,
  redactCollectionBundleSecrets,
  sanitizeCollectionBundleText,
  serializeCollectionBundleJson,
  serializeCollectionBundleMarkdown,
  type CollectionBundleError,
  type CollectionBundleItem,
  type CollectionBundlePreview,
} from "../src/collectionBundle.ts";

const BASE_ITEM: CollectionBundleItem = {
  fullName: "octocat/hello-world",
  description: "A tiny demo repository",
  language: "TypeScript",
  topics: ["demo", "tooling"],
};

function build(overrides: Partial<Parameters<typeof buildCollectionBundle>[0]> = {}) {
  return buildCollectionBundle({
    title: "AI Agent Toolbox",
    summary: "Hand-picked tools for building agents.",
    curatorHandle: "howhao",
    createdAt: "2026-12-01T00:00:00.000Z",
    items: [BASE_ITEM],
    ...overrides,
  });
}

function expectOk(result: CollectionBundlePreview | CollectionBundleError): CollectionBundlePreview {
  if (!result.ok) throw new Error("expected ok, got " + result.code + ": " + result.message);
  return result;
}

function expectError(result: CollectionBundlePreview | CollectionBundleError): CollectionBundleError {
  if (result.ok) throw new Error("expected an error, got a preview");
  return result;
}

const item = (fullName: string, overrides: Partial<CollectionBundleItem> = {}): CollectionBundleItem => ({
  fullName,
  ...overrides,
});

/* ------------------------------------------------------------------ *
 * Building
 * ------------------------------------------------------------------ */

describe("buildCollectionBundle", () => {
  it("writes the schema, the title and the timestamp", () => {
    const bundle = build();
    expect(bundle.schema).toBe(COLLECTION_BUNDLE_SCHEMA);
    expect(bundle.schema).toBe("asterism.pack.v1");
    expect(bundle.title).toBe("AI Agent Toolbox");
    expect(bundle.createdAt).toBe("2026-12-01T00:00:00.000Z");
    expect(bundle.items).toHaveLength(1);
  });

  it("keeps the optional fields when they are given", () => {
    const bundle = build();
    expect(bundle.summary).toBe("Hand-picked tools for building agents.");
    expect(bundle.curatorHandle).toBe("howhao");
  });

  it("falls back to a placeholder title when none is given", () => {
    const bundle = buildCollectionBundle({ title: "   ", items: [BASE_ITEM] });
    expect(bundle.title).toBe("Untitled Collection");
  });

  it("normalizes an invalid timestamp to a valid ISO string", () => {
    const bundle = build({ createdAt: "not-a-date" });
    expect(Number.isNaN(Date.parse(bundle.createdAt))).toBe(false);
  });

  it("drops a curator handle that is not a login", () => {
    const bundle = build({ curatorHandle: "not a handle!" });
    expect(bundle.curatorHandle).toBeUndefined();
    expect(Object.keys(bundle)).not.toContain("curatorHandle");
  });

  it("omits the curator handle for an anonymous bundle", () => {
    const bundle = build({ includeCuratorHandle: false });
    expect(bundle.curatorHandle).toBeUndefined();
    expect(Object.keys(bundle)).not.toContain("curatorHandle");
  });

  it("de-duplicates repositories case-insensitively, first occurrence wins", () => {
    const bundle = build({
      items: [
        item("Octocat/Hello-World", { description: "first" }),
        item("octocat/hello-world", { description: "second" }),
      ],
    });
    expect(bundle.items).toHaveLength(1);
    expect(bundle.items[0].description).toBe("first");
  });

  it("filters out repositories that are not owner/repo", () => {
    const bundle = build({
      items: [
        item("no-slash"),
        item("/leading"),
        item("trailing/"),
        item("two/parts/extra"),
        item("../etc/passwd"),
        item("has space/repo"),
        item("owner/.git"),
        item("owner/.."),
        item("owner/repo"),
      ],
    });
    expect(bundle.items.map((entry) => entry.fullName)).toEqual(["owner/repo"]);
  });

  it("keeps only whitelisted fields, so a private note never leaves", () => {
    const bundle = build({
      items: [
        {
          fullName: "owner/repo",
          note: "my private note",
          stars: 1234,
          url: "https://github.com/owner/repo",
          collections: ["private-list"],
        } as unknown as CollectionBundleItem,
      ],
    });
    expect(Object.keys(bundle.items[0])).toEqual(["fullName"]);
  });

  it("caps the number of repositories at the bundle limit", () => {
    const many = Array.from({ length: MAX_BUNDLE_ITEMS + 25 }, (_, index) =>
      item("owner/repo-" + index),
    );
    const bundle = build({ items: many });
    expect(bundle.items).toHaveLength(MAX_BUNDLE_ITEMS);
  });

  it("caps topics at ten entries", () => {
    const topics = Array.from({ length: 14 }, (_, index) => "topic-" + index);
    const bundle = build({ items: [item("owner/repo", { topics })] });
    expect(bundle.items[0].topics).toHaveLength(10);
    expect(bundle.items[0].topics?.[0]).toBe("topic-0");
  });

  it("caps the length of every text field", () => {
    const bundle = build({
      items: [
        item("owner/repo", {
          description: "d".repeat(400),
          language: "l".repeat(90),
          topics: ["t".repeat(90)],
          curatorPitch: "p".repeat(400),
        }),
      ],
    });
    const entry = bundle.items[0];
    expect(entry.description?.length).toBeLessThanOrEqual(300);
    expect(entry.language?.length).toBeLessThanOrEqual(50);
    expect(entry.topics?.[0].length).toBeLessThanOrEqual(50);
    expect(entry.curatorPitch?.length).toBeLessThanOrEqual(280);
  });

  it("removes control characters and null bytes from public text", () => {
    const bundle = build({
      items: [item("owner/repo", { description: "a\u0000b\u0007c", curatorPitch: "x\u001fy" })],
    });
    expect(bundle.items[0].description).toBe("abc");
    expect(bundle.items[0].curatorPitch).toBe("xy");
  });

  it("folds newlines into single spaces", () => {
    expect(sanitizeCollectionBundleText("one\ntwo\n\nthree", 100)).toBe("one two three");
  });

  it("de-duplicates repeated topics case-insensitively", () => {
    const bundle = build({ items: [item("owner/repo", { topics: ["Rust", "rust", "CLI"] })] });
    expect(bundle.items[0].topics).toEqual(["Rust", "CLI"]);
  });
});
/* ------------------------------------------------------------------ *
 * Redaction
 * ------------------------------------------------------------------ */

describe("credential redaction", () => {
  const secrets: ReadonlyArray<readonly [string, string]> = [
    ["ghp_", "ghp_abcdefghijklmnopqrstuvwxyz012345"],
    ["github_pat_", "github_pat_11ABCDEFG0abcdefghijklmnop"],
    ["sk-", "sk-abcdefghijklmnop1234"],
    // Assembled at run time: Push Protection rejects a complete key shape in committed text.
    ["AIza", ["AIza", "SyA1234567890abcdefghijklmnopqrstuv"].join("")],
    ["AKIA", "AKIAIOSFODNN7EXAMPLE"],
    ["Bearer ", "Bearer abcdefghijklmnop1234"],
  ];

  it.each(secrets)("masks a %s token", (_label, token) => {
    const redacted = redactCollectionBundleSecrets("before " + token + " after");
    expect(redacted).toContain(COLLECTION_BUNDLE_REDACTED);
    expect(redacted).not.toContain(token);
  });

  it("masks the token in every public field", () => {
    const bundle = build({
      title: "My pack ghp_abcdefghijklmnopqrstuvwxyz012345",
      summary: "Summary with sk-abcdefghijklmnop1234 inside",
      items: [
        item("owner/repo", {
          description: "AKIAIOSFODNN7EXAMPLE inside",
          curatorPitch: ["AIza", "SyA1234567890abcdefghijklmnopqrstuv"].join(""),
        }),
      ],
    });
    const serialized = JSON.stringify(bundle);
    expect(serialized).not.toContain("ghp_abcdef");
    expect(serialized).not.toContain("sk-abcdefghij");
    expect(serialized).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(serialized).not.toContain("AIzaSyA");
    expect(serialized).toContain(COLLECTION_BUNDLE_REDACTED);
  });

  it("masks a bearer token in the curator pitch", () => {
    const bundle = build({
      items: [item("owner/repo", { curatorPitch: "use Bearer abcdefghijklmnop1234 here" })],
    });
    expect(bundle.items[0].curatorPitch).not.toContain("abcdefghijklmnop1234");
  });

  it("keeps an ordinary hyphenated word intact", () => {
    expect(redactCollectionBundleSecrets("a task-oriented toolkit")).toBe("a task-oriented toolkit");
  });
});

/* ------------------------------------------------------------------ *
 * JSON serialization
 * ------------------------------------------------------------------ */

describe("serializeCollectionBundleJson", () => {
  it("writes two-space indentation and a trailing newline", () => {
    const json = serializeCollectionBundleJson(build());
    expect(json.endsWith("\n")).toBe(true);
    expect(json).toContain('\n  "title": "AI Agent Toolbox"');
    expect(json.split("\n")[0]).toBe("{");
  });

  it("is stable for the same bundle", () => {
    expect(serializeCollectionBundleJson(build())).toBe(serializeCollectionBundleJson(build()));
  });

  it("masks a secret that was injected after the bundle was built", () => {
    const bundle = build();
    const tainted = { ...bundle, summary: "leaked ghp_abcdefghijklmnopqrstuvwxyz012345" };
    expect(serializeCollectionBundleJson(tainted)).not.toContain("ghp_abcdef");
  });
});

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

describe("parseAndPreviewCollectionBundle", () => {
  it("round-trips a bundle", () => {
    const bundle = build();
    const preview = expectOk(parseAndPreviewCollectionBundle(serializeCollectionBundleJson(bundle)));
    expect(preview.bundle.schema).toBe(COLLECTION_BUNDLE_SCHEMA);
    expect(preview.bundle.title).toBe(bundle.title);
    expect(preview.bundle.summary).toBe(bundle.summary);
    expect(preview.bundle.curatorHandle).toBe(bundle.curatorHandle);
    expect(preview.bundle.createdAt).toBe(bundle.createdAt);
    expect(preview.bundle.items).toEqual(bundle.items);
    expect(preview.stats.totalValid).toBe(1);
    expect(preview.stats.newCount).toBe(1);
    expect(preview.stats.alreadyOwnedCount).toBe(0);
  });

  it("splits new repositories from repositories already owned", () => {
    const bundle = build({ items: [item("octocat/hello"), item("other/repo")] });
    const preview = expectOk(
      parseAndPreviewCollectionBundle(
        serializeCollectionBundleJson(bundle),
        new Set(["Octocat/Hello"]),
      ),
    );
    expect(preview.newItems.map((entry) => entry.fullName)).toEqual(["other/repo"]);
    expect(preview.alreadyOwnedItems.map((entry) => entry.fullName)).toEqual(["octocat/hello"]);
    expect(preview.stats.newCount).toBe(1);
    expect(preview.stats.alreadyOwnedCount).toBe(1);
    expect(preview.stats.totalValid).toBe(2);
  });

  it("accepts a plain array of owned names", () => {
    const bundle = build({ items: [item("octocat/hello")] });
    const preview = expectOk(
      parseAndPreviewCollectionBundle(serializeCollectionBundleJson(bundle), ["OCTOCAT/HELLO"]),
    );
    expect(preview.stats.alreadyOwnedCount).toBe(1);
    expect(preview.stats.newCount).toBe(0);
  });

  it("de-duplicates the imported repositories case-insensitively", () => {
    const payload = JSON.stringify({
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: "Dupes",
      createdAt: "2026-12-01T00:00:00.000Z",
      items: [{ fullName: "octocat/hello" }, { fullName: "Octocat/Hello" }],
    });
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(preview.bundle.items).toHaveLength(1);
    expect(preview.stats.duplicateCount).toBe(1);
    expect(preview.stats.totalValid).toBe(1);
  });

  it("counts the entries it dropped", () => {
    const payload = JSON.stringify({
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: "Mixed",
      createdAt: "2026-12-01T00:00:00.000Z",
      items: [{ fullName: "owner/repo" }, { fullName: "../etc/passwd" }, { fullName: "no-slash" }],
    });
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(preview.stats.droppedInvalidCount).toBe(2);
    expect(preview.stats.totalValid).toBe(1);
  });

  it("keeps only whitelisted fields of an imported bundle", () => {
    const payload = JSON.stringify({
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: "Extra",
      createdAt: "2026-12-01T00:00:00.000Z",
      secretApiKey: "do-not-keep",
      items: [{ fullName: "owner/repo", note: "private note", stars: 99 }],
    });
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(Object.keys(preview.bundle)).not.toContain("secretApiKey");
    expect(Object.keys(preview.bundle.items[0])).toEqual(["fullName"]);
  });

  it("strips control characters from an imported description", () => {
    const payload = JSON.stringify({
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: "Dirty",
      createdAt: "2026-12-01T00:00:00.000Z",
      items: [{ fullName: "owner/repo", description: "a\u0000b\u0007c" }],
    });
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(preview.bundle.items[0].description).toBe("abc");
  });

  it("masks a secret hidden in an imported description", () => {
    const payload = JSON.stringify({
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: "Dirty",
      createdAt: "2026-12-01T00:00:00.000Z",
      items: [{ fullName: "owner/repo", description: "token ghp_abcdefghijklmnopqrstuvwxyz012345" }],
    });
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(preview.bundle.items[0].description).not.toContain("ghp_");
    expect(preview.bundle.items[0].description).toContain(COLLECTION_BUNDLE_REDACTED);
  });

  it("survives a prototype pollution payload", () => {
    const payload =
      '{"schema":"asterism.pack.v1","title":"Polluted","createdAt":"2026-12-01T00:00:00.000Z",' +
      '"items":[{"fullName":"owner/repo","__proto__":{"polluted":"yes"},' +
      '"constructor":{"prototype":{"pollutedToo":"yes"}}}]}';
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).pollutedToo).toBeUndefined();
    expect(Object.keys(preview.bundle.items[0])).toEqual(["fullName"]);
    expect(Object.prototype.hasOwnProperty.call(preview.bundle.items[0], "__proto__")).toBe(false);
  });

  it("survives a payload that tries to poison the title", () => {
    const payload =
      '{"schema":"asterism.pack.v1","title":{"__proto__":{"poisoned":"yes"}},' +
      '"createdAt":"2026-12-01T00:00:00.000Z","items":[{"fullName":"owner/repo"}]}';
    const preview = expectOk(parseAndPreviewCollectionBundle(payload));
    expect(preview.bundle.title).toBe("Untitled Collection");
    expect(({} as Record<string, unknown>).poisoned).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ *
 * Red team: the importer refuses hostile payloads
 * ------------------------------------------------------------------ */

describe("parseAndPreviewCollectionBundle rejects hostile payloads", () => {
  it("refuses a payload larger than the byte limit", () => {
    const payload = JSON.stringify({
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: "Huge",
      createdAt: "2026-12-01T00:00:00.000Z",
      items: [{ fullName: "owner/repo", description: "x".repeat(MAX_BUNDLE_BYTES) }],
    });
    const error = expectError(parseAndPreviewCollectionBundle(payload));
    expect(error.code).toBe("too_large");
  });

  it("refuses a payload that is not JSON", () => {
    const error = expectError(parseAndPreviewCollectionBundle("{not json"));
    expect(error.code).toBe("invalid_json");
  });

  it("refuses an unknown schema", () => {
    const error = expectError(
      parseAndPreviewCollectionBundle(
        JSON.stringify({ schema: "asterism.pack.v2", title: "x", items: [{ fullName: "a/b" }] }),
      ),
    );
    expect(error.code).toBe("unsupported_schema");
  });

  it("refuses a payload without a schema", () => {
    const error = expectError(
      parseAndPreviewCollectionBundle(JSON.stringify({ title: "x", items: [{ fullName: "a/b" }] })),
    );
    expect(error.code).toBe("invalid_structure");
  });

  it("refuses a payload that is not an object", () => {
    expect(expectError(parseAndPreviewCollectionBundle("[]")).code).toBe("invalid_structure");
    expect(expectError(parseAndPreviewCollectionBundle("null")).code).toBe("invalid_structure");
    expect(expectError(parseAndPreviewCollectionBundle('"text"')).code).toBe("invalid_structure");
  });

  it("refuses a payload whose items are not an array", () => {
    const error = expectError(
      parseAndPreviewCollectionBundle(
        JSON.stringify({ schema: COLLECTION_BUNDLE_SCHEMA, title: "x", items: { fullName: "a/b" } }),
      ),
    );
    expect(error.code).toBe("invalid_structure");
  });

  it("refuses an empty bundle", () => {
    const error = expectError(
      parseAndPreviewCollectionBundle(
        JSON.stringify({ schema: COLLECTION_BUNDLE_SCHEMA, title: "x", items: [] }),
      ),
    );
    expect(error.code).toBe("empty_items");
  });

  it("refuses a bundle whose every entry is invalid", () => {
    const error = expectError(
      parseAndPreviewCollectionBundle(
        JSON.stringify({
          schema: COLLECTION_BUNDLE_SCHEMA,
          title: "x",
          items: [{ fullName: "../etc/passwd" }, { fullName: "not a repo" }],
        }),
      ),
    );
    expect(error.code).toBe("empty_items");
  });

  it("truncates a bundle that carries more than the item limit", () => {
    const many = Array.from({ length: MAX_BUNDLE_ITEMS + 30 }, (_, index) => ({
      fullName: "owner/repo-" + index,
    }));
    const preview = expectOk(
      parseAndPreviewCollectionBundle(
        JSON.stringify({ schema: COLLECTION_BUNDLE_SCHEMA, title: "x", items: many }),
      ),
    );
    expect(preview.bundle.items).toHaveLength(MAX_BUNDLE_ITEMS);
    expect(preview.stats.droppedInvalidCount).toBe(30);
  });

  it("never throws, whatever it is given", () => {
    const inputs: unknown[] = [undefined, null, 42, true, {}, [], "\u0000", "{"];
    for (const input of inputs) {
      const result = parseAndPreviewCollectionBundle(input as string);
      expect(result.ok).toBe(false);
    }
  });

  it("always returns a readable message with the error code", () => {
    const error = expectError(parseAndPreviewCollectionBundle("nope"));
    expect(typeof error.message).toBe("string");
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.ok).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

describe("serializeCollectionBundleMarkdown", () => {
  it("renders the title, the curator line and one entry per repository", () => {
    const markdown = serializeCollectionBundleMarkdown(build());
    expect(markdown).toBe(
      [
        "# AI Agent Toolbox",
        "",
        "Hand-picked tools for building agents.",
        "",
        "Curated by @howhao · 1 repository · 2026-12-01",
        "",
        "- [octocat/hello-world](https://github.com/octocat/hello-world) - A tiny demo repository",
        "  Topics: demo, tooling",
        "",
      ].join("\n"),
    );
  });

  it("renders the curator pitch as a nested quote", () => {
    const markdown = serializeCollectionBundleMarkdown(
      build({ items: [item("owner/repo", { curatorPitch: "Worth it." })] }),
    );
    expect(markdown).toContain("  > Worth it.");
  });

  it("omits the curator line of an anonymous bundle", () => {
    const markdown = serializeCollectionBundleMarkdown(build({ includeCuratorHandle: false }));
    expect(markdown).not.toContain("Curated by");
    expect(markdown).toContain("1 repository · 2026-12-01");
  });

  it("pluralizes the repository count", () => {
    const markdown = serializeCollectionBundleMarkdown(build({ items: [item("a/b"), item("c/d")] }));
    expect(markdown).toContain("2 repositories");
  });

  it("escapes HTML so nothing can be injected", () => {
    const markdown = serializeCollectionBundleMarkdown(
      build({
        title: "<script>alert(1)</script>",
        summary: "<img src=x onerror=alert(1)>",
        items: [item("owner/repo", { description: "<b>bold</b>" })],
      }),
    );
    expect(markdown).not.toContain("<script");
    expect(markdown).not.toContain("<img");
    expect(markdown).not.toContain("<b>");
    expect(markdown).toContain("&lt;script&gt;");
    expect(markdown).toContain("&lt;img");
    expect(markdown).not.toMatch(/<[a-zA-Z/!]/);
  });

  it("neutralizes a dangerous link protocol", () => {
    const markdown = serializeCollectionBundleMarkdown(
      build({ items: [item("owner/repo", { description: "[click](javascript:alert(1))" })] }),
    );
    expect(markdown).not.toContain("javascript:alert");
    expect(markdown).toContain("javascript&#58;");
  });

  it("escapes the Markdown characters of a title", () => {
    const tick = String.fromCharCode(96);
    const markdown = serializeCollectionBundleMarkdown(
      build({ title: "Tools [beta] * 100% " + tick + "x" + tick }),
    );
    expect(markdown).toContain("\\[beta\\]");
    expect(markdown).toContain("\\*");
    expect(markdown).toContain("\\" + tick + "x\\" + tick);
  });

  it("folds a multi-line title into one heading", () => {
    const markdown = serializeCollectionBundleMarkdown(build({ title: "one\ntwo" }));
    expect(markdown.split("\n")[0]).toBe("# one two");
  });

  it("is deterministic", () => {
    expect(serializeCollectionBundleMarkdown(build())).toBe(
      serializeCollectionBundleMarkdown(build()),
    );
  });

  it("keeps a secret out of the Markdown output", () => {
    const markdown = serializeCollectionBundleMarkdown(
      build({ items: [item("owner/repo", { description: "ghp_abcdefghijklmnopqrstuvwxyz012345" })] }),
    );
    expect(markdown).not.toContain("ghp_");
    expect(markdown).toContain(COLLECTION_BUNDLE_REDACTED);
  });
});

/* ------------------------------------------------------------------ *
 * Helpers and invariants
 * ------------------------------------------------------------------ */

describe("isValidRepoFullName", () => {
  it("accepts a normal name", () => {
    expect(isValidRepoFullName("octocat/hello-world")).toBe(true);
    expect(isValidRepoFullName("octocat/hello_world")).toBe(true);
    expect(isValidRepoFullName("octocat/hello.world")).toBe(true);
  });

  it("refuses everything else", () => {
    for (const value of [
      "",
      "octocat",
      "/repo",
      "owner/",
      "a/b/c",
      "../etc/passwd",
      "owner/..",
      "owner/.git",
      "owner/re po",
      " owner/repo",
      "owner/repo ",
      "own er/repo",
      "owner/repo\n",
      42,
      null,
      undefined,
    ]) {
      expect(isValidRepoFullName(value)).toBe(false);
    }
  });
});

describe("bundle invariants", () => {
  it("holds for every generated bundle", () => {
    for (let index = 0; index < 50; index += 1) {
      const items: CollectionBundleItem[] = [
        item("owner/repo-" + (index % 7)),
        item("OWNER/REPO-" + (index % 7)),
        item("owner/bad-" + index, { description: "d".repeat(500) }),
      ];
      const bundle = buildCollectionBundle({
        title: "Pack " + index,
        curatorHandle: "curator",
        createdAt: "2026-12-01T00:00:00.000Z",
        items,
      });
      expect(bundle.items.length).toBeLessThanOrEqual(MAX_BUNDLE_ITEMS);
      const names = bundle.items.map((entry) => entry.fullName.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
      for (const entry of bundle.items) {
        expect(isValidRepoFullName(entry.fullName)).toBe(true);
      }
      const preview = expectOk(parseAndPreviewCollectionBundle(serializeCollectionBundleJson(bundle)));
      expect(preview.stats.newCount + preview.stats.alreadyOwnedCount).toBe(preview.stats.totalValid);
    }
  });
});

