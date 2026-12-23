import { describe, expect, it } from "vitest";
import {
  GitHubClient,
  LlmClient,
  type HttpPort,
  type HttpResponse,
  type LlmConfig,
} from "../src/index.ts";

function json(status: number, headers: Record<string, string> = {}, body: unknown = {}): HttpResponse {
  return { status, headers, text: JSON.stringify(body) };
}

const llmConfig: LlmConfig = {
  providerPreset: "openrouter",
  protocol: "openai-chat",
  baseUrl: "https://openrouter.ai/api/v1",
  model: "openrouter/auto",
  maxTokens: 256,
  tokenParam: "max_tokens",
  extraJson: "",
};

function llmSuccess(): HttpResponse {
  return json(200, {}, { choices: [{ finish_reason: "stop", message: { content: "ok" } }] });
}

describe("Retry-After / rate-limit header equivalence (GitHubClient)", () => {
  it("looks up retry-after and rate-limit headers case-insensitively", async () => {
    const slept: number[] = [];
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return json(
            403,
            { "X-RateLimit-Remaining": "42", "Retry-After": "2" },
            { message: "You have exceeded a secondary rate limit." },
          );
        }
        return json(200, { "X-RateLimit-Remaining": "41", "X-RateLimit-Reset": "1770000000" });
      },
    };
    const client = new GitHubClient({
      http,
      maxRetries: 1,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    await client.getJson("https://api.github.com/repos/a/b");
    expect(slept).toEqual([2000]);
    expect(client.remaining).toBe(41);
    expect(client.resetAt).toBe("1770000000");
  });

  it("caps an HTTP-date retry-after at 120 seconds", async () => {
    const slept: number[] = [];
    let calls = 0;
    const future = new Date(Date.now() + 600_000).toUTCString();
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return json(
            403,
            { "x-ratelimit-remaining": "42", "retry-after": future },
            { message: "You have exceeded a secondary rate limit." },
          );
        }
        return json(200, {});
      },
    };
    const client = new GitHubClient({
      http,
      maxRetries: 1,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    await client.getJson("https://api.github.com/repos/a/b");
    expect(slept).toEqual([120_000]);
  });

  it("falls back to exponential backoff when retry-after is missing or blank", async () => {
    const slept: number[] = [];
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return json(
            403,
            { "x-ratelimit-remaining": "42", "Retry-After": "   " },
            { message: "You have exceeded a secondary rate limit." },
          );
        }
        return json(200, {});
      },
    };
    const client = new GitHubClient({
      http,
      maxRetries: 1,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    await client.getJson("https://api.github.com/repos/a/b");
    expect(slept).toEqual([1000]);
  });
});

describe("Retry-After header equivalence (LlmClient)", () => {
  it("honors a mixed-case retry-after number of seconds", async () => {
    const delays: number[] = [];
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return json(429, { "Retry-After": "2" }, { error: { message: "Rate limit exceeded" } });
        }
        return llmSuccess();
      },
    };
    const llm = new LlmClient({
      http,
      config: llmConfig,
      apiKey: "or-key",
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    const res = await llm.complete({ messages: [{ role: "user", content: "ping" }] });
    expect(res.content).toBe("ok");
    expect(calls).toBe(2);
    expect(delays).toEqual([2000]);
  });

  it("caps an HTTP-date retry-after at 120 seconds", async () => {
    const delays: number[] = [];
    let calls = 0;
    const future = new Date(Date.now() + 600_000).toUTCString();
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return json(429, { "retry-after": future }, { error: { message: "Rate limit exceeded" } });
        }
        return llmSuccess();
      },
    };
    const llm = new LlmClient({
      http,
      config: llmConfig,
      apiKey: "or-key",
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    await llm.complete({ messages: [{ role: "user", content: "ping" }] });
    expect(delays).toEqual([120_000]);
  });

  it("falls back to exponential backoff when retry-after is missing or blank", async () => {
    const delays: number[] = [];
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return json(429, { "RETRY-AFTER": "  " }, { error: { message: "Rate limit exceeded" } });
        }
        if (calls === 2) {
          return json(429, {}, { error: { message: "Rate limit exceeded" } });
        }
        return llmSuccess();
      },
    };
    const llm = new LlmClient({
      http,
      config: llmConfig,
      apiKey: "or-key",
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    await llm.complete({ messages: [{ role: "user", content: "ping" }] });
    expect(delays).toEqual([500, 1000]);
  });
});
