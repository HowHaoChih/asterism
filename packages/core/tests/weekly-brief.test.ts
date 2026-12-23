import { afterEach, describe, expect, it, vi } from "vitest";
import { LlmClient, LlmClientError } from "../src/llm.ts";
import type { Decision, Repo, StarEvent, Tastemaker } from "../src/types.ts";
import {
  buildWeeklyBriefDeterministic,
  renderWeeklyBriefMarkdown,
  synthesizeWeeklyBriefWithLlm,
  type LlmPort,
  type WeeklyBriefInput,
  type WeeklyBriefLocale,
  type WeeklyBriefReleaseInput,
} from "../src/weeklyBrief.ts";

const NOW = new Date("2026-12-22T00:00:00.000Z");
const LOCALES: WeeklyBriefLocale[] = ["en", "zh-TW", "zh-CN", "ja", "ko"];
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

function repo(fullName: string, over: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: `About ${fullName}`,
    language: "Rust",
    stars: 5000,
    topics: [],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: ago(1),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...over,
  };
}
const byName = (...list: Repo[]) => Object.fromEntries(list.map((r) => [r.fullName, r]));
const star = (login: string, name: string, days: number, starsWhenSeen: number | null = null): StarEvent => ({
  login,
  repo: name,
  starredAt: ago(days),
  starsWhenSeen,
});
const decide = (name: string, decision: "keep" | "skip", days: number): Record<string, Decision> => ({
  [name]: { repo: name, decision, decidedAt: ago(days) },
});
const release = (fullName: string, over: Partial<WeeklyBriefReleaseInput> = {}): WeeklyBriefReleaseInput => ({
  fullName,
  tagName: "v1.2.0",
  publishedAt: ago(1),
  impact: "minor",
  url: `https://github.com/${fullName}/releases/tag/v1.2.0`,
  ...over,
});
const input = (over: Partial<WeeklyBriefInput> = {}): WeeklyBriefInput => ({
  events: [],
  repos: {},
  locale: "en",
  now: NOW,
  ...over,
});
const build = (over: Partial<WeeklyBriefInput> = {}) => buildWeeklyBriefDeterministic(input(over));
const names = (items: Array<{ fullName: string }>) => items.map((i) => i.fullName);

/** acme/engine: 3 curators; acme/tiny: 1 curator; "mcp" rises from 1 to 4 signals. */
function busyWeek(over: Partial<WeeklyBriefInput> = {}): WeeklyBriefInput {
  return input({
    repos: byName(
      repo("acme/engine", { stars: 12_300, topics: ["mcp"], language: "TypeScript" }),
      repo("acme/tiny", { stars: 180, topics: ["mcp-server"] }),
      repo("old/thing", { topics: ["mcp"] }),
    ),
    events: [
      star("alice", "acme/engine", 3, 12_000),
      star("bob", "acme/engine", 2, 12_100),
      star("carol", "acme/engine", 1, 12_200),
      star("alice", "acme/tiny", 1, 150),
      star("bob", "old/thing", 9),
    ],
    releases: [release("acme/engine", { tagName: "v2.0.0", impact: "major" })],
    ...over,
  });
}

describe("empty periods", () => {
  it.each(LOCALES)("produces a complete quiet brief in %s", (locale) => {
    const r = build({ locale });
    expect(r).toMatchObject({
      mode: "deterministic",
      locale,
      topConsensus: [],
      hiddenGems: [],
      topicShifts: [],
      topCurators: [],
      notableReleases: [],
      dormantRevisit: [],
      stats: { totalSignals: 0, uniqueRepos: 0, keptCount: 0, skippedCount: 0, activeCurators: 0 },
    });
    expect(r.headline).not.toBe("");
    expect(r.executiveSummary).not.toBe("");
    expect(renderWeeklyBriefMarkdown(r)).not.toMatch(/^## |undefined|NaN/m);
  });

  it("covers exactly the seven days before now", () => {
    const r = build();
    expect(r.periodStart).toBe("2026-12-15T00:00:00.000Z");
    expect(r.periodEnd).toBe("2026-12-22T00:00:00.000Z");
  });

  it("still leads with a release when nobody starred anything", () => {
    const r = build({ releases: [release("acme/engine")] });
    expect(r.headline).toBe("acme/engine ships v1.2.0");
    expect(r.executiveSummary).toContain("starred nothing new");
  });
});

describe("signals and noise", () => {
  it("includes the end of the window and excludes its start, the future and invalid dates", () => {
    const r = build({
      events: [
        star("a", "x/end", 0),
        star("a", "x/start", 7),
        star("a", "x/future", -1),
        { ...star("a", "x/bad", 1), starredAt: "not a date" },
        star("a", "no-owner", 1),
      ],
    });
    expect(r.stats).toMatchObject({ totalSignals: 1, uniqueRepos: 1 });
    expect(r.topCurators[0].standoutRepo).toBe("x/end");
  });

  it("drops curators starring their own repositories", () => {
    const r = build({ repos: byName(repo("Alice/lib")), events: [star("alice", "Alice/lib", 1), star("bob", "Alice/lib", 1)] });
    expect(r.stats.totalSignals).toBe(1);
    expect(r.topConsensus).toEqual([]);
  });

  it("never counts the user as a curator, nor recommends what they already starred", () => {
    const events = [star("me", "x/y", 5), star("a", "x/y", 1), star("b", "x/y", 1)];
    const r = build({ me: "Me", repos: byName(repo("x/y")), events });
    expect(r.stats).toMatchObject({ totalSignals: 2, activeCurators: 2 });
    expect(r.topConsensus).toEqual([]);
  });

  it("keeps skipped repositories out of every section, whatever their casing", () => {
    const base = busyWeek({ repoUsageStatus: {} });
    const r = buildWeeklyBriefDeterministic({
      ...base,
      decisions: { ...decide("ACME/Engine", "skip", 1), ...decide("acme/tiny", "skip", 20) },
    });
    const { stats, periodStart: _s, ...rest } = r;
    expect(JSON.stringify(rest)).not.toMatch(/acme/i);
    expect(stats).toMatchObject({ totalSignals: 0, skippedCount: 1 });
  });

  it("counts only this week's decisions", () => {
    const r = build({ decisions: { ...decide("a/a", "keep", 2), ...decide("a/b", "keep", 30), ...decide("a/c", "skip", 3) } });
    expect(r.stats).toMatchObject({ keptCount: 1, skippedCount: 1 });
  });

  it("ignores untracked people when the curator list is known", () => {
    const tastemakers: Tastemaker[] = [{ login: "Alice", note: "", weight: 1 }];
    const r = build({ tastemakers, events: [star("alice", "x/y", 1), star("stranger", "x/y", 1)] });
    expect(r.stats).toMatchObject({ totalSignals: 1, activeCurators: 1 });
    expect(r.topCurators[0].login).toBe("Alice");
  });

  it("merges repeated stars and different casing of the same repository", () => {
    const r = build({
      repos: byName(repo("Acme/Engine")),
      events: [star("a", "acme/engine", 2), star("A", "Acme/Engine", 1), star("b", "ACME/ENGINE", 1)],
    });
    expect(r.stats).toMatchObject({ totalSignals: 2, uniqueRepos: 1, activeCurators: 2 });
    expect(names(r.topConsensus)).toEqual(["Acme/Engine"]);
  });
});

describe("consensus and gems", () => {
  it("ranks by number of curators, caps at five and explains the pick", () => {
    const repos = Array.from({ length: 7 }, (_, i) => repo(`x/r${i}`));
    const events = repos.flatMap((r, i) => Array.from({ length: i + 1 }, (_, c) => star(`c${c}`, r.fullName, 2)));
    const r = build({ repos: byName(...repos), events });
    expect(names(r.topConsensus)).toEqual(["x/r6", "x/r5", "x/r4", "x/r3", "x/r2"]);
    expect(r.topConsensus[0].starredBy).toHaveLength(7);
    expect(r.topConsensus[0].reason).toBe("7 curators starred it within 1 day");
  });

  it("reports star growth since the first sighting, and omits it when unknown", () => {
    const r = buildWeeklyBriefDeterministic(busyWeek());
    expect(r.topConsensus[0]).toMatchObject({ fullName: "acme/engine", stars: 12_300, starsDelta: 300, language: "TypeScript" });
    const unknown = build({ repos: byName(repo("x/y")), events: [star("a", "x/y", 1), star("b", "x/y", 1)] });
    expect(unknown.topConsensus[0]).not.toHaveProperty("starsDelta");
  });

  it("survives repositories without metadata", () => {
    const r = build({ events: [star("a", "x/y", 1, 40), star("b", "x/y", 1, 42)] });
    expect(r.topConsensus[0]).toMatchObject({ stars: 42, language: "", description: "", url: "https://github.com/x/y" });
  });

  it("only takes gems inside the star range that a single curator found", () => {
    const r = build({
      repos: byName(
        repo("x/gem", { stars: 200 }),
        repo("x/huge", { stars: 90_000 }),
        repo("x/shared", { stars: 200 }),
        repo("x/dotfiles", { stars: 200 }),
        repo("x/awesome-list", { stars: 200 }),
      ),
      events: [
        star("a", "x/gem", 1, 120),
        star("a", "x/huge", 1),
        star("a", "x/shared", 1),
        star("b", "x/shared", 40),
        star("b", "x/dotfiles", 1),
        star("c", "x/awesome-list", 1),
      ],
    });
    expect(names(r.hiddenGems)).toEqual(["x/gem"]);
    expect(r.hiddenGems[0]).toMatchObject({ starsDelta: 80, starredBy: ["a"], reason: "Spotted by a alone (120 stars)" });
  });

  it("honours custom gem rules and caps gems at five", () => {
    const repos = Array.from({ length: 8 }, (_, i) => repo(`x/g${i}`, { stars: 3000 }));
    const events = repos.map((r, i) => star(`c${i}`, r.fullName, 1));
    expect(build({ repos: byName(...repos), events }).hiddenGems).toEqual([]);
    expect(build({ repos: byName(...repos), events, gems: { maxStars: 4000 } }).hiddenGems).toHaveLength(5);
  });
});

describe("topic shifts", () => {
  it("compares with the previous seven days and merges topic aliases", () => {
    const [shift] = buildWeeklyBriefDeterministic(busyWeek()).topicShifts;
    expect(shift).toEqual({
      topic: "mcp",
      thisWeekCount: 4,
      prevWeekCount: 1,
      delta: 3,
      sampleRepos: ["acme/engine", "acme/tiny"],
    });
  });

  it("ignores falling, flat, generic and one-off topics, and stars older than two weeks", () => {
    const r = build({
      repos: byName(
        repo("x/flat", { topics: ["wasm", "hacktoberfest", "macos"] }),
        repo("x/once", { topics: ["zig"] }),
        repo("x/up", { topics: ["sqlite", "macos", "hacktoberfest"] }),
      ),
      events: [
        ...["a", "b"].flatMap((l) => [star(l, "x/flat", 1), star(l, "x/flat", 8)]),
        star("a", "x/once", 1),
        star("a", "x/up", 1),
        star("b", "x/up", 1),
        star("a", "x/up", 15),
      ],
    });
    expect(r.topicShifts.map((s) => [s.topic, s.prevWeekCount])).toEqual([["sqlite", 0]]);
  });

  it("falls back to the language only for repositories without topics", () => {
    const r = build({
      repos: byName(repo("x/a", { language: "Zig" }), repo("x/b", { language: "Rust", topics: ["sqlite"] })),
      events: ["a", "b"].flatMap((l) => [star(l, "x/a", 1), star(l, "x/b", 1)]),
    });
    expect(r.topicShifts.map((s) => s.topic).sort()).toEqual(["sqlite", "zig"]);
  });

  it("returns the five fastest risers in order", () => {
    const topics = ["sqlite", "wasm", "zig", "mcp", "llm", "vue"];
    const repos = topics.map((topic, i) => repo(`x/t${i}`, { topics: [topic] }));
    const events = repos.flatMap((r, i) => Array.from({ length: i + 2 }, (_, c) => star(`c${c}`, r.fullName, 1)));
    expect(build({ repos: byName(...repos), events }).topicShifts.map((s) => s.delta)).toEqual([7, 6, 5, 4, 3]);
  });
});

describe("curators, releases and revisits", () => {
  it("puts consensus hits before raw volume and carries profile data", () => {
    const tastemakers: Tastemaker[] = ["alice", "bob", "loud"].map((login) => ({ login, note: "", weight: 1 }));
    tastemakers[0].displayName = "Alice A.";
    tastemakers[0].avatarUrl = "https://avatars.example/a";
    const r = build({
      tastemakers,
      events: [
        star("alice", "x/hit", 1),
        star("alice", "x/other", 1),
        star("bob", "x/hit", 1),
        ...Array.from({ length: 9 }, (_, i) => star("loud", `x/n${i}`, 1)),
      ],
    });
    expect(r.topCurators.map((c) => [c.login, c.signalCount, c.consensusHits])).toEqual([
      ["alice", 2, 1],
      ["bob", 1, 1],
      ["loud", 9, 0],
    ]);
    expect(r.topCurators[0]).toMatchObject({ displayName: "Alice A.", avatarUrl: "https://avatars.example/a", standoutRepo: "x/hit" });
  });

  it("ranks releases by impact, keeps one per repository and drops old ones", () => {
    const r = build({
      releases: [
        release("x/patch", { impact: "patch" }),
        release("x/minor", { excerpt: "  Faster\nstartup " }),
        release("x/minor", { impact: "patch", tagName: "v1.2.1" }),
        release("x/breaking", { hasBreakingChanges: true }),
        release("x/first", { impact: "initial", isMajorVersion: true, publishedAt: ago(2) }),
        release("x/old", { impact: "major", publishedAt: ago(8) }),
        release("x/undated", { publishedAt: "" }),
      ],
    });
    expect(r.notableReleases.map((x) => [x.fullName, x.impact])).toEqual([
      ["x/breaking", "minor"],
      ["x/first", "major"],
      ["x/minor", "minor"],
      ["x/patch", "patch"],
    ]);
    expect(r.notableReleases[2].excerpt).toBe("Faster startup");
    expect(r.notableReleases[0]).not.toHaveProperty("excerpt");
  });

  it("revisits unread and dormant library items, unread first, at most three", () => {
    const decisions = Object.assign({}, ...["unread", "used", "fresh", "gone", "stale", "stale2"].map((n) => decide(`x/${n}`, "keep", n === "fresh" ? 3 : 60)));
    const r = build({
      decisions,
      repoUsageStatus: { "x/used": "using", "x/stale": "using", "x/stale2": "reference" },
      repos: byName(
        repo("x/unread", { stars: 10 }),
        repo("x/used"),
        repo("x/fresh"),
        repo("x/gone", { archived: true }),
        repo("x/stale", { pushedAt: ago(400), stars: 900 }),
        repo("x/stale2", { pushedAt: ago(200), stars: 800 }),
      ),
    });
    expect(names(r.dormantRevisit)).toEqual(["x/unread", "x/stale", "x/stale2"]);
    expect(r.dormantRevisit.map((d) => d.reason)).toEqual([
      "Saved 60 days ago and still in your to-read pile",
      "In your library, with no push for 400 days",
      "In your library, with no push for 200 days",
    ]);
  });

  it("does not claim anything is unread without usage data", () => {
    expect(build({ decisions: decide("x/y", "keep", 60), repos: byName(repo("x/y")) }).dormantRevisit).toEqual([]);
  });
});

describe("localized narrative", () => {
  const headlines: Record<WeeklyBriefLocale, string> = {
    en: "3 curators converge on acme/engine as “mcp” heats up",
    "zh-TW": "3 位策展人同時看上 acme/engine，「mcp」主題升溫",
    "zh-CN": "3 位策展人同时看上 acme/engine，“mcp”主题升温",
    ja: "3 人のキュレーターが acme/engine に注目、「mcp」も上昇中",
    ko: "큐레이터 3명이 함께 고른 acme/engine, ‘mcp’ 주제도 상승세",
  };
  it.each(LOCALES)("writes a specific headline and summary in %s", (locale) => {
    const r = buildWeeklyBriefDeterministic(busyWeek({ locale }));
    expect(r.headline).toBe(headlines[locale]);
    for (const fact of ["acme/engine", "12,300", "mcp"]) expect(r.executiveSummary).toContain(fact);
  });

  it("is deterministic regardless of event order and leaves the input untouched", () => {
    const a = busyWeek();
    const copy = structuredClone(a);
    const first = buildWeeklyBriefDeterministic(a);
    expect(a).toEqual(copy);
    expect(buildWeeklyBriefDeterministic({ ...a, events: [...a.events].reverse() })).toEqual(first);
  });

  it("uses singular nouns and falls through to gems and plain activity", () => {
    const gem = build({ repos: byName(repo("x/y", { stars: 50 })), events: [star("a", "x/y", 1)] });
    expect(gem.headline).toBe("The find of the week is x/y, still at 50 stars");
    expect(gem.executiveSummary).toContain("1 curator left 1 signal on 1 repository");
    const plain = build({ repos: byName(repo("x/y")), events: [star("a", "x/y", 1)] });
    expect(plain.headline).toBe("1 signal across 1 repository, and no consensus yet");
  });
});

describe("LLM polish", () => {
  afterEach(() => void vi.useRealTimers());

  const reply = (headline: string, executiveSummary: string): LlmPort => ({
    complete: async () => ({ content: JSON.stringify({ headline, executiveSummary }) }),
  });
  const GOOD_HEAD = "Broad agreement: acme/engine wins the week";
  const GOOD_SUM = "acme/engine drew 3 curators and now holds 12,300 stars. Interest in mcp grew from 1 to 4 signals.";

  it("replaces only the headline and the summary", async () => {
    const base = buildWeeklyBriefDeterministic(busyWeek());
    const r = await synthesizeWeeklyBriefWithLlm(busyWeek(), reply(GOOD_HEAD, GOOD_SUM));
    expect(r).toEqual({ ...base, mode: "llm", headline: GOOD_HEAD, executiveSummary: GOOD_SUM });
  });

  it("accepts fenced JSON after a thinking block and ignores extra fields", async () => {
    const body = JSON.stringify({ headline: GOOD_HEAD, executiveSummary: GOOD_SUM, stats: { totalSignals: 999 } });
    const llm: LlmPort = { complete: async () => ({ content: `<think>{hm}</think>\n\`\`\`json\n${body}\n\`\`\`` }) };
    const r = await synthesizeWeeklyBriefWithLlm(busyWeek(), llm);
    expect(r.mode).toBe("llm");
    expect(r.stats.totalSignals).toBe(4);
  });

  // The local copy is grounded by construction, so the fact check must let it through.
  const scenarios: Record<string, Partial<WeeklyBriefInput>> = {
    busy: {},
    gemOnly: { events: [star("alice", "acme/tiny", 1, 150)] },
    noConsensus: { events: [star("alice", "acme/engine", 1), star("bob", "old/thing", 9)], releases: [] },
    releaseOnly: { events: [] },
  };
  it.each(LOCALES.flatMap((l) => Object.keys(scenarios).map((s) => [l, s] as const)))(
    "accepts grounded %s text (%s)",
    async (locale, name) => {
      const week = busyWeek({ ...scenarios[name], locale });
      const base = buildWeeklyBriefDeterministic(week);
      const r = await synthesizeWeeklyBriefWithLlm(week, reply(base.headline, base.executiveSummary));
      expect(r).toEqual({ ...base, mode: "llm" });
    },
  );

  it.each([
    ["an unknown repository", "evil/rocket beats acme/engine", GOOD_SUM],
    ["a known name under another owner", "evil/engine wins the week", GOOD_SUM],
    ["an unknown project name", "acme/engine leaves TurboDB behind", GOOD_SUM],
    ["an invented star count", GOOD_HEAD, GOOD_SUM.replace("12,300", "98,000")],
    ["a real number used as stars", GOOD_HEAD, GOOD_SUM.replace("12,300", "180")],
    ["an invented curator count", GOOD_HEAD, GOOD_SUM.replace("3 curators", "4 curators")],
    ["a rounded number", GOOD_HEAD, GOOD_SUM.replace("12,300", "12k")],
    ["a percentage", GOOD_HEAD, GOOD_SUM.replace("from 1 to 4 signals", "by 300%")],
    ["a spelled-out number", GOOD_HEAD, GOOD_SUM.replace("3 curators", "forty curators")],
    ["a link", GOOD_HEAD, `${GOOD_SUM} See https://evil.example.`],
    ["an unknown account", GOOD_HEAD, GOOD_SUM.replace("3 curators", "@mallory")],
    ["a headline without any fact", "Another exciting week in open source", GOOD_SUM],
    ["a one-sentence summary", GOOD_HEAD, "acme/engine leads the week."],
    ["an empty headline", " ", GOOD_SUM],
    ["the wrong language", "acme/engine 本週勝出", GOOD_SUM],
  ])("discards text with %s", async (_what, headline, summary) => {
    expect(await synthesizeWeeklyBriefWithLlm(busyWeek(), reply(headline, summary))).toEqual(
      buildWeeklyBriefDeterministic(busyWeek()),
    );
  });

  it("discards unknown names and spelled-out counts in Chinese", async () => {
    const week = busyWeek({ locale: "zh-TW" });
    const tail = "「mcp」訊號從 1 個增加到 4 個。";
    const mode = async (lead: string) => (await synthesizeWeeklyBriefWithLlm(week, reply("acme/engine 本週勝出", lead + tail))).mode;
    expect(await mode("acme/engine 獲得 3 位策展人收藏。")).toBe("llm");
    expect(await mode("acme/engine 擊敗了 bun。")).toBe("deterministic");
    expect(await mode("acme/engine 獲得五十位策展人收藏。")).toBe("deterministic");
  });

  it.each([
    ["rejects", async () => Promise.reject(new LlmClientError("quota", "quota"))],
    ["returns prose", async () => ({ content: "Sure! Here is your brief." })],
    ["returns the wrong shape", async () => ({ content: '{"headline":1}' })],
    ["returns null JSON", async () => ({ content: "null" })],
    ["returns nothing", async () => undefined as unknown as { content: string }],
    ["throws synchronously", () => { throw new Error("boom"); }],
  ] as Array<[string, LlmPort["complete"]]>)("falls back when the model %s", async (_what, complete) => {
    expect((await synthesizeWeeklyBriefWithLlm(busyWeek(), { complete })).mode).toBe("deterministic");
  });

  it("does not call a missing, disabled or unnecessary model", async () => {
    const complete = vi.fn<LlmPort["complete"]>();
    expect((await synthesizeWeeklyBriefWithLlm(busyWeek(), null)).mode).toBe("deterministic");
    await synthesizeWeeklyBriefWithLlm(busyWeek(), { enabled: false, complete });
    await synthesizeWeeklyBriefWithLlm(input(), { complete });
    await synthesizeWeeklyBriefWithLlm(busyWeek(), { complete }, { signal: AbortSignal.abort() });
    expect(complete).not.toHaveBeenCalled();
  });

  it("gives up on a hanging model after the timeout and cancels the request", async () => {
    vi.useFakeTimers();
    let seen: AbortSignal | undefined;
    const llm: LlmPort = { complete: ({ signal }) => ((seen = signal), new Promise(() => {})) };
    const pending = synthesizeWeeklyBriefWithLlm(busyWeek(), llm, { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).mode).toBe("deterministic");
    expect(seen?.aborted).toBe(true);
  });

  it("returns the local brief when aborted mid-flight", async () => {
    const controller = new AbortController();
    const llm: LlmPort = { complete: () => (controller.abort(), new Promise(() => {})) };
    expect((await synthesizeWeeklyBriefWithLlm(busyWeek(), llm, { signal: controller.signal })).mode).toBe("deterministic");
  });

  it("works with the real LlmClient over a fake HTTP port", async () => {
    const request = vi.fn(async () => ({
      status: 200,
      headers: {},
      text: JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ headline: GOOD_HEAD, executiveSummary: GOOD_SUM }) }, finish_reason: "stop" }],
      }),
    }));
    const client = new LlmClient({
      http: { request },
      apiKey: "test",
      config: {
        providerPreset: "custom",
        protocol: "openai-chat",
        baseUrl: "https://llm.example/v1",
        model: "m",
        maxTokens: 500,
        tokenParam: "max_tokens",
        extraJson: "",
      },
    });
    expect((await synthesizeWeeklyBriefWithLlm(busyWeek(), client)).mode).toBe("llm");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("renderWeeklyBriefMarkdown", () => {
  const full = (locale: WeeklyBriefLocale) =>
    busyWeek({ locale, decisions: decide("x/stale", "keep", 60), repos: { ...busyWeek().repos, ...byName(repo("x/stale", { pushedAt: ago(400) })) } });

  it.each(LOCALES)("renders all six sections in %s", (locale) => {
    const out = renderWeeklyBriefMarkdown(buildWeeklyBriefDeterministic(full(locale)));
    expect(out.match(/^## /gm)).toHaveLength(6);
    expect(out).toContain("2026-12-15 – 2026-12-22");
    expect(out).toContain("**[acme/engine](https://github.com/acme/engine)** · TypeScript · ★ 12,300 (+300)");
    expect(out).not.toMatch(/undefined|NaN|\n{3}/);
    if (locale !== "en") expect(out).not.toMatch(/Curator|Starred by|This week/);
  });

  it("renders topics as a table and links curators and releases", () => {
    const out = renderWeeklyBriefMarkdown(buildWeeklyBriefDeterministic(full("en")));
    expect(out).toContain("| mcp | 4 | 1 | +3 | [acme/engine](https://github.com/acme/engine), [acme/tiny](https://github.com/acme/tiny) |");
    expect(out).toContain("- **[@alice](https://github.com/alice)** · 2 signals, 1 consensus hit");
    expect(out).toContain("- **[acme/engine v2.0.0](https://github.com/acme/engine/releases/tag/v1.2.0)** · Major");
    expect(out).toContain("Compiled locally");
  });

  it("neutralizes markup, line breaks and unsafe links in repository data", () => {
    const evil = repo("x/y", { description: "- a | b\n# <img src=x> [z](javascript:1) `c`", htmlUrl: "javascript:alert(1)" });
    const out = renderWeeklyBriefMarkdown(build({ repos: byName(evil), events: [star("a", "x/y", 1), star("b", "x/y", 1)] }));
    expect(out).toContain("\\- a \\| b \\# \\<img src\\=x\\> \\[z\\](javascript:1) \\`c\\`");
    expect(out).toContain("[x/y](https://github.com/x/y)");
    expect(out).not.toContain("](javascript:alert");
  });

  const describedAs = (description: string) =>
    renderWeeklyBriefMarkdown(
      build({ repos: byName(repo("x/y", { description })), events: [star("a", "x/y", 1), star("b", "x/y", 1)] }),
    );

  it.each([
    [":books: List of awesome courses", "List of awesome courses"],
    [":sparkles::rocket: Fast :zap:, small :+1:.", "Fast, small."],
    ["好用的工具:rocket:，支援 macOS \uF8FF", "好用的工具，支援 macOS"],
  ])("strips emoji shortcodes from %j", (raw, expected) => {
    expect(describedAs(raw).split("\n")).toContain(`   ${expected}\\`);
  });

  it.each([
    "Daily at 12:30, resets 12:30:45",
    "Docs at https://example.com:8080/a and http://localhost:3000/:id:/edit",
    "A faster std::vector, Foo::bar::baz and node:fs:promises",
    "Maps ports :8080:80. Note: small, fast: simple",
  ])("keeps the colons in %j", (text) => {
    expect(describedAs(text).split("\n")).toContain(`   ${text}\\`);
  });

  it("drops a description that was only a shortcode, and leaves the report itself alone", () => {
    const r = build({
      repos: byName(repo("x/y", { description: ":books:" })),
      events: [star("a", "x/y", 1), star("b", "x/y", 1)],
    });
    expect(renderWeeklyBriefMarkdown(r)).toMatch(/★ 5,000\\\n {3}\*2 curators/);
    expect(r.topConsensus[0].description).toBe(":books:");
  });

  it("strips shortcodes from the headline, the summary and release excerpts", () => {
    const r = build({
      releases: [release("x/y", { excerpt: ":bug: Fixes at 12:30" }), release("x/z", { excerpt: ":tada:" })],
    });
    const out = renderWeeklyBriefMarkdown({ ...r, headline: ":tada: Big week", executiveSummary: "Calm :zap: days." });
    expect(out).toMatch(/^# Big week\n/);
    expect(out).toContain("> Calm days.\n");
    expect(out).toContain("· Minor\\\n  Fixes at 12:30\n");
    expect(out).toMatch(/x\/z v1\.2\.0\]\(\S+\)\*\* · Minor\n/);
    expect(out).not.toMatch(/:(?:tada|zap|bug):/);
  });

  const released = (excerpt: string) => {
    const out = renderWeeklyBriefMarkdown(build({ releases: [release("x/y", { excerpt })] }));
    return /· Minor\\\n {2}(.*)\n/.exec(out)?.[1];
  };

  it.each([
    ["**Fast** `run_all()` with `a|b`", "**Fast** `run_all()` with `a|b`"],
    ["**Use `x_y` now**, 支援**粗體**功能", "**Use `x_y` now**, 支援**粗體**功能"],
    ["``a ` b`` and `:zap:` stay", "``a ` b`` and `:zap:` stay"],
    ["`<script>` is code", "`<script>` is code"],
  ])("keeps the code and bold marks of %j", (raw, expected) => {
    expect(released(raw)).toBe(expected);
  });

  it.each([
    ["<img src=x> [z](javascript:1) _a_ *b*", "\\<img src\\=x\\> \\[z\\](javascript:1) \\_a\\_ \\*b\\*"],
    ["**[z](https://e.example)** <b>", "**\\[z\\](https://e.example)** \\<b\\>"],
    ["open ` tick, open **bold", "open \\` tick, open \\*\\*bold"],
    ["`` a ` <b>", "\\`\\` a \\` \\<b\\>"],
    ["\\`<b>`", "\\\\`<b>`"],
    ["2 ** 3 ** 4, src/**/*.ts", "2 \\*\\* 3 \\*\\* 4, src/\\*\\*/\\*.ts"],
    ["***x***", "\\*\\*\\*x\\*\\*\\*"],
    ["- item `a`", "\\- item `a`"],
    ["1. item", "1\\. item"],
  ])("escapes everything else in %j", (raw, expected) => {
    expect(released(raw)).toBe(expected);
  });

  it.each(["`code span`", "**bold text**"])("leaves no half mark when the cut falls inside %j", (mark) => {
    for (let pad = 225; pad < 242; pad++) {
      const out = released(`${"ab ".repeat(80).slice(0, pad)} ${mark} tail tail`)!;
      expect(out).not.toMatch(/\\[`*]/);
      expect(out.match(/`|\*\*/g)?.length ?? 0).toSatisfy((n: number) => n % 2 === 0);
    }
  });
});
