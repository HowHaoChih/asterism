import { describe, expect, it } from "vitest";
import {
  analyzeTagTaxonomy,
  applyTagMergePlan,
  DEFAULT_MAX_ORPHAN_TAGS,
  DEFAULT_MIN_TOPIC_PROMOTION_COUNT,
  MAX_TOPIC_PROMOTIONS,
  MIN_PLURAL_STEM_LENGTH,
  MIN_TYPO_TAG_LENGTH,
  resolveTagTaxonomyLocale,
  tagEditDistance,
  type TagMergeOperation,
  type TagTaxonomyLocale,
  type TagTaxonomyReport,
  type TaxonomyRepoInput,
} from "../src/tagTaxonomyOrganizer.ts";

function repo(
  fullName: string,
  tags: string[] = [],
  topics: string[] = [],
): TaxonomyRepoInput {
  return { fullName, tags, topics };
}

/** Analyzes a single repository that carries the given tags. */
function analyzeTags(tags: string[]): TagTaxonomyReport {
  return analyzeTagTaxonomy([repo("acme/only", tags)]);
}

/** The merge suggestions of a single repository, as "canonical" strings. */
function mergesOf(tags: string[]): string[] {
  return analyzeTags(tags).mergeSuggestions.map((s) => `${s.canonicalTag}<=${s.aliasTags.join("|")}`);
}

/* -------------------------------------------------------------------------- */
/* Empty and degenerate input                                                  */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — empty and degenerate input", () => {
  it("returns an empty but well formed report for an empty library", () => {
    const report = analyzeTagTaxonomy([]);
    expect(report.totalRepos).toBe(0);
    expect(report.distinctTagCount).toBe(0);
    expect(report.projectedTagCountAfterMerges).toBe(0);
    expect(report.taxonomyHealthScore).toBe(100);
    expect(report.mergeSuggestions).toEqual([]);
    expect(report.orphanTags).toEqual([]);
    expect(report.topicPromotions).toEqual([]);
    expect(report.locale).toBe("en");
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("counts a repository without tags as untagged and lowers the score", () => {
    const report = analyzeTagTaxonomy([repo("acme/one"), repo("acme/two")]);
    expect(report.totalRepos).toBe(2);
    expect(report.distinctTagCount).toBe(0);
    expect(report.taxonomyHealthScore).toBeLessThan(100);
    expect(report.taxonomyHealthScore).toBeGreaterThanOrEqual(0);
  });

  it("ignores repositories without a valid owner/repo name", () => {
    const report = analyzeTagTaxonomy([
      repo("no-slash", ["react"]),
      repo("too/many/slashes", ["vue"]),
      repo("", ["svelte"]),
      repo("   ", ["solid"]),
      repo("owner /repo", ["angular"]),
      repo("owner/repo", ["react"]),
    ]);
    expect(report.totalRepos).toBe(1);
    expect(report.distinctTagCount).toBe(1);
  });

  it("drops empty and whitespace only tags", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["", "   ", "\t"])]);
    expect(report.distinctTagCount).toBe(0);
  });

  it("drops tags that carry no letters at all", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["---", "...", "__"])]);
    expect(report.distinctTagCount).toBe(0);
  });

  it("survives repositories without tags or topics arrays", () => {
    const report = analyzeTagTaxonomy([{ fullName: "acme/one" }]);
    expect(report.totalRepos).toBe(1);
    expect(report.distinctTagCount).toBe(0);
    expect(report.mergeSuggestions).toEqual([]);
  });

  it("survives malformed entries without throwing", () => {
    const dirty = [
      null,
      undefined,
      42,
      "acme/one",
      { fullName: 123 },
      { fullName: "acme/one", tags: "not-an-array" },
      { fullName: "acme/two", topics: 7 },
    ] as unknown as TaxonomyRepoInput[];
    const report = analyzeTagTaxonomy(dirty);
    expect(report.totalRepos).toBe(2);
    expect(report.distinctTagCount).toBe(0);
  });

  it("trims tags but keeps their inner spelling", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["  react  "])]);
    expect(report.distinctTagCount).toBe(1);
    expect(report.orphanTags[0].tag).toBe("react");
  });
});

/* -------------------------------------------------------------------------- */
/* Layer 1: case and punctuation                                               */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — case_or_punctuation merges", () => {
  it("folds hyphen, underscore, dot and spacing variants of one tag", () => {
    expect(mergesOf(["dev-tools", "devtools", "Dev_Tools"])).toEqual([
      "devtools<=Dev_Tools|dev-tools",
    ]);
  });

  it("treats a dotted spelling as the same tag as the plain one", () => {
    expect(mergesOf(["reactjs", "react.js"])).toEqual(["reactjs<=react.js"]);
  });

  it("folds two spellings that only differ in capitalization", () => {
    const report = analyzeTags(["React", "react"]);
    expect(report.mergeSuggestions).toHaveLength(1);
    expect(report.mergeSuggestions[0].reason).toBe("case_or_punctuation");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("react");
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["React"]);
  });

  it("treats a spaced spelling as the same tag as the hyphenated one", () => {
    expect(mergesOf(["web scraping", "web-scraping"])).toEqual([
      "web scraping<=web-scraping",
    ]);
  });

  it("keeps genuinely different tags apart", () => {
    expect(mergesOf(["react", "vue"])).toEqual([]);
    expect(mergesOf(["alpha", "beta"])).toEqual([]);
  });

  it("does not fold a scoped tag into its scope", () => {
    expect(mergesOf(["react-native", "react"])).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Layer 2: plural variants                                                    */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — plural_variant merges", () => {
  it("folds a plural into its singular form", () => {
    const report = analyzeTags(["agent", "agents"]);
    expect(report.mergeSuggestions).toHaveLength(1);
    expect(report.mergeSuggestions[0].reason).toBe("plural_variant");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("agent");
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["agents"]);
  });

  it("folds an es-ending plural into its singular form", () => {
    const report = analyzeTags(["database", "databases"]);
    expect(report.mergeSuggestions[0].reason).toBe("plural_variant");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("database");
  });

  it("folds a framework plural into its singular form", () => {
    const report = analyzeTags(["framework", "frameworks"]);
    expect(report.mergeSuggestions[0].reason).toBe("plural_variant");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("framework");
  });

  it("folds a hyphenated plural into its singular form", () => {
    const report = analyzeTags(["ai-agent", "ai-agents"]);
    expect(report.mergeSuggestions[0].reason).toBe("plural_variant");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("ai-agent");
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["ai-agents"]);
  });

  it("never folds a short word, to avoid merging different things", () => {
    expect(mergesOf(["api", "apis"])).toEqual([]);
    expect(MIN_PLURAL_STEM_LENGTH).toBe(4);
  });

  it("never treats a word that ends in ss as a plural", () => {
    expect(mergesOf(["class", "classss"])).toEqual([]);
  });

  it("does not fold unrelated words that merely end in s", () => {
    expect(mergesOf(["linux", "vimes"])).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Layer 3: known synonyms                                                     */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — known_synonym merges", () => {
  // The shorter spelling of a synonym pair is the one that survives, because
  // it is the one the canonical tag rule prefers.
  const pairs: Array<[shorter: string, longer: string]> = [
    ["ts", "typescript"],
    ["js", "javascript"],
    ["py", "python"],
    ["go", "golang"],
    ["k8s", "kubernetes"],
    ["postgres", "postgresql"],
    ["react", "reactjs"],
    ["next", "nextjs"],
    ["node", "nodejs"],
    ["llm", "llms"],
    ["a11y", "accessibility"],
    ["i18n", "internationalization"],
    ["ml", "machine-learning"],
  ];

  it.each(pairs)("folds %s and %s into one tag", (shorter, longer) => {
    const report = analyzeTags([shorter, longer]);
    expect(report.mergeSuggestions).toHaveLength(1);
    expect(report.mergeSuggestions[0].reason).toBe("known_synonym");
    expect(report.mergeSuggestions[0].canonicalTag).toBe(shorter);
    expect(report.mergeSuggestions[0].aliasTags).toEqual([longer]);
  });

  it("matches synonyms regardless of capitalization", () => {
    const report = analyzeTags(["TypeScript", "TS"]);
    expect(report.mergeSuggestions).toHaveLength(1);
    expect(report.mergeSuggestions[0].reason).toBe("known_synonym");
  });

  it("does not merge a synonym that is not present", () => {
    expect(mergesOf(["typescript"])).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Layer 4: likely typos                                                      */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — likely_typo merges", () => {
  it("folds a tag that misses one character into the correct one", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["typescript"]),
      repo("acme/two", ["typescript"]),
      repo("acme/three", ["typescrip"]),
    ]);
    expect(report.mergeSuggestions).toHaveLength(1);
    expect(report.mergeSuggestions[0].reason).toBe("likely_typo");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("typescript");
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["typescrip"]);
  });

  it("folds a tag that swaps one character into the correct one", () => {
    const report = analyzeTags(["docxer", "docker"]);
    expect(report.mergeSuggestions[0].reason).toBe("likely_typo");
    expect(report.mergeSuggestions[0].canonicalTag).toBe("docker");
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["docxer"]);
  });

  it("never folds short words, however similar they look", () => {
    expect(mergesOf(["rust", "russ"])).toEqual([]);
    expect(MIN_TYPO_TAG_LENGTH).toBe(6);
  });

  it("never folds words that start with a different character", () => {
    expect(mergesOf(["banana", "zanana"])).toEqual([]);
  });

  it("never folds a version number into its base word", () => {
    expect(mergesOf(["python", "python3"])).toEqual([]);
  });

  it("keeps words that differ by more than one edit apart", () => {
    expect(mergesOf(["docker", "dokcer"])).toEqual([]);
  });

  it("computes the edit distance the way the detector expects", () => {
    expect(tagEditDistance("docker", "docker")).toBe(0);
    expect(tagEditDistance("docker", "docke")).toBe(1);
    expect(tagEditDistance("docker", "dokcer")).toBe(2);
    expect(tagEditDistance("", "abc")).toBe(3);
  });
});

/* -------------------------------------------------------------------------- */
/* Canonical tag selection                                                     */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — canonical tag selection", () => {
  it("keeps the tag that is used most often", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["reactjs"]),
      repo("acme/two", ["reactjs"]),
      repo("acme/three", ["react"]),
    ]);
    expect(report.mergeSuggestions[0].canonicalTag).toBe("reactjs");
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["react"]);
  });

  it("breaks a frequency tie with the shorter name", () => {
    const report = analyzeTags(["typescript", "typscript"]);
    expect(report.mergeSuggestions[0].canonicalTag).toBe("typscript");
  });

  it("breaks a name tie with the alphabetically first tag", () => {
    const report = analyzeTags(["docxer", "docker"]);
    expect(report.mergeSuggestions[0].canonicalTag).toBe("docker");
  });

  it("prefers the plain lowercase spelling of a tag", () => {
    const report = analyzeTags(["Dev_Tools", "dev-tools", "devtools"]);
    expect(report.mergeSuggestions[0].canonicalTag).toBe("devtools");
  });

  it("sorts the alias list alphabetically", () => {
    const report = analyzeTags(["Dev_Tools", "dev-tools", "devtools"]);
    expect(report.mergeSuggestions[0].aliasTags).toEqual(["Dev_Tools", "dev-tools"]);
  });

  it("never lists the canonical tag as its own alias", () => {
    const report = analyzeTags(["React", "react", "react.js"]);
    const suggestion = report.mergeSuggestions[0];
    expect(suggestion.aliasTags).not.toContain(suggestion.canonicalTag);
  });
});

/* -------------------------------------------------------------------------- */
/* Orphans                                                                     */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — orphan tags", () => {
  it("lists a tag that is used exactly once", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["rust", "solid"])]);
    expect(report.orphanTags).toEqual([
      { tag: "rust", repoFullName: "acme/one" },
      { tag: "solid", repoFullName: "acme/one" },
    ]);
  });

  it("does not list a tag that is used twice", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["rust"]),
      repo("acme/two", ["rust"]),
    ]);
    expect(report.orphanTags).toEqual([]);
  });

  it("does not list the aliases of a merge as orphans", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["react"]),
      repo("acme/two", ["React"]),
    ]);
    expect(report.orphanTags).toEqual([]);
  });

  it("does not list the canonical tag of a merge as an orphan", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["react"]),
      repo("acme/two", ["React"]),
    ]);
    expect(report.orphanTags).toEqual([]);
  });

  it("sorts orphans alphabetically", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["zebra", "alpha", "monkey"]),
    ]);
    expect(report.orphanTags.map((o) => o.tag)).toEqual(["alpha", "monkey", "zebra"]);
  });

  it("caps the orphan list at maxOrphanTags", () => {
    const many = Array.from({ length: 60 }, (_, i) => repo(`acme/repo-${i}`, [`tag-${i}`]));
    const report = analyzeTagTaxonomy(many, { maxOrphanTags: 5 });
    expect(report.orphanTags).toHaveLength(5);
    expect(DEFAULT_MAX_ORPHAN_TAGS).toBe(50);
  });

  it("counts a tag once per repository", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["react", "react"])]);
    expect(report.orphanTags).toEqual([{ tag: "react", repoFullName: "acme/one" }]);
  });
});

/* -------------------------------------------------------------------------- */
/* Topic promotions                                                            */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — topic promotions", () => {
  it("promotes a topic that shows up in three repositories", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", [], ["wasm"]),
      repo("acme/two", [], ["wasm"]),
      repo("acme/three", [], ["wasm"]),
    ]);
    expect(report.topicPromotions).toHaveLength(1);
    expect(report.topicPromotions[0].topic).toBe("wasm");
    expect(report.topicPromotions[0].repoCount).toBe(3);
    expect(report.topicPromotions[0].sampleRepos).toEqual([
      "acme/one",
      "acme/three",
      "acme/two",
    ]);
  });

  it("does not promote a topic that stays below the threshold", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", [], ["wasm"]),
      repo("acme/two", [], ["wasm"]),
    ]);
    expect(report.topicPromotions).toEqual([]);
    expect(DEFAULT_MIN_TOPIC_PROMOTION_COUNT).toBe(3);
  });

  it("honours a custom minTopicPromotionCount", () => {
    const repos = [repo("acme/one", [], ["wasm"]), repo("acme/two", [], ["wasm"])];
    const report = analyzeTagTaxonomy(repos, { minTopicPromotionCount: 2 });
    expect(report.topicPromotions).toHaveLength(1);
  });

  it("does not promote a topic that is already a tag", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["wasm"], ["wasm"]),
      repo("acme/two", ["wasm"], ["wasm"]),
      repo("acme/three", ["wasm"], ["wasm"]),
    ]);
    expect(report.topicPromotions).toEqual([]);
  });

  it("does not promote a topic that only differs in spelling from a tag", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["dev-tools"], ["devtools"]),
      repo("acme/two", ["dev-tools"], ["devtools"]),
      repo("acme/three", ["dev-tools"], ["devtools"]),
    ]);
    expect(report.topicPromotions).toEqual([]);
  });

  it("shows at most five example repositories", () => {
    const repos = Array.from({ length: 8 }, (_, i) => repo(`acme/repo-${i}`, [], ["wasm"]));
    const report = analyzeTagTaxonomy(repos);
    expect(report.topicPromotions[0].sampleRepos).toHaveLength(5);
  });

  it("keeps at most twelve promotions", () => {
    const repos = Array.from({ length: 20 }, (_, i) =>
      Array.from({ length: 3 }, (_, j) => repo(`acme/repo-${i}-${j}`, [], [`topic-${i}`])),
    ).flat();
    const report = analyzeTagTaxonomy(repos);
    expect(report.topicPromotions).toHaveLength(MAX_TOPIC_PROMOTIONS);
  });

  it("sorts promotions by repository count and then by name", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", [], ["common"]),
      repo("acme/two", [], ["common"]),
      repo("acme/three", [], ["common"]),
      repo("acme/four", [], ["rare"]),
      repo("acme/five", [], ["rare"]),
      repo("acme/six", [], ["rare"]),
      repo("acme/seven", [], ["also-rare"]),
      repo("acme/eight", [], ["also-rare"]),
      repo("acme/nine", [], ["also-rare"]),
    ]);
    expect(report.topicPromotions.map((p) => p.topic)).toEqual(["also-rare", "common", "rare"]);
  });

  it("counts a topic once per repository", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", [], ["wasm", "wasm", "WASM"])]);
    expect(report.topicPromotions).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Report shape                                                                */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — report shape", () => {
  it("sorts merge suggestions by affected repositories and then by name", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["react"]),
      repo("acme/two", ["React"]),
      repo("acme/three", ["react"]),
      repo("acme/four", ["vue"]),
      repo("acme/five", ["Vue"]),
    ]);
    expect(report.mergeSuggestions.map((s) => s.canonicalTag)).toEqual(["react", "vue"]);
    expect(report.mergeSuggestions[0].affectedRepoCount).toBe(3);
    expect(report.mergeSuggestions[1].affectedRepoCount).toBe(2);
  });

  it("counts every repository that uses one of the merged tags", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["react"]),
      repo("acme/two", ["React"]),
      repo("acme/three", ["vue"]),
    ]);
    expect(report.mergeSuggestions[0].affectedRepoCount).toBe(2);
  });

  it("projects the tag count after all merges", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["react", "React"]),
      repo("acme/two", ["vue"]),
    ]);
    expect(report.distinctTagCount).toBe(3);
    expect(report.projectedTagCountAfterMerges).toBe(2);
  });

  it("gives a clean library a perfect score", () => {
    const report = analyzeTagTaxonomy([
      repo("acme/one", ["react", "vue"]),
      repo("acme/two", ["react", "vue"]),
      repo("acme/three", ["react", "vue"]),
    ]);
    expect(report.taxonomyHealthScore).toBe(100);
    expect(report.mergeSuggestions).toEqual([]);
    expect(report.orphanTags).toEqual([]);
  });

  it("keeps the health score an integer between 0 and 100", () => {
    const messy = Array.from({ length: 40 }, (_, i) => repo(`acme/repo-${i}`, [`React`, `react`, `vue-${i}`]));
    const report = analyzeTagTaxonomy(messy);
    expect(Number.isInteger(report.taxonomyHealthScore)).toBe(true);
    expect(report.taxonomyHealthScore).toBeGreaterThanOrEqual(0);
    expect(report.taxonomyHealthScore).toBeLessThanOrEqual(100);
  });

  it("never produces NaN in the report", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["react"])]);
    expect(Number.isNaN(report.taxonomyHealthScore)).toBe(false);
    expect(Number.isNaN(report.projectedTagCountAfterMerges)).toBe(false);
  });

  it("produces the same bytes for the same input", () => {
    const repos = [
      repo("acme/one", ["react", "React"], ["wasm"]),
      repo("acme/two", ["agents"], ["wasm"]),
    ];
    expect(JSON.stringify(analyzeTagTaxonomy(repos))).toBe(JSON.stringify(analyzeTagTaxonomy(repos)));
  });

  it("gives every merge suggestion a stable id", () => {
    const report = analyzeTags(["react", "React"]);
    expect(report.mergeSuggestions[0].id).toBe("merge:react");
    expect(report.mergeSuggestions[0].id).toBe(
      analyzeTags(["react", "React"]).mergeSuggestions[0].id,
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                     */
/* -------------------------------------------------------------------------- */

describe("analyzeTagTaxonomy — locales", () => {
  const locales: TagTaxonomyLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

  it.each(locales)("renders the report in %s", (locale) => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["react", "React"])], { locale });
    expect(report.locale).toBe(locale);
    expect(report.mergeSuggestions[0].reasonText.length).toBeGreaterThan(0);
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("gives every locale its own wording", () => {
    const texts = locales.map(
      (locale) => analyzeTagTaxonomy([repo("acme/one", ["react", "React"])], { locale }).summaryText,
    );
    expect(new Set(texts).size).toBe(locales.length);
  });

  it("falls back to English for an unknown locale", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["react"])], { locale: "fr-FR" });
    expect(report.locale).toBe("en");
    const english = analyzeTagTaxonomy([repo("acme/one", ["react"])], { locale: "en" });
    expect(report.summaryText).toBe(english.summaryText);
  });

  it("falls back to English for an empty locale", () => {
    expect(analyzeTagTaxonomy([], { locale: "" }).locale).toBe("en");
    expect(resolveTagTaxonomyLocale(undefined)).toBe("en");
    expect(resolveTagTaxonomyLocale("de")).toBe("en");
  });

  it("never leaks an internal reason code into the user facing text", () => {
    for (const locale of locales) {
      const report = analyzeTagTaxonomy([repo("acme/one", ["react", "React"])], { locale });
      const text = report.mergeSuggestions[0].reasonText + report.summaryText;
      expect(text).not.toContain("case_or_punctuation");
      expect(text).not.toContain("known_synonym");
      expect(text).not.toContain("likely_typo");
      expect(text).not.toContain("plural_variant");
    }
  });

  it("mentions the headline numbers in the summary", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["react", "React"])], { locale: "en" });
    expect(report.summaryText).toContain("1");
    expect(report.summaryText).toContain("2");
    expect(report.summaryText).toContain("100");
  });

  it("describes each reason in the requested locale", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["react", "React"])], { locale: "ja" });
    expect(report.mergeSuggestions[0].reasonText).toMatch(/[\u3040-\u30ff\u4e00-\u9faf]/);
  });
});

/* -------------------------------------------------------------------------- */
/* Merge plan                                                                  */
/* -------------------------------------------------------------------------- */

describe("applyTagMergePlan", () => {
  it("never modifies the repositories it is given", () => {
    const repos = [repo("acme/one", ["react", "React"])];
    const snapshot = JSON.stringify(repos);
    applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(JSON.stringify(repos)).toBe(snapshot);
  });

  it("returns only the repositories whose tags changed", () => {
    const repos = [repo("acme/one", ["react", "React"]), repo("acme/two", ["vue"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.updatedRepos).toEqual([{ fullName: "acme/one", tags: ["react"] }]);
    expect(preview.modifiedRepoCount).toBe(1);
  });

  it("deduplicates tags while keeping a stable order", () => {
    const repos = [repo("acme/one", ["vue", "react", "vue"])];
    const preview = applyTagMergePlan(repos, []);
    expect(preview.updatedRepos[0].tags).toEqual(["vue", "react"]);
  });

  it("places the canonical tag where the alias used to be", () => {
    const repos = [repo("acme/one", ["vue", "React"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.updatedRepos[0].tags).toEqual(["vue", "react"]);
  });

  it("keeps the canonical tag where it already was", () => {
    const repos = [repo("acme/one", ["react", "React", "vue"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.updatedRepos[0].tags).toEqual(["react", "vue"]);
  });

  it("counts every retired alias", () => {
    const repos = [
      repo("acme/one", ["react", "React"]),
      repo("acme/two", ["React"]),
      repo("acme/three", ["vue"]),
    ];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.tagsRemovedCount).toBe(2);
    expect(preview.modifiedRepoCount).toBe(2);
  });

  it("applies a whole plan at once", () => {
    const repos = [repo("acme/one", ["react", "React", "ts", "typescript"])];
    const merges: TagMergeOperation[] = [
      { canonicalTag: "react", aliasTags: ["React"] },
      { canonicalTag: "typescript", aliasTags: ["ts"] },
    ];
    const preview = applyTagMergePlan(repos, merges);
    expect(preview.updatedRepos[0].tags).toEqual(["react", "typescript"]);
    expect(preview.tagsRemovedCount).toBe(2);
  });

  it("ignores repositories without a valid name", () => {
    const repos = [repo("broken", ["react", "React"]), repo("acme/one", ["react", "React"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.updatedRepos.map((r) => r.fullName)).toEqual(["acme/one"]);
  });

  it("ignores an alias that is identical to its canonical tag", () => {
    const repos = [repo("acme/one", ["react"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["react"] }]);
    expect(preview.updatedRepos).toEqual([]);
    expect(preview.tagsRemovedCount).toBe(0);
  });

  it("lets the first operation win when two operations claim one alias", () => {
    const repos = [repo("acme/one", ["js"])];
    const preview = applyTagMergePlan(repos, [
      { canonicalTag: "javascript", aliasTags: ["js"] },
      { canonicalTag: "ecmascript", aliasTags: ["js"] },
    ]);
    expect(preview.updatedRepos[0].tags).toEqual(["javascript"]);
  });

  it("survives an empty or malformed plan", () => {
    const repos = [repo("acme/one", ["react"])];
    expect(applyTagMergePlan(repos, []).updatedRepos).toEqual([]);
    expect(
      applyTagMergePlan(repos, [null as unknown as TagMergeOperation]).updatedRepos,
    ).toEqual([]);
  });

  it("returns fresh arrays that do not alias the input", () => {
    const repos = [repo("acme/one", ["react", "React"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.updatedRepos[0].tags).not.toBe(repos[0].tags);
  });

  it("drops empty tags while merging", () => {
    const repos = [repo("acme/one", ["react", "", "   ", "React"])];
    const preview = applyTagMergePlan(repos, [{ canonicalTag: "react", aliasTags: ["React"] }]);
    expect(preview.updatedRepos[0].tags).toEqual(["react"]);
  });

  it("round trips a report into a smaller library", () => {
    const repos = [
      repo("acme/one", ["react", "React"]),
      repo("acme/two", ["React"]),
      repo("acme/three", ["vue"]),
    ];
    const report = analyzeTagTaxonomy(repos);
    const preview = applyTagMergePlan(
      repos,
      report.mergeSuggestions.map((s) => ({
        canonicalTag: s.canonicalTag,
        aliasTags: s.aliasTags,
      })),
    );
    // "React" is used more often, so it is the tag that survives and the
    // repository that already only carries it does not change at all.
    expect(report.mergeSuggestions[0].canonicalTag).toBe("React");
    expect(preview.updatedRepos).toHaveLength(1);
    expect(preview.updatedRepos[0].fullName).toBe("acme/one");
    expect(preview.updatedRepos[0].tags).toEqual(["React"]);
  });
});

/* -------------------------------------------------------------------------- */
/* Safety                                                                      */
/* -------------------------------------------------------------------------- */

describe("tag taxonomy safety", () => {
  it("treats a __proto__ tag as an ordinary string", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["__proto__"])]);
    expect(report.distinctTagCount).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("never pollutes the prototype through the merge plan", () => {
    const repos = [repo("acme/one", ["__proto__", "constructor", "prototype"])];
    applyTagMergePlan(repos, [{ canonicalTag: "safe", aliasTags: ["__proto__"] }]);
    expect(({} as Record<string, unknown>).safe).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("safe");
  });

  it("keeps constructor and prototype usable as tags", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["constructor", "prototype"])]);
    expect(report.distinctTagCount).toBe(2);
    expect(report.orphanTags.map((o) => o.tag)).toEqual(["constructor", "prototype"]);
  });

  it("survives a library full of hostile names", () => {
    const hostile = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"];
    const report = analyzeTagTaxonomy([repo("acme/one", hostile)]);
    expect(report.totalRepos).toBe(1);
    expect(report.taxonomyHealthScore).toBeGreaterThanOrEqual(0);
  });

  it("does not let a hostile tag become a property of the report", () => {
    const report = analyzeTagTaxonomy([repo("acme/one", ["__proto__"])]);
    expect(Object.keys(report)).not.toContain("__proto__");
  });
});

/* -------------------------------------------------------------------------- */
/* Performance                                                                 */
/* -------------------------------------------------------------------------- */

describe("tag taxonomy performance", () => {
  /**
   * A library of `repoCount` repositories that each carry `tagCount` tags.
   * Every tenth tag of the second half repeats a tag of the first half with a
   * different spelling, so the library really does contain duplicate groups.
   */
  function buildLibrary(repoCount: number, tagCount: number): TaxonomyRepoInput[] {
    const repos: TaxonomyRepoInput[] = [];
    const half = Math.floor(tagCount / 2);
    for (let i = 0; i < repoCount; i++) {
      const tags: string[] = [];
      for (let j = 0; j < half; j++) tags.push(`area-${j}`);
      for (let j = 0; j < half; j++) tags.push(j % 10 === 0 ? `Area_${j}` : `area-${j}`);
      repos.push({ fullName: `owner/perf-${i}`, tags, topics: [`perf-topic-${i % 25}`] });
    }
    return repos;
  }

  it("analyses 5,000 repositories with 200 tags each in well under a second", () => {
    const repos = buildLibrary(5000, 200);
    // Three runs, so the number reflects the steady state of the engine
    // instead of the very first call the JavaScript engine has to interpret.
    const timings: number[] = [];
    let report = analyzeTagTaxonomy(repos);
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      report = analyzeTagTaxonomy(repos);
      timings.push(performance.now() - started);
    }
    const sorted = [...timings].sort((a, b) => a - b);
    const elapsed = sorted[Math.floor(sorted.length / 2)];

    // eslint-disable-next-line no-console
    console.log(
      `[tag-taxonomy] 5,000 repos x 200 tags analysed in ${elapsed.toFixed(1)} ms ` +
        `(runs: ${timings.map((t) => t.toFixed(1)).join(", ")} ms)`,
    );

    expect(elapsed).toBeLessThan(250);
    expect(report.totalRepos).toBe(5000);
    expect(report.distinctTagCount).toBe(110);
    expect(report.mergeSuggestions.length).toBe(10);
    expect(report.projectedTagCountAfterMerges).toBe(100);
  });

  it("keeps the merge suggestions of a large library consistent", () => {
    const repos = buildLibrary(200, 200);
    const report = analyzeTagTaxonomy(repos);
    for (const suggestion of report.mergeSuggestions) {
      expect(suggestion.aliasTags.length).toBeGreaterThan(0);
      expect(suggestion.affectedRepoCount).toBeGreaterThan(0);
      expect(suggestion.affectedRepoCount).toBeLessThanOrEqual(200);
    }
  });
});

describe("applyTagMergePlan — tags outside the plan", () => {
  it("keeps a tag the analysis ignores, in its place", () => {
    const plan = applyTagMergePlan(
      [repo("acme/one", ["---", "reactjs", "ui"])],
      [{ canonicalTag: "react", aliasTags: ["reactjs"] }],
    );
    expect(plan.updatedRepos).toEqual([{ fullName: "acme/one", tags: ["---", "react", "ui"] }]);
  });
});
