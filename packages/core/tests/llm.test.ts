import { describe, expect, it } from "vitest";
import { runBoundedAgent } from "../src/agent/runtime.ts";
import { LLM_PROVIDER_PRESETS, LlmClient, LlmClientError, cleanLlmText, resolveLlmProtocol } from "../src/llm.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { LlmConfig } from "../src/types.ts";

class RecordingHttpPort implements HttpPort {
  calls: HttpRequest[] = [];
  private handler: (req: HttpRequest, index: number) => HttpResponse | Promise<HttpResponse>;

  constructor(handler: (req: HttpRequest, index: number) => HttpResponse | Promise<HttpResponse>) {
    this.handler = handler;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const idx = this.calls.length;
    this.calls.push(req);
    return this.handler(req, idx);
  }
}

describe("Multi-Protocol Native LlmClient", () => {
  it("supports OpenAI Responses API with flattened tools and function_call/function_call_output roundtrip", async () => {
    const http = new RecordingHttpPort((_req, idx) => {
      if (idx === 0) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            status: "completed",
            output: [
              {
                type: "function_call",
                call_id: "fc_1",
                name: "lookup_stars",
                arguments: JSON.stringify({ repo: "acme/core" }),
              },
            ],
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({
          status: "completed",
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: '{"verdict":"strong_fit"}' }],
            },
          ],
        }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "openai",
      protocol: "openai-responses",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6-luna",
      apiKeyEnv: "OPENAI_API_KEY",
      maxTokens: 1024,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "sk-test-openai" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "Return valid json.",
      userPrompt: "Inspect acme/core",
      responseFormatJson: true,
      tools: [
        {
          name: "lookup_stars",
          description: "Lookup star count",
          parameters: { type: "object", properties: { repo: { type: "string" } }, required: ["repo"] },
          async execute(input) {
            return { summary: "ok", data: { repo: input.repo, stars: 920 } };
          },
        },
      ],
    });

    expect(run.finalText).toBe('{"verdict":"strong_fit"}');
    expect(run.toolCalls).toBe(1);
    expect(http.calls).toHaveLength(2);

    // Turn 1 verification
    expect(http.calls[0].url).toBe("https://api.openai.com/v1/responses");
    expect(http.calls[0].headers?.Authorization).toBe("Bearer sk-test-openai");
    expect(http.calls[0].auth).toEqual({ kind: "llm", envVar: "OPENAI_API_KEY", headerStyle: "bearer" });
    const body1 = JSON.parse(http.calls[0].body!);
    expect(body1.instructions).toBe("Return valid json.");
    // Tool turns never get less than the default, whatever older settings saved.
    expect(body1.max_output_tokens).toBe(4096);
    expect(body1.tools).toEqual([
      {
        type: "function",
        name: "lookup_stars",
        description: "Lookup star count",
        parameters: { type: "object", properties: { repo: { type: "string" } }, required: ["repo"] },
      },
    ]);
    expect(body1.text).toBeUndefined();

    // Turn 2 verification
    const body2 = JSON.parse(http.calls[1].body!);
    expect(body2.input).toContainEqual({
      type: "function_call",
      call_id: "fc_1",
      name: "lookup_stars",
      arguments: '{"repo":"acme/core"}',
    });
    expect(body2.input).toContainEqual({
      type: "function_call_output",
      call_id: "fc_1",
      output: '{"repo":"acme/core","stars":920}',
    });
  });

  it("supports OpenAI Chat Completions with custom tokenParam, extraJson, and tool calls", async () => {
    const http = new RecordingHttpPort((_req, idx) => {
      if (idx === 0) {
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
                    { id: "c1", type: "function", function: { name: "ping", arguments: '{"x":1}' } },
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
          choices: [{ finish_reason: "stop", message: { content: "done" } }],
        }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "minimax",
      protocol: "openai-chat",
      baseUrl: "https://api.minimaxi.com/v1",
      model: "MiniMax-M3.1-Flash",
      apiKeyEnv: "MINIMAX_API_KEY",
      maxTokens: 4096,
      tokenParam: "max_completion_tokens",
      extraJson: '{"reasoning_effort":"low"}',
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "mm-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "sys",
      userPrompt: "hi",
      tools: [
        {
          name: "ping",
          description: "ping tool",
          parameters: { type: "object", properties: { x: { type: "number" } } },
          async execute(input) {
            return { summary: "pong", data: { pong: input.x } };
          },
        },
      ],
    });

    expect(run.finalText).toBe("done");
    expect(http.calls[0].url).toBe("https://api.minimaxi.com/v1/chat/completions");
    const body1 = JSON.parse(http.calls[0].body!);
    expect(body1.max_completion_tokens).toBe(4096);
    expect(body1.reasoning_effort).toBe("low");
  });

  it("supports Anthropic Messages API with x-api-key, input_schema, and merged tool_result user turn", async () => {
    const http = new RecordingHttpPort((_req, idx) => {
      if (idx === 0) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            stop_reason: "tool_use",
            content: [
              { type: "text", text: "Checking both tools." },
              { type: "tool_use", id: "toolu_01", name: "tool_a", input: { q: "rust" } },
              { type: "tool_use", id: "toolu_02", name: "tool_b", input: { n: 2 } },
            ],
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({
          stop_reason: "end_turn",
          content: [{ type: "text", text: '{"summary":"verified"}' }],
        }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "anthropic",
      protocol: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-haiku-5-5",
      apiKeyEnv: "ANTHROPIC_API_KEY",
      maxTokens: 1024,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "sk-ant-test" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "You are concise.",
      userPrompt: "Inspect repo",
      tools: [
        {
          name: "tool_a",
          description: "Tool A",
          parameters: { type: "object", properties: { q: { type: "string" } } },
          async execute() {
            return { summary: "a", data: { a: true } };
          },
        },
        {
          name: "tool_b",
          description: "Tool B",
          parameters: { type: "object", properties: { n: { type: "number" } } },
          async execute() {
            return { summary: "b", data: { b: 2 } };
          },
        },
      ],
    });

    expect(run.finalText).toBe('{"summary":"verified"}');
    expect(run.toolCalls).toBe(2);

    // Check URL & headers
    expect(http.calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(http.calls[0].headers?.["x-api-key"]).toBe("sk-ant-test");
    expect(http.calls[0].headers?.["anthropic-version"]).toBe("2023-06-01");
    expect(http.calls[0].auth).toEqual({ kind: "llm", envVar: "ANTHROPIC_API_KEY", headerStyle: "x-api-key" });

    // Check tools input_schema
    const body1 = JSON.parse(http.calls[0].body!);
    expect(body1.system).toBe("You are concise.");
    expect(body1.tools[0]).toEqual({
      name: "tool_a",
      description: "Tool A",
      input_schema: { type: "object", properties: { q: { type: "string" } } },
    });

    // Check turn 2 alternating roles: user -> assistant(tool_use x2) -> user(tool_result x2 merged)
    const body2 = JSON.parse(http.calls[1].body!);
    expect(body2.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(body2.messages[1].content).toEqual([
      { type: "text", text: "Checking both tools." },
      { type: "tool_use", id: "toolu_01", name: "tool_a", input: { q: "rust" } },
      { type: "tool_use", id: "toolu_02", name: "tool_b", input: { n: 2 } },
    ]);
    expect(body2.messages[2].content).toEqual([
      { type: "tool_result", tool_use_id: "toolu_01", content: '{"a":true}' },
      { type: "tool_result", tool_use_id: "toolu_02", content: '{"b":2}' },
    ]);
  });

  it("supports Google Gemini Native API with x-goog-api-key, functionDeclarations, thought skipping, and thoughtSignature preservation", async () => {
    const http = new RecordingHttpPort((_req, idx) => {
      if (idx === 0) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            candidates: [
              {
                finishReason: "STOP",
                content: {
                  role: "model",
                  parts: [
                    { text: "internal reasoning should not leak", thought: true },
                    {
                      functionCall: { name: "read_manifest", args: { path: "package.json" } },
                      thoughtSignature: "opaque-sig-abc123",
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
          candidates: [
            {
              finishReason: "STOP",
              content: {
                role: "model",
                parts: [
                  { text: "hidden thought", thought: true },
                  { text: '{"ok":true}' },
                ],
              },
            },
          ],
        }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "gemini",
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.8-flash",
      apiKeyEnv: "GEMINI_API_KEY",
      maxTokens: 1024,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "AIza-test-key" });
    const run = await runBoundedAgent({
      llm,
      systemPrompt: "Be grounded.",
      userPrompt: "Read manifest",
      responseFormatJson: true,
      budget: { maxSteps: 2, maxToolCalls: 2, timeoutMs: 10_000 },
      tools: [
        {
          name: "read_manifest",
          description: "Read manifest file",
          parameters: { type: "object", properties: { path: { type: "string" } } },
          async execute(input) {
            return { summary: "ok", data: { file: input.path, deps: 3 } };
          },
        },
      ],
    });

    expect(run.finalText).toBe('{"ok":true}');
    expect(http.calls[0].url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
    );
    expect(http.calls[0].url).not.toContain("?key=");
    expect(http.calls[0].headers?.["x-goog-api-key"]).toBe("AIza-test-key");
    expect(http.calls[0].auth).toEqual({ kind: "llm", envVar: "GEMINI_API_KEY", headerStyle: "x-goog-api-key" });

    // Turn 1: systemInstruction + functionDeclarations + NO responseMimeType during tool turn
    const body1 = JSON.parse(http.calls[0].body!);
    expect(body1.systemInstruction).toEqual({ parts: [{ text: "Be grounded." }] });
    expect(body1.tools[0].functionDeclarations[0]).toEqual({
      name: "read_manifest",
      description: "Read manifest file",
      parametersJsonSchema: { type: "object", properties: { path: { type: "string" } } },
    });
    expect(body1.generationConfig.responseMimeType).toBeUndefined();

    // Turn 2: thoughtSignature echoed verbatim + functionResponse as JSON object + responseMimeType enabled on non-tool turn
    const body2 = JSON.parse(http.calls[1].body!);
    expect(body2.contents[1]).toEqual({
      role: "model",
      parts: [
        {
          functionCall: { name: "read_manifest", args: { path: "package.json" } },
          thoughtSignature: "opaque-sig-abc123",
        },
      ],
    });
    expect(body2.contents[2]).toEqual({
      role: "user",
      parts: [
        {
          functionResponse: {
            name: "read_manifest",
            response: { file: "package.json", deps: 3 },
          },
        },
      ],
    });
    expect(body2.generationConfig.responseMimeType).toBe("application/json");
  });

  it("supports Ollama Native /api/chat with object tool arguments and no API key required", async () => {
    const http = new RecordingHttpPort((_req, idx) => {
      if (idx === 0) {
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({
            done: true,
            message: {
              role: "assistant",
              content: "",
              tool_calls: [{ function: { name: "check_git", arguments: { limit: 5 } } }],
            },
          }),
        };
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({
          done: true,
          done_reason: "stop",
          message: { role: "assistant", content: "healthy" },
        }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "ollama",
      protocol: "ollama",
      baseUrl: "http://127.0.0.1:11434/v1", // legacy /v1 should be stripped automatically
      model: "qwen3:8b",
      maxTokens: 1024,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "" });
    expect(llm.enabled).toBe(true);

    const run = await runBoundedAgent({
      llm,
      systemPrompt: "sys",
      userPrompt: "check",
      tools: [
        {
          name: "check_git",
          description: "Check recent commits",
          parameters: { type: "object", properties: { limit: { type: "number" } } },
          async execute(input) {
            return { summary: "ok", data: { count: input.limit } };
          },
        },
      ],
    });

    expect(run.finalText).toBe("healthy");
    expect(http.calls[0].url).toBe("http://127.0.0.1:11434/api/chat");

    const body2 = JSON.parse(http.calls[1].body!);
    expect(body2.stream).toBe(false);
    // Assistant tool call arguments must be an object (not string) in native Ollama /api/chat
    expect(body2.messages[2].tool_calls[0].function.arguments).toEqual({ limit: 5 });
    expect(body2.messages[3]).toEqual({
      role: "tool",
      tool_name: "check_git",
      content: '{"count":5}',
    });
  });

  it("enables LlmClient via Local Bridge server-side env auth without client-side apiKey and uses >=256 tokens for testConnection", async () => {
    const http = new RecordingHttpPort(() => ({
      status: 200,
      headers: {},
      text: JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: "OK" } }],
      }),
    }));

    const cfg: LlmConfig = {
      providerPreset: "deepseek",
      protocol: "openai-chat",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-flash",
      apiKeyEnv: "DEEPSEEK_API_KEY",
      maxTokens: 1024,
      tokenParam: "max_tokens",
      extraJson: '{"thinking":{"type":"disabled"}}',
    };

    const llmWithoutBridge = new LlmClient({ http, config: cfg, apiKey: "" });
    expect(llmWithoutBridge.enabled).toBe(false);

    const llmWithBridge = new LlmClient({ http, config: cfg, apiKey: "", useLocalBridgeAuth: true });
    expect(llmWithBridge.enabled).toBe(true);

    const res = await llmWithBridge.testConnection();
    expect(res.ok).toBe(true);
    expect(http.calls[0].headers?.Authorization).toBeUndefined();
    expect(http.calls[0].auth).toEqual({
      kind: "llm",
      envVar: "DEEPSEEK_API_KEY",
      headerStyle: "bearer",
    });
    const sent = JSON.parse(http.calls[0].body!);
    expect(sent.max_tokens).toBeGreaterThanOrEqual(256);
  });

  it("ships verified late-2026 provider presets and resolves protocols cleanly", () => {
    const ids = LLM_PROVIDER_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      "openai",
      "anthropic",
      "gemini",
      "deepseek",
      "minimax",
      "openrouter",
      "xai",
      "ollama",
      "custom",
    ]);
    expect(
      resolveLlmProtocol({ providerPreset: "openai", baseUrl: "https://api.openai.com/v1" }),
    ).toBe("openai-responses");
    expect(
      resolveLlmProtocol({ providerPreset: "anthropic", baseUrl: "https://api.anthropic.com/v1" }),
    ).toBe("anthropic");
    expect(
      resolveLlmProtocol({
        providerPreset: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      }),
    ).toBe("gemini");
    expect(
      resolveLlmProtocol({
        providerPreset: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      }),
    ).toBe("openai-chat");
  });

  it("retries 429/503 and transient network errors with exponential backoff and Retry-After support", async () => {
    const delays: number[] = [];
    const sleep = async (ms: number) => {
      delays.push(ms);
    };

    const http = new RecordingHttpPort((_req, idx): HttpResponse => {
      if (idx === 0) {
        return {
          status: 429,
          headers: { "retry-after": "2" },
          text: JSON.stringify({ error: { message: "Rate limit exceeded" } }),
        };
      }
      if (idx === 1) {
        return {
          status: 503,
          headers: {},
          text: "Service Unavailable",
        };
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: "recovered" } }],
        }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "openrouter",
      protocol: "openai-chat",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openrouter/auto",
      maxTokens: 512,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "or-key", sleep });
    const res = await llm.complete({
      messages: [{ role: "user", content: "ping" }],
      timeoutMs: 12_345,
    });

    expect(res.content).toBe("recovered");
    expect(http.calls).toHaveLength(3);
    expect(http.calls[0].timeoutMs).toBe(12_345);
    expect(delays).toEqual([2000, 1000]);

    // Transient network error also retries and succeeds
    const netDelays: number[] = [];
    const netHttp = new RecordingHttpPort((_req, idx): HttpResponse => {
      if (idx === 0) {
        throw new Error("ECONNRESET");
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: "net-ok" } }],
        }),
      };
    });
    const netLlm = new LlmClient({
      http: netHttp,
      config: cfg,
      apiKey: "or-key",
      sleep: async (ms) => {
        netDelays.push(ms);
      },
    });
    const netRes = await netLlm.complete({ messages: [{ role: "user", content: "ping" }] });
    expect(netRes.content).toBe("net-ok");
    expect(netHttp.calls).toHaveLength(2);
    expect(netDelays).toEqual([500]);

    // Does NOT retry quota exhaustion (429 with insufficient quota) or 401 auth errors
    const quotaHttp = new RecordingHttpPort(() => ({
      status: 429,
      headers: { "retry-after": "1" },
      text: JSON.stringify({ error: { message: "Insufficient quota balance" } }),
    }));
    const quotaLlm = new LlmClient({ http: quotaHttp, config: cfg, apiKey: "or-key", sleep });
    await expect(quotaLlm.complete({ messages: [{ role: "user", content: "hi" }] })).rejects.toMatchObject({
      name: "LlmClientError",
      kind: "quota",
    });
    expect(quotaHttp.calls).toHaveLength(1);
  });

  it("strips both closed and unclosed <think> blocks in cleanLlmText", () => {
    expect(cleanLlmText("<think>secret chain of thought</think>Clean answer.")).toBe("Clean answer.");
    expect(cleanLlmText("Visible prefix <think>truncated reasoning without closing tag")).toBe("Visible prefix");
    expect(cleanLlmText("<think>never closed reasoning")).toBe("");
  });

  it("omits temperature for Anthropic and OpenAI Responses when thinking/reasoning is enabled in extraJson", async () => {
    const anthropicHttp = new RecordingHttpPort(() => ({
      status: 200,
      headers: {},
      text: JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }),
    }));
    const anthropicLlm = new LlmClient({
      http: anthropicHttp,
      apiKey: "sk-ant",
      config: {
        providerPreset: "anthropic",
        protocol: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
        maxTokens: 2048,
        tokenParam: "max_tokens",
        extraJson: '{"thinking":{"type":"enabled","budget_tokens":1024}}',
      },
    });
    await anthropicLlm.complete({ messages: [{ role: "user", content: "hello" }], temperature: 0.3 });
    const anthropicBody = JSON.parse(anthropicHttp.calls[0].body!);
    expect(anthropicBody.temperature).toBeUndefined();
    expect(anthropicBody.thinking).toEqual({ type: "enabled", budget_tokens: 1024 });

    const responsesHttp = new RecordingHttpPort(() => ({
      status: 200,
      headers: {},
      text: JSON.stringify({
        status: "completed",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] }],
      }),
    }));
    const responsesLlm = new LlmClient({
      http: responsesHttp,
      apiKey: "sk-openai",
      config: {
        providerPreset: "openai",
        protocol: "openai-responses",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6-luna",
        maxTokens: 1024,
        tokenParam: "max_tokens",
        extraJson: '{"reasoning":{"effort":"medium"}}',
      },
    });
    await responsesLlm.complete({ messages: [{ role: "user", content: "hello" }], temperature: 0.2 });
    const responsesBody = JSON.parse(responsesHttp.calls[0].body!);
    expect(responsesBody.temperature).toBeUndefined();
    expect(responsesBody.reasoning).toEqual({ effort: "medium" });
  });

  it("uses user role for Gemini functionResponse and merges consecutive same-role turns", async () => {
    const http = new RecordingHttpPort(() => ({
      status: 200,
      headers: {},
      text: JSON.stringify({
        candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text: "done" }] } }],
      }),
    }));
    const llm = new LlmClient({
      http,
      apiKey: "AIza-test",
      config: {
        providerPreset: "gemini",
        protocol: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
        maxTokens: 1024,
        tokenParam: "max_tokens",
        extraJson: "",
      },
    });

    await llm.complete({
      messages: [
        { role: "user", content: "First question" },
        { role: "user", content: "Extra detail" },
        {
          role: "assistant",
          content: "Calling two tools",
          tool_calls: [
            { id: "c1", type: "function", function: { name: "t1", arguments: "{}" } },
            { id: "c2", type: "function", function: { name: "t2", arguments: "{}" } },
          ],
        },
        { role: "tool", name: "t1", tool_call_id: "c1", content: '{"a":1}' },
        { role: "tool", name: "t2", tool_call_id: "c2", content: '{"b":2}' },
        { role: "user", content: "Summarize now" },
      ],
    });

    const body = JSON.parse(http.calls[0].body!);
    expect(body.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
    expect(body.contents[0].parts).toEqual([{ text: "First question" }, { text: "Extra detail" }]);
    expect(body.contents[2].parts).toEqual([
      { functionResponse: { name: "t1", response: { a: 1 } } },
      { functionResponse: { name: "t2", response: { b: 2 } } },
      { text: "Summarize now" },
    ]);
    expect(LlmClientError).toBeDefined();
  });

  it("retries the 5xx family (500/504) with bounded exponential backoff and Retry-After", async () => {
    const delays: number[] = [];
    const sleep = async (ms: number) => {
      delays.push(ms);
    };

    const http = new RecordingHttpPort((_req, idx): HttpResponse => {
      if (idx === 0) {
        return { status: 500, headers: {}, text: "Internal Server Error" };
      }
      if (idx === 1) {
        return {
          status: 504,
          headers: { "retry-after": "1" },
          text: "Gateway Timeout",
        };
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "recovered-5xx" } }] }),
      };
    });

    const cfg: LlmConfig = {
      providerPreset: "openrouter",
      protocol: "openai-chat",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openrouter/auto",
      maxTokens: 512,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    const llm = new LlmClient({ http, config: cfg, apiKey: "or-key", sleep });
    const res = await llm.complete({ messages: [{ role: "user", content: "ping" }] });

    expect(res.content).toBe("recovered-5xx");
    expect(http.calls).toHaveLength(3);
    expect(delays).toEqual([500, 1000]);

    // Retry budget is bounded: a permanently failing 500 stops after maxRetries + 1 attempts
    const alwaysFailing = new RecordingHttpPort(() => ({
      status: 500,
      headers: {},
      text: "boom",
    }));
    const bounded = new LlmClient({
      http: alwaysFailing,
      config: cfg,
      apiKey: "or-key",
      sleep,
      maxRetries: 2,
    });
    await expect(bounded.complete({ messages: [{ role: "user", content: "ping" }] })).rejects.toMatchObject({
      name: "LlmClientError",
    });
    expect(alwaysFailing.calls).toHaveLength(3);
  });

  it("cancels LLM requests through AbortSignal before, during, and inside the retry backoff", async () => {
    const cfg: LlmConfig = {
      providerPreset: "openrouter",
      protocol: "openai-chat",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openrouter/auto",
      maxTokens: 512,
      tokenParam: "max_tokens",
      extraJson: "",
    };

    // 1. Already-aborted signal: no HTTP request is issued at all
    const neverCalled = new RecordingHttpPort(() => ({ status: 200, headers: {}, text: "{}" }));
    const preAborted = new AbortController();
    preAborted.abort();
    const preLlm = new LlmClient({ http: neverCalled, config: cfg, apiKey: "or-key" });
    await expect(
      preLlm.complete({ messages: [{ role: "user", content: "ping" }], signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: "LlmClientError", kind: "aborted" });
    expect(neverCalled.calls).toHaveLength(0);

    // 2. Aborting while the request is in flight surfaces an aborted error
    const inFlightCalls: HttpRequest[] = [];
    const inFlightHttp: HttpPort = {
      async request(req: HttpRequest): Promise<HttpResponse> {
        inFlightCalls.push(req);
        return new Promise((_resolve, reject) => {
          const abortError = new Error("The operation was aborted");
          abortError.name = "AbortError";
          req.signal?.addEventListener("abort", () => reject(abortError), { once: true });
        });
      },
    };
    const inFlightController = new AbortController();
    const inFlightLlm = new LlmClient({ http: inFlightHttp, config: cfg, apiKey: "or-key" });
    const pending = inFlightLlm.complete({
      messages: [{ role: "user", content: "ping" }],
      signal: inFlightController.signal,
    });
    inFlightController.abort();
    await expect(pending).rejects.toMatchObject({ name: "LlmClientError", kind: "aborted" });
    expect(inFlightCalls).toHaveLength(1);
    expect(inFlightCalls[0].signal).toBe(inFlightController.signal);

    // 3. Aborting during the retry backoff stops further attempts
    const backoffCalls: HttpRequest[] = [];
    const backoffHttp: HttpPort = {
      async request(req: HttpRequest): Promise<HttpResponse> {
        backoffCalls.push(req);
        return { status: 429, headers: { "retry-after": "3" }, text: "rate limited" };
      },
    };
    const backoffController = new AbortController();
    const backoffLlm = new LlmClient({
      http: backoffHttp,
      config: cfg,
      apiKey: "or-key",
      sleep: async () => {
        backoffController.abort();
      },
    });
    await expect(
      backoffLlm.complete({ messages: [{ role: "user", content: "ping" }], signal: backoffController.signal }),
    ).rejects.toMatchObject({ name: "LlmClientError", kind: "aborted" });
    expect(backoffCalls).toHaveLength(1);
  });
});
