/**
 * decision-scorecard.test.ts
 *
 * 開源選型加權評分矩陣與 ADR 決策紀錄產生引擎的測試。
 *
 * 覆蓋：數值不變量、權重預設、授權分級、封存懲罰、候選去重與髒輸入防護、
 * ADR Markdown 結構與私密性、五語系在地化，以及私人筆記與金鑰的隔離。
 *
 * 假金鑰刻意在執行期組裝，避免觸發推送保護。
 */

import { describe, expect, it } from "vitest";
import {
  DECISION_SCORECARD_LOCALES,
  DEFAULT_MAX_SCORECARD_CANDIDATES,
  MAX_SCORECARD_CANDIDATES,
  classifyScorecardLicense,
  escapeScorecardMarkdown,
  evaluateDecisionScorecard,
  formatDecisionAdrMarkdown,
  getScorecardPresetWeights,
  redactScorecardSecrets,
  resolveScorecardLocale,
  type DecisionScorecardReport,
  type ScorecardCandidateInput,
  type ScorecardPresetId,
  type ScorecardWeights,
} from "../src/decisionScorecard.ts";

const NOW = "2026-06-01T00:00:00.000Z";

const FAKE = {
  ghp: ["ghp", "_", "a1b2c3d4e5f6g7h8i9j0"].join(""),
  pat: ["github_pat", "_", "11ABCDEFG0abcdefghij"].join(""),
  sk: ["sk", "-", "abcdEFGH1234ijklMNOP5678"].join(""),
  google: ["AIza", "SyD3xQ0aZb7c9d1e2f3g4h5i6j7k8l9m0n1"].join(""),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  bearer: ["Bearer", " ", "abcdefghijklmnopqrstuvwxyz012345"].join(""),
};

const NOTE = "PRIVATE-NOTE-MARKER";

function candidate(
  fullName: string,
  overrides: Partial<ScorecardCandidateInput> = {},
): ScorecardCandidateInput {
  return {
    fullName,
    stars: 1200,
    forks: 42,
    archived: false,
    pushedAt: "2026-05-20T10:00:00.000Z",
    licenseSpdx: "MIT",
    description: "A fast and well documented library for the ingestion layer.",
    homepage: "https://example.com",
    topics: ["database", "rust"],
    curatorCount: 6,
    releaseCountRecent: 3,
    ...overrides,
  };
}

const SAMPLE: ScorecardCandidateInput[] = [
  candidate("acme/vector-db", { stars: 5000, licenseSpdx: "Apache-2.0" }),
  candidate("acme/rust-http", { stars: 900, licenseSpdx: "MPL-2.0" }),
  candidate("acme/py-search", {
    stars: 120,
    licenseSpdx: "GPL-3.0",
    archived: true,
    description: "Archived, but still referenced by the notebook.",
  }),
];

function report(
  candidates: readonly ScorecardCandidateInput[] = SAMPLE,
  overrides: Parameters<typeof evaluateDecisionScorecard>[1] = {},
): DecisionScorecardReport {
  return evaluateDecisionScorecard(candidates, { now: NOW, locale: "en", ...overrides });
}

function weightSum(weights: ScorecardWeights): number {
  return (
    weights.maintenance +
    weights.maturity +
    weights.license +
    weights.documentation +
    weights.endorsement
  );
}

function dimensionValues(entry: DecisionScorecardReport["candidates"][number]): number[] {
  return [
    entry.dimensions.maintenance,
    entry.dimensions.maturity,
    entry.dimensions.license,
    entry.dimensions.documentation,
    entry.dimensions.endorsement,
  ];
}

describe("getScorecardPresetWeights", () => {
  it("returns the balanced weights", () => {
    expect(getScorecardPresetWeights("balanced")).toEqual({
      maintenance: 20,
      maturity: 25,
      license: 20,
      documentation: 15,
      endorsement: 20,
    });
  });

  it("returns the production stability weights", () => {
    expect(getScorecardPresetWeights("production_stability")).toEqual({
      maintenance: 35,
      maturity: 25,
      license: 20,
      documentation: 10,
      endorsement: 10,
    });
  });

  it("returns the bleeding edge weights", () => {
    expect(getScorecardPresetWeights("bleeding_edge")).toEqual({
      maintenance: 15,
      maturity: 15,
      license: 10,
      documentation: 20,
      endorsement: 40,
    });
  });

  it("returns the commercial safe weights", () => {
    expect(getScorecardPresetWeights("commercial_safe")).toEqual({
      maintenance: 20,
      maturity: 10,
      license: 40,
      documentation: 10,
      endorsement: 20,
    });
  });

  it("gives every preset a weight sum of exactly 100", () => {
    const presets: ScorecardPresetId[] = [
      "balanced",
      "production_stability",
      "bleeding_edge",
      "commercial_safe",
    ];
    for (const preset of presets) {
      expect(weightSum(getScorecardPresetWeights(preset))).toBe(100);
    }
  });

  it("peaks on a different dimension for every preset", () => {
    const peak = (preset: ScorecardPresetId): string => {
      const weights = getScorecardPresetWeights(preset);
      const entries: Array<[string, number]> = [
        ["maintenance", weights.maintenance],
        ["maturity", weights.maturity],
        ["license", weights.license],
        ["documentation", weights.documentation],
        ["endorsement", weights.endorsement],
      ];
      let best = entries[0];
      for (const entry of entries) if (entry[1] > best[1]) best = entry;
      return best[0];
    };
    const peaks = [
      peak("balanced"),
      peak("production_stability"),
      peak("bleeding_edge"),
      peak("commercial_safe"),
    ];
    expect(new Set(peaks).size).toBe(4);
  });

  it("hands out a copy, so the preset cannot be mutated from outside", () => {
    const weights = getScorecardPresetWeights("balanced");
    weights.maintenance = 999;
    expect(getScorecardPresetWeights("balanced").maintenance).toBe(20);
  });

  it("falls back to the balanced weights for an unknown preset", () => {
    const weights = getScorecardPresetWeights("nope" as ScorecardPresetId);
    expect(weights).toEqual(getScorecardPresetWeights("balanced"));
  });
});

describe("evaluateDecisionScorecard basics", () => {
  it("handles an empty candidate list", () => {
    const out = report([]);
    expect(out.candidates).toEqual([]);
    expect(out.winnerFullName).toBeNull();
    expect(out.leadMargin).toBe(0);
    expect(out.isCloseCall).toBe(false);
    expect(out.summaryText.length).toBeGreaterThan(0);
  });

  it("handles a single candidate", () => {
    const out = report([candidate("acme/only")]);
    expect(out.candidates.length).toBe(1);
    expect(out.winnerFullName).toBe("acme/only");
    expect(out.leadMargin).toBe(0);
    expect(out.isCloseCall).toBe(false);
  });

  it("sorts the candidates by total score, descending", () => {
    const out = report();
    const scores = out.candidates.map((entry) => entry.totalScore);
    const sorted = scores.slice().sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });

  it("breaks a tie on the full name, ascending", () => {
    const out = report([candidate("zeta/one"), candidate("alpha/two")]);
    expect(out.candidates[0].fullName).toBe("alpha/two");
    expect(out.candidates[1].fullName).toBe("zeta/one");
  });

  it("numbers the ranks from one, in order", () => {
    const out = report();
    expect(out.candidates.map((entry) => entry.rank)).toEqual([1, 2, 3]);
  });

  it("reports the lead margin between the first and the second candidate", () => {
    const out = report();
    expect(out.leadMargin).toBe(out.candidates[0].totalScore - out.candidates[1].totalScore);
    expect(out.leadMargin).toBeGreaterThan(0);
  });

  it("reports no lead margin when there is only one candidate", () => {
    const out = report([candidate("acme/only")]);
    expect(out.leadMargin).toBe(0);
  });

  it("flags a close call when the lead margin is at most five", () => {
    const out = report([
      candidate("acme/a", { stars: 1000 }),
      candidate("acme/b", { stars: 1000, description: "A fast and well documented library for the ingestion." }),
    ]);
    expect(out.leadMargin).toBeLessThanOrEqual(5);
    expect(out.isCloseCall).toBe(true);
  });

  it("does not flag a close call when the margin is wider than five", () => {
    const out = report([
      candidate("acme/a", { stars: 20000, curatorCount: 20 }),
      candidate("acme/b", { stars: 1, curatorCount: 0, description: "old" }),
    ]);
    expect(out.leadMargin).toBeGreaterThan(5);
    expect(out.isCloseCall).toBe(false);
  });

  it("does not flag a close call with a single candidate", () => {
    const out = report([candidate("acme/only")]);
    expect(out.isCloseCall).toBe(false);
  });

  it("names the winner in the summary", () => {
    const out = report();
    expect(out.summaryText).toContain(out.winnerFullName as string);
  });

  it("uses the injected instant for the evaluation time", () => {
    const out = report(SAMPLE, { now: "2020-01-02T03:04:05.000Z" });
    expect(out.evaluatedAt).toBe("2020-01-02T03:04:05.000Z");
  });

  it("accepts a Date as the evaluation instant", () => {
    const out = report(SAMPLE, { now: new Date("2020-01-02T03:04:05.000Z") });
    expect(out.evaluatedAt).toBe("2020-01-02T03:04:05.000Z");
  });

  it("renders the same bytes for the same input", () => {
    expect(JSON.stringify(report())).toBe(JSON.stringify(report()));
  });

  it("keeps every score a finite number", () => {
    const out = report();
    for (const entry of out.candidates) {
      expect(Number.isFinite(entry.totalScore)).toBe(true);
      for (const value of dimensionValues(entry)) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("keeps every dimension score inside the 0..100 range", () => {
    const out = report();
    for (const entry of out.candidates) {
      for (const value of dimensionValues(entry)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
        expect(Number.isInteger(value)).toBe(true);
      }
    }
  });

  it("keeps the total score an integer inside the 0..100 range", () => {
    const out = report();
    for (const entry of out.candidates) {
      expect(Number.isInteger(entry.totalScore)).toBe(true);
      expect(entry.totalScore).toBeGreaterThanOrEqual(0);
      expect(entry.totalScore).toBeLessThanOrEqual(100);
    }
  });
});

describe("evaluateDecisionScorecard weights", () => {
  it("normalizes the weights so that they add up to 100", () => {
    const out = report();
    expect(weightSum(out.normalizedWeights)).toBe(100);
  });

  it("keeps every normalized weight non-negative", () => {
    const out = report();
    for (const value of Object.values(out.normalizedWeights)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(value)).toBe(true);
    }
  });

  it("keeps the preset weights when no override is given", () => {
    const out = report(SAMPLE, { preset: "commercial_safe" });
    expect(out.normalizedWeights).toEqual(getScorecardPresetWeights("commercial_safe"));
  });

  it("applies a custom override", () => {
    const out = report(SAMPLE, { customWeights: { maintenance: 70 } });
    expect(out.normalizedWeights.maintenance).toBeGreaterThan(
      out.normalizedWeights.maturity,
    );
    expect(weightSum(out.normalizedWeights)).toBe(100);
  });

  it("keeps the other dimensions proportional when one dimension is overridden", () => {
    const out = report(SAMPLE, { customWeights: { maintenance: 70 } });
    expect(out.normalizedWeights.documentation).toBeLessThan(
      out.normalizedWeights.license,
    );
    expect(weightSum(out.normalizedWeights)).toBe(100);
  });

  it("falls back to the preset weights for a negative override", () => {
    const out = report(SAMPLE, { preset: "bleeding_edge", customWeights: { maintenance: -50 } });
    expect(out.normalizedWeights).toEqual(getScorecardPresetWeights("bleeding_edge"));
  });

  it("falls back to the preset weights when every override is zero", () => {
    const out = report(SAMPLE, {
      preset: "commercial_safe",
      customWeights: {
        maintenance: 0,
        maturity: 0,
        license: 0,
        documentation: 0,
        endorsement: 0,
      },
    });
    expect(out.normalizedWeights).toEqual(getScorecardPresetWeights("commercial_safe"));
  });

  it("rejects a NaN override", () => {
    const out = report(SAMPLE, { customWeights: { license: Number.NaN } });
    expect(out.normalizedWeights).toEqual(getScorecardPresetWeights("balanced"));
  });

  it("rejects an infinite override", () => {
    const out = report(SAMPLE, { customWeights: { license: Number.POSITIVE_INFINITY } });
    expect(out.normalizedWeights).toEqual(getScorecardPresetWeights("balanced"));
  });

  it("lets the endorsement weight decide under the bleeding edge preset", () => {
    const out = report(
      [
        candidate("acme/plain", { curatorCount: 0 }),
        candidate("acme/backed", { curatorCount: 5 }),
      ],
      { preset: "bleeding_edge" },
    );
    expect(out.winnerFullName).toBe("acme/backed");
  });

  it("lets the license weight decide under the commercial safe preset", () => {
    const out = report(
      [
        candidate("acme/copyleft", { licenseSpdx: "GPL-3.0" }),
        candidate("acme/permissive", { licenseSpdx: "MIT" }),
      ],
      { preset: "commercial_safe" },
    );
    expect(out.winnerFullName).toBe("acme/permissive");
  });

  it("lets the maintenance weight decide under the production stability preset", () => {
    const out = report(
      [
        candidate("acme/stale", { pushedAt: "2023-01-01T00:00:00.000Z" }),
        candidate("acme/fresh", { pushedAt: "2026-05-30T00:00:00.000Z" }),
      ],
      { preset: "production_stability" },
    );
    expect(out.winnerFullName).toBe("acme/fresh");
  });

  it("ignores an unknown preset and uses the balanced weights", () => {
    const out = report(SAMPLE, { preset: "nope" as ScorecardPresetId });
    expect(out.preset).toBe("balanced");
    expect(out.normalizedWeights).toEqual(getScorecardPresetWeights("balanced"));
  });
});

describe("evaluateDecisionScorecard dimension rules", () => {
  it("penalizes an archived project on maintenance", () => {
    const out = report([candidate("acme/archived", { archived: true })]);
    expect(out.candidates[0].dimensions.maintenance).toBeLessThanOrEqual(5);
  });

  it("warns about an archived project in the risks", () => {
    const out = report([candidate("acme/archived", { archived: true })], { locale: "zh-TW" });
    expect(out.candidates[0].risks.join(" ")).toContain("專案已封存");
  });

  it("marks the archived flag on the breakdown", () => {
    const out = report([candidate("acme/archived", { archived: true })]);
    expect(out.candidates[0].archived).toBe(true);
  });

  it("scores a permissive license at the top", () => {
    const permissive = ["MIT", "Apache-2.0", "BSD-3-Clause", "ISC", "Unlicense", "0BSD", "Zlib", "BSL-1.0"];
    for (const license of permissive) {
      const out = report([candidate("acme/x", { licenseSpdx: license })]);
      expect(out.candidates[0].dimensions.license).toBe(100);
    }
  });

  it("scores a weak copyleft license in the middle", () => {
    for (const license of ["MPL-2.0", "LGPL-3.0", "EPL-2.0"]) {
      const out = report([candidate("acme/x", { licenseSpdx: license })]);
      expect(out.candidates[0].dimensions.license).toBe(70);
    }
  });

  it("scores a strong copyleft license low", () => {
    for (const license of ["GPL-3.0", "GPL-2.0", "AGPL-3.0", "BUSL-1.1", "SSPL-1.0"]) {
      const out = report([candidate("acme/x", { licenseSpdx: license })]);
      expect(out.candidates[0].dimensions.license).toBe(35);
    }
  });

  it("scores a missing license as unknown", () => {
    const out = report([candidate("acme/x", { licenseSpdx: null })]);
    expect(out.candidates[0].dimensions.license).toBe(45);
  });

  it("scores a NOASSERTION license as unknown", () => {
    const out = report([candidate("acme/x", { licenseSpdx: "NOASSERTION" })]);
    expect(out.candidates[0].dimensions.license).toBe(45);
  });

  it("warns about a strong copyleft license in the risks", () => {
    const out = report([candidate("acme/x", { licenseSpdx: "AGPL-3.0" })], { locale: "zh-TW" });
    expect(out.candidates[0].risks.join(" ")).toContain("Copyleft");
  });

  it("warns about an unknown license in the risks", () => {
    const out = report([candidate("acme/x", { licenseSpdx: null })], { locale: "zh-TW" });
    expect(out.candidates[0].risks.join(" ")).toContain("授權不明");
  });

  it("keeps the license identifier on the breakdown", () => {
    const out = report([candidate("acme/x", { licenseSpdx: "Apache-2.0" })]);
    expect(out.candidates[0].licenseSpdx).toBe("Apache-2.0");
  });

  it("reports a null license identifier when there is none", () => {
    const out = report([candidate("acme/x", { licenseSpdx: null })]);
    expect(out.candidates[0].licenseSpdx).toBeNull();
  });

  it("lists at most three strengths", () => {
    const out = report();
    for (const entry of out.candidates) {
      expect(entry.strengths.length).toBeLessThanOrEqual(3);
    }
  });

  it("lists at most three risks", () => {
    const out = report();
    for (const entry of out.candidates) {
      expect(entry.risks.length).toBeLessThanOrEqual(3);
    }
  });

  it("gives a healthy candidate at least one strength", () => {
    const out = report([candidate("acme/good")]);
    expect(out.candidates[0].strengths.length).toBeGreaterThan(0);
  });

  it("classifies the license tiers", () => {
    expect(classifyScorecardLicense("MIT")).toBe("permissive");
    expect(classifyScorecardLicense("Apache-2.0")).toBe("permissive");
    expect(classifyScorecardLicense("MPL-2.0")).toBe("weak_copyleft");
    expect(classifyScorecardLicense("LGPL-3.0")).toBe("weak_copyleft");
    expect(classifyScorecardLicense("GPL-3.0")).toBe("strict");
    expect(classifyScorecardLicense("AGPL-3.0")).toBe("strict");
    expect(classifyScorecardLicense("BUSL-1.1")).toBe("strict");
    expect(classifyScorecardLicense("SSPL-1.0")).toBe("strict");
    expect(classifyScorecardLicense(null)).toBe("unknown");
    expect(classifyScorecardLicense("NOASSERTION")).toBe("unknown");
  });

  it("matches the license identifier regardless of the casing", () => {
    expect(classifyScorecardLicense("mit")).toBe("permissive");
    expect(classifyScorecardLicense("apache-2.0")).toBe("permissive");
  });
});

describe("evaluateDecisionScorecard robustness", () => {
  it("turns a NaN star count into a zero", () => {
    const out = report([candidate("acme/odd", { stars: Number.NaN })]);
    expect(out.candidates[0].dimensions.maturity).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(out.candidates[0].dimensions.maturity)).toBe(true);
  });

  it("turns a negative star count into a zero", () => {
    const out = report([candidate("acme/odd", { stars: -500 })]);
    expect(out.candidates[0].dimensions.maturity).toBeGreaterThanOrEqual(0);
  });

  it("turns an infinite star count into a zero", () => {
    const out = report([candidate("acme/odd", { stars: Number.POSITIVE_INFINITY })]);
    expect(Number.isFinite(out.candidates[0].dimensions.maturity)).toBe(true);
  });

  it("survives an unparseable push timestamp", () => {
    const out = report([candidate("acme/odd", { pushedAt: "not-a-date" })]);
    expect(Number.isFinite(out.candidates[0].dimensions.maintenance)).toBe(true);
    expect(out.candidates[0].risks.join(" ")).not.toContain("NaN");
  });

  it("survives a push timestamp in the future", () => {
    const out = report([candidate("acme/odd", { pushedAt: "2099-01-01T00:00:00.000Z" })]);
    expect(out.candidates[0].dimensions.maintenance).toBeGreaterThanOrEqual(0);
    expect(out.candidates[0].dimensions.maintenance).toBeLessThanOrEqual(100);
  });

  it("never writes a NaN or an Infinity into the report", () => {
    const out = report([
      candidate("acme/odd", {
        stars: Number.NaN,
        forks: Number.POSITIVE_INFINITY,
        curatorCount: Number.NaN,
        releaseCountRecent: Number.NEGATIVE_INFINITY,
      }),
    ]);
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("NaN");
    expect(serialized).not.toContain("Infinity");
  });

  it("drops a name that is not owner over repo", () => {
    const out = report([candidate("not-a-repo"), candidate("acme/ok")]);
    expect(out.candidates.length).toBe(1);
    expect(out.candidates[0].fullName).toBe("acme/ok");
  });

  it("drops a name with a space in it", () => {
    const out = report([candidate("bad name/repo"), candidate("acme/ok")]);
    expect(out.candidates.length).toBe(1);
  });

  it("counts a repository that repeats in another casing only once", () => {
    const out = report([candidate("acme/dup"), candidate("ACME/DUP"), candidate("acme/other")]);
    expect(out.candidates.length).toBe(2);
  });

  it("drops the reserved prototype name", () => {
    const out = report([candidate("__proto__/repo"), candidate("acme/ok")]);
    expect(out.candidates.length).toBe(1);
    expect(out.candidates[0].fullName).toBe("acme/ok");
  });

  it("drops the reserved constructor name", () => {
    const out = report([candidate("constructor/repo"), candidate("acme/ok")]);
    expect(out.candidates.length).toBe(1);
  });

  it("drops the reserved prototype name in the repository part", () => {
    const out = report([candidate("acme/prototype"), candidate("acme/ok")]);
    expect(out.candidates.length).toBe(1);
  });

  it("does not pollute the prototype chain", () => {
    expect(report([candidate("__proto__/repo")]).candidates.length).toBe(0);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect((Object.prototype as Record<string, unknown>)["constructor"]).toBe(Object);
    expect((Object.prototype as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("keeps at most eight candidates by default", () => {
    const many: ScorecardCandidateInput[] = [];
    for (let i = 0; i < 20; i += 1) many.push(candidate("acme/repo-" + i));
    expect(report(many).candidates.length).toBe(DEFAULT_MAX_SCORECARD_CANDIDATES);
  });

  it("keeps at most sixteen candidates", () => {
    const many: ScorecardCandidateInput[] = [];
    for (let i = 0; i < 30; i += 1) many.push(candidate("acme/repo-" + i));
    expect(report(many, { maxCandidates: 100 }).candidates.length).toBe(MAX_SCORECARD_CANDIDATES);
  });

  it("honours a smaller candidate limit", () => {
    const many: ScorecardCandidateInput[] = [];
    for (let i = 0; i < 10; i += 1) many.push(candidate("acme/repo-" + i));
    expect(report(many, { maxCandidates: 3 }).candidates.length).toBe(3);
  });

  it("ignores a broken candidate limit", () => {
    const many: ScorecardCandidateInput[] = [];
    for (let i = 0; i < 12; i += 1) many.push(candidate("acme/repo-" + i));
    expect(report(many, { maxCandidates: Number.NaN }).candidates.length).toBe(8);
    expect(report(many, { maxCandidates: 0 }).candidates.length).toBe(8);
    expect(report(many, { maxCandidates: -3 }).candidates.length).toBe(8);
  });

  it("never writes the personal note into the report", () => {
    const out = report([candidate("acme/private", { personalNote: NOTE })]);
    expect(JSON.stringify(out)).not.toContain(NOTE);
  });

  it("never writes the personal note into the ADR", () => {
    const out = report([candidate("acme/private", { personalNote: NOTE })]);
    expect(formatDecisionAdrMarkdown(out)).not.toContain(NOTE);
  });

  it("ignores a private note that carries a key", () => {
    const out = report([candidate("acme/private", { personalNote: "key " + FAKE.ghp })]);
    expect(JSON.stringify(out)).not.toContain(FAKE.ghp);
    expect(formatDecisionAdrMarkdown(out)).not.toContain(FAKE.ghp);
  });
});

describe("resolveScorecardLocale", () => {
  it("resolves the five supported locales", () => {
    expect(resolveScorecardLocale("zh-TW")).toBe("zh-TW");
    expect(resolveScorecardLocale("zh-CN")).toBe("zh-CN");
    expect(resolveScorecardLocale("en")).toBe("en");
    expect(resolveScorecardLocale("ja")).toBe("ja");
    expect(resolveScorecardLocale("ko")).toBe("ko");
  });

  it("resolves a regional tag onto its language", () => {
    expect(resolveScorecardLocale("en-US")).toBe("en");
    expect(resolveScorecardLocale("ja-JP")).toBe("ja");
    expect(resolveScorecardLocale("ko-KR")).toBe("ko");
    expect(resolveScorecardLocale("zh_Hant_TW")).toBe("zh-TW");
    expect(resolveScorecardLocale("zh-Hans")).toBe("zh-CN");
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveScorecardLocale("fr-FR")).toBe("en");
    expect(resolveScorecardLocale("")).toBe("en");
    expect(resolveScorecardLocale(undefined)).toBe("en");
  });

  it("lists the five locales", () => {
    expect(DECISION_SCORECARD_LOCALES).toEqual(["zh-TW", "zh-CN", "en", "ja", "ko"]);
  });
});

describe("evaluateDecisionScorecard locales", () => {
  it("falls back to English for an unknown locale", () => {
    const out = report(SAMPLE, { locale: "fr-FR" });
    expect(out.locale).toBe("en");
    expect(out.summaryText).toContain("candidates");
  });

  it("renders the traditional Chinese summary", () => {
    const out = report(SAMPLE, { locale: "zh-TW" });
    expect(out.locale).toBe("zh-TW");
    expect(out.summaryText).toContain("候選方案");
  });

  it("renders the simplified Chinese summary", () => {
    const out = report(SAMPLE, { locale: "zh-CN" });
    expect(out.locale).toBe("zh-CN");
    expect(out.summaryText).toContain("候选方案");
  });

  it("renders the Japanese summary", () => {
    const out = report(SAMPLE, { locale: "ja" });
    expect(out.locale).toBe("ja");
    expect(out.summaryText).toContain("候補");
  });

  it("renders the Korean summary", () => {
    const out = report(SAMPLE, { locale: "ko" });
    expect(out.locale).toBe("ko");
    expect(out.summaryText).toContain("후보");
  });

  it("localizes the strengths", () => {
    const zh = report(SAMPLE, { locale: "zh-TW" });
    const en = report(SAMPLE, { locale: "en" });
    expect(zh.candidates[0].strengths.join(" ")).not.toBe(en.candidates[0].strengths.join(" "));
  });

  it("localizes the preset label", () => {
    expect(report(SAMPLE, { locale: "zh-TW" }).presetLabel).toBe("均衡");
    expect(report(SAMPLE, { locale: "en" }).presetLabel).toBe("Balanced");
    expect(report(SAMPLE, { locale: "ja" }).presetLabel).toBe("バランス");
    expect(report(SAMPLE, { locale: "ko" }).presetLabel).toBe("균형");
  });

  it("keeps the ranking the same in every locale", () => {
    const zh = report(SAMPLE, { locale: "zh-TW" });
    const en = report(SAMPLE, { locale: "en" });
    expect(zh.candidates.map((entry) => entry.fullName)).toEqual(
      en.candidates.map((entry) => entry.fullName),
    );
  });
});

describe("redactScorecardSecrets", () => {
  it("masks a github personal access token", () => {
    expect(redactScorecardSecrets("token " + FAKE.ghp)).not.toContain(FAKE.ghp);
  });

  it("masks a fine grained personal access token", () => {
    expect(redactScorecardSecrets("token " + FAKE.pat)).not.toContain(FAKE.pat);
  });

  it("masks an api key", () => {
    expect(redactScorecardSecrets("key " + FAKE.sk)).not.toContain(FAKE.sk);
  });

  it("masks a google api key", () => {
    expect(redactScorecardSecrets("key " + FAKE.google)).not.toContain(FAKE.google);
  });

  it("masks an aws access key id", () => {
    expect(redactScorecardSecrets("key " + FAKE.aws)).not.toContain(FAKE.aws);
  });

  it("masks a bearer token", () => {
    expect(redactScorecardSecrets(FAKE.bearer)).not.toContain("Bearer ");
  });

  it("leaves ordinary text alone", () => {
    expect(redactScorecardSecrets("a normal description")).toBe("a normal description");
  });
});

describe("escapeScorecardMarkdown", () => {
  it("escapes a pipe so the column count cannot change", () => {
    expect(escapeScorecardMarkdown("a|b")).toBe("a\\|b");
  });

  it("collapses a line break into a space", () => {
    expect(escapeScorecardMarkdown("first\nsecond")).toBe("first second");
  });

  it("removes control characters", () => {
    expect(escapeScorecardMarkdown("a\u0000b\u0007c")).toBe("abc");
  });

  it("escapes the angle brackets", () => {
    expect(escapeScorecardMarkdown("<b>bold</b>")).toBe("\\<b\\>bold\\</b\\>");
  });

  it("masks a key before it escapes", () => {
    const escaped = escapeScorecardMarkdown("key " + FAKE.ghp);
    expect(escaped).not.toContain(FAKE.ghp);
    expect(escaped).toContain("[REDACTED]");
  });
});

describe("formatDecisionAdrMarkdown", () => {
  it("writes a title heading", () => {
    const markdown = formatDecisionAdrMarkdown(report(), "Vector database selection");
    expect(markdown.startsWith("# Architecture Decision Record: Vector database selection")).toBe(true);
  });

  it("writes the standard ADR sections", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    expect(markdown).toContain("## Context");
    expect(markdown).toContain("## Decision");
    expect(markdown).toContain("## Consequences");
  });

  it("writes the status and the date", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    expect(markdown).toContain("**Status**: Accepted");
    expect(markdown).toContain("2026-06-01");
  });

  it("writes the weights that were used", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    expect(markdown).toContain("**Weights**");
    expect(markdown).toContain("Maintenance 20");
  });

  it("names the winner in the decision", () => {
    const out = report();
    const markdown = formatDecisionAdrMarkdown(out);
    expect(markdown).toContain(out.winnerFullName as string);
  });

  it("lists every candidate in the considered table", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    for (const entry of report().candidates) {
      expect(markdown).toContain(entry.fullName);
    }
  });

  it("keeps the column count of every table row identical", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    const widths = new Set(
      markdown
        .split("\n")
        .filter((line) => line.startsWith("|"))
        .map((line) => line.split("|").length),
    );
    expect(widths.size).toBe(1);
  });

  it("links only to github pages", () => {
    const markdown = formatDecisionAdrMarkdown(report(), "Selection");
    const urls = markdown.match(/https?:\/\/[^\s)|]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url.startsWith("https://github.com/")).toBe(true);
  });

  it("escapes a context title that would break the heading", () => {
    const markdown = formatDecisionAdrMarkdown(report(), "a | b # c");
    const heading = markdown.split("\n")[0];
    expect(heading).toContain("\\|");
    expect(heading).toContain("\\#");
  });

  it("escapes a context title that carries markup", () => {
    const markdown = formatDecisionAdrMarkdown(report(), "<script>alert(1)</script>");
    expect(markdown).not.toContain("<script>");
  });

  it("masks a key inside the context title", () => {
    const markdown = formatDecisionAdrMarkdown(report(), "token " + FAKE.ghp);
    expect(markdown).not.toContain(FAKE.ghp);
    expect(markdown).toContain("[REDACTED]");
  });

  it("masks a key that hides in the summary", () => {
    const out = report();
    const tampered: DecisionScorecardReport = {
      ...out,
      summaryText: "leaked " + FAKE.sk,
    };
    const markdown = formatDecisionAdrMarkdown(tampered);
    expect(markdown).not.toContain(FAKE.sk);
  });

  it("renders an empty state when there is no candidate", () => {
    const markdown = formatDecisionAdrMarkdown(report([]));
    expect(markdown).toContain("no candidates");
  });

  it("flags a close call in the decision", () => {
    const out = report([
      candidate("acme/a", { stars: 1000 }),
      candidate("acme/b", { stars: 1000, description: "A fast and well documented library for the ingestion." }),
    ]);
    expect(out.isCloseCall).toBe(true);
    const markdown = formatDecisionAdrMarkdown(out);
    expect(markdown).toContain("within five points");
  });

  it("does not leak an internal code into the document", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    expect(markdown).not.toMatch(/\b[A-Z]\d+-FEAT\b/);
  });

  it("renders the same bytes for the same report", () => {
    const out = report();
    expect(formatDecisionAdrMarkdown(out)).toBe(formatDecisionAdrMarkdown(out));
  });

  it("renders the traditional Chinese headings", () => {
    const markdown = formatDecisionAdrMarkdown(report(SAMPLE, { locale: "zh-TW" }));
    expect(markdown).toContain("# 架構決策紀錄");
    expect(markdown).toContain("## 背景");
  });

  it("renders the simplified Chinese headings", () => {
    const markdown = formatDecisionAdrMarkdown(report(SAMPLE, { locale: "zh-CN" }));
    expect(markdown).toContain("# 架构决策记录");
    expect(markdown).toContain("## 背景");
  });

  it("renders the Japanese headings", () => {
    const markdown = formatDecisionAdrMarkdown(report(SAMPLE, { locale: "ja" }));
    expect(markdown).toContain("# アーキテクチャ決定記録");
    expect(markdown).toContain("## 背景");
  });

  it("renders the Korean headings", () => {
    const markdown = formatDecisionAdrMarkdown(report(SAMPLE, { locale: "ko" }));
    expect(markdown).toContain("# 아키텍처 결정 기록");
    expect(markdown).toContain("## 배경");
  });

  it("survives a report with no candidates array at all", () => {
    const broken = { ...report(), candidates: undefined } as unknown as DecisionScorecardReport;
    const markdown = formatDecisionAdrMarkdown(broken);
    expect(markdown).toContain("no candidates");
  });

  it("uses the punctuation of the chosen locale", () => {
    const en = formatDecisionAdrMarkdown(report(SAMPLE, { locale: "en" }));
    expect(en).not.toContain("。");
    const zh = formatDecisionAdrMarkdown(report(SAMPLE, { locale: "zh-TW" }));
    expect(zh).toContain("。");
  });

  it("names the project page of the winner", () => {
    const out = report();
    const markdown = formatDecisionAdrMarkdown(out);
    expect(markdown).toContain("Project page: https://github.com/" + (out.winnerFullName as string));
  });

  it("orders the ADR sections in the standard order", () => {
    const markdown = formatDecisionAdrMarkdown(report());
    const context = markdown.indexOf("## Context");
    const decision = markdown.indexOf("## Decision");
    const considered = markdown.indexOf("## Considered options");
    const rationale = markdown.indexOf("## Rationale");
    const consequences = markdown.indexOf("## Consequences");
    const notes = markdown.indexOf("## Notes");
    expect(context).toBeGreaterThan(-1);
    expect(context).toBeLessThan(decision);
    expect(decision).toBeLessThan(considered);
    expect(considered).toBeLessThan(rationale);
    expect(rationale).toBeLessThan(consequences);
    expect(consequences).toBeLessThan(notes);
  });

  it("refuses a candidate name that is not a repository path", () => {
    const out = report();
    const tampered: DecisionScorecardReport = {
      ...out,
      candidates: [{ ...out.candidates[0], fullName: "evil/../../etc/passwd" }],
    };
    const markdown = formatDecisionAdrMarkdown(tampered);
    expect(markdown).not.toContain("../../etc/passwd");
    expect(markdown).toContain("unknown-candidate");
  });
});
