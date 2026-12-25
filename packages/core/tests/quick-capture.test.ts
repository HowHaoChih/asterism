import { describe, expect, it } from "vitest";
import {
  parseQuickCaptureText,
  QUICK_CAPTURE_MAX_CHARS,
  QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH,
  QUICK_CAPTURE_MAX_ITEM_TAGS,
  QUICK_CAPTURE_MAX_REPOS,
  QUICK_CAPTURE_MAX_SKIPPED,
  QUICK_CAPTURE_MAX_SNIPPET_LENGTH,
  redactQuickCaptureText,
  type QuickCaptureCandidate,
} from "../src/index.ts";

const names = (text: string) => parseQuickCaptureText(text).candidates.map(({ fullName }) => fullName);
const only = (text: string): QuickCaptureCandidate => {
  const { candidates } = parseQuickCaptureText(text);
  expect(candidates, text).toHaveLength(1);
  return candidates[0]!;
};
const reasons = (text: string) => parseQuickCaptureText(text).skipped.map(({ reason }) => reason);
const lines = (count: number, line: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => line(index)).join("\n");

// Assembled at run time, so that no scanner mistakes this file for a leak.
const TOKEN = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");

describe("the ways to write a repository", () => {
  it.each([
    ["https://github.com/acme/rocket", "link"],
    ["http://www.github.com/acme/rocket/", "link"],
    ["HTTPS://GitHub.com/acme/rocket?tab=readme-ov-file#usage", "link"],
    ["github.com/acme/rocket", "link"],
    ["https://github.com/acme/rocket.git", "link"],
    ["git+https://github.com/acme/rocket.git", "link"],
    ["https://github.com:443/acme/rocket", "link"],
    ["go get github.com/acme/rocket@v1.2.3", "link"],
    ["https://github.com/acme/rocket/tree/main/src", "link"],
    ["https://github.com/acme/rocket/blob/main/README.md#L3", "link"],
    ["<https://github.com/acme/rocket>", "link"],
    ["(https://github.com/acme/rocket).", "link"],
    ["((see https://github.com/acme/rocket))", "link"],
    ["“https://github.com/acme/rocket”!", "link"],
    ["**https://github.com/acme/rocket**", "link"],
    ["_https://github.com/acme/rocket_", "link"],
    ["看看https://github.com/acme/rocket，很棒", "link"],
    ["見 https://github.com/acme/rocket。", "link"],
    ['<a href="https://github.com/acme/rocket">the rocket</a>', "link"],
    ["[Rocket](https://github.com/acme/rocket)", "link"],
    ['[Rocket](https://github.com/acme/rocket "A title")', "link"],
    ["[acme/rocket]: https://github.com/acme/rocket", "name"],
    ["git@github.com:acme/rocket.git", "ssh"],
    ["ssh://git@github.com/acme/rocket.git", "ssh"],
    ["ssh://git@ssh.github.com:443/acme/rocket.git", "ssh"],
    ["acme/rocket", "name"],
    ["acme/rocket.git", "name"],
    ["- acme/rocket", "name"],
    ["• acme/rocket", "name"],
    ["12. acme/rocket", "name"],
    ["2、acme/rocket", "name"],
    ["- [x] acme/rocket", "name"],
    ["> `acme/rocket`", "name"],
    ["$ gh repo clone acme/rocket", "name"],
    ["| acme/rocket | A planner |", "name"],
    ["uses: acme/rocket@v4", "name"],
  ])("reads %s", (text, source) => {
    expect(only(text)).toMatchObject({
      key: "acme/rocket",
      fullName: "acme/rocket",
      owner: "acme",
      repo: "rocket",
      url: "https://github.com/acme/rocket",
      source,
      certain: true,
    });
  });

  it.each([
    ["https://github.com/acme/rocket/issues/12#issuecomment-9", "issue", 12],
    ["https://github.com/acme/rocket/pull/34/files", "pull", 34],
    ["https://github.com/acme/rocket/discussions/56", "discussion", 56],
    ["fixed by acme/rocket#78 yesterday", "issue", 78],
  ])("brings %s back to its repository", (text, kind, number) => {
    expect(only(text)).toMatchObject({ fullName: "acme/rocket", certain: true, reference: { kind, number } });
  });

  it("keeps unusual but valid names", () => {
    expect(names("vercel/next.js\nacme/.github\nacme/snake_\nhttps://github.com/a/b-_.c")).toEqual([
      "vercel/next.js",
      "acme/.github",
      "acme/snake_",
      "a/b-_.c",
    ]);
  });

  it("reads several references of one line, in order", () => {
    expect(names("acme/b, acme/a; https://github.com/acme/c,https://github.com/acme/d")).toEqual([
      "acme/b",
      "acme/a",
      "acme/c",
      "acme/d",
    ]);
  });

  it("survives invisible characters inside a name", () => {
    expect(names("https://github.com/acme/rock\u200bet\n\ufeffacme/bo\u200dat")).toEqual(["acme/rocket", "acme/boat"]);
  });
});

describe("what is no repository", () => {
  it.each([
    ["https://github.com/settings/tokens", "not_repository"],
    ["https://github.com/login/oauth", "not_repository"],
    ["https://github.com/marketplace/actions/checkout", "not_repository"],
    ["https://github.com/orgs/acme/repositories", "not_repository"],
    ["https://github.com/topics/rust", "not_repository"],
    ["https://github.com/sponsors/acme", "not_repository"],
    ["https://github.com/user-attachments/assets/123", "not_repository"],
    ["https://github.com/acme", "not_repository"],
    ["https://github.com/acme/.", "not_repository"],
    ["https://github.com", "not_repository"],
    ["https://gist.github.com/acme/123", "not_repository"],
    ["https://gitlab.com/acme/rocket", "other_host"],
    ["git@gitlab.com:acme/rocket.git", "other_host"],
    ["https://github.com.evil.example/acme/rocket", "other_host"],
    ["https://evilgithub.com/acme/rocket", "other_host"],
    ["https://github.com@evil.example/acme/rocket", "other_host"],
    ["https://evil.example\\@github.com/acme/rocket", "other_host"],
    ["https://evil.example/?next=https://github.com/acme/rocket", "other_host"],
    ["https://gіthub.com/acme/rocket", "other_host"],
    ["https://github.com:8443/acme/rocket", "other_host"],
    ["javascript:open('https://github.com/acme/rocket')", "unsupported_link"],
    ["data:text/html,https://github.com/acme/rocket", "unsupported_link"],
    ["ftp://github.com/acme/rocket", "unsupported_link"],
    ["https://github.com/acme/rосket", "invalid_name"],
    ["https://github.com/-acme/rocket", "invalid_name"],
    ["https://github.com/acme/%2e%2e", "invalid_name"],
    ["https://github.com/acme/%zz", "invalid_name"],
    [`https://github.com/${"a".repeat(40)}/rocket`, "invalid_name"],
    [`https://github.com/acme/${"r".repeat(101)}`, "invalid_name"],
  ])("skips %s and says why", (text, reason) => {
    expect(names(text)).toEqual([]);
    expect(reasons(text)).toEqual([reason]);
  });

  it.each([
    "and/or",
    "24/7 support, 12/25/2026, 1/2",
    "client/server, TCP/IP and CI/CD",
    "src/index.ts",
    "docs/guide.md",
    "Content-Type: image/png",
    "edit packages/core/src/index.ts",
    "./acme/rocket, /acme/rocket, ~/acme/rocket, C:\\acme/rocket",
    "@acme/rocket",
    "my_acme/rocket",
    "аcme/rocket",
    "acme/rосket",
    "no slash here",
    "",
    " \n\t\n",
  ])("finds nothing in %j, without a complaint", (text) => {
    expect(parseQuickCaptureText(text)).toMatchObject({ candidates: [], skipped: [] });
  });

  it("ignores the images of a README, but not their link", () => {
    const { candidates, skipped } = parseQuickCaptureText(
      "[![Build](https://img.example.com/acme/x.svg)](https://github.com/acme/rocket)",
    );
    expect(candidates.map(({ fullName }) => fullName)).toEqual(["acme/rocket"]);
    expect(skipped).toEqual([]);
  });

  it.each([null, undefined, 42, {}, ["acme/rocket"]])("treats %j as empty", (value) => {
    const { candidates, stats, truncated } = parseQuickCaptureText(value as unknown as string);
    expect(candidates).toEqual([]);
    expect(stats).toEqual({ lines: 0, repos: 0, uncertain: 0, repeated: 0, leftOut: 0, skipped: 0, masked: 0 });
    expect(truncated).toBe(false);
  });
});

describe("plain names in a sentence", () => {
  it("are offered as uncertain", () => {
    const { candidates, stats } = parseQuickCaptureText("I tried acme/rocket after lunch\nacme/boat is nice");
    expect(candidates.map(({ fullName, certain }) => [fullName, certain])).toEqual([
      ["acme/rocket", false],
      ["acme/boat", false],
    ]);
    expect(stats.uncertain).toBe(2);
  });

  it("become certain, with the better spelling, once a link confirms them", () => {
    const found = only("I tried acme/rocket after lunch\nhttps://github.com/Acme/Rocket");
    expect(found).toMatchObject({
      fullName: "Acme/Rocket",
      url: "https://github.com/Acme/Rocket",
      certain: true,
      source: "link",
      line: 1,
      mentions: 2,
    });
  });
});

describe("duplicates", () => {
  it("merges every spelling and keeps the first one, its line and the counts", () => {
    const { candidates, stats } = parseQuickCaptureText(
      [
        "Tools",
        "",
        "- Acme/Rocket",
        "- https://github.com/acme/rocket and git@github.com:ACME/rocket.git",
        "- [acme/rocket](https://github.com/acme/rocket) - fast #db",
        "- https://github.com/acme/rocket/issues/3 #DB #cli",
      ].join("\n"),
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      fullName: "Acme/Rocket",
      line: 3,
      mentions: 4,
      snippet: "- Acme/Rocket",
      note: "fast",
      tags: ["db", "cli"],
      reference: { kind: "issue", number: 3 },
    });
    expect(stats).toMatchObject({ lines: 5, repos: 1, repeated: 3 });
  });
});

describe("notes and tags of a list entry", () => {
  it.each([
    ["- [Rocket](https://github.com/acme/rocket) - Fast planner #db #rust", "Fast planner", ["db", "rust"]],
    ["**acme/rocket** – 快速的規劃器 #資料庫", "快速的規劃器", ["資料庫"]],
    ["acme/rocket: nice", "nice", []],
    ["acme/rocket (fast)", "fast", []],
    ["https://github.com/acme/rocket worth a look", "worth a look", []],
    ["| acme/rocket | A planner | Rust |", "A planner | Rust", []],
    ["acme/rocket #db", "", ["db"]],
    ["acme/rocket - see https://example.com/docs#intro", "see https://example.com/docs#intro", []],
    ["acme/rocket - https://github.com/acme/rocket - fast", "fast", []],
    ["acme/rocket - fixes #123", "fixes #123", []],
    ["acme/rocket ---", "", []],
    ["I like https://github.com/acme/rocket a lot", "", []],
    ["acme/rocket - <b>bold</b>", "<b>bold</b>", []],
  ])("reads %s", (text, note, tags) => {
    expect(only(text)).toMatchObject({ note, tags });
  });

  it("leaves a line about two repositories alone", () => {
    for (const { note, tags } of parseQuickCaptureText("acme/a - better than https://github.com/acme/b #db").candidates) {
      expect({ note, tags }).toEqual({ note: "", tags: [] });
    }
  });

  it("bounds the note and the tags", () => {
    const { note, tags } = only(
      `acme/rocket - ${"word ".repeat(400)}${Array.from({ length: 20 }, (_, i) => `#tag${i}`).join(" ")}`,
    );
    expect(note.length).toBeLessThanOrEqual(QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH);
    expect(note.endsWith("…")).toBe(true);
    expect(tags.length).toBeLessThanOrEqual(QUICK_CAPTURE_MAX_ITEM_TAGS);
    expect(only(`acme/rocket ${Array.from({ length: 20 }, (_, i) => `#tag${i}`).join(" ")}`).tags).toHaveLength(
      QUICK_CAPTURE_MAX_ITEM_TAGS,
    );
  });
});

describe("snippets and masking", () => {
  it("keeps the name in view when the line is long", () => {
    const { snippet } = only(`${"before 🚀 ".repeat(60)}https://github.com/acme/rocket${" after".repeat(60)}`);
    expect(snippet).toContain("acme/rocket");
    expect(snippet.length).toBeLessThanOrEqual(QUICK_CAPTURE_MAX_SNIPPET_LENGTH);
    expect(snippet).toMatch(/^….*…$/);
    // No half of an emoji.
    expect(snippet).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });

  it("masks tokens, logins in links and labelled passwords wherever text comes back", () => {
    const text = [
      `https://me:${TOKEN}@github.com/acme/rocket`,
      `acme/boat - key ${TOKEN}`,
      "acme/plane - password: hunter2hunter",
      `https://example.com/?key=${TOKEN}`,
      `${"x ".repeat(2_000)}https://github.com/acme/train ${"y".repeat(1_100)}${TOKEN}`,
    ].join("\n");
    const result = parseQuickCaptureText(text);
    expect(result.candidates.map(({ fullName }) => fullName)).toEqual([
      "acme/rocket",
      "acme/boat",
      "acme/plane",
      "acme/train",
    ]);
    const shown = JSON.stringify(result);
    expect(shown).not.toContain(TOKEN.slice(0, 12));
    expect(shown).not.toContain("hunter2");
    expect(result.candidates[1]!.note).toBe("key [redacted-secret]");
    expect(result.stats.masked).toBe(4);
    expect(redactQuickCaptureText(text)).not.toContain(TOKEN);
  });

  it("leaves ordinary text alone", () => {
    const text = "Tokenizers: https://github.com/huggingface/tokenizers, git@github.com:a/b.git, ssh://git@github.com/a/b";
    expect(redactQuickCaptureText(text)).toBe(text);
  });

  it("reads nothing inside a private key and keeps the line numbers", () => {
    const key = ["-----BEGIN RSA PRIVATE ", "KEY-----"].join("");
    const text = `${key}\nabc/def\nghi/jkl\n${key.replace("BEGIN", "END")}\nacme/rocket`;
    expect(only(text)).toMatchObject({ fullName: "acme/rocket", line: 5 });
  });
});

describe("limits", () => {
  it("returns the first repositories and counts the others once", () => {
    const text = lines(QUICK_CAPTURE_MAX_REPOS + 20, (i) => `acme/r${i}`);
    const { candidates, stats } = parseQuickCaptureText(`${text}\nacme/r0\nacme/r${QUICK_CAPTURE_MAX_REPOS}`);
    expect(candidates).toHaveLength(QUICK_CAPTURE_MAX_REPOS);
    expect(candidates[0]).toMatchObject({ fullName: "acme/r0", mentions: 2 });
    expect(stats).toMatchObject({ repos: QUICK_CAPTURE_MAX_REPOS, leftOut: 20, repeated: 1 });
    expect(parseQuickCaptureText(text, { maxRepos: 3 }).candidates).toHaveLength(3);
    for (const maxRepos of [0, -1, Number.NaN]) {
      expect(parseQuickCaptureText(text, { maxRepos }).candidates).toHaveLength(QUICK_CAPTURE_MAX_REPOS);
    }
  });

  it("lists the first skipped links and counts all", () => {
    const { skipped, stats } = parseQuickCaptureText(lines(80, (i) => `https://example.com/${i}`));
    expect(skipped).toHaveLength(QUICK_CAPTURE_MAX_SKIPPED);
    expect(skipped[49]).toEqual({ line: 50, text: "https://example.com/49", reason: "other_host" });
    expect(stats.skipped).toBe(80);
  });

  it("never captures a name that the length limit cut in half", () => {
    const head = "https://github.com/acme/first\n";
    const last = "https://github.com/acme/rocket";
    const text = head + "x".repeat(QUICK_CAPTURE_MAX_CHARS - head.length - last.length + 2) + "\n" + last;
    const result = parseQuickCaptureText(text);
    expect(result.truncated).toBe(true);
    expect(result.candidates.map(({ fullName }) => fullName)).toEqual(["acme/first"]);
    const oneLine = parseQuickCaptureText(`${"acme/rocket ".repeat(QUICK_CAPTURE_MAX_CHARS / 12)}acme/rocketeer`);
    expect(oneLine.candidates.map(({ fullName }) => fullName)).toEqual(["acme/rocket"]);
  });

  it("is deterministic", () => {
    const text = lines(200, (i) => `- [R](https://github.com/acme/r${i % 90}) - note ${i} #t${i % 7}`);
    expect(parseQuickCaptureText(text)).toEqual(parseQuickCaptureText(text));
  });
});

describe("speed", () => {
  /** The best of a few runs: another process can slow one down, but none can speed one up. */
  const fastest = (text: string, maxRepos?: number) => {
    let best = Infinity;
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      parseQuickCaptureText(text, { maxRepos });
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };

  it("reads 5,000 lines within 250 ms", () => {
    const text = lines(5_000, (i) =>
      [
        `- [Repo ${i}](https://github.com/acme/r${i}) - fast planner #db`,
        `acme/n${i}`,
        `看看 https://github.com/acme/c${i}，很棒！`,
        `I like acme/p${i} and/or https://example.com/${i}`,
      ][i % 4]!,
    );
    expect(parseQuickCaptureText(text, { maxRepos: 5_000 }).candidates).toHaveLength(5_000);
    expect(fastest(text)).toBeLessThan(250);
    // Without the limit that the app has, ten times as many results are built.
    expect(fastest(text, 5_000)).toBeLessThan(1_000);
  });

  // Quadratic work would take minutes here, so the bound can be generous.
  it.each([
    ["names on one line", "acme/x ".repeat(70_000)],
    ["links on one line", "https://github.com/a/b ".repeat(21_000)],
    ["link ends without a start", "](https://github.com/a/b)".repeat(19_000)],
    ["slashes", "a/".repeat(249_000)],
    ["dots", `${"a.".repeat(249_000)}/x`],
    ["at signs", `${"a@".repeat(249_000)}/x`],
    ["brackets", `${"[".repeat(400_000)}](https://github.com/a/b)`],
    ["punctuation", `https://github.com/a/${"!".repeat(400_000)}x`],
    ["hash signs", `- acme/x ${"#a-".repeat(160_000)}`],
    ["labels", `- acme/x ${"password=".repeat(55_000)}`],
    ["spaces", `acme/x ${" ".repeat(480_000)}x`],
  ])("stays linear on a huge run of %s", (_, text) => {
    const start = performance.now();
    parseQuickCaptureText(text);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
