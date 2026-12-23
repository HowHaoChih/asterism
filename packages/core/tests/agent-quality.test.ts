import { describe, expect, it } from "vitest";
import { runBoundedAgent } from "../src/agent/runtime.ts";
import { createTriageTools, matchesKeyword, tokenizeForMatch } from "../src/agent/tools.ts";
import { runDeepTriageAgent } from "../src/agent/triage.ts";
import { GitHubClient } from "../src/github.ts";
import { LlmClient } from "../src/llm.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { EvidenceCitation, LlmConfig, Repo } from "../src/types.ts";

const CFG: LlmConfig = {
  providerPreset: "openai",
  protocol: "openai-chat",
  baseUrl: "https://mock.llm.local/v1",
  model: "test-model",
  maxTokens: 512,
  tokenParam: "max_tokens",
  extraJson: "",
};

function jsonResponse(payload: unknown): HttpResponse {
  return { status: 200, headers: {}, text: JSON.stringify(payload) };
}

function toolCallResponse(calls: Array<{ id: string; name: string; args: string }>): HttpResponse {
  return jsonResponse({
    choices: [
      {
        finish_reason: "tool_calls",
        message: {
          content: null,
          tool_calls: calls.map((c) => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: c.args },
          })),
        },
      },
    ],
  });
}

function finalResponse(content: string): HttpResponse {
  return jsonResponse({
    choices: [{ finish_reason: "stop", message: { content } }],
  });
}

const REPO: Repo = {
  fullName: "acme/tiny-tool",
  description: "A tiny tool",
  language: "TypeScript",
  stars: 120,
  topics: ["cli"],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/tiny-tool",
};

describe("deep triage agent quality", () => {
  it("executes identical tool calls in the same turn only once", async () => {
    let turn = 0;
    const http: HttpPort = {
      async request() {
        turn++;
        if (turn === 1) {
          return toolCallResponse([
            { id: "c1", name: "read_readme", args: "{}" },
            { id: "c2", name: "read_readme", args: "{}" },
          ]);
        }
        return finalResponse('{"ok":true}');
      },
    };

    let executions = 0;
    const llm = new LlmClient({ http, config: CFG, apiKey: "test-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "test",
      userPrompt: "test",
      locale: "en",
      tools: [
        {
          name: "read_readme",
          description: "read",
          parameters: { type: "object", properties: {} },
          async execute() {
            executions++;
            return { summary: "ok", data: { ok: true } };
          },
        },
      ],
      budget: { maxSteps: 3, maxToolCalls: 4, timeoutMs: 10_000 },
    });

    expect(executions).toBe(1);
    expect(run.toolCalls).toBe(1);
    expect(run.trace).toHaveLength(2);
    expect(run.trace[0].status).toBe("ok");
    expect(run.trace[1].status).toBe("skipped");
    expect(run.trace[1].summary).toContain("Duplicate");
  });

  it("keeps distinct arguments as separate calls", async () => {
    let turn = 0;
    const http: HttpPort = {
      async request() {
        turn++;
        if (turn === 1) {
          return toolCallResponse([
            { id: "c1", name: "search_user_library", args: '{"keywords":["cli"]}' },
            { id: "c2", name: "search_user_library", args: '{"keywords":["db"]}' },
          ]);
        }
        return finalResponse('{"ok":true}');
      },
    };

    let executions = 0;
    const llm = new LlmClient({ http, config: CFG, apiKey: "test-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "test",
      userPrompt: "test",
      locale: "en",
      tools: [
        {
          name: "search_user_library",
          description: "search",
          parameters: { type: "object", properties: {} },
          async execute() {
            executions++;
            return { summary: "ok", data: { ok: true } };
          },
        },
      ],
      budget: { maxSteps: 3, maxToolCalls: 4, timeoutMs: 10_000 },
    });

    expect(executions).toBe(2);
    expect(run.toolCalls).toBe(2);
  });

  it("propagates the remaining time budget to tools and LLM calls", async () => {
    const llmRequests: HttpRequest[] = [];
    let turn = 0;
    const http: HttpPort = {
      async request(req) {
        llmRequests.push(req);
        turn++;
        if (turn === 1) {
          return toolCallResponse([{ id: "c1", name: "slow_tool", args: "{}" }]);
        }
        return finalResponse('{"ok":true}');
      },
    };

    let seenRemaining = -1;
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    const llm = new LlmClient({ http, config: CFG, apiKey: "test-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "test",
      userPrompt: "test",
      locale: "en",
      tools: [
        {
          name: "slow_tool",
          description: "slow",
          parameters: { type: "object", properties: {} },
          async execute(_input, context) {
            seenRemaining = context?.remainingMs ?? -1;
            await new Promise((r) => {
              slowTimer = setTimeout(r, 5000);
            });
            return { summary: "late", data: { ok: true } };
          },
        },
      ],
      budget: { maxSteps: 3, maxToolCalls: 4, timeoutMs: 120 },
    }).finally(() => clearTimeout(slowTimer)); // Tools get no abort signal, so drop the timer here.

    expect(seenRemaining).toBeGreaterThan(0);
    expect(seenRemaining).toBeLessThanOrEqual(120);
    // Far below the tool's 5s: the run was cut short instead of waiting for the tool.
    expect(run.durationMs).toBeLessThan(2000);
    expect(run.trace[0].status).toBe("error");
    expect(run.trace[0].summary).toContain("remaining time budget");
    const llmTimeout = llmRequests[0].timeoutMs;
    expect(llmTimeout).toBeGreaterThan(0);
    expect(llmTimeout).toBeLessThanOrEqual(120);
  });

  it("matches library keywords on word boundaries instead of substrings", async () => {
    const libraryRepo: Repo = {
      ...REPO,
      fullName: "acme/google-cloud-sdk",
      description: "Google Cloud tooling",
      language: "",
      topics: ["cloud", "sdk"],
    };
    const evidence: EvidenceCitation[] = [];
    const tools = createTriageTools({
      repo: REPO,
      userLibraryRepos: [libraryRepo],
      collectedEvidence: evidence,
      locale: "en",
    });
    const search = tools.find((t) => t.name === "search_user_library")!;

    const substringHit = await search.execute({ keywords: ["go"] });
    expect((substringHit.data as { matches: unknown[] }).matches).toHaveLength(0);

    const wordHit = await search.execute({ keywords: ["cloud"] });
    expect((wordHit.data as { matches: unknown[] }).matches).toHaveLength(1);

    expect(matchesKeyword(tokenizeForMatch("Google Cloud tooling"), "go")).toBe(false);
    expect(matchesKeyword(tokenizeForMatch("user/sqlite-cli"), "cli")).toBe(true);
    expect(matchesKeyword(tokenizeForMatch("user/sqlite-cli"), "local-first")).toBe(false);
    expect(matchesKeyword(tokenizeForMatch("user/local-first"), "local-first")).toBe(true);
  });

  it("keeps collected evidence and records a fallback reason when the brief cannot be parsed", async () => {
    const githubHttp: HttpPort = {
      async request(req) {
        if (req.url.includes("/readme")) {
          return jsonResponse({
            encoding: "base64",
            content: btoa("# tiny-tool\nA tiny local-first tool."),
          });
        }
        return jsonResponse([]);
      },
    };

    let turn = 0;
    const llmHttp: HttpPort = {
      async request() {
        turn++;
        if (turn === 1) {
          return toolCallResponse([{ id: "c1", name: "read_readme", args: "{}" }]);
        }
        return finalResponse("NOT JSON AT ALL");
      },
    };

    const llm = new LlmClient({ http: llmHttp, config: CFG, apiKey: "test-key" });
    const brief = await runDeepTriageAgent({
      repo: REPO,
      starredBy: [],
      userLibraryRepos: [],
      language: "en",
      llm,
      github: new GitHubClient({ http: githubHttp }),
      budget: { maxSteps: 3, maxToolCalls: 3, timeoutMs: 10_000 },
    });

    expect(brief.fallbackReason).toBe("llm_output_unparsable");
    expect(brief.mode).toBe("heuristic");
    expect(brief.evidence.some((e) => e.source === "readme")).toBe(true);
    expect(brief.stats?.toolCalls).toBe(1);
  });
});