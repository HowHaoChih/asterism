import { describe, expect, it } from "vitest";
import type { Decision, Repo, StarEvent } from "@asterism/core";
import { computeTastemakerInsights, sortTastemakers } from "../src/views/people/insights";
import { sortLibrary } from "../src/views/library/sortStats";

const star = (login: string, repo: string): StarEvent => ({
  login,
  repo,
  starredAt: "2026-12-01T00:00:00Z",
  starsWhenSeen: null,
});

const decide = (
  repo: string,
  decision: Decision["decision"],
  extra: Partial<Decision> = {},
): Decision => ({ repo, decision, decidedAt: "2026-12-01T00:00:00Z", ...extra });

const byRepo = (list: Decision[]) => Object.fromEntries(list.map((d) => [d.repo, d]));

const repo = (fullName: string, extra: Partial<Repo> = {}): Repo => ({
  fullName,
  description: "",
  language: "",
  stars: 0,
  topics: [],
  createdAt: "2024-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  ...extra,
});

const people = [
  { login: "Ann", weight: 1 },
  { login: "bob", weight: 2 },
  { login: "cat", weight: 1 },
];

describe("tastemaker insights", () => {
  const insights = computeTastemakerInsights(
    people,
    [
      star("ann", "a/one"),
      star("Ann", "a/one"),
      star("Ann", "a/two"),
      star("Ann", "a/three"),
      star("bob", "A/One"),
      star("me", "a/two"),
      star("stranger", "a/three"),
    ],
    byRepo([decide("a/one", "keep"), decide("a/two", "keep"), decide("a/three", "skip")]),
  );

  it("counts unique signals, consensus among followed accounts only, and keep rate", () => {
    expect(insights.get("Ann")).toEqual({
      signals: 3,
      consensus: 1,
      kept: 2,
      skipped: 1,
      keepRate: 2 / 3,
    });
    expect(insights.get("bob")).toEqual({
      signals: 1,
      consensus: 1,
      kept: 1,
      skipped: 0,
      keepRate: 1,
    });
    expect(insights.get("cat")).toEqual({
      signals: 0,
      consensus: 0,
      kept: 0,
      skipped: 0,
      keepRate: null,
    });
    expect(insights.has("stranger")).toBe(false);
  });

  it("sorts by each key, keeping follow order on ties and undecided accounts last", () => {
    const order = (key: Parameters<typeof sortTastemakers>[2]) =>
      sortTastemakers(people, insights, key).map((p) => p.login);
    expect(order("weight")).toEqual(["bob", "Ann", "cat"]);
    expect(order("signals")).toEqual(["Ann", "bob", "cat"]);
    expect(order("kept")).toEqual(["Ann", "bob", "cat"]);
    expect(order("keepRate")).toEqual(["bob", "Ann", "cat"]);
    expect(people.map((p) => p.login)).toEqual(["Ann", "bob", "cat"]);
  });
});

describe("library sorting", () => {
  const saved = [
    decide("z/old", "keep", { decidedAt: "2026-01-01T00:00:00Z", note: "  ", tags: ["cli"] }),
    decide("B/new", "keep", { decidedAt: "2026-12-10T00:00:00Z", note: "read later" }),
    decide("a/mid", "keep", { decidedAt: "2026-06-01T00:00:00Z", tags: [] }),
    decide("m/unknown", "keep", { decidedAt: "2026-03-01T00:00:00Z" }),
  ];
  const repos: Record<string, Repo> = {
    "z/old": repo("z/old", { stars: 500, language: "Rust", archived: true }),
    "B/new": repo("B/new", { stars: 10, language: "Go", pushedAt: "2024-01-01T00:00:00Z" }),
    "a/mid": repo("a/mid", { stars: 90, language: "Rust", pushedAt: "2026-12-20T00:00:00Z" }),
  };
  const names = (key: Parameters<typeof sortLibrary>[2]) =>
    sortLibrary(saved, repos, key).map((d) => d.repo);

  it("sorts by saved date, stars, last push, and name without mutating the input", () => {
    expect(names("recent")).toEqual(["B/new", "a/mid", "m/unknown", "z/old"]);
    expect(names("stars")).toEqual(["z/old", "a/mid", "B/new", "m/unknown"]);
    expect(names("pushed")).toEqual(["a/mid", "z/old", "B/new", "m/unknown"]);
    expect(names("name")).toEqual(["a/mid", "B/new", "m/unknown", "z/old"]);
    expect(saved[0].repo).toBe("z/old");
  });
});
