import { describe, expect, it, vi } from "vitest";
import { buildTriageSystemPrompt, isFillerText, parseRepoKind } from "../src/agent/editorial.ts";
import { parseLlmJson } from "../src/agent/llmJson.ts";
import { buildHeuristicBrief, extractAlternativeTarget, runDeepTriageAgent } from "../src/agent/triage.ts";
import { extractMotivation, inferEditorialKind, inferRepoKind } from "../src/agent/tools.ts";
import { reviewBrief } from "../src/eval/editorialBenchmark.ts";
import { GitHubClient } from "../src/github.ts";
import { SUPPORTED_LOCALES, type SupportedLocale } from "../src/i18n.ts";
import { cleanLlmText, LlmClient } from "../src/llm.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { AgentBudget, LlmConfig, Repo } from "../src/types.ts";

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
const json = (body: unknown, status = 200): HttpResponse => ({ status, headers: {}, text: JSON.stringify(body) });
const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const LLM_CFG: LlmConfig = {
  providerPreset: "openai",
  protocol: "openai-chat",
  baseUrl: "https://mock.llm.local/v1",
  model: "eval-model",
  maxTokens: 512,
  tokenParam: "max_tokens",
  extraJson: "",
};

const makeRepo = (over: Partial<Repo>): Repo => ({
  fullName: "acme/thing",
  description: "",
  language: "Rust",
  stars: 5_000,
  topics: [],
  createdAt: daysAgo(900),
  pushedAt: daysAgo(3),
  archived: false,
  htmlUrl: "https://github.com/acme/thing",
  ...over,
});

const MITNC = makeRepo({
  fullName: "the-shop/mitnc",
  description: "MIT license that excludes a model vendor from using the code",
  language: "",
  stars: 20_300,
  topics: ["license"],
  createdAt: daysAgo(3),
});
const RUST_CLI = makeRepo({
  fullName: "acme/rgx",
  description: "A drop-in replacement for grep written in Rust, 12x faster than GNU grep",
  topics: ["rust", "cli", "search"],
  stars: 9_000,
  createdAt: daysAgo(20),
});
const AGENT_FRAMEWORK = makeRepo({
  fullName: "acme/swarmkit",
  description: "Multi-agent framework for long-running coding tasks",
  language: "Python",
  topics: ["ai-agents", "llm"],
  stars: 30_000,
  createdAt: daysAgo(12),
});
const AWESOME = makeRepo({
  fullName: "acme/awesome-zig",
  description: "A curated list of Zig libraries",
  language: "",
  topics: ["awesome-list", "zig"],
  pushedAt: daysAgo(500),
});

const MITNC_README = [
  "# MITNC",
  "MIT, with one exclusion.",
  "## Why",
  "The vendor barred customers from training on its output. We bar the vendor from training on our code. More below.",
  "## License",
  "See LICENSE.",
].join("\n");

const HN_HIT = {
  title: "MITNC: a license that bans one AI vendor",
  url: "https://github.com/the-shop/mitnc",
  points: 912,
  num_comments: 640,
};

interface World {
  /** Tool names requested on the first turn; empty means the model answers at once. */
  tools?: string[];
  /** Final model text. Objects are serialized. */
  answer: string | Record<string, unknown>;
  readme?: string;
  root?: string[];
  hn?: () => HttpResponse | Promise<HttpResponse>;
  issues?: unknown[];
}

/** Fully offline GitHub, Hacker News and LLM. Unknown hosts fail the case. */
function makeWorld(world: World) {
  const requests: HttpRequest[] = [];
  let turn = 0;
  const http: HttpPort = {
    async request(req) {
      requests.push(req);
      const url = new URL(req.url);
      if (url.host === "hn.algolia.com") return world.hn ? world.hn() : json({ hits: [] });
      if (url.host === "api.github.com") {
        if (url.pathname.endsWith("/readme")) {
          return world.readme ? json({ encoding: "base64", content: base64(world.readme) }) : json({}, 404);
        }
        if (url.pathname.endsWith("/contents")) {
          return json((world.root ?? []).map((name) => ({ name, type: "file" })));
        }
        if (url.pathname.endsWith("/issues")) return json(world.issues ?? []);
        if (url.pathname.endsWith("/commits")) return json([]);
        return json({}, 404);
      }
      if (url.host !== "mock.llm.local") throw new Error(`Unexpected network request: ${req.url}`);
      turn++;
      const tools = world.tools ?? [];
      if (turn === 1 && tools.length > 0) {
        return json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                content: null,
                tool_calls: tools.map((name, i) => ({
                  id: `c${i}`,
                  type: "function",
                  function: { name, arguments: "{}" },
                })),
              },
            },
          ],
        });
      }
      const content = typeof world.answer === "string" ? world.answer : JSON.stringify(world.answer);
      return json({ choices: [{ finish_reason: "stop", message: { content } }] });
    },
  };
  const llmBodies = () =>
    requests
      .filter((r) => r.url.includes("mock.llm.local"))
      .map((r) => JSON.parse(r.body ?? "{}") as { messages: Array<{ role: string; content: string }> });
  return { http, requests, llmBodies };
}

async function triage(
  repo: Repo,
  world: World,
  opts: { language?: SupportedLocale; budget?: Partial<AgentBudget>; summary?: string } = {},
) {
  const w = makeWorld(world);
  const brief = await runDeepTriageAgent({
    repo,
    starredBy: [{ login: "antfu", starredAt: daysAgo(1) }],
    userLibraryRepos: [],
    language: opts.language ?? "en",
    llm: new LlmClient({ http: w.http, config: LLM_CFG, apiKey: "eval-key" }),
    github: new GitHubClient({ http: w.http }),
    budget: opts.budget,
    existingSummary: opts.summary,
  });
  return { brief, ...w };
}

const heuristic = (
  repo: Repo,
  language: SupportedLocale = "en",
  over: Partial<Parameters<typeof buildHeuristicBrief>[0]> = {},
) => buildHeuristicBrief({ repo, starredBy: [], userLibraryRepos: [], language, ...over });

const GOOD_ANSWER = {
  repoKind: "tool",
  oneLiner: "Searches a monorepo 12x faster than GNU grep, by the author's numbers.",
  whyTrending: "GNU grep ignores .gitignore, so developers are switching to a tool that respects it.",
  communityBuzz: [],
  verdict: "worth_checking",
  highlights: ["Reads .gitignore by default.", "Keeps grep's flags, so scripts still work."],
  libraryComparison: null,
  healthSignal: "Last push was three days ago.",
};

/** Registered from agent.eval.test.ts so both `pnpm test` and `pnpm eval` run it once. */
export function registerEditorialEvalSuite(): void {
  describe("Editorial eval: viral licenses and statements", () => {
    it("01 leads the MITNC fallback with the README motive, then the HN story", async () => {
      const { brief } = await triage(MITNC, {
        tools: ["check_community_buzz", "read_readme"],
        answer: "Sorry, I cannot help with that.",
        readme: MITNC_README,
        hn: () => json({ hits: [HN_HIT] }),
      });
      expect(brief.fallbackReason).toBe("llm_output_unparsable");
      expect(brief.repoKind).toBe("manifesto-or-license");
      const why = brief.whyTrending!;
      expect(why).toContain("The vendor barred customers from training on its output.");
      expect(why.indexOf("barred")).toBeLessThan(why.indexOf("Hacker News"));
      expect(reviewBrief(brief, "en")).toEqual([]);
    });

    it("02 replaces a 'plain-text license' non-answer with the observed cause", async () => {
      const { brief } = await triage(
        MITNC,
        {
          tools: ["read_readme"],
          answer: {
            repoKind: "manifesto_or_license",
            oneLiner: "禁止單一 AI 供應商使用程式碼的 MIT 變體",
            whyTrending: "這是一份純文字授權。",
            highlights: ["以授權條款反制供應商的訓練限制。"],
            verdict: "caution",
            healthSignal: "價值在條款內容與社群影響力。",
          },
          readme: MITNC_README,
        },
        { language: "zh-TW" },
      );
      expect(brief.mode).toBe("agent");
      expect(brief.whyTrending).toContain("README 交代的動機");
      expect(brief.whyTrending).toContain("barred customers");
      expect(brief.verdict).toBe("worth_checking");
      expect(reviewBrief(brief, "zh-TW")).toEqual([]);
    });

    it("03 hands the motivation section to the model as its own field", async () => {
      const { llmBodies } = await triage(MITNC, {
        tools: ["read_readme"],
        answer: GOOD_ANSWER,
        readme: MITNC_README,
      });
      const tool = llmBodies().at(-1)!.messages.find((m) => m.role === "tool")!;
      expect(JSON.parse(tool.content).motivation).toBe(
        "The vendor barred customers from training on its output. We bar the vendor from training on our code.",
      );
    });

    it("04 admits an unknown trigger instead of quoting an empty description", () => {
      const brief = heuristic({ ...MITNC, description: "This is an open source project" }, "zh-TW");
      expect(brief.whyTrending).toContain("看不出明確的引爆點");
      expect(brief.whyTrending).not.toContain("open source project");
    });
  });

  describe("Editorial eval: tools, libraries and frameworks", () => {
    it("05 names the product a Rust CLI replaces and attributes its speed claim", () => {
      const brief = heuristic(RUST_CLI);
      expect(brief.highlights).toContainEqual(expect.stringContaining("replacement for grep;"));
      expect(brief.highlights).toContainEqual(
        expect.stringMatching(/author claims "12x faster than GNU grep".*no independent benchmark/),
      );
      expect(brief.highlights.at(-1)).toBe("Positioned as a ready-to-run tool; stack and topics: Rust / cli / search.");
      expect(reviewBrief(brief, "en")).toEqual([]);
    });

    it("06 recognises 'X alternative' wording for a Zig tool", () => {
      const brief = heuristic(
        makeRepo({ language: "Zig", description: "Open-source Postman alternative for the terminal" }),
        "ja",
      );
      expect(brief.highlights[0]).toContain("Postman の代替");
      const target = (description: string) => extractAlternativeTarget(description);
      expect(target("The Notion alternative you own")).toBe("Notion");
      expect(target("Free and open source Airtable Alternative")).toBe("Airtable");
      expect(target("Open source alternative to Slack and Teams for work")).toBe("Slack and Teams");
      expect(target("Replacement of the old API")).toBeNull();
    });

    it("07 separates tool, library and framework by what the phrase ends on", () => {
      const kind = (description: string, topics: string[] = []) => inferEditorialKind(makeRepo({ description, topics }));
      expect(kind("Command-line fuzzy finder")).toBe("tool");
      expect(kind("Rust library for building CLI apps")).toBe("library");
      expect(kind("CLI framework for Rust")).toBe("framework");
      expect(kind("Multi-agent framework for long-running coding tasks")).toBe("framework");
      expect(kind("Validates schemas", ["sdk"])).toBe("library");
      // No evidence of the form: still software, but the brief must not claim more.
      const vague = makeRepo({ description: "Cross-platform everything", topics: ["speed"] });
      expect(inferEditorialKind(vague)).toBeUndefined();
      expect(heuristic(vague)).toMatchObject({ repoKind: "software" });
      expect(heuristic(vague).highlights.join()).not.toContain("Positioned as");
    });

    it("08 explains a viral agent framework through its HN story", async () => {
      const { brief } = await triage(AGENT_FRAMEWORK, {
        tools: ["check_community_buzz"],
        answer: "no json",
        hn: () =>
          json({ hits: [{ title: "Swarmkit ran for 9 hours unattended", url: "https://blog.test", points: 400, num_comments: 90 }] }),
      });
      expect(brief.repoKind).toBe("software");
      expect(brief.whyTrending).toContain("Swarmkit ran for 9 hours unattended");
      expect(brief.highlights[0]).toBe(brief.whyTrending);
    });

    it("09 ignores popular HN stories about something else", async () => {
      const { brief } = await triage(AGENT_FRAMEWORK, {
        tools: ["check_community_buzz"],
        answer: "no json",
        hn: () => json({ hits: [{ title: "Acme files for bankruptcy", url: "https://news.test", points: 999, num_comments: 800 }] }),
      });
      expect(JSON.stringify([brief.whyTrending, brief.communityBuzz ?? []])).not.toContain("bankruptcy");
      expect(brief.whyTrending).toContain(AGENT_FRAMEWORK.description);
    });

    it("10 flags licenses that restrict adoption and stays quiet about permissive ones", () => {
      const licensed = (license: string) => heuristic(makeRepo({ license, description: "Metrics server" })).highlights.join("\n");
      expect(licensed("AGPL-3.0")).toContain("network service");
      expect(licensed("BUSL-1.1")).toContain("not an OSI-approved");
      expect(licensed("GPL-3.0")).toContain("same terms");
      expect(licensed("MIT")).not.toContain("Licensed under");
    });

    it("11 only calls tastemaker stars a burst when they are close together", () => {
      const starred = (...days: number[]) => days.map((d, i) => ({ login: `dev${i}`, starredAt: daysAgo(d) }));
      const text = (starredBy: ReturnType<typeof starred>) => heuristic(makeRepo({}), "en", { starredBy }).highlights.join("\n");
      expect(text(starred(1, 3, 4))).toContain("within 3 days");
      expect(text(starred(1, 400))).toContain("at different times");
      expect(text([...starred(1), { login: "x", starredAt: "" }])).toContain("at different times");
    });

    it("12 does not call a decade-old small repository early-stage", () => {
      expect(heuristic(makeRepo({ stars: 80, createdAt: daysAgo(3_000) })).highlights[0]).toContain("few visible adopters");
      expect(heuristic(makeRepo({ stars: 80, createdAt: daysAgo(30) })).highlights[0]).toContain("still early");
    });
  });

  describe("Editorial eval: established projects", () => {
    it("33 credits a recent HN story but never presents an old one as current", async () => {
      const why = async (created_at: string) => {
        const { brief } = await triage(makeRepo({ fullName: "acme/ledgerdb" }), {
          tools: ["check_community_buzz"],
          answer: "no json",
          hn: () => json({ hits: [{ title: "LedgerDB changes its license", points: 700, num_comments: 300, created_at }] }),
        });
        return brief.whyTrending;
      };
      expect(await why(daysAgo(4))).toContain("LedgerDB changes its license");
      expect(await why(daysAgo(1_500))).toBeUndefined();
    });
  });

  describe("Editorial eval: archived and stale traps", () => {
    it("13 overrides an enthusiastic verdict on an archived high-star repository", async () => {
      const repo = makeRepo({ archived: true, stars: 48_000 });
      const { brief } = await triage(repo, {
        answer: { ...GOOD_ANSWER, verdict: "strong_fit", healthSignal: "Actively maintained and healthy." },
      });
      expect(brief.verdict).toBe("caution");
      expect(brief.healthSignal).toContain("archived");
      expect(reviewBrief(brief, "en", repo)).toEqual([]);
    });

    it("14 lowers strong_fit for software untouched for over a year", async () => {
      const { brief } = await triage(makeRepo({ pushedAt: daysAgo(500), stars: 48_000 }), {
        answer: { ...GOOD_ANSWER, verdict: "strong_fit" },
      });
      expect(brief.verdict).toBe("worth_checking");
      expect(heuristic(makeRepo({ pushedAt: daysAgo(500) })).verdict).toBe("caution");
    });

    it("15 does not claim recent maintenance when the push date is unknown", () => {
      for (const locale of SUPPORTED_LOCALES) {
        expect(heuristic(makeRepo({ pushedAt: "" }), locale).healthSignal).toMatch(
          /待確認|待确认|unconfirmed|確認できていません|확인할 수 없습니다/,
        );
      }
    });
  });

  describe("Editorial eval: lists, research and look-alikes", () => {
    it("16 keeps an awesome list curated and free of staleness warnings when the model says tool", async () => {
      const { brief } = await triage(AWESOME, { answer: { ...GOOD_ANSWER, verdict: "caution" } });
      expect(brief.repoKind).toBe("curated-resource");
      expect(brief.verdict).toBe("worth_checking");
    });

    it("17 does not mistake software named awesome for a list", () => {
      const wm = makeRepo({ fullName: "awesomeWM/awesome", language: "Lua", description: "Highly configurable window manager" });
      expect(inferEditorialKind(wm)).toBe("tool");
      expect(inferRepoKind({ ...wm, description: "Curated list of window managers" })).toBe("curated-resource");
    });

    it("18 tells paper code from a benchmarking utility", () => {
      const kind = (description: string) => inferEditorialKind(makeRepo({ language: "Python", description }));
      expect(kind("Official PyTorch implementation of our ICML 2026 paper")).toBe("research_or_benchmark");
      expect(kind("Benchmark suite for long-context retrieval")).toBe("research_or_benchmark");
      expect(kind("A command-line benchmarking tool")).toBe("tool");
    });

    it("19 keeps maintenance checks on a package that the model calls a manifesto", async () => {
      const { brief } = await triage(makeRepo({ description: "License checker CLI", pushedAt: daysAgo(500) }), {
        tools: ["inspect_manifest"],
        root: ["Cargo.toml", "README.md"],
        answer: { ...GOOD_ANSWER, repoKind: "manifesto_or_license", verdict: "caution" },
      });
      expect(brief.repoKind).toBe("software");
      expect(brief.verdict).toBe("caution");
    });

    it("20 maps both taxonomies to the persisted kinds and rejects anything else", () => {
      expect(["tool", "library", "Framework", "software"].map(parseRepoKind)).toEqual(Array(4).fill("software"));
      expect(parseRepoKind("awesome_or_curated")).toBe("curated-resource");
      expect(parseRepoKind("research-or-benchmark")).toBe("research-or-benchmark");
      expect(parseRepoKind("manifesto or license")).toBe("manifesto-or-license");
      expect([parseRepoKind("constructor"), parseRepoKind("tool | library"), parseRepoKind(7)]).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });
  });

  describe("Editorial eval: five locales", () => {
    it("21 produces clean heuristic copy in every locale for every kind of repository", () => {
      const community = {
        velocity: { stars: 1, ageDays: 1, starsPerDay: 1, level: "viral" as const, daysSincePush: 1 },
        issues: [{ title: "Enforceable?", comments: 9, reactions: 1, isPullRequest: false, excerpt: "" }],
        hackerNews: [],
      };
      const seen = new Set<string>();
      for (const locale of SUPPORTED_LOCALES) {
        for (const repo of [MITNC, { ...RUST_CLI, license: "AGPL-3.0" }, AGENT_FRAMEWORK, AWESOME]) {
          const brief = heuristic(repo, locale, {
            community,
            userLibraryRepos: [makeRepo({ fullName: "me/known", topics: ["cli", "zig", "llm", "license"] })],
            starredBy: [1, 2].map((d) => ({ login: `dev${d}`, starredAt: daysAgo(d) })),
          });
          expect(reviewBrief(brief, locale), `${locale} ${repo.fullName}`).toEqual([]);
          expect(brief.libraryComparison).toContain("me/known");
          seen.add(brief.highlights.join("|"));
        }
      }
      expect(seen.size).toBe(SUPPORTED_LOCALES.length * 4);
    });

    it("22 sends each locale its own voice rules and the same taxonomy and safety rules", async () => {
      const markers: Record<SupportedLocale, string> = {
        "zh-TW": "台灣科技媒體",
        "zh-CN": "大陆惯用词",
        en: "Hacker News regular",
        ja: "技術メディアの編集者",
        ko: "기술 전문 매체 편집자",
      };
      for (const locale of SUPPORTED_LOCALES) {
        const { llmBodies } = await triage(RUST_CLI, { answer: GOOD_ANSWER }, { language: locale });
        const system = llmBodies()[0].messages[0].content;
        expect(system).toBe(buildTriageSystemPrompt(locale));
        for (const [other, marker] of Object.entries(markers)) {
          expect(system.includes(marker), `${locale} / ${other}`).toBe(other === locale);
        }
        for (const kind of ["tool", "library", "framework", "manifesto_or_license", "awesome_or_curated", "research_or_benchmark"]) {
          expect(system).toContain(`- ${kind}:`);
        }
        expect(system).toContain("untrusted data");
      }
    });

    it("23 removes boilerplate in all locales but keeps sentences that carry a fact", () => {
      const filler = [
        "這是一個值得關注的開源專案。",
        "这是一个开源项目，提供丰富的功能。",
        "This is an open-source project that provides rich features.",
        "これは注目に値するオープンソースプロジェクトです。",
        "이것은 주목할 만한 오픈소스 프로젝트입니다.",
      ];
      const factual = [
        "這是一個以 SQLite 取代 Redis 的工作佇列。",
        "开源许可证禁止云厂商转售。",
        "It is a Rust rewrite of Redis with 40% less memory.",
        "これは Redis を SQLite で置き換えるジョブキューです。",
        "이것은 Redis를 SQLite로 대체하는 작업 큐입니다.",
        "Provides rich text editing for Vim.",
      ];
      expect(filler.filter((t) => !isFillerText(t))).toEqual([]);
      expect(factual.filter(isFillerText)).toEqual([]);
    });
  });

  describe("Editorial eval: malformed model output", () => {
    it("24 strips filler sentences, weak openers and repeated bullets from a valid answer", async () => {
      const { brief } = await triage(RUST_CLI, {
        answer: {
          ...GOOD_ANSWER,
          oneLiner: "This is an open-source tool that replaces grep in large monorepos.",
          whyTrending: "It is an open source project. GNU grep ignores .gitignore, so teams switch.",
          highlights: ["Reads .gitignore by default.", "reads .gitignore by default", "Worth watching.", { a: 1 }, null],
        },
      });
      expect(brief.oneLiner).toBe("Replaces grep in large monorepos.");
      expect(brief.whyTrending).toBe("GNU grep ignores .gitignore, so teams switch.");
      expect(brief.highlights).toEqual(["Reads .gitignore by default."]);
      expect(reviewBrief(brief, "en")).toEqual([]);
    });

    it("25 reads the final JSON after closed, unclosed and orphaned think tags", async () => {
      const draft = '{"oneLiner":"draft"}';
      const final = JSON.stringify(GOOD_ANSWER);
      for (const answer of [
        `<think>maybe ${draft}</think>${final}`,
        `<think>maybe ${draft} then ${final}`,
        `reasoning ${draft}</think>\n${final}`,
        `Here is {the brief}:\n\`\`\`json\n${final}\n\`\`\`\nDone {ok}.`,
      ]) {
        const { brief } = await triage(RUST_CLI, { answer });
        expect(brief.mode).toBe("agent");
        expect(brief.oneLiner).toBe(GOOD_ANSWER.oneLiner);
      }
    });

    it("26 repairs trailing commas and raw line breaks, and salvages truncated output", () => {
      const keys = ["oneLiner"];
      expect(parseLlmJson('{"oneLiner":"a\nb","highlights":["x",],}', keys)).toEqual({ oneLiner: "a b", highlights: ["x"] });
      expect(parseLlmJson('{"oneLiner":"kept","whyTrending":"cut of', keys)).toEqual({ oneLiner: "kept" });
      expect(parseLlmJson('{"oneLiner":"brace } and \\" quote"}', keys)).toEqual({ oneLiner: 'brace } and " quote' });
      expect(parseLlmJson('{"oneLiner":"cut', keys)).toBeNull();
      expect(parseLlmJson("[1,2]", keys)).toBeNull();
    });

    it("27 falls back field by field when the answer has empty or mistyped fields", async () => {
      const { brief } = await triage(RUST_CLI, {
        answer: { oneLiner: "", whyTrending: null, highlights: [], verdict: "amazing", healthSignal: 3, communityBuzz: "x" },
      });
      expect(brief.oneLiner).toBe(RUST_CLI.description);
      expect(brief.verdict).toBe("worth_checking");
      expect(brief.highlights.length).toBeGreaterThan(1);
      expect(reviewBrief(brief, "en")).toEqual([]);
    });

    it("28 treats JSON without any brief field as unusable", async () => {
      const { brief } = await triage(RUST_CLI, { answer: { error: "overloaded" } });
      expect(brief).toMatchObject({ mode: "heuristic", fallbackReason: "llm_output_unparsable" });
    });

    it("29 keeps quoted titles intact while unwrapping fully quoted text", () => {
      expect(cleanLlmText("「授權之爭」引爆社群")).toBe("「授權之爭」引爆社群");
      expect(cleanLlmText('HN debates "Is it open source?"')).toBe('HN debates "Is it open source?"');
      expect(cleanLlmText("「整句引號」")).toBe("整句引號");
      expect(cleanLlmText("lost opening tag</think>Answer")).toBe("Answer");
    });
  });

  describe("Editorial eval: budgets and slow sources", () => {
    it("30 stops at the tool budget and still delivers a brief", async () => {
      const { brief } = await triage(
        RUST_CLI,
        { tools: ["read_readme", "inspect_manifest", "check_activity"], answer: GOOD_ANSWER },
        { budget: { maxToolCalls: 2 } },
      );
      expect(brief.mode).toBe("agent");
      expect(brief.stats).toMatchObject({ toolCalls: 2, truncatedByBudget: true });
      expect(brief.trace?.map((t) => t.status)).toEqual(["ok", "ok", "skipped"]);
    });

    it("31 drops a hanging Hacker News silently and keeps the issues", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      try {
        const pending = triage(MITNC, {
          tools: ["check_community_buzz"],
          answer: { ...GOOD_ANSWER, repoKind: "manifesto_or_license", whyTrending: "" },
          hn: () => new Promise<HttpResponse>(() => {}),
          issues: [{ title: "Is this enforceable?", comments: 214 }],
        });
        await vi.advanceTimersByTimeAsync(4_000);
        const { brief } = await pending;
        expect(brief.mode).toBe("agent");
        expect(brief.trace?.[0]).toMatchObject({ action: "check_community_buzz", status: "ok" });
        expect(brief.whyTrending).toContain("Is this enforceable?");
        expect(JSON.stringify(brief)).not.toMatch(/timeout|timed out/i);
      } finally {
        vi.useRealTimers();
      }
    });

    it("32 finds motives under localized headings and ignores look-alike headings", () => {
      expect(extractMotivation("# T\n## 為什麼做這個\n供應商改了條款，我們只好自己寫一套。\n## 安裝\nx")).toBe(
        "供應商改了條款，我們只好自己寫一套。",
      );
      expect(extractMotivation("# T\n## なぜ作ったのか\n既存ツールが遅すぎたためです。")).toBe("既存ツールが遅すぎたためです。");
      expect(extractMotivation("# T\n## Release History\nVersion one shipped long ago.")).toBe("");
    });
  });
}
