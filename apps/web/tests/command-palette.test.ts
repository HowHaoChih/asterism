import { describe, expect, it } from "vitest";
import type { Repo, StarEvent } from "@asterism/core";
import {
  PALETTE_LIMITS,
  isPaletteShortcut,
  paletteActions,
  searchCommandPalette,
  viewShortcutAction,
  type PaletteData,
} from "../src/components/CommandPalette";

function repo(fullName: string, extra: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 100,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-06-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...extra,
  };
}

function star(login: string, repoName: string, starredAt: string): StarEvent {
  return { login, repo: repoName, starredAt, starsWhenSeen: null };
}

function data(overrides: Partial<PaletteData> = {}): PaletteData {
  const repos = [
    repo("acme/vector-db", { description: "Embedded search engine", language: "Rust", stars: 50 }),
    repo("acme/super-vector", { stars: 9000 }),
    repo("other/tool", { description: "A vector toolkit", topics: ["cli"], stars: 99999 }),
    repo("other/ignored", { stars: 5 }),
  ];
  return {
    actions: paletteActions("zh-TW"),
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: [
      star("Alice", "acme/vector-db", "2026-06-01T00:00:00Z"),
      star("alice", "acme/vector-db", "2026-06-03T00:00:00Z"),
      star("bob", "acme/vector-db", "2026-06-02T00:00:00Z"),
      star("Me", "acme/vector-db", "2026-06-04T00:00:00Z"),
      star("bob", "other/tool", "2026-01-01T00:00:00Z"),
      star("carol", "other/ignored", "2026-06-05T00:00:00Z"),
    ],
    decisions: {
      "other/ignored": { repo: "other/ignored", decision: "skip", decidedAt: "2026-06-05T00:00:00Z" },
      "acme/vector-db": { repo: "acme/vector-db", decision: "keep", decidedAt: "2026-06-05T00:00:00Z" },
    },
    tastemakers: [
      { login: "Alice", note: "databases", weight: 1 },
      { login: "bob", note: "CLI tooling", weight: 1 },
    ],
    me: "me",
    ...overrides,
  };
}

const names = (query: string, input = data()) =>
  searchCommandPalette(query, input).repos.map((r) => r.repo.fullName);

describe("searchCommandPalette", () => {
  it("lists every action and recently popular, non-skipped repos for an empty query", () => {
    const result = searchCommandPalette("   ", data());
    expect(result.actions).toHaveLength(8);
    expect(result.tastemakers).toEqual([]);
    expect(result.repos.map((r) => r.repo.fullName)).toEqual([
      "acme/vector-db",
      "other/tool",
      "acme/super-vector",
    ]);
  });

  it("puts up to three recently read repos first, once, and only for an empty query", () => {
    const input = data({
      recentRepoKeys: ["other/ignored", "gone/repo", "other/tool", "other/tool", "acme/super-vector", "acme/vector-db"],
    });
    const result = searchCommandPalette("", input);
    expect(result.recent.map((r) => r.repo.fullName)).toEqual([
      "other/ignored",
      "other/tool",
      "acme/super-vector",
    ]);
    expect(result.recent[1].starredBy.map((s) => s.login)).toEqual(["bob"]);
    expect(result.repos.map((r) => r.repo.fullName)).toEqual(["acme/vector-db"]);
    expect(searchCommandPalette("tool", input).recent).toEqual([]);
    expect(searchCommandPalette("", data()).recent).toEqual([]);
  });

  it("ranks name prefixes above word prefixes and description hits, ignoring case", () => {
    expect(names("VECTOR")).toEqual(["acme/vector-db", "acme/super-vector", "other/tool"]);
  });

  it("requires every keyword to match (AND) across different fields", () => {
    expect(names("rust engine")).toEqual(["acme/vector-db"]);
    expect(names("vector cli")).toEqual(["other/tool"]);
    expect(names("vector nothing")).toEqual([]);
  });

  it("finds repos by the tastemaker who starred them and aggregates starredBy", () => {
    expect(names("@carol")).toEqual(["other/ignored"]);
    const [hit] = searchCommandPalette("vector-db", data()).repos;
    // One entry per login (newest star), newest first, without my own star.
    expect(hit.starredBy).toEqual([
      { login: "alice", starredAt: "2026-06-03T00:00:00Z" },
      { login: "bob", starredAt: "2026-06-02T00:00:00Z" },
    ]);
    expect(hit.status).toBe("keep");
    expect(searchCommandPalette("ignored", data()).repos[0].status).toBe("skip");
  });

  it("searches tastemakers by login and note", () => {
    const logins = (q: string) => searchCommandPalette(q, data()).tastemakers.map((t) => t.login);
    expect(logins("@ali")).toEqual(["Alice"]);
    expect(logins("tooling")).toEqual(["bob"]);
  });

  it("matches actions by localized or English label", () => {
    expect(searchCommandPalette("收藏庫", data()).actions.map((a) => a.id)).toEqual(["view:library"]);
    expect(searchCommandPalette("toggle theme", data()).actions.map((a) => a.id)).toEqual(["theme"]);
  });

  it("caps each group", () => {
    const many = Array.from({ length: 20 }, (_, i) => repo(`org/item-${i}`));
    const input = data({
      repos: Object.fromEntries(many.map((r) => [r.fullName, r])),
      tastemakers: many.map((_, i) => ({ login: `item-${i}`, note: "", weight: 1 })),
    });
    const result = searchCommandPalette("item", input);
    expect(result.repos).toHaveLength(PALETTE_LIMITS.repos);
    expect(result.tastemakers).toHaveLength(PALETTE_LIMITS.tastemakers);
  });
});

describe("isPaletteShortcut", () => {
  const key = (extra: object) => ({
    key: "k",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...extra,
  });

  it("uses Cmd on Apple platforms and Ctrl elsewhere", () => {
    expect(isPaletteShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isPaletteShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, key: "K" }), false)).toBe(true);
    expect(isPaletteShortcut(key({ metaKey: true }), false)).toBe(false);
  });

  it("ignores plain K and extra modifiers", () => {
    expect(isPaletteShortcut(key({}), false)).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
  });
});

describe("viewShortcutAction", () => {
  const key = (code: string, extra: object = {}) => ({
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: true,
    shiftKey: false,
    ...extra,
  });

  it("maps Alt+1 to Alt+4 to the views in sidebar order", () => {
    expect(["Digit1", "Digit2", "Digit3", "Digit4"].map((code) => viewShortcutAction(key(code)))).toEqual([
      "view:explore",
      "view:library",
      "view:people",
      "view:settings",
    ]);
  });

  it("ignores other digits, the numpad, plain digits and extra modifiers", () => {
    expect(viewShortcutAction(key("Digit5"))).toBeNull();
    expect(viewShortcutAction(key("Numpad1"))).toBeNull();
    expect(viewShortcutAction(key("Digit1", { altKey: false }))).toBeNull();
    expect(viewShortcutAction(key("Digit1", { ctrlKey: true }))).toBeNull();
  });
});
