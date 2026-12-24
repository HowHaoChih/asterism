import { describe, expect, it } from "vitest";
import {
  buildJsonFeed11,
  serializeJsonFeed11,
  serializeRss20,
  REDACTED,
  type JsonFeed11Document,
  type SyndicationFeedOptions,
  type SyndicationItemInput,
} from "../src/syndicationFeeds.ts";

const AT = "2026-12-23T10:00:00.000Z";

const OPTIONS: SyndicationFeedOptions = {
  feedTitle: "Asterism Feed",
  generatedAt: AT,
};

function item(fullName: string, patch: Partial<SyndicationItemInput> = {}): SyndicationItemInput {
  return { fullName, url: "https://github.com/" + fullName, ...patch };
}

function json(
  items: readonly SyndicationItemInput[],
  options: Partial<SyndicationFeedOptions> = {},
): JsonFeed11Document {
  return JSON.parse(serializeJsonFeed11(items, { ...OPTIONS, ...options })) as JsonFeed11Document;
}

function rss(
  items: readonly SyndicationItemInput[],
  options: Partial<SyndicationFeedOptions> = {},
): string {
  return serializeRss20(items, { ...OPTIONS, ...options });
}

/* Fake credentials, assembled so that no scanner sees a whole key in the source. */
const GH_TOKEN = ["ghp_", "a1B2c3D4e5F6g7H8"].join("");
const PAT_TOKEN = ["github_pat_", "11ABCDEFG0", "a1b2c3d4e5"].join("");
const OPENAI_TOKEN = ["sk-", "abcDEF123456", "ghijKL7890"].join("");
const GOOGLE_TOKEN = ["AIza", "SyD", "1234567890abcdefghijklmnopqrstuv"].join("");
const AWS_TOKEN = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
const BEARER_TOKEN = ["Bearer ", "eyJhbGciOi", "JIUzI1NiIsInR5cCI6"].join("");

/* ---- A strict reader for the XML subset in use: throws on anything malformed. ---- */

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decode(text: string): string {
  if (/&(?!(?:amp|lt|gt|quot|apos);)/.test(text)) throw new Error("bare ampersand: " + text);
  return text.replace(/&(\w+);/g, (_, name: string) => ENTITIES[name]);
}

function parseXml(xml: string): XmlNode {
  // The Char production of XML 1.0.
  if (/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(xml)) {
    throw new Error("forbidden character");
  }
  const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';
  if (!xml.startsWith(declaration)) throw new Error("no declaration");
  const root: XmlNode = { name: "", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const token = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/gy;
  token.lastIndex = declaration.length;
  while (token.lastIndex < xml.length) {
    const at = token.lastIndex;
    const match = token.exec(xml);
    if (!match) throw new Error("malformed at " + xml.slice(at, at + 60));
    const [, close, name, attrs, empty, text] = match;
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      top.text += decode(text);
    } else if (close) {
      if (stack.pop()!.name !== name) throw new Error("unbalanced " + name);
    } else {
      const node: XmlNode = { name, attrs: {}, children: [], text: "" };
      for (const attr of attrs.matchAll(/([\w.:-]+)="([^"]*)"/g)) {
        if (attr[1] in node.attrs) throw new Error("duplicate attribute " + attr[1]);
        node.attrs[attr[1]] = decode(attr[2]);
      }
      top.children.push(node);
      if (!empty) stack.push(node);
    }
  }
  if (stack.length !== 1 || root.children.length !== 1) throw new Error("not a single root");
  return root.children[0];
}

const all = (node: XmlNode, name: string): XmlNode[] =>
  node.children.filter((child) => child.name === name);
const one = (node: XmlNode, name: string): XmlNode => {
  const found = all(node, name);
  expect(found, name).toHaveLength(1);
  return found[0];
};
const channel = (xml: string): XmlNode => one(parseXml(xml), "channel");
const items = (xml: string): XmlNode[] => all(channel(xml), "item");
const text = (node: XmlNode): string => node.text;

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const RFC2822 = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

describe("buildJsonFeed11", () => {
  it("writes the JSON Feed 1.1 version", () => {
    expect(json([]).version).toBe("https://jsonfeed.org/version/1.1");
  });

  it("keeps the feed title", () => {
    expect(json([], { feedTitle: "Radarr Feed" }).title).toBe("Radarr Feed");
  });

  it("gives every item the required fields", () => {
    const doc = json([item("acme/kit", { description: "A toolkit" })]);
    expect(doc.items).toHaveLength(1);
    const entry = doc.items[0];
    expect(typeof entry.id).toBe("string");
    expect(entry.id.length).toBeGreaterThan(0);
    expect(entry.url).toBe("https://github.com/acme/kit");
    expect(entry.title.length).toBeGreaterThan(0);
    expect(entry.content_text.length).toBeGreaterThan(0);
  });

  it("gives every item a unique id", () => {
    const doc = json([item("acme/kit"), item("acme/other"), item("acme/third")]);
    const ids = doc.items.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("writes date_published as RFC 3339", () => {
    const doc = json([item("acme/kit", { publishedAt: "2026-12-01T00:00:00.000Z" })]);
    expect(doc.items[0].date_published).toMatch(RFC3339);
    expect(doc.items[0].date_published).toBe("2026-12-01T00:00:00.000Z");
  });

  it("leaves date_published out when the date is missing", () => {
    const doc = json([item("acme/kit")]);
    expect(doc.items[0].date_published).toBeUndefined();
  });

  it("leaves date_published out when the date is broken", () => {
    const doc = json([item("acme/kit", { publishedAt: "not-a-date" })]);
    expect(doc.items[0].date_published).toBeUndefined();
  });

  it("writes home_page_url when it is https", () => {
    expect(json([], { homePageUrl: "https://asterism.dev/feed" }).home_page_url).toBe(
      "https://asterism.dev/feed",
    );
  });

  it("omits home_page_url when it is not https", () => {
    expect(json([], { homePageUrl: "http://asterism.dev/feed" }).home_page_url).toBeUndefined();
  });

  it("omits home_page_url when it is a script", () => {
    expect(json([], { homePageUrl: "javascript:alert(1)" }).home_page_url).toBeUndefined();
  });

  it("writes feed_url when it is https", () => {
    expect(json([], { feedUrl: "https://asterism.dev/feed.json" }).feed_url).toBe(
      "https://asterism.dev/feed.json",
    );
  });

  it("omits feed_url when it is not https", () => {
    expect(json([], { feedUrl: "http://asterism.dev/feed.json" }).feed_url).toBeUndefined();
  });

  it("writes the language", () => {
    expect(json([], { language: "zh-TW" }).language).toBe("zh-TW");
  });

  it("omits a language that is not a tag", () => {
    expect(json([], { language: "not a language!" }).language).toBeUndefined();
  });

  it("leaves the author out by default", () => {
    expect(json([], { authorName: "Hao" }).authors).toBeUndefined();
  });

  it("writes the author when it is asked for", () => {
    expect(json([], { authorName: "Hao", includeAuthor: true }).authors).toEqual([{ name: "Hao" }]);
  });

  it("leaves the author out when there is no name", () => {
    expect(json([], { includeAuthor: true }).authors).toBeUndefined();
  });

  it("lists the topics as tags", () => {
    const doc = json([item("acme/kit", { topics: ["cli", "tools"] })]);
    expect(doc.items[0].tags).toEqual(["cli", "tools"]);
  });

  it("does not repeat a tag that differs only in case", () => {
    const doc = json([item("acme/kit", { topics: ["CLI", "cli", "Tools"] })]);
    expect(doc.items[0].tags).toEqual(["CLI", "Tools"]);
  });

  it("falls back to the full name when there is no title", () => {
    expect(json([item("acme/kit")]).items[0].title).toBe("acme/kit");
  });

  it("writes the description into content_text", () => {
    const doc = json([item("acme/kit", { description: "A toolkit for the terminal" })]);
    expect(doc.items[0].content_text).toContain("A toolkit for the terminal");
  });

  it("writes the reason a repository is trending", () => {
    const doc = json([item("acme/kit", { whyTrending: "Stars tripled this week" })]);
    expect(doc.items[0].content_text).toContain("Why trending: Stars tripled this week");
  });

  it("writes a short summary", () => {
    const doc = json([item("acme/kit", { description: "A toolkit for the terminal" })]);
    expect(doc.items[0].summary).toBe("A toolkit for the terminal");
  });

  it("never writes the private note", () => {
    const text = serializeJsonFeed11(
      [item("acme/kit", { personalNote: "PRIVATE-NOTE-MARKER" })],
      OPTIONS,
    );
    expect(text).not.toContain("PRIVATE-NOTE-MARKER");
  });

  it("never writes the private note of any item", () => {
    const doc = json([
      item("acme/kit", { personalNote: "PRIVATE-NOTE-MARKER" }),
      item("acme/other", { personalNote: "PRIVATE-NOTE-MARKER" }),
    ]);
    expect(JSON.stringify(doc)).not.toContain("PRIVATE-NOTE-MARKER");
  });

  it("masks a GitHub token", () => {
    const doc = json([item("acme/kit", { title: "Token " + GH_TOKEN })]);
    expect(doc.items[0].title).toContain(REDACTED);
    expect(doc.items[0].title).not.toContain(GH_TOKEN);
  });

  it("masks a fine-grained token", () => {
    const doc = json([item("acme/kit", { description: "Use " + PAT_TOKEN })]);
    expect(doc.items[0].content_text).not.toContain(PAT_TOKEN);
    expect(doc.items[0].content_text).toContain(REDACTED);
  });

  it("masks an OpenAI style key", () => {
    const doc = json([item("acme/kit", { description: "Key " + OPENAI_TOKEN })]);
    expect(doc.items[0].content_text).not.toContain(OPENAI_TOKEN);
    expect(doc.items[0].content_text).toContain(REDACTED);
  });

  it("masks a Google key", () => {
    const doc = json([item("acme/kit", { description: "Key " + GOOGLE_TOKEN })]);
    expect(doc.items[0].content_text).not.toContain(GOOGLE_TOKEN);
    expect(doc.items[0].content_text).toContain(REDACTED);
  });

  it("masks an AWS key", () => {
    const doc = json([item("acme/kit", { description: "Key " + AWS_TOKEN })]);
    expect(doc.items[0].content_text).not.toContain(AWS_TOKEN);
    expect(doc.items[0].content_text).toContain(REDACTED);
  });

  it("masks a bearer token", () => {
    const doc = json([item("acme/kit", { description: "Header " + BEARER_TOKEN })]);
    expect(doc.items[0].content_text).not.toContain(BEARER_TOKEN);
    expect(doc.items[0].content_text).toContain(REDACTED);
  });

  it("keeps a slug that only looks like a key", () => {
    const doc = json([item("acme/kit", { topics: ["sk-learn-extension-toolkit"] })]);
    expect(doc.items[0].tags).toEqual(["sk-learn-extension-toolkit"]);
  });

  it("falls back to the repository page for a javascript link", () => {
    const doc = json([item("acme/kit", { url: "javascript:alert(1)" })]);
    expect(doc.items[0].url).toBe("https://github.com/acme/kit");
  });

  it("falls back to the repository page for a data link", () => {
    const doc = json([item("acme/kit", { url: "data:text/html;base64,PHN2Zz4=" })]);
    expect(doc.items[0].url).toBe("https://github.com/acme/kit");
  });

  it("falls back to the repository page for a file link", () => {
    const doc = json([item("acme/kit", { url: "file:///etc/passwd" })]);
    expect(doc.items[0].url).toBe("https://github.com/acme/kit");
  });

  it("falls back to the repository page for a plain http link", () => {
    const doc = json([item("acme/kit", { url: "http://example.com/kit" })]);
    expect(doc.items[0].url).toBe("https://github.com/acme/kit");
  });

  it("falls back to the repository page for a link with credentials", () => {
    const doc = json([item("acme/kit", { url: "https://user:pass@example.com/kit" })]);
    expect(doc.items[0].url).toBe("https://github.com/acme/kit");
  });

  it("keeps an https link", () => {
    const doc = json([item("acme/kit", { url: "https://example.com/kit" })]);
    expect(doc.items[0].url).toBe("https://example.com/kit");
  });

  it("skips a name that is not a repository", () => {
    expect(json([item("not-a-repo")]).items).toHaveLength(0);
  });

  it("counts a duplicate without case once", () => {
    const doc = json([item("Acme/Kit"), item("acme/kit")]);
    expect(doc.items).toHaveLength(1);
  });

  it("sorts the newest first", () => {
    const doc = json([
      item("acme/old", { publishedAt: "2026-01-01T00:00:00.000Z" }),
      item("acme/new", { publishedAt: "2026-12-01T00:00:00.000Z" }),
      item("acme/mid", { publishedAt: "2026-06-01T00:00:00.000Z" }),
    ]);
    expect(doc.items.map((entry) => entry.title)).toEqual([
      "acme/new",
      "acme/mid",
      "acme/old",
    ]);
  });

  it("puts the entries without a date last, by name", () => {
    const doc = json([
      item("acme/beta"),
      item("acme/alpha"),
      item("acme/dated", { publishedAt: "2026-01-01T00:00:00.000Z" }),
    ]);
    expect(doc.items.map((entry) => entry.title)).toEqual([
      "acme/dated",
      "acme/alpha",
      "acme/beta",
    ]);
  });

  it("truncates to maxItems", () => {
    const many = Array.from({ length: 5 }, (_, index) =>
      item("acme/repo" + index, { publishedAt: "2026-01-0" + (index + 1) + "T00:00:00.000Z" }),
    );
    const doc = json(many, { maxItems: 2 });
    expect(doc.items).toHaveLength(2);
    expect(doc.items[0].title).toBe("acme/repo4");
  });

  it("keeps a hundred entries by default", () => {
    const many = Array.from({ length: 120 }, (_, index) => item("acme/repo" + index));
    expect(json(many).items).toHaveLength(100);
  });

  it("writes an empty feed for an empty list", () => {
    const doc = json([]);
    expect(doc.items).toEqual([]);
    expect(doc.version).toBe("https://jsonfeed.org/version/1.1");
  });

  it("is stable for the same input", () => {
    const items = [item("acme/kit"), item("acme/other")];
    expect(serializeJsonFeed11(items, OPTIONS)).toBe(serializeJsonFeed11(items, OPTIONS));
  });

  it("does not depend on the order of the input", () => {
    const a = item("acme/kit", { publishedAt: "2026-01-01T00:00:00.000Z" });
    const b = item("acme/other", { publishedAt: "2026-12-01T00:00:00.000Z" });
    expect(json([a, b]).items.map((entry) => entry.id)).toEqual(
      json([b, a]).items.map((entry) => entry.id),
    );
  });

  it("builds the same document it serializes", () => {
    const items = [item("acme/kit")];
    expect(JSON.parse(serializeJsonFeed11(items, OPTIONS))).toEqual(
      buildJsonFeed11(items, OPTIONS),
    );
  });
});

describe("serializeRss20", () => {
  it("writes the RSS 2.0 shell", () => {
    const root = parseXml(rss([]));
    expect(root.name).toBe("rss");
    expect(root.attrs.version).toBe("2.0");
    const head = channel(rss([]));
    expect(text(one(head, "title"))).toBe("Asterism Feed");
    expect(text(one(head, "description"))).toBe("Asterism Feed");
    expect(text(one(head, "link"))).toMatch(/^https:\/\//);
  });

  it("writes one item per repository", () => {
    expect(items(rss([item("acme/kit"), item("acme/other")]))).toHaveLength(2);
  });

  it("writes the title of the item", () => {
    const entry = items(rss([item("acme/kit", { title: "The Kit" })]))[0];
    expect(text(one(entry, "title"))).toBe("The Kit");
  });

  it("writes the link of the item", () => {
    const entry = items(rss([item("acme/kit")]))[0];
    expect(text(one(entry, "link"))).toBe("https://github.com/acme/kit");
  });

  it("writes a guid that is not a permalink", () => {
    const entry = items(rss([item("acme/kit")]))[0];
    const guid = one(entry, "guid");
    expect(guid.attrs.isPermaLink).toBe("false");
    expect(text(guid)).toBe("https://github.com/acme/kit");
  });

  it("writes pubDate in RFC 2822", () => {
    const entry = items(rss([item("acme/kit", { publishedAt: "2026-12-01T00:00:00.000Z" })]))[0];
    const pubDate = text(one(entry, "pubDate"));
    expect(pubDate).toMatch(RFC2822);
    expect(pubDate).toBe("Tue, 01 Dec 2026 00:00:00 GMT");
  });

  it("leaves pubDate out when the date is missing", () => {
    const entry = items(rss([item("acme/kit")]))[0];
    expect(all(entry, "pubDate")).toHaveLength(0);
  });

  it("escapes the XML special characters", () => {
    const raw = rss([item("acme/kit", { description: "A & B <b> \"x\" 'y'" })]);
    expect(raw).toContain("&amp;");
    expect(raw).toContain("&lt;b&gt;");
    expect(raw).toContain("&quot;x&quot;");
    expect(raw).toContain("&apos;y&apos;");
    const entry = items(raw)[0];
    expect(text(one(entry, "description"))).toBe("A & B <b> \"x\" 'y'");
  });

  it("removes the control characters XML forbids", () => {
    const raw = rss([
      item("acme/kit", { description: "a\u0000b\u0008c\u000Bd\u000Ce\u000Ef\u001Fg" }),
    ]);
    expect(raw).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(() => parseXml(raw)).not.toThrow();
  });

  it("neutralizes a script tag", () => {
    const raw = rss([item("acme/kit", { description: "<script>alert(1)</script>" })]);
    expect(raw).not.toContain("<script>");
    expect(raw).toContain("&lt;script&gt;");
  });

  it("neutralizes a closing CDATA marker", () => {
    const raw = rss([item("acme/kit", { description: "ends ]]> here" })]);
    expect(raw).not.toContain("]]>");
  });

  it("never writes the private note", () => {
    const raw = rss([item("acme/kit", { personalNote: "PRIVATE-NOTE-MARKER" })]);
    expect(raw).not.toContain("PRIVATE-NOTE-MARKER");
  });

  it("masks a token in the description", () => {
    const raw = rss([item("acme/kit", { description: "Key " + GH_TOKEN })]);
    expect(raw).not.toContain(GH_TOKEN);
    expect(raw).toContain(REDACTED);
  });

  it("masks a token in the title", () => {
    const raw = rss([item("acme/kit", { title: "Token " + AWS_TOKEN })]);
    expect(raw).not.toContain(AWS_TOKEN);
  });

  it("uses the repository page for a javascript link", () => {
    const entry = items(rss([item("acme/kit", { url: "javascript:alert(1)" })]))[0];
    expect(text(one(entry, "link"))).toBe("https://github.com/acme/kit");
  });

  it("uses the repository page for a data link", () => {
    const entry = items(rss([item("acme/kit", { url: "data:text/html,<b>" })]))[0];
    expect(text(one(entry, "link"))).toBe("https://github.com/acme/kit");
  });

  it("writes the categories", () => {
    const entry = items(rss([item("acme/kit", { topics: ["cli", "tools"] })]))[0];
    expect(all(entry, "category").map(text)).toEqual(["cli", "tools"]);
  });

  it("leaves the author out by default", () => {
    expect(all(channel(rss([], { authorName: "Hao" })), "managingEditor")).toHaveLength(0);
  });

  it("writes the author when it is asked for", () => {
    const head = channel(rss([], { authorName: "Hao", includeAuthor: true }));
    expect(text(one(head, "managingEditor"))).toBe("Hao");
  });

  it("writes lastBuildDate from generatedAt", () => {
    const head = channel(rss([]));
    expect(text(one(head, "lastBuildDate"))).toBe("Wed, 23 Dec 2026 10:00:00 GMT");
  });

  it("writes the feed link as an atom link", () => {
    const head = channel(rss([], { feedUrl: "https://asterism.dev/feed.xml" }));
    const link = one(head, "atom:link");
    expect(link.attrs.rel).toBe("self");
    expect(link.attrs.href).toBe("https://asterism.dev/feed.xml");
  });

  it("writes an empty channel for an empty list", () => {
    const raw = rss([]);
    expect(items(raw)).toHaveLength(0);
    expect(() => parseXml(raw)).not.toThrow();
  });

  it("parses as well-formed XML", () => {
    const raw = rss([
      item("acme/kit", { description: "A & B <b>", publishedAt: "2026-12-01T00:00:00.000Z" }),
      item("acme/other"),
    ]);
    expect(() => parseXml(raw)).not.toThrow();
  });

  it("sorts the items the same way as the JSON feed", () => {
    const raw = rss([
      item("acme/old", { publishedAt: "2026-01-01T00:00:00.000Z" }),
      item("acme/new", { publishedAt: "2026-12-01T00:00:00.000Z" }),
    ]);
    expect(items(raw).map((entry) => text(one(entry, "title")))).toEqual([
      "acme/new",
      "acme/old",
    ]);
  });
});
