import { describe, expect, it } from "vitest";
import { createDemoState } from "../src/demo/snapshot.ts";
import { buildHeuristicTasteMemory } from "../src/agent/reflection.ts";
import {
  buildCorpusIdf,
  buildUserInterestProfile,
  computeConsensus,
  computeGems,
  computeLibraryHealth,
  computeTasteDiff,
  computeTasteFingerprint,
  computeTrending,
  type CorpusIdf,
  dualTimescaleWeight,
  evaluateContentMatch,
  filterSuggestedPeople,
  getCachedUserInterestProfile,
  isCuratedListRepo,
  isImpracticalRepo,
  isPersonalRepo,
} from "../src/signals.ts";
import type { Repo, StarEvent, SuggestedPerson, TasteMemory, Tastemaker } from "../src/types.ts";

const mkRepo = (fullName: string, overrides: Partial<Repo> = {}): Repo => ({
  fullName,
  description: "Test project",
  language: "TypeScript",
  stars: 200,
  topics: ["devtools"],
  createdAt: "2025-01-01T00:00:00Z",
  pushedAt: "2026-12-10T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  ...overrides,
});

describe("Deterministic Signal Engine", () => {
  it("detects consensus within window and excludes self-starred repos", () => {
    const events: StarEvent[] = [
      { login: "alice", repo: "org/hot", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 500 },
      { login: "bob", repo: "org/hot", starredAt: "2026-12-05T00:00:00Z", starsWhenSeen: 600 },
      { login: "alice", repo: "alice/own-tool", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "bob", repo: "alice/own-tool", starredAt: "2026-12-02T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "org/spread", starredAt: "2026-01-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "bob", repo: "org/spread", starredAt: "2026-06-01T00:00:00Z", starsWhenSeen: 100 },
    ];

    const res = computeConsensus(events, { windowDays: 14, minTastemakers: 2 });
    expect(res).toHaveLength(1);
    expect(res[0].repo).toBe("org/hot");
    expect(res[0].logins).toEqual(["alice", "bob"]);
  });

  it("filters personal repos, low-star noise, and tastemaker org repos in gems", () => {
    expect(isPersonalRepo("someone/dotfiles")).toBe(true);
    expect(isPersonalRepo("someone/my-blog")).toBe(true);
    expect(isPersonalRepo("someone/sqlite-inspector")).toBe(false);

    const events: StarEvent[] = [
      { login: "alice", repo: "indie/gem", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 85 },
      { login: "alice", repo: "indie/tiny", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 3 },
      { login: "alice", repo: "indie/dotfiles", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 120 },
      { login: "alice", repo: "alice-org/internal", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 50 },
    ];

    const gems = computeGems(events, {
      minStars: 10,
      maxStars: 1000,
      userOrgs: { alice: ["alice-org"] },
    });
    expect(gems.map((g) => g.repo)).toEqual(["indie/gem"]);
  });

  it("applies TasteMemory boosts and penalties in tasteDiff", () => {
    const tastemakers: Tastemaker[] = [{ login: "alice", note: "", weight: 1.0 }];
    const events: StarEvent[] = [
      { login: "me", repo: "shared/lib", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "shared/lib", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "org/rust-cli", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "org/heavy-wrapper", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 200 },
    ];
    const repos: Record<string, Repo> = {
      "shared/lib": mkRepo("shared/lib"),
      "org/rust-cli": mkRepo("org/rust-cli", { language: "Rust", topics: ["cli", "devtools"] }),
      "org/heavy-wrapper": mkRepo("org/heavy-wrapper", { topics: ["devtools", "wrapper"] }),
    };
    const memory: TasteMemory = {
      summary: "",
      updatedAt: "2026-12-10T00:00:00Z",
      source: "manual",
      preferences: [
        { id: "p1", label: "Rust CLI", kind: "prefer", keywords: ["rust"], enabled: true, origin: "manual" },
        { id: "p2", label: "套殼專案", kind: "avoid", keywords: ["wrapper"], enabled: true, origin: "manual" },
      ],
    };

    const { items } = computeTasteDiff(events, "me", tastemakers, { repos, tasteMemory: memory });
    expect(items[0].repo).toBe("org/rust-cli");
    expect(items[0].score).toBeGreaterThan(items[1].score);
    expect(items[0].memoryBoost).toEqual({ kind: "prefer", labels: ["Rust CLI"] });
    expect(items[1].memoryBoost?.kind).toBe("avoid");
    expect(items[1].memoryBoost?.labels).toEqual(["套殼專案"]);
  });

  it("identifies archived and stale repos in library health check and computes fingerprint", () => {
    const repos: Record<string, Repo> = {
      "a/active": mkRepo("a/active", { pushedAt: "2026-12-01T00:00:00Z", language: "Rust", topics: ["cli", "ai"] }),
      "a/archived": mkRepo("a/archived", { archived: true, pushedAt: "2025-10-01T00:00:00Z", language: "Rust" }),
      "a/stale": mkRepo("a/stale", { pushedAt: "2024-01-01T00:00:00Z", language: "Go" }),
    };

    const health = computeLibraryHealth(Object.keys(repos), repos, 365, new Date("2026-12-18T00:00:00Z"));
    expect(health.map((h) => [h.repo, h.kind])).toEqual([
      ["a/archived", "archived"],
      ["a/stale", "stale"],
    ]);

    const fp = computeTasteFingerprint(Object.keys(repos), repos);
    expect(fp.languages[0].label).toBe("Rust");
    expect(fp.languages[0].count).toBe(2);
  });

  it("accurately classifies curated-list directories without false positives on real tools", () => {
    expect(isCuratedListRepo("sindresorhus/awesome")).toBe(true);
    expect(isCuratedListRepo("vinta/awesome-python")).toBe(true);
    expect(isCuratedListRepo("avelino/awesome-go")).toBe(true);
    expect(isCuratedListRepo("jaywcjlove/awesome-mac")).toBe(true);
    expect(isCuratedListRepo("prakhar1989/awesome-courses")).toBe(true);
    expect(isCuratedListRepo("trimstray/the-book-of-secret-knowledge")).toBe(true);
    expect(isCuratedListRepo("521xueweihan/HelloGitHub")).toBe(true);
    expect(isCuratedListRepo("sdmg15/Best-websites-a-programmer-should-visit")).toBe(true);
    expect(isCuratedListRepo("papers-we-love/papers-we-love")).toBe(true);
    expect(
      isCuratedListRepo("someone/resource-index", mkRepo("someone/resource-index", { topics: ["curated-list"] })),
    ).toBe(true);
    expect(
      isCuratedListRepo(
        "someone/ml-links",
        mkRepo("someone/ml-links", { description: "A curated list of machine learning frameworks." }),
      ),
    ).toBe(true);

    // Zero false positives on real software tools
    expect(isCuratedListRepo("vercel-labs/agent-desktop", mkRepo("vercel-labs/agent-desktop"))).toBe(false);
    expect(isCuratedListRepo("pithings/unkernel", mkRepo("pithings/unkernel"))).toBe(false);
    expect(isCuratedListRepo("unocss/inspector", mkRepo("unocss/inspector"))).toBe(false);
    expect(isCuratedListRepo("awesomewm/awesome-wm-widgets")).toBe(true); // awesome- prefix
    expect(isCuratedListRepo("acme/awesomesauce", mkRepo("acme/awesomesauce"))).toBe(false);
  });

  it("excludes curated-list repos across consensus, gems, tasteDiff, and tasteFingerprint by default and respects opt-out", () => {
    const tastemakers: Tastemaker[] = [
      { login: "alice", note: "", weight: 1.0 },
      { login: "bob", note: "", weight: 1.0 },
    ];
    const repos: Record<string, Repo> = {
      "sindresorhus/awesome": mkRepo("sindresorhus/awesome", {
        language: "Markdown",
        stars: 350000,
        topics: ["awesome", "awesome-list", "lists"],
      }),
      "vinta/awesome-python": mkRepo("vinta/awesome-python", {
        language: "Python",
        stars: 220000,
        topics: ["awesome", "awesome-list", "python"],
      }),
      "521xueweihan/HelloGitHub": mkRepo("521xueweihan/HelloGitHub", {
        language: "Python",
        stars: 95000,
        topics: ["awesome", "hellogithub"],
      }),
      "org/curated-gem": mkRepo("org/curated-gem", {
        language: "Markdown",
        stars: 150,
        topics: ["curated-list"],
      }),
      "shared/real-tool": mkRepo("shared/real-tool", {
        language: "Rust",
        stars: 800,
        topics: ["cli"],
      }),
      "org/real-consensus": mkRepo("org/real-consensus", {
        language: "TypeScript",
        stars: 1200,
        topics: ["devtools"],
      }),
      "indie/real-gem": mkRepo("indie/real-gem", {
        language: "Rust",
        stars: 120,
        topics: ["wasm"],
      }),
    };

    const events: StarEvent[] = [
      // User stars both a real tool and curated lists
      { login: "me", repo: "sindresorhus/awesome", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 350000 },
      { login: "me", repo: "shared/real-tool", starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 800 },

      // Alice shares ONLY real-tool + awesome with me, and starred real-consensus + real-gem + vinta/awesome-python
      { login: "alice", repo: "sindresorhus/awesome", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 350000 },
      { login: "alice", repo: "shared/real-tool", starredAt: "2026-12-02T00:00:00Z", starsWhenSeen: 800 },
      { login: "alice", repo: "org/real-consensus", starredAt: "2026-12-05T00:00:00Z", starsWhenSeen: 1200 },
      { login: "alice", repo: "indie/real-gem", starredAt: "2026-12-06T00:00:00Z", starsWhenSeen: 120 },
      { login: "alice", repo: "vinta/awesome-python", starredAt: "2026-12-07T00:00:00Z", starsWhenSeen: 220000 },
      { login: "alice", repo: "org/curated-gem", starredAt: "2026-12-08T00:00:00Z", starsWhenSeen: 150 },

      // Bob shares ONLY sindresorhus/awesome with me! Should have ZERO affinity when curated lists excluded
      { login: "bob", repo: "sindresorhus/awesome", starredAt: "2026-12-03T00:00:00Z", starsWhenSeen: 350000 },
      { login: "bob", repo: "org/real-consensus", starredAt: "2026-12-06T00:00:00Z", starsWhenSeen: 1200 },
      { login: "bob", repo: "521xueweihan/HelloGitHub", starredAt: "2026-12-07T00:00:00Z", starsWhenSeen: 95000 },
      { login: "bob", repo: "vinta/awesome-python", starredAt: "2026-12-08T00:00:00Z", starsWhenSeen: 220000 },
    ];

    // 1. Consensus excludes vinta/awesome-python and sindresorhus/awesome by default
    const consensusDefault = computeConsensus(events, { repos });
    expect(consensusDefault.map((c) => c.repo)).toEqual(["org/real-consensus"]);
    const consensusOptOut = computeConsensus(events, { repos, excludeCuratedLists: false });
    expect(consensusOptOut.map((c) => c.repo)).toContain("vinta/awesome-python");
    expect(consensusOptOut.map((c) => c.repo)).toContain("sindresorhus/awesome");

    // 2. Gems excludes org/curated-gem by default
    const gemsDefault = computeGems(events, { repos, minStars: 10, maxStars: 1000 });
    expect(gemsDefault.map((g) => g.repo)).toEqual(["indie/real-gem"]);
    const gemsOptOut = computeGems(events, { repos, minStars: 10, maxStars: 1000, excludeCuratedLists: false });
    expect(gemsOptOut.map((g) => g.repo)).toContain("org/curated-gem");

    // 3. TasteDiff: bob has 0 affinity (only shared sindresorhus/awesome), alice has shared=1 (not 2!),
    //    because never includes sindresorhus/awesome, and vinta/awesome-python / HelloGitHub / curated-gem are never recommended
    const tdDefault = computeTasteDiff(events, "me", tastemakers, { repos });
    expect(tdDefault.affinities.map((a) => a.login)).toEqual(["alice"]);
    expect(tdDefault.affinities[0].shared).toBe(1);
    expect(tdDefault.items.map((i) => i.repo)).not.toContain("vinta/awesome-python");
    expect(tdDefault.items.map((i) => i.repo)).not.toContain("521xueweihan/HelloGitHub");
    expect(tdDefault.items.map((i) => i.repo)).not.toContain("org/curated-gem");
    for (const item of tdDefault.items) {
      expect(item.because).not.toContain("sindresorhus/awesome");
    }

    // Opting out restores curated-list overlap & recommendations
    const tdOptOut = computeTasteDiff(events, "me", tastemakers, { repos, excludeCuratedLists: false });
    expect(tdOptOut.affinities.map((a) => a.login)).toContain("bob");
    const aliceOptOut = tdOptOut.affinities.find((a) => a.login === "alice")!;
    expect(aliceOptOut.shared).toBe(2);
    expect(tdOptOut.items.map((i) => i.repo)).toContain("vinta/awesome-python");

    // 4. TasteFingerprint excludes curated lists by default and respects opt-out
    const fpDefault = computeTasteFingerprint(
      ["sindresorhus/awesome", "vinta/awesome-python", "shared/real-tool"],
      repos,
    );
    expect(fpDefault.total).toBe(1);
    expect(fpDefault.languages.map((l) => l.label)).toEqual(["Rust"]);
    expect(fpDefault.topics.map((t) => t.label)).not.toContain("awesome");
    expect(fpDefault.topics.map((t) => t.label)).not.toContain("awesome-list");

    const fpOptOut = computeTasteFingerprint(
      ["sindresorhus/awesome", "vinta/awesome-python", "shared/real-tool"],
      repos,
      { excludeCuratedLists: false },
    );
    expect(fpOptOut.total).toBe(3);
    expect(fpOptOut.topics.map((t) => t.label)).toContain("awesome");

    // 5. filterSuggestedPeople strips curated lists from shared
    const suggestions: SuggestedPerson[] = [
      {
        login: "charlie",
        followed: false,
        costar: 1,
        vouched: 1,
        overlap: 2,
        recent: 5,
        score: 3,
        shared: ["sindresorhus/awesome", "shared/real-tool"],
      },
    ];
    const filteredSuggestions = filterSuggestedPeople(suggestions, repos);
    expect(filteredSuggestions[0].shared).toEqual(["shared/real-tool"]);
    expect(filteredSuggestions[0].overlap).toBe(1);

    // 6. Demo snapshot initializes excludeCuratedLists: true, excludeImpractical: true, and clean tasteMemory
    const demo = createDemoState();
    expect(demo.config.gems.excludeCuratedLists).toBe(true);
    expect(demo.config.gems.excludeImpractical).toBe(true);
    expect(demo.tasteMemory.summary.toLowerCase()).not.toContain("awesome");
    expect(
      demo.tasteMemory.preferences.some((p) => p.keywords.some((k) => /awesome/i.test(k))),
    ).toBe(false);
  });

  it("classifies impractical/unadoptable repos accurately without false positives on practical dev tools", () => {
    const now = new Date("2026-12-18T00:00:00Z");

    // Impractical: bare-metal Pi macOS, motion-sensor keystroke research, foundation model, honeypot, compression stunt
    expect(
      isImpracticalRepo(
        "Cam396/ProjectMalum",
        mkRepo("Cam396/ProjectMalum", {
          language: "Python",
          topics: ["arm64", "bare-metal", "bcm2712", "darwin", "macos"],
          description: "Project Malum (WIP): Bare-metal Apple macOS 27.2.1 (Golden Gate) on Raspberry Pi 5",
        }),
        now,
      ),
    ).toBe(true);

    expect(
      isImpracticalRepo(
        "ds-kimi/keytremor",
        mkRepo("ds-kimi/keytremor", {
          language: "Python",
          topics: ["accelerometer", "apple-silicon", "gyroscope", "keystroke-inference", "macbook"],
          description: "Your MacBook can feel what you type: reads keystrokes from the built-in motion sensors",
        }),
        now,
      ),
    ).toBe(true);

    expect(
      isImpracticalRepo(
        "weightspacelabs/theta",
        mkRepo("weightspacelabs/theta", {
          language: "Python",
          topics: ["huggingface", "latent-space", "transformers", "weight-space-learning"],
          description: "Theta - a foundation model of neural networks",
        }),
        now,
      ),
    ).toBe(true);

    expect(
      isImpracticalRepo(
        "NebuSec/ArtexPot",
        mkRepo("NebuSec/ArtexPot", {
          language: "Python",
          topics: [],
          description: "Honeypots that hack the hacking agent back",
        }),
        now,
      ),
    ).toBe(true);

    expect(
      isImpracticalRepo(
        "Tufalabs/tufazip",
        mkRepo("Tufalabs/tufazip", {
          language: "Python",
          topics: [],
          description: "We shrink 1 GB of Wikipedia to 105.39 MB, losslessly.",
        }),
        now,
      ),
    ).toBe(true);

    // Impractical: archived is hard-excluded, whereas long-stale (> 540d) is soft-demoted during ranking
    expect(
      isImpracticalRepo("org/archived-lib", mkRepo("org/archived-lib", { archived: true }), now),
    ).toBe(true);
    expect(
      isImpracticalRepo(
        "vuejs/vue",
        mkRepo("vuejs/vue", { pushedAt: "2024-10-10T00:00:00Z", topics: ["vue", "frontend"] }),
        now,
      ),
    ).toBe(false);

    // Legitimate developer tools with arxiv / bare-metal / benchmark-suite are no longer hard-banned
    expect(
      isImpracticalRepo(
        "embassy-rs/embassy",
        mkRepo("embassy-rs/embassy", {
          language: "Rust",
          topics: ["bare-metal", "embedded", "async"],
          description: "Modern embedded framework for bare-metal Rust microcontrollers",
        }),
        now,
      ),
    ).toBe(false);
    expect(
      isImpracticalRepo(
        "acme/fast-llm-bench",
        mkRepo("acme/fast-llm-bench", {
          language: "Python",
          topics: ["arxiv", "benchmark-suite", "llm"],
          description: "Practical inference benchmark suite citing arxiv.org latency formulas",
        }),
        now,
      ),
    ).toBe(false);

    // Zero false positives on practical developer tools
    expect(
      isImpracticalRepo(
        "vercel-labs/agent-desktop",
        mkRepo("vercel-labs/agent-desktop", {
          language: "Rust",
          topics: ["accessibility", "ai-agents", "automation", "cli"],
          description: "Computer use CLI for AI agents",
        }),
        now,
      ),
    ).toBe(false);

    expect(
      isImpracticalRepo(
        "slavingia/mote",
        mkRepo("slavingia/mote", {
          language: "Python",
          topics: [],
          description: "A small, token-frugal single agent: a soul, memory, skills, git, and a tiny MCP server",
        }),
        now,
      ),
    ).toBe(false);

    expect(
      isImpracticalRepo(
        "x18n-dev/x18n",
        mkRepo("x18n-dev/x18n", {
          language: "TypeScript",
          topics: ["i18n", "lsp", "lsp-server"],
          description: "Universal toolkits for linting, viewing and managing i18n for any frameworks.",
        }),
        now,
      ),
    ).toBe(false);

    expect(
      isImpracticalRepo(
        "Aho1ic/nexusmail-app",
        mkRepo("Aho1ic/nexusmail-app", {
          language: "Go",
          topics: [],
          description: "A lightweight, real-time unified email client & gateway built with Go and React.",
        }),
        now,
      ),
    ).toBe(false);
  });

  it("uses hybrid content+social gating and truthful aligned reasons in computeTasteDiff v2", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const tastemakers: Tastemaker[] = [{ login: "alice", note: "", weight: 1.0 }];

    const repos: Record<string, Repo> = {
      // User's starred library: PDF utility + AI coding agent
      "Stirling-Tools/Stirling-PDF": mkRepo("Stirling-Tools/Stirling-PDF", {
        language: "TypeScript",
        stars: 99000,
        topics: ["docker", "pdf", "self-hosted"],
        description: "Self-hosted PDF editing application",
        createdAt: "2023-01-27T00:00:00Z",
      }),
      "NousResearch/hermes-agent": mkRepo("NousResearch/hermes-agent", {
        language: "Python",
        stars: 120000,
        topics: ["ai-agents", "mcp", "cli"],
        description: "The coding agent that grows with you",
        createdAt: "2025-07-22T00:00:00Z",
      }),
      // Relevant modern candidate: MCP coding agent tool
      "acme/agent-mcp-cli": mkRepo("acme/agent-mcp-cli", {
        language: "Python",
        stars: 1800,
        topics: ["ai-agents", "mcp", "cli"],
        description: "Fast MCP tool-call debugger for coding agents",
        createdAt: "2026-09-01T00:00:00Z",
        pushedAt: "2026-12-15T00:00:00Z",
      }),
      // Legacy mega-famous staple with same topic (should be dampened below modern candidate)
      "legacy/mega-agent": mkRepo("legacy/mega-agent", {
        language: "Python",
        stars: 165000,
        topics: ["ai-agents", "mcp", "cli"],
        description: "Classic automation agent suite",
        createdAt: "2021-01-01T00:00:00Z",
        pushedAt: "2026-12-15T00:00:00Z",
      }),
      // Completely unrelated domain (same tastemaker, even same TypeScript language — MUST be rejected!)
      "torvalds/linux": mkRepo("torvalds/linux", {
        language: "C",
        stars: 210000,
        topics: ["kernel", "operating-system"],
        description: "Linux kernel source tree",
        createdAt: "2011-09-04T00:00:00Z",
      }),
      "anime/waifu-upscaler": mkRepo("anime/waifu-upscaler", {
        language: "Lua",
        stars: 28000,
        topics: ["anime", "super-resolution"],
        description: "Image super-resolution for anime-style art",
        createdAt: "2025-05-01T00:00:00Z",
      }),
      "scottstts/NeDO-Web-Sim": mkRepo("scottstts/NeDO-Web-Sim", {
        language: "TypeScript",
        stars: 214,
        topics: ["threejs", "webgl"],
        description: "3D mesh deformation simulation library for Three.js",
        createdAt: "2026-12-07T00:00:00Z",
      }),
      // Impractical bare-metal Pi hack (Python, must be excluded)
      "Cam396/ProjectMalum": mkRepo("Cam396/ProjectMalum", {
        language: "Python",
        stars: 652,
        topics: ["bare-metal", "bcm2712", "macos"],
        description: "Project Malum (WIP): Bare-metal Apple macOS on Raspberry Pi 5",
        createdAt: "2026-11-16T00:00:00Z",
      }),
    };

    const events: StarEvent[] = [
      { login: "me", repo: "Stirling-Tools/Stirling-PDF", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 99000 },
      { login: "me", repo: "NousResearch/hermes-agent", starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 120000 },
      // Alice shares Stirling-PDF with me and starred all candidates
      { login: "alice", repo: "Stirling-Tools/Stirling-PDF", starredAt: "2026-11-05T00:00:00Z", starsWhenSeen: 99000 },
      { login: "alice", repo: "acme/agent-mcp-cli", starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: 1800 },
      { login: "alice", repo: "legacy/mega-agent", starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: 165000 },
      { login: "alice", repo: "torvalds/linux", starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: 210000 },
      { login: "alice", repo: "anime/waifu-upscaler", starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: 28000 },
      { login: "alice", repo: "scottstts/NeDO-Web-Sim", starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: 214 },
      { login: "alice", repo: "Cam396/ProjectMalum", starredAt: "2026-12-12T00:00:00Z", starsWhenSeen: 652 },
    ];

    const { items } = computeTasteDiff(events, "me", tastemakers, { repos, now });
    const names = items.map((i) => i.repo);

    // Unrelated and impractical repos are strictly excluded
    expect(names).not.toContain("torvalds/linux");
    expect(names).not.toContain("anime/waifu-upscaler");
    expect(names).not.toContain("scottstts/NeDO-Web-Sim");
    expect(names).not.toContain("Cam396/ProjectMalum");

    // Modern relevant candidate ranks #1 above legacy mega-famous staple
    expect(names[0]).toBe("acme/agent-mcp-cli");
    expect(names).toContain("legacy/mega-agent");
    expect(items[0].score).toBeGreaterThan(items[1].score);

    // Truthful aligned `because`: cites hermes-agent, NEVER Stirling-PDF!
    expect(items[0].because).toEqual(["NousResearch/hermes-agent"]);
    expect(items[0].because).not.toContain("Stirling-Tools/Stirling-PDF");
    expect(items[0].matchedTopics).toEqual(expect.arrayContaining(["ai-agents", "mcp", "cli"]));
    expect(items[0].matchKind).toBe("similar_repo");
  });

  it("computes Global vs Tailored trending discovery cleanly and excludes noise", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const repos: Record<string, Repo> = {
      "me/starred-agent": mkRepo("me/starred-agent", {
        language: "TypeScript",
        stars: 12000,
        topics: ["ai-agents", "mcp", "devtools"],
        description: "MCP coding agent toolkit",
      }),
      "rising/webgpu-renderer": mkRepo("rising/webgpu-renderer", {
        language: "C++",
        stars: 6000,
        topics: ["webgpu", "raytracing", "shaders"],
        description: "Interactive WebGPU path-tracing studio",
        createdAt: "2026-11-18T00:00:00Z", // 30 days -> 200 stars/day
        pushedAt: "2026-12-17T00:00:00Z",
      }),
      "rising/mcp-profiler": mkRepo("rising/mcp-profiler", {
        language: "TypeScript",
        stars: 2400,
        topics: ["mcp", "ai-agents", "devtools"],
        description: "Token and tool-call profiler for MCP coding agents",
        createdAt: "2026-11-18T00:00:00Z", // 30 days -> 80 stars/day
        pushedAt: "2026-12-17T00:00:00Z",
      }),
      "sindresorhus/awesome-rising": mkRepo("sindresorhus/awesome-rising", {
        language: "Markdown",
        stars: 9000,
        topics: ["awesome", "awesome-list"],
        description: "A curated list of rising repos",
        createdAt: "2026-11-28T00:00:00Z",
      }),
      "Cam396/ProjectMalum": mkRepo("Cam396/ProjectMalum", {
        language: "Python",
        stars: 3500,
        topics: ["bare-metal", "bcm2712"],
        description: "Bare-metal macOS on Raspberry Pi 5",
        createdAt: "2026-11-28T00:00:00Z",
      }),
      "someone/dotfiles": mkRepo("someone/dotfiles", {
        language: "Shell",
        stars: 1200,
        topics: ["dotfiles"],
        description: "My personal dotfiles",
        createdAt: "2026-12-01T00:00:00Z",
      }),
    };

    const pool = Object.keys(repos);
    const { global, tailored } = computeTrending(pool, repos, {
      myRepos: new Set(["me/starred-agent"]),
      now,
    });

    // Global includes both valid rising repos, excludes user-starred, awesome, impractical, dotfiles
    expect(global.map((x) => x.repo)).toEqual(["rising/webgpu-renderer", "rising/mcp-profiler"]);
    expect(global[0].scope).toBe("global");
    expect(global[0].ageDays).toBe(30);
    expect(global[0].starsPerDay).toBe(171.4); // 6000 / (30 + 5)

    // Tailored includes ONLY the user-aligned rising repo with truthful topics & because
    expect(tailored.map((x) => x.repo)).toEqual(["rising/mcp-profiler"]);
    expect(tailored[0].scope).toBe("tailored");
    expect(tailored[0].starsPerDay).toBe(68.6); // 2400 / (30 + 5)
    expect(tailored[0].matchedTopics).toEqual(expect.arrayContaining(["mcp", "ai-agents", "devtools"]));
    expect(tailored[0].because).toEqual(["me/starred-agent"]);

    // Demo state seeds a rich trending pool supporting both Global and Tailored out of the box
    const demo = createDemoState();
    expect(demo.trending?.repoNames.length).toBeGreaterThanOrEqual(10);
    const demoMeRepos = new Set(
      demo.events.filter((e) => e.login === demo.config.me).map((e) => e.repo),
    );
    const demoTrending = computeTrending(demo.trending?.repoNames ?? [], demo.repos, {
      myRepos: demoMeRepos,
      tasteMemory: demo.tasteMemory,
      now,
    });
    expect(demoTrending.global.length).toBeGreaterThanOrEqual(10);
    expect(demoTrending.tailored.length).toBeGreaterThanOrEqual(5);
    expect(demoTrending.global.length).toBeGreaterThan(demoTrending.tailored.length);
  });

  it("never breaches Strict Relevance Gate via language-only prefer rules while keeping mild boost on substantive matches", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const tastemakers: Tastemaker[] = [{ login: "alice", note: "", weight: 1.0 }];
    const repos: Record<string, Repo> = {
      "me/pdf-tool": mkRepo("me/pdf-tool", {
        language: "TypeScript",
        topics: ["pdf", "self-hosted"],
        description: "Self-hosted PDF document processor",
      }),
      "org/ts-unrelated-game": mkRepo("org/ts-unrelated-game", {
        language: "TypeScript",
        topics: ["game-engine", "ecs"],
        description: "2D pixel platformer physics game engine",
      }),
      "org/ts-pdf-viewer": mkRepo("org/ts-pdf-viewer", {
        language: "TypeScript",
        topics: ["pdf"],
        description: "Browser PDF annotation viewer",
      }),
      "org/go-pdf-viewer": mkRepo("org/go-pdf-viewer", {
        language: "Go",
        topics: ["pdf"],
        description: "Browser PDF annotation viewer",
      }),
    };
    const events: StarEvent[] = [
      { login: "me", repo: "me/pdf-tool", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 500 },
      { login: "alice", repo: "me/pdf-tool", starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 500 },
      { login: "alice", repo: "org/ts-unrelated-game", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 300 },
      { login: "alice", repo: "org/ts-pdf-viewer", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 300 },
      { login: "alice", repo: "org/go-pdf-viewer", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 300 },
    ];
    const memory: TasteMemory = {
      summary: "",
      updatedAt: "2026-12-10T00:00:00Z",
      source: "heuristic",
      preferences: [
        {
          id: "auto-lang-ts",
          label: "TypeScript 生態工具",
          kind: "prefer",
          keywords: ["typescript"],
          enabled: true,
          origin: "agent",
        },
        {
          id: "mixed-lang-rule",
          label: "Rust or TS CLI",
          kind: "prefer",
          keywords: ["typescript", "wasm"],
          enabled: true,
          origin: "manual",
        },
      ],
    };

    const { items } = computeTasteDiff(events, "me", tastemakers, { repos, tasteMemory: memory, now });
    expect(items.map((i) => i.repo)).not.toContain("org/ts-unrelated-game");
    expect(items.map((i) => i.repo)).toEqual(["org/ts-pdf-viewer", "org/go-pdf-viewer"]);
    // Substantive match still receives mild boost from language prefer rule
    expect(items[0].score).toBeGreaterThan(items[1].score);

    const trending = computeTrending(
      ["org/ts-unrelated-game", "org/ts-pdf-viewer"],
      repos,
      { myRepos: new Set(["me/pdf-tool"]), tasteMemory: memory, now },
    );
    expect(trending.tailored.map((t) => t.repo)).toEqual(["org/ts-pdf-viewer"]);
  });

  it("refines isPersonalRepo two-tier rules and high-star exemption without false positives on real tools", () => {
    // Legitimate tools must NOT be filtered
    expect(isPersonalRepo("folke/lazy.nvim")).toBe(false);
    expect(isPersonalRepo("acme/deep-learning-kit")).toBe(false);
    expect(isPersonalRepo("org/sqlite-backup")).toBe(false);
    expect(isPersonalRepo("e2b-dev/e2b-sandbox")).toBe(false);
    expect(isPersonalRepo("e2b-sandbox")).toBe(false);

    // Genuine personal repos MUST still be filtered
    expect(isPersonalRepo("alice/dotfiles")).toBe(true);
    expect(isPersonalRepo("alice/my-dotfiles")).toBe(true);
    expect(isPersonalRepo("bob/my-blog")).toBe(true);
    expect(isPersonalRepo("carol/sandbox")).toBe(true);
    expect(isPersonalRepo("dave/dave.github.io")).toBe(true);
    expect(isPersonalRepo("eve/leetcode-solutions")).toBe(true);
    expect(isPersonalRepo("frank/nvim-vimrc")).toBe(true);

    // High-star exemption (>= 300 stars) for non-explicit personal names, but NOT for dotfiles/my-*/*.github.io
    expect(isPersonalRepo("org/sandbox", null, mkRepo("org/sandbox", { stars: 450 }))).toBe(false);
    expect(isPersonalRepo("org/sandbox", null, mkRepo("org/sandbox", { stars: 120 }))).toBe(true);
    expect(isPersonalRepo("alice/dotfiles", null, mkRepo("alice/dotfiles", { stars: 5000 }))).toBe(true);
    expect(isPersonalRepo("bob/my-blog", null, mkRepo("bob/my-blog", { stars: 1200 }))).toBe(true);
    expect(isPersonalRepo("dave/dave.github.io", null, mkRepo("dave/dave.github.io", { stars: 900 }))).toBe(true);
  });

  it("graduates breakout repos from computeGems, caps per-tastemaker flooding, and soft-demotes stale repos", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const repos: Record<string, Repo> = {
      "org/breakout": mkRepo("org/breakout", { stars: 15000, pushedAt: "2026-12-15T00:00:00Z" }),
      "org/fresh-gem": mkRepo("org/fresh-gem", { stars: 180, pushedAt: "2026-12-15T00:00:00Z" }),
      "org/stale-gem": mkRepo("org/stale-gem", { stars: 180, pushedAt: "2024-01-01T00:00:00Z" }),
      "org/bob-gem": mkRepo("org/bob-gem", { stars: 180, pushedAt: "2026-12-10T00:00:00Z" }),
    };
    const events: StarEvent[] = [
      // Starred at 120★ when seen, but current repo.stars is 15000 -> must graduate out
      { login: "alice", repo: "org/breakout", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 120 },
      { login: "alice", repo: "org/fresh-gem", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 180 },
      { login: "alice", repo: "org/stale-gem", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 180 },
      { login: "bob", repo: "org/bob-gem", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 180 },
    ];
    for (let i = 1; i <= 6; i++) {
      const name = `flood/tool-${i}`;
      repos[name] = mkRepo(name, { stars: 200, pushedAt: "2026-12-16T00:00:00Z" });
      events.push({
        login: "alice",
        repo: name,
        starredAt: `2026-12-17T0${i}:00:00Z`,
        starsWhenSeen: 200,
      });
    }

    const gems = computeGems(events, {
      repos,
      minStars: 10,
      maxStars: 1000,
      now,
    });
    const names = gems.map((g) => g.repo);
    expect(names).not.toContain("org/breakout");
    expect(names).toContain("org/stale-gem");
    // Fresh gem ranks above stale (> 540d) gem from same tastemaker/timestamp
    expect(names.indexOf("org/fresh-gem")).toBeLessThan(names.indexOf("org/stale-gem"));
    // Bob's gem must appear in top 4 because alice is capped at 3 slots within top diversity window
    const top4 = gems.slice(0, 4);
    expect(top4.filter((g) => g.login === "alice")).toHaveLength(3);
    expect(top4.some((g) => g.login === "bob")).toBe(true);
  });

  it("hardens computeConsensus against invalid timestamps, case duplicates, IUF bias, recency decay, and impractical repos", () => {
    const now = new Date("2026-12-18T00:00:00Z");
    const repos: Record<string, Repo> = {
      "org/recent-burst": mkRepo("org/recent-burst", { pushedAt: "2026-12-16T00:00:00Z" }),
      "org/old-spread": mkRepo("org/old-spread", { pushedAt: "2026-12-16T00:00:00Z" }),
      "org/hyper-starred": mkRepo("org/hyper-starred", { pushedAt: "2026-12-16T00:00:00Z" }),
      "org/archived-hit": mkRepo("org/archived-hit", { archived: true }),
      "org/stale-hit": mkRepo("org/stale-hit", { pushedAt: "2024-01-01T00:00:00Z" }),
    };

    const events: StarEvent[] = [
      // Invalid timestamp + case-variant self-duplicate should not create false consensus
      { login: "Alice", repo: "org/fake-dup", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "org/fake-dup", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 100 },
      { login: "bob", repo: "org/bad-ts", starredAt: "not-a-timestamp", starsWhenSeen: 100 },
      { login: "carol", repo: "org/bad-ts", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 100 },

      // Selective tastemakers (alice & bob) with tight recent burst (1 day apart)
      { login: "alice", repo: "org/recent-burst", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 500 },
      { login: "bob", repo: "org/recent-burst", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 520 },

      // Older, more spread-out consensus (10 days apart, 40 days ago)
      { login: "alice", repo: "org/old-spread", starredAt: "2026-10-25T00:00:00Z", starsWhenSeen: 500 },
      { login: "bob", repo: "org/old-spread", starredAt: "2026-11-04T00:00:00Z", starsWhenSeen: 520 },

      // Hyper-active spammy tastemaker + carol on same recent dates
      { login: "hyper", repo: "org/hyper-starred", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 500 },
      { login: "carol", repo: "org/hyper-starred", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 520 },

      // Archived & stale consensus candidates
      { login: "alice", repo: "org/archived-hit", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 500 },
      { login: "bob", repo: "org/archived-hit", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 520 },
      { login: "alice", repo: "org/stale-hit", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 500 },
      { login: "bob", repo: "org/stale-hit", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 520 },
    ];
    // Give `hyper` 25 extra stars so IUF dampens hyper's contribution
    for (let i = 0; i < 25; i++) {
      events.push({
        login: "hyper",
        repo: `noise/repo-${i}`,
        starredAt: "2026-12-15T00:00:00Z",
        starsWhenSeen: 100,
      });
    }

    const res = computeConsensus(events, { repos, now });
    const names = res.map((c) => c.repo);
    expect(names).not.toContain("org/fake-dup");
    expect(names).not.toContain("org/bad-ts");
    expect(names).not.toContain("org/archived-hit");
    expect(res.every((c) => Number.isFinite(c.score))).toBe(true);

    // Recent tight burst by selective tastemakers beats hyper-active, stale (>540d), and old-spread
    expect(names[0]).toBe("org/recent-burst");
    const byRepo = new Map(res.map((c) => [c.repo, c.score]));
    expect(byRepo.get("org/recent-burst")!).toBeGreaterThan(byRepo.get("org/hyper-starred")!);
    expect(byRepo.get("org/recent-burst")!).toBeGreaterThan(byRepo.get("org/stale-hit")!);
    expect(byRepo.get("org/recent-burst")!).toBeGreaterThan(byRepo.get("org/old-spread")!);

    // Opting out of excludeImpractical keeps archived consensus items
    const withArchived = computeConsensus(events, { repos, now, excludeImpractical: false });
    expect(withArchived.map((c) => c.repo)).toContain("org/archived-hit");
  });

  it("scores repos whose topics are Object.prototype member names like any other topics", () => {
    const run = (topics: string[]) => {
      const repos: Record<string, Repo> = {
        "me/liked": mkRepo("me/liked", { topics, description: "" }),
        "org/candidate": mkRepo("org/candidate", { topics, description: "" }),
      };
      const events: StarEvent[] = [
        { login: "me", repo: "me/liked", starredAt: "2026-12-10T00:00:00Z", starsWhenSeen: 200 },
        { login: "alice", repo: "org/candidate", starredAt: "2026-12-14T00:00:00Z", starsWhenSeen: 200 },
      ];
      return computeTasteDiff(events, "me", [{ login: "alice", note: "", weight: 1.0 }], {
        repos,
        now: new Date("2026-12-16T00:00:00Z"),
      }).items;
    };

    const [item, ...rest] = run(["constructor", "__proto__", "toString"]);
    // Same spelling pattern: underscore-wrapped topics also contribute their trimmed term.
    const [plain] = run(["alphaword", "__beta__", "gammaWord"]);
    expect(rest).toEqual([]);
    expect(item.repo).toBe("org/candidate");
    expect(item.score).toBeGreaterThan(0);
    expect(item.score).toBeCloseTo(plain.score, 6);
    expect(item.matchedTopics).toContain("constructor");
  });

  it("supports cold-start fallback, keptRepos affinity, Bayesian shrinkage, and diversity reranking in computeTasteDiff", () => {
    const now = new Date("2026-12-18T00:00:00Z");

    // 1. Cold-start: zero shared stars with tastemakers, but user has enabled prefer rule -> non-empty relevant result
    const coldTastemakers: Tastemaker[] = [{ login: "alice", note: "", weight: 1.0 }];
    const coldRepos: Record<string, Repo> = {
      "org/mcp-debugger": mkRepo("org/mcp-debugger", {
        language: "TypeScript",
        topics: ["mcp", "devtools"],
        description: "Interactive MCP server debugger",
      }),
      "org/cooking-recipes": mkRepo("org/cooking-recipes", {
        language: "TypeScript",
        topics: ["cooking", "recipes"],
        description: "Homemade pasta recipes",
      }),
    };
    const coldEvents: StarEvent[] = [
      { login: "alice", repo: "org/mcp-debugger", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 500 },
      { login: "alice", repo: "org/cooking-recipes", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 500 },
    ];
    const coldMemory: TasteMemory = {
      summary: "",
      updatedAt: "2026-12-15T00:00:00Z",
      source: "manual",
      preferences: [
        { id: "p-mcp", label: "MCP", kind: "prefer", keywords: ["mcp"], enabled: true, origin: "manual" },
      ],
    };
    const coldRes = computeTasteDiff(coldEvents, "new-user", coldTastemakers, {
      repos: coldRepos,
      tasteMemory: coldMemory,
      now,
    });
    expect(coldRes.affinities).toHaveLength(0);
    expect(coldRes.items.map((i) => i.repo)).toEqual(["org/mcp-debugger"]);

    // 2. keptRepos builds affinity even without user StarEvents
    const keptRes = computeTasteDiff(coldEvents, "new-user", coldTastemakers, {
      repos: coldRepos,
      keptRepos: new Set(["org/mcp-debugger"]),
      now,
    });
    expect(keptRes.affinities).toHaveLength(1);
    expect(keptRes.affinities[0].shared).toBe(1);
    expect(keptRes.mySignalRepos.has("org/mcp-debugger")).toBe(true);

    // 3. Bayesian shrinkage: 10/300 overlap outranks noisy 1/2 overlap
    const shrinkTastemakers: Tastemaker[] = [
      { login: "tiny", note: "", weight: 1.0 },
      { login: "solid", note: "", weight: 1.0 },
    ];
    const shrinkEvents: StarEvent[] = [];
    for (let i = 0; i < 10; i++) {
      shrinkEvents.push({ login: "me", repo: `shared/r-${i}`, starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 });
      shrinkEvents.push({ login: "solid", repo: `shared/r-${i}`, starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 100 });
    }
    for (let i = 0; i < 290; i++) {
      shrinkEvents.push({ login: "solid", repo: `other/s-${i}`, starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 100 });
    }
    shrinkEvents.push({ login: "tiny", repo: "shared/r-0", starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 100 });
    shrinkEvents.push({ login: "tiny", repo: "tiny/extra", starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 100 });

    const shrinkRes = computeTasteDiff(shrinkEvents, "me", shrinkTastemakers, { now });
    expect(shrinkRes.affinities[0].login).toBe("solid");
    expect(shrinkRes.affinities[0].score).toBeGreaterThan(shrinkRes.affinities[1].score);

    // 4. Diversity reranking penalizes 3rd+ repo from the same owner (0.65x) and 4th consecutive same primary topic (0.8x)
    const divRepos: Record<string, Repo> = {
      "shared/base": mkRepo("shared/base", { topics: ["mcp", "cli", "pdf"] }),
      "sameorg/a": mkRepo("sameorg/a", {
        topics: ["mcp", "cli"],
        createdAt: "2026-08-01T00:00:00Z",
        pushedAt: "2026-12-16T00:00:00Z",
      }),
      "sameorg/b": mkRepo("sameorg/b", {
        topics: ["mcp", "cli"],
        createdAt: "2026-08-01T00:00:00Z",
        pushedAt: "2026-12-16T00:00:00Z",
      }),
      "sameorg/c": mkRepo("sameorg/c", {
        topics: ["mcp", "cli"],
        createdAt: "2026-08-01T00:00:00Z",
        pushedAt: "2026-12-16T00:00:00Z",
      }),
      "otherorg/d": mkRepo("otherorg/d", {
        topics: ["mcp", "cli"],
        createdAt: "2026-08-01T00:00:00Z",
        pushedAt: "2026-10-15T00:00:00Z", // slightly older push (~0.91x), beats 0.65x 3rd sameorg item
      }),
      "pdfowner/e": mkRepo("pdfowner/e", {
        topics: ["pdf", "cli"],
        createdAt: "2026-08-01T00:00:00Z",
        pushedAt: "2026-10-01T00:00:00Z", // slightly older push, beats 0.8x 4th consecutive primary-topic item
      }),
    };
    const divEvents: StarEvent[] = [
      { login: "me", repo: "shared/base", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "shared/base", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "sameorg/a", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "sameorg/b", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "sameorg/c", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "otherorg/d", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "pdfowner/e", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 200 },
    ];
    const divRes = computeTasteDiff(divEvents, "me", [{ login: "alice", note: "", weight: 1.0 }], {
      repos: divRepos,
      now,
    });
    const divOrder = divRes.items.map((i) => i.repo);
    expect(divOrder.indexOf("otherorg/d")).toBeLessThan(divOrder.indexOf("sameorg/c"));
    expect(divOrder.indexOf("pdfowner/e")).toBeLessThan(divOrder.indexOf("sameorg/c"));
  });

  it("stacks multiple avoid rules with 0.25 floor, retains tech terms from STOPWORDS, canonicalizes fingerprint, and smooths trending velocity", () => {
    const now = new Date("2026-12-18T00:00:00Z");

    // 1. Multiple avoid rules stack multiplicatively with 0.25 floor (distinct owners to isolate avoid penalty)
    const repos: Record<string, Repo> = {
      "me/editor-voice": mkRepo("me/editor-voice", {
        language: "Rust",
        topics: [],
        description: "Voice coding editor and testing toolkit",
      }),
      "org1/clean-voice": mkRepo("org1/clean-voice", {
        language: "Rust",
        topics: [],
        description: "Voice coding editor and testing toolkit",
      }),
      "org2/one-avoid": mkRepo("org2/one-avoid", {
        language: "Rust",
        topics: [],
        description: "Voice coding editor and testing wrapper",
      }),
      "org3/three-avoids": mkRepo("org3/three-avoids", {
        language: "Rust",
        topics: [],
        description: "Voice coding editor and testing wrapper crypto boilerplate",
      }),
    };
    const events: StarEvent[] = [
      { login: "me", repo: "me/editor-voice", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "me/editor-voice", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "org1/clean-voice", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "org2/one-avoid", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 200 },
      { login: "alice", repo: "org3/three-avoids", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 200 },
    ];
    const memory: TasteMemory = {
      summary: "",
      updatedAt: "2026-12-15T00:00:00Z",
      source: "manual",
      preferences: [
        { id: "a1", label: "套殼", kind: "avoid", keywords: ["wrapper"], enabled: true, origin: "manual" },
        { id: "a2", label: "加密貨幣", kind: "avoid", keywords: ["crypto"], enabled: true, origin: "manual" },
        { id: "a3", label: "樣板", kind: "avoid", keywords: ["boilerplate"], enabled: true, origin: "manual" },
      ],
    };

    const { items } = computeTasteDiff(events, "me", [{ login: "alice", note: "", weight: 1.0 }], {
      repos,
      tasteMemory: memory,
      now,
    });
    // Description-only matches via voice/coding/editor/testing work because they were removed from STOPWORDS
    expect(items.map((i) => i.repo)).toEqual(["org1/clean-voice", "org2/one-avoid", "org3/three-avoids"]);
    expect(items[0].matchedTopics).toEqual(expect.arrayContaining(["voice", "coding", "editor", "testing"]));
    // 1 avoid rule = 0.55x, 3 avoid rules stack and clamp at floor 0.25x (not 0.55^3 = 0.166)
    expect(items[1].score / items[0].score).toBeCloseTo(0.55, 2);
    expect(items[2].score / items[0].score).toBeCloseTo(0.25, 2);
    expect(items[2].memoryBoost).toEqual({
      kind: "avoid",
      labels: ["套殼", "加密貨幣", "樣板"],
    });

    // 2. computeTasteFingerprint filters generic noise topics and canonicalizes aliases
    const fp = computeTasteFingerprint(["r/1", "r/2"], {
      "r/1": mkRepo("r/1", { topics: ["tools", "macos", "ai-agent", "golang", "open-source"] }),
      "r/2": mkRepo("r/2", { topics: ["agents", "go", "app", "dev-tools"] }),
    });
    const topicLabels = fp.topics.map((t) => t.label);
    expect(topicLabels).toContain("ai-agents");
    expect(topicLabels).toContain("go");
    expect(topicLabels).toContain("devtools");
    expect(topicLabels).not.toContain("tools");
    expect(topicLabels).not.toContain("macos");
    expect(topicLabels).not.toContain("open-source");
    expect(fp.topics.find((t) => t.label === "ai-agents")?.count).toBe(2);

    // 3. computeTrending smooth velocity across age 7 -> 8 has no cliff jump
    const vRepos: Record<string, Repo> = {
      "v/day7": mkRepo("v/day7", { stars: 1000, createdAt: "2026-12-11T00:00:00Z", pushedAt: "2026-12-17T00:00:00Z" }),
      "v/day8": mkRepo("v/day8", { stars: 1000, createdAt: "2026-12-10T00:00:00Z", pushedAt: "2026-12-17T00:00:00Z" }),
    };
    const { global } = computeTrending(["v/day7", "v/day8"], vRepos, { now });
    expect(global[0].starsPerDay).toBe(83.3); // 1000 / (7 + 5)
    expect(global[1].starsPerDay).toBe(76.9); // 1000 / (8 + 5)
  });

  it("keeps single-tastemaker floods, NaN timestamps, and case-variant logins out of consensus", () => {
    const now = new Date("2026-12-18T00:00:00Z");

    // 1. One tastemaker starring many repos alone must never become consensus
    const floodEvents: StarEvent[] = [];
    for (let i = 0; i < 10; i++) {
      floodEvents.push({
        login: "alice",
        repo: `flood/repo-${i}`,
        starredAt: "2026-12-16T00:00:00Z",
        starsWhenSeen: 100,
      });
    }
    const floodRes = computeConsensus(floodEvents, { now });
    expect(floodRes).toHaveLength(0);

    // 2. Invalid timestamps are dropped, leaving only one valid tastemaker
    const nanEvents: StarEvent[] = [
      { login: "bob", repo: "org/bad-ts", starredAt: "not-a-timestamp", starsWhenSeen: 100 },
      { login: "carol", repo: "org/bad-ts", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 100 },
    ];
    const nanRes = computeConsensus(nanEvents, { now });
    expect(nanRes.map((c) => c.repo)).not.toContain("org/bad-ts");
    expect(nanRes.every((c) => Number.isFinite(c.score))).toBe(true);

    // 3. Login comparison is case-insensitive: "Alice" and "alice" count as ONE tastemaker
    const caseEvents: StarEvent[] = [
      { login: "Alice", repo: "org/case-dup", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 100 },
      { login: "alice", repo: "org/case-dup", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 100 },
    ];
    expect(computeConsensus(caseEvents, { now, minTastemakers: 2 }).map((c) => c.repo)).not.toContain(
      "org/case-dup",
    );
    const single = computeConsensus(caseEvents, { now, minTastemakers: 1 });
    expect(single).toHaveLength(1);
    expect(single[0].logins.map((l) => l.toLowerCase())).toEqual(["alice"]);
  });

  it("diversifies Global and Tailored trending lists and separates their sources", () => {
    const now = new Date("2026-12-18T00:00:00Z");

    const repos: Record<string, Repo> = {
      "me/base": mkRepo("me/base", {
        topics: ["mcp", "cli"],
        description: "MCP and CLI tooling I follow",
      }),
      "sameorg/a": mkRepo("sameorg/a", {
        topics: ["mcp", "cli"],
        stars: 3000,
        createdAt: "2026-12-01T00:00:00Z",
      }),
      "sameorg/b": mkRepo("sameorg/b", {
        topics: ["mcp", "cli"],
        stars: 2900,
        createdAt: "2026-12-01T00:00:00Z",
      }),
      "sameorg/c": mkRepo("sameorg/c", {
        topics: ["mcp", "cli"],
        stars: 2800,
        createdAt: "2026-12-01T00:00:00Z",
      }),
      "otherorg/d": mkRepo("otherorg/d", {
        topics: ["mcp", "cli"],
        stars: 2000,
        createdAt: "2026-12-01T00:00:00Z",
      }),
    };

    const pool = ["sameorg/a", "sameorg/b", "sameorg/c", "otherorg/d"];
    const { global, tailored } = computeTrending(pool, repos, {
      myRepos: new Set(["me/base"]),
      now,
    });

    // Global: 3rd repo of the same owner is demoted (0.65x) below a lower-velocity other owner
    const globalOrder = global.map((g) => g.repo);
    expect(globalOrder).toHaveLength(4);
    expect(globalOrder.indexOf("otherorg/d")).toBeLessThan(globalOrder.indexOf("sameorg/c"));

    // Tailored: same owner/topic demotion applies independently
    const tailoredOrder = tailored.map((t) => t.repo);
    expect(tailoredOrder).toHaveLength(4);
    expect(tailoredOrder.indexOf("otherorg/d")).toBeLessThan(tailoredOrder.indexOf("sameorg/c"));

    // Source separation: Global carries no personalized signals, Tailored does
    expect(global.every((g) => g.matchedTopics.length === 0)).toBe(true);
    expect(global.every((g) => g.because.length === 0)).toBe(true);
    expect(tailored.every((t) => t.matchedTopics.length > 0)).toBe(true);
  });

  it("ships a clean demo snapshot free of fabricated 404 repos, private accounts, and deceptive agent brief modes", () => {
    const demo = createDemoState();
    const repoNames = Object.keys(demo.repos);

    // No fabricated 404 trending repos remain
    const forbiddenFakePrefixes = [
      "shaderforge/",
      "openvoice-lab/",
      "ducklake-org/",
      "pktflow/",
      "kinetix-db/",
      "agentic-ops/",
      "mcp-foundry/",
      "pocket-stack/",
      "craft-cli/",
    ];
    for (const prefix of forbiddenFakePrefixes) {
      expect(repoNames.some((n) => n.startsWith(prefix))).toBe(false);
    }

    // No private personal accounts in suggestions
    const suggestionLogins = demo.suggestions.map((s) => s.login);
    expect(suggestionLogins).not.toContain("Edwardxlai");
    expect(suggestionLogins).not.toContain("ADT109119");
    expect(suggestionLogins).not.toContain("1314521gjy");
    expect(suggestionLogins.length).toBeGreaterThanOrEqual(5);

    // Curated pre-authored briefs honestly declare heuristic mode (not live agent runs)
    const zhBriefs = Object.values(demo.briefsByLang?.["zh-TW"] ?? {});
    const enBriefs = Object.values(demo.briefsByLang?.en ?? {});
    expect(zhBriefs.length).toBeGreaterThanOrEqual(6);
    expect(enBriefs.length).toBeGreaterThanOrEqual(6);
    for (const brief of [...zhBriefs, ...enBriefs]) {
      expect(brief.mode).toBe("heuristic");
    }
  });
});


describe("corpus IDF and dual-timescale decay", () => {
  const now = new Date("2026-12-18T00:00:00Z");

  it("normalizes IDF into [0.5, 2.2] and stays neutral on tiny corpora", () => {
    const tiny = { "a/x": mkRepo("a/x", { topics: ["ebpf"] }) };
    expect(buildCorpusIdf(tiny).size).toBe(0);

    const repos: Record<string, Repo> = {};
    for (let i = 0; i < 40; i++) {
      repos[`o/r${i}`] = mkRepo(`o/r${i}`, { description: "", topics: i < 2 ? ["cli", "crdt"] : ["cli"] });
    }
    const idf = buildCorpusIdf(repos);
    expect(idf.get("cli")).toBeCloseTo(0.5, 10);
    expect(idf.get("crdt")!).toBeGreaterThan(1.5);
    expect(Math.max(...idf.values())).toBeLessThanOrEqual(2.2);

    const profile = buildUserInterestProfile({ signalRepos: ["o/r0"], repos });
    const match = (topic: string, corpusIdf?: CorpusIdf) =>
      evaluateContentMatch("x/y", mkRepo("x/y", { description: "", topics: [topic] }), profile, {
        stripCuratedNoise: true,
        corpusIdf,
      }).contentScore;
    expect(match("crdt", idf)).toBeGreaterThan(match("cli", idf));
    // Omitting the table keeps the flat 1.0 weighting.
    expect(match("crdt")).toBeCloseTo(match("cli"), 10);
    expect(match("typescript", idf)).toBe(0);
  });

  it("applies bounded dual half-life weights", () => {
    expect(dualTimescaleWeight(0)).toBe(1);
    expect(dualTimescaleWeight(-5)).toBe(1);
    expect(dualTimescaleWeight(30)).toBeCloseTo(0.3 + 0.4 * Math.pow(0.5, 1 / 6), 10);
    expect(dualTimescaleWeight(3650)).toBe(0.15);
    expect(dualTimescaleWeight(NaN)).toBe(0.6);
  });

  it("decays profile weights only when timestamps are supplied, including cached profiles", () => {
    const repos = {
      "a/old": mkRepo("a/old", { topics: ["webgl"] }),
      "a/new": mkRepo("a/new", { topics: ["ebpf"] }),
      "a/undated": mkRepo("a/undated", { topics: ["crdt"] }),
    };
    const signalRepos = Object.keys(repos);
    const signalTimestamps = { "a/old": "2025-12-01T00:00:00Z", "a/new": "2026-12-18T00:00:00Z" };

    const flat = getCachedUserInterestProfile({ signalRepos, repos });
    expect(flat.topics.get("webgl")).toBe(1);

    const decayed = getCachedUserInterestProfile({ signalRepos, repos, signalTimestamps, now });
    expect(decayed.topics.get("ebpf")).toBe(1);
    expect(decayed.topics.get("webgl")).toBe(0.15);
    expect(decayed.topics.get("crdt")).toBe(0.6);
    expect(decayed).toEqual(buildUserInterestProfile({ signalRepos, repos, signalTimestamps, now }));
    // The cache keeps the undecayed profile.
    expect(getCachedUserInterestProfile({ signalRepos, repos })).toBe(flat);
  });

  it("steers heuristic TasteMemory toward recent focus and survives undated input", () => {
    const repos: Record<string, Repo> = {};
    const signalTimestamps: Record<string, string> = {};
    for (let i = 0; i < 4; i++) {
      repos[`old/gl-${i}`] = mkRepo(`old/gl-${i}`, { topics: ["webgl"], language: "C++" });
      signalTimestamps[`old/gl-${i}`] = "2025-11-01T00:00:00Z";
    }
    for (let i = 0; i < 2; i++) {
      repos[`new/bpf-${i}`] = mkRepo(`new/bpf-${i}`, { topics: ["ebpf"], language: "Rust" });
      signalTimestamps[`new/bpf-${i}`] = "2026-12-10T00:00:00Z";
    }
    const opts = { myRepoNames: Object.keys(repos), repos, decisions: {}, language: "en", now };
    const ids = (memory: TasteMemory) => memory.preferences.map((p) => p.id);

    expect(ids(buildHeuristicTasteMemory({ ...opts, signalTimestamps }))).toEqual([
      "auto-topic-ebpf",
      "auto-topic-webgl",
    ]);
    expect(ids(buildHeuristicTasteMemory(opts))).toEqual(["auto-topic-webgl", "auto-topic-ebpf"]);
  });
});
