import { describe, expect, it } from "vitest";
import { runBoundedAgent } from "../src/agent/runtime.ts";
import { compressReadme } from "../src/agent/tools.ts";
import { LlmClient } from "../src/llm.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { LlmConfig } from "../src/types.ts";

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

describe("Bounded agent runtime: parallel tool calls", () => {
  it("runs tool calls requested in the same turn in parallel", async () => {
    let turn = 0;
    const http: HttpPort = {
      async request(_req: HttpRequest) {
        turn++;
        if (turn === 1) {
          return jsonResponse({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    { id: "c1", type: "function", function: { name: "read_readme", arguments: "{}" } },
                    { id: "c2", type: "function", function: { name: "check_activity", arguments: "{}" } },
                  ],
                },
              },
            ],
          });
        }
        return jsonResponse({
          choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }],
        });
      },
    };

    let active = 0;
    let maxActive = 0;
    const makeTool = (name: string) => ({
      name,
      description: name,
      parameters: { type: "object", properties: {} },
      async execute() {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return { summary: `${name} ok`, data: { name } };
      },
    });

    const llm = new LlmClient({ http, config: CFG, apiKey: "test-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "test",
      userPrompt: "test",
      tools: [makeTool("read_readme"), makeTool("check_activity")],
      budget: { maxSteps: 3, maxToolCalls: 4, timeoutMs: 10_000 },
    });

    expect(maxActive).toBe(2);
    expect(run.toolCalls).toBe(2);
    expect(run.trace.map((s) => s.action)).toEqual(["read_readme", "check_activity"]);
    expect(run.trace.every((s) => s.status === "ok")).toBe(true);
    expect(run.finalText).toBe('{"ok":true}');
  });

  it("still enforces the tool-call budget when a turn requests too many tools", async () => {
    let turn = 0;
    const http: HttpPort = {
      async request(_req: HttpRequest) {
        turn++;
        if (turn === 1) {
          return jsonResponse({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  content: null,
                  tool_calls: [
                    { id: "c1", type: "function", function: { name: "a_tool", arguments: '{"n":1}' } },
                    { id: "c2", type: "function", function: { name: "a_tool", arguments: '{"n":2}' } },
                    { id: "c3", type: "function", function: { name: "a_tool", arguments: '{"n":3}' } },
                  ],
                },
              },
            ],
          });
        }
        return jsonResponse({
          choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }],
        });
      },
    };

    const llm = new LlmClient({ http, config: CFG, apiKey: "test-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "test",
      userPrompt: "test",
      tools: [
        {
          name: "a_tool",
          description: "tool",
          parameters: { type: "object", properties: {} },
          async execute() {
            return { summary: "ok", data: { ok: true } };
          },
        },
      ],
      budget: { maxSteps: 3, maxToolCalls: 2, timeoutMs: 10_000 },
    });

    expect(run.toolCalls).toBe(2);
    expect(run.trace.some((s) => s.status === "skipped")).toBe(true);
  });

  it("converts the remaining time budget into an AbortSignal for in-flight LLM requests", async () => {
    let seenSignal: AbortSignal | undefined;
    const http: HttpPort = {
      request(req: HttpRequest) {
        seenSignal = req.signal;
        return new Promise<HttpResponse>((_resolve, reject) => {
          if (!req.signal) {
            reject(new Error("expected an AbortSignal"));
            return;
          }
          if (req.signal.aborted) {
            reject(new Error("aborted"));
            return;
          }
          req.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      },
    };
    const llm = new LlmClient({ http, config: CFG, apiKey: "test-key" });
    const startedAt = Date.now();

    await expect(
      runBoundedAgent({
        llm,
        systemPrompt: "test",
        userPrompt: "test",
        tools: [],
        budget: { maxSteps: 2, maxToolCalls: 0, timeoutMs: 80 },
      }),
    ).rejects.toMatchObject({ kind: "aborted" });

    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(seenSignal?.aborted).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
describe("README compression for agent context", () => {
  it("drops badges, images, html and code fences and caps the length", () => {
    const raw = [
      "# Project",
      "![badge](https://img.shields.io/badge.svg)",
      "<p>intro</p>",
      "```bash",
      "npm install",
      "```",
      "A **useful** tool for `local-first` apps.",
    ].join("\n");

    const out = compressReadme(raw, 200);
    expect(out).not.toContain("badge.svg");
    expect(out).not.toContain("npm install");
    expect(out).not.toContain("<p>");
    expect(out).toContain("useful tool for local-first apps");
    expect(out.length).toBeLessThanOrEqual(200);
  });

  it("cuts long documents on a word boundary", () => {
    const raw = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
    const out = compressReadme(raw, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(raw.startsWith(out)).toBe(true);
  });
});