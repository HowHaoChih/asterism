import { describe, expect, it } from "vitest";
import {
  buildCuratorPortfolioSummary,
  computeAllCuratorScorecards,
  computeCuratorScorecard,
  detectCuratorOverlapPairs,
  type CuratorInsightsInput,
  type CuratorScorecard,
} from "../src/curatorInsights.ts";
import type { Decision, DecisionKind, Repo, StarEvent } from "../src/types.ts";

const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-20T12:00:00Z");

const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function star(login: string, repo: string, starredAt: string | number = 10): StarEvent {
  return {
    login,
    repo,
    starredAt: typeof starredAt === "number" ? daysAgo(starredAt) : starredAt,
    starsWhenSeen: null,
  };
}

/** `count` stars on `prefix0`, `prefix1`, ... */
function stars(login: string, prefix: string, count: number, age = 10): StarEvent[] {
  return Array.from({ length: count }, (_, i) => star(login, `${prefix}${i}`, age));
}

function decide(kinds: Record<string, DecisionKind>): Record<string, Decision> {
  return Object.fromEntries(
    Object.entries(kinds).map(([repo, decision]) => [
      repo,
      { repo, decision, decidedAt: daysAgo(1) },
    ]),
  );
}

function decideMany(prefix: string, kept: number, skipped: number): Record<string, Decision> {
  return decide(
    Object.fromEntries(
      Array.from({ length: kept + skipped }, (_, i) => [
        `${prefix}${i}`,
        i < kept ? ("keep" as const) : ("skip" as const),
      ]),
    ),
  );
}

function repo(fullName: string, language: string, topics: string[] = []): Repo {
  return {
    fullName,
    description: "",
    language,
    stars: 1,
    topics,
    createdAt: daysAgo(500),
    pushedAt: daysAgo(5),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function input(
  logins: string[],
  events: StarEvent[],
  extra: Partial<CuratorInsightsInput> = {},
): CuratorInsightsInput {
  return { tastemakers: logins.map((login) => ({ login })), events, now: NOW, ...extra };
}

/** Fails on NaN or Infinity anywhere in a result. */
function expectFinite(value: unknown): void {
  if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
  else if (value && typeof value === "object") Object.values(value).forEach(expectFinite);
}

describe("early scout", () => {
  it("measures the lead in days between two curators", () => {
    const [a, b] = computeAllCuratorScorecards(
      input(["a", "b"], [star("a", "x/1", 20), star("b", "x/1", 10)]),
    );
    expect(a).toMatchObject({ medianLeadDays: 10, firstMoverCount: 1, consensusCount: 1 });
    expect(b).toMatchObject({ medianLeadDays: -10, firstMoverCount: 0, consensusCount: 1 });
  });

  it("compares against the median of an even number of other curators", () => {
    const events = [star("a", "x/1", 40), star("b", "x/1", 30), star("c", "x/1", 10)];
    expect(computeCuratorScorecard("a", input(["a", "b", "c"], events)).medianLeadDays).toBe(20);
    expect(computeCuratorScorecard("b", input(["a", "b", "c"], events)).medianLeadDays).toBe(5);
    expect(computeCuratorScorecard("c", input(["a", "b", "c"], events)).medianLeadDays).toBe(-25);
  });

  it("is not skewed by one very late curator", () => {
    const events = [
      star("a", "x/1", 1000),
      star("b", "x/1", 998),
      star("c", "x/1", 997),
      star("d", "x/1", 0),
    ];
    expect(computeCuratorScorecard("a", input(["a", "b", "c", "d"], events)).medianLeadDays).toBe(3);
  });

  it("takes the median over an odd number of repositories", () => {
    const events = [2, 6, 100].flatMap((lead, i) => [
      star("a", `x/${i}`, 10 + lead),
      star("b", `x/${i}`, 10),
    ]);
    expect(computeCuratorScorecard("a", input(["a", "b"], events)).medianLeadDays).toBe(6);
  });

  it("takes the median over an even number of repositories", () => {
    const events = [2, 6].flatMap((lead, i) => [
      star("a", `x/${i}`, 10 + lead),
      star("b", `x/${i}`, 10),
    ]);
    expect(computeCuratorScorecard("a", input(["a", "b"], events)).medianLeadDays).toBe(4);
  });

  it("treats stars on the same UTC day as a tie without a first mover", () => {
    const cards = computeAllCuratorScorecards(
      input(
        ["a", "b"],
        [star("a", "x/1", "2026-12-01T01:00:00Z"), star("b", "x/1", "2026-12-01T23:00:00Z")],
      ),
    );
    for (const card of cards) {
      expect(card).toMatchObject({
        firstMoverCount: 0,
        tiedFirstCount: 1,
        medianLeadDays: 0,
        scoutScore: 50,
      });
    }
  });

  it("credits both tied leaders over a later curator", () => {
    const cards = computeAllCuratorScorecards(
      input(["a", "b", "c"], [star("a", "x/1", 20), star("b", "x/1", 20), star("c", "x/1", 5)]),
    );
    expect(cards.map((c) => c.tiedFirstCount)).toEqual([1, 1, 0]);
    expect(cards[0]!.scoutScore).toBe(cards[1]!.scoutScore);
    expect(cards[0]!.scoutScore).toBeGreaterThan(50);
    expect(cards[2]!.scoutScore).toBeLessThan(50);
  });

  it("does not count a tie behind the leader as a tied first", () => {
    const cards = computeAllCuratorScorecards(
      input(["a", "b", "c"], [star("a", "x/1", 20), star("b", "x/1", 5), star("c", "x/1", 5)]),
    );
    expect(cards.map((c) => c.firstMoverCount)).toEqual([1, 0, 0]);
    expect(cards.map((c) => c.tiedFirstCount)).toEqual([0, 0, 0]);
  });

  it("ignores repositories only one curator starred", () => {
    const card = computeCuratorScorecard("a", input(["a", "b"], [star("a", "x/1", 300)]));
    expect(card).toMatchObject({
      consensusCount: 0,
      firstMoverCount: 0,
      medianLeadDays: null,
      scoutScore: 0,
    });
  });

  it("does not let untracked accounts create consensus", () => {
    const card = computeCuratorScorecard(
      "a",
      input(["a"], [star("a", "x/1", 20), star("stranger", "x/1", 10)]),
    );
    expect(card).toMatchObject({ consensusCount: 0, uniqueGemCount: 1 });
  });

  it("uses the earliest of repeated events", () => {
    const events = [star("a", "x/1", 5), star("a", "x/1", 30), star("b", "x/1", 10)];
    expect(computeCuratorScorecard("a", input(["a", "b"], events))).toMatchObject({
      medianLeadDays: 20,
      firstMoverCount: 1,
      totalStars: 1,
    });
  });

  it("raises the score with more evidence of the same quality", () => {
    const score = (count: number) =>
      computeCuratorScorecard(
        "a",
        input(["a", "b"], [...stars("a", "x/", count, 40), ...stars("b", "x/", count, 10)]),
      ).scoutScore;
    expect(score(1)).toBeGreaterThan(50);
    expect(score(5)).toBeGreaterThan(score(1));
    expect(score(50)).toBeGreaterThan(score(5));
    expect(score(50)).toBeLessThanOrEqual(100);
  });

  it("raises the score with a longer lead", () => {
    const score = (lead: number) =>
      computeCuratorScorecard(
        "a",
        input(["a", "b"], [star("a", "x/1", 10 + lead), star("b", "x/1", 10)]),
      ).scoutScore;
    expect(score(60)).toBeGreaterThan(score(2));
  });

  it("gives two curators mirrored scores", () => {
    const [a, b] = computeAllCuratorScorecards(
      input(["a", "b"], [...stars("a", "x/", 7, 33), ...stars("b", "x/", 7, 10)]),
    );
    expect(a!.scoutScore + b!.scoutScore).toBeCloseTo(100, 5);
  });

  it("stays within 0-100 for extreme leads", () => {
    const cards = computeAllCuratorScorecards(
      input(["a", "b"], [...stars("a", "x/", 500, 6000), ...stars("b", "x/", 500, 0)]),
    );
    for (const card of cards) {
      expect(card.scoutScore).toBeGreaterThanOrEqual(0);
      expect(card.scoutScore).toBeLessThanOrEqual(100);
    }
  });
});

describe("signal to noise", () => {
  it("counts kept, skipped and undecided repositories", () => {
    const card = computeCuratorScorecard(
      "a",
      input(["a"], stars("a", "x/", 6), { decisions: decideMany("x/", 3, 1) }),
    );
    expect(card).toMatchObject({ keepCount: 3, dismissCount: 1, pendingCount: 2, totalStars: 6 });
  });

  it("ranks 18/20 above 1/1", () => {
    const [small, large] = computeAllCuratorScorecards(
      input(["small", "large"], [...stars("small", "s/", 1), ...stars("large", "l/", 20)], {
        decisions: { ...decideMany("s/", 1, 0), ...decideMany("l/", 18, 2) },
      }),
    );
    expect(small!.rawKeepRate).toBe(1);
    expect(large!.rawKeepRate).toBe(0.9);
    expect(small!.keepRate).toBeCloseTo(3 / 5);
    expect(large!.keepRate).toBeCloseTo(20 / 24);
  });

  it("does not condemn a curator for one skip", () => {
    const [small, large] = computeAllCuratorScorecards(
      input(["small", "large"], [...stars("small", "s/", 1), ...stars("large", "l/", 20)], {
        decisions: { ...decideMany("s/", 0, 1), ...decideMany("l/", 2, 18) },
      }),
    );
    expect(small!.keepRate!).toBeGreaterThan(large!.keepRate!);
  });

  it("approaches the raw rate with many decisions", () => {
    const card = computeCuratorScorecard(
      "a",
      input(["a"], stars("a", "x/", 1000), { decisions: decideMany("x/", 800, 200) }),
    );
    expect(card.keepRate).toBeCloseTo(0.8, 2);
  });

  it("has no keep rate before the first decision", () => {
    const card = computeCuratorScorecard("a", input(["a"], stars("a", "x/", 3)));
    expect(card).toMatchObject({ keepRate: null, rawKeepRate: null, pendingCount: 3 });
  });

  it("ignores decisions on repositories the curator did not star", () => {
    const card = computeCuratorScorecard(
      "a",
      input(["a"], [star("a", "x/1")], { decisions: decide({ "other/repo": "keep" }) }),
    );
    expect(card).toMatchObject({ keepCount: 0, pendingCount: 1 });
  });

  it("matches decisions case-insensitively", () => {
    const card = computeCuratorScorecard(
      "a",
      input(["a"], [star("a", "Owner/Repo")], { decisions: decide({ "owner/repo": "keep" }) }),
    );
    expect(card.keepCount).toBe(1);
  });

  it("falls back to the record key when a decision has no repository", () => {
    const decisions = { "x/1": { decision: "keep", decidedAt: "" } } as unknown as Record<
      string,
      Decision
    >;
    expect(computeCuratorScorecard("a", input(["a"], [star("a", "x/1")], { decisions })).keepCount).toBe(1);
  });

  it("treats an unknown decision kind as undecided", () => {
    const decisions = decide({ "x/1": "maybe" as DecisionKind });
    expect(
      computeCuratorScorecard("a", input(["a"], [star("a", "x/1")], { decisions })),
    ).toMatchObject({ keepCount: 0, dismissCount: 0, pendingCount: 1 });
  });
});

describe("unique gems", () => {
  it("counts only repositories nobody else starred", () => {
    const cards = computeAllCuratorScorecards(
      input(["a", "b"], [star("a", "x/1"), star("a", "x/2"), star("a", "x/3"), star("b", "X/3")]),
    );
    expect(cards.map((c) => c.uniqueGemCount)).toEqual([2, 0]);
  });

  it("loses the gem once another curator follows, even without a usable date", () => {
    const events = [star("a", "x/1"), star("b", "x/1", "garbage")];
    expect(computeCuratorScorecard("a", input(["a", "b"], events)).uniqueGemCount).toBe(0);
  });

  it("keeps the gem when the same curator repeats the star", () => {
    const events = [star("a", "x/1", 5), star("a", "x/1", 6)];
    expect(computeCuratorScorecard("a", input(["a"], events)).uniqueGemCount).toBe(1);
  });
});

describe("activity", () => {
  it.each([
    [0, "active"],
    [30, "active"],
    [31, "cooling"],
    [90, "cooling"],
    [91, "dormant"],
    [2000, "dormant"],
  ] as const)("is after %i days %s", (days, state) => {
    const card = computeCuratorScorecard("a", input(["a"], [star("a", "x/1", days)]));
    expect(card).toMatchObject({ daysSinceLastStar: days, activityState: state });
  });

  it("follows the newest star whatever the event order", () => {
    const events = [star("a", "x/1", 200), star("a", "x/2", 3), star("a", "x/3", 80)];
    expect(computeCuratorScorecard("a", input(["a"], events)).daysSinceLastStar).toBe(3);
  });

  it("counts distinct repositories in the last 30 days", () => {
    const events = [
      star("a", "x/1", 1),
      star("a", "x/1", 2),
      star("a", "x/2", 30),
      star("a", "x/3", 31),
    ];
    expect(computeCuratorScorecard("a", input(["a"], events)).recent30dStars).toBe(2);
  });

  it("counts starring a repository again as activity", () => {
    const events = [star("a", "x/1", 400), star("a", "x/1", 2)];
    expect(computeCuratorScorecard("a", input(["a"], events))).toMatchObject({
      activityState: "active",
      recent30dStars: 1,
    });
  });

  it("is dormant without any star", () => {
    expect(computeCuratorScorecard("a", input(["a"], []))).toMatchObject({
      activityState: "dormant",
      daysSinceLastStar: null,
      recent30dStars: 0,
    });
  });

  it("never reports negative days for slight clock skew", () => {
    const card = computeCuratorScorecard("a", input(["a"], [star("a", "x/1", -0.5)]));
    expect(card).toMatchObject({ daysSinceLastStar: 0, activityState: "active" });
  });
});

describe("overlap pairs", () => {
  // a: 10 repositories, b: 6 of them plus 2 of its own.
  const events = [...stars("a", "x/", 10), ...stars("b", "x/", 6), ...stars("b", "y/", 2)];

  it("computes Jaccard and both containments", () => {
    const [pair] = detectCuratorOverlapPairs(input(["a", "b"], events));
    expect(pair).toMatchObject({ loginA: "a", loginB: "b", overlapCount: 6 });
    expect(pair!.jaccard).toBeCloseTo(6 / 12);
    expect(pair!.containmentAInB).toBeCloseTo(6 / 10);
    expect(pair!.containmentBInA).toBeCloseTo(6 / 8);
  });

  it("gives the same pairs whatever the curator and event order", () => {
    const logins = ["a", "b", "c"];
    const all = [...events, ...stars("c", "x/", 4)];
    expect(detectCuratorOverlapPairs(input([...logins].reverse(), [...all].reverse()))).toEqual(
      detectCuratorOverlapPairs(input(logins, all)),
    );
  });

  it("marks near-identical curators as redundant", () => {
    const twins = [...stars("a", "x/", 10), ...stars("b", "x/", 9), star("b", "y/1")];
    expect(detectCuratorOverlapPairs(input(["a", "b"], twins))[0]!.redundantCandidate).toBe(true);
  });

  it("marks a small curator inside a large one as redundant", () => {
    const nested = [...stars("big", "x/", 100), ...stars("small", "x/", 8)];
    const [pair] = detectCuratorOverlapPairs(input(["big", "small"], nested));
    expect(pair!.jaccard).toBeCloseTo(0.08);
    expect(pair!.containmentBInA).toBe(1);
    expect(pair!.redundantCandidate).toBe(true);
  });

  it("does not mark a moderate overlap as redundant", () => {
    expect(detectCuratorOverlapPairs(input(["a", "b"], events))[0]!.redundantCandidate).toBe(false);
  });

  it("does not call curators redundant on a handful of stars", () => {
    const few = [...stars("a", "x/", 4), ...stars("b", "x/", 4)];
    const [pair] = detectCuratorOverlapPairs(input(["a", "b"], few));
    expect(pair).toMatchObject({ jaccard: 1, redundantCandidate: false });
  });

  it("drops pairs below three shared repositories by default", () => {
    const two = [...stars("a", "x/", 2), ...stars("b", "x/", 2)];
    expect(detectCuratorOverlapPairs(input(["a", "b"], two))).toEqual([]);
    expect(detectCuratorOverlapPairs(input(["a", "b"], two), { minSharedRepos: 2 })).toHaveLength(1);
  });

  it("applies minJaccard inclusively", () => {
    expect(detectCuratorOverlapPairs(input(["a", "b"], events), { minJaccard: 0.5 })).toHaveLength(1);
    expect(detectCuratorOverlapPairs(input(["a", "b"], events), { minJaccard: 0.51 })).toEqual([]);
  });

  it("never returns pairs with nothing in common", () => {
    const apart = [...stars("a", "x/", 5), ...stars("b", "y/", 5)];
    expect(detectCuratorOverlapPairs(input(["a", "b", "idle"], apart), { minSharedRepos: 0 })).toEqual([]);
  });

  it("falls back to the defaults for thresholds that are not finite", () => {
    expect(
      detectCuratorOverlapPairs(input(["a", "b"], events), { minSharedRepos: NaN, minJaccard: NaN }),
    ).toEqual(detectCuratorOverlapPairs(input(["a", "b"], events)));
  });

  it("sorts by similarity, then shared count, then login", () => {
    const all = [
      ...stars("a", "p/", 4),
      ...stars("b", "p/", 4),
      ...stars("c", "q/", 6),
      ...stars("d", "q/", 6),
      ...stars("e", "r/", 4),
      ...stars("f", "r/", 4),
      ...stars("g", "s/", 9),
      ...stars("h", "s/", 5),
    ];
    const pairs = detectCuratorOverlapPairs(input(["h", "g", "f", "e", "d", "c", "b", "a"], all));
    expect(pairs.map((p) => p.loginA + p.loginB)).toEqual(["cd", "ab", "ef", "gh"]);
  });

  it("counts repeated events once", () => {
    expect(detectCuratorOverlapPairs(input(["a", "b"], [...events, ...events]))).toEqual(
      detectCuratorOverlapPairs(input(["a", "b"], events)),
    );
  });
});

describe("login matching", () => {
  it("is case-insensitive and shows the tracked spelling", () => {
    const data = input(["AntFu"], [star("antfu", "x/1"), star("ANTFU", "x/2")]);
    expect(computeCuratorScorecard("aNtFu", data)).toMatchObject({ login: "AntFu", totalStars: 2 });
  });

  it("does not pair a curator with its own other spelling", () => {
    const data = input(["Ada", "ada"], [...stars("Ada", "x/", 6), ...stars("ada", "x/", 6)]);
    expect(computeAllCuratorScorecards(data)).toHaveLength(1);
    expect(detectCuratorOverlapPairs(data)).toEqual([]);
  });

  it("returns an empty scorecard for an untracked login", () => {
    const card = computeCuratorScorecard("ghost", input(["a"], [star("ghost", "x/1")]));
    expect(card).toEqual({
      ...computeCuratorScorecard("a", input(["a"], [])),
      login: "ghost",
    });
  });

  it("never counts the user as a curator", () => {
    const data = input(["a", "Me"], [...stars("a", "x/", 6, 20), ...stars("me", "x/", 6, 5)], {
      me: "me",
    });
    expect(computeAllCuratorScorecards(data)).toHaveLength(1);
    expect(computeCuratorScorecard("a", data)).toMatchObject({ consensusCount: 0, uniqueGemCount: 6 });
    expect(detectCuratorOverlapPairs(data)).toEqual([]);
  });

  it("keeps the tracked order and agrees with the single scorecard", () => {
    const data = input(["z", "a", "m"], [star("z", "x/1", 9), star("a", "x/1", 4)]);
    const cards = computeAllCuratorScorecards(data);
    expect(cards.map((c) => c.login)).toEqual(["z", "a", "m"]);
    for (const card of cards) expect(computeCuratorScorecard(card.login, data)).toEqual(card);
  });
});

describe("portfolio summary", () => {
  it("ranks early curators and leaves late ones out", () => {
    const summary = buildCuratorPortfolioSummary(
      input(
        ["late", "mid", "early", "loner"],
        [
          ...stars("late", "x/", 6, 5),
          ...stars("mid", "x/", 6, 20),
          ...stars("early", "x/", 6, 80),
          ...stars("loner", "y/", 6, 80),
        ],
      ),
    );
    expect(summary.topScouts[0]!.login).toBe("early");
    const names = summary.topScouts.map((c) => c.login);
    expect(names).not.toContain("late");
    expect(names).not.toContain("loner");
  });

  it("ranks keep rates by the smoothed value", () => {
    const summary = buildCuratorPortfolioSummary(
      input(
        ["lucky", "solid", "noise"],
        [...stars("lucky", "s/", 1), ...stars("solid", "l/", 20), ...stars("noise", "n/", 5)],
        {
          decisions: {
            ...decideMany("s/", 1, 0),
            ...decideMany("l/", 18, 2),
            ...decideMany("n/", 0, 5),
          },
        },
      ),
    );
    expect(summary.topKeepRate.map((c) => c.login)).toEqual(["solid", "lucky"]);
  });

  it("ranks exclusive finds and caps the list at five", () => {
    const logins = ["a", "b", "c", "d", "e", "f", "none"];
    const events = logins.slice(0, 6).flatMap((login, i) => stars(login, `${login}/`, i + 1));
    const summary = buildCuratorPortfolioSummary(input(logins, events));
    expect(summary.mostUnique.map((c) => c.login)).toEqual(["f", "e", "d", "c", "b"]);
  });

  it("lists dormant curators by silence, undated ones last", () => {
    const summary = buildCuratorPortfolioSummary(
      input(
        ["empty", "quiet", "silent", "cool", "busy"],
        [
          star("quiet", "x/1", 100),
          star("silent", "x/2", 900),
          star("cool", "x/3", 60),
          star("busy", "x/4", 1),
        ],
      ),
    );
    expect(summary.dormantCurators.map((c) => c.login)).toEqual(["silent", "quiet", "empty"]);
    expect(summary.activityCounts).toEqual({ active: 1, cooling: 1, dormant: 3 });
    expect(summary.curatorCount).toBe(5);
  });

  it("includes only redundant pairs", () => {
    const summary = buildCuratorPortfolioSummary(
      input(
        ["a", "b", "c"],
        [...stars("a", "x/", 10), ...stars("b", "x/", 10), ...stars("c", "x/", 4), ...stars("c", "z/", 20)],
      ),
    );
    expect(summary.redundantPairs.map((p) => [p.loginA, p.loginB])).toEqual([["a", "b"]]);
  });

  it("measures coverage", () => {
    const summary = buildCuratorPortfolioSummary(
      input(["a", "b"], [star("a", "x/1"), star("a", "x/2"), star("b", "x/2"), star("b", "x/3")], {
        repos: {
          "x/1": repo("x/1", "Rust", ["cli"]),
          "x/2": repo("X/2", "rust", ["CLI", "cli", "tui"]),
          "never/starred": repo("never/starred", "Go", ["web"]),
        },
      }),
    );
    expect(summary.coverage).toEqual({
      repoCount: 3,
      sharedRepoCount: 1,
      soloRepoCount: 2,
      languageCount: 1,
      topicCount: 2,
    });
  });

  it("scores an even language spread 100 and a single language 0", () => {
    const events = stars("a", "x/", 4);
    const diversity = (languages: string[]) =>
      buildCuratorPortfolioSummary(
        input(["a"], events, {
          repos: Object.fromEntries(languages.map((l, i) => [`x/${i}`, repo(`x/${i}`, l)])),
        }),
      ).diversity;
    expect(diversity(["Rust", "Go", "Zig", "C"])).toEqual({ language: 100, topic: 0, overall: 100 });
    expect(diversity(["Rust", "Rust", "Rust", "Rust"]).language).toBe(0);
    // H(3/4, 1/4) = 0.8113 bits, out of 1 bit.
    expect(diversity(["Rust", "Rust", "Rust", "Go"]).language).toBe(81.1);
  });

  it("averages language and topic diversity", () => {
    const { diversity } = buildCuratorPortfolioSummary(
      input(["a"], stars("a", "x/", 2), {
        repos: { "x/0": repo("x/0", "Rust", ["cli"]), "x/1": repo("x/1", "Go", ["cli"]) },
      }),
    );
    expect(diversity).toEqual({ language: 100, topic: 0, overall: 50 });
  });

  it("is all zeros and empty lists without curators", () => {
    const summary = buildCuratorPortfolioSummary(input([], [star("a", "x/1")]));
    expect(summary).toEqual({
      curatorCount: 0,
      activityCounts: { active: 0, cooling: 0, dormant: 0 },
      topScouts: [],
      topKeepRate: [],
      mostUnique: [],
      dormantCurators: [],
      redundantPairs: [],
      coverage: { repoCount: 0, sharedRepoCount: 0, soloRepoCount: 0, languageCount: 0, topicCount: 0 },
      diversity: { language: 0, topic: 0, overall: 0 },
    });
  });
});

describe("robustness", () => {
  it.each(["", "not a date", "2026-13-45T00:00:00Z", "1970-01-01T00:00:00Z", "2099-01-01T00:00:00Z"])(
    "keeps the star but ignores its date %j",
    (bad) => {
      const cards = computeAllCuratorScorecards(
        input(["a", "b"], [star("a", "x/1", bad), star("b", "x/1", 10)]),
      );
      expect(cards[0]).toMatchObject({
        totalStars: 1,
        consensusCount: 0,
        daysSinceLastStar: null,
        activityState: "dormant",
      });
      expect(cards[1]).toMatchObject({ consensusCount: 0, firstMoverCount: 0, uniqueGemCount: 0 });
      expectFinite(cards);
    },
  );

  it("prefers a usable date over a broken repeat, in either order", () => {
    const events = [star("a", "x/1", "bad"), star("a", "x/1", 7)];
    for (const list of [events, [...events].reverse()]) {
      expect(computeCuratorScorecard("a", input(["a"], list)).daysSinceLastStar).toBe(7);
    }
  });

  it("skips malformed events, curators, decisions and repositories", () => {
    const data = {
      tastemakers: [null, {}, { login: 5 }, { login: "  " }, { login: " a " }],
      events: [null, {}, { login: "a" }, { login: "a", repo: "" }, { login: "a", repo: "x/1" }],
      decisions: { "x/1": null },
      repos: { "x/1": null, "x/2": { fullName: "x/2" } },
      now: NOW,
    } as unknown as CuratorInsightsInput;
    expect(computeAllCuratorScorecards(data)).toMatchObject([{ login: "a", totalStars: 1 }]);
    expectFinite(buildCuratorPortfolioSummary(data));
  });

  it("falls back to the newest event when now is invalid", () => {
    const events = [star("a", "x/1", 50), star("b", "x/2", 10)];
    const cards = computeAllCuratorScorecards(input(["a", "b"], events, { now: new Date(NaN) }));
    expect(cards.map((c) => c.daysSinceLastStar)).toEqual([40, 0]);
    expectFinite(buildCuratorPortfolioSummary(input(["a"], [], { now: NaN })));
  });

  it("accepts now as epoch milliseconds", () => {
    const events = [star("a", "x/1", 50)];
    expect(computeAllCuratorScorecards(input(["a"], events, { now: NOW.getTime() }))).toEqual(
      computeAllCuratorScorecards(input(["a"], events)),
    );
  });

  it("treats prototype property names as ordinary logins and repositories", () => {
    const names = ["__proto__", "constructor", "toString", "hasOwnProperty"];
    const repos = JSON.parse(
      `{"__proto__": ${JSON.stringify(repo("__proto__", "__proto__", ["constructor"]))}}`,
    ) as Record<string, Repo>;
    const decisions = JSON.parse(
      '{"__proto__": {"repo": "__proto__", "decision": "keep", "decidedAt": ""}}',
    ) as Record<string, Decision>;
    const events = names.flatMap((login, i) =>
      [...names, "x/1", "x/2"].map((name) => star(login, name, 40 - i * 5)),
    );
    const data = input(names, events, { repos, decisions });

    const cards = computeAllCuratorScorecards(data);
    expect(cards.map((c) => c.login)).toEqual(names);
    expect(cards.map((c) => c.totalStars)).toEqual([6, 6, 6, 6]);
    expect(cards.map((c) => c.keepCount)).toEqual([1, 1, 1, 1]);
    expect(cards.map((c) => c.firstMoverCount)).toEqual([6, 0, 0, 0]);
    expect(detectCuratorOverlapPairs(data)).toHaveLength(6);
    expect(buildCuratorPortfolioSummary(data).coverage).toMatchObject({ languageCount: 1, topicCount: 1 });
    expect(Object.keys(Object.prototype)).toEqual([]);
    expect(({} as Record<string, unknown>).keepCount).toBeUndefined();
  });

  it("does not find inherited properties for untracked prototype names", () => {
    for (const login of ["__proto__", "constructor"]) {
      expect(computeCuratorScorecard(login, input(["a"], [star("a", "x/1")])).totalStars).toBe(0);
    }
  });

  it("neither changes its input nor depends on earlier calls", () => {
    const data = input(["b", "a"], [...stars("b", "x/", 6, 9), ...stars("a", "x/", 6, 3)], {
      decisions: decideMany("x/", 2, 2),
      repos: { "x/1": repo("x/1", "Go", ["b", "a"]) },
    });
    const before = structuredClone(data);
    const first = buildCuratorPortfolioSummary(data);
    expect(buildCuratorPortfolioSummary(data)).toEqual(first);
    expect(data).toEqual(before);
  });
});

describe("scale", () => {
  it("handles 5,000 repositories, 50 curators and 15,000 events", () => {
    const REPOS = 5_000;
    const CURATORS = 50;
    const EVENTS = 15_000;
    const rnd = random(17);
    const int = (max: number) => Math.floor(rnd() * max);

    const languages = ["TypeScript", "Rust", "Python", "Go", "Zig", ""];
    const names = Array.from({ length: REPOS }, (_, i) => `Owner${i % 900}/repo-${i}`);
    const repos = Object.fromEntries(
      names.map((name) => [
        name,
        repo(name, languages[int(languages.length)]!, [`t${int(40)}`, `t${int(40)}`]),
      ]),
    );
    const decisions = decide(
      Object.fromEntries(
        names.filter((_, i) => i % 3 === 0).map((name, i) => [name, i % 2 ? "keep" : "skip"]),
      ),
    );
    // Distinct pairs; the squared draw makes some repositories far more popular than others.
    const seen = new Set<string>();
    const events: StarEvent[] = [];
    while (events.length < EVENTS) {
      const curator = int(CURATORS);
      const target = events.length < REPOS ? events.length : Math.floor(rnd() ** 2 * REPOS);
      const key = `${curator}:${target}`;
      if (seen.has(key)) continue;
      seen.add(key);
      events.push(star(`curator${curator}`, names[target]!, rnd() * 700));
    }
    const data = input(
      Array.from({ length: CURATORS }, (_, i) => `Curator${i}`),
      events,
      { repos, decisions },
    );

    const timings: number[] = [];
    let summary = buildCuratorPortfolioSummary(input([], []));
    for (let run = 0; run < 6; run++) {
      const start = performance.now();
      summary = buildCuratorPortfolioSummary(data);
      timings.push(performance.now() - start);
    }
    console.log(
      `curator portfolio 5k repos / 50 curators / 15k events: cold ${timings[0]!.toFixed(1)} ms, ` +
        `warm best ${Math.min(...timings.slice(1)).toFixed(1)} ms`,
    );

    // Far above the measured time: this catches a quadratic regression, not a slow CI runner.
    expect(timings[0]!).toBeLessThan(2_000);
    expect(summary.coverage.repoCount).toBe(REPOS);
    expect(summary.curatorCount).toBe(CURATORS);
    expectFinite(summary);

    const cards = computeAllCuratorScorecards(data);
    expect(cards.reduce((sum, card) => sum + card.totalStars, 0)).toBe(EVENTS);
    expect(cards.reduce((sum, card) => sum + card.uniqueGemCount, 0)).toBe(
      summary.coverage.soloRepoCount,
    );
  });

  it("agrees with a direct computation on random data", () => {
    const rnd = random(99);
    const logins = ["a", "b", "c", "d", "e"];
    const events = Array.from({ length: 120 }, () =>
      star(logins[Math.floor(rnd() * 5)]!, `x/${Math.floor(rnd() * 30)}`, Math.floor(rnd() * 200)),
    );
    const data = input(logins, events);

    // Earliest day per curator and repository, then the definitions spelled out.
    const day = (login: string, name: string) =>
      Math.min(
        ...events
          .filter((e) => e.login === login && e.repo === name)
          .map((e) => Math.floor(Date.parse(e.starredAt) / DAY_MS)),
      );
    const mid = (values: number[]) => {
      const s = [...values].sort((x, y) => x - y);
      return (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2;
    };
    const names = Array.from(new Set(events.map((e) => e.repo)));
    for (const login of logins) {
      const leads: number[] = [];
      let first = 0;
      for (const name of names) {
        const own = day(login, name);
        const others = logins.filter((l) => l !== login).map((l) => day(l, name)).filter(Number.isFinite);
        if (!Number.isFinite(own) || others.length === 0) continue;
        leads.push(mid(others) - own);
        if (own < Math.min(...others)) first++;
      }
      const card: CuratorScorecard = computeCuratorScorecard(login, data);
      expect(card.firstMoverCount).toBe(first);
      expect(card.consensusCount).toBe(leads.length);
      expect(card.medianLeadDays).toBe(mid(leads));
    }
  });
});

/** mulberry32 */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
