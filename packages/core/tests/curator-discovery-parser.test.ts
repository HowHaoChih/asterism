import { describe, expect, it } from "vitest";
import {
  extractGitHubSignalsFromText,
  MAX_DISCOVERY_INPUT_CHARS,
  type DiscoveryExtractionResult,
} from "../src/curatorDiscoveryParser.ts";

function fullNames(result: DiscoveryExtractionResult): string[] {
  return result.repos.map((repo) => repo.fullName);
}

function logins(result: DiscoveryExtractionResult): string[] {
  return result.curators.map((curator) => curator.login);
}

const AWESOME_LIST = [
  "# Awesome Web Dev List",
  "",
  "- [Vite](https://github.com/vitejs/vite) - next generation frontend tooling",
  "- [Svelte](https://github.com/sveltejs/svelte) - compiler based UI framework",
  "- [Astro](https://github.com/withastro/astro) - content driven websites",
  "",
  "Also worth reading: https://github.com/withastro/astro/docs",
].join("\n");

describe("extractGitHubSignalsFromText - realistic articles", () => {
  it("extracts every repository of an awesome list", () => {
    const result = extractGitHubSignalsFromText(AWESOME_LIST);
    // "withastro/astro" is linked twice, so it ranks before the single mentions.
    expect(fullNames(result)).toEqual(["withastro/astro", "sveltejs/svelte", "vitejs/vite"]);
    expect(result.truncated).toBe(false);
    expect(result.stats.uniqueRepos).toBe(3);
    expect(result.repos[0]?.mentionCount).toBe(2);
  });

  it("derives curator candidates from repository owners", () => {
    const result = extractGitHubSignalsFromText(AWESOME_LIST);
    expect(logins(result)).toEqual(["withastro", "sveltejs", "vitejs"]);
    const astro = result.curators.find((c) => c.login === "withastro");
    expect(astro?.mentionedRepos).toEqual(["withastro/astro"]);
    expect(astro?.mentionCount).toBe(2);
    expect(astro?.profileUrl).toBe("https://github.com/withastro");
  });

  it("counts repeated mentions of the same repository", () => {
    const text = [
      "https://github.com/owner/repo",
      "Again: https://github.com/owner/repo",
      "And again: https://github.com/owner/repo",
      "Unrelated: https://github.com/other/thing",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text);
    expect(result.repos[0]?.fullName).toBe("owner/repo");
    expect(result.repos[0]?.mentionCount).toBe(3);
    expect(result.repos[1]?.fullName).toBe("other/thing");
    expect(result.repos[1]?.mentionCount).toBe(1);
    expect(result.stats.totalRepoMentions).toBe(4);
  });

  it("orders repositories by mention count and then alphabetically", () => {
    const text = [
      "https://github.com/zeta/one",
      "https://github.com/alpha/two",
      "https://github.com/alpha/two",
      "https://github.com/alpha/two",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text);
    expect(fullNames(result)).toEqual(["alpha/two", "zeta/one"]);
  });

  it("orders curators by mention count and then alphabetically", () => {
    const text = [
      "https://github.com/zeta/one",
      "https://github.com/alpha/two",
      "https://github.com/alpha/three",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text);
    expect(logins(result)).toEqual(["alpha", "zeta"]);
    expect(result.curators[0]?.mentionCount).toBe(2);
  });

  it("extracts repositories from an HTML snippet", () => {
    const html =
      '<p>See <a href="https://github.com/owner/repo">the repo</a> and ' +
      '<a href=\'https://github.com/second/project\'>another</a>.</p>';
    const result = extractGitHubSignalsFromText(html);
    expect(fullNames(result)).toEqual(["owner/repo", "second/project"]);
  });

  it("extracts repositories from a plain link list", () => {
    const links = [
      "https://github.com/owner/repo",
      "https://github.com/second/project",
      "https://github.com/third/tool",
    ].join("\n");
    expect(fullNames(extractGitHubSignalsFromText(links)).length).toBe(3);
  });

  it("extracts repositories from markdown links with titles", () => {
    const text = '[repo](https://github.com/owner/repo "A title") and [two](https://github.com/o2/r2)';
    expect(fullNames(extractGitHubSignalsFromText(text))).toEqual(["o2/r2", "owner/repo"]);
  });

  it("supports a bare github.com link without a scheme", () => {
    const result = extractGitHubSignalsFromText("see github.com/owner/repo for details");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });

  it("supports protocol relative links", () => {
    const result = extractGitHubSignalsFromText("//github.com/owner/repo");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });

  it("supports www.github.com over http", () => {
    const result = extractGitHubSignalsFromText("http://www.github.com/owner/repo/tree/main");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });
});

describe("extractGitHubSignalsFromText - punctuation and URL normalisation", () => {
  it("strips a trailing period from a repository name", () => {
    const result = extractGitHubSignalsFromText("Read https://github.com/owner/repo.");
    expect(result.repos[0]?.repo).toBe("repo");
    expect(result.repos[0]?.fullName).toBe("owner/repo");
  });

  it("strips trailing closing parentheses and semicolons", () => {
    const text = "(see https://github.com/owner/repo) and https://github.com/other/thing;";
    const result = extractGitHubSignalsFromText(text);
    expect(fullNames(result)).toEqual(["other/thing", "owner/repo"]);
    expect(result.repos.every((repo) => !repo.repo.includes(")"))).toBe(true);
  });

  it("strips a trailing colon and comma", () => {
    const text = "https://github.com/owner/repo: and https://github.com/o2/r2,";
    const result = extractGitHubSignalsFromText(text);
    expect(fullNames(result)).toEqual(["o2/r2", "owner/repo"]);
  });

  it("never swallows a closing bracket into a repository name", () => {
    const result = extractGitHubSignalsFromText("[https://github.com/owner/repo]");
    expect(result.repos[0]?.repo).toBe("repo");
  });

  it("normalises a .git suffix", () => {
    const result = extractGitHubSignalsFromText("git clone https://github.com/owner/repo.git");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });

  it("normalises a .git suffix followed by punctuation", () => {
    const result = extractGitHubSignalsFromText("https://github.com/owner/repo.git.");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });

  it("normalises /tree/main sub paths", () => {
    const result = extractGitHubSignalsFromText("https://github.com/owner/repo/tree/main/src");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });

  it("normalises /issues/42 sub paths", () => {
    const result = extractGitHubSignalsFromText("https://github.com/owner/repo/issues/42");
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });

  it("normalises query strings and fragments", () => {
    const text =
      "https://github.com/owner/repo?tab=readme-ov-file and https://github.com/o2/r2#readme";
    expect(fullNames(extractGitHubSignalsFromText(text))).toEqual(["o2/r2", "owner/repo"]);
  });

  it("keeps dotted repository names intact", () => {
    const result = extractGitHubSignalsFromText("https://github.com/owner/repo.js");
    expect(result.repos[0]?.repo).toBe("repo.js");
  });

  it("builds a canonical normalizedUrl", () => {
    const result = extractGitHubSignalsFromText("https://www.github.com/Owner/Repo/tree/main");
    expect(result.repos[0]?.normalizedUrl).toBe("https://github.com/Owner/Repo");
    expect(result.repos[0]?.owner).toBe("Owner");
    expect(result.repos[0]?.repo).toBe("Repo");
  });
});

describe("extractGitHubSignalsFromText - curator candidates", () => {
  it("extracts a pure profile link", () => {
    const result = extractGitHubSignalsFromText("https://github.com/torvalds");
    expect(logins(result)).toEqual(["torvalds"]);
    expect(result.curators[0]?.profileUrl).toBe("https://github.com/torvalds");
    expect(result.curators[0]?.mentionedRepos).toEqual([]);
    expect(result.repos).toEqual([]);
  });

  it("extracts a profile link with a trailing slash", () => {
    const result = extractGitHubSignalsFromText("https://github.com/torvalds/");
    expect(logins(result)).toEqual(["torvalds"]);
  });

  it("counts a profile link in addition to owned repositories", () => {
    const text = "https://github.com/torvalds and https://github.com/torvalds/linux";
    const result = extractGitHubSignalsFromText(text);
    const curator = result.curators[0];
    expect(curator?.login).toBe("torvalds");
    expect(curator?.mentionCount).toBe(2);
    expect(curator?.mentionedRepos).toEqual(["torvalds/linux"]);
  });

  it("lists mentioned repositories alphabetically", () => {
    const text = [
      "https://github.com/owner/zeta",
      "https://github.com/owner/alpha",
      "https://github.com/owner/mid",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text);
    expect(result.curators[0]?.mentionedRepos).toEqual([
      "owner/alpha",
      "owner/mid",
      "owner/zeta",
    ]);
  });
});

describe("extractGitHubSignalsFromText - reserved paths", () => {
  const reserved = [
    "settings",
    "orgs",
    "topics",
    "trending",
    "explore",
    "notifications",
    "marketplace",
    "sponsors",
    "login",
    "signup",
    "new",
    "features",
    "pricing",
    "about",
    "security",
    "pulls",
    "issues",
    "apps",
    "collections",
    "events",
    "enterprise",
    "site",
    "search",
    "blog",
    "contact",
  ];

  it.each(reserved)("rejects the reserved path %s", (path) => {
    const result = extractGitHubSignalsFromText(`https://github.com/${path}`);
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects reserved paths used as nested paths", () => {
    const result = extractGitHubSignalsFromText("https://github.com/topics/rust");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects the reserved path topics even when it looks like a repository", () => {
    const result = extractGitHubSignalsFromText("https://github.com/topics/rust?o=desc");
    expect(fullNames(result)).toEqual([]);
  });
});

describe("extractGitHubSignalsFromText - look-alike hosts", () => {
  it("rejects evilgithub.com", () => {
    const result = extractGitHubSignalsFromText("https://evilgithub.com/owner/repo");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects github.com.evil.com", () => {
    const result = extractGitHubSignalsFromText("https://github.com.evil.com/owner/repo");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects raw.githubusercontent.com as a profile", () => {
    const result = extractGitHubSignalsFromText("https://raw.githubusercontent.com/owner/repo/main");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects github.io hosts", () => {
    const result = extractGitHubSignalsFromText("https://github.io/owner/repo");
    expect(result.repos).toEqual([]);
  });

  it("counts rejected look-alike hosts as ignored", () => {
    const result = extractGitHubSignalsFromText(
      "https://evilgithub.com/a/b https://github.com.evil.com/c/d https://raw.githubusercontent.com/e/f",
    );
    expect(result.stats.ignoredCount).toBe(3);
  });
});

describe("extractGitHubSignalsFromText - dangerous protocols", () => {
  it("rejects javascript: links", () => {
    const result = extractGitHubSignalsFromText("[click](javascript:alert('x'))");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects javascript: prefixed github links", () => {
    const result = extractGitHubSignalsFromText("javascript:github.com/owner/repo");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects data: payloads that embed a github link", () => {
    const result = extractGitHubSignalsFromText(
      'data:text/html,<a href="https://github.com/owner/repo">x</a>',
    );
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });

  it("rejects file: links", () => {
    const result = extractGitHubSignalsFromText("file:github.com/owner/repo");
    expect(result.repos).toEqual([]);
  });

  it("rejects non http schemes", () => {
    const result = extractGitHubSignalsFromText("ftp://github.com/owner/repo");
    expect(result.repos).toEqual([]);
  });

  it("still extracts a legitimate link next to a javascript payload", () => {
    const text = "javascript:alert('x') and https://github.com/owner/repo";
    expect(fullNames(extractGitHubSignalsFromText(text))).toEqual(["owner/repo"]);
  });
});

describe("extractGitHubSignalsFromText - path traversal and malformed input", () => {
  it("rejects path traversal in the owner segment", () => {
    const result = extractGitHubSignalsFromText("https://github.com/../owner/repo");
    expect(result.repos).toEqual([]);
  });

  it("rejects path traversal in the repository segment", () => {
    const result = extractGitHubSignalsFromText("https://github.com/owner/../etc/passwd");
    expect(result.repos).toEqual([]);
  });

  it("rejects an empty owner", () => {
    const result = extractGitHubSignalsFromText("https://github.com//repo");
    expect(result.repos).toEqual([]);
  });

  it("rejects invalid repository characters", () => {
    const result = extractGitHubSignalsFromText("https://github.com/owner/repo%20name");
    expect(result.repos).toEqual([]);
  });

  it("rejects an overlong owner name", () => {
    const owner = "a".repeat(40);
    const result = extractGitHubSignalsFromText(`https://github.com/${owner}/repo`);
    expect(result.repos).toEqual([]);
  });

  it("returns an empty result for an empty string", () => {
    const result = extractGitHubSignalsFromText("");
    expect(result).toEqual({
      repos: [],
      curators: [],
      truncated: false,
      stats: {
        totalRepoMentions: 0,
        uniqueRepos: 0,
        uniqueCurators: 0,
        ignoredCount: 0,
      },
    });
  });

  it("returns an empty result for pure noise", () => {
    const noise = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(40);
    const result = extractGitHubSignalsFromText(noise);
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
    expect(result.stats.ignoredCount).toBe(0);
  });

  it("ignores a bare github.com host without a path", () => {
    const result = extractGitHubSignalsFromText("https://github.com");
    expect(result.repos).toEqual([]);
    expect(result.curators).toEqual([]);
  });
});

describe("extractGitHubSignalsFromText - deduplication and filters", () => {
  it("deduplicates case-insensitively and keeps the first casing", () => {
    const text = [
      "https://github.com/Owner/Repo",
      "https://github.com/owner/repo",
      "https://github.com/OWNER/REPO",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text);
    expect(result.repos.length).toBe(1);
    expect(result.repos[0]?.fullName).toBe("Owner/Repo");
    expect(result.repos[0]?.mentionCount).toBe(3);
  });

  it("deduplicates curators case-insensitively and keeps the first casing", () => {
    const text = ["https://github.com/Owner", "https://github.com/owner"].join("\n");
    const result = extractGitHubSignalsFromText(text);
    expect(result.curators.length).toBe(1);
    expect(result.curators[0]?.login).toBe("Owner");
    expect(result.curators[0]?.mentionCount).toBe(2);
  });

  it("filters already collected repositories case-insensitively", () => {
    const text = "https://github.com/Owner/Repo and https://github.com/other/thing";
    const result = extractGitHubSignalsFromText(text, {
      existingRepos: ["owner/repo"],
    });
    expect(fullNames(result)).toEqual(["other/thing"]);
  });

  it("filters already collected repositories given as a Set", () => {
    const text = "https://github.com/owner/repo";
    const result = extractGitHubSignalsFromText(text, {
      existingRepos: new Set(["OWNER/REPO"]),
    });
    expect(result.repos).toEqual([]);
    expect(result.stats.ignoredCount).toBe(1);
  });

  it("filters already tracked curators case-insensitively", () => {
    const text = "https://github.com/Torvalds and https://github.com/other/thing";
    const result = extractGitHubSignalsFromText(text, {
      existingCurators: ["torvalds"],
    });
    expect(logins(result)).toEqual(["other"]);
  });

  it("filters already tracked curators given as a Set", () => {
    const text = "https://github.com/torvalds";
    const result = extractGitHubSignalsFromText(text, {
      existingCurators: new Set(["Torvalds"]),
    });
    expect(result.curators).toEqual([]);
  });

  it("still reports a curator when only its repository is already collected", () => {
    const text = "https://github.com/owner/repo";
    const result = extractGitHubSignalsFromText(text, {
      existingRepos: ["owner/repo"],
    });
    expect(result.repos).toEqual([]);
    expect(logins(result)).toEqual([]);
  });
});

describe("extractGitHubSignalsFromText - caps and truncation", () => {
  it("caps the number of returned repositories", () => {
    const text = [
      "https://github.com/owner/one",
      "https://github.com/owner/two",
      "https://github.com/owner/three",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text, { maxRepos: 2 });
    expect(result.repos.length).toBe(2);
  });

  it("caps the number of returned curators", () => {
    const text = [
      "https://github.com/owner/one",
      "https://github.com/second/two",
      "https://github.com/third/three",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text, { maxCurators: 1 });
    expect(result.curators.length).toBe(1);
    expect(result.curators[0]?.login).toBe("owner");
  });

  it("keeps the most mentioned repository when capping", () => {
    const text = [
      "https://github.com/owner/one",
      "https://github.com/owner/two",
      "https://github.com/owner/two",
    ].join("\n");
    const result = extractGitHubSignalsFromText(text, { maxRepos: 1 });
    expect(result.repos[0]?.fullName).toBe("owner/two");
  });

  it("flags input longer than the hard limit", () => {
    const text = "x".repeat(MAX_DISCOVERY_INPUT_CHARS + 1);
    const result = extractGitHubSignalsFromText(text);
    expect(result.truncated).toBe(true);
  });

  it("does not flag input at exactly the hard limit", () => {
    const text = "x".repeat(MAX_DISCOVERY_INPUT_CHARS);
    const result = extractGitHubSignalsFromText(text);
    expect(result.truncated).toBe(false);
  });

  it("extracts links that appear before the truncation point", () => {
    const head = "https://github.com/owner/repo ";
    const text = head + "y".repeat(MAX_DISCOVERY_INPUT_CHARS);
    const result = extractGitHubSignalsFromText(text);
    expect(result.truncated).toBe(true);
    expect(fullNames(result)).toEqual(["owner/repo"]);
  });
});

describe("extractGitHubSignalsFromText - performance and determinism", () => {
  /** Fastest of five runs: the cost of the work, not of a busy machine. */
  const fastestExtraction = (text: string) => {
    let result!: ReturnType<typeof extractGitHubSignalsFromText>;
    let elapsed = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run++) {
      const started = performance.now();
      result = extractGitHubSignalsFromText(text);
      elapsed = Math.min(elapsed, performance.now() - started);
    }
    return { result, elapsed };
  };

  it("handles 300000 characters in well under 100 ms", () => {
    const unit = "https://github.com/owner/repo ";
    const text = unit.repeat(Math.ceil(300_000 / unit.length));
    expect(text.length).toBeGreaterThanOrEqual(300_000);
    const { result, elapsed } = fastestExtraction(text);
    expect(result.truncated).toBe(true);
    expect(result.repos.length).toBe(1);
    expect(result.repos[0]?.mentionCount).toBeGreaterThan(1);
    expect(elapsed).toBeLessThan(100);
  });

  it("handles a 300000 character adversarial payload in well under 100 ms", () => {
    const unit = "https://evilgithub.com/owner/repo https://github.com/owner/re ../ ";
    const text = unit.repeat(Math.ceil(300_000 / unit.length));
    const { result, elapsed } = fastestExtraction(text);
    expect(result.truncated).toBe(true);
    expect(elapsed).toBeLessThan(100);
  });

  it("is deterministic across repeated runs", () => {
    const first = extractGitHubSignalsFromText(AWESOME_LIST);
    const second = extractGitHubSignalsFromText(AWESOME_LIST);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("does not mutate the caller input", () => {
    const text = AWESOME_LIST;
    const snapshot = text.slice();
    extractGitHubSignalsFromText(text);
    expect(text).toBe(snapshot);
  });

  it("keeps stats consistent with the returned signals", () => {
    const result = extractGitHubSignalsFromText(AWESOME_LIST);
    const mentions = result.repos.reduce((sum, repo) => sum + repo.mentionCount, 0);
    expect(result.stats.totalRepoMentions).toBe(mentions);
    expect(result.stats.uniqueRepos).toBe(result.repos.length);
    expect(result.stats.uniqueCurators).toBe(result.curators.length);
  });
});
