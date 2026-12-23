import { describe, expect, it } from "vitest";
import {
  buildHeuristicTasteMemory,
  MIN_SKIP_DECISIONS,
  MIN_SKIP_RATE,
  runTasteReflectionAgent,
} from "../src/agent/reflection.ts";
import { autoTagReposWithLlm } from "../src/autoTagger.ts";
import { LlmClient } from "../src/llm.ts";
import type { Decision, Repo } from "../src/types.ts";
import { synthesizeWeeklyBriefWithLlm } from "../src/weeklyBrief.ts";

function repo(fullName: string, topics: string[]): Repo {
  return {
    fullName,
    description: "desc",
    language: "TypeScript",
    stars: 100,
    topics,
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function decision(name: string, kind: "keep" | "skip"): Decision {
  return { repo: name, decision: kind, decidedAt: "2026-12-01T00:00:00Z" };
}

describe("output limit", () => {
  // Saved settings may still hold 1024 or less, which reasoning models use up before answering.
  it.each([
    [600, 4096],
    [1024, 4096],
    [8192, 8192],
  ])("gives every feature room for reasoning with a saved limit of %i", async (saved, expected) => {
    const limits: number[] = [];
    const llm = new LlmClient({
      apiKey: "k",
      config: {
        providerPreset: "custom",
        protocol: "openai-chat",
        baseUrl: "https://mock.llm.local/v1",
        model: "reasoner-1",
        maxTokens: saved,
        tokenParam: "max_tokens",
        extraJson: "",
      },
      http: {
        request: async (req) => {
          limits.push(JSON.parse(req.body!).max_tokens);
          return { status: 200, headers: {}, text: '{"choices":[{"message":{"content":"{}"}}]}' };
        },
      },
    });
    const repos = { "acme/tool": repo("acme/tool", ["cli"]) };
    await runTasteReflectionAgent({ myRepoNames: ["acme/tool"], repos, decisions: {}, language: "en", llm });
    await autoTagReposWithLlm(Object.values(repos), llm);
    await synthesizeWeeklyBriefWithLlm(
      {
        events: [{ login: "alice", repo: "acme/tool", starredAt: "2026-12-21T00:00:00Z", starsWhenSeen: null }],
        repos,
        now: new Date("2026-12-22T00:00:00Z"),
      },
      llm,
    );
    expect(limits).toEqual([expected, expected, expected]);
    await llm.testConnection();
    expect(limits[3]).toBe(4096);
  });
});

describe("Taste Reflection quality rules", () => {
  it("no longer generates language-based (auto-lang) preferences", () => {
    const repos = {
      "acme/ts-tool": repo("acme/ts-tool", ["cli", "local-first"]),
      "acme/py-tool": repo("acme/py-tool", ["agents"]),
    };
    const memory = buildHeuristicTasteMemory({
      myRepoNames: ["acme/ts-tool", "acme/py-tool"],
      repos,
      decisions: {},
      language: "zh-TW",
    });

    expect(memory.preferences.some((p) => p.id.startsWith("auto-lang"))).toBe(false);
    expect(memory.preferences.some((p) => p.id.startsWith("auto-topic"))).toBe(true);
  });

  it("does not derive an avoid rule when the skip rate is too low", () => {
    const repos: Record<string, Repo> = {};
    const decisions: Record<string, Decision> = {};
    for (let i = 0; i < 8; i++) {
      const name = `acme/keep-${i}`;
      repos[name] = repo(name, ["cli"]);
      decisions[name] = decision(name, "keep");
    }
    for (let i = 0; i < 2; i++) {
      const name = `acme/skip-${i}`;
      repos[name] = repo(name, ["docker"]);
      decisions[name] = decision(name, "skip");
    }

    const memory = buildHeuristicTasteMemory({
      myRepoNames: Object.keys(repos),
      repos,
      decisions,
      language: "en",
    });

    expect(memory.preferences.some((p) => p.kind === "avoid")).toBe(false);
    expect(MIN_SKIP_RATE).toBeGreaterThan(0);
    expect(MIN_SKIP_DECISIONS).toBeGreaterThan(0);
  });

  it("derives an avoid rule when skips dominate the decisions", () => {
    const repos: Record<string, Repo> = {};
    const decisions: Record<string, Decision> = {};
    const kept = "acme/keep-0";
    repos[kept] = repo(kept, ["cli"]);
    decisions[kept] = decision(kept, "keep");
    for (let i = 0; i < 3; i++) {
      const name = `acme/skip-${i}`;
      repos[name] = repo(name, ["docker", "devops"]);
      decisions[name] = decision(name, "skip");
    }

    const memory = buildHeuristicTasteMemory({
      myRepoNames: Object.keys(repos),
      repos,
      decisions,
      language: "en",
    });

    const avoid = memory.preferences.find((p) => p.kind === "avoid");
    expect(avoid).toBeDefined();
    expect(avoid!.keywords).toContain("docker");
  });
});