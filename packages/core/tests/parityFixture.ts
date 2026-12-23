import type { Repo, StarEvent, TasteMemory, Tastemaker } from "../src/types.ts";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LANGS = ["TypeScript", "Rust", "Python", "Go", "C++", "Lua", ""];
const TOPICS = [
  "ai-agents",
  "mcp",
  "cli",
  "pdf",
  "self-hosted",
  "devtools",
  "wasm",
  "voice",
  "editor",
  "graphics",
  "database",
  "webgpu",
  "docker",
  "threejs",
  "awesome-list",
  "dotfiles",
];
const WORDS = [
  "agent",
  "debugger",
  "viewer",
  "compiler",
  "renderer",
  "server",
  "client",
  "workflow",
  "testing",
  "voice",
  "editor",
  "audio",
  "video",
  "cache",
  "index",
  "wrapper",
  "crypto",
  "boilerplate",
  "kernel",
  "recipes",
  "self-hosted",
  "mcp-server",
];

function pick<T>(rnd: () => number, list: readonly T[]): T {
  return list[Math.floor(rnd() * list.length)];
}

function randomRepo(rnd: () => number, fullName: string, idx: number): Repo {
  const topicCount = Math.floor(rnd() * 4);
  const topics = new Set<string>();
  for (let i = 0; i < topicCount; i++) topics.add(pick(rnd, TOPICS));
  const wordCount = 2 + Math.floor(rnd() * 5);
  const desc: string[] = [];
  for (let i = 0; i < wordCount; i++) desc.push(pick(rnd, WORDS));
  const archived = rnd() < 0.04;
  return {
    fullName,
    description: `${desc.join(" ")} ${idx}`,
    language: pick(rnd, LANGS),
    stars: 10 + Math.floor(rnd() * 5000),
    topics: [...topics],
    createdAt: `202${Math.floor(rnd() * 6)}-01-15T00:00:00Z`,
    pushedAt: `2026-${String(1 + Math.floor(rnd() * 12)).padStart(2, "0")}-10T00:00:00Z`,
    archived,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

export interface TasteDiffFixture {
  events: StarEvent[];
  me: string;
  tastemakers: Tastemaker[];
  repos: Record<string, Repo>;
  tasteMemory: TasteMemory;
  keptRepos: Set<string>;
  now: Date;
}

/** Deterministic synthetic dataset shared by the parity test and the benchmark. */
export function buildTasteDiffFixture(): TasteDiffFixture {
  const rnd = mulberry32(20261222);
  const repos: Record<string, Repo> = {};
  const repoNames: string[] = [];
  for (let i = 0; i < 120; i++) {
    const owner = `org${i % 23}`;
    const fullName = `${owner}/repo-${i}`;
    repos[fullName] = randomRepo(rnd, fullName, i);
    repoNames.push(fullName);
  }
  // A few explicit edge-case repos in the catalog.
  repos["sindresorhus/awesome"] = {
    fullName: "sindresorhus/awesome",
    description: "A curated list of awesome things",
    language: "Markdown",
    stars: 300000,
    topics: ["awesome", "awesome-list"],
    createdAt: "2014-07-11T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: "https://github.com/sindresorhus/awesome",
  };
  const tastemakers: Tastemaker[] = [];
  for (let i = 0; i < 40; i++) {
    tastemakers.push({ login: `tm${i}`, note: "", weight: 0.75 + (i % 4) * 0.25 });
  }
  const keys = Object.keys(repos);
  const base = Date.parse("2026-12-20T00:00:00Z");
  const events: StarEvent[] = [];
  for (let i = 0; i < 600; i++) {
    events.push({
      login: tastemakers[i % tastemakers.length].login,
      repo: keys[Math.floor(rnd() * keys.length)],
      starredAt: new Date(base - Math.floor(rnd() * 90 * 86_400_000)).toISOString(),
      starsWhenSeen: 10 + Math.floor(rnd() * 4000),
    });
  }
  for (let i = 0; i < 40; i++) {
    events.push({
      login: "me",
      repo: keys[Math.floor(rnd() * keys.length)],
      starredAt: new Date(base - Math.floor(rnd() * 90 * 86_400_000)).toISOString(),
      starsWhenSeen: 10 + Math.floor(rnd() * 4000),
    });
  }

  const tasteMemory: TasteMemory = {
    summary: "",
    updatedAt: "2026-12-15T00:00:00Z",
    source: "manual",
    preferences: [
      {
        id: "p-cli",
        label: "CLI 工具",
        kind: "prefer",
        keywords: ["cli", "agent"],
        enabled: true,
        origin: "manual",
      },
      {
        id: "p-wrapper",
        label: "套殼",
        kind: "avoid",
        keywords: ["wrapper"],
        enabled: true,
        origin: "manual",
      },
      {
        id: "p-disabled",
        label: "停用規則",
        kind: "prefer",
        keywords: ["crypto"],
        enabled: false,
        origin: "manual",
      },
    ],
  };

  const keptRepos = new Set<string>([keys[2], keys[7], keys[11]]);
  return {
    events,
    me: "me",
    tastemakers,
    repos,
    tasteMemory,
    keptRepos,
    now: new Date("2026-12-20T00:00:00Z"),
  };
}
