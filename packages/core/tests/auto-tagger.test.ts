import { describe, expect, it } from "vitest";
import {
  AUTO_TAG_LLM_BATCH_SIZE,
  autoTagRepoHeuristic,
  autoTagReposBatchHeuristic,
  autoTagReposWithLlm,
  canonicalizeTag,
  RECOMMENDED_TAGS,
  type AutoTagProgress,
} from "../src/autoTagger.ts";
import { LlmClient, LlmClientError, type ChatCompletionResult, type ChatMessage } from "../src/llm.ts";
import type { HttpRequest } from "../src/ports.ts";
import type { Repo } from "../src/types.ts";

function repo(fullName: string, description = "", topics: string[] = [], language = ""): Repo {
  return {
    fullName,
    description,
    language,
    topics,
    stars: 100,
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

const tagsOf = (r: Repo, existingVocabulary?: string[]) => autoTagRepoHeuristic(r, { existingVocabulary }).tags;

describe("canonicalizeTag", () => {
  it.each([
    ["reactjs", "react"],
    ["React.js", "react"],
    ["llms", "llm"],
    ["large-language-models", "llm"],
    ["Large Language Model", "llm"],
    ["k8s", "kubernetes"],
    ["golang", "go"],
    ["AI Agents", "ai-agents"],
    ["ai_agent", "ai-agents"],
    ["#CLI", "cli"],
    ["command line", "cli"],
    ["selfhosted", "self-hosted"],
    ["databases", "database"],
    ["資料庫", "database"],
    ["C++", "c++"],
    ["cpp", "c++"],
    ["  Web   Scraping ", "web-scraping"],
    ["constructor", "constructor"],
  ])("maps %j to %j", (input, expected) => {
    expect(canonicalizeTag(input)).toBe(expected);
  });

  it("returns an empty string when nothing usable remains", () => {
    expect(canonicalizeTag("  ## ")).toBe("");
    expect(canonicalizeTag("🚀")).toBe("");
  });

  it("is idempotent and keeps every recommended tag unchanged and distinct", () => {
    expect(RECOMMENDED_TAGS.map((tag) => canonicalizeTag(tag))).toEqual([...RECOMMENDED_TAGS]);
    expect(new Set(RECOMMENDED_TAGS).size).toBe(RECOMMENDED_TAGS.length);
  });

  it("reuses the user's own spelling for equivalent tags", () => {
    expect(canonicalizeTag("large-language-models", ["LLMs"])).toBe("LLMs");
    expect(canonicalizeTag("ai-agent", ["AI Agents"])).toBe("AI Agents");
    expect(canonicalizeTag("database", ["資料庫"])).toBe("資料庫");
    expect(canonicalizeTag("web scrapers", ["Web-Scraper"])).toBe("Web-Scraper");
  });

  it("converges an already split vocabulary on one spelling, whatever the order", () => {
    for (const vocabulary of [["llms", "LLM"], ["LLM", "llms"]]) {
      expect(canonicalizeTag("llms", vocabulary)).toBe("LLM");
      expect(canonicalizeTag("llm", vocabulary)).toBe("LLM");
    }
  });

  it("does not merge look-alikes", () => {
    expect(canonicalizeTag("c", ["c++", "c#"])).toBe("c");
    expect(canonicalizeTag("java", ["javascript"])).toBe("java");
    expect(canonicalizeTag("react-native", ["react"])).toBe("react-native");
  });
});

describe("autoTagRepoHeuristic", () => {
  const cases: Array<[label: string, repo: Repo, expected: string[], forbidden?: string[]]> = [
    ["AI agent", repo("acme/pilot", "Autonomous coding agent that edits your repo", ["ai-agents", "llm"], "Python"), ["ai-agents", "llm"]],
    ["Rust CLI", repo("sharkdp/bat", "A cat(1) clone with wings.", ["cli", "command-line", "rust", "tool"], "Rust"), ["rust", "cli"]],
    ["database", repo("duckdb/duckdb", "DuckDB is an analytical in-process SQL database management system", ["sql", "olap"], "C++"), ["database"]],
    ["frontend UI kit", repo("acme/kit", "Accessible React component library built on Tailwind CSS", ["design-system"], "TypeScript"), ["ui-components", "react", "frontend"]],
    ["self-hosted", repo("immich/immich", "Self-hosted photo and video management solution", ["self-hosted", "docker"], "TypeScript"), ["self-hosted"], ["devops"]],
    ["local LLM", repo("ollama/ollama", "Get up and running with large language models locally.", ["llm", "gguf"], "Go"), ["local-llm"], ["llm"]],
    ["DevOps on Kubernetes", repo("argoproj/argo-cd", "Declarative Continuous Deployment for Kubernetes", ["gitops", "kubernetes"], "Go"), ["kubernetes", "devops"]],
    ["security", repo("acme/scan", "Fast vulnerability scanner for containers", ["appsec"], "Go"), ["security"]],
    ["graphics", repo("mrdoob/three.js", "JavaScript 3D Library.", ["webgl", "webgpu", "3d"], "JavaScript"), ["graphics"]],
    ["mobile, not React web", repo("acme/app-kit", "React Native starter for iOS and Android", [], "TypeScript"), ["mobile"], ["react"]],
    ["desktop", repo("tauri-apps/tauri", "Build smaller desktop applications with a web frontend.", ["desktop", "tauri"], "Rust"), ["desktop", "rust"]],
    ["testing", repo("microsoft/playwright", "Framework for Web Testing and Automation.", ["playwright", "e2e-testing"], "TypeScript"), ["testing"]],
    ["terminal", repo("acme/ghost", "A fast terminal emulator", [], "Zig"), ["terminal"]],
    ["local-first", repo("yjs/yjs", "Shared data types for building collaborative software", ["crdt", "offline-first"], "JavaScript"), ["local-first"]],
    ["systems", repo("acme/kern", "A tiny hobby operating system kernel", [], "C"), ["systems"]],
    ["devtools", repo("acme/lint", "An extremely fast linter and code formatter", [], "Rust"), ["devtools", "rust"]],
    ["awesome list", repo("sindresorhus/awesome", "Awesome lists about all kinds of topics", ["awesome"]), ["awesome-list"]],
    ["learning, not ML-by-word", repo("acme/ml-course", "Machine learning tutorial", [], "Jupyter Notebook"), ["machine-learning", "learning"]],
    ["Chinese description", repo("acme/zh", "一个开箱即用的自托管数据库管理平台", [], "Java"), ["self-hosted", "database"]],
  ];

  it.each(cases)("classifies %s", (_label, input, expected, forbidden = []) => {
    const { tags } = autoTagRepoHeuristic(input);
    expect(tags).toEqual(expect.arrayContaining(expected));
    for (const tag of forbidden) expect(tags).not.toContain(tag);
    expect(tags.length).toBeGreaterThanOrEqual(1);
    expect(tags.length).toBeLessThanOrEqual(4);
    expect(new Set(tags).size).toBe(tags.length);
  });

  it("never matches ai/go/rust/cli/react inside longer words", () => {
    const tricky = repo("google/email-client", "Google email client: trusted, reactive, maintained by Django clients", ["gmail", "mongoose"], "Java");
    expect(tagsOf(tricky, ["ai", "go"])).toEqual(["java"]);
  });

  it("does not read the English verb 'go' as the language, but accepts language and topics", () => {
    const vocabulary = ["go"];
    expect(tagsOf(repo("a/b", "Ready to go templates", [], "Ruby"), vocabulary)).toEqual(["ruby"]);
    expect(tagsOf(repo("a/b", "Ready to go templates", [], "Go"), vocabulary)).toEqual(["go"]);
    expect(tagsOf(repo("a/b", "", ["golang"], ""), vocabulary)).toEqual(["go"]);
  });

  it("matches 'ai' as a whole word for a user who has that tag", () => {
    expect(tagsOf(repo("a/b", "AI photo upscaler"), ["ai"])).toContain("ai");
  });

  it("needs AI context before calling an agent an AI agent", () => {
    expect(tagsOf(repo("a/b", "SSH agent forwarding helper", [], "C"))).not.toContain("ai-agents");
    expect(tagsOf(repo("a/b", "Agent runtime for any LLM", [], "Python"))).toContain("ai-agents");
  });

  it("ignores negated mentions and marketing adjectives", () => {
    const tags = tagsOf(repo("a/b", "High performance job queue without Redis", [], "Elixir"));
    expect(tags).not.toContain("database");
    expect(tags).not.toContain("performance");
  });

  it("matches the user's own tags, reusing their spelling", () => {
    const tags = tagsOf(repo("a/vault-sync", "Obsidian plugin backed by Postgres", ["typescript"], "TypeScript"), [
      "Obsidian",
      "Databases",
      "TS",
      "useful",
    ]);
    expect(tags).toEqual(expect.arrayContaining(["Obsidian", "Databases", "TS"]));
    expect(tags).not.toContain("database");
  });

  it("explains each tag with bounded confidence, best first", () => {
    const { matches, tags } = autoTagRepoHeuristic(repo("acme/pg-cli", "Command line client for Postgres", ["postgresql"], "Rust"));
    expect(matches.map((m) => m.tag)).toEqual(tags);
    const confidences = matches.map((m) => m.confidence);
    expect(confidences).toEqual([...confidences].sort((a, b) => b - a));
    for (const match of matches) {
      expect(match.confidence).toBeGreaterThan(0);
      expect(match.confidence).toBeLessThanOrEqual(1);
      expect(match.evidence.length).toBeGreaterThan(0);
    }
    expect(matches.find((m) => m.tag === "database")?.evidence).toContainEqual({ source: "topic", term: "postgresql", weight: 0.9 });
  });

  it("falls back to the language, then to no tags, and clamps maxTags", () => {
    const bare = autoTagRepoHeuristic(repo("a/b", "", [], "Python"));
    expect(bare.tags).toEqual(["python"]);
    expect(bare.matches[0]!.confidence).toBeLessThan(0.5);
    expect(tagsOf(repo("a/b"))).toEqual([]);

    const rich = repo("a/b", "", ["cli", "rust", "database", "security", "graphics", "testing"]);
    expect(autoTagRepoHeuristic(rich, { maxTags: 2 }).tags).toHaveLength(2);
    expect(autoTagRepoHeuristic(rich, { maxTags: 99 }).tags).toHaveLength(4);
    expect(autoTagRepoHeuristic(rich, { maxTags: 0 }).tags).toHaveLength(1);
  });
});

describe("autoTagReposBatchHeuristic", () => {
  it("returns tags, counts and an ordered distribution consistent with single tagging", () => {
    const repos = [
      repo("a/one", "", ["cli", "rust"]),
      repo("a/two", "", ["command-line"]),
      repo("A/Two", "", ["command-line"]),
      repo("a/empty"),
    ];
    const result = autoTagReposBatchHeuristic(repos);
    expect(result.tagsByRepo).toEqual({ "a/one": tagsOf(repos[0]!), "a/two": ["cli"], "a/empty": [] });
    expect(result.newlyTaggedCount).toBe(2);
    expect(Object.entries(result.tagDistribution)).toEqual([["cli", 2], ["rust", 1]]);
  });

  it("handles an empty library", () => {
    expect(autoTagReposBatchHeuristic([])).toEqual({ tagsByRepo: {}, newlyTaggedCount: 0, tagDistribution: {} });
  });

  it("tags 1,000 repos in under 200ms once warm", () => {
    const kinds: Array<[string, string[], string]> = [
      ["An open source self-hosted platform for running AI agents with any LLM provider, written in Rust and TypeScript", ["ai-agents", "llm", "self-hosted", "rust", "docker"], "Rust"],
      ["Beautiful accessible React components built with Tailwind CSS for modern web applications", ["react", "ui", "tailwindcss", "components"], "TypeScript"],
      ["A small and fast command line tool to explore SQLite and Postgres databases in your terminal", ["cli", "sqlite", "tui"], "Go"],
      ["Collection of notes and exercises about distributed systems and networking for beginners", ["learning", "distributed-systems"], "Python"],
    ];
    const repos = Array.from({ length: 1000 }, (_, i) => {
      const [description, topics, language] = kinds[i % kinds.length]!;
      return repo(`owner${i}/project-${i}`, `${description} (${i})`, [...topics, `topic-${i % 200}`], language);
    });
    // Best of several runs: measures the algorithm, not JIT warm-up or a busy CI host.
    let best = Infinity;
    for (let i = 0; i < 60 && best >= 200; i++) {
      const start = performance.now();
      const result = autoTagReposBatchHeuristic(repos, { existingVocabulary: ["LLM", "Obsidian", "go"] });
      best = Math.min(best, performance.now() - start);
      expect(result.newlyTaggedCount).toBe(1000);
    }
    expect(best).toBeLessThan(200);
  });
});

describe("autoTagReposWithLlm", () => {
  type Item = { id: number; name: string };
  type CompleteOpts = Parameters<LlmClient["complete"]>[0];

  const promptItems = (messages: ChatMessage[]): Item[] =>
    messages[1]!.content!.split("REPOS:\n")[1]!.split("\n").map((line) => JSON.parse(line) as Item);

  /** Answers through `handler`; returned strings are sent verbatim, tag lists become valid JSON. */
  function fakeLlm(handler: (items: Item[], call: number) => string | Record<number, string[]>) {
    const calls: CompleteOpts[] = [];
    return {
      calls,
      async complete(opts: CompleteOpts): Promise<ChatCompletionResult> {
        calls.push(opts);
        const answer = handler(promptItems(opts.messages), calls.length - 1);
        const content =
          typeof answer === "string"
            ? answer
            : JSON.stringify({ results: Object.entries(answer).map(([id, tags]) => ({ id: Number(id), tags })) });
        return { content, toolCalls: [], finishReason: "stop" };
      },
    };
  }

  const all = (items: Item[], tags: string[]) => Object.fromEntries(items.map((item) => [item.id, tags]));
  const library = (n: number) => Array.from({ length: n }, (_, i) => repo(`o/r${i}`, "SQLite browser", ["sqlite"], "Go"));

  it("packs at most 10 repos per request and reports progress", async () => {
    const llm = fakeLlm((items) => all(items, ["database"]));
    const progress: AutoTagProgress[] = [];
    const result = await autoTagReposWithLlm(library(23), llm, { batchSize: 50, onProgress: (p) => progress.push(p) });
    expect(AUTO_TAG_LLM_BATCH_SIZE).toBe(10);
    expect(llm.calls.map((c) => promptItems(c.messages).length)).toEqual([10, 10, 3]);
    expect(llm.calls.every((c) => c.responseFormatJson)).toBe(true);
    expect(progress.map((p) => [p.completed, p.total, p.batch, p.totalBatches, p.degraded])).toEqual([
      [10, 23, 1, 3, false],
      [20, 23, 2, 3, false],
      [23, 23, 3, 3, false],
    ]);
    expect(result).toMatchObject({ newlyTaggedCount: 23, llmTaggedCount: 23, heuristicTaggedCount: 0, failedBatches: 0, aborted: false });
    expect(result.tagDistribution).toEqual({ database: 23 });
  });

  it("offers the user's tags first and normalizes the answer onto them", async () => {
    const llm = fakeLlm(() => ({ 1: ["large-language-models", "LLM", "reactjs", "cli", "rust"] }));
    const result = await autoTagReposWithLlm(library(1), llm, { existingVocabulary: ["LLMs"] });
    const user = llm.calls[0]!.messages[1]!.content!;
    expect(user).toContain('EXISTING: ["LLMs"]');
    expect(user).toContain('"ai-agents"');
    expect(user).not.toMatch(/RECOMMENDED:.*"llm"/);
    expect(result.tagsByRepo["o/r0"]).toEqual(["LLMs", "react", "cli"]);
  });

  it("limits coined tags, drops generic ones, and reuses coined tags in later batches", async () => {
    const llm = fakeLlm((_items, call) =>
      call === 0
        ? { 1: ["tools", "web-scraper", "yet-another-tag", "a-very-long-tag-made-of-words"] }
        : { 1: ["Web Scrapers"] },
    );
    const result = await autoTagReposWithLlm(library(2), llm, { batchSize: 1 });
    expect(result.tagsByRepo).toEqual({ "o/r0": ["web-scraper"], "o/r1": ["web-scraper"] });
    expect(llm.calls[1]!.messages[1]!.content).toContain('EXISTING: ["web-scraper"]');
  });

  it("degrades only the failing batches to Tier-0 and keeps going", async () => {
    const llm = fakeLlm((items, call) => {
      if (call === 0) throw new LlmClientError("503", "network");
      if (call === 1) return "Sorry, I cannot do that.";
      if (call === 2) return '{"tags":[]}';
      return all(items, ["devtools"]);
    });
    const repos = library(8);
    const result = await autoTagReposWithLlm(repos, llm, { batchSize: 2 });
    const heuristic = autoTagReposBatchHeuristic(repos, { maxTags: 3 }).tagsByRepo;
    expect(llm.calls).toHaveLength(4);
    for (const r of repos.slice(0, 6)) expect(result.tagsByRepo[r.fullName]).toEqual(heuristic[r.fullName]);
    expect(result.tagsByRepo["o/r7"]).toEqual(["devtools"]);
    expect(result).toMatchObject({ newlyTaggedCount: 8, llmTaggedCount: 2, heuristicTaggedCount: 6, failedBatches: 3 });
  });

  it("fills in repos the model skipped or answered badly", async () => {
    const llm = fakeLlm(() => '<think>{"x"}</think>```json\n{"results":[{"id":"1","tags":["security"]},{"id":2,"tags":"cli"},{"id":99,"tags":["cli"]},null]}\n```');
    const result = await autoTagReposWithLlm(library(3), llm);
    expect(result.tagsByRepo).toEqual({ "o/r0": ["security"], "o/r1": ["database"], "o/r2": ["database"] });
    expect(result).toMatchObject({ llmTaggedCount: 1, heuristicTaggedCount: 2, failedBatches: 0 });
  });

  it("stops calling the model after an auth error but still tags everything", async () => {
    const llm = fakeLlm(() => {
      throw new LlmClientError("401", "auth");
    });
    const result = await autoTagReposWithLlm(library(30), llm);
    expect(llm.calls).toHaveLength(1);
    expect(result).toMatchObject({ newlyTaggedCount: 30, failedBatches: 3, aborted: false });
  });

  it("returns finished batches when aborted mid-run", async () => {
    const controller = new AbortController();
    const llm = fakeLlm((items, call) => {
      if (call === 1) {
        controller.abort();
        throw new LlmClientError("aborted", "aborted");
      }
      return all(items, ["database"]);
    });
    const result = await autoTagReposWithLlm(library(30), llm, { signal: controller.signal });
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[0]!.signal).toBe(controller.signal);
    expect(result.aborted).toBe(true);
    expect(Object.keys(result.tagsByRepo)).toHaveLength(10);
  });

  it("makes no request when already aborted or given no repos", async () => {
    const llm = fakeLlm(() => ({}));
    expect(await autoTagReposWithLlm(library(3), llm, { signal: AbortSignal.abort() })).toMatchObject({ aborted: true, tagsByRepo: {} });
    expect(await autoTagReposWithLlm([], llm)).toMatchObject({ aborted: false, newlyTaggedCount: 0 });
    expect(llm.calls).toHaveLength(0);
  });

  it("works end to end through the real LlmClient", async () => {
    const requests: HttpRequest[] = [];
    const llm = new LlmClient({
      http: {
        async request(req) {
          requests.push(req);
          const content = '{"results":[{"id":1,"tags":["database","desktop"]}]}';
          return { status: 200, headers: {}, text: JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }) };
        },
      },
      config: {
        providerPreset: "custom",
        protocol: "openai-chat",
        baseUrl: "https://llm.example/v1",
        model: "test-model",
        apiKeyEnv: "",
        maxTokens: 1024,
        tokenParam: "max_tokens",
        extraJson: "",
      },
      apiKey: "test-key",
    });
    const result = await autoTagReposWithLlm(library(1), llm);
    expect(requests).toHaveLength(1);
    expect(result.tagsByRepo["o/r0"]).toEqual(["database", "desktop"]);
  });
});
