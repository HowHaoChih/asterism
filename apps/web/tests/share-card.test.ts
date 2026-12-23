import { beforeAll, describe, expect, it } from "vitest";
import type { Repo, TriageBrief } from "@asterism/core";
import { ensureLocaleLoaded } from "../src/i18n";
import { formatRepoShareMarkdown } from "../src/views/explore/shareCard";

const repo: Repo = {
  fullName: "acme/widget",
  description: "A widget\nwith a  wrapped description",
  language: "Rust",
  stars: 1234,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-01-02T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/widget",
};

const brief = {
  oneLiner: "Brief one-liner",
  highlights: ["Zero-config caching", "Second"],
} as TriageBrief;

beforeAll(() => ensureLocaleLoaded("en"));

describe("formatRepoShareMarkdown", () => {
  it("includes the link, stars, language, core point and attribution", () => {
    const out = formatRepoShareMarkdown({
      repo,
      starredBy: [{ login: "ada" }, { login: "linus" }, { login: "ada" }],
      brief,
      locale: "en",
    });
    expect(out.split("\n")[0]).toMatch(
      /^\*\*\[acme\/widget\]\(https:\/\/github\.com\/acme\/widget\)\*\* · ★ .+ · Rust$/,
    );
    expect(out).toContain("Brief one-liner");
    expect(out).toContain("- Zero-config caching");
    expect(out).not.toContain("Second");
    expect(out.endsWith("via @ada, @linus")).toBe(true);
  });

  it("prefers the summary and falls back to a single-line description", () => {
    const withSummary = formatRepoShareMarkdown({
      repo,
      starredBy: [],
      summary: "Summary wins",
      brief,
      locale: "en",
    });
    expect(withSummary).toContain("Summary wins");
    expect(withSummary).not.toContain("Brief one-liner");

    const bare = formatRepoShareMarkdown({ repo, starredBy: [], locale: "en" });
    expect(bare).toContain("A widget with a wrapped description");
    expect(bare).not.toContain("via ");
  });

  it("omits missing parts without leaving empty separators", () => {
    const out = formatRepoShareMarkdown({
      repo: { ...repo, language: null as unknown as string, description: "" },
      starredBy: [],
      locale: "en",
    });
    expect(out).not.toContain("\n");
    expect(out.endsWith("·")).toBe(false);
  });
});
