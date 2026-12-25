import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_BUDGET,
  runBoundedAgent,
  SYNTHESIS_RESERVE_MS,
  upgradeStoredAgentBudget,
  type AgentTool,
} from "../src/agent/runtime.ts";
import { cleanEvidenceExcerpt, clipExcerpt, createTriageTools, extractMotivation } from "../src/agent/tools.ts";
import { describeTriageFallback, runDeepTriageAgent } from "../src/agent/triage.ts";
import { GitHubClient } from "../src/github.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import { LlmClient, LlmClientError } from "../src/llm.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { AgentBudget, EvidenceCitation, LlmConfig, Repo } from "../src/types.ts";
import { buildWeeklyBriefDeterministic, renderWeeklyBriefMarkdown } from "../src/weeklyBrief.ts";
import { expectWithin, expectWithinAsync } from "./timing.ts";

/** What existing users have saved: the old 1024 output limit. */
const CFG: LlmConfig = {
  providerPreset: "custom",
  protocol: "openai-chat",
  baseUrl: "https://mock.llm.local/v1",
  model: "reasoner-1",
  maxTokens: 1024,
  tokenParam: "max_tokens",
  extraJson: "",
};
const KEY = "sk-live-0123456789abcdef";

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

const ANSWER = JSON.stringify({
  oneLiner: "Runs shell snippets from a menu.",
  whyTrending: "Its 2.0 release added Windows support.",
  highlights: ["Starts in 5 ms."],
  verdict: "worth_checking",
});

const json = (payload: unknown, status = 200): HttpResponse => ({ status, headers: {}, text: JSON.stringify(payload) });
const say = (content: string, finish = "stop", extra: Record<string, unknown> = {}) =>
  json({ choices: [{ finish_reason: finish, message: { content, ...extra } }] });
/** The live failure: every output token went into reasoning. */
const reasonedAway = () =>
  json({
    choices: [{ finish_reason: "length", message: { content: "", reasoning_content: "Let me think" } }],
    usage: { completion_tokens: 1024, completion_tokens_details: { reasoning_tokens: 1023 } },
  });
const callTool = (name = "probe") =>
  json({
    choices: [
      {
        finish_reason: "tool_calls",
        message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name, arguments: "{}" } }] },
      },
    ],
  });

type Sent = { max_tokens: number; tools?: unknown[]; messages: Array<{ role: string; content: string }> };

function mockLlm(
  respond: (turn: number, req: HttpRequest) => HttpResponse | Promise<HttpResponse>,
  cfg: Partial<LlmConfig> = {},
) {
  const sent: Sent[] = [];
  const sleeps: number[] = [];
  const http: HttpPort = {
    async request(req) {
      sent.push(JSON.parse(req.body ?? "{}") as Sent);
      return respond(sent.length, req);
    },
  };
  const llm = new LlmClient({
    http,
    config: { ...CFG, ...cfg },
    apiKey: KEY,
    sleep: async (ms) => void sleeps.push(ms),
  });
  return { llm, sent, sleeps };
}

const triage = (llm: LlmClient, budget?: Partial<AgentBudget>) =>
  runDeepTriageAgent({ repo: REPO, starredBy: [], userLibraryRepos: [], language: "en", llm, budget });

const probe = (work: () => Promise<unknown> = async () => ({})): AgentTool => ({
  name: "probe",
  description: "probe",
  parameters: { type: "object", properties: {} },
  async execute() {
    await work();
    return { summary: "ok", data: {} };
  },
});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hang = () => new Promise<HttpResponse>(() => {});

describe("output limit", () => {
  it("retries once with 8192 when reasoning used up the limit, and delivers the AI brief", async () => {
    const { llm, sent } = mockLlm((turn) => (turn === 1 ? reasonedAway() : say(ANSWER)));
    const brief = await triage(llm);
    expect(sent.map((s) => s.max_tokens)).toEqual([4096, 8192]);
    expect(sent[1].tools).toBeUndefined();
    expect(brief).toMatchObject({ mode: "agent", whyTrending: "Its 2.0 release added Windows support." });
    expect(brief.fallbackReason).toBeUndefined();
  });

  it("retries at most once and then names the cause", async () => {
    const { llm, sent } = mockLlm(reasonedAway);
    const brief = await triage(llm);
    expect(sent).toHaveLength(2);
    expect(brief).toMatchObject({ mode: "heuristic", fallbackReason: "output_truncated" });
  });

  it("still sends a synthesis turn when 8192 or more is configured", async () => {
    const { llm, sent } = mockLlm((turn) => (turn === 1 ? reasonedAway() : say(ANSWER)), { maxTokens: 16_000 });
    expect((await triage(llm)).mode).toBe("agent");
    expect(sent.map((s) => s.max_tokens)).toEqual([16_000, 16_000]);
  });

  it("does not retry a malformed answer that was not cut off", async () => {
    const { llm, sent } = mockLlm(() => say("no JSON here"));
    expect((await triage(llm)).fallbackReason).toBe("llm_output_unparsable");
    expect(sent).toHaveLength(1);
  });

  it("reports the truncation when the provider rejects the larger limit", async () => {
    const { llm, sent } = mockLlm((turn) =>
      turn === 1 ? reasonedAway() : json({ error: { message: "max_tokens is too large" } }, 400),
    );
    expect((await triage(llm)).fallbackReason).toBe("output_truncated");
    expect(sent).toHaveLength(2);
  });

  it("detects a spent limit behind finish_reason stop, but not an ordinary empty answer", async () => {
    const complete = (res: HttpResponse) =>
      mockLlm(() => res).llm.complete({ messages: [{ role: "user", content: "x" }] });
    const spent = { choices: [{ finish_reason: "stop", message: { content: "" } }], usage: { completion_tokens: 1024 } };
    expect((await complete(json(spent))).truncated).toBe(true);
    expect((await complete(say(""))).truncated).toBe(false);
    expect((await complete(say("fine"))).truncated).toBe(false);
  });

  it.each([
    ["anthropic", { content: [], stop_reason: "max_tokens" }],
    ["gemini", { candidates: [{ finishReason: "MAX_TOKENS", content: {} }] }],
    ["ollama", { message: { content: "" }, done_reason: "length" }],
    ["openai-responses", { output: [], status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }],
  ] as const)("detects truncation over the %s protocol", async (protocol, body) => {
    const { llm } = mockLlm(() => json(body), { protocol });
    expect((await llm.complete({ messages: [{ role: "user", content: "x" }] })).truncated).toBe(true);
  });

  it("keeps the configured limit for plain text and an explicit one always", async () => {
    const { llm, sent } = mockLlm(() => say("ok"));
    const messages = [{ role: "user" as const, content: "x" }];
    await llm.complete({ messages });
    await llm.complete({ messages, responseFormatJson: true });
    await llm.complete({ messages, responseFormatJson: true, maxTokens: 600 });
    expect(sent.map((s) => s.max_tokens)).toEqual([1024, 4096, 600]);
  });

  it("retries an empty one-line summary with the larger limit", async () => {
    const { llm, sent } = mockLlm((turn) => (turn === 1 ? reasonedAway() : say("Runs snippets.")));
    expect(await llm.summarizeRepo("a/b", "", [], "en")).toBe("Runs snippets.");
    expect(sent.map((s) => s.max_tokens)).toEqual([4096, 8192]);
  });
});

describe("time budget", () => {
  const run = (llm: LlmClient, tool: AgentTool, budget: Partial<AgentBudget>) =>
    runBoundedAgent({ llm, systemPrompt: "s", userPrompt: "u", tools: [tool], budget, responseFormatJson: true });

  it("defaults to 90 s with 18 s kept for the synthesis", () => {
    expect(DEFAULT_AGENT_BUDGET.timeoutMs).toBe(90_000);
    expect(SYNTHESIS_RESERVE_MS).toBe(18_000);
  });

  it("raises only the old saved default", () => {
    const saved = { maxSteps: 4, maxToolCalls: 5, timeoutMs: 25_000 };
    expect(upgradeStoredAgentBudget(saved)).toEqual({ ...saved, timeoutMs: 90_000 });
    expect(upgradeStoredAgentBudget({ ...saved, timeoutMs: 40_000 }).timeoutMs).toBe(40_000);
  });

  it("synthesizes without tools after a tool used up its share of the time", async () => {
    const { sent, result } = (
      await expectWithinAsync(600, async () => {
        const { llm, sent } = mockLlm((turn) => (turn === 1 ? callTool() : say(ANSWER)));
        return { sent, result: await run(llm, probe(() => wait(2_000)), { timeoutMs: 600 }) };
      })
    ).result;
    expect(sent).toHaveLength(2);
    expect(sent[1].tools).toBeUndefined();
    expect(result).toMatchObject({ finalText: ANSWER, truncatedByBudget: true });
    expect(result.durationMs).toBeLessThan(600);
  });

  it("does not start another tool round when a timer fires a moment before the clock", async () => {
    vi.useFakeTimers();
    try {
      const now = Date.now.bind(Date);
      const start = now();
      vi.spyOn(Date, "now").mockImplementation(() => (now() > start ? now() - 1 : start));
      const { llm, sent } = mockLlm((turn) => (turn === 1 ? callTool() : say(ANSWER)));
      const running = run(llm, probe(() => wait(2_000)), { timeoutMs: 600 });
      await vi.advanceTimersByTimeAsync(3_000);
      expect((await running).finalText).toBe(ANSWER);
      expect(sent).toHaveLength(2);
      expect(sent[1].tools).toBeUndefined();
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it("synthesizes when a tool round hangs in a transport that ignores the abort signal", async () => {
    const { sent, result } = (
      await expectWithinAsync(600, async () => {
        const { llm, sent } = mockLlm((turn) => (turn === 1 ? hang() : say(ANSWER)));
        return { sent, result: await run(llm, probe(), { timeoutMs: 600 }) };
      })
    ).result;
    expect(sent).toHaveLength(2);
    expect(result.finalText).toBe(ANSWER);
    expect(result.durationMs).toBeLessThan(600);
  });

  it("synthesizes when the model asks for tools until the steps run out", async () => {
    const { llm, sent } = mockLlm((turn) => (turn <= 3 ? callTool() : say(ANSWER)));
    const result = await run(llm, probe(), { maxSteps: 3, maxToolCalls: 5, timeoutMs: 5_000 });
    expect(sent).toHaveLength(4);
    expect(sent[3].tools).toBeUndefined();
    expect(result).toMatchObject({ finalText: ANSWER, truncatedByBudget: true });
  });

  it("ends a run on a dead transport within the caller's budget and says why", async () => {
    const { result: brief } = await expectWithinAsync(1_000, () => triage(mockLlm(hang).llm, { timeoutMs: 300 }));
    expect(brief.fallbackReason).toBe("budget_exhausted");
  });
});

describe("permanent provider errors", () => {
  const RETIRED = "The model reasoner-1 is no longer available. (2069)";

  it("gives up on a retired model at once", async () => {
    const { result } = await expectWithinAsync(100, async () => {
      const mock = mockLlm(() => json({ error: { message: RETIRED } }, 404));
      return { ...mock, brief: await triage(mock.llm) };
    });
    const { sent, sleeps, brief } = result;
    expect(sent).toHaveLength(1);
    expect(sleeps).toEqual([]);
    expect(brief).toMatchObject({
      mode: "heuristic",
      fallbackReason: "model_unavailable",
      fallbackDetail: `HTTP 404: ${RETIRED}`,
    });
  });

  it.each([
    [400, "reasoner-1 is not a valid model ID", "model_unavailable"],
    [400, "temperature must be between 0 and 1", "other"],
    [401, "Invalid API key", "auth"],
    [403, "Forbidden", "auth"],
    [404, "Not Found", "model_unavailable"],
    [500, RETIRED, "model_unavailable"],
    [429, "Model Not Exist", "model_unavailable"],
  ])("sends HTTP %i (%s) only once as %s", async (status, message, kind) => {
    const { llm, sent } = mockLlm(() => json({ error: { message } }, status));
    await expect(llm.complete({ messages: [{ role: "user", content: "x" }] })).rejects.toMatchObject({ kind, status });
    expect(sent).toHaveLength(1);
  });

  it("still retries a model that is only overloaded", async () => {
    const { llm, sent } = mockLlm((turn) =>
      turn === 1 ? json({ error: { message: "The model is temporarily unavailable" } }, 503) : say("ok"),
    );
    await llm.complete({ messages: [{ role: "user", content: "x" }] });
    expect(sent).toHaveLength(2);
  });

  it.each([
    [{ base_resp: { status_code: 2069, status_msg: RETIRED } }, "model_unavailable"],
    [{ error: { code: 502, message: "Upstream failed" } }, "other"],
  ])("recognizes an error inside an HTTP 200 answer", async (body, kind) => {
    const { llm, sent } = mockLlm(() => json(body));
    await expect(llm.complete({ messages: [{ role: "user", content: "x" }] })).rejects.toMatchObject({ kind });
    expect(sent).toHaveLength(1);
  });

  it("accepts an answer that carries empty error fields", async () => {
    const ok = { choices: [{ message: { content: "ok" } }], error: null, base_resp: { status_code: 0, status_msg: "" } };
    const { llm } = mockLlm(() => json(ok));
    expect((await llm.complete({ messages: [{ role: "user", content: "x" }] })).content).toBe("ok");
  });

  it("never repeats a key from the provider's error text", async () => {
    // The padding puts the key across the 160-character cut.
    const message = `${"x".repeat(150)} ${KEY} and sk-proj-****wxyz, Bearer abc.def`;
    const { llm } = mockLlm(() => json({ error: { message } }, 401));
    const err = await llm.complete({ messages: [{ role: "user", content: "x" }] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmClientError);
    const text = `${(err as LlmClientError).message} ${(err as LlmClientError).detail}`;
    expect(text).not.toMatch(/sk-|wxyz|abc\.def/);
  });

  it.each([
    [401, "model_unavailable"],
    [503, "network_error"],
    [429, "network_error"],
    [422, "agent_error"],
  ])("maps HTTP %i to the brief's reason %s", async (status, reason) => {
    const { llm } = mockLlm(() => json({ error: { message: "nope" } }, status));
    expect((await triage(llm)).fallbackReason).toBe(reason);
  });

  it("maps a failed connection to network_error", async () => {
    const { llm } = mockLlm(() => Promise.reject(new Error("ECONNREFUSED")));
    expect((await triage(llm)).fallbackReason).toBe("network_error");
  });

  it("explains every reason in every language", () => {
    const reasons = [
      "output_truncated",
      "budget_exhausted",
      "model_unavailable",
      "llm_output_unparsable",
      "network_error",
      "agent_error",
    ] as const;
    const texts = SUPPORTED_LOCALES.flatMap((locale) =>
      reasons.map((fallbackReason) => describeTriageFallback({ fallbackReason }, locale)),
    );
    expect(new Set(texts).size).toBe(SUPPORTED_LOCALES.length * reasons.length);
    expect(describeTriageFallback({}, "en")).toBe("");
    expect(describeTriageFallback({ fallbackReason: "network_error", fallbackDetail: "HTTP 503" }, "en")).toMatch(/ \(HTTP 503\)$/);
  });
});

describe("evidence excerpts", () => {
  it.each([
    ["[安裝](#安裝說明) · [三種介面](#三種介面) · [隱私](#隱私)", "安裝 · 三種介面 · 隱私"],
    ["# Title\n\n## Sub *title*\nBody", "Title Sub title Body"],
    ["[![CI](https://ci/x.svg)](https://ci) ![logo](a.png) Fast", "Fast"],
    ["<!-- hidden\nnote --><p align=\"center\">Hi<br>there</p>", "Hi there"],
    ["See [the *docs*](https://x.y/a_(b) \"T\") now", "See the docs now"],
    ["Use [guide][g] today\n\n[g]: https://x.y", "Use guide today"],
    ["```sh\nnpm i\n```\nRun `Vec<T>` and snake_case, 2 * 3, *.ts", "Run Vec<T> and snake_case, 2 * 3, *.ts"],
    ["- [x] done\n1. **first**\n> quoted", "done first quoted"],
    ["| a | b |\n| --- | :-: |\n| 1 | 2 |", "| a | b | | 1 | 2 |"],
    ["[WIP] a < b &amp; arr[0]", "[WIP] a < b & arr[0]"],
    ["<b>At start</b> <https://x.y>", "At start https://x.y"],
    ["", ""],
  ])("turns %j into %j", (raw, expected) => {
    expect(cleanEvidenceExcerpt(raw, 500)).toBe(expected);
  });

  it("cuts at a word boundary, marks the cut and respects the limit", () => {
    expect(clipExcerpt("alpha beta gamma", 13)).toBe("alpha beta…");
    expect(clipExcerpt("alpha beta", 10)).toBe("alpha beta");
    expect(clipExcerpt("x".repeat(50), 10)).toBe(`${"x".repeat(9)}…`);
    expect(clipExcerpt("繁體中文說明文字", 5)).toBe("繁體中文…");
    const emoji = clipExcerpt("ab👩‍💻👩‍💻", 6);
    expect(emoji).toBe("ab…");
  });

  it("stays fast on hostile input", () => {
    const n = 40_000;
    expectWithin(5_000, () => {
      for (const piece of ["[", "![", "](", "<a", "<!--", "`", "``a", "*a", "[a](", "[a][", "> ", "- ", "\\", "a_"]) {
        cleanEvidenceExcerpt(piece.repeat(n), 220);
        cleanEvidenceExcerpt(`${piece.repeat(n)}>)]`, 220);
      }
    });
  });

  it("cleans README and issue text on the way into the evidence", async () => {
    const readme = `# Tiny\n\n[安裝](#安裝說明) · [隱私](#隱私)\n\n${"word ".repeat(100)}`;
    const issue = { title: "T".repeat(200), body: `See [log](https://x.y) ${"word ".repeat(60)}`, comments: 3 };
    const http: HttpPort = {
      async request(req) {
        if (req.url.includes("/readme")) {
          const bytes = new TextEncoder().encode(readme);
          return json({ encoding: "base64", content: btoa(String.fromCharCode(...bytes)) });
        }
        return json(req.url.includes("/issues") ? [issue] : {});
      },
    };
    const evidence: EvidenceCitation[] = [];
    const tools = createTriageTools({
      repo: REPO,
      github: new GitHubClient({ http }),
      userLibraryRepos: [],
      collectedEvidence: evidence,
      locale: "en",
    });
    const use = (name: string) => tools.find((tool) => tool.name === name)!.execute({});
    await use("read_readme");
    const buzz = await use("check_community_buzz");
    const excerpt = evidence.find((e) => e.source === "readme")!.excerpt;
    expect(excerpt).toMatch(/^Tiny 安裝 · 隱私 word .*word…$/);
    expect(excerpt.length).toBeLessThanOrEqual(220);
    const [hot] = (buzz.data as { hotIssues: Array<{ title: string; excerpt: string }> }).hotIssues;
    expect(hot.title).toBe(`${"T".repeat(159)}…`);
    expect(hot.excerpt).toMatch(/^See log word .*word…$/);
  });

  it("keeps link syntax out of the README motive", () => {
    expect(extractMotivation("# X\n## Why\nWe left [Vendor](https://v.example) over pricing.")).toBe(
      "We left Vendor over pricing.",
    );
  });
});

describe("weekly brief releases", () => {
  const now = new Date("2026-12-22T00:00:00Z");
  const release = (fullName: string, excerpt: string) => ({
    fullName,
    tagName: "v1.0.0",
    publishedAt: "2026-12-20T00:00:00Z",
    impact: "minor" as const,
    url: `https://github.com/${fullName}/releases/tag/v1.0.0`,
    excerpt,
  });
  const build = (...excerpts: string[]) =>
    buildWeeklyBriefDeterministic({
      events: [],
      repos: {},
      locale: "en",
      now,
      releases: excerpts.map((text, i) => release(`x/r${i}`, text)),
    });
  const excerptOf = (text: string) => build(text).notableReleases[0].excerpt!;
  /** The radar's own cut: 240 code points, trimmed, unmarked. */
  const radarCut = (text: string) => Array.from(text).slice(0, 240).join("").trimEnd();

  it("marks a text the radar cut in mid-sentence, back to a whole word", () => {
    const midWord = excerptOf(radarCut(`${"ab ".repeat(78)}Support`));
    expect(midWord).toBe(`${"ab ".repeat(78).trimEnd()}…`);
    const atSpace = excerptOf(radarCut(`${"abc ".repeat(59)}the rest`));
    expect(atSpace).toBe(`${"abc ".repeat(59)}the…`);
    expect(Array.from(atSpace).length).toBeLessThanOrEqual(240);
  });

  it("leaves short texts and complete sentences alone", () => {
    expect(excerptOf("Support the")).toBe("Support the");
    const full = `${"a".repeat(239)}.`;
    expect(excerptOf(full)).toBe(full);
  });

  it("separates each release from the next with a blank line", () => {
    const out = renderWeeklyBriefMarkdown(build(radarCut(`${"abc ".repeat(59)}the rest`), "Second"));
    expect(out).toMatch(/abc the…\n\n- \*\*\[x\/r1 v1\.0\.0\]/);
  });
});
