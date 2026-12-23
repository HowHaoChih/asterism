import { describe, expect, it } from "vitest";
import {
  buildHeuristicBrief,
  computeStarVelocity,
  createTriageTools,
  excerptReadme,
  inferRepoKind,
  runBoundedAgent,
  runDeepTriageAgent,
  runTasteReflectionAgent,
} from "../src/agent/index.ts";
import { GitHubClient } from "../src/github.ts";
import { LlmClient } from "../src/llm.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { LlmConfig, Repo } from "../src/types.ts";
import { registerEditorialEvalSuite } from "./editorialEvalSuite.ts";

class MockHttpPort implements HttpPort {
  private handler: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>;
  calls: HttpRequest[] = [];

  constructor(handler: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
    this.handler = handler;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.handler(req);
  }
}

const TEST_LLM_CFG: LlmConfig = {
  providerPreset: "openai",
  protocol: "openai-chat",
  baseUrl: "https://mock.llm.local/v1",
  model: "eval-model",
  maxTokens: 512,
  tokenParam: "max_tokens",
  extraJson: "",
};

const SAMPLE_REPO: Repo = {
  fullName: "acme/tiny-sqlite-agent",
  description: "Lightweight local agent runtime on SQLite",
  language: "TypeScript",
  stars: 340,
  topics: ["ai-agents", "sqlite", "local-first"],
  createdAt: "2026-06-01T00:00:00Z",
  pushedAt: "2026-12-15T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/tiny-sqlite-agent",
};

const USER_LIBRARY: Repo[] = [
  {
    fullName: "other/heavy-agent-suite",
    description: "Distributed AI agents platform with Docker and Redis",
    language: "Python",
    stars: 4200,
    topics: ["ai-agents", "orchestration"],
    createdAt: "2025-02-01T00:00:00Z",
    pushedAt: "2026-11-01T00:00:00Z",
    archived: false,
    htmlUrl: "https://github.com/other/heavy-agent-suite",
  },
];

describe("Offline Agent Eval Harness", () => {
  it("gathers grounded tool evidence and synthesizes valid structured TriageBrief", async () => {
    let llmTurn = 0;
    const http = new MockHttpPort((req) => {
      if (req.url.includes("api.github.com/repos/acme/tiny-sqlite-agent/readme")) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            encoding: "base64",
            content: btoa("# tiny-sqlite-agent\nZero-dependency local agent using SQLite."),
          }),
        };
      }
      if (req.url.includes("mock.llm.local")) {
        llmTurn++;
        if (llmTurn === 1) {
          return {
            status: 200,
            headers: {},
            text: JSON.stringify({
              choices: [
                {
                  finish_reason: "tool_calls",
                  message: {
                    content: null,
                    tool_calls: [
                      { id: "c1", type: "function", function: { name: "read_readme", arguments: "{}" } },
                      {
                        id: "c2",
                        type: "function",
                        function: { name: "search_user_library", arguments: JSON.stringify({ keywords: ["ai-agents"] }) },
                      },
                    ],
                  },
                },
              ],
            }),
          };
        }
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    oneLiner: "基於 SQLite 的零依賴本機 Agent 執行引擎。",
                    verdict: "strong_fit",
                    highlights: [
                      "README 明確主打零依賴與本機 SQLite 儲存，符合輕量需求。",
                      "相較大型分散式方案更容易嵌入本機工作流。",
                    ],
                    libraryComparison: "與你收藏的 other/heavy-agent-suite 同屬 Agent 引擎，但移除了 Docker/Redis 重量級依賴。",
                    healthSignal: "近三日內仍有維護紀錄，狀態健康。",
                  }),
                },
              },
            ],
          }),
        };
      }
      return { status: 404, headers: {}, text: "{}" };
    });

    const llm = new LlmClient({ http, config: TEST_LLM_CFG, apiKey: "eval-key" });
    const github = new GitHubClient({ http });

    const brief = await runDeepTriageAgent({
      repo: SAMPLE_REPO,
      starredBy: [{ login: "antfu", starredAt: "2026-12-16T00:00:00Z" }],
      userLibraryRepos: USER_LIBRARY,
      language: "zh-TW",
      llm,
      github,
    });

    expect(brief.mode).toBe("agent");
    expect(brief.verdict).toBe("strong_fit");
    expect(brief.stats?.toolCalls).toBe(2);
    expect(brief.stats?.truncatedByBudget).toBe(false);
    expect(brief.evidence.some((e) => e.source === "readme")).toBe(true);
    expect(brief.evidence.some((e) => e.source === "library")).toBe(true);
    expect(brief.libraryComparison).toContain("heavy-agent-suite");
  });

  it("enforces strict maxToolCalls budget and forces grounded synthesis instead of looping", async () => {
    let turns = 0;
    const http = new MockHttpPort(() => {
      turns++;
      if (turns <= 3) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    { id: `t${turns}a`, type: "function", function: { name: "echo_tool", arguments: "{}" } },
                    { id: `t${turns}b`, type: "function", function: { name: "echo_tool", arguments: "{}" } },
                  ],
                },
              },
            ],
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: '{"ok":true}' } }],
        }),
      };
    });

    const llm = new LlmClient({ http, config: TEST_LLM_CFG, apiKey: "eval-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "test",
      userPrompt: "test",
      budget: { maxSteps: 4, maxToolCalls: 2, timeoutMs: 10_000 },
      tools: [
        {
          name: "echo_tool",
          description: "echo",
          parameters: { type: "object", properties: {} },
          async execute() {
            return { summary: "ok", data: { ok: true } };
          },
        },
      ],
    });

    expect(run.toolCalls).toBe(2);
    expect(run.truncatedByBudget).toBe(true);
    expect(run.trace.some((s) => s.status === "skipped")).toBe(true);
    expect(run.finalText).toBe('{"ok":true}');
  });

  it("degrades gracefully to deterministic heuristic brief when LLM returns malformed output", async () => {
    const http = new MockHttpPort(() => ({
      status: 200,
      headers: {},
      text: JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: "NOT VALID JSON AT ALL" } }],
      }),
    }));
    const llm = new LlmClient({ http, config: TEST_LLM_CFG, apiKey: "eval-key" });
    const brief = await runDeepTriageAgent({
      repo: SAMPLE_REPO,
      starredBy: [{ login: "wong2", starredAt: "2026-12-16T00:00:00Z" }],
      userLibraryRepos: USER_LIBRARY,
      language: "zh-TW",
      llm,
    });

    expect(brief.mode).toBe("heuristic");
    expect(brief.highlights.length).toBeGreaterThan(0);
    expect(brief.evidence.length).toBeGreaterThan(0);
  });

  it("preserves manual user preferences when Taste Reflection Agent updates TasteMemory", async () => {
    const memory = await runTasteReflectionAgent({
      myRepoNames: [USER_LIBRARY[0].fullName],
      repos: { [USER_LIBRARY[0].fullName]: USER_LIBRARY[0] },
      decisions: {},
      language: "zh-TW",
      existing: {
        summary: "old",
        updatedAt: "2026-12-01T00:00:00Z",
        source: "manual",
        preferences: [
          { id: "m1", label: "手動保留規則", kind: "prefer", keywords: ["rust"], enabled: true, origin: "manual" },
        ],
      },
    });

    expect(memory.preferences.some((p) => p.id === "m1" && p.origin === "manual")).toBe(true);
    expect(memory.preferences.length).toBeGreaterThan(1);
  });
});

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

/** A three-day-old license-only protest repository with a viral star curve. */
const viralLicenseRepo = (): Repo => ({
  fullName: "the-shop/mitnc",
  description: "MIT license that excludes a model vendor from using the code",
  language: "",
  stars: 20_300,
  topics: ["license"],
  createdAt: daysAgo(3),
  pushedAt: daysAgo(3),
  archived: false,
  htmlUrl: "https://github.com/the-shop/mitnc",
});

const README_TEXT = [
  "# MITNC",
  "An MIT variant written after a model vendor restricted users from training AI with its output.",
  "## Why",
  "If a vendor limits what we may do with their output, our open source can limit them too.",
].join("\n");

const json = (body: unknown, status = 200): HttpResponse => ({
  status,
  headers: {},
  text: JSON.stringify(body),
});

function viralHttp(hn: () => HttpResponse | Promise<HttpResponse>, finalBrief: Record<string, unknown>) {
  let llmTurn = 0;
  const toolPayloads: string[] = [];
  const port = new MockHttpPort((req) => {
    if (req.url.includes("hn.algolia.com")) return hn();
    if (req.url.includes("/issues?")) {
      return json([
        {
          title: "Is this license even enforceable?",
          body: "Field-of-use restrictions break the **open source definition**. ".repeat(10),
          comments: 214,
          reactions: { total_count: 88 },
        },
      ]);
    }
    if (req.url.endsWith("/readme")) {
      return json({ encoding: "base64", content: btoa(README_TEXT) });
    }
    if (req.url.endsWith("/contents")) {
      return json([
        { name: "LICENSE", type: "file" },
        { name: "README.md", type: "file" },
      ]);
    }
    if (req.url.includes("mock.llm.local")) {
      llmTurn++;
      if (llmTurn === 1) {
        const call = (name: string) => ({ id: name, type: "function", function: { name, arguments: "{}" } });
        return json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: [call("check_community_buzz"), call("read_readme"), call("inspect_manifest")],
              },
            },
          ],
        });
      }
      const messages = (JSON.parse(req.body ?? "{}") as { messages: Array<{ role: string; content: string }> })
        .messages;
      toolPayloads.push(...messages.filter((m) => m.role === "tool").map((m) => m.content));
      return json({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(finalBrief) } }],
      });
    }
    return json({}, 404);
  });
  return { port, toolPayloads };
}

async function runViral(port: MockHttpPort) {
  return runDeepTriageAgent({
    repo: viralLicenseRepo(),
    starredBy: [{ login: "antfu", starredAt: daysAgo(1) }],
    userLibraryRepos: [],
    language: "en",
    llm: new LlmClient({ http: port, config: TEST_LLM_CFG, apiKey: "eval-key" }),
    github: new GitHubClient({ http: port, token: "secret-gh-token" }),
  });
}

const HN_STORY = {
  title: "A license that bans one AI vendor",
  url: "https://github.com/the-shop/mitnc",
  points: 912,
  num_comments: 640,
};

describe("Deep Triage: why-trending and repo kinds", () => {
  const finalBrief = {
    repoKind: "manifesto-or-license",
    oneLiner: "A protest license against training restrictions.",
    whyTrending: "A vendor restricted training on its output, and developers answered with a license excluding it.",
    communityBuzz: ["HN debates enforceability", "Is it still open source?"],
    verdict: "caution",
    highlights: ["Protest against a vendor's training restriction."],
    libraryComparison: null,
    healthSignal: "A license text; judge it by content and impact.",
  };

  it("integrates community buzz and never flags a viral license repo for maintenance", async () => {
    const { port, toolPayloads } = viralHttp(
      () => json({ hits: [HN_STORY, { title: "low score", points: 3, num_comments: 0 }] }),
      finalBrief,
    );
    const brief = await runViral(port);

    expect(brief.mode).toBe("agent");
    expect(brief.repoKind).toBe("manifesto-or-license");
    expect(brief.verdict).toBe("worth_checking");
    expect(brief.whyTrending).toBe(finalBrief.whyTrending);
    expect(brief.communityBuzz).toEqual(finalBrief.communityBuzz);
    expect(brief.trace?.find((t) => t.action === "check_community_buzz")?.status).toBe("ok");

    const buzz = JSON.parse(toolPayloads.find((p) => p.includes("hotIssues"))!);
    expect(buzz.velocity).toMatchObject({ ageDays: 3, starsPerDay: 6767, level: "viral" });
    expect(buzz.hotIssues[0]).toMatchObject({ comments: 214, reactions: 88 });
    expect(buzz.hotIssues[0].excerpt.length).toBeLessThanOrEqual(160);
    expect(buzz.hackerNews).toEqual([
      { title: HN_STORY.title, points: 912, comments: 640, linksToRepo: true },
    ]);
    expect(toolPayloads.some((p) => p.includes('"contentOnly":true'))).toBe(true);

    const hnRequest = port.calls.find((c) => c.url.includes("hn.algolia.com"))!;
    expect(hnRequest.timeoutMs).toBe(3_000);
    expect(JSON.stringify(hnRequest)).not.toContain("secret-gh-token");
  });

  it("keeps GitHub issues and velocity when Hacker News fails", async () => {
    const { port, toolPayloads } = viralHttp(
      () => {
        throw new Error("HN timeout");
      },
      { ...finalBrief, communityBuzz: undefined, whyTrending: "" },
    );
    const brief = await runViral(port);

    expect(brief.mode).toBe("agent");
    const buzz = JSON.parse(toolPayloads.find((p) => p.includes("hotIssues"))!);
    expect(buzz.hackerNews).toEqual([]);
    expect(buzz.hotIssues).toHaveLength(1);
    expect(buzz.velocity.starsPerDay).toBe(6767);
    // Missing model fields fall back to observed signals.
    expect(brief.communityBuzz?.[0]).toContain("Is this license even enforceable?");
    expect(brief.whyTrending).toContain("6,767");
  });

  it("abandons a hanging Hacker News request within the tool's own budget", async () => {
    const port = new MockHttpPort((req) =>
      req.url.includes("hn.algolia.com")
        ? new Promise<HttpResponse>(() => {})
        : json([{ title: "Still here", comments: 2 }]),
    );
    const tool = createTriageTools({
      repo: viralLicenseRepo(),
      github: new GitHubClient({ http: port }),
      userLibraryRepos: [],
      collectedEvidence: [],
    }).find((t) => t.name === "check_community_buzz")!;

    const result = await tool.execute({}, { remainingMs: 500, step: 1 });
    const data = result.data as { hotIssues: unknown[]; hackerNews: unknown[] };
    expect(data.hackerNews).toEqual([]);
    expect(data.hotIssues).toHaveLength(1);
  });

  it("classifies a viral non-software repo in the heuristic brief without a maintenance warning", () => {
    const repo = { ...viralLicenseRepo(), pushedAt: daysAgo(400) };
    const brief = buildHeuristicBrief({ repo, starredBy: [], userLibraryRepos: [], language: "en" });

    expect(brief.repoKind).toBe("manifesto-or-license");
    expect(brief.verdict).toBe("worth_checking");
    expect(brief.healthSignal).toContain("content and community impact");
    expect(brief.whyTrending).toContain("20,300★ in 3 day(s)");
    expect(brief.whyTrending).toContain(repo.description);
    expect(brief.highlights[0]).toBe(brief.whyTrending);
  });

  it("does not mistake code projects for manifestos and keeps their staleness warning", () => {
    const checker: Repo = {
      ...SAMPLE_REPO,
      fullName: "acme/license-checker",
      description: "Check dependency licenses",
      pushedAt: daysAgo(400),
    };
    expect(inferRepoKind(checker)).toBe("software");
    expect(inferRepoKind({ ...checker, description: "A fast template engine" })).toBe("software");
    expect(
      buildHeuristicBrief({ repo: checker, starredBy: [], userLibraryRepos: [] }).verdict,
    ).toBe("caution");
    expect(computeStarVelocity({ ...checker, createdAt: "" }).level).toBe("unknown");
  });

  it("keeps the motivation section of a long README", () => {
    const long = `# Tool\n${"filler words here. ".repeat(600)}\n## Motivation\nThe vendor changed its terms.\n## Install\nrun it`;
    const excerpt = excerptReadme(long);
    expect(excerpt).toContain("The vendor changed its terms.");
    expect(excerpt.length).toBeLessThanOrEqual(5000);
  });
});

registerEditorialEvalSuite();
