import { describe, expect, it } from "vitest";
import { MAX_SHARE_LENGTH, normalizeSharePayload } from "../src/shareIngress";
describe("share ingress", () => {
  it("keeps repository URLs", () => expect(normalizeSharePayload({ url: "https://github.com/a/b" })).toBe("https://github.com/a/b"));
  it("combines article title and URL", () => expect(normalizeSharePayload({ title: "Article", url: "https://example.org/a" })).toBe("Article\nhttps://example.org/a"));
  it("keeps mixed notes and SSH", () => expect(normalizeSharePayload({ text: "Notes\ngit@github.com:a/b.git\na/b" })).toContain("git@github.com:a/b.git"));
  it("deduplicates URLs", () => expect(normalizeSharePayload({ text: "https://example.org/a", url: "https://example.org/a" })).toBe("https://example.org/a"));
  it("limits input", () => expect(normalizeSharePayload({ text: "a".repeat(MAX_SHARE_LENGTH + 9) })).toHaveLength(MAX_SHARE_LENGTH));
  it("rejects unsafe schemes and controls", () => expect(normalizeSharePayload({ text: "ok\u0000 javascript:alert(1) data:text/html,x file:///x" })).toBe("ok"));
  it("ignores empty input", () => expect(normalizeSharePayload({})).toBe(""));
});
