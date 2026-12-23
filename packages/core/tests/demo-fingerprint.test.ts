import { describe, expect, it } from "vitest";
import { createDemoState, getDemoTrendingSeed } from "../src/demo/snapshot.ts";
import {
  demoDecisionKey,
  demoEventKey,
  demoSuggestionKey,
  demoTastemakerKey,
  getDemoFingerprint,
} from "../src/demo/fingerprint.ts";

const norm = (value: string | undefined | null) => (value ?? "").trim().toLowerCase();

describe("demo fingerprint stays in lockstep with the lazy snapshot", () => {
  it("matches every key derived from the snapshot state", () => {
    const demo = createDemoState();
    const seed = getDemoTrendingSeed();
    const fp = getDemoFingerprint();

    expect(fp.me).toBe(demo.config.me);
    expect(fp.lastSyncedAt).toBe(demo.config.lastSyncedAt ?? "");
    expect(fp.trendingUpdatedAt).toBe(seed.trending.updatedAt);

    const eventKeys = new Set(
      demo.events.map((ev) => demoEventKey(ev.login, ev.repo, ev.starredAt)),
    );
    expect(fp.eventKeys.size).toBe(eventKeys.size);
    for (const key of eventKeys) expect(fp.eventKeys.has(key)).toBe(true);

    const repoKeys = new Set([
      ...Object.keys(demo.repos).map((name) => norm(name)),
      ...Object.keys(seed.repos).map((name) => norm(name)),
    ]);
    expect(fp.repoKeys.size).toBe(repoKeys.size);
    for (const key of repoKeys) expect(fp.repoKeys.has(key)).toBe(true);

    const tastemakerKeys = new Set(
      demo.config.tastemakers.map((tm) => demoTastemakerKey(tm.login, tm.note, tm.weight)),
    );
    expect(fp.tastemakerKeys.size).toBe(tastemakerKeys.size);
    for (const key of tastemakerKeys) expect(fp.tastemakerKeys.has(key)).toBe(true);

    const tastemakerLogins = new Set(demo.config.tastemakers.map((tm) => norm(tm.login)));
    expect(fp.tastemakerLogins.size).toBe(tastemakerLogins.size);
    for (const key of tastemakerLogins) expect(fp.tastemakerLogins.has(key)).toBe(true);

    const suggestionKeys = new Set(
      demo.suggestions.map((s) => demoSuggestionKey(s.login, s.shared)),
    );
    expect(fp.suggestionKeys.size).toBe(suggestionKeys.size);
    for (const key of suggestionKeys) expect(fp.suggestionKeys.has(key)).toBe(true);

    const trendingRepoKeys = new Set(seed.trending.repoNames.map((name) => norm(name)));
    expect(fp.trendingRepoKeys.size).toBe(trendingRepoKeys.size);
    for (const key of trendingRepoKeys) expect(fp.trendingRepoKeys.has(key)).toBe(true);

    const seedDecisionKeys = new Set(
      Object.values(demo.decisions).map((d) =>
        demoDecisionKey(
          d.repo,
          d.decidedAt,
          d.decision,
          d.reason,
          d.note,
          d.tags,
          d.actionId,
          d.reasonCode,
        ),
      ),
    );
    expect(fp.seedDecisionKeys.size).toBe(seedDecisionKeys.size);
    for (const key of seedDecisionKeys) expect(fp.seedDecisionKeys.has(key)).toBe(true);
  });
});
