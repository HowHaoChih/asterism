import { describe, expect, it } from "vitest";
import type { Repo } from "@asterism/core";
import { buildTasteConstellation } from "./tasteConstellationLayout";

const repos: Record<string, Repo> = {
  "one/a": { fullName: "one/a", description: "", language: "TypeScript", stars: 10, topics: ["ai", "tools"], createdAt: "", pushedAt: "", archived: false, htmlUrl: "" },
  "two/b": { fullName: "two/b", description: "", language: "Rust", stars: 20, topics: ["ai"], createdAt: "", pushedAt: "", archived: false, htmlUrl: "" },
};
const input = {
  languages: [{ label: "TypeScript", count: 1, ratio: 0.5 }, { label: "Rust", count: 1, ratio: 0.5 }],
  topics: [{ label: "ai", count: 2, ratio: 1 }, { label: "tools", count: 1, ratio: 0.5 }],
  tastemakers: [{ login: "curator", note: "", weight: 2 }],
  events: [{ login: "curator", repo: "one/a", starredAt: "2026-12-25T00:00:00Z", starsWhenSeen: 10 }],
  repos,
  now: Date.parse("2026-12-26T00:00:00Z"),
};

describe("buildTasteConstellation", () => {
  it("returns the same positions and links for the same profile", () => {
    expect(buildTasteConstellation(input)).toEqual(buildTasteConstellation(input));
  });

  it("includes weighted languages, topics, curator signals, and recent heat", () => {
    const graph = buildTasteConstellation(input);
    expect(graph.nodes.map(({ kind }) => kind)).toEqual(expect.arrayContaining(["language", "topic", "curator"]));
    expect(graph.nodes.find(({ id }) => id === "topic:ai")?.heat).toBe(0.5);
    expect(graph.nodes.find(({ id }) => id === "topic:ai")?.related).toEqual(["one/a"]);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it("does not draw future activity and returns an accessible empty graph", () => {
    const empty = buildTasteConstellation({ ...input, languages: [], topics: [], tastemakers: [], events: [] });
    expect(empty).toEqual({ nodes: [], edges: [], total: 0 });
    const future = buildTasteConstellation({ ...input, events: [{ ...input.events[0], starredAt: "2027-01-01T00:00:00Z" }] });
    expect(future.nodes.find(({ id }) => id === "topic:ai")?.heat).toBe(0);
  });
});
