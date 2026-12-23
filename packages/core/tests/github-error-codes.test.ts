import { describe, expect, it } from "vitest";
import {
  GITHUB_ERROR_CODES,
  GitHubApiError,
  GitHubClient,
  type HttpPort,
  type HttpResponse,
} from "../src/index.ts";

function res(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

describe("core GitHub error codes", () => {
  it("reports a stable code + params for an exhausted rate limit", async () => {
    const http: HttpPort = {
      async request() {
        return res(403, { message: "rate limited" }, { "x-ratelimit-remaining": "0" });
      },
    };
    const client = new GitHubClient({ http });
    // The first response exhausts the budget; the next call fails fast.
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      name: "GitHubApiError",
      kind: "rate_limit",
      code: GITHUB_ERROR_CODES.rateLimited,
    });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "rate_limit",
      code: GITHUB_ERROR_CODES.rateLimitExhaustedNoToken,
    });
  });

  it("uses the token variant once a token is configured", async () => {
    const http: HttpPort = {
      async request() {
        return res(403, { message: "rate limited" }, { "x-ratelimit-remaining": "0" });
      },
    };
    const client = new GitHubClient({ http, token: "ghp_token" });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      code: GITHUB_ERROR_CODES.rateLimited,
    });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      code: GITHUB_ERROR_CODES.rateLimitExhausted,
    });
  });

  it("reports a code + params for an invalid token", async () => {
    const http: HttpPort = {
      async request() {
        return res(401, { message: "Bad credentials" });
      },
    };
    const client = new GitHubClient({ http, token: "bad" });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "auth",
      code: GITHUB_ERROR_CODES.invalidToken,
      params: { status: 401 },
    });
  });

  it("reports a code + params for a forbidden response", async () => {
    const http: HttpPort = {
      async request() {
        return res(403, { message: "Resource not accessible" });
      },
    };
    const client = new GitHubClient({ http });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "forbidden",
      code: GITHUB_ERROR_CODES.forbidden,
      params: { status: 403, detail: "Resource not accessible" },
    });
  });

  it("reports a code for a missing account", async () => {
    const http: HttpPort = {
      async request() {
        return res(404, { message: "Not Found" });
      },
    };
    const client = new GitHubClient({ http });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "not_found",
      code: GITHUB_ERROR_CODES.notFound,
    });
  });

  it("reports a code for an unparseable body", async () => {
    const http: HttpPort = {
      async request() {
        return res(200, "<html>not json</html>");
      },
    };
    const client = new GitHubClient({ http });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      code: GITHUB_ERROR_CODES.invalidResponse,
      params: { status: 200 },
    });
  });

  it("reports a code for a network failure", async () => {
    const http: HttpPort = {
      async request() {
        throw new Error("socket hang up");
      },
    };
    const client = new GitHubClient({ http });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "network",
      code: GITHUB_ERROR_CODES.networkUnreachable,
      params: { detail: "socket hang up" },
    });
  });

  it("keeps an English developer message on every error", async () => {
    const http: HttpPort = {
      async request() {
        return res(401, { message: "Bad credentials" });
      },
    };
    const client = new GitHubClient({ http, token: "bad" });
    const err = await client.getJson("https://api.github.com/user").catch((e) => e);
    expect(err).toBeInstanceOf(GitHubApiError);
    // The fallback message is developer-facing (English), never a zh-TW string.
    expect(err.message).toContain("token is invalid");
    expect(err.message).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
