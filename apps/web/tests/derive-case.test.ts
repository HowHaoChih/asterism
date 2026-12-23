import { describe, expect, it } from "vitest";
import type { AsterismState } from "@asterism/core";
import { analyzeState } from "./helpers/exploreSignals";

function stateWith(me: string, tastemakers: string[], events: Array<{ login: string; repo: string }>): AsterismState {
  return {
    config: {
      me,
      tastemakers: tastemakers.map((login) => ({ login, note: "", weight: 1 })),
    },
    events: events.map((ev) => ({
      login: ev.login,
      repo: ev.repo,
      starredAt: "2026-01-05T00:00:00Z",
      starsWhenSeen: 10,
    })),
    decisions: {},
    repos: {},
  } as unknown as AsterismState;
}

describe("analyzeState tastemaker login casing", () => {
  it("matches tastemaker events case-insensitively", () => {
    const state = stateWith(
      "Me",
      ["alice", "Bob"],
      [
        { login: "ALICE", repo: "a/one" },
        { login: "bob", repo: "b/two" },
      ],
    );

    const result = analyzeState(state);
    expect(result.tastemakerEvents.map((ev) => ev.repo).sort()).toEqual(["a/one", "b/two"]);
  });

  it("keeps the owner check case-insensitive and excludes owner stars from tastemaker events", () => {
    const state = stateWith("ME", ["alice"], [
      { login: "me", repo: "m/mine" },
      { login: "alice", repo: "a/one" },
    ]);

    const result = analyzeState(state);
    expect(Array.from(result.myRepos)).toEqual(["m/mine"]);
    expect(result.tastemakerEvents.map((ev) => ev.repo)).toEqual(["a/one"]);
  });

  it("does not treat a login that only differs in case as the owner", () => {
    const state = stateWith("me", ["alice"], [{ login: "ME", repo: "m/mine" }]);
    const result = analyzeState(state);
    expect(Array.from(result.myRepos)).toEqual(["m/mine"]);
    expect(result.tastemakerEvents).toHaveLength(0);
  });
});
