/**
 * The core hot paths at the size of a heavy account: 5,000 starred repositories and 15,000
 * events from 40 curators.
 *
 * Every path is timed on fresh input ("cold", caches empty) and again ("warm"). The limits are
 * many times the measured values: they catch a quadratic regression, not a slow CI runner.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { autoTagReposBatchHeuristic } from "../src/autoTagger.ts";
import { searchLibraryItems, type LibrarySearchItem } from "../src/librarySearch.ts";
import type { HttpPort } from "../src/ports.ts";
import { RELEASE_RADAR_BATCH_SIZE, scanReleaseRadar } from "../src/releaseRadar.ts";
import {
  buildRepoEventIndex,
  computeConsensus,
  computeGems,
  computeLibraryHealth,
  computeTasteDiff,
  computeTasteFingerprint,
  computeTrending,
} from "../src/signals.ts";
import { auditStarLibraryHealth } from "../src/starHealth.ts";
import type { Repo, StarEvent, Tastemaker } from "../src/types.ts";

const REPO_COUNT = 5_000;
const EVENT_COUNT = 15_000;
const CURATOR_COUNT = 40;
const ME = "me";
const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-18T00:00:00Z");
const WARM_RUNS = 5;

vi.setConfig({ testTimeout: 60_000 });

const TOPICS = [
  "cli", "mcp", "ai-agents", "llm", "rust", "wasm", "editor", "database", "observability",
  "self-hosted", "kubernetes", "react", "security", "pdf", "audio", "testing", "compiler",
  "terminal", "graphics", "networking",
];
const WORDS = [
  "fast", "terminal", "agent", "debugger", "viewer", "compiler", "renderer", "workflow",
  "embedded", "database", "streaming", "parser", "toolkit", "server", "editor", "incremental",
  "typed", "offline", "distributed", "scheduler", "profiler", "sandbox", "runtime", "gateway",
];
const LANGUAGES = ["TypeScript", "Rust", "Python", "Go", "Zig", "C++", ""];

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

const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function buildFixture() {
  const rnd = random(5_000);
  const int = (max: number) => Math.floor(rnd() * max);
  const pick = <T>(list: readonly T[]) => list[int(list.length)]!;
  const some = (list: readonly string[], count: number) =>
    Array.from(new Set(Array.from({ length: count }, () => pick(list))));

  const list = Array.from({ length: REPO_COUNT }, (_, i): Repo => {
    const fullName = `owner${int(1_500)}/${pick(WORDS)}-${pick(WORDS)}-${i}`;
    return {
      fullName,
      description: `${some(WORDS, 10).join(" ")}${i % 50 === 0 ? ", no longer maintained" : ""}`,
      language: pick(LANGUAGES),
      stars: 10 + int(5_000),
      topics: some(TOPICS, int(5)),
      createdAt: daysAgo(200 + int(1_500)),
      pushedAt: daysAgo(int(900)),
      archived: i % 40 === 0,
      htmlUrl: `https://github.com/${fullName}`,
      ...(i % 3 && { license: "MIT" }),
    };
  });
  const tastemakers = Array.from(
    { length: CURATOR_COUNT },
    (_, i): Tastemaker => ({ login: `Curator${i}`, note: "", weight: 1 + (i % 3) / 2 }),
  );
  // The reader starred the first fifth, so the other repositories stay open as recommendations.
  const mine = list.slice(0, REPO_COUNT / 5);
  const star = (login: string, repo: Repo): StarEvent => ({
    login,
    repo: repo.fullName,
    starredAt: daysAgo(rnd() * 365),
    starsWhenSeen: repo.stars,
  });
  const events = [
    ...mine.map((repo) => star(ME, repo)),
    ...Array.from({ length: EVENT_COUNT - mine.length }, () =>
      star(pick(tastemakers).login, pick(list)),
    ),
  ];
  const items = list.map(
    (repo, i): LibrarySearchItem => ({
      ...repo,
      note: i % 4 ? "" : `remember this ${pick(WORDS)}`,
      tags: some(TOPICS, int(3)),
      lists: i % 5 ? [] : ["Weekend"],
      curators: some(tastemakers.map((t) => t.login), 3),
      summary: `A ${pick(WORDS)} for ${pick(WORDS)} people`,
      kept: true,
    }),
  );
  return { list, repos: Object.fromEntries(list.map((r) => [r.fullName, r])), tastemakers, events, items };
}

/** A copy without any of the identity-keyed caches of the original. */
const clone = <T>(value: T): T => structuredClone(value);
const fixture = buildFixture();

const report: string[] = [];
afterAll(() => console.info(`5k stars / 15k events\n${report.join("\n")}`));

/** Allocated bytes; a garbage collection in between makes the number meaningless (null). */
function allocated(before: number): number | null {
  const bytes = process.memoryUsage().heapUsed - before;
  return bytes >= 0 ? bytes : null;
}

async function measure<I, R>(
  label: string,
  limitMs: number,
  makeInput: () => I,
  run: (input: I) => R | Promise<R>,
): Promise<R> {
  const input = makeInput();
  const heap = process.memoryUsage().heapUsed;
  const coldStart = performance.now();
  const result = await run(input);
  const cold = performance.now() - coldStart;
  const bytes = allocated(heap);
  const warm: number[] = [];
  for (let i = 0; i < WARM_RUNS; i += 1) {
    const start = performance.now();
    await run(input);
    warm.push(performance.now() - start);
  }
  warm.sort((a, b) => a - b);
  const median = warm[Math.floor(WARM_RUNS / 2)]!;
  report.push(
    `${label.padEnd(34)} cold ${cold.toFixed(1).padStart(7)} ms   warm ${median.toFixed(1).padStart(7)} ms   heap ${
      bytes === null ? "(gc)" : `${(bytes / 1_048_576).toFixed(1)} MB`
    }`,
  );
  expect(cold).toBeLessThan(limitMs);
  // The fastest run, so that a busy machine does not fail the build.
  expect(warm[0]).toBeLessThan(limitMs / 2);
  return result;
}

describe("5,000 stars and 15,000 events", () => {
  it("uses a fixture of the promised size", () => {
    expect(Object.keys(fixture.repos)).toHaveLength(REPO_COUNT);
    expect(fixture.events).toHaveLength(EVENT_COUNT);
  });

  it("searches the library", async () => {
    const items = () => clone(fixture.items);
    const words = await measure("librarySearch: words", 2_000, items, (list) =>
      searchLibraryItems(list, "terminal agent", { now: NOW }),
    );
    expect(words.length).toBeGreaterThan(100);
    expect(words.length).toBeLessThan(REPO_COUNT);
    const filtered = await measure("librarySearch: filters", 2_000, items, (list) =>
      searchLibraryItems(list, "lang:rust stars:>100 #cli -is:archived", { now: NOW }),
    );
    expect(filtered.length).toBeGreaterThan(0);
    const all = await measure("librarySearch: empty query", 1_000, items, (list) =>
      searchLibraryItems(list, "", { now: NOW }),
    );
    expect(all).toHaveLength(REPO_COUNT);
  });

  it("audits the library health", async () => {
    const summary = await measure(
      "starHealth: audit",
      1_500,
      () => clone(fixture.list).map((repo, i) => ({ repo, tags: fixture.items[i]!.tags })),
      (list) => auditStarLibraryHealth(list, { now: NOW.getTime() }),
    );
    expect(summary.total).toBe(REPO_COUNT);
    expect(summary.counts.archived).toBe(REPO_COUNT / 40);
  });

  it("tags the library", async () => {
    // A long-time user's vocabulary: every custom tag is one more term to look for.
    const existingVocabulary = Array.from({ length: 300 }, (_, i) => `custom-${i}`);
    const result = await measure("autoTagger: batch", 3_000, () => clone(fixture.list), (list) =>
      autoTagReposBatchHeuristic(list, { existingVocabulary }),
    );
    expect(Object.keys(result.tagsByRepo)).toHaveLength(REPO_COUNT);
    expect(result.newlyTaggedCount).toBeGreaterThan(REPO_COUNT / 2);
  });

  it("computes every signal", async () => {
    const input = () => clone({ events: fixture.events, repos: fixture.repos });
    const { tastemakers } = fixture;
    const index = await measure("signals: event index", 1_500, input, ({ events }) =>
      buildRepoEventIndex(events),
    );
    expect(index.validEventCount).toBe(EVENT_COUNT);
    const consensus = await measure("signals: consensus", 2_000, input, ({ events, repos }) =>
      computeConsensus(events, { repos, windowDays: 90, now: NOW }),
    );
    expect(consensus.length).toBeGreaterThan(100);
    const gems = await measure("signals: gems", 2_000, input, ({ events, repos }) =>
      computeGems(events, { repos, now: NOW }),
    );
    expect(gems.length).toBeGreaterThan(0);
    const taste = await measure("signals: taste diff", 8_000, input, ({ events, repos }) =>
      computeTasteDiff(events, ME, tastemakers, { repos, now: NOW }),
    );
    expect(taste.items.length).toBeGreaterThan(500);
    const trending = await measure("signals: trending", 8_000, input, ({ repos }) =>
      computeTrending(Object.keys(repos), repos, {
        myRepos: new Set(fixture.list.slice(0, REPO_COUNT / 5).map((r) => r.fullName)),
        now: NOW,
      }),
    );
    expect(trending.global.length).toBeGreaterThan(1_000);
    const health = await measure("signals: library health", 1_000, input, ({ repos }) =>
      computeLibraryHealth(Object.keys(repos), repos, 365, NOW),
    );
    expect(health.length).toBeGreaterThan(0);
    const fingerprint = await measure("signals: taste fingerprint", 1_000, input, ({ repos }) =>
      computeTasteFingerprint(Object.keys(repos), repos),
    );
    expect(fingerprint.total).toBeGreaterThan(REPO_COUNT / 2);
  });

  it("scans the releases", async () => {
    const http: HttpPort = {
      request: async ({ body }) => {
        const { variables } = JSON.parse(body ?? "{}") as { variables: Record<string, string> };
        const count = Object.keys(variables).length / 2;
        const data = Object.fromEntries(
          Array.from({ length: count }, (_, i) => [
            `r${i}`,
            {
              latestRelease: {
                tagName: `v${i % 4}.2.0`,
                name: "",
                publishedAt: daysAgo(i),
                url: `https://github.com/${variables[`o${i}`]}/${variables[`n${i}`]}/releases`,
                isPrerelease: false,
                description: "## Changes\n\n- **Faster** [startup](https://example.com/1)\n".repeat(8),
              },
            },
          ]),
        );
        return { status: 200, headers: {}, text: JSON.stringify({ data }) };
      },
    };
    const result = await measure(
      "releaseRadar: scan",
      5_000,
      () => fixture.list.map(({ fullName }) => ({ fullName, lastSeenTag: "v0.9.0" })),
      (list) => scanReleaseRadar(list, { http, token: "test", now: () => NOW.getTime() }),
    );
    expect(result.items).toHaveLength(REPO_COUNT);
    expect(result.requests).toBe(Math.ceil(REPO_COUNT / RELEASE_RADAR_BATCH_SIZE));
  });
});
