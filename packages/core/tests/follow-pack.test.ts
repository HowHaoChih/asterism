import { describe, expect, it } from "vitest";
import {
  FOLLOW_PACK_REDACTED,
  FOLLOW_PACK_SCHEMA,
  MAX_FOLLOW_PACK_BYTES,
  MAX_FOLLOW_PACK_CURATORS,
  buildFollowPack,
  isValidFollowPackLogin,
  parseAndPreviewFollowPack,
  redactFollowPackSecrets,
  sanitizeFollowPackText,
  serializeFollowPackJson,
  serializeFollowPackMarkdown,
  serializeFollowPackOpml,
  type FollowPackCurator,
  type FollowPackError,
  type FollowPackPreview,
} from "../src/followPack.ts";

/*
 * Credential shapes are assembled at run time. Push Protection rejects a
 * complete key shape in committed text, so the literals never appear whole in
 * this file - only their parts do.
 */
const KEY = {
  ghp: ["ghp", "abcdefghijklmnopqrstuvwxyz012345"].join("_"),
  pat: ["github_pat", "11ABCDEFG0abcdefghijklmnop"].join("_"),
  sk: ["sk", "abcdefghijklmnop1234"].join("-"),
  gcp: ["AIza", "SyA1234567890abcdefghijklmnopqrstuv"].join(""),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  bearer: "Bearer " + "abcdefghijklmnop1234",
} as const;

const BASE_CURATOR: FollowPackCurator = {
  login: "octocat",
  displayName: "The Octocat",
  focusAreas: ["AI", "Rust"],
  pitch: "Worth following.",
};

function build(overrides: Partial<Parameters<typeof buildFollowPack>[0]> = {}) {
  return buildFollowPack({
    title: "Rust and AI Tastemakers",
    summary: "The people whose taste I trust.",
    authorHandle: "howhao",
    includeAuthorHandle: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    curators: [BASE_CURATOR],
    ...overrides,
  });
}

function expectOk(result: FollowPackPreview | FollowPackError): FollowPackPreview {
  if (!result.ok) throw new Error("expected ok, got " + result.code + ": " + result.message);
  return result;
}

function expectError(result: FollowPackPreview | FollowPackError): FollowPackError {
  if (result.ok) throw new Error("expected an error, got a preview");
  return result;
}

const curator = (login: string, overrides: Partial<FollowPackCurator> = {}): FollowPackCurator => ({
  login,
  ...overrides,
});

/* ------------------------------------------------------------------ *
 * Building
 * ------------------------------------------------------------------ */

describe("buildFollowPack", () => {
  it("writes the schema, the title and the timestamp", () => {
    const pack = build();
    expect(pack.schema).toBe(FOLLOW_PACK_SCHEMA);
    expect(pack.schema).toBe("asterism.followpack.v1");
    expect(pack.title).toBe("Rust and AI Tastemakers");
    expect(pack.createdAt).toBe("2026-12-01T00:00:00.000Z");
    expect(pack.curators).toHaveLength(1);
  });

  it("keeps the optional fields when they are given", () => {
    const pack = build();
    expect(pack.summary).toBe("The people whose taste I trust.");
    expect(pack.authorHandle).toBe("howhao");
  });

  it("falls back to a placeholder title when none is given", () => {
    expect(buildFollowPack({ title: "   ", curators: [BASE_CURATOR] }).title).toBe(
      "Untitled Follow Pack",
    );
  });

  it("normalizes an invalid timestamp to a valid ISO string", () => {
    expect(Number.isNaN(Date.parse(build({ createdAt: "not-a-date" }).createdAt))).toBe(false);
  });

  it("is anonymous unless the author handle is explicitly published", () => {
    const pack = build({ includeAuthorHandle: false });
    expect(pack.authorHandle).toBeUndefined();
    expect(Object.keys(pack)).not.toContain("authorHandle");
  });

  it("publishes the author handle when it is asked for", () => {
    expect(build({ includeAuthorHandle: true }).authorHandle).toBe("howhao");
  });

  it("drops an author handle that is not a login", () => {
    const pack = build({ authorHandle: "not a handle!", includeAuthorHandle: true });
    expect(pack.authorHandle).toBeUndefined();
  });

  it("de-duplicates logins case-insensitively, first occurrence wins", () => {
    const pack = build({
      curators: [
        curator("Octocat", { pitch: "first" }),
        curator("octocat", { pitch: "second" }),
      ],
    });
    expect(pack.curators).toHaveLength(1);
    expect(pack.curators[0].pitch).toBe("first");
  });

  it("filters out logins that GitHub would refuse", () => {
    const pack = build({
      curators: [
        curator("has space"),
        curator("-leading"),
        curator("trailing-"),
        curator("double--hyphen"),
        curator("way-too-long-login-that-goes-past-the-limit-of-github"),
        curator("ok-login"),
      ],
    });
    expect(pack.curators.map((entry) => entry.login)).toEqual(["ok-login"]);
  });

  it("filters out reserved GitHub paths", () => {
    const pack = build({
      curators: [curator("settings"), curator("explore"), curator("Topics"), curator("octocat")],
    });
    expect(pack.curators.map((entry) => entry.login)).toEqual(["octocat"]);
  });

  it("caps the number of tastemakers at the pack limit", () => {
    const many = Array.from({ length: MAX_FOLLOW_PACK_CURATORS + 25 }, (_, index) =>
      curator("user-" + index),
    );
    expect(build({ curators: many }).curators).toHaveLength(MAX_FOLLOW_PACK_CURATORS);
  });

  it("caps the length of every text field", () => {
    const pack = build({
      curators: [
        curator("octocat", {
          displayName: "d".repeat(200),
          pitch: "p".repeat(400),
          focusAreas: ["f".repeat(90)],
        }),
      ],
    });
    const entry = pack.curators[0];
    expect(entry.displayName?.length).toBeLessThanOrEqual(80);
    expect(entry.pitch?.length).toBeLessThanOrEqual(240);
    expect(entry.focusAreas?.[0].length).toBeLessThanOrEqual(40);
  });

  it("caps the number of focus areas", () => {
    const areas = Array.from({ length: 14 }, (_, index) => "area-" + index);
    const pack = build({ curators: [curator("octocat", { focusAreas: areas })] });
    expect(pack.curators[0].focusAreas).toHaveLength(8);
    expect(pack.curators[0].focusAreas?.[0]).toBe("area-0");
  });

  it("de-duplicates repeated focus areas case-insensitively", () => {
    const pack = build({
      curators: [curator("octocat", { focusAreas: ["Rust", "rust", "CLI"] })],
    });
    expect(pack.curators[0].focusAreas).toEqual(["Rust", "CLI"]);
  });

  it("removes control characters and null bytes from public text", () => {
    const pack = build({
      curators: [curator("octocat", { displayName: "a\u0000b\u0007c", pitch: "x\u001fy" })],
    });
    expect(pack.curators[0].displayName).toBe("abc");
    expect(pack.curators[0].pitch).toBe("xy");
  });

  it("folds newlines into single spaces", () => {
    expect(sanitizeFollowPackText("one\ntwo\n\nthree", 100)).toBe("one two three");
  });

  it("keeps only whitelisted fields, so a private note never leaves", () => {
    const pack = build({
      curators: [
        {
          login: "octocat",
          note: "my private note",
          stars: 1234,
          url: "https://github.com/octocat",
          isFollowing: true,
        } as unknown as FollowPackCurator,
      ],
    });
    expect(Object.keys(pack.curators[0])).toEqual(["login"]);
  });
});

/* ------------------------------------------------------------------ *
 * Redaction
 * ------------------------------------------------------------------ */

describe("credential redaction", () => {
  const secrets: ReadonlyArray<readonly [string, string]> = [
    ["ghp", KEY.ghp],
    ["github_pat", KEY.pat],
    ["sk", KEY.sk],
    ["AIza", KEY.gcp],
    ["AKIA", KEY.aws],
    ["Bearer", KEY.bearer],
  ];

  it.each(secrets)("masks a %s token", (_label, token) => {
    const redacted = redactFollowPackSecrets("before " + token + " after");
    expect(redacted).toContain(FOLLOW_PACK_REDACTED);
    expect(redacted).not.toContain(token);
  });

  it("masks the token in every public field", () => {
    const pack = build({
      title: "My pack " + KEY.ghp,
      summary: "Summary with " + KEY.sk + " inside",
      curators: [
        curator("octocat", {
          displayName: "Name with " + KEY.aws + " inside",
          pitch: KEY.gcp,
          focusAreas: ["area-" + KEY.pat],
        }),
      ],
    });
    const serialized = JSON.stringify(pack);
    expect(serialized).not.toContain(KEY.ghp);
    expect(serialized).not.toContain(KEY.sk);
    expect(serialized).not.toContain(KEY.aws);
    expect(serialized).not.toContain(KEY.gcp);
    expect(serialized).not.toContain(KEY.pat);
    expect(serialized).toContain(FOLLOW_PACK_REDACTED);
  });

  it("masks a bearer token in the pitch", () => {
    const pack = build({ curators: [curator("octocat", { pitch: "use " + KEY.bearer + " here" })] });
    expect(pack.curators[0].pitch).not.toContain("abcdefghijklmnop1234");
    expect(pack.curators[0].pitch).toContain(FOLLOW_PACK_REDACTED);
  });

  it("keeps an ordinary hyphenated word intact", () => {
    expect(redactFollowPackSecrets("a task-oriented toolkit")).toBe("a task-oriented toolkit");
  });
});

/* ------------------------------------------------------------------ *
 * JSON serialization
 * ------------------------------------------------------------------ */

describe("serializeFollowPackJson", () => {
  it("writes two-space indentation and a trailing newline", () => {
    const json = serializeFollowPackJson(build());
    expect(json.endsWith("\n")).toBe(true);
    expect(json).toContain('\n  "title": "Rust and AI Tastemakers"');
    expect(json.split("\n")[0]).toBe("{");
  });

  it("is stable for the same pack", () => {
    expect(serializeFollowPackJson(build())).toBe(serializeFollowPackJson(build()));
  });

  it("round-trips through the parser", () => {
    const pack = build();
    const preview = expectOk(parseAndPreviewFollowPack(serializeFollowPackJson(pack)));
    expect(preview.pack).toEqual(pack);
  });

  it("masks a secret that was injected after the pack was built", () => {
    const tainted = { ...build(), summary: "leaked " + KEY.ghp };
    expect(serializeFollowPackJson(tainted)).not.toContain(KEY.ghp);
  });

  it("keeps the author handle of a published pack", () => {
    expect(serializeFollowPackJson(build())).toContain('"authorHandle": "howhao"');
  });
});

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

describe("serializeFollowPackMarkdown", () => {
  it("renders the title, the author line and one entry per tastemaker", () => {
    const markdown = serializeFollowPackMarkdown(build());
    expect(markdown).toBe(
      [
        "# Rust and AI Tastemakers",
        "",
        "The people whose taste I trust.",
        "",
        "Shared by @howhao · 1 tastemaker · 2026-12-01",
        "",
        "- [octocat](https://github.com/octocat) (The Octocat) - Worth following.",
        "  Focus: AI, Rust",
        "",
      ].join("\n"),
    );
  });

  it("omits the author line of an anonymous pack", () => {
    const markdown = serializeFollowPackMarkdown(build({ includeAuthorHandle: false }));
    expect(markdown).not.toContain("Shared by");
    expect(markdown).toContain("1 tastemaker · 2026-12-01");
  });

  it("pluralizes the tastemaker count", () => {
    const markdown = serializeFollowPackMarkdown(
      build({ curators: [curator("a"), curator("b")] }),
    );
    expect(markdown).toContain("2 tastemakers");
  });

  it("links every entry to the strict profile url", () => {
    const markdown = serializeFollowPackMarkdown(
      build({ curators: [curator("octocat"), curator("torvalds")] }),
    );
    expect(markdown).toContain("(https://github.com/octocat)");
    expect(markdown).toContain("(https://github.com/torvalds)");
    expect(markdown).not.toContain("github.com/octocat.atom");
    const links = markdown.match(/\]\([^)]*\)/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toMatch(/^\]\(https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]*\)$/);
    }
  });

  it("escapes HTML so nothing can be injected", () => {
    const markdown = serializeFollowPackMarkdown(
      build({
        title: "<script>alert(1)</script>",
        summary: "<img src=x onerror=alert(1)>",
        curators: [curator("octocat", { displayName: "<b>bold</b>" })],
      }),
    );
    expect(markdown).not.toContain("<script");
    expect(markdown).not.toContain("<img");
    expect(markdown).not.toContain("<b>");
    expect(markdown).toContain("&lt;script&gt;");
    expect(markdown).not.toMatch(/<[a-zA-Z/!]/);
  });

  it("neutralizes a dangerous link protocol", () => {
    const markdown = serializeFollowPackMarkdown(
      build({ curators: [curator("octocat", { pitch: "[click](javascript:alert(1))" })] }),
    );
    expect(markdown).not.toContain("javascript:alert");
    expect(markdown).toContain("javascript&#58;");
  });

  it("escapes the Markdown characters of a title", () => {
    const tick = String.fromCharCode(96);
    const markdown = serializeFollowPackMarkdown(
      build({ title: "Tools [beta] * 100% " + tick + "x" + tick }),
    );
    expect(markdown).toContain("\\[beta\\]");
    expect(markdown).toContain("\\*");
    expect(markdown).toContain("\\" + tick + "x\\" + tick);
  });

  it("folds a multi-line title into one heading", () => {
    const markdown = serializeFollowPackMarkdown(build({ title: "one\ntwo" }));
    expect(markdown.split("\n")[0]).toBe("# one two");
  });

  it("is deterministic", () => {
    expect(serializeFollowPackMarkdown(build())).toBe(serializeFollowPackMarkdown(build()));
  });

  it("keeps a secret out of the Markdown output", () => {
    const markdown = serializeFollowPackMarkdown(
      build({ curators: [curator("octocat", { pitch: KEY.ghp })] }),
    );
    expect(markdown).not.toContain(KEY.ghp);
    expect(markdown).toContain(FOLLOW_PACK_REDACTED);
  });
});

/* ------------------------------------------------------------------ *
 * OPML
 * ------------------------------------------------------------------ */

describe("serializeFollowPackOpml", () => {
  it("writes an OPML 2.0 document with the XML declaration", () => {
    const opml = serializeFollowPackOpml(build());
    expect(opml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(opml).toContain('<opml version="2.0">');
    expect(opml).toContain("<head>");
    expect(opml).toContain("<body>");
    expect(opml.trimEnd().endsWith("</opml>")).toBe(true);
  });

  it("points every entry at the atom feed and the profile page", () => {
    const opml = serializeFollowPackOpml(build());
    expect(opml).toContain('xmlUrl="https://github.com/octocat.atom"');
    expect(opml).toContain('htmlUrl="https://github.com/octocat"');
  });

  it("escapes XML entities in every attribute", () => {
    const opml = serializeFollowPackOpml(
      build({
        title: 'A & B <tag> "quoted"',
        curators: [
          curator("octocat", {
            displayName: "Tom & Jerry",
            pitch: 'He said "hi" & left <now>',
          }),
        ],
      }),
    );
    expect(opml).toContain("&amp;");
    expect(opml).toContain("&lt;tag&gt;");
    expect(opml).toContain("&quot;");
    const attributeValues = [...opml.matchAll(/="([^"]*)"/g)].map((match) => match[1]);
    expect(attributeValues.length).toBeGreaterThan(0);
    for (const value of attributeValues) {
      expect(value).not.toContain("<");
      expect(value).not.toMatch(/&(?!(amp|lt|gt|quot|apos);)/);
    }
  });

  it("keeps every tag balanced", () => {
    const opml = serializeFollowPackOpml(build());
    const open = (opml.match(/<outline/g) ?? []).length;
    const close = (opml.match(/<\/outline>/g) ?? []).length;
    expect(open).toBe(close + 1);
    expect((opml.match(/<opml/g) ?? []).length).toBe(1);
    expect((opml.match(/<\/opml>/g) ?? []).length).toBe(1);
  });

  it("cannot be broken out of with a script payload", () => {
    const opml = serializeFollowPackOpml(
      build({
        title: "</title><script>alert(1)</script>",
        curators: [curator("octocat", { pitch: '"><script>alert(1)</script>' })],
      }),
    );
    expect(opml).not.toContain("<script");
    expect(opml).toContain("&lt;script&gt;");
  });

  it("is deterministic", () => {
    expect(serializeFollowPackOpml(build())).toBe(serializeFollowPackOpml(build()));
  });

  it("keeps a secret out of the OPML output", () => {
    const opml = serializeFollowPackOpml(
      build({ curators: [curator("octocat", { pitch: KEY.gcp })] }),
    );
    expect(opml).not.toContain(KEY.gcp);
  });
});

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

describe("parseAndPreviewFollowPack", () => {
  it("round-trips a pack", () => {
    const pack = build();
    const preview = expectOk(parseAndPreviewFollowPack(serializeFollowPackJson(pack)));
    expect(preview.pack.schema).toBe(FOLLOW_PACK_SCHEMA);
    expect(preview.pack.title).toBe(pack.title);
    expect(preview.pack.summary).toBe(pack.summary);
    expect(preview.pack.authorHandle).toBe(pack.authorHandle);
    expect(preview.pack.createdAt).toBe(pack.createdAt);
    expect(preview.pack.curators).toEqual(pack.curators);
    expect(preview.stats.totalValid).toBe(1);
    expect(preview.stats.newCurators).toBe(1);
    expect(preview.stats.alreadyFollowing).toBe(0);
  });

  it("splits new tastemakers from the ones already followed", () => {
    const pack = build({ curators: [curator("octocat"), curator("torvalds")] });
    const preview = expectOk(
      parseAndPreviewFollowPack(serializeFollowPackJson(pack), new Set(["Octocat"])),
    );
    expect(preview.newCurators.map((entry) => entry.login)).toEqual(["torvalds"]);
    expect(preview.alreadyFollowing.map((entry) => entry.login)).toEqual(["octocat"]);
    expect(preview.stats.newCurators).toBe(1);
    expect(preview.stats.alreadyFollowing).toBe(1);
    expect(preview.stats.totalValid).toBe(2);
  });

  it("accepts a plain array of followed logins", () => {
    const pack = build({ curators: [curator("octocat")] });
    const preview = expectOk(
      parseAndPreviewFollowPack(serializeFollowPackJson(pack), ["OCTOCAT"]),
    );
    expect(preview.stats.alreadyFollowing).toBe(1);
    expect(preview.stats.newCurators).toBe(0);
  });

  it("de-duplicates the imported tastemakers case-insensitively", () => {
    const payload = JSON.stringify({
      schema: FOLLOW_PACK_SCHEMA,
      title: "Dupes",
      createdAt: "2026-12-01T00:00:00.000Z",
      curators: [{ login: "octocat" }, { login: "Octocat" }],
    });
    const preview = expectOk(parseAndPreviewFollowPack(payload));
    expect(preview.pack.curators).toHaveLength(1);
    expect(preview.stats.duplicateCount).toBe(1);
    expect(preview.stats.totalValid).toBe(1);
  });

  it("counts the entries it dropped", () => {
    const payload = JSON.stringify({
      schema: FOLLOW_PACK_SCHEMA,
      title: "Mixed",
      createdAt: "2026-12-01T00:00:00.000Z",
      curators: [{ login: "octocat" }, { login: "not a login" }, { login: "settings" }],
    });
    const preview = expectOk(parseAndPreviewFollowPack(payload));
    expect(preview.stats.droppedInvalidCount).toBe(2);
    expect(preview.stats.totalValid).toBe(1);
  });

  it("keeps only whitelisted fields of an imported pack", () => {
    const payload = JSON.stringify({
      schema: FOLLOW_PACK_SCHEMA,
      title: "Extra",
      createdAt: "2026-12-01T00:00:00.000Z",
      secretApiKey: "do-not-keep",
      curators: [{ login: "octocat", note: "private note", stars: 99 }],
    });
    const preview = expectOk(parseAndPreviewFollowPack(payload));
    expect(Object.keys(preview.pack)).not.toContain("secretApiKey");
    expect(Object.keys(preview.pack.curators[0])).toEqual(["login"]);
  });

  it("masks a secret hidden in an imported pitch", () => {
    const payload = JSON.stringify({
      schema: FOLLOW_PACK_SCHEMA,
      title: "Dirty",
      createdAt: "2026-12-01T00:00:00.000Z",
      curators: [{ login: "octocat", pitch: "token " + KEY.ghp }],
    });
    const preview = expectOk(parseAndPreviewFollowPack(payload));
    expect(preview.pack.curators[0].pitch).not.toContain(KEY.ghp);
    expect(preview.pack.curators[0].pitch).toContain(FOLLOW_PACK_REDACTED);
  });

  it("survives a prototype pollution payload", () => {
    const payload =
      '{"schema":"asterism.followpack.v1","title":"Polluted","createdAt":"2026-12-01T00:00:00.000Z",' +
      '"curators":[{"login":"octocat","__proto__":{"polluted":"yes"},' +
      '"constructor":{"prototype":{"pollutedToo":"yes"}}}]}';
    const preview = expectOk(parseAndPreviewFollowPack(payload));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).pollutedToo).toBeUndefined();
    expect(Object.keys(preview.pack.curators[0])).toEqual(["login"]);
    expect(Object.prototype.hasOwnProperty.call(preview.pack.curators[0], "__proto__")).toBe(false);
  });

  it("survives a payload that tries to poison the title", () => {
    const payload =
      '{"schema":"asterism.followpack.v1","title":{"__proto__":{"poisoned":"yes"}},' +
      '"createdAt":"2026-12-01T00:00:00.000Z","curators":[{"login":"octocat"}]}';
    const preview = expectOk(parseAndPreviewFollowPack(payload));
    expect(preview.pack.title).toBe("Untitled Follow Pack");
    expect(({} as Record<string, unknown>).poisoned).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ *
 * Red team: the importer refuses hostile payloads
 * ------------------------------------------------------------------ */

describe("parseAndPreviewFollowPack rejects hostile payloads", () => {
  it("refuses a payload larger than the byte limit", () => {
    const payload = JSON.stringify({
      schema: FOLLOW_PACK_SCHEMA,
      title: "Huge",
      createdAt: "2026-12-01T00:00:00.000Z",
      curators: [{ login: "octocat", pitch: "x".repeat(MAX_FOLLOW_PACK_BYTES) }],
    });
    expect(expectError(parseAndPreviewFollowPack(payload)).code).toBe("too_large");
  });

  it("measures the payload in UTF-8 bytes, not in characters", () => {
    const payload = JSON.stringify({
      schema: FOLLOW_PACK_SCHEMA,
      title: "Wide",
      createdAt: "2026-12-01T00:00:00.000Z",
      curators: [{ login: "octocat", pitch: "\u20ac".repeat(MAX_FOLLOW_PACK_BYTES / 2) }],
    });
    expect(expectError(parseAndPreviewFollowPack(payload)).code).toBe("too_large");
  });

  it("refuses a payload that is not JSON", () => {
    expect(expectError(parseAndPreviewFollowPack("{not json")).code).toBe("invalid_json");
  });

  it("refuses an unknown schema", () => {
    const error = expectError(
      parseAndPreviewFollowPack(
        JSON.stringify({ schema: "asterism.followpack.v2", title: "x", curators: [{ login: "a" }] }),
      ),
    );
    expect(error.code).toBe("unsupported_schema");
  });

  it("refuses a payload without a schema", () => {
    const error = expectError(
      parseAndPreviewFollowPack(JSON.stringify({ title: "x", curators: [{ login: "a" }] })),
    );
    expect(error.code).toBe("invalid_structure");
  });

  it("refuses a payload that is not an object", () => {
    expect(expectError(parseAndPreviewFollowPack("[]")).code).toBe("invalid_structure");
    expect(expectError(parseAndPreviewFollowPack("null")).code).toBe("invalid_structure");
    expect(expectError(parseAndPreviewFollowPack('"text"')).code).toBe("invalid_structure");
  });

  it("refuses a payload whose curators are not an array", () => {
    const error = expectError(
      parseAndPreviewFollowPack(
        JSON.stringify({ schema: FOLLOW_PACK_SCHEMA, title: "x", curators: { login: "a" } }),
      ),
    );
    expect(error.code).toBe("invalid_structure");
  });

  it("refuses an empty pack", () => {
    const error = expectError(
      parseAndPreviewFollowPack(
        JSON.stringify({ schema: FOLLOW_PACK_SCHEMA, title: "x", curators: [] }),
      ),
    );
    expect(error.code).toBe("empty_curators");
  });

  it("refuses a pack whose every entry is invalid", () => {
    const error = expectError(
      parseAndPreviewFollowPack(
        JSON.stringify({
          schema: FOLLOW_PACK_SCHEMA,
          title: "x",
          curators: [{ login: "not a login" }, { login: "settings" }],
        }),
      ),
    );
    expect(error.code).toBe("empty_curators");
  });

  it("truncates a pack that carries more than the curator limit", () => {
    const many = Array.from({ length: MAX_FOLLOW_PACK_CURATORS + 30 }, (_, index) => ({
      login: "user-" + index,
    }));
    const preview = expectOk(
      parseAndPreviewFollowPack(
        JSON.stringify({ schema: FOLLOW_PACK_SCHEMA, title: "x", curators: many }),
      ),
    );
    expect(preview.pack.curators).toHaveLength(MAX_FOLLOW_PACK_CURATORS);
    expect(preview.stats.droppedInvalidCount).toBe(30);
  });

  it("never throws, whatever it is given", () => {
    const inputs: unknown[] = [undefined, null, 42, true, {}, [], "\u0000", "{"];
    for (const input of inputs) {
      expect(parseAndPreviewFollowPack(input as string).ok).toBe(false);
    }
  });

  it("always returns a readable message with the error code", () => {
    const error = expectError(parseAndPreviewFollowPack("nope"));
    expect(typeof error.message).toBe("string");
    expect(error.message.length).toBeGreaterThan(0);
    expect(error.ok).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Helpers and invariants
 * ------------------------------------------------------------------ */

describe("isValidFollowPackLogin", () => {
  it("accepts a normal login", () => {
    expect(isValidFollowPackLogin("octocat")).toBe(true);
    expect(isValidFollowPackLogin("How-Hao-Chih")).toBe(true);
    expect(isValidFollowPackLogin("a")).toBe(true);
  });

  it("refuses everything else", () => {
    for (const value of [
      "",
      "has space",
      "-leading",
      "trailing-",
      "double--hyphen",
      "settings",
      "Topics",
      "login",
      "a".repeat(40),
      " owner",
      "owner ",
      42,
      null,
      undefined,
    ]) {
      expect(isValidFollowPackLogin(value)).toBe(false);
    }
  });
});

describe("follow pack invariants", () => {
  it("holds for every generated pack", () => {
    for (let index = 0; index < 50; index += 1) {
      const pack = buildFollowPack({
        title: "Pack " + index,
        authorHandle: "curator",
        includeAuthorHandle: true,
        createdAt: "2026-12-01T00:00:00.000Z",
        curators: [
          curator("owner-" + (index % 7)),
          curator("OWNER-" + (index % 7)),
          curator("bad login " + index, { pitch: "d".repeat(500) }),
        ],
      });
      expect(pack.curators.length).toBeLessThanOrEqual(MAX_FOLLOW_PACK_CURATORS);
      const logins = pack.curators.map((entry) => entry.login.toLowerCase());
      expect(new Set(logins).size).toBe(logins.length);
      for (const entry of pack.curators) {
        expect(isValidFollowPackLogin(entry.login)).toBe(true);
      }
      const preview = expectOk(parseAndPreviewFollowPack(serializeFollowPackJson(pack)));
      expect(preview.stats.newCurators + preview.stats.alreadyFollowing).toBe(
        preview.stats.totalValid,
      );
      expect(serializeFollowPackOpml(pack)).toContain(
        'xmlUrl="https://github.com/owner-' + (index % 7) + '.atom"',
      );
    }
  });
});
