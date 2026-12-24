import { describe, expect, it } from "vitest";
import {
  exportObsidianMarkdown,
  exportStarsAtomXml,
  exportTastemakersOpml,
  PATH_PLACEHOLDER,
  type FeedExportRepo,
} from "../src/feedExport.ts";
import * as core from "../src/index.ts";

const AT = "2026-12-23T10:00:00.000Z";
const TOKEN = `ghp_${"a1B2c3D4e5".repeat(4)}`;

function repo(fullName: string, patch: Partial<FeedExportRepo> = {}): FeedExportRepo {
  return { fullName, url: `https://github.com/${fullName}`, ...patch };
}

const note = (repos: FeedExportRepo[], options = {}) =>
  exportObsidianMarkdown(repos, { exportedAt: AT, ...options }).content;
const atom = (repos: FeedExportRepo[], options = {}) =>
  exportStarsAtomXml(repos, { exportedAt: AT, ...options }).content;
const opml = (people: Parameters<typeof exportTastemakersOpml>[0], options = {}) =>
  exportTastemakersOpml(people, { exportedAt: AT, ...options }).content;

/* ---- A strict reader for the XML subset in use: throws on anything malformed. ---- */

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  if (/&(?!(?:amp|lt|gt|quot|apos);)/.test(text)) throw new Error(`bare ampersand: ${text}`);
  return text.replace(/&(\w+);/g, (_, name: string) => ENTITIES[name]);
}

function parseXml(xml: string): XmlNode {
  // The Char production of XML 1.0.
  if (/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(xml)) throw new Error("forbidden character");
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';
  if (!xml.startsWith(declaration)) throw new Error("no declaration");
  const root: XmlNode = { name: "", attrs: {}, children: [], text: "" };
  const stack = [root];
  const token = /<(\/?)([A-Za-z]+)((?:\s+[A-Za-z]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  token.lastIndex = declaration.length;
  while (token.lastIndex < xml.length) {
    const at = token.lastIndex;
    const match = token.exec(xml);
    if (!match) throw new Error(`malformed at ${xml.slice(at, at + 60)}`);
    const [, close, name, attrs, empty, text] = match;
    const top = stack.at(-1)!;
    if (text !== undefined) {
      top.text += decode(text);
    } else if (close) {
      if (stack.pop()!.name !== name) throw new Error(`unbalanced ${name}`);
    } else {
      const node: XmlNode = { name, attrs: {}, children: [], text: "" };
      for (const [, key, value] of attrs.matchAll(/([A-Za-z]+)="([^"]*)"/g)) {
        if (key in node.attrs) throw new Error(`duplicate attribute ${key}`);
        node.attrs[key] = decode(value);
      }
      top.children.push(node);
      if (!empty) stack.push(node);
    }
  }
  if (stack.length !== 1 || root.children.length !== 1) throw new Error("not a single root");
  return root.children[0];
}

const all = (node: XmlNode, name: string) => node.children.filter((child) => child.name === name);
const one = (node: XmlNode, name: string) => {
  const found = all(node, name);
  expect(found, name).toHaveLength(1);
  return found[0];
};
const people = (xml: string) => one(one(parseXml(xml), "body"), "outline").children;

/** The frontmatter, whose strings are all JSON-compatible. */
function frontmatter(markdown: string): Record<string, unknown> {
  const lines = markdown.split("\n");
  expect(lines[0]).toBe("---");
  const end = lines.indexOf("---", 1);
  const out: Record<string, unknown> = {};
  let list: unknown[] = [];
  for (const line of lines.slice(1, end)) {
    const item = /^ {2}- (".*")$/.exec(line);
    if (item) {
      list.push(JSON.parse(item[1]));
      continue;
    }
    const pair = /^([a-z_]+):(?: (".*"|[\w-]+))?$/.exec(line);
    if (!pair) throw new Error(`unexpected frontmatter line: ${line}`);
    const [, key, value] = pair;
    expect(key in out).toBe(false);
    out[key] = value === undefined ? (list = []) : value.startsWith('"') ? JSON.parse(value) : value;
  }
  return out;
}

const FULL = repo("acme/kit", {
  description: "A toolkit",
  language: "TypeScript",
  topics: ["cli", "Developer Tools"],
  tags: ["daily"],
  stars: 1234.9,
  license: "MIT",
  note: "Use at work",
  verdict: "Strong fit",
  savedAt: "2026-11-01T00:00:00Z",
});

describe("exportObsidianMarkdown", () => {
  it("writes the whole note", () => {
    expect(note([FULL])).toBe(`---
title: "GitHub Stars"
type: asterism-stars
exported_at: "2026-12-23T10:00:00.000Z"
count: 1
tags:
  - "asterism"
  - "github-stars"
---

# GitHub Stars

## acme/kit

A toolkit

- GitHub: <https://github.com/acme/kit>
- Stars: 1234
- Language: TypeScript
- License: MIT
- Tags: #daily #cli #Developer-Tools

**Note**

> Use at work

**AI verdict**

> Strong fit
`);
  });

  it("is a valid note without repositories", () => {
    const result = exportObsidianMarkdown([], { exportedAt: AT });
    expect(result).toMatchObject({ itemCount: 0, skippedCount: 0 });
    expect(frontmatter(result.content)).toMatchObject({ type: "asterism-stars", count: "0" });
    expect(result.content).not.toContain("## ");
  });

  it.each([
    ["a double quote", 'My "best" stars'],
    ["a colon and a comment", "key: value # comment"],
    ["a backslash", "C\\D \\n"],
    ["a flow collection", "{a: [1, 2]}"],
    ["an anchor or a tag", "&anchor *alias !!js/function"],
  ])("keeps %s inside the YAML string", (_, title) => {
    expect(frontmatter(note([], { title })).title).toBe(title);
  });

  it("cannot be made to add or close frontmatter through a line break", () => {
    const title = 'x"\n---\ntype: evil\r\ncount: 9\u2028admin: true\u0085z\u0000';
    const data = frontmatter(note([], { title }));
    expect(Object.keys(data)).toEqual(["title", "type", "exported_at", "count", "tags"]);
    expect(data).toMatchObject({ type: "asterism-stars", count: "0" });
    expect(data.title).toBe('x" --- type: evil count: 9 admin: true z');
  });

  it("adds clean frontmatter tags once", () => {
    const tags = ["#Reading List", "asterism", 'a": [', "", "2026"];
    expect(frontmatter(note([], { tags })).tags).toEqual([
      "asterism",
      "github-stars",
      "Reading-List",
      "a",
      "_2026",
    ]);
  });

  it("turns topics into tags that Obsidian accepts", () => {
    const topics = ["c++", "C#", "f#", "machine learning", "資料庫", "area/web", "2024", "#", "!!", "CLI", "cli"];
    expect(note([repo("a/b", { topics })])).toContain(
      "- Tags: #cpp #Csharp #fsharp #machine-learning #資料庫 #area/web #_2024 #CLI\n",
    );
  });

  it("omits facts that are unknown", () => {
    const text = note([repo("a/b", { stars: null, language: "", license: "NOASSERTION", note: " \n " })]);
    expect(text).toMatch(/## a\/b\n\n- GitHub: <https:\/\/github\.com\/a\/b>\n$/);
    expect(note([repo("a/b", { stars: 0 })])).toContain("- Stars: 0\n");
    expect(note([repo("a/b", { stars: NaN })])).not.toContain("Stars:");
  });

  it("keeps the lines of a note inside its quote", () => {
    const text = note([repo("a/b", { note: "first\r\n\n# second\n---\n- third\n1. fourth" })]);
    expect(text).toContain("> first\n>\n> \\# second\n> \\---\n> \\- third\n> 1\\. fourth\n");
  });

  it("neutralizes Markdown, HTML and Obsidian syntax", () => {
    const text = note([
      repo("a/b", { description: "[[Secret]] ![[x]] <script> `c` #tag %%hide%% ==hi== {{query}} key:: v ^id" }),
    ]);
    expect(text).toContain(
      "\\[\\[Secret\\]\\] !\\[\\[x\\]\\] \\<script\\> \\`c\\` \\#tag \\%\\%hide\\%\\% \\=\\=hi\\=\\= \\{\\{query}} key:\\: v \\^id",
    );
  });

  it("leaves ordinary text and addresses readable", () => {
    const description = "C# and snake_case, see https://example.com/a_b#top & std::vector";
    expect(note([repo("a/b", { description })])).toContain(`\n${description}\n`);
  });

  it("uses the labels of the caller", () => {
    const text = note([FULL], { labels: { stars: "星數", note: "筆記\n# x" } });
    expect(text).toContain("- 星數: 1234");
    expect(text).toContain("**筆記 \\# x**");
    expect(text).toContain("- Language: TypeScript");
  });

  it("sorts by name and skips invalid and repeated repositories", () => {
    const result = exportObsidianMarkdown(
      [
        repo("b/two"),
        repo("A/one"),
        repo("B/TWO"),
        repo("no-owner"),
        repo("a/b\n# x"),
        repo("a/js", { url: "javascript:alert(1)" }),
        repo("a/user", { url: "https://user:pass@github.com/a/user" }),
        repo("a/param", { url: `https://github.com/a/param?token=${TOKEN}` }),
        null as unknown as FeedExportRepo,
      ],
      { exportedAt: AT },
    );
    expect(result.content.match(/^## .*/gm)).toEqual(["## A/one", "## b/two"]);
    expect(result).toMatchObject({ itemCount: 2, skippedCount: 7 });
  });
});

describe("redaction", () => {
  const SECRETS: Array<[string, string]> = [
    ["a GitHub token", TOKEN],
    ["a fine-grained token", `github_pat_${"A1b2C3".repeat(6)}`],
    ["an Anthropic key", `sk-ant-api03-${"Ab1".repeat(10)}`],
    ["an AWS key", "AKIAIOSFODNN7EXAMPLE"],
    ["a JSON Web Token", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl"],
    ["a long opaque value", "0123456789abcdef0123456789abcdef"],
  ];

  it.each(SECRETS)("removes %s from every field of every format", (_, secret) => {
    const leaky = repo("a/b", {
      description: `d ${secret}`,
      language: secret,
      license: secret,
      topics: [secret, "ok"],
      tags: [secret],
      note: `n\n${secret}\nend`,
      verdict: `v ${secret}`,
    });
    const options = { title: `t ${secret}` };
    for (const text of [
      note([leaky], { ...options, tags: [secret], labels: { note: secret } }),
      atom([leaky], { ...options, login: secret.replace(/[^a-z]/gi, "").repeat(3) }),
      opml([{ login: "ok", displayName: secret, bio: secret }], options),
    ]) {
      expect(text).not.toContain(secret);
      expect(text).not.toContain(secret.slice(-12));
    }
  });

  it("removes values introduced as a secret and private keys", () => {
    const text = note([
      repo("a/b", {
        note: "password: hunter2!\n密碼：abcd1234\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----",
      }),
    ]);
    expect(text).not.toMatch(/hunter2|abcd1234|MIIabc/);
  });

  it.each(["\u0000", "\u200b", "\u200d", "\u202e", "\ufffe", "\ud800"])(
    "finds a token split by an invisible character (%j)",
    (char) => {
      const split = `${TOKEN.slice(0, 12)}${char}${TOKEN.slice(12)}`;
      for (const text of [note([repo("a/b", { note: split })]), atom([repo("a/b", { description: split })])]) {
        expect(text).not.toContain(TOKEN.slice(12, 24));
      }
    },
  );

  it.each([
    "C:\\Users\\Jane Doe\\keys\\id.pem",
    "D:/work/private/plan.md",
    "\\\\nas01\\jane\\plan.md",
    "/Users/jane/keys/id.pem",
    "/home/jane/plan.md",
    "/mnt/c/Users/jane/plan.md",
    "file:///srv/jane/plan.md",
    "~/.ssh/jane_rsa",
  ])("removes the local path %s", (path) => {
    const text = note([repo("a/b", { note: `see ${path} now` })]);
    expect(text).toContain(`> see \\${PATH_PLACEHOLDER.replace("]", "\\]")} now`);
    expect(text).not.toMatch(/jane|plan\.md|id\.pem/i);
    expect(atom([repo("a/b", { description: path })])).not.toMatch(/jane|plan\.md|id\.pem/i);
  });

  it("does not take web addresses and prose for local paths", () => {
    const description = "GET https://example.com/home/docs and/or a 1:1 ratio, TCP/IP, src/home/x";
    expect(atom([repo("a/b", { description })])).toContain(description);
  });

  it("keeps notes, tags and verdicts out of the shareable formats", () => {
    const xml = atom([FULL]);
    expect(xml).not.toMatch(/Use at work|Strong fit|daily/);
    const person = { login: "ada", note: "my private remark", weight: 3 };
    expect(opml([person])).not.toMatch(/private remark|weight/);
  });
});

describe("exportStarsAtomXml", () => {
  it("takes a subtitle, an author, a feed key and entry titles, all redacted", () => {
    const text = atom([repo("a/b", { title: `a/b <v1> ${TOKEN}` })], {
      subtitle: `New & ${TOKEN}`,
      authorName: "Ann <Lee>",
      feedKey: "releases",
    });
    expect(text).toContain("asterism#releases</id>");
    expect(text).toContain('<subtitle type="text">New &amp; ');
    expect(text).toContain("<author><name>Ann &lt;Lee&gt;</name></author>");
    expect(text).toContain("a/b &lt;v1&gt; ");
    expect(text).not.toContain(TOKEN);
    expect(atom([repo("a/b")], { feedKey: '"><x' })).toContain("asterism#stars</id>");
    expect(atom([repo("a/b")])).not.toContain("<subtitle");
  });

  it("has every element RFC 4287 requires, exactly once", () => {
    const feed = parseXml(atom([FULL, repo("b/c")], { login: "ada" }));
    expect(feed.name).toBe("feed");
    expect(feed.attrs).toEqual({ xmlns: "http://www.w3.org/2005/Atom" });
    expect(one(feed, "id").text).toBe("https://github.com/ada?tab=stars");
    expect(one(feed, "title").text).toBe("GitHub Stars");
    expect(one(feed, "updated").text).toBe(AT);
    expect(one(one(feed, "author"), "name").text).toBe("ada");
    const [entry, undated] = all(feed, "entry");
    expect(one(entry, "id").text).toBe("https://github.com/acme/kit");
    expect(one(entry, "title").text).toBe("acme/kit");
    expect(one(entry, "updated").text).toBe("2026-11-01T00:00:00.000Z");
    expect(one(entry, "published").text).toBe("2026-11-01T00:00:00.000Z");
    expect(one(entry, "link").attrs).toMatchObject({ rel: "alternate", href: "https://github.com/acme/kit" });
    expect(one(entry, "summary").text).toBe("A toolkit — ★ 1234 · TypeScript · MIT");
    expect(all(entry, "category").map((c) => c.attrs.term)).toEqual(["TypeScript", "cli", "Developer Tools"]);
    expect(one(undated, "updated").text).toBe(AT);
    expect(all(undated, "published")).toEqual([]);
    expect(one(undated, "summary").text).toBe("b/c");
  });

  it("is a valid feed without entries", () => {
    const feed = parseXml(atom([]));
    expect(all(feed, "entry")).toEqual([]);
    expect(one(feed, "id").text).toMatch(/^https:/);
    expect(one(one(feed, "author"), "name").text).toBe("Asterism");
  });

  it("escapes all five entities and survives a round trip", () => {
    const text = `<b>"A" & 'B'</b> ]]> &amp; <!--`;
    const xml = atom([repo("a/b", { description: text, topics: [text] })], { title: text });
    const feed = parseXml(xml);
    expect(one(feed, "title").text).toBe(text);
    const entry = one(feed, "entry");
    expect(one(entry, "summary").text).toBe(text);
    expect(one(entry, "category").attrs.term).toBe(text);
    expect(xml).toContain("&lt;b&gt;&quot;A&quot; &amp; &apos;B&apos;&lt;/b&gt;");
  });

  it("drops every character XML 1.0 forbids and keeps astral ones", () => {
    const controls = Array.from({ length: 32 }, (_, i) => `x${String.fromCharCode(i)}`).join("");
    const xml = atom([repo("a/b", { description: `${controls}\ufffe\uffff\ud800|\udc00 🚀 漢字` })]);
    expect(xml).not.toMatch(/[\x00-\x08\x0B\x0C\x0E-\x1F]/);
    expect(one(one(parseXml(xml), "entry"), "summary").text).toMatch(/^x+ x x+ x+\| 🚀 漢字$/);
  });

  it("puts the latest first, equal dates by name and undated ones last", () => {
    const xml = atom([
      repo("z/undated"),
      repo("a/undated", { savedAt: "not a date" }),
      repo("b/same", { savedAt: "2026-01-01" }),
      repo("a/same", { savedAt: "2026-01-01" }),
      repo("c/new", { savedAt: "2026-06-01" }),
      repo("d/far", { savedAt: "+123456-01-01T00:00:00Z" }),
    ]);
    const titles = all(parseXml(xml), "entry").map((entry) => one(entry, "title").text);
    expect(titles).toEqual(["c/new", "a/same", "b/same", "a/undated", "d/far", "z/undated"]);
    expect(xml).not.toContain("+123456");
  });

  it("escapes addresses and gives every entry its own id", () => {
    const xml = atom([repo("a/b", { url: "https://git.example.com/a/b?x=1&y='2'" }), repo("a/c"), repo("A/C")]);
    const ids = all(parseXml(xml), "entry").map((entry) => one(entry, "id").text);
    expect(ids).toEqual(["https://git.example.com/a/b?x=1&y=%272%27", "https://github.com/a/c"]);
  });

  it("ignores an invalid login", () => {
    const xml = atom([], { login: 'x"/><evil' });
    expect(xml).not.toContain("evil");
    parseXml(xml);
  });

  it("shortens a huge description without cutting a character", () => {
    const summary = one(one(parseXml(atom([repo("a/b", { description: "🚀".repeat(2000) })])), "entry"), "summary");
    expect(Array.from(summary.text)).toHaveLength(500);
    expect(summary.text.endsWith("🚀…")).toBe(true);
  });
});

describe("exportTastemakersOpml", () => {
  it("lists every person with the Atom feed and the home page", () => {
    const xml = opml([{ login: "simonw", displayName: "Simon", bio: "Datasette" }, { login: "ada" }]);
    const root = parseXml(xml);
    expect(root).toMatchObject({ name: "opml", attrs: { version: "2.0" } });
    const head = one(root, "head");
    expect(one(head, "title").text).toBe("GitHub Tastemakers");
    expect(one(head, "dateCreated").text).toBe("Wed, 23 Dec 2026 10:00:00 GMT");
    expect(people(xml).map((person) => person.attrs)).toEqual([
      {
        type: "rss",
        text: "ada",
        title: "ada",
        xmlUrl: "https://github.com/ada.atom",
        htmlUrl: "https://github.com/ada",
      },
      {
        type: "rss",
        text: "Simon (@simonw)",
        title: "Simon (@simonw)",
        description: "Datasette",
        xmlUrl: "https://github.com/simonw.atom",
        htmlUrl: "https://github.com/simonw",
      },
    ]);
  });

  it.each([
    "",
    "-ada",
    "a".repeat(40),
    "ada/../evil",
    "ada?x=1",
    "ada.atom#",
    'ada"/><outline',
    "ada&b",
    "a b",
    "ada\n",
    "аda",
    undefined,
    42,
  ])("skips the invalid login %j", (login) => {
    const result = exportTastemakersOpml([{ login: login as string }, { login: "ok" }], { exportedAt: AT });
    expect(people(result.content).map((person) => person.attrs.text)).toEqual(["ok"]);
    expect(result).toMatchObject({ itemCount: 1, skippedCount: 1 });
  });

  it("accepts the longest login and lists nobody twice", () => {
    const longest = "a".repeat(39);
    const result = exportTastemakersOpml([{ login: "Ada" }, { login: "ada" }, { login: longest }]);
    expect(people(result.content).map((person) => person.attrs.text)).toEqual([longest, "Ada"]);
    expect(result.skippedCount).toBe(1);
  });

  it("escapes names and keeps attributes on one line", () => {
    const [person] = people(opml([{ login: "ada", displayName: `"A" <&>\n'b'\u0001` }]));
    expect(person.attrs.text).toBe(`"A" <&> 'b' (@ada)`);
  });

  it("still has an outline in the body when nobody is followed", () => {
    const xml = opml([], { title: "Mine & yours" });
    expect(people(xml)).toEqual([]);
    expect(one(one(parseXml(xml), "body"), "outline").attrs.text).toBe("Mine & yours");
  });
});

describe("all formats", () => {
  it("are exported by the package", () => {
    expect(core.exportObsidianMarkdown).toBe(exportObsidianMarkdown);
    expect(core.exportStarsAtomXml).toBe(exportStarsAtomXml);
    expect(core.exportTastemakersOpml).toBe(exportTastemakersOpml);
  });

  it("depend neither on the input order nor on the clock, and leave the input alone", () => {
    const repos = Array.from({ length: 20 }, (_, i) => repo(`o${i % 7}/r${i}`, { savedAt: "2026-01-01" }));
    const before = structuredClone(repos);
    const reversed = [...repos].reverse();
    expect(note(reversed)).toBe(note(repos));
    expect(atom(reversed)).toBe(atom(repos));
    expect(repos).toEqual(before);
  });

  it("fall back to the current time for a missing or broken date", () => {
    for (const exportedAt of [undefined, "nope", new Date(NaN)]) {
      const text = one(parseXml(exportStarsAtomXml([], { exportedAt }).content), "updated").text;
      expect(Math.abs(Date.parse(text) - Date.now())).toBeLessThan(60_000);
    }
  });

  it("handle 5,000 items quickly", () => {
    const repos = Array.from({ length: 5000 }, (_, i) => ({
      ...FULL,
      fullName: `owner-${i}/repo`,
      url: `https://github.com/owner-${i}/repo`,
      description: `Project ${i} & friends <x> `.repeat(6),
      note: `Line one of ${i}\nLine two`,
    }));
    const logins = Array.from({ length: 5000 }, (_, i) => ({ login: `user-${i}`, bio: "Builds & ships" }));
    // The best of three, because the other test files compete for the processor.
    let best = Infinity;
    for (let run = 0; run < 3; run += 1) {
      const start = performance.now();
      const results = [
        exportObsidianMarkdown(repos),
        exportStarsAtomXml(repos),
        exportTastemakersOpml(logins),
      ];
      best = Math.min(best, performance.now() - start);
      expect(results.map((result) => result.itemCount)).toEqual([5000, 5000, 5000]);
    }
    expect(best).toBeLessThan(5000);
  }, 60_000);

  it("stay fast on adversarial text", () => {
    const start = performance.now();
    for (const chunk of ["C:\\Users\\a ", "/home/", "~/.ssh", "token:", "eyJ-", "#", "_", "\\\\a\\", "{{", " \n"]) {
      const text = chunk.repeat(5000);
      note([repo("a/b", { note: text, description: text })]);
    }
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
