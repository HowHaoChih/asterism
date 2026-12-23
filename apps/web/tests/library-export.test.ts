import { describe, expect, it } from "vitest";
import type { AsterismState, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  formatAwesomeListSnippet,
  formatLibraryMarkdownDigest,
} from "../src/store/libraryExport";

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "A focused developer tool",
    language: "TypeScript",
    stars: 1234,
    topics: ["devtools"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-01-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function exportState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me" },
    repos: {
      ...base.repos,
      "acme/tool": repo("acme/tool", {
        description: "Fast build cache for polyglot monorepos",
      }),
      "acme/other": repo("acme/other", {
        description: "Self-hosted notes",
        language: "Go",
        stars: 42,
      }),
    },
    events: [
      {
        login: "alice",
        repo: "acme/tool",
        starredAt: "2026-02-02T00:00:00Z",
        starsWhenSeen: 1000,
      },
      {
        login: "bob",
        repo: "acme/tool",
        starredAt: "2026-02-01T00:00:00Z",
        starsWhenSeen: 900,
      },
    ],
    decisions: {
      "acme/tool": {
        repo: "acme/tool",
        decision: "keep",
        decidedAt: "2026-03-02T10:00:00Z",
        note: "Try in the next project",
        tags: ["build", "devtools"],
      },
      "acme/other": {
        repo: "acme/other",
        decision: "skip",
        decidedAt: "2026-03-01T10:00:00Z",
        reason: "already have similar",
      },
    },
  };
}

describe("library Markdown exports", () => {
  it("formats a dated Markdown digest with stats, sources, notes, tags, and skipped stats", () => {
    const md = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
    });
    expect(md).toContain("# Asterism Library Digest — 2026-12-22");
    expect(md).toContain("- Saved repositories: 1");
    expect(md).toContain("- Skipped repositories: 1");
    expect(md).toContain("## 2026-03-02");
    expect(md).toContain("### [acme/tool](https://github.com/acme/tool)");
    expect(md).toContain("- Stars: 1,234");
    expect(md).toContain("- Language: TypeScript");
    expect(md).toContain("- Description: Fast build cache for polyglot monorepos");
    expect(md).toContain("- Starred by: @alice, @bob");
    expect(md).toContain("- Saved: 2026-03-02");
    expect(md).toContain("- Note: Try in the next project");
    expect(md).toContain("- Tags: #build #devtools");
    expect(md.endsWith("\n")).toBe(true);
  });

  it("groups saved entries by decision date in descending order", () => {
    const state = exportState();
    state.decisions["acme/older"] = {
      repo: "acme/older",
      decision: "keep",
      decidedAt: "2025-12-31T00:00:00Z",
    };
    const md = formatLibraryMarkdownDigest(state, { date: "2026-12-22" });
    expect(md.indexOf("## 2026-03-02")).toBeLessThan(md.indexOf("## 2025-12-31"));
    expect(md).toContain("- Saved repositories: 2");
  });

  it("renders an empty-state digest and awesome-list snippet", () => {
    const base = createDemoState();
    const empty: AsterismState = {
      ...base,
      config: { ...base.config, mode: "live" },
      decisions: {},
      events: [],
    };
    const md = formatLibraryMarkdownDigest(empty, { date: "2026-12-22" });
    expect(md).toContain("_No saved repositories._");
    expect(md).toContain("- Skipped repositories: 0");
    expect(formatAwesomeListSnippet(empty)).toBe("");
  });

  it("formats awesome-list snippets as `- [owner/repo](url) - description`", () => {
    const snippet = formatAwesomeListSnippet(exportState());
    expect(snippet).toBe(
      "- [acme/tool](https://github.com/acme/tool) - Fast build cache for polyglot monorepos",
    );

    const state = exportState();
    state.decisions["acme/blank"] = {
      repo: "acme/blank",
      decision: "keep",
      decidedAt: "2026-03-03T00:00:00Z",
    };
    state.repos["acme/blank"] = repo("acme/blank", { description: "" });
    const snippet2 = formatAwesomeListSnippet(state);
    expect(snippet2.split("\n")).toEqual([
      "- [acme/blank](https://github.com/acme/blank)",
      "- [acme/tool](https://github.com/acme/tool) - Fast build cache for polyglot monorepos",
    ]);
  });

  it("exports only the repositories passed in the current filter scope", () => {
    const state = exportState();
    state.decisions["acme/second"] = {
      repo: "acme/second",
      decision: "keep",
      decidedAt: "2026-02-02T10:00:00Z",
    };
    state.repos["acme/second"] = repo("acme/second", {
      description: "Second pick",
      language: "Rust",
    });

    const md = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      savedRepos: ["acme/second"],
    });
    expect(md).toContain("- Saved repositories: 1");
    expect(md).toContain("### [acme/second](https://github.com/acme/second)");
    expect(md).not.toContain("acme/tool");

    const snippet = formatAwesomeListSnippet(state, { savedRepos: ["acme/second"] });
    expect(snippet).toBe("- [acme/second](https://github.com/acme/second) - Second pick");
  });

  it("adds the skipped section only when explicitly requested", () => {
    const withoutSkipped = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
    });
    expect(withoutSkipped).not.toContain("## Skipped");
    expect(withoutSkipped).toContain("- Skipped repositories: 1");

    const withSkipped = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
      includeSkippedDetails: true,
    });
    expect(withSkipped).toContain("## Skipped");
    expect(withSkipped).toContain(
      "- [acme/other](https://github.com/acme/other) — already have similar",
    );
  });

  it("applies the scope filter to the skipped section and its count", () => {
    const state = exportState();
    state.decisions["acme/second-skip"] = {
      repo: "acme/second-skip",
      decision: "skip",
      decidedAt: "2026-02-20T10:00:00Z",
      reason: "not now",
    };

    const scoped = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      includeSkippedDetails: true,
      skippedRepos: ["acme/other"],
    });
    expect(scoped).toContain("- Skipped repositories: 1");
    expect(scoped).toContain(
      "- [acme/other](https://github.com/acme/other) — already have similar",
    );
    expect(scoped).not.toContain("acme/second-skip");

    const unfiltered = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      includeSkippedDetails: true,
    });
    expect(unfiltered).toContain("- Skipped repositories: 2");
  });

  it("uses summary overrides for descriptions and keeps state summaries as fallback", () => {
    const state = exportState();
    state.summaries = {
      ...(state.summaries ?? {}),
      "acme/blank": "Stored summary",
    };
    state.decisions["acme/blank"] = {
      repo: "acme/blank",
      decision: "keep",
      decidedAt: "2026-03-03T10:00:00Z",
    };
    state.repos["acme/blank"] = repo("acme/blank", { description: "" });

    const md = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      summaries: { "acme/tool": "在地化摘要" },
    });
    expect(md).toContain("- Description: 在地化摘要");
    expect(md).toContain("- Description: Stored summary");

    const snippet = formatAwesomeListSnippet(state, {
      summaries: { "acme/tool": "在地化摘要" },
    });
    expect(snippet).toContain(
      "- [acme/tool](https://github.com/acme/tool) - 在地化摘要",
    );

    const withoutOverride = formatLibraryMarkdownDigest(state, { date: "2026-12-22" });
    expect(withoutOverride).toContain(
      "- Description: Fast build cache for polyglot monorepos",
    );
    expect(withoutOverride).toContain("- Description: Stored summary");
  });

  it("localizes the digest headings and field names to the requested locale", () => {
    const en = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
      locale: "en",
    });
    expect(en).toContain("# Asterism Library Digest — 2026-12-22");
    expect(en).toContain("## Summary");
    expect(en).toContain("- Saved repositories: 1");
    expect(en).toContain("- Stars: 1,234");
    expect(en).toContain("- Language: TypeScript");
    expect(en).toContain("- Saved: 2026-03-02");

    const zhTW = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
      locale: "zh-TW",
    });
    expect(zhTW).toContain("# Asterism 收藏摘要 — 2026-12-22");
    expect(zhTW).toContain("## 摘要");
    expect(zhTW).toContain("- 已收錄專案：1");
    expect(zhTW).toContain("- 星數：1,234");
    expect(zhTW).toContain("- 語言：TypeScript");
    expect(zhTW).toContain("- 收錄於 2026-03-02");

    const ja = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
      locale: "ja",
    });
    expect(ja).toContain("# Asterism ライブラリダイジェスト — 2026-12-22");
    expect(ja).toContain("- スター数：1,234");

    const ko = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
      locale: "ko",
    });
    expect(ko).toContain("# Asterism 라이브러리 다이제스트 — 2026-12-22");
    expect(ko).toContain("- 저장된 저장소: 1");
  });

  it("localizes the skipped section heading and the undated placeholder", () => {
    const state = exportState();
    state.decisions["acme/blank"] = {
      repo: "acme/blank",
      decision: "keep",
      decidedAt: "",
    };
    state.repos["acme/blank"] = repo("acme/blank", { description: "" });

    const zhTW = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      locale: "zh-TW",
      includeSkippedDetails: true,
    });
    expect(zhTW).toContain("## 已略過");
    expect(zhTW).toContain("## 未標日期");
    expect(zhTW).toContain("- 收錄於 未標日期");

    const en = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      locale: "en",
      includeSkippedDetails: true,
    });
    expect(en).toContain("## Skipped");
    expect(en).toContain("## Undated");
  });

  it("keeps the skipped count aligned with the scoped skipped list", () => {
    const md = formatLibraryMarkdownDigest(exportState(), {
      date: "2026-12-22",
      locale: "en",
      includeSkippedDetails: true,
      skippedRepos: [],
    });
    expect(md).toContain("- Skipped repositories: 0");
    expect(md).not.toContain("## Skipped");
  });
});
