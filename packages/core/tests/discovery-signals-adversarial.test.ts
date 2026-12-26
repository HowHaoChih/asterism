import { beforeAll, describe, expect, it, vi } from "vitest";
// The packs live in the web app; this audit only reads them.
import {
  buildStarterPackTastemakers,
  getStarterPack,
  listStarterPacks,
  STARTER_PACKS,
  STARTER_PACKS_BY_ID,
} from "../../../apps/web/src/store/starterPacks.ts";
import {
  discoverPeople,
  isBotAccount,
  KNOWN_BOT_LOGINS,
  selectSeedReposForCostarrers,
  selectSeedTastemakers,
  type DiscoverPeopleOptions,
} from "../src/discovery.ts";
import { GitHubClient } from "../src/github.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import type { HttpPort, HttpResponse } from "../src/ports.ts";
import {
  applyProfileTimeDecay,
  buildCorpusIdf,
  buildRepoEventIndex,
  buildUserInterestProfile,
  computeConsensus,
  computeGems,
  computeLibraryHealth,
  computeTasteDiff,
  computeTasteFingerprint,
  computeTrending,
  dualTimescaleWeight,
  extractRepoFeatures,
  filterSuggestedPeople,
  isCuratedListRepo,
  isImpracticalRepo,
  isPersonalRepo,
  rerankByOwnerTopicDiversity,
} from "../src/signals.ts";
import type { Decision, Repo, StarEvent, TasteMemory, TastePreference, Tastemaker } from "../src/types.ts";

const NOW = new Date("2026-12-20T00:00:00Z");
const PROTO_KEYS = [
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
] as const;
const BAD_STARS = [NaN, Infinity, -Infinity, -5, 0] as const;

function mkRepo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "Terminal debugger for agent workflows",
    language: "TypeScript",
    stars: 200,
    topics: ["cli", "mcp"],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function catalog(...repos: Repo[]): Record<string, Repo> {
  return Object.fromEntries(repos.map((r) => [r.fullName, r]));
}

function star(login: string, repo: string, starredAt = "2026-12-15T00:00:00Z"): StarEvent {
  return { login, repo, starredAt, starsWhenSeen: 200 };
}

function tm(login: string, weight = 1): Tastemaker {
  return { login, note: "", weight };
}

function rule(kind: "prefer" | "avoid", keywords: string[], id = `${kind}-${keywords[0]}`): TastePreference {
  return { id, label: id, kind, keywords, enabled: true, origin: "manual" };
}

function memory(...preferences: TastePreference[]): TasteMemory {
  return { summary: "", preferences, updatedAt: "2026-12-01T00:00:00Z", source: "manual" };
}

/** Feeds values the types forbid but persisted or remote data can contain. */
function malformed<T>(value: unknown): T {
  return value as T;
}

function expectFinite(value: unknown, path = "result"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} = ${value}`).toBe(true);
  } else if (value instanceof Set) {
    expectFinite([...value], path);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) expectFinite(child, `${path}.${key}`);
  }
}

function expectDescending(items: Array<{ score: number }>): void {
  for (let i = 1; i < items.length; i++) {
    expect(items[i - 1].score).toBeGreaterThanOrEqual(items[i].score);
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let prototypeKeysBefore: string[] = [];
beforeAll(() => {
  prototypeKeysBefore = Object.getOwnPropertyNames(Object.prototype).sort();
});

function expectCleanPrototype(): void {
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(prototypeKeysBefore);
  expect(Object.keys({})).toEqual([]);
}

const LIBRARY = mkRepo("lib/base");
const CANDIDATE = mkRepo("acme/tool");

/** `me` stars lib/base; `antfu` stars lib/base and acme/tool. */
function tasteDiff(
  extra: {
    events?: StarEvent[];
    repos?: Record<string, Repo>;
    tastemakers?: Tastemaker[];
    memory?: TasteMemory;
    opts?: Parameters<typeof computeTasteDiff>[3];
  } = {},
) {
  return computeTasteDiff(
    [star("me", "lib/base"), star("antfu", "lib/base"), star("antfu", "acme/tool"), ...(extra.events ?? [])],
    "me",
    extra.tastemakers ?? [tm("antfu")],
    {
      repos: extra.repos ?? catalog(LIBRARY, CANDIDATE),
      tasteMemory: extra.memory,
      now: NOW,
      ...extra.opts,
    },
  );
}

describe("signals: malformed events", () => {
  it("returns empty results for empty input", () => {
    expect(computeConsensus([])).toEqual([]);
    expect(computeGems([])).toEqual([]);
    expect(computeTasteDiff([], "", []).items).toEqual([]);
    expect(computeTrending([], {})).toEqual({ global: [], tailored: [] });
    expect(computeTasteFingerprint([], {})).toEqual({ languages: [], topics: [], total: 0 });
    expect(computeLibraryHealth([], {})).toEqual([]);
  });

  it.each(["not-a-date", "", "2026-13-45T99:99:99Z", "null"])(
    "ignores the unusable timestamp %j in consensus and gems",
    (bad) => {
      const events = [star("a", "x/y", bad), star("b", "x/y"), star("c", "x/y", "2026-12-16T00:00:00Z")];
      expect(computeConsensus(events, { now: NOW })[0].logins).toEqual(["b", "c"]);
      expect(computeGems([star("a", "x/z", bad)], { now: NOW })).toEqual([]);
    },
  );

  it("keeps 1970 events finite and far below fresh ones", () => {
    const old = "1970-01-01T00:00:00Z";
    const items = computeConsensus(
      [star("a", "old/repo", old), star("b", "old/repo", old), star("a", "new/repo"), star("b", "new/repo")],
      { now: NOW },
    );
    expect(items.map((i) => i.repo)).toEqual(["new/repo", "old/repo"]);
    expectFinite(items);
  });

  it("never gives a future event more than full recency", () => {
    const at = (starredAt: string) =>
      computeConsensus([star("a", "x/y", starredAt), star("b", "x/y", starredAt)], { now: NOW })[0].score;
    expect(at("2099-01-01T00:00:00Z")).toBe(at(NOW.toISOString()));
  });

  it("does not let one 2099 event flatten every other score when `now` is omitted", () => {
    const real = [
      star("a", "one/repo", "2026-01-02T00:00:00Z"),
      star("b", "one/repo", "2026-01-02T00:00:00Z"),
      star("a", "two/repo", "2026-01-20T00:00:00Z"),
      star("b", "two/repo", "2026-01-20T00:00:00Z"),
    ];
    const poison = star("ghosty", "bad/clock", "2099-01-01T00:00:00Z");
    const scores = computeConsensus([...real, poison]).map((i) => [i.repo, i.score]);
    expect(scores).toEqual(computeConsensus(real).map((i) => [i.repo, i.score]));
    expect(scores.every(([, score]) => Number(score) > 0)).toBe(true);

    const gemsOf = (events: StarEvent[]) =>
      computeGems(events, { repos: catalog(mkRepo("g/ideal", { stars: 180 }), mkRepo("g/big", { stars: 990 })) })
        .map((g) => g.repo)
        .filter((repo) => repo.startsWith("g/"));
    const gems = [star("a", "g/ideal", "2026-01-02T00:00:00Z"), star("a", "g/big", "2026-01-03T00:00:00Z")];
    expect(gemsOf(gems)).toEqual(["g/ideal", "g/big"]);
    expect(gemsOf([...gems, poison])).toEqual(["g/ideal", "g/big"]);
  });

  it("stays finite when every event lies in the future", () => {
    const events = [star("a", "x/y", "2099-01-01T00:00:00Z"), star("b", "x/y", "2099-01-02T00:00:00Z")];
    const items = computeConsensus(events);
    expect(items).toHaveLength(1);
    expectFinite(items);
  });

  it("counts duplicated (tastemaker, repo) events once", () => {
    const once = [star("a", "x/y"), star("b", "x/y")];
    const flood = Array.from({ length: 50 }, () => once).flat();
    expect(computeConsensus(flood, { now: NOW })).toEqual(computeConsensus(once, { now: NOW }));
    expect(computeConsensus(Array(50).fill(star("a", "x/y")), { now: NOW })).toEqual([]);
    expect(computeGems(Array(50).fill(star("a", "x/y")), { now: NOW })).toHaveLength(1);
    const twice = tasteDiff({ events: [star("antfu", "acme/tool"), star("me", "lib/base")] });
    expect(twice).toEqual(tasteDiff());
  });

  it("treats Antfu, antfu and ANTFU as one person", () => {
    const events = ["Antfu", "antfu", "ANTFU"].map((login) => star(login, "x/y"));
    expect(computeConsensus(events, { now: NOW })).toEqual([]);
    expect(buildRepoEventIndex(events).groups.get("x/y")?.distinctLogins).toBe(1);
    expect(computeGems(events, { now: NOW })).toHaveLength(1);

    const result = tasteDiff({
      events: [star("ANTFU", "acme/tool")],
      tastemakers: [tm("Antfu"), tm("antfu")],
    });
    expect(result.items[0].logins).toHaveLength(1);
    expect(result.affinities).toHaveLength(1);
  });

  it("applies weights and own-repo exclusion regardless of login case", () => {
    const events = [star("Antfu", "x/y"), star("b", "x/y")];
    const score = (weights: Record<string, number>) => computeConsensus(events, { now: NOW, weights })[0].score;
    expect(score({ antfu: 3 })).toBe(score({ Antfu: 3 }));
    expect(computeGems([star("ANTFU", "antfu/own")], { now: NOW })).toEqual([]);
    expect(tasteDiff({ events: [star("me", "ME/own")] }).items.map((i) => i.repo)).toEqual(["acme/tool"]);
  });

  it("does not let an unparsable date win as the latest star or pass the since filter", () => {
    const withBad = tasteDiff({ events: [star("antfu", "acme/tool", "yesterday")] });
    expect(withBad.items[0].latestStarredAt).toBe("2026-12-15T00:00:00Z");

    const onlyBad = computeTasteDiff(
      [star("me", "lib/base"), star("antfu", "lib/base"), star("antfu", "acme/tool", "yesterday")],
      "me",
      [tm("antfu")],
      { repos: catalog(LIBRARY, CANDIDATE), now: NOW, sinceIso: "2026-12-01T00:00:00Z" },
    );
    expect(onlyBad.items).toEqual([]);
  });

  it("does not let an unparsable library date hide a usable one", () => {
    expect(tasteDiff({ events: [star("me", "lib/base", "yesterday")] })).toEqual(tasteDiff());
  });

  it.each([null, undefined, 42, {}])("skips events whose login or repo is %j", (bad) => {
    const broken = [
      malformed<StarEvent>({ ...star("a", "x/y"), login: bad }),
      malformed<StarEvent>({ ...star("a", "x/y"), repo: bad }),
      malformed<StarEvent>(bad === undefined ? null : bad),
    ];
    const good = [star("a", "x/y"), star("b", "x/y")];
    expect(computeConsensus([...broken, ...good], { now: NOW })).toEqual(computeConsensus(good, { now: NOW }));
    expect(computeGems(broken, { now: NOW })).toEqual([]);
    expect(tasteDiff({ events: broken })).toEqual(tasteDiff());
  });
});

describe("signals: prototype-like names", () => {
  it.each(PROTO_KEYS)("%s as a repo name behaves like any unknown repo", (key) => {
    const events = [star("a", key), star("b", key), star("me", key)];
    const repos = catalog(LIBRARY, CANDIDATE);
    expect(computeConsensus(events, { now: NOW, repos })[0].repo).toBe(key);
    expect(computeGems([star("a", key)], { now: NOW, repos })[0]).toMatchObject({ repo: key, starsWhenSeen: 200 });
    expect(computeTrending([key], repos, { now: NOW })).toEqual({ global: [], tailored: [] });
    expect(computeTasteFingerprint([key], repos)).toEqual({ languages: [], topics: [], total: 0 });
    expect(computeLibraryHealth([key], repos, 1, NOW)).toEqual([]);
    expect(buildUserInterestProfile({ signalRepos: [key], keptRepos: [key], repos }).repoCount).toBe(0);
    expectCleanPrototype();
  });

  it.each(PROTO_KEYS)("%s as a starred repo is never recommended without metadata", (key) => {
    const result = tasteDiff({
      events: [star("antfu", key)],
      memory: memory(rule("prefer", [key, "undefined", "constructor"])),
    });
    expect(result.items.map((i) => i.repo)).toEqual(["acme/tool"]);
    expectFinite(result);
    expectCleanPrototype();
  });

  it.each(PROTO_KEYS)("%s works as a real catalog key, topic and language", (key) => {
    const repos: Record<string, Repo> = JSON.parse(
      `{${JSON.stringify(key)}: ${JSON.stringify(mkRepo(key, { topics: [key], language: key, description: key }))}}`,
    );
    repos["lib/base"] = mkRepo("lib/base", { topics: [key, "cli"], language: key, description: key });
    const events = [star("me", "lib/base"), star("antfu", "lib/base"), star("antfu", key)];
    const result = computeTasteDiff(events, "me", [tm("antfu")], { repos, now: NOW });
    expect(result.items.map((i) => i.repo)).toEqual([key]);
    expect(result.items[0].matchedTopics).toContain(key.toLowerCase());
    expectFinite(result);

    const fingerprint = computeTasteFingerprint([key, "lib/base"], repos);
    expect(fingerprint.languages).toEqual([{ label: key, count: 2, ratio: 1 }]);
    expect(fingerprint.topics[0]).toEqual({ label: key.toLowerCase(), count: 2, ratio: 1 });
    expect(computeTrending([key], repos, { now: NOW }).global).toHaveLength(1);
    expectCleanPrototype();
  });

  it.each(PROTO_KEYS)("%s works as a tastemaker login", (key) => {
    const events = [star("me", "lib/base"), star(key, "lib/base"), star(key, "acme/tool"), star("b", "acme/tool")];
    const result = computeTasteDiff(events, "me", [tm(key)], { repos: catalog(LIBRARY, CANDIDATE), now: NOW });
    expect(result.affinities.map((a) => a.login)).toEqual([key]);
    expect(result.items.map((i) => i.repo)).toEqual(["acme/tool"]);
    expectFinite(result);
    const consensus = computeConsensus(events, { now: NOW, weights: {} });
    expectFinite(consensus);
    // An empty weights object must mean weight 1, not an inherited member.
    expect(consensus).toEqual(computeConsensus(events, { now: NOW, weights: { b: 1 } }));
    expect(computeGems([star(key, "x/y")], { now: NOW, weights: {}, userOrgs: {} })).toHaveLength(1);
    expectCleanPrototype();
  });

  it("decays a library repo named like a prototype member by its own date", () => {
    for (const key of PROTO_KEYS) {
      const repos: Record<string, Repo> = JSON.parse(
        `{${JSON.stringify(key)}: ${JSON.stringify(mkRepo(key))}}`,
      );
      repos["acme/tool"] = CANDIDATE;
      const scoreFor = (starredAt: string) =>
        computeTasteDiff(
          [star("me", key, starredAt), star("antfu", key), star("antfu", "acme/tool")],
          "me",
          [tm("antfu")],
          { repos, now: NOW },
        ).items[0].score;
      expect(scoreFor("2026-12-19T00:00:00Z"), key).toBeGreaterThan(scoreFor("2020-01-01T00:00:00Z"));
    }
    expectCleanPrototype();
  });

  it("weighs an undated library repo the same whatever its name", () => {
    const repos = catalog(mkRepo("constructor"));
    const profile = buildUserInterestProfile({ signalRepos: ["constructor"], repos });
    const decayed = applyProfileTimeDecay(profile, {}, NOW);
    expect(decayed.recency?.repos.get("constructor")).toBe(dualTimescaleWeight(NaN));
  });
});

describe("signals: abnormal numbers and fields", () => {
  it.each(BAD_STARS)("stars = %s never leaks into trending scores", (stars) => {
    const repos = catalog(
      LIBRARY,
      mkRepo("bad/stars", { stars }),
      mkRepo("ok/one", { stars: 900 }),
      mkRepo("ok/two", { stars: 90 }),
    );
    const run = () => computeTrending(["bad/stars", "ok/two", "ok/one"], repos, { now: NOW, myRepos: new Set(["lib/base"]) });
    const result = run();
    expectFinite(result);
    expect(result.global.map((i) => i.repo)).toEqual(["ok/one", "ok/two", "bad/stars"]);
    expect(result.global[2].starsPerDay).toBe(0);
    expect(result.tailored).toHaveLength(3);
    expectDescending(result.global);
    expect(run()).toEqual(result);
  });

  it.each(BAD_STARS)("stars = %s never leaks into gems", (stars) => {
    const repos = catalog(mkRepo("bad/stars", { stars }), mkRepo("ok/one"));
    const events = [star("a", "bad/stars"), star("b", "ok/one")];
    for (const maxStars of [1000, Infinity]) {
      const gems = computeGems(events, { now: NOW, repos, maxStars });
      expectFinite(gems);
      expect(gems.map((g) => g.repo)).toContain("ok/one");
    }
  });

  it("falls back to the star count seen with the event when the catalog count is NaN", () => {
    const gems = computeGems([star("a", "x/y")], { now: NOW, repos: catalog(mkRepo("x/y", { stars: NaN })) });
    expect(gems).toEqual([{ repo: "x/y", login: "a", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 200 }]);
    const unknown = { ...star("a", "x/y"), starsWhenSeen: NaN };
    expect(computeGems([unknown], { now: NOW })).toEqual([]);
    expect(computeGems([unknown], { now: NOW, repos: catalog(mkRepo("x/y")) })[0].starsWhenSeen).toBe(200);
  });

  it.each(BAD_STARS)("stars = %s keeps TasteDiff finite and deterministic", (stars) => {
    const repos = catalog(LIBRARY, mkRepo("acme/tool", { stars }));
    const result = tasteDiff({ repos });
    expect(result.items).toHaveLength(1);
    expectFinite(result);
    expect(tasteDiff({ repos })).toEqual(result);
  });

  it.each([NaN, Infinity, -Infinity, Number.MAX_VALUE])("a tastemaker weight of %s keeps every score finite", (weight) => {
    const events = [star("antfu", "x/y"), star("b", "x/y"), star("antfu", "lib/base")];
    expectFinite(computeConsensus(events, { now: NOW, weights: { antfu: weight, b: weight } }));
    expectFinite(tasteDiff({ tastemakers: [tm("antfu", weight)] }));
    const gems = [star("antfu", "g/one"), star("b", "g/two", "2026-12-19T00:00:00Z")];
    const weights = { antfu: weight };
    expect(computeGems(gems, { now: NOW, weights })).toEqual(computeGems([...gems].reverse(), { now: NOW, weights }));
  });

  it("treats a NaN weight as the default weight", () => {
    const events = [star("a", "x/y"), star("b", "x/y")];
    expect(computeConsensus(events, { now: NOW, weights: { a: NaN } })).toEqual(computeConsensus(events, { now: NOW }));
    expect(tasteDiff({ tastemakers: [tm("antfu", NaN)] })).toEqual(tasteDiff());
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "cli"],
    ["an object", {}],
    ["a list with holes", [null, undefined, 7, "", "cli"]],
  ])("topics given as %s never throw", (_label, topics) => {
    const odd = mkRepo("acme/tool", { topics: malformed<string[]>(topics) });
    const repos = catalog(LIBRARY, odd);
    expect(isCuratedListRepo("acme/tool", odd)).toBe(false);
    expect(isImpracticalRepo("acme/tool", odd, NOW)).toBe(false);
    expect(extractRepoFeatures("acme/tool", odd, true).topics.size).toBe(Array.isArray(topics) ? 1 : 0);
    expect(computeTasteFingerprint(["acme/tool", "lib/base"], repos).total).toBe(2);
    expectFinite(tasteDiff({ repos, memory: memory(rule("prefer", ["cli"])) }));
    expectFinite(computeTrending(["acme/tool", "lib/base"], repos, { now: NOW }));
  });

  it.each([null, undefined, ""])("description and language %j never throw", (value) => {
    const bare = mkRepo("acme/tool", {
      description: malformed<string>(value),
      language: malformed<string>(value),
    });
    const result = tasteDiff({ repos: catalog(LIBRARY, bare), memory: memory(rule("prefer", ["cli"])) });
    expect(result.items).toHaveLength(1);
    expectFinite(result);
    expect(extractRepoFeatures("acme/tool", bare, true).terms).not.toContain("undefined");
  });

  it("ignores null catalog entries", () => {
    const repos = catalog(LIBRARY, CANDIDATE, mkRepo("x/1"), mkRepo("x/2"), mkRepo("x/3"));
    repos["bad/null"] = malformed<Repo>(null);
    expect(buildCorpusIdf(repos).size).toBeGreaterThan(0);
    expect(tasteDiff({ repos, events: [star("antfu", "bad/null")] }).items).toHaveLength(1);
    expect(computeTrending(["bad/null"], repos, { now: NOW }).global).toEqual([]);
  });

  it.each(["", "garbage", "1970-01-01T00:00:00Z", "2099-01-01T00:00:00Z"])(
    "repo dates of %j keep every ranking finite",
    (date) => {
      const repos = catalog(LIBRARY, mkRepo("acme/tool", { createdAt: date, pushedAt: date }));
      expectFinite(tasteDiff({ repos }));
      const { global } = computeTrending(["acme/tool"], repos, { now: NOW });
      expectFinite(global);
      expect(global[0].ageDays).toBeGreaterThanOrEqual(1);
      expectFinite(computeLibraryHealth(["acme/tool"], repos, 365, NOW));
    },
  );

  it("survives names without an owner, with extra slashes or only punctuation", () => {
    for (const name of ["", "/", "//", "noslash", "a/b/c", "/leading", "trailing/", "💥/🚀"]) {
      const events = [star("a", name), star("b", name)];
      expectFinite(computeConsensus(events, { now: NOW }));
      expectFinite(computeGems([star("a", name)], { now: NOW }));
      expect(() => isPersonalRepo(name)).not.toThrow();
      expect(() => isCuratedListRepo(name)).not.toThrow();
    }
  });

  it("ignores invalid personal patterns instead of throwing", () => {
    expect(isPersonalRepo("a/tool", ["(", "[", "*", "tool"])).toBe(true);
    expect(isPersonalRepo("a/tool", ["(", "[", "*"])).toBe(false);
  });

  it("corpus IDF stays within its documented range", () => {
    const rnd = mulberry32(7);
    const repos = catalog(
      ...Array.from({ length: 60 }, (_, i) =>
        mkRepo(`o/r${i}`, { topics: [PROTO_KEYS[Math.floor(rnd() * PROTO_KEYS.length)], `t${i % 9}`] }),
      ),
    );
    for (const weight of buildCorpusIdf(repos).values()) {
      expect(weight).toBeGreaterThanOrEqual(0.5);
      expect(weight).toBeLessThanOrEqual(2.2);
    }
  });

  it("filterSuggestedPeople never reports a negative overlap", () => {
    const person = {
      login: "x", followed: false, costar: 0, vouched: 0, overlap: 0, recent: 0, score: 1,
      shared: ["a/awesome-x", "constructor"],
    };
    expect(filterSuggestedPeople([person])[0]).toMatchObject({ overlap: 0, shared: ["constructor"] });
  });
});

describe("signals: taste rules", () => {
  const scoreWith = (...rules: TastePreference[]) => tasteDiff({ memory: memory(...rules) }).items[0].score;

  it("prefer raises, avoid lowers, and conflicting rules land below prefer alone", () => {
    const plain = scoreWith();
    const prefer = scoreWith(rule("prefer", ["cli"]));
    const avoid = scoreWith(rule("avoid", ["cli"]));
    const both = scoreWith(rule("prefer", ["cli"]), rule("avoid", ["cli"]));
    expect(prefer).toBeGreaterThan(plain);
    expect(avoid).toBeLessThan(plain);
    expect(both).toBeLessThan(prefer);
    expect(both).toBeGreaterThan(0);
    expect(scoreWith(rule("avoid", ["cli"]), rule("prefer", ["cli"]))).toBe(both);
  });

  it("reports the avoid side of a conflict", () => {
    const [item] = tasteDiff({ memory: memory(rule("prefer", ["cli"]), rule("avoid", ["mcp"])) }).items;
    expect(item.memoryBoost).toEqual({ kind: "avoid", labels: ["avoid-mcp"] });
  });

  it("caps the effect of hundreds of rules", () => {
    const many = (kind: "prefer" | "avoid") => Array.from({ length: 500 }, (_, i) => rule(kind, ["cli"], `${kind}${i}`));
    expect(scoreWith(...many("prefer"))).toBe(scoreWith(...many("prefer").slice(0, 2)));
    expect(scoreWith(...many("avoid"))).toBeCloseTo(scoreWith() * 0.25, 3);
  });

  it("blank, whitespace-only and disabled rules change nothing", () => {
    const plain = scoreWith();
    expect(scoreWith(rule("prefer", []), rule("avoid", []))).toBe(plain);
    expect(scoreWith(rule("prefer", ["", "   ", "\t\n"]), rule("avoid", [""]))).toBe(plain);
    expect(scoreWith({ ...rule("avoid", ["cli"]), enabled: false })).toBe(plain);
  });

  it("reads regex metacharacters in keywords literally", () => {
    const plain = scoreWith();
    for (const kw of [".*", "(", "[a-z]+", "\\", "c++", "$^", "(a+)+$"]) {
      expect(scoreWith(rule("avoid", [kw])), kw).toBe(plain);
    }
  });

  it.each(PROTO_KEYS)("the keyword %s only matches repos that contain it", (key) => {
    expect(scoreWith(rule("avoid", [key]))).toBe(scoreWith());
    const repos = catalog(LIBRARY, mkRepo("acme/tool", { topics: ["cli", "mcp", key] }));
    const hit = tasteDiff({ repos, memory: memory(rule("avoid", [key])) }).items[0];
    expect(hit.memoryBoost?.kind).toBe("avoid");
  });

  it.each([
    ["null keywords", null],
    ["missing keywords", undefined],
    ["non-string keywords", [null, 5, {}]],
  ])("ignores a rule with %s", (_label, keywords) => {
    const broken = (kind: "prefer" | "avoid") => ({ ...rule(kind, ["x"]), keywords: malformed<string[]>(keywords) });
    expect(scoreWith(broken("prefer"), broken("avoid"))).toBe(scoreWith());
  });

  it("a rule alone never makes an avoided repo outrank the same repo unruled", () => {
    const repos = catalog(LIBRARY, mkRepo("acme/one"), mkRepo("acme/two", { topics: ["cli", "mcp", "crypto"] }));
    const { items } = tasteDiff({
      repos,
      events: [star("antfu", "acme/one"), star("antfu", "acme/two")],
      memory: memory(rule("avoid", ["crypto"])),
    });
    expect(items.map((i) => i.repo)).toEqual(["acme/one", "acme/two"]);
  });
});

describe("signals: properties over random hostile input", () => {
  const LOGINS = ["antfu", "Antfu", "me", "ME", "bob", ...PROTO_KEYS];
  const NAMES = ["lib/base", "acme/tool", "x/y", "a/b", "c/d", "noslash", ...PROTO_KEYS];
  const DATES = ["", "bad", "1970-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "2026-12-01T00:00:00Z", "2026-12-18T10:00:00Z"];
  const STARS = [...BAD_STARS, 1, 50, 900, 1e6, Number.MAX_SAFE_INTEGER];
  const pick = <T>(rnd: () => number, list: readonly T[]) => list[Math.floor(rnd() * list.length)];

  function scenario(seed: number) {
    const rnd = mulberry32(seed);
    const entries = NAMES.filter(() => rnd() < 0.7).map((name) => [
      name,
      mkRepo(name, {
        stars: pick(rnd, STARS),
        topics: malformed<string[]>(pick(rnd, [[], null, ["cli"], ["mcp", pick(rnd, PROTO_KEYS)], [null, "cli"]])),
        description: malformed<string>(pick(rnd, ["", null, "agent debugger", "constructor toString"])),
        language: malformed<string>(pick(rnd, ["", null, "Rust", "constructor"])),
        createdAt: pick(rnd, DATES),
        pushedAt: pick(rnd, DATES),
      }),
    ]);
    // fromEntries defines own properties, "__proto__" included.
    const repos: Record<string, Repo> = Object.fromEntries(entries);
    const events = Array.from({ length: 60 }, () => ({
      ...star(pick(rnd, LOGINS), pick(rnd, NAMES), pick(rnd, DATES)),
      starsWhenSeen: pick(rnd, [...STARS, null]),
    }));
    const tastemakers = LOGINS.map((login) => tm(login, pick(rnd, [NaN, Infinity, 0, 1, 1.3])));
    const taste = memory(rule("prefer", [pick(rnd, ["cli", "constructor", ""])]), rule("avoid", [pick(rnd, ["mcp", "__proto__"])]));
    return { repos, events, tastemakers, taste };
  }

  function runAll({ repos, events, tastemakers, taste }: ReturnType<typeof scenario>) {
    const weights = Object.fromEntries(tastemakers.map((t) => [t.login, t.weight]));
    return {
      consensus: computeConsensus(events, { now: NOW, repos, weights }),
      gems: computeGems(events, { now: NOW, repos, weights, minStars: 0, maxStars: Infinity }),
      taste: computeTasteDiff(events, "me", tastemakers, { repos, now: NOW, tasteMemory: taste }),
      trending: computeTrending(NAMES, repos, { now: NOW, myRepos: new Set(["lib/base"]), tasteMemory: taste }),
      fingerprint: computeTasteFingerprint(NAMES, repos),
      health: computeLibraryHealth(NAMES, repos, 30, NOW),
    };
  }

  it("is finite, deterministic, sorted and never mutates its input", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const input = scenario(seed);
      const snapshot = structuredClone(input);
      const first = runAll(input);
      expectFinite(first, `seed ${seed}`);
      expectDescending(first.consensus);
      expect(input).toEqual(snapshot);
      // A second catalog object bypasses the profile cache.
      expect(runAll(snapshot)).toEqual(first);
      expect(runAll(input)).toEqual(first);
    }
    expectCleanPrototype();
  });

  it("never recommends repos the user already starred, kept or excluded", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const { repos, events, tastemakers } = scenario(seed);
      const keptRepos = new Set(["x/y"]);
      const excludeRepos = new Set(["a/b"]);
      const { items, myRepos } = computeTasteDiff(events, "me", tastemakers, { repos, now: NOW, keptRepos, excludeRepos });
      for (const { repo, logins } of items) {
        expect(myRepos.has(repo) || keptRepos.has(repo) || excludeRepos.has(repo)).toBe(false);
        expect(logins.map((l) => l.toLowerCase())).not.toContain("me");
      }
    }
  });

  it("diversity rerank returns a permutation of its input", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const rnd = mulberry32(seed);
      const items = Array.from({ length: 1 + Math.floor(rnd() * 40) }, (_, i) => ({
        repo: `${pick(rnd, PROTO_KEYS)}/r${i}`,
        score: rnd() * 10,
      }));
      const out = rerankByOwnerTopicDiversity(items, () => pick(rnd, PROTO_KEYS), (n) => n);
      expect(out.map((i) => i.repo).sort()).toEqual(items.map((i) => i.repo).sort());
      expectFinite(out);
    }
  });
});

// ---------------------------------------------------------------------------
// discovery.ts
// ---------------------------------------------------------------------------

type Reply = unknown | HttpResponse | Error;
interface Routes {
  /** login (lowercased) -> /following reply */
  following?: Record<string, Reply>;
  stargazers?: Reply;
  starred?: Record<string, Reply>;
  profiles?: Record<string, Reply>;
}

const user = (login: unknown, type: unknown = "User") => ({ login, type, avatar_url: "", html_url: "" });
const status = (code: number, body: unknown = { message: `HTTP ${code}` }): HttpResponse => ({
  status: code,
  headers: {},
  text: typeof body === "string" ? body : JSON.stringify(body),
});
const isResponse = (value: unknown): value is HttpResponse =>
  typeof value === "object" && value !== null && "text" in value && "status" in value;
const recentStars = [
  { starred_at: "2026-12-18T00:00:00Z", repo: { full_name: "some/tool", stargazers_count: 10 } },
];

function fakeGitHub(routes: Routes, onRequest?: (url: string) => void) {
  const urls: string[] = [];
  const own = (map: Record<string, Reply> | undefined, key: string) =>
    map && Object.hasOwn(map, key) ? map[key] : undefined;
  const http: HttpPort = {
    async request({ url }) {
      urls.push(url);
      onRequest?.(url);
      const { pathname } = new URL(url);
      const [, , rawLogin = "", action = "profile"] = pathname.split("/");
      const login = decodeURIComponent(rawLogin).toLowerCase();
      const reply = pathname.startsWith("/repos/")
        ? (routes.stargazers ?? [])
        : action === "following"
          ? (own(routes.following, login) ?? [])
          : action === "starred"
            ? (own(routes.starred, login) ?? recentStars)
            : (own(routes.profiles, login) ?? user(decodeURIComponent(rawLogin)));
      if (reply instanceof Error) throw reply;
      return isResponse(reply) ? reply : status(200, reply);
    },
  };
  return { client: new GitHubClient({ http, token: "t", maxRetries: 0, sleep: async () => {} }), urls };
}

async function discover(routes: Routes, opts: Partial<DiscoverPeopleOptions> = {}) {
  const { client, urls } = fakeGitHub(routes);
  const result = await discoverPeople({
    client,
    me: "me",
    tastemakers: [tm("tm-a"), tm("tm-b")],
    now: NOW,
    ...opts,
  });
  return { ...result, urls, logins: result.suggestions.map((s) => s.login) };
}

/** Both tastemakers follow the given accounts, so each one passes the quality gate. */
const vouched = (...entries: unknown[]): Routes => ({ following: { "tm-a": entries, "tm-b": entries } });

describe("discovery: people who must never be suggested", () => {
  it("suggests a new person both tastemakers follow", async () => {
    expect((await discover(vouched(user("newbie")))).logins).toEqual(["newbie"]);
  });

  it.each(["tm-a", "TM-A", "Tm-B"])("never suggests the tracked account %s", async (login) => {
    expect((await discover(vouched(user(login), user("newbie")))).logins).toEqual(["newbie"]);
  });

  it.each([["Removed"], ["removed"], ["  REMOVED  "]])(
    "never suggests an account in excludedTastemakers (%j)",
    async (entry) => {
      const { logins } = await discover(vouched(user("rEmOvEd"), user("newbie")), { excludedTastemakers: [entry] });
      expect(logins).toEqual(["newbie"]);
    },
  );

  it("never suggests a dismissed person, whatever the case", async () => {
    const { logins } = await discover(vouched(user("NOISY"), user("newbie")), { excludedPeople: { Noisy: "spam" } });
    expect(logins).toEqual(["newbie"]);
  });

  it.each(["me", "ME", " Me "])("never suggests the user to themselves (me = %j)", async (me) => {
    const { logins } = await discover({ ...vouched(user("Me"), user("newbie")), stargazers: [user("mE")] }, { me });
    expect(logins).toEqual(["newbie"]);
  });

  it("never suggests accounts the user already follows", async () => {
    const routes = vouched(user("Friend"), user("newbie"));
    routes.following!.me = [user("fRIEND")];
    const { logins } = await discover(routes, { events: [star("friend", "x/y"), star("me", "x/y")] });
    expect(logins).toEqual(["newbie"]);
  });

  it.each([42, { nested: true }, ["x"], true])(
    "a malformed following entry (%j) does not unhide the followed people after it",
    async (bad) => {
      const routes = vouched(user("friend"), user("newbie"));
      routes.following!.me = [user(bad), user("friend")];
      expect((await discover(routes)).logins).toEqual(["newbie"]);
    },
  );

  it("drops a candidate whose profile resolves to an excluded account", async () => {
    const routes = { ...vouched(user("old-name"), user("newbie")), profiles: { "old-name": user("Removed") } };
    expect((await discover(routes, { excludedTastemakers: ["removed"] })).logins).toEqual(["newbie"]);
  });

  it("holds for random mixes of case, source and exclusion list", async () => {
    const pool = Array.from({ length: 24 }, (_, i) => `person${i}`);
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = mulberry32(seed);
      const mixCase = (s: string) => [...s].map((c) => (rnd() < 0.5 ? c.toUpperCase() : c)).join("");
      const some = (share: number) => pool.filter(() => rnd() < share);
      const tracked = some(0.15);
      const removed = some(0.15);
      const dismissed = some(0.15);
      const friends = some(0.15);
      const me = pool[Math.floor(rnd() * pool.length)];
      const everyone = pool.map((p) => user(mixCase(p)));
      const routes: Routes = { ...vouched(...everyone), stargazers: everyone };
      routes.following![me] = friends.map((p) => user(mixCase(p)));
      const { logins } = await discover(routes, {
        me: mixCase(me),
        tastemakers: [tm("tm-a", 2), tm("tm-b", 2), ...tracked.map((p) => tm(mixCase(p)))],
        excludedTastemakers: removed.map(mixCase),
        excludedPeople: Object.fromEntries(dismissed.map((p) => [mixCase(p), ""])),
        events: pool.map((p) => star(mixCase(p), "x/y")).concat(star(me, "x/y")),
      });
      const banned = new Set([me, "tm-a", "tm-b", ...tracked, ...removed, ...dismissed, ...friends]);
      const lower = logins.map((l) => l.toLowerCase());
      expect(lower.filter((l) => banned.has(l)), `seed ${seed}`).toEqual([]);
      expect(new Set(lower).size).toBe(lower.length);
      expect(lower.length).toBeGreaterThan(0);
    }
  });
});

describe("discovery: malformed and failing API replies", () => {
  it.each([null, {}, user(undefined), user(null), user(""), user("   "), user(42), user({}), "text", 7])(
    "skips the entry %j and keeps the rest of the page",
    async (bad) => {
      const { logins, meta } = await discover(vouched(bad, user("newbie")));
      expect(logins).toEqual(["newbie"]);
      expect(meta.sampledTastemakers).toBe(2);
    },
  );

  it.each(["bad login!", "../../etc/passwd", "a/b", "<script>", "-lead", "a".repeat(40), "名前", "x\u0000y"])(
    "never suggests or requests the illegal login %j",
    async (bad) => {
      const { logins, urls } = await discover({ ...vouched(user(bad), user("newbie")), stargazers: [user(bad)] });
      expect(logins).toEqual(["newbie"]);
      expect(urls.some((url) => url.includes(encodeURIComponent(bad)))).toBe(false);
    },
  );

  it.each([null, 5, {}])("tolerates the account type %j", async (type) => {
    expect((await discover(vouched(user("odd", type), user("newbie")))).logins).toContain("newbie");
  });

  it.each(PROTO_KEYS.filter((key) => !key.startsWith("_")))("handles the login %s like any other", async (key) => {
    const { suggestions } = await discover(vouched(user(key)), {
      excludedPeople: {},
      events: [star("me", "constructor"), star("tm-a", "__proto__"), star("tm-b", "__proto__")],
    });
    expect(suggestions.map((s) => s.login)).toEqual([key]);
    expectFinite(suggestions);
    expectCleanPrototype();
  });

  it.each([404, 403, 500])("HTTP %i from one tastemaker keeps the others", async (code) => {
    const routes: Routes = { following: { "tm-a": status(code), "tm-b": [user("newbie")], "tm-c": [user("newbie")] } };
    const { logins, progress } = await discover(routes, { tastemakers: [tm("tm-a", 3), tm("tm-b"), tm("tm-c")] });
    expect(logins).toEqual(["newbie"]);
    expect(progress.phase).toBe("done");
    expect(progress.degraded).toBe(code !== 404);
  });

  it.each([404, 403, 500])("HTTP %i everywhere resolves to an empty, degraded result", async (code) => {
    const failing: HttpPort = { request: async () => status(code) };
    const result = await discoverPeople({
      client: new GitHubClient({ http: failing, token: "t", maxRetries: 0, sleep: async () => {} }),
      me: "me",
      tastemakers: [tm("tm-a")],
      now: NOW,
    });
    expect(result.suggestions).toEqual([]);
    expect(result.meta.degraded).toBe(true);
  });

  it("an expired token ends the run with an error phase, not an exception", async () => {
    const { suggestions, progress } = await discover({ following: { me: status(401) } });
    expect(suggestions).toEqual([]);
    expect(progress.phase).toBe("error");
  });

  it.each(["not json", "{}", "null", '{"message":"x"}'])("survives the 200 body %j", async (body) => {
    const routes = vouched(user("newbie"));
    routes.stargazers = status(200, body);
    routes.starred = { newbie: status(200, body) };
    routes.profiles = { newbie: status(200, body) };
    const { progress, suggestions } = await discover(routes, { events: [star("me", "x/y")] });
    expect(progress.phase).toBe("done");
    expectFinite(suggestions);
  });

  it("handles empty stargazers", async () => {
    const { logins, meta } = await discover({ stargazers: [] }, { events: [star("me", "x/y")] });
    expect(logins).toEqual([]);
    expect(meta.sampledRepos).toBe(1);
  });

  it("counts a flood of duplicate co-starrers once", async () => {
    const flood = Array.from({ length: 500 }, (_, i) => user(i % 2 ? "Newbie" : "newbie"));
    const { suggestions } = await discover({ stargazers: flood }, { events: [star("me", "x/y")] });
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].costar).toBe(1);
  });

  it("an AbortSignal fired mid-run resolves with what was found so far", async () => {
    const controller = new AbortController();
    let sent = 0;
    const { client } = fakeGitHub(vouched(user("newbie")), () => {
      if (++sent === 4) controller.abort();
      controller.signal.throwIfAborted();
    });
    const result = await discoverPeople({ client, me: "me", tastemakers: [tm("tm-a"), tm("tm-b")], now: NOW });
    expect(result.suggestions.map((s) => s.login)).toEqual(["newbie"]);
    expect(result.suggestions[0].recent90dStars).toBeUndefined();
    expect(result.meta.degraded).toBe(true);
  });

  it("an AbortSignal fired before the first request does not reject", async () => {
    const { client } = fakeGitHub({}, () => AbortSignal.abort().throwIfAborted());
    const result = await discoverPeople({ client, me: "me", tastemakers: [tm("tm-a")], now: NOW });
    expect(result.suggestions).toEqual([]);
    expect(result.meta.degraded).toBe(true);
  });

  it("does not count unparsable star dates as recent activity", async () => {
    const dead = [{ starred_at: "unknown", repo: { full_name: "some/tool", stargazers_count: 1 } }];
    const { logins } = await discover({ ...vouched(user("inactive"), user("newbie")), starred: { inactive: dead } });
    expect(logins).toEqual(["newbie"]);
  });

  it("survives malformed local state", async () => {
    const { logins } = await discover(vouched(user("newbie")), {
      events: malformed<StarEvent[]>([null, {}, { login: null, repo: "x/y" }, { login: "a", repo: 5 }, star("me", "x/y")]),
      decisions: malformed<Record<string, Decision>>({
        a: null,
        b: { repo: "x/y", decision: "keep" },
        c: { repo: "x/z", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
        d: { decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
      }),
      excludedTastemakers: malformed<string[]>([null, 5, "gone"]),
    });
    expect(logins).toEqual(["newbie"]);
  });

  it("ranks deterministically for the same replies", async () => {
    const people = Array.from({ length: 30 }, (_, i) => user(`p${(i * 7) % 30}`));
    const run = async () => (await discover({ ...vouched(...people), stargazers: people }, { events: [star("me", "x/y")] })).suggestions;
    const first = await run();
    expect(first.length).toBeGreaterThan(5);
    expect(await run()).toEqual(first);
  });
});

describe("discovery: seed selection and bot filter", () => {
  it.each([NaN, Infinity, -Infinity])("a tastemaker weight of %s keeps scores finite", async (weight) => {
    const { suggestions } = await discover(vouched(user("newbie")), { tastemakers: [tm("tm-a", weight), tm("tm-b", weight)] });
    expect(suggestions).toHaveLength(1);
    expectFinite(suggestions);
  });

  it("orders seeds the same whatever the input order, even with broken weights", () => {
    const list = [tm("a", Infinity), tm("b", Infinity), tm("c", NaN), tm("d", 1), tm("e", 2)];
    const order = (tms: Tastemaker[]) => selectSeedTastemakers(tms, [], 5).map((t) => t.login);
    expect(order([...list].reverse())).toEqual(order(list));
  });

  it("deduplicates seeds that differ only in case or padding", () => {
    expect(selectSeedTastemakers([tm("Antfu"), tm("antfu"), tm(" ANTFU ")], [], 9)).toHaveLength(1);
    expect(selectSeedTastemakers([tm(""), tm("  ")], [], 9)).toEqual([]);
  });

  it("seed repos tolerate prototype-like names and abnormal star counts", () => {
    const names = [...PROTO_KEYS, "x/y"];
    const seeds = selectSeedReposForCostarrers({
      me: "me",
      events: names.map((name) => star("me", name)),
      repos: catalog(mkRepo("x/y", { stars: NaN })),
      decisions: {},
      limit: 20,
    });
    expect([...seeds].sort()).toEqual([...names].sort());
  });

  it("flags every known bot in any case, and none of the curators", () => {
    for (const bot of KNOWN_BOT_LOGINS) expect(isBotAccount(bot.toUpperCase())).toBe(true);
    for (const pack of STARTER_PACKS) {
      for (const login of pack.authors) expect(isBotAccount(login), login).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Starter packs (static audit)
// ---------------------------------------------------------------------------

describe("starter packs", () => {
  const LOGIN_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
  // Control, zero-width, bidi override, BOM, replacement and lone surrogate characters.
  const UNSAFE_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\u2028\u2029\ufffd]/u;

  it("has ten packs with unique, url-safe ids that all resolve", () => {
    const ids = STARTER_PACKS.map((p) => p.id);
    expect(ids).toHaveLength(10);
    expect(new Set(ids.map((id) => id.toLowerCase())).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(getStarterPack(id)).toBe(STARTER_PACKS_BY_ID[id]);
    }
  });

  it.each(STARTER_PACKS.map((pack) => [pack.id, pack] as const))("%s has valid, unique curators", (_id, pack) => {
    for (const login of pack.authors) {
      expect(login).toMatch(LOGIN_RE);
      expect(login).not.toContain("--");
    }
    expect(new Set(pack.authors.map((l) => l.toLowerCase())).size).toBe(pack.authors.length);
    expect(pack.members.map((m) => m.login)).toEqual(pack.authors);
    expect(pack.tastemakers).toEqual(pack.authors);
    for (const { note, weight } of pack.members) {
      expect(note).toBe(note.trim());
      expect(note).not.toBe("");
      expect(note).not.toMatch(UNSAFE_RE);
      expect(weight).toBeGreaterThan(0);
      expect(weight).toBeLessThanOrEqual(2);
    }
  });

  it.each(STARTER_PACKS.map((pack) => [pack.id, pack] as const))("%s is complete in all five locales", (_id, pack) => {
    expect(SUPPORTED_LOCALES).toHaveLength(5);
    for (const field of ["title", "description"] as const) {
      expect(Object.keys(pack[field]).sort()).toEqual([...SUPPORTED_LOCALES].sort());
      for (const locale of SUPPORTED_LOCALES) {
        const text = pack[field][locale];
        expect(text).toBe(text.trim());
        expect(text).not.toBe("");
        expect(text).not.toMatch(UNSAFE_RE);
        // No links means no dead links.
        expect(text).not.toMatch(/https?:|www\.|\]\(/i);
      }
      expect(pack[field]["zh-TW"]).not.toBe(pack[field]["zh-CN"]);
    }
  });

  it("spells each curator the same way in every pack, with one weight and note", () => {
    const seen = new Map<string, string>();
    for (const { members } of STARTER_PACKS) {
      for (const member of members) {
        const key = member.login.toLowerCase();
        const value = JSON.stringify(member);
        expect(seen.get(key) ?? value).toBe(value);
        seen.set(key, value);
      }
    }
  });

  it("has unique titles per locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const titles = listStarterPacks(locale).map((p) => p.title);
      expect(new Set(titles).size).toBe(titles.length);
    }
  });

  it("feeds discovery without suggesting any applied curator back", async () => {
    for (const pack of STARTER_PACKS) {
      const tastemakers = buildStarterPackTastemakers(pack, "en");
      const everyone = [...pack.authors.map((l) => user(l.toUpperCase())), user("newbie")];
      const following = Object.fromEntries(pack.authors.map((l) => [l.toLowerCase(), everyone]));
      const { logins } = await discover({ following }, { tastemakers });
      expect(logins, pack.id).toEqual(["newbie"]);
    }
  });
});

describe("isolation", () => {
  it("logs nothing and leaves Object.prototype untouched", () => {
    const spy = vi.spyOn(console, "error");
    tasteDiff({ events: PROTO_KEYS.map((key) => star(key, key)) });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expectCleanPrototype();
  });
});
