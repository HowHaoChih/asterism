/**
 * Contribution blueprint: a first-contribution plan for one repository, from metadata only.
 *
 * - Pure and deterministic: the reference time is an input and nothing is mutated or requested.
 *   Only an unusable reference time falls back to the clock.
 * - The score is a heuristic over public figures. What GitHub has not reported yet counts about
 *   half and says so, so missing data is never presented as a fault of the project.
 * - Links are built from a validated `owner/name`, never copied from the record. The project
 *   website is the one exception and has to be a public https address.
 * - Nothing here claims that a guide, a label or a command exists. The texts say "check".
 */

import {
  escapeAwesomeInline,
  publicLine,
  redactForPublic,
  shortenPublicLine,
} from "./awesomeExport.ts";
import { parseCurationHabitTimestamp } from "./curationHabitGoals.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { assessLicense } from "./licenseAdvisor.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** What is known about a repository; `Repo` satisfies it. Absent is not the same as "none". */
export interface ContributionBlueprintInput {
  /** `owner/name`. */
  fullName: string;
  description?: string | null;
  language?: string | null;
  topics?: readonly string[] | null;
  /** SPDX id. `null`, or absent next to a known homepage: GitHub recognizes none. */
  license?: string | null;
  stars?: number | null;
  forks?: number | null;
  /** Issues and pull requests together, the way GitHub counts them. */
  openIssues?: number | null;
  archived?: boolean | null;
  pushedAt?: string | null;
  defaultBranch?: string | null;
  /** An empty string means that the owner set none. */
  homepage?: string | null;
  isFork?: boolean | null;
  parentFullName?: string | null;
}

/** `closed`: archived, so GitHub accepts no contribution at all. */
export type ContributionBlueprintLevel = "ready" | "promising" | "difficult" | "closed";

/** The most points each factor can give. They add up to 100. */
export const CONTRIBUTION_BLUEPRINT_WEIGHTS = {
  activity: 30,
  license: 25,
  issues: 20,
  community: 15,
  introduction: 10,
} as const;
export type ContributionBlueprintFactorId = keyof typeof CONTRIBUTION_BLUEPRINT_WEIGHTS;

export type ContributionBlueprintFactorCode =
  | "active"
  | "slowing"
  | "inactive"
  | "activity-unknown"
  | "license-open"
  | "license-restricted"
  | "license-missing"
  | "license-unknown"
  | "issues-none"
  | "issues-few"
  | "issues-some"
  | "issues-many"
  | "issues-unknown"
  | "forks"
  | "forks-none"
  | "forks-unknown"
  | "introduction-clear"
  | "introduction-partial"
  | "introduction-missing";

export interface ContributionBlueprintFactor {
  id: ContributionBlueprintFactorId;
  points: number;
  max: number;
  code: ContributionBlueprintFactorCode;
  /** Days, a count or an SPDX id, depending on the code. */
  value: number | string | null;
}

export type ContributionBlueprintWarningCode =
  | "archived"
  | "inactive"
  | "activity-unknown"
  | "license-missing"
  | "license-restricted"
  | "license-unknown"
  | "fork";

export interface ContributionBlueprintWarning {
  code: ContributionBlueprintWarningCode;
  /** Days for `inactive`, the SPDX id for `license-restricted`. */
  value: number | string | null;
}

export const CONTRIBUTION_BLUEPRINT_STEPS = [
  "readme",
  "guidelines",
  "issue",
  "reproduce",
  "discuss",
  "pull-request",
] as const;
export type ContributionBlueprintStep = (typeof CONTRIBUTION_BLUEPRINT_STEPS)[number];

export type ContributionBlueprintLinkId =
  | "repository"
  | "homepage"
  | "contributing"
  | "community"
  | "good-first-issues"
  | "help-wanted"
  | "issues"
  | "discussions"
  | "fork"
  | "forks"
  | "upstream";

export interface ContributionBlueprintLink {
  id: ContributionBlueprintLinkId;
  url: string;
  /** The step it helps with; null when it belongs to the project as a whole. */
  step: ContributionBlueprintStep | null;
}

export type ContributionBlueprintIdea =
  | "curated-entry"
  | "translation"
  | "security"
  | "interface"
  | "machine-learning"
  | "agents"
  | "containers"
  | "mobile"
  | "command-line"
  | "typescript"
  | "javascript"
  | "python"
  | "rust"
  | "go"
  | "native"
  | "shell"
  | "php"
  | "api-docs"
  | "setup-docs"
  | "regression-test";

export interface ContributionBlueprint {
  fullName: string;
  /** As the owner wrote it; `formatContributionBlueprint` cleans it before it is shared. */
  description: string;
  /** 0-100: the sum of the factors, or 0 when archived. */
  score: number;
  level: ContributionBlueprintLevel;
  /** Empty when archived, like the steps, commands and ideas. */
  factors: ContributionBlueprintFactor[];
  /** Most serious first. */
  warnings: ContributionBlueprintWarning[];
  steps: ContributionBlueprintStep[];
  links: ContributionBlueprintLink[];
  /** The usual commands of the language, to try the project locally. */
  commands: string[];
  ideas: ContributionBlueprintIdea[];
}

export interface ContributionBlueprintOptions {
  /** The reference time; an unusable value falls back to the clock. */
  now?: Date | string | number | null;
}

/* ------------------------------------------------------------------ *
 * Reading the record
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
/** Days without a push after which a project counts as inactive. */
export const CONTRIBUTION_BLUEPRINT_INACTIVE_DAYS = 365;
const MAX_DESCRIPTION = 240;
const MAX_URL = 500;
const MAX_TOPICS = 50;

/** Owners may hold "_" (managed accounts). `.` and `..` would change the path of the link. */
const FULL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const BRANCH_RE = /^(?![-/])(?!.*(?:\.\.|\/\/))[A-Za-z0-9._/-]{1,100}(?<![/.])$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const repoName = (value: unknown): string => {
  const name = text(value);
  return FULL_NAME_RE.test(name) ? name : "";
};

const countOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;

function resolveNow(value: ContributionBlueprintOptions["now"]): number {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? parseCurationHabitTimestamp(value)
        : value;
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : Date.now();
}

/** Whole days since the last push. A device clock may be a day behind GitHub, not more. */
function daysSince(value: unknown, now: number): number | null {
  const ms = parseCurationHabitTimestamp(value);
  if (ms === null || ms > now + DAY_MS) return null;
  return Math.max(0, Math.floor((now - ms) / DAY_MS));
}

/** The project website when it is a public https address, else null. */
function websiteOf(value: unknown, fullName: string): string | null {
  const raw = text(value);
  if (!raw || raw.length > MAX_URL || !/^https:\/\//i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/\.$/, "");
  // A public name ends in a letter-only or punycode label, which also rules out IP addresses.
  if (url.username || url.password || !/\.(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host)) return null;
  if (/\.(?:local|localhost|internal|lan|home|test|invalid)$/.test(host)) return null;
  // Many projects enter their own GitHub page, which is linked already.
  const self = `/${fullName}`.toLowerCase();
  if (host === "github.com" && url.pathname.replace(/\/+$/, "").toLowerCase() === self) return null;
  return url.href;
}

/* ------------------------------------------------------------------ *
 * Score
 * ------------------------------------------------------------------ */

/** `ready` also takes a plan without warnings: something to check first is never a plain yes. */
const READY_SCORE = 75;
const PROMISING_SCORE = 50;

type Rating = [
  points: number,
  code: ContributionBlueprintFactorCode,
  value?: ContributionBlueprintFactor["value"],
];

function rateActivity(days: number | null): Rating {
  if (days === null) return [12, "activity-unknown"];
  if (days <= 30) return [30, "active", days];
  if (days <= 90) return [25, "active", days];
  if (days <= 180) return [17, "slowing", days];
  if (days <= CONTRIBUTION_BLUEPRINT_INACTIVE_DAYS) return [9, "slowing", days];
  return [0, "inactive", days];
}

function rateLicense(record: Partial<ContributionBlueprintInput>): Rating {
  const { tier, normalizedSpdx } = assessLicense(text(record.license));
  if (tier === "source_available") return [10, "license-restricted", normalizedSpdx];
  if (tier !== "unknown") return [25, "license-open", normalizedSpdx];
  // GitHub reports the license together with the homepage, so without either it was never asked.
  const reported = text(record.license) || record.license === null || typeof record.homepage === "string";
  return reported ? [0, "license-missing"] : [12, "license-unknown"];
}

function rateIssues(count: number | null): Rating {
  if (count === null) return [10, "issues-unknown"];
  if (count === 0) return [4, "issues-none"];
  if (count < 10) return [12, "issues-few", count];
  if (count <= 1000) return [20, "issues-some", count];
  return [14, "issues-many", count];
}

function rateCommunity(count: number | null): Rating {
  if (count === null) return [7, "forks-unknown"];
  if (count === 0) return [2, "forks-none"];
  return [count >= 25 ? 15 : count >= 5 ? 11 : 6, "forks", count];
}

function rateIntroduction(description: string, topics: number, language: string): Rating {
  const points = (description ? 5 : 0) + (topics > 0 ? 3 : 0) + (language ? 2 : 0);
  const code = points === 10 ? "clear" : points > 0 ? "partial" : "missing";
  return [points, `introduction-${code}`];
}

/* ------------------------------------------------------------------ *
 * First tasks and commands
 * ------------------------------------------------------------------ */

const MAX_TOPIC_IDEAS = 2;
const MAX_IDEAS = 4;

/** The most specific kind of project first. */
const TOPIC_IDEAS: ReadonlyArray<readonly [ContributionBlueprintIdea, string]> = [
  ["curated-entry", "awesome awesome-list awesome-lists curated-list lists"],
  ["translation", "i18n l10n internationalization localization translation translations"],
  [
    "security",
    "security cybersecurity infosec cryptography encryption penetration-testing pentesting hacking privacy",
  ],
  [
    "agents",
    "ai-agent ai-agents agent agents agentic-ai agent-skills mcp mcp-server llm llms rag chatgpt claude-code codex",
  ],
  [
    "machine-learning",
    "machine-learning deep-learning pytorch tensorflow torch neural-network computer-vision nlp data-science jupyter-notebook generative-ai",
  ],
  ["mobile", "android ios swiftui flutter react-native jetpack-compose mobile"],
  [
    "interface",
    "react vue svelte angular nextjs tailwindcss css ui ux frontend design-system components component-library web-components accessibility",
  ],
  ["containers", "docker kubernetes k8s helm docker-compose terraform ansible devops self-hosted homelab"],
  ["command-line", "cli command-line command-line-tool terminal tui shell zsh"],
];
const IDEA_BY_TOPIC: ReadonlyMap<string, ContributionBlueprintIdea> = new Map(
  TOPIC_IDEAS.flatMap(([idea, topics]) => topics.split(" ").map((topic) => [topic, idea] as const)),
);

const NODE_COMMANDS = ["npm install", "npm test"];
/** Languages without one usual tool, such as C++ or Java, only get an idea. */
const LANGUAGES: ReadonlyMap<
  string,
  { idea: ContributionBlueprintIdea; commands?: readonly string[] }
> = new Map([
  ["typescript", { idea: "typescript", commands: NODE_COMMANDS }],
  ["javascript", { idea: "javascript", commands: NODE_COMMANDS }],
  ["coffeescript", { idea: "regression-test", commands: NODE_COMMANDS }],
  ["vue", { idea: "interface", commands: NODE_COMMANDS }],
  ["svelte", { idea: "interface", commands: NODE_COMMANDS }],
  ["astro", { idea: "interface", commands: NODE_COMMANDS }],
  ["css", { idea: "interface" }],
  ["scss", { idea: "interface" }],
  ["sass", { idea: "interface" }],
  ["less", { idea: "interface" }],
  ["html", { idea: "interface" }],
  ["python", { idea: "python", commands: ["python -m pip install -e .", "python -m pytest"] }],
  ["jupyter notebook", { idea: "machine-learning" }],
  ["rust", { idea: "rust", commands: ["cargo build", "cargo test"] }],
  ["go", { idea: "go", commands: ["go build ./...", "go test ./..."] }],
  ["c", { idea: "native" }],
  ["c++", { idea: "native" }],
  ["objective-c", { idea: "native" }],
  ["zig", { idea: "native", commands: ["zig build", "zig build test"] }],
  ["shell", { idea: "shell" }],
  ["php", { idea: "php", commands: ["composer install"] }],
  ["c#", { idea: "api-docs", commands: ["dotnet build", "dotnet test"] }],
  ["swift", { idea: "api-docs", commands: ["swift build", "swift test"] }],
  ["ruby", { idea: "api-docs", commands: ["bundle install", "bundle exec rake"] }],
  ["elixir", { idea: "api-docs", commands: ["mix deps.get", "mix test"] }],
  ["dart", { idea: "api-docs", commands: ["dart pub get", "dart test"] }],
  ["java", { idea: "api-docs" }],
  ["kotlin", { idea: "api-docs" }],
  ["scala", { idea: "api-docs" }],
]);

/* ------------------------------------------------------------------ *
 * One repository
 * ------------------------------------------------------------------ */

const issues = (query: string) => `/issues?q=${encodeURIComponent(`is:issue is:open${query}`)}`;
const OPEN_ISSUES = issues("");
const GOOD_FIRST_ISSUES = issues(' label:"good first issue"');
const HELP_WANTED = issues(' label:"help wanted"');

function linksOf(
  record: Partial<ContributionBlueprintInput>,
  fullName: string,
  archived: boolean,
): ContributionBlueprintLink[] {
  const base = `https://github.com/${fullName}`;
  const branch = text(record.defaultBranch);
  // GitHub resolves HEAD to the default branch.
  const ref = BRANCH_RE.test(branch) ? branch : "HEAD";
  const website = websiteOf(record.homepage, fullName);
  const parent = record.isFork === true ? repoName(record.parentFullName) : "";
  const upstream: ContributionBlueprintLink[] =
    parent && parent.toLowerCase() !== fullName.toLowerCase()
      ? [{ id: "upstream", url: `https://github.com/${parent}`, step: null }]
      : [];
  if (archived) {
    return [
      { id: "repository", url: base, step: null },
      { id: "forks", url: `${base}/forks`, step: null },
      ...upstream,
    ];
  }
  return [
    ...upstream,
    { id: "repository", url: base, step: "readme" },
    ...(website ? [{ id: "homepage", url: website, step: "readme" } as const] : []),
    { id: "contributing", url: `${base}/blob/${ref}/CONTRIBUTING.md`, step: "guidelines" },
    // Lists the guides a project has, wherever it keeps them.
    { id: "community", url: `${base}/community`, step: "guidelines" },
    { id: "good-first-issues", url: base + GOOD_FIRST_ISSUES, step: "issue" },
    { id: "help-wanted", url: base + HELP_WANTED, step: "issue" },
    { id: "issues", url: base + OPEN_ISSUES, step: "discuss" },
    { id: "discussions", url: `${base}/discussions`, step: "discuss" },
    { id: "fork", url: `${base}/fork`, step: "pull-request" },
  ];
}

function build(value: unknown, now: number): ContributionBlueprint | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<ContributionBlueprintInput>;
  const fullName = repoName(record.fullName);
  if (!fullName) return null;

  const description = text(record.description);
  const archived = record.archived === true;
  const links = linksOf(record, fullName, archived);
  const forkWarning: ContributionBlueprintWarning[] =
    record.isFork === true ? [{ code: "fork", value: null }] : [];
  if (archived) {
    return {
      fullName,
      description,
      score: 0,
      level: "closed",
      factors: [],
      warnings: [{ code: "archived", value: null }, ...forkWarning],
      steps: [],
      links,
      commands: [],
      ideas: [],
    };
  }

  const topics = (Array.isArray(record.topics) ? record.topics.slice(0, MAX_TOPICS) : [])
    .map((topic) => text(topic).toLowerCase())
    .filter(Boolean);
  const language = text(record.language).toLowerCase();

  const ratings: Record<ContributionBlueprintFactorId, Rating> = {
    activity: rateActivity(daysSince(record.pushedAt, now)),
    license: rateLicense(record),
    issues: rateIssues(countOf(record.openIssues)),
    community: rateCommunity(countOf(record.forks)),
    introduction: rateIntroduction(description, topics.length, language),
  };
  const factors = (Object.keys(ratings) as ContributionBlueprintFactorId[]).map((id) => {
    const [points, code, detail = null] = ratings[id];
    return { id, points, max: CONTRIBUTION_BLUEPRINT_WEIGHTS[id], code, value: detail };
  });
  const score = factors.reduce((sum, { points }) => sum + points, 0);

  const warnings: ContributionBlueprintWarning[] = [];
  const [, activity, days = null] = ratings.activity;
  const [, license, spdx = null] = ratings.license;
  if (license === "license-missing" || license === "license-restricted") {
    warnings.push({ code: license, value: spdx });
  }
  if (activity === "inactive") warnings.push({ code: activity, value: days });
  warnings.push(...forkWarning);
  if (license === "license-unknown") warnings.push({ code: license, value: null });
  if (activity === "activity-unknown") warnings.push({ code: activity, value: null });

  const name = fullName.slice(fullName.indexOf("/") + 1);
  const matched = new Set(topics.map((topic) => IDEA_BY_TOPIC.get(topic)));
  const curated = matched.has("curated-entry") || /^awesome(?![a-z0-9])/i.test(name);
  if (curated) matched.add("curated-entry");
  const tool = curated ? undefined : LANGUAGES.get(language);
  const ideas = new Set<ContributionBlueprintIdea>(
    TOPIC_IDEAS.map(([idea]) => idea)
      .filter((idea) => matched.has(idea))
      .slice(0, MAX_TOPIC_IDEAS),
  );
  if (tool) ideas.add(tool.idea);
  ideas.add("setup-docs");
  if (!curated) ideas.add("regression-test");

  return {
    fullName,
    description,
    score,
    level:
      score >= READY_SCORE && warnings.length === 0
        ? "ready"
        : score >= PROMISING_SCORE
          ? "promising"
          : "difficult",
    factors,
    warnings,
    steps: [...CONTRIBUTION_BLUEPRINT_STEPS],
    links,
    commands: [
      `git clone https://github.com/${fullName}.git`,
      // A name may start with "-", which `cd` would read as an option.
      `cd ${name.startsWith("-") ? "./" : ""}${name}`,
      ...(tool?.commands ?? []),
    ],
    ideas: [...ideas].slice(0, MAX_IDEAS),
  };
}

/** The plan for one repository, or null when the record has no usable `owner/name`. */
export function buildContributionBlueprint(
  repo: ContributionBlueprintInput | null | undefined,
  options: ContributionBlueprintOptions = {},
): ContributionBlueprint | null {
  return build(repo, resolveNow(options.now));
}

/** Known steps only, each once, in the order of the checklist. For progress read from storage. */
export function normalizeContributionSteps(value: unknown): ContributionBlueprintStep[] {
  return Array.isArray(value) ? CONTRIBUTION_BLUEPRINT_STEPS.filter((step) => value.includes(step)) : [];
}

/* ------------------------------------------------------------------ *
 * Many repositories
 * ------------------------------------------------------------------ */

export interface ContributionBlueprintBatch {
  /** One plan per repository, the easiest start first. */
  items: ContributionBlueprint[];
  skipped: { invalid: number; duplicate: number };
}

// Code units rather than localeCompare, which depends on the machine.
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Plans for many repositories. Of several records of one repository the one with the highest
 * score counts, so the order of the input does not matter.
 */
export function buildContributionBlueprints(
  repos: readonly (ContributionBlueprintInput | null | undefined)[] | null | undefined,
  options: ContributionBlueprintOptions = {},
): ContributionBlueprintBatch {
  const now = resolveNow(options.now);
  const skipped = { invalid: 0, duplicate: 0 };
  const sorted: Array<{ key: string; blueprint: ContributionBlueprint }> = [];
  for (const repo of Array.isArray(repos) ? repos : []) {
    const blueprint = build(repo, now);
    if (blueprint) sorted.push({ key: blueprint.fullName.toLowerCase(), blueprint });
    else skipped.invalid += 1;
  }
  sorted.sort(
    (a, b) =>
      b.blueprint.score - a.blueprint.score ||
      compareText(a.key, b.key) ||
      compareText(JSON.stringify(a.blueprint), JSON.stringify(b.blueprint)),
  );
  const seen = new Set<string>();
  const items: ContributionBlueprint[] = [];
  for (const { key, blueprint } of sorted) {
    if (seen.has(key)) {
      skipped.duplicate += 1;
      continue;
    }
    seen.add(key);
    items.push(blueprint);
  }
  return { items, skipped };
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

export interface ContributionBlueprintCopy {
  title: string;
  readiness: (score: number) => string;
  /** What to make of the score; `closed` stands on its own. */
  levels: Record<ContributionBlueprintLevel, string>;
  headings: Record<"warnings" | "factors" | "steps" | "ideas" | "commands" | "links", string>;
  factors: Record<ContributionBlueprintFactorId, string>;
  /** The fact behind the points; takes the formatted value of the factor. */
  factorDetails: Record<ContributionBlueprintFactorCode, (value: string) => string>;
  warnings: Record<ContributionBlueprintWarningCode, (value: string) => string>;
  steps: Record<ContributionBlueprintStep, { title: string; detail: string }>;
  links: Record<ContributionBlueprintLinkId, string>;
  ideas: Record<ContributionBlueprintIdea, string>;
  /** What the score is and is not. */
  note: string;
}

const COPY: Record<SupportedLocale, ContributionBlueprintCopy> = {
  "zh-TW": {
    title: "貢獻藍圖",
    readiness: (score) => `準備度 ${score} / 100`,
    levels: {
      ready: "適合開始貢獻",
      promising: "值得一試，先確認幾件事",
      difficult: "門檻較高，先問再動手",
      closed: "已封存，不接受貢獻",
    },
    headings: {
      warnings: "開始之前",
      factors: "評分依據",
      steps: "第一次貢獻的步驟",
      ideas: "適合的第一個任務",
      commands: "常用指令",
      links: "連結",
    },
    factors: {
      activity: "活躍度",
      license: "授權",
      issues: "可做的事",
      community: "社群參與",
      introduction: "專案介紹",
    },
    factorDetails: {
      active: (n) => (n === "0" ? "今天有推送。" : `${n} 天前有推送。`),
      slowing: (n) => `上次推送是 ${n} 天前，回覆可能較慢。`,
      inactive: (n) => `已經 ${n} 天沒有推送。`,
      "activity-unknown": () => "還不知道上次推送的時間。",
      "license-open": (id) => `採用 ${id} 授權。`,
      "license-restricted": (id) => `${id} 公開原始碼，但不是開源授權。`,
      "license-missing": () => "沒有可辨識的授權。",
      "license-unknown": () => "尚未取得授權資料。",
      "issues-none": () => "沒有開放的議題或 PR。",
      "issues-few": (n) => `有 ${n} 個開放的議題與 PR，選擇不多。`,
      "issues-some": (n) => `有 ${n} 個開放的議題與 PR。`,
      "issues-many": (n) => `有 ${n} 個開放的議題與 PR，要花時間篩選。`,
      "issues-unknown": () => "尚未取得議題數。",
      forks: (n) => `有 ${n} 個 Fork。`,
      "forks-none": () => "還沒有人 Fork。",
      "forks-unknown": () => "尚未取得 Fork 數。",
      "introduction-clear": () => "說明、主題與語言都有填寫。",
      "introduction-partial": () => "說明、主題或語言沒有填齊。",
      "introduction-missing": () => "沒有說明、主題與語言。",
    },
    warnings: {
      archived: () => "這個專案已封存，只能閱讀，無法開議題或送出 PR。可以找找仍在維護的 Fork。",
      inactive: (n) => `已經 ${n} 天沒有推送。先開議題確認還有人維護，再開始寫程式。`,
      "activity-unknown": () => "不知道上次推送的時間。先看看最近的提交，確認還有人維護。",
      "license-missing": () => "沒有可辨識的授權，貢獻後的權利並不清楚。先向維護者確認。",
      "license-restricted": (id) => `${id} 限制使用方式。貢獻前先讀完授權條款。`,
      "license-unknown": () => "還不知道授權。貢獻前先查看專案的 LICENSE 檔案。",
      fork: () => "這是一個 Fork。修改通常應該送到原始專案。",
    },
    steps: {
      readme: { title: "閱讀 README", detail: "弄清楚專案解決什麼問題、給誰使用。" },
      guidelines: {
        title: "查看貢獻指南與行為準則",
        detail: "找找 CONTRIBUTING 與 CODE_OF_CONDUCT；不是每個專案都有。",
      },
      issue: { title: "挑一個小議題", detail: "選擇描述清楚、最近還有回應、沒有人在處理的議題。" },
      reproduce: {
        title: "在本機重現",
        detail: "在獨立的環境中執行專案，先看過安裝腳本，動手前確認測試會通過。以專案的說明為準。",
      },
      discuss: { title: "先討論做法", detail: "在議題中留言說明你打算怎麼做，等維護者回應。" },
      "pull-request": {
        title: "送出第一個 PR",
        detail: "一次只改一件事，連結對應的議題，並寫下你如何測試。",
      },
    },
    links: {
      repository: "專案頁面",
      homepage: "專案網站",
      contributing: "CONTRIBUTING",
      community: "社群規範",
      "good-first-issues": "good first issue 議題",
      "help-wanted": "help wanted 議題",
      issues: "開放的議題",
      discussions: "討論區",
      fork: "建立 Fork",
      forks: "查看 Fork",
      upstream: "原始專案",
    },
    ideas: {
      "curated-entry": "檢查清單裡的失效連結，或依照格式補上一個項目。",
      translation: "補上一段缺少的翻譯，或修正不自然的用語。",
      security: "改善安全設定的說明或測試。漏洞請私下回報，不要開公開議題。",
      interface: "只用鍵盤操作一個元件，修正焦點、標籤或對比問題。",
      "machine-learning": "從頭執行一個範例，更新過時的呼叫或缺少的套件版本。",
      agents: "照文件執行一個範例，補上不清楚的設定或錯誤訊息。",
      containers: "在乾淨的環境中照容器說明安裝，補上缺少的步驟。",
      mobile: "在較舊的系統版本或小螢幕上試用，修正一個版面問題。",
      "command-line": "改善一段說明文字或錯誤訊息，並加上測試。",
      typescript: "把一處寬鬆的型別（例如 any）改得更精確。",
      javascript: "為一個沒有測試的邊界情況補上測試。",
      python: "為一個公開函式補上型別提示與說明。",
      rust: "修正一個 Clippy 警告，或補上會執行的文件範例。",
      go: "在表格驅動測試中多加一個案例。",
      native: "開啟更多編譯警告，修正其中一個。",
      shell: "執行 ShellCheck，修正其中一個警告。",
      php: "執行靜態分析，修正其中一個問題。",
      "api-docs": "為一個公開的類別或函式補上簡短範例。",
      "setup-docs": "把安裝時卡住的步驟補進 README 或指南。",
      "regression-test": "為一個已修好的錯誤補上測試。",
    },
    note: "分數依公開資料估算，不代表維護者的意願；尚未取得的資料約以一半計分。",
  },
  "zh-CN": {
    title: "贡献蓝图",
    readiness: (score) => `准备度 ${score} / 100`,
    levels: {
      ready: "适合开始贡献",
      promising: "值得一试，先确认几件事",
      difficult: "门槛较高，先问再动手",
      closed: "已归档，不接受贡献",
    },
    headings: {
      warnings: "开始之前",
      factors: "评分依据",
      steps: "第一次贡献的步骤",
      ideas: "适合的第一个任务",
      commands: "常用命令",
      links: "链接",
    },
    factors: {
      activity: "活跃度",
      license: "许可证",
      issues: "可做的事",
      community: "社区参与",
      introduction: "项目介绍",
    },
    factorDetails: {
      active: (n) => (n === "0" ? "今天有推送。" : `${n} 天前有推送。`),
      slowing: (n) => `上次推送是 ${n} 天前，回复可能较慢。`,
      inactive: (n) => `已经 ${n} 天没有推送。`,
      "activity-unknown": () => "还不知道上次推送的时间。",
      "license-open": (id) => `采用 ${id} 许可证。`,
      "license-restricted": (id) => `${id} 公开源码，但不是开源许可证。`,
      "license-missing": () => "没有可识别的许可证。",
      "license-unknown": () => "尚未获取许可证信息。",
      "issues-none": () => "没有开放的议题或 PR。",
      "issues-few": (n) => `有 ${n} 个开放的议题与 PR，选择不多。`,
      "issues-some": (n) => `有 ${n} 个开放的议题与 PR。`,
      "issues-many": (n) => `有 ${n} 个开放的议题与 PR，要花时间筛选。`,
      "issues-unknown": () => "尚未获取议题数。",
      forks: (n) => `有 ${n} 个 Fork。`,
      "forks-none": () => "还没有人 Fork。",
      "forks-unknown": () => "尚未获取 Fork 数。",
      "introduction-clear": () => "说明、主题与语言都已填写。",
      "introduction-partial": () => "说明、主题或语言没有填全。",
      "introduction-missing": () => "没有说明、主题与语言。",
    },
    warnings: {
      archived: () => "这个项目已归档，只能阅读，无法开议题或提交 PR。可以找找仍在维护的 Fork。",
      inactive: (n) => `已经 ${n} 天没有推送。先开议题确认还有人维护，再开始写代码。`,
      "activity-unknown": () => "不知道上次推送的时间。先看看最近的提交，确认还有人维护。",
      "license-missing": () => "没有可识别的许可证，贡献后的权利并不清楚。先向维护者确认。",
      "license-restricted": (id) => `${id} 限制使用方式。贡献前先读完许可条款。`,
      "license-unknown": () => "还不知道许可证。贡献前先查看项目的 LICENSE 文件。",
      fork: () => "这是一个 Fork。修改通常应该提交到原始项目。",
    },
    steps: {
      readme: { title: "阅读 README", detail: "弄清楚项目解决什么问题、给谁使用。" },
      guidelines: {
        title: "查看贡献指南与行为准则",
        detail: "找找 CONTRIBUTING 与 CODE_OF_CONDUCT；不是每个项目都有。",
      },
      issue: { title: "挑一个小议题", detail: "选择描述清楚、最近还有回应、没有人在处理的议题。" },
      reproduce: {
        title: "在本地重现",
        detail: "在独立的环境中运行项目，先看过安装脚本，动手前确认测试会通过。以项目的说明为准。",
      },
      discuss: { title: "先讨论做法", detail: "在议题中留言说明你打算怎么做，等维护者回应。" },
      "pull-request": {
        title: "提交第一个 PR",
        detail: "一次只改一件事，链接对应的议题，并写下你如何测试。",
      },
    },
    links: {
      repository: "项目页面",
      homepage: "项目网站",
      contributing: "CONTRIBUTING",
      community: "社区规范",
      "good-first-issues": "good first issue 议题",
      "help-wanted": "help wanted 议题",
      issues: "开放的议题",
      discussions: "讨论区",
      fork: "创建 Fork",
      forks: "查看 Fork",
      upstream: "原始项目",
    },
    ideas: {
      "curated-entry": "检查清单里的失效链接，或按照格式补上一个条目。",
      translation: "补上一段缺少的翻译，或修正不自然的用语。",
      security: "改善安全设置的说明或测试。漏洞请私下报告，不要开公开议题。",
      interface: "只用键盘操作一个组件，修正焦点、标签或对比度问题。",
      "machine-learning": "从头运行一个示例，更新过时的调用或缺少的依赖版本。",
      agents: "照文档运行一个示例，补上不清楚的设置或错误信息。",
      containers: "在干净的环境中照容器说明安装，补上缺少的步骤。",
      mobile: "在较旧的系统版本或小屏幕上试用，修正一个布局问题。",
      "command-line": "改善一段帮助文字或错误信息，并加上测试。",
      typescript: "把一处宽松的类型（例如 any）改得更精确。",
      javascript: "为一个没有测试的边界情况补上测试。",
      python: "为一个公开函数补上类型提示与说明。",
      rust: "修正一个 Clippy 警告，或补上会执行的文档示例。",
      go: "在表格驱动测试中多加一个用例。",
      native: "开启更多编译警告，修正其中一个。",
      shell: "运行 ShellCheck，修正其中一个警告。",
      php: "运行静态分析，修正其中一个问题。",
      "api-docs": "为一个公开的类或函数补上简短示例。",
      "setup-docs": "把安装时卡住的步骤补进 README 或指南。",
      "regression-test": "为一个已修好的错误补上测试。",
    },
    note: "分数按公开数据估算，不代表维护者的意愿；尚未获取的数据约以一半计分。",
  },
  en: {
    title: "Contribution blueprint",
    readiness: (score) => `Readiness ${score} / 100`,
    levels: {
      ready: "A good place to start",
      promising: "Worth a try after a few checks",
      difficult: "Ask before you invest time",
      closed: "Archived, takes no contributions",
    },
    headings: {
      warnings: "Before you start",
      factors: "What the score is based on",
      steps: "Steps to a first contribution",
      ideas: "Ideas for a first task",
      commands: "Usual commands",
      links: "Links",
    },
    factors: {
      activity: "Activity",
      license: "License",
      issues: "Open work",
      community: "Community",
      introduction: "Introduction",
    },
    factorDetails: {
      active: (n) => (n === "0" ? "Pushed today." : n === "1" ? "Pushed 1 day ago." : `Pushed ${n} days ago.`),
      slowing: (n) => `Last pushed ${n} days ago, so replies may take a while.`,
      inactive: (n) => `Nothing was pushed for ${n} days.`,
      "activity-unknown": () => "The date of the last push is not known yet.",
      "license-open": (id) => `Uses the ${id} license.`,
      "license-restricted": (id) => `${id} shows the source but is not an open-source license.`,
      "license-missing": () => "It has no recognized license.",
      "license-unknown": () => "The license is not known yet.",
      "issues-none": () => "There are no open issues or pull requests.",
      "issues-few": (n) =>
        n === "1"
          ? "1 open issue or pull request, so there is little to choose from."
          : `${n} open issues and pull requests, so there is little to choose from.`,
      "issues-some": (n) => `${n} open issues and pull requests.`,
      "issues-many": (n) => `${n} open issues and pull requests, which take time to sift through.`,
      "issues-unknown": () => "The number of open issues is not known yet.",
      forks: (n) => (n === "1" ? "Forked once." : `Forked ${n} times.`),
      "forks-none": () => "Nobody has forked it yet.",
      "forks-unknown": () => "The number of forks is not known yet.",
      "introduction-clear": () => "It has a description, topics and a main language.",
      "introduction-partial": () => "The description, the topics or the language is missing.",
      "introduction-missing": () => "It has no description, topics or language.",
    },
    warnings: {
      archived: () =>
        "This project is archived and read-only, so it takes no issues or pull requests. Look for a fork that is still maintained.",
      inactive: (n) =>
        `Nothing was pushed for ${n} days. Open an issue to find out whether anybody still maintains it before you write code.`,
      "activity-unknown": () =>
        "The date of the last push is not known. Look at the latest commits to see whether it is still maintained.",
      "license-missing": () =>
        "It has no recognized license, so the rights to your contribution are unclear. Ask the maintainers first.",
      "license-restricted": (id) => `${id} limits how the code may be used. Read the terms before you contribute.`,
      "license-unknown": () => "The license is not known yet. Check the LICENSE file before you contribute.",
      fork: () => "This is a fork. Changes usually belong in the original project.",
    },
    steps: {
      readme: { title: "Read the README", detail: "Find out which problem the project solves, and for whom." },
      guidelines: {
        title: "Check the contributing guide and code of conduct",
        detail: "Look for CONTRIBUTING and CODE_OF_CONDUCT. Not every project has them.",
      },
      issue: {
        title: "Pick a small issue",
        detail: "Choose one that is clearly described, recently active and not taken by anybody.",
      },
      reproduce: {
        title: "Reproduce it locally",
        detail:
          "Use a separate environment, read the setup scripts first, and make sure the tests pass before you change anything. The project's own guide comes first.",
      },
      discuss: {
        title: "Discuss your approach",
        detail: "Comment on the issue with what you plan to do and wait for a maintainer to reply.",
      },
      "pull-request": {
        title: "Open your first pull request",
        detail: "Change one thing, link the issue and write down how you tested it.",
      },
    },
    links: {
      repository: "Project page",
      homepage: "Project website",
      contributing: "CONTRIBUTING",
      community: "Community standards",
      "good-first-issues": "Good first issues",
      "help-wanted": "Help wanted issues",
      issues: "Open issues",
      discussions: "Discussions",
      fork: "Create a fork",
      forks: "Browse forks",
      upstream: "Original project",
    },
    ideas: {
      "curated-entry": "Check the list for dead links, or add an entry in its format.",
      translation: "Add a missing translation, or fix wording that sounds unnatural.",
      security:
        "Improve the docs or tests of a security setting. Report vulnerabilities privately, never in a public issue.",
      interface: "Use one component with the keyboard only, and fix a focus, label or contrast problem.",
      "machine-learning": "Run one example from scratch, and update an outdated call or a missing package version.",
      agents: "Follow the docs to run one example, and clear up a confusing setting or error message.",
      containers: "Follow the container setup on a clean machine, and add the step that is missing.",
      mobile: "Try it on an older system version or a small screen, and fix a layout problem.",
      "command-line": "Improve one help text or error message, and add a test for it.",
      typescript: "Replace a loose type, such as any, with a precise one.",
      javascript: "Add a test for an edge case that has none.",
      python: "Add type hints and a docstring to one public function.",
      rust: "Fix one Clippy warning, or add a documentation example that runs as a test.",
      go: "Add a case to a table-driven test.",
      native: "Build with more compiler warnings, and fix one of them.",
      shell: "Run ShellCheck, and fix one of its warnings.",
      php: "Run static analysis, and fix one of its findings.",
      "api-docs": "Add a short example to one public class or function.",
      "setup-docs": "Add the setup step you got stuck on to the README or the guide.",
      "regression-test": "Add a test for a bug that was fixed without one.",
    },
    note: "The score is an estimate from public data and says nothing about what the maintainers want. Data that is not known yet counts about half.",
  },
  ja: {
    title: "コントリビューション計画",
    readiness: (score) => `準備度 ${score} / 100`,
    levels: {
      ready: "始めやすいプロジェクトです",
      promising: "いくつか確認すれば試せます",
      difficult: "着手する前に相談しましょう",
      closed: "アーカイブ済みで、受け付けていません",
    },
    headings: {
      warnings: "始める前に",
      factors: "スコアの根拠",
      steps: "最初のコントリビューションまでの手順",
      ideas: "最初の作業の候補",
      commands: "一般的なコマンド",
      links: "リンク",
    },
    factors: {
      activity: "活発さ",
      license: "ライセンス",
      issues: "取り組める作業",
      community: "コミュニティ",
      introduction: "プロジェクトの紹介",
    },
    factorDetails: {
      active: (n) => (n === "0" ? "今日プッシュされました。" : `${n} 日前にプッシュされました。`),
      slowing: (n) => `最後のプッシュは ${n} 日前で、返信が遅い可能性があります。`,
      inactive: (n) => `${n} 日間プッシュがありません。`,
      "activity-unknown": () => "最後のプッシュの日時は未取得です。",
      "license-open": (id) => `${id} ライセンスです。`,
      "license-restricted": (id) => `${id} はソースを公開していますが、オープンソースライセンスではありません。`,
      "license-missing": () => "認識できるライセンスがありません。",
      "license-unknown": () => "ライセンスは未取得です。",
      "issues-none": () => "オープンな Issue や PR はありません。",
      "issues-few": (n) => `オープンな Issue と PR は ${n} 件で、選択肢は多くありません。`,
      "issues-some": (n) => `オープンな Issue と PR が ${n} 件あります。`,
      "issues-many": (n) => `オープンな Issue と PR が ${n} 件あり、選ぶのに時間がかかります。`,
      "issues-unknown": () => "Issue 数は未取得です。",
      forks: (n) => `フォークが ${n} 件あります。`,
      "forks-none": () => "まだフォークされていません。",
      "forks-unknown": () => "フォーク数は未取得です。",
      "introduction-clear": () => "説明、トピック、言語がそろっています。",
      "introduction-partial": () => "説明、トピック、言語のいずれかがありません。",
      "introduction-missing": () => "説明、トピック、言語がありません。",
    },
    warnings: {
      archived: () =>
        "このプロジェクトはアーカイブ済みで読み取り専用のため、Issue も PR も受け付けていません。メンテナンスが続いているフォークを探してみましょう。",
      inactive: (n) =>
        `${n} 日間プッシュがありません。コードを書く前に、Issue でメンテナンスが続いているか確認しましょう。`,
      "activity-unknown": () =>
        "最後のプッシュの日時がわかりません。最近のコミットを見て、メンテナンスが続いているか確認しましょう。",
      "license-missing": () =>
        "認識できるライセンスがなく、コントリビューションの権利関係が不明確です。先にメンテナーに確認しましょう。",
      "license-restricted": (id) => `${id} はコードの利用方法を制限しています。先に条件を読みましょう。`,
      "license-unknown": () => "ライセンスがまだわかりません。先に LICENSE ファイルを確認しましょう。",
      fork: () => "これはフォークです。変更は通常、元のプロジェクトに送ります。",
    },
    steps: {
      readme: { title: "README を読む", detail: "どんな課題を、誰のために解決するのかを把握します。" },
      guidelines: {
        title: "ガイドラインと行動規範を確認する",
        detail: "CONTRIBUTING と CODE_OF_CONDUCT を探します。ないプロジェクトもあります。",
      },
      issue: {
        title: "小さな Issue を選ぶ",
        detail: "説明が明確で、最近動きがあり、担当者がいないものを選びます。",
      },
      reproduce: {
        title: "手元で再現する",
        detail:
          "独立した環境を使い、セットアップ用スクリプトに目を通し、変更前にテストが通ることを確認します。プロジェクトの説明を優先してください。",
      },
      discuss: {
        title: "進め方を相談する",
        detail: "Issue に方針をコメントし、メンテナーの返信を待ちます。",
      },
      "pull-request": {
        title: "最初の PR を送る",
        detail: "変更は一つに絞り、Issue をリンクし、テスト方法を書きます。",
      },
    },
    links: {
      repository: "プロジェクトページ",
      homepage: "公式サイト",
      contributing: "CONTRIBUTING",
      community: "コミュニティ標準",
      "good-first-issues": "good first issue",
      "help-wanted": "help wanted",
      issues: "オープンな Issue",
      discussions: "ディスカッション",
      fork: "フォークを作成",
      forks: "フォークを見る",
      upstream: "元のプロジェクト",
    },
    ideas: {
      "curated-entry": "リストのリンク切れを確認するか、書式に沿って項目を追加します。",
      translation: "不足している翻訳を追加するか、不自然な表現を直します。",
      security:
        "セキュリティ設定の説明やテストを改善します。脆弱性は公開の Issue ではなく非公開で報告してください。",
      interface: "一つのコンポーネントをキーボードだけで操作し、フォーカス、ラベル、コントラストの問題を直します。",
      "machine-learning": "サンプルを一から実行し、古い呼び出しや不足しているバージョン指定を直します。",
      agents: "ドキュメントどおりにサンプルを実行し、わかりにくい設定やエラーメッセージを改善します。",
      containers: "まっさらな環境でコンテナの手順を試し、抜けている手順を補います。",
      mobile: "古い OS や小さな画面で試し、レイアウトの問題を一つ直します。",
      "command-line": "ヘルプやエラーメッセージを一つ改善し、テストを追加します。",
      typescript: "any などの緩い型を、より正確な型に置き換えます。",
      javascript: "テストのない境界ケースにテストを追加します。",
      python: "公開関数の一つに型ヒントと docstring を追加します。",
      rust: "Clippy の警告を一つ直すか、テストとして動くドキュメントの例を追加します。",
      go: "テーブル駆動テストにケースを一つ追加します。",
      native: "コンパイラの警告を増やしてビルドし、一つ直します。",
      shell: "ShellCheck を実行し、警告を一つ直します。",
      php: "静的解析を実行し、指摘を一つ直します。",
      "api-docs": "公開クラスや関数の一つに短い使用例を追加します。",
      "setup-docs": "セットアップでつまずいた手順を README やガイドに追記します。",
      "regression-test": "テストなしで修正されたバグにテストを追加します。",
    },
    note: "スコアは公開データからの推定で、メンテナーの意向を示すものではありません。未取得のデータはおよそ半分で計算します。",
  },
  ko: {
    title: "기여 계획",
    readiness: (score) => `준비도 ${score} / 100`,
    levels: {
      ready: "기여를 시작하기 좋습니다",
      promising: "몇 가지만 확인하면 해 볼 만합니다",
      difficult: "시간을 들이기 전에 먼저 물어보세요",
      closed: "보관되어 기여를 받지 않습니다",
    },
    headings: {
      warnings: "시작하기 전에",
      factors: "점수의 근거",
      steps: "첫 기여까지의 단계",
      ideas: "첫 작업 아이디어",
      commands: "자주 쓰는 명령",
      links: "링크",
    },
    factors: {
      activity: "활동",
      license: "라이선스",
      issues: "할 수 있는 일",
      community: "커뮤니티",
      introduction: "프로젝트 소개",
    },
    factorDetails: {
      active: (n) => (n === "0" ? "오늘 푸시되었습니다." : `${n}일 전에 푸시되었습니다.`),
      slowing: (n) => `마지막 푸시가 ${n}일 전이라 답변이 늦을 수 있습니다.`,
      inactive: (n) => `${n}일 동안 푸시가 없습니다.`,
      "activity-unknown": () => "마지막 푸시 날짜를 아직 가져오지 못했습니다.",
      "license-open": (id) => `${id} 라이선스를 사용합니다.`,
      "license-restricted": (id) => `${id}: 소스는 공개하지만 오픈 소스 라이선스가 아닙니다.`,
      "license-missing": () => "인식할 수 있는 라이선스가 없습니다.",
      "license-unknown": () => "라이선스 정보를 아직 가져오지 못했습니다.",
      "issues-none": () => "열린 이슈나 PR이 없습니다.",
      "issues-few": (n) => `열린 이슈와 PR이 ${n}개라 고를 것이 많지 않습니다.`,
      "issues-some": (n) => `열린 이슈와 PR이 ${n}개 있습니다.`,
      "issues-many": (n) => `열린 이슈와 PR이 ${n}개라 고르는 데 시간이 걸립니다.`,
      "issues-unknown": () => "이슈 수를 아직 가져오지 못했습니다.",
      forks: (n) => `포크가 ${n}개 있습니다.`,
      "forks-none": () => "아직 포크가 없습니다.",
      "forks-unknown": () => "포크 수를 아직 가져오지 못했습니다.",
      "introduction-clear": () => "설명, 토픽, 언어가 모두 있습니다.",
      "introduction-partial": () => "설명, 토픽, 언어 중 빠진 것이 있습니다.",
      "introduction-missing": () => "설명, 토픽, 언어가 없습니다.",
    },
    warnings: {
      archived: () =>
        "보관된 읽기 전용 프로젝트라 이슈나 PR을 받지 않습니다. 아직 관리되는 포크를 찾아보세요.",
      inactive: (n) =>
        `${n}일 동안 푸시가 없습니다. 코드를 쓰기 전에 이슈를 열어 아직 관리되는지 확인하세요.`,
      "activity-unknown": () =>
        "마지막 푸시 날짜를 알 수 없습니다. 최근 커밋을 보고 아직 관리되는지 확인하세요.",
      "license-missing": () =>
        "인식할 수 있는 라이선스가 없어 기여한 코드의 권리가 불분명합니다. 먼저 관리자에게 물어보세요.",
      "license-restricted": (id) => `${id}: 코드 사용 방식을 제한합니다. 기여하기 전에 조건을 읽어 보세요.`,
      "license-unknown": () => "라이선스를 아직 알 수 없습니다. 기여하기 전에 LICENSE 파일을 확인하세요.",
      fork: () => "포크된 프로젝트입니다. 변경은 보통 원본 프로젝트에 보냅니다.",
    },
    steps: {
      readme: { title: "README 읽기", detail: "어떤 문제를 누구를 위해 해결하는지 파악합니다." },
      guidelines: {
        title: "기여 가이드와 행동 강령 확인",
        detail: "CONTRIBUTING과 CODE_OF_CONDUCT를 찾아보세요. 없는 프로젝트도 있습니다.",
      },
      issue: {
        title: "작은 이슈 고르기",
        detail: "설명이 분명하고 최근에 활동이 있으며 맡은 사람이 없는 이슈를 고릅니다.",
      },
      reproduce: {
        title: "로컬에서 재현하기",
        detail:
          "분리된 환경을 쓰고, 설치 스크립트를 먼저 읽고, 수정 전에 테스트가 통과하는지 확인합니다. 프로젝트의 안내가 우선입니다.",
      },
      discuss: {
        title: "진행 방법 논의하기",
        detail: "이슈에 계획을 댓글로 남기고 관리자의 답변을 기다립니다.",
      },
      "pull-request": {
        title: "첫 PR 보내기",
        detail: "한 가지만 바꾸고, 이슈를 연결하고, 어떻게 테스트했는지 적습니다.",
      },
    },
    links: {
      repository: "프로젝트 페이지",
      homepage: "프로젝트 웹사이트",
      contributing: "CONTRIBUTING",
      community: "커뮤니티 표준",
      "good-first-issues": "good first issue 이슈",
      "help-wanted": "help wanted 이슈",
      issues: "열린 이슈",
      discussions: "토론",
      fork: "포크 만들기",
      forks: "포크 둘러보기",
      upstream: "원본 프로젝트",
    },
    ideas: {
      "curated-entry": "목록에서 끊어진 링크를 확인하거나 형식에 맞춰 항목을 추가합니다.",
      translation: "빠진 번역을 추가하거나 어색한 표현을 고칩니다.",
      security: "보안 설정의 문서나 테스트를 개선합니다. 취약점은 공개 이슈가 아니라 비공개로 신고하세요.",
      interface: "컴포넌트 하나를 키보드로만 써 보고 포커스, 레이블, 대비 문제를 고칩니다.",
      "machine-learning": "예제 하나를 처음부터 실행하고 오래된 호출이나 빠진 패키지 버전을 고칩니다.",
      agents: "문서대로 예제 하나를 실행하고 헷갈리는 설정이나 오류 메시지를 개선합니다.",
      containers: "깨끗한 환경에서 컨테이너 설치 안내를 따라 하고 빠진 단계를 추가합니다.",
      mobile: "이전 버전의 시스템이나 작은 화면에서 써 보고 레이아웃 문제를 고칩니다.",
      "command-line": "도움말이나 오류 메시지 하나를 개선하고 테스트를 추가합니다.",
      typescript: "any처럼 느슨한 타입 하나를 정확한 타입으로 바꿉니다.",
      javascript: "테스트가 없는 경계 사례에 테스트를 추가합니다.",
      python: "공개 함수 하나에 타입 힌트와 docstring을 추가합니다.",
      rust: "Clippy 경고 하나를 고치거나 테스트로 실행되는 문서 예제를 추가합니다.",
      go: "테이블 기반 테스트에 사례를 하나 추가합니다.",
      native: "컴파일러 경고를 더 켜고 빌드해 하나를 고칩니다.",
      shell: "ShellCheck를 실행하고 경고 하나를 고칩니다.",
      php: "정적 분석을 실행하고 지적 사항 하나를 고칩니다.",
      "api-docs": "공개 클래스나 함수 하나에 짧은 예제를 추가합니다.",
      "setup-docs": "설치하다 막힌 단계를 README나 가이드에 추가합니다.",
      "regression-test": "테스트 없이 수정된 버그에 테스트를 추가합니다.",
    },
    note: "점수는 공개 데이터로 추정한 값이며 관리자의 의사를 뜻하지 않습니다. 아직 가져오지 못한 데이터는 절반 정도로 계산합니다.",
  },
};

/** The texts of a blueprint. Anything but the five languages falls back to English. */
export const contributionBlueprintCopy = (locale?: string | null): ContributionBlueprintCopy =>
  COPY[normalizeLocale(locale, "en")];

/** One line on where a project stands, such as "Readiness 82 / 100 · A good place to start". */
export function describeContributionReadiness(
  { score, level }: Pick<ContributionBlueprint, "score" | "level">,
  locale?: string | null,
): string {
  const copy = contributionBlueprintCopy(locale);
  return level === "closed" ? copy.levels.closed : `${copy.readiness(score)} · ${copy.levels[level]}`;
}

/** The sentence behind the points of a factor, or a warning, with its value filled in. */
export function describeContributionBlueprint(
  item: ContributionBlueprintFactor | ContributionBlueprintWarning,
  locale?: string | null,
): string {
  const lang = normalizeLocale(locale, "en");
  const value = typeof item.value === "number" ? item.value.toLocaleString(lang) : (item.value ?? "");
  return "points" in item
    ? COPY[lang].factorDetails[item.code](value)
    : COPY[lang].warnings[item.code](value);
}

export interface ContributionBlueprintMarkdownOptions {
  /** `zh-TW`, `zh-CN`, `en`, `ja` or `ko`; anything else falls back to English. */
  locale?: string | null;
  /** Steps to tick off. */
  completed?: readonly ContributionBlueprintStep[];
}

/**
 * The plan as Markdown to share. Holds public data only: anything shaped like a credential is
 * replaced, and a link or command that contains one is left out.
 */
export function formatContributionBlueprint(
  blueprint: ContributionBlueprint,
  options: ContributionBlueprintMarkdownOptions = {},
): string {
  const { locale } = options;
  const copy = contributionBlueprintCopy(locale);
  const isPublic = (value: string) => redactForPublic(value) === value;
  const completed = normalizeContributionSteps(options.completed);
  const links = blueprint.links.filter(({ url }) => isPublic(url));
  const link = ({ id, url }: ContributionBlueprintLink) => `[${copy.links[id]}](<${url}>)`;
  const section = (heading: keyof ContributionBlueprintCopy["headings"], lines: string[]) =>
    lines.length > 0 ? [`### ${copy.headings[heading]}`, "", ...lines, ""] : [];
  // Checked names only hold letters, digits, "_", "." and "-", so a code span cannot be broken.
  const name = redactForPublic(blueprint.fullName).replace(/`/g, "");
  const commands = blueprint.commands.filter(isPublic);
  const description = shortenPublicLine(publicLine(blueprint.description), MAX_DESCRIPTION);

  return [
    `## ${copy.title}: \`${name}\``,
    "",
    ...(description ? [`> ${escapeAwesomeInline(description)}`, ""] : []),
    `**${describeContributionReadiness(blueprint, locale)}**`,
    "",
    ...section(
      "warnings",
      blueprint.warnings.map((warning) => `- ${describeContributionBlueprint(warning, locale)}`),
    ),
    ...section(
      "links",
      links.filter(({ step }) => step === null).map((entry) => `- ${link(entry)}`),
    ),
    ...section(
      "steps",
      blueprint.steps.flatMap((step) => {
        const { title, detail } = copy.steps[step];
        const own = links.filter((entry) => entry.step === step).map(link);
        return [
          `- [${completed.includes(step) ? "x" : " "}] **${title}** — ${detail}`,
          ...(own.length > 0 ? [`  ${own.join(" · ")}`] : []),
        ];
      }),
    ),
    ...section("commands", commands.length > 0 ? ["```sh", ...commands, "```"] : []),
    ...section(
      "ideas",
      blueprint.ideas.map((idea) => `- ${copy.ideas[idea]}`),
    ),
    ...section(
      "factors",
      blueprint.factors.map(
        (factor) =>
          `- ${copy.factors[factor.id]} ${factor.points}/${factor.max} — ${describeContributionBlueprint(factor, locale)}`,
      ),
    ),
    ...(blueprint.factors.length > 0 ? [`_${copy.note}_`, ""] : []),
  ].join("\n");
}

/** A name every file system takes. */
export function contributionBlueprintFilename(blueprint: ContributionBlueprint): string {
  const { fullName } = blueprint;
  // A name shaped like a credential must not end up in a file name either.
  const slug = redactForPublic(fullName) === fullName ? fullName : "project";
  return `contribution-${slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-+|-+$/g, "")}.md`;
}
