import { describe, expect, it } from "vitest";
import { buildHeuristicBrief } from "../src/agent/triage.ts";
import type { Repo } from "../src/types.ts";

const blank: Repo = {
  fullName: "acme/rocket",
  description: "",
  language: "",
  stars: 0,
  topics: [],
  createdAt: "",
  pushedAt: "",
  archived: false,
  htmlUrl: "https://github.com/acme/rocket",
};
const build = (repo: Repo) =>
  buildHeuristicBrief({ repo, starredBy: [], userLibraryRepos: [], language: "en" });

describe("local brief of a repository without metadata", () => {
  it("does not present an unknown star count as zero stars", () => {
    const brief = build(blank);
    expect(brief.highlights).toEqual([]);
    expect(brief.evidence.some((item) => item.source === "stars")).toBe(false);
  });

  it("still reports a fetched repository that really has no stars", () => {
    const brief = build({ ...blank, createdAt: "2020-01-01T00:00:00Z", pushedAt: "2020-01-02T00:00:00Z" });
    expect(brief.highlights.join()).toContain("0★");
    expect(brief.evidence.some((item) => item.source === "stars")).toBe(true);
  });
});
