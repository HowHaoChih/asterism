import {
  buildHeuristicTasteMemory,
  DEFAULT_AGENT_BUDGET,
  DEFAULT_LLM_MAX_TOKENS,
  normalizeLocale,
  type AgentTraceStep,
  type AppConfig,
  type AsterismState,
  type Decision,
  type DecisionAnnotation,
  type DemoTrendingSeed,
  type DiscoveryMetadata,
  type DiscoveryReason,
  type DiscoverySourceKind,
  type EvidenceCitation,
  type GemRules,
  GIST_ID_RE,
  isGistSyncETag,
  type GistSyncConfig,
  isRepoUsageStatus,
  isSkipReasonCode,
  type LlmConfig,
  type LlmProtocol,
  type LlmProviderPresetId,
  type ReleaseImpact,
  type ReleaseRadarHistoryEntry,
  type ReleaseRadarItem,
  type ReleaseRadarSeen,
  type ReleaseRadarState,
  type Repo,
  type RepoKind,
  type RepoUsageStatus,
  normalizeCurationRules,
  normalizeSavedViews,
  normalizeStarHistory,
  normalizeSyncQueueState,
  RELEASE_HISTORY_LIMIT,
  type StarCollection,
  type StarEvent,
  type SuggestedPerson,
  type SupportedLocale,
  type Tastemaker,
  type TasteMemory,
  type TastePreference,
  type TriageBrief,
} from "@asterism/core";
import { clearDemoDataForLive, hasDemoResidue } from "./demoCleanup";
import {
  STAR_SYNC_STATUSES,
  type StarSyncConfig,
  type StarSyncState,
  type StarSyncStatus,
} from "./githubStarSync";
import { normalizeGistSyncMeta, type GistSyncMetaState } from "./gistSyncMeta";
import { cleanName, cleanRepoNames, createCollectionId, REPO_FULL_NAME_RE, repoKey } from "./starCollections";
import { MAX_STORED_HISTORY_REPOS } from "./starHistory";
import { legacySkipReasonCode } from "../lib/skipReasons";
import { collectSignalTimestamps } from "../lib/signalTimestamps";

/**
 * Large enough for the app's own export of a 5,000-star library with multi-language briefs; at the
 * former 5 MB such a backup could be written but never restored.
 */
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

type PlainRecord = Record<string, unknown>;

export function isPlainRecord(value: unknown): value is PlainRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Assigning to `__proto__` replaces a prototype; the other two shadow what every object inherits. */
function isUnsafeKey(key: string): boolean {
  const name = key.trim();
  return name === "__proto__" || name === "constructor" || name === "prototype";
}

/** `Object.entries` without the keys that could pollute a prototype. */
function safeEntries(value: PlainRecord): Array<[string, unknown]> {
  return Object.entries(value).filter(([key]) => !isUnsafeKey(key));
}

const MAX_FREEFORM_DEPTH = 32;

/** Copies free-form JSON without unsafe keys; levels too deep to be stored again become null. */
function cleanFreeform(value: unknown, depth = 0): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (depth >= MAX_FREEFORM_DEPTH) return null;
  if (Array.isArray(value)) return value.map((item) => cleanFreeform(item, depth + 1));
  return Object.fromEntries(
    safeEntries(value as PlainRecord).map(([key, item]) => [key, cleanFreeform(item, depth + 1)]),
  );
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function normalizeTastemakers(value: unknown): Tastemaker[] {
  if (!Array.isArray(value)) return [];
  const out: Tastemaker[] = [];
  for (const item of value) {
    if (!isPlainRecord(item) || typeof item.login !== "string" || !item.login.trim()) continue;
    const weight = asFiniteNumber(item.weight, 1);
    const tastemaker: Tastemaker = {
      login: item.login.trim(),
      note: asString(item.note, ""),
      weight: weight > 0 ? weight : 1,
    };
    // Hydrated profile metadata must survive a reload.
    if (typeof item.displayName === "string") tastemaker.displayName = item.displayName;
    if (typeof item.avatarUrl === "string" && item.avatarUrl.startsWith("https://")) {
      tastemaker.avatarUrl = item.avatarUrl;
    }
    if (typeof item.bio === "string") tastemaker.bio = item.bio;
    out.push(tastemaker);
  }
  return out;
}

function normalizeExcludedPeople(value: unknown): Record<string, string> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of safeEntries(value)) {
    if (typeof item === "string") out[key] = item;
  }
  return out;
}

function normalizeExcludedTastemakers(value: unknown): string[] {
  const logins = asStringArray(value).map((login) => login.trim().toLowerCase());
  return Array.from(new Set(logins.filter(Boolean)));
}

function normalizeGems(value: unknown): GemRules {
  const raw = isPlainRecord(value) ? value : {};
  const gems: GemRules = {
    minStars: Math.max(0, asFiniteNumber(raw.minStars, 10)),
    maxStars: Math.max(0, asFiniteNumber(raw.maxStars, 1000)),
    excludeOwnOrgs: asBoolean(raw.excludeOwnOrgs, true),
    excludePersonal: asBoolean(raw.excludePersonal, true),
    personalPatterns: Array.isArray(raw.personalPatterns)
      ? raw.personalPatterns.filter((p): p is string => typeof p === "string")
      : null,
    excludeOwners: asStringArray(raw.excludeOwners),
  };
  if (typeof raw.excludeCuratedLists === "boolean") {
    gems.excludeCuratedLists = raw.excludeCuratedLists;
  }
  if (typeof raw.excludeImpractical === "boolean") {
    gems.excludeImpractical = raw.excludeImpractical;
  }
  return gems;
}

const LLM_PROTOCOLS: LlmProtocol[] = [
  "openai-responses",
  "openai-chat",
  "anthropic",
  "gemini",
  "ollama",
];

const LLM_PRESET_IDS: LlmProviderPresetId[] = [
  "openai",
  "anthropic",
  "gemini",
  "deepseek",
  "minimax",
  "openrouter",
  "xai",
  "ollama",
  "custom",
];

export function isHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Bumped when a stored default must be upgraded once; later edits are then left alone. */
const CONFIG_DEFAULTS_REVISION = 3;

/** The old default output limit. Structured answers have always used at least the new one. */
const OLD_LLM_MAX_TOKENS = 1024;

function normalizeLlm(value: unknown, defaultsRevision: number): LlmConfig {
  const raw = isPlainRecord(value) ? value : {};
  const providerPreset = isOneOf(raw.providerPreset, LLM_PRESET_IDS)
    ? raw.providerPreset
    : "openrouter";
  const protocol = isOneOf(raw.protocol, LLM_PROTOCOLS) ? raw.protocol : undefined;
  const rawBaseUrl = asString(raw.baseUrl, "https://openrouter.ai/api/v1").trim();
  const baseUrl = isHttpUrl(rawBaseUrl) ? rawBaseUrl : "https://openrouter.ai/api/v1";
  const tokenParam =
    raw.tokenParam === "max_completion_tokens" ? "max_completion_tokens" : "max_tokens";
  let maxTokens = Math.max(1, asFiniteNumber(raw.maxTokens, DEFAULT_LLM_MAX_TOKENS));
  // Revision 3 raised the default from 1024 to 4096, so the setting shows what is really used.
  if (defaultsRevision < 3 && maxTokens === OLD_LLM_MAX_TOKENS) maxTokens = DEFAULT_LLM_MAX_TOKENS;
  const out: LlmConfig = {
    providerPreset,
    baseUrl,
    model: asString(raw.model, "openrouter/auto").trim() || "openrouter/auto",
    maxTokens,
    tokenParam,
    extraJson: asString(raw.extraJson, ""),
  };
  if (protocol) out.protocol = protocol;
  if (typeof raw.apiKeyEnv === "string") out.apiKeyEnv = raw.apiKeyEnv;
  return out;
}

function normalizeAgentBudget(raw: PlainRecord): AppConfig["agentBudget"] {
  const maxSteps = Math.max(1, asFiniteNumber(raw.maxSteps, DEFAULT_AGENT_BUDGET.maxSteps));
  const timeoutMs = Math.max(1000, asFiniteNumber(raw.timeoutMs, DEFAULT_AGENT_BUDGET.timeoutMs));
  let maxToolCalls = Math.max(
    0,
    asFiniteNumber(raw.maxToolCalls, DEFAULT_AGENT_BUDGET.maxToolCalls),
  );
  // Revision 2 raised the default from 4 to 5 (deep triage gained a community tool).
  if (asFiniteNumber(raw.defaultsRevision, 1) < 2 && maxToolCalls === 4) {
    maxToolCalls = DEFAULT_AGENT_BUDGET.maxToolCalls;
  }
  return { maxSteps, maxToolCalls, timeoutMs, defaultsRevision: CONFIG_DEFAULTS_REVISION };
}

/** A sync interrupted by a reload never settled, so it comes back as retryable. */
function normalizeStarSyncStatus(value: unknown): Record<string, StarSyncStatus> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const out: Record<string, StarSyncStatus> = {};
  for (const [repo, status] of safeEntries(value)) {
    if (isOneOf(status, STAR_SYNC_STATUSES)) {
      out[repo] = status === "pending" ? "network_error" : status;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function asIsoDate(value: unknown): string | undefined {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

/** Copies known fields only, so a token added by hand is dropped. */
function normalizeGistSync(value: unknown): GistSyncConfig | undefined {
  if (!isPlainRecord(value)) return undefined;
  const out: GistSyncConfig = {};
  if (typeof value.gistId === "string" && GIST_ID_RE.test(value.gistId)) out.gistId = value.gistId;
  if (out.gistId && typeof value.ownerId === "number" && Number.isSafeInteger(value.ownerId) && value.ownerId > 0) {
    out.ownerId = value.ownerId;
  }
  const lastSyncedAt = asIsoDate(value.lastSyncedAt);
  if (lastSyncedAt) out.lastSyncedAt = lastSyncedAt;
  if (value.lastDirection === "push" || value.lastDirection === "pull") {
    out.lastDirection = value.lastDirection;
  }
  if (typeof value.writeVerified === "boolean" && out.gistId) out.writeVerified = value.writeVerified;
  if (out.writeVerified && typeof value.credentialRevision === "string" && /^[\w-]{1,64}$/.test(value.credentialRevision)) {
    out.credentialRevision = value.credentialRevision;
  }
  if (value.reviewRequired === true && out.gistId) out.reviewRequired = true;
  if (out.gistId && lastSyncedAt && isGistSyncETag(value.etag)) out.etag = value.etag;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeStarCollections(value: unknown): StarCollection[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: StarCollection[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!isPlainRecord(item)) continue;
    const rawId = asString(item.id, "").trim();
    const id = isUnsafeKey(rawId) ? createCollectionId() : rawId;
    const name = cleanName(asString(item.name, ""));
    if (!id || !name || ids.has(id)) continue;
    ids.add(id);
    const collection: StarCollection = {
      id,
      name,
      createdAt: asIsoDate(item.createdAt) ?? new Date().toISOString(),
      repoFullNames: cleanRepoNames(asStringArray(item.repoFullNames)),
    };
    if (typeof item.icon === "string" && item.icon) collection.icon = item.icon;
    if (typeof item.color === "string" && item.color) collection.color = item.color;
    const updatedAt = asIsoDate(item.updatedAt);
    if (updatedAt) collection.updatedAt = updatedAt;
    out.push(collection);
  }
  return out;
}

/** Keeps the entries keyed by a valid `owner/name` whose value `read` accepts. */
function normalizeRepoMap<T>(
  value: unknown,
  read: (item: unknown) => T | undefined,
): Record<string, T> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const out: Record<string, T> = {};
  for (const [key, item] of safeEntries(value)) {
    if (!REPO_FULL_NAME_RE.test(key.trim())) continue;
    const parsed = read(item);
    if (parsed !== undefined) out[repoKey(key)] = parsed;
  }
  return out;
}

const RELEASE_IMPACTS: readonly ReleaseImpact[] = ["major", "minor", "patch", "prerelease", "initial"];

function normalizeReleaseItem(value: unknown): ReleaseRadarItem | null {
  if (!isPlainRecord(value)) return null;
  const fullName = asString(value.fullName, "").trim();
  const tagName = asString(value.tagName, "");
  const publishedAt = asIsoDate(value.publishedAt);
  if (!REPO_FULL_NAME_RE.test(fullName) || !tagName || !publishedAt) return null;
  const url = asString(value.url, "");
  return {
    fullName,
    tagName,
    name: asString(value.name, tagName),
    publishedAt,
    url: url.startsWith("https://github.com/") ? url : `https://github.com/${fullName}/releases`,
    isPrerelease: asBoolean(value.isPrerelease, false),
    previousTag: typeof value.previousTag === "string" ? value.previousTag : null,
    impact: isOneOf(value.impact, RELEASE_IMPACTS) ? value.impact : "initial",
    isMajorVersion: asBoolean(value.isMajorVersion, false),
    hasBreakingChanges: asBoolean(value.hasBreakingChanges, false),
    excerpt: asString(value.excerpt, ""),
    isNewSinceLastCheck: asBoolean(value.isNewSinceLastCheck, false),
  };
}

/** Undefined unless at least one release can be read, as in data from before the history. */
function normalizeReleaseHistory(value: unknown): ReleaseRadarHistoryEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: ReleaseRadarHistoryEntry[] = [];
  for (const entry of value) {
    if (out.length >= RELEASE_HISTORY_LIMIT) break;
    if (!isPlainRecord(entry)) continue;
    const tagName = asString(entry.tagName, "");
    const publishedAt = asIsoDate(entry.publishedAt);
    if (!tagName || !publishedAt || out.some((known) => known.tagName === tagName)) continue;
    out.push(entry.prerelease === true ? { tagName, publishedAt, prerelease: true } : { tagName, publishedAt });
  }
  return out.length ? out : undefined;
}

function normalizeReleaseSeen(value: unknown): ReleaseRadarSeen | undefined {
  // A bare tag is accepted as shorthand.
  if (typeof value === "string") return { lastSeenTag: value || null, previousTag: null };
  if (!isPlainRecord(value)) return undefined;
  const checkedAt = asIsoDate(value.checkedAt);
  const fullName = asString(value.fullName, "").trim();
  const releases = normalizeReleaseHistory(value.releases);
  return {
    lastSeenTag: asString(value.lastSeenTag, "") || null,
    previousTag: asString(value.previousTag, "") || null,
    ...(checkedAt ? { checkedAt } : {}),
    ...(REPO_FULL_NAME_RE.test(fullName) ? { fullName } : {}),
    ...(releases ? { releases } : {}),
  };
}

function normalizeReleaseRadar(value: unknown): ReleaseRadarState | undefined {
  if (!isPlainRecord(value)) return undefined;
  const items = (Array.isArray(value.items) ? value.items : [])
    .map(normalizeReleaseItem)
    .filter((item): item is ReleaseRadarItem => item !== null);
  const lastCheckedAt = asIsoDate(value.lastCheckedAt);
  return {
    items,
    seen: normalizeRepoMap(value.seen, normalizeReleaseSeen) ?? {},
    ...(lastCheckedAt ? { lastCheckedAt } : {}),
  };
}

/** Same limit as `MAX_SHORTCUT_LEN` in `shortcut.rs`, which does the real validation. */
const MAX_SHORTCUT_LENGTH = 64;

/** Keeps text that has the form of a shortcut; anything else is dropped. */
function normalizeDesktopShortcut(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const shortcut = value.trim();
  if (!shortcut) return null;
  return shortcut.length <= MAX_SHORTCUT_LENGTH && /^[a-z\d]{1,16}(?:\s*\+\s*[a-z\d]{1,16})+$/i.test(shortcut)
    ? shortcut
    : undefined;
}

function normalizeConfig(value: unknown): StarSyncConfig {
  const raw = isPlainRecord(value) ? value : {};
  const budgetRaw = isPlainRecord(raw.agentBudget) ? raw.agentBudget : {};
  const gistSync = normalizeGistSync(raw.gistSync);
  const desktopGlobalShortcut = normalizeDesktopShortcut(raw.desktopGlobalShortcut);
  return {
    mode: raw.mode === "live" ? "live" : "demo",
    me: asString(raw.me, ""),
    language: asString(raw.language, "zh-TW"),
    uiLanguage: normalizeLocale(asString(raw.uiLanguage, "zh-TW"), "zh-TW"),
    tastemakers: normalizeTastemakers(raw.tastemakers),
    excludedPeople: normalizeExcludedPeople(raw.excludedPeople),
    excludedTastemakers: normalizeExcludedTastemakers(raw.excludedTastemakers),
    gems: normalizeGems(raw.gems),
    llm: normalizeLlm(raw.llm, asFiniteNumber(budgetRaw.defaultsRevision, 1)),
    agentBudget: normalizeAgentBudget(budgetRaw),
    lastSyncedAt: typeof raw.lastSyncedAt === "string" ? raw.lastSyncedAt : null,
    syncKeepToGithub: asBoolean(raw.syncKeepToGithub, true),
    syncFollowToGithub: asBoolean(raw.syncFollowToGithub, true),
    syncListsToGithub: asBoolean(raw.syncListsToGithub, false),
    // The old switch only backed up after star sync and did not include local companions.
    autoGistSync: gistSync?.writeVerified === true && !gistSync.reviewRequired && asBoolean(raw.autoGistSync, false),
    ...(gistSync ? { gistSync } : {}),
    ...(desktopGlobalShortcut !== undefined ? { desktopGlobalShortcut } : {}),
  };
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function normalizeRepo(value: unknown, fallbackFullName: string): Repo | null {
  if (!isPlainRecord(value)) return null;
  const fullName =
    typeof value.fullName === "string" && value.fullName.trim()
      ? value.fullName.trim()
      : fallbackFullName;
  if (!fullName || isUnsafeKey(fullName)) return null;
  return {
    fullName,
    description: asString(value.description, ""),
    language: asString(value.language, ""),
    stars: Math.max(0, asFiniteNumber(value.stars, 0)),
    topics: asStringArray(value.topics),
    createdAt: asString(value.createdAt, ""),
    pushedAt: asString(value.pushedAt, ""),
    archived: asBoolean(value.archived, false),
    htmlUrl: asString(value.htmlUrl, `https://github.com/${fullName}`),
    ...(typeof value.license === "string" && value.license ? { license: value.license } : {}),
    ...(typeof value.homepage === "string" ? { homepage: value.homepage } : {}),
    ...(isCount(value.forks) ? { forks: value.forks } : {}),
    ...(isCount(value.openIssues) ? { openIssues: value.openIssues } : {}),
    ...(typeof value.isFork === "boolean" ? { isFork: value.isFork } : {}),
    ...(typeof value.parentFullName === "string" && value.parentFullName
      ? { parentFullName: value.parentFullName }
      : {}),
    ...(typeof value.hasSecurityPolicy === "boolean"
      ? { hasSecurityPolicy: value.hasSecurityPolicy }
      : {}),
  };
}

function normalizeRepos(value: unknown): Record<string, Repo> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, Repo> = {};
  for (const [key, item] of safeEntries(value)) {
    const repo = normalizeRepo(item, key);
    if (repo) out[repo.fullName || key] = repo;
  }
  return out;
}

function normalizeEvents(value: unknown): StarEvent[] {
  if (!Array.isArray(value)) return [];
  const out: StarEvent[] = [];
  for (const item of value) {
    if (!isPlainRecord(item)) continue;
    if (typeof item.login !== "string" || !item.login.trim()) continue;
    if (typeof item.repo !== "string" || !item.repo.trim() || isUnsafeKey(item.repo)) continue;
    out.push({
      login: item.login.trim(),
      repo: item.repo.trim(),
      starredAt: asString(item.starredAt, ""),
      starsWhenSeen:
        typeof item.starsWhenSeen === "number" && Number.isFinite(item.starsWhenSeen)
          ? item.starsWhenSeen
          : null,
    });
  }
  return out;
}

function normalizeDecisions(value: unknown): Record<string, Decision> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, Decision> = {};
  for (const [key, item] of safeEntries(value)) {
    if (!isPlainRecord(item)) continue;
    const decision = item.decision === "skip" ? "skip" : item.decision === "keep" ? "keep" : null;
    if (!decision) continue;
    const repo =
      typeof item.repo === "string" && item.repo.trim() ? item.repo.trim() : key;
    if (!repo || isUnsafeKey(repo)) continue;
    const normalized: Decision = {
      repo,
      decision,
      decidedAt: asString(item.decidedAt, new Date().toISOString()),
    };
    if (isSkipReasonCode(item.reasonCode)) normalized.reasonCode = item.reasonCode;
    if (typeof item.reason === "string") {
      // Legacy records stored the localized label of a preset skip reason.
      // Map it back to the code so the data stays language independent; text
      // that does not match a known label stays a free-text reason.
      const legacyCode = decision === "skip" ? legacySkipReasonCode(item.reason) : undefined;
      if (legacyCode) {
        normalized.reasonCode = legacyCode;
      } else {
        normalized.reason = item.reason;
      }
    }
    if (typeof item.note === "string") normalized.note = item.note;
    if (Array.isArray(item.tags)) normalized.tags = asStringArray(item.tags);
    if (typeof item.actionId === "string") normalized.actionId = item.actionId;
    out[repo] = normalized;
  }
  return out;
}

/**
 * Notes / tags kept after a decision was undone. Invalid entries are dropped.
 */
function normalizeDecisionAnnotations(value: unknown): Record<string, DecisionAnnotation> | undefined {
  if (!isPlainRecord(value)) return undefined;
  const out: Record<string, DecisionAnnotation> = {};
  for (const [repo, item] of safeEntries(value)) {
    if (!repo.trim() || !isPlainRecord(item)) continue;
    const annotation: DecisionAnnotation = {};
    if (typeof item.note === "string") annotation.note = item.note;
    if (Array.isArray(item.tags)) annotation.tags = asStringArray(item.tags);
    if (annotation.note === undefined && annotation.tags === undefined) continue;
    out[repo] = annotation;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const DISCOVERY_SOURCE_KINDS: readonly DiscoverySourceKind[] = [
  "two_hop",
  "user_following",
  "repo_costarrer",
  "repo_overlap",
];

const DISCOVERY_REASON_KINDS: readonly DiscoveryReason["kind"][] = [
  "vouched_by",
  "user_following",
  "repo_costarrer",
  "repo_overlap",
  "repo_author",
];

function normalizeDiscoverySources(value: unknown): DiscoverySourceKind[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is DiscoverySourceKind =>
    isOneOf(item, DISCOVERY_SOURCE_KINDS),
  );
}

function normalizeDiscoveryReasons(value: unknown): DiscoveryReason[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: DiscoveryReason[] = [];
  for (const item of value) {
    if (!isPlainRecord(item) || !isOneOf(item.kind, DISCOVERY_REASON_KINDS)) continue;
    const reason: DiscoveryReason = {
      kind: item.kind,
      summary: asString(item.summary, ""),
    };
    if (typeof item.count === "number" && Number.isFinite(item.count)) {
      reason.count = item.count;
    }
    if (Array.isArray(item.logins)) reason.logins = asStringArray(item.logins);
    if (Array.isArray(item.repos)) reason.repos = asStringArray(item.repos);
    out.push(reason);
  }
  return out;
}

function normalizeSuggestions(value: unknown): SuggestedPerson[] {
  if (!Array.isArray(value)) return [];
  const out: SuggestedPerson[] = [];
  for (const item of value) {
    if (!isPlainRecord(item) || typeof item.login !== "string" || !item.login.trim()) continue;
    const person: SuggestedPerson = {
      login: item.login.trim(),
      followed: asBoolean(item.followed, false),
      costar: asFiniteNumber(item.costar, 0),
      vouched: asFiniteNumber(item.vouched, 0),
      overlap: asFiniteNumber(item.overlap, 0),
      recent: asFiniteNumber(item.recent, 0),
      score: asFiniteNumber(item.score, 0),
      shared: asStringArray(item.shared),
    };
    if (typeof item.recent90dStars === "number" && Number.isFinite(item.recent90dStars)) {
      person.recent90dStars = item.recent90dStars;
    } else if (item.recent90dStars === null) {
      person.recent90dStars = null;
    }
    if (typeof item.avatarUrl === "string") person.avatarUrl = item.avatarUrl;
    if (typeof item.name === "string") person.name = item.name;
    if (typeof item.bio === "string") person.bio = item.bio;
    if (Array.isArray(item.vouchedBy)) person.vouchedBy = asStringArray(item.vouchedBy);
    if (Array.isArray(item.sources)) {
      person.sources = normalizeDiscoverySources(item.sources);
    }
    const reasons = normalizeDiscoveryReasons(item.reasons);
    if (reasons) person.reasons = reasons;
    if (typeof item.updatedAt === "string") person.updatedAt = item.updatedAt;
    out.push(person);
  }
  return out;
}

function normalizeTasteMemory(value: unknown): TasteMemory {
  const raw = isPlainRecord(value) ? value : {};
  const preferences: TastePreference[] = [];
  if (Array.isArray(raw.preferences)) {
    for (const item of raw.preferences) {
      if (!isPlainRecord(item)) continue;
      if (typeof item.id !== "string" || typeof item.label !== "string") continue;
      if (item.kind !== "prefer" && item.kind !== "avoid") continue;
      preferences.push({
        id: item.id,
        label: item.label,
        kind: item.kind,
        keywords: asStringArray(item.keywords),
        enabled: asBoolean(item.enabled, true),
        origin: item.origin === "manual" ? "manual" : "agent",
      });
    }
  }
  const source =
    raw.source === "agent" || raw.source === "manual" || raw.source === "heuristic"
      ? raw.source
      : "heuristic";
  return {
    summary: asString(raw.summary, ""),
    preferences,
    updatedAt: asString(raw.updatedAt, new Date().toISOString()),
    source,
  };
}

function normalizeStringMap(value: unknown): Record<string, string> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of safeEntries(value)) {
    if (typeof item === "string") out[key] = item;
  }
  return out;
}

function normalizeStringMapByLang(value: unknown): Record<string, Record<string, string>> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, Record<string, string>> = {};
  for (const [lang, map] of safeEntries(value)) {
    if (!isPlainRecord(map)) continue;
    out[lang] = normalizeStringMap(map);
  }
  return out;
}

const BRIEF_VERDICTS: readonly TriageBrief["verdict"][] = [
  "strong_fit",
  "worth_checking",
  "caution",
];

const BRIEF_MODES: readonly TriageBrief["mode"][] = ["agent", "heuristic"];
const REPO_KINDS: readonly RepoKind[] = [
  "software",
  "manifesto-or-license",
  "curated-resource",
  "research-or-benchmark",
  "template-or-config",
];

const BRIEF_FALLBACK_REASONS: readonly NonNullable<TriageBrief["fallbackReason"]>[] = [
  "output_truncated",
  "budget_exhausted",
  "model_unavailable",
  "llm_output_unparsable",
  "network_error",
  "agent_error",
];

const EVIDENCE_SOURCES: readonly EvidenceCitation["source"][] = [
  "readme",
  "manifest",
  "activity",
  "library",
  "stars",
];

const TRACE_STATUSES: readonly AgentTraceStep["status"][] = ["ok", "error", "skipped"];

const DEGRADED_REASONS: readonly NonNullable<DiscoveryMetadata["degradedReason"]>[] = [
  "anonymous_budget",
  "rate_limit",
  "budget_cap",
  "partial_errors",
];

function normalizeEvidenceCitations(value: unknown): EvidenceCitation[] {
  if (!Array.isArray(value)) return [];
  const out: EvidenceCitation[] = [];
  for (const item of value) {
    if (!isPlainRecord(item) || !isOneOf(item.source, EVIDENCE_SOURCES)) continue;
    out.push({
      source: item.source,
      label: asString(item.label, ""),
      excerpt: asString(item.excerpt, ""),
    });
  }
  return out;
}

function normalizeBriefStats(value: unknown): TriageBrief["stats"] | undefined {
  if (!isPlainRecord(value)) return undefined;
  const stats: NonNullable<TriageBrief["stats"]> = {
    steps: Math.max(0, asFiniteNumber(value.steps, 0)),
    toolCalls: Math.max(0, asFiniteNumber(value.toolCalls, 0)),
    durationMs: Math.max(0, asFiniteNumber(value.durationMs, 0)),
  };
  if (typeof value.truncatedByBudget === "boolean") {
    stats.truncatedByBudget = value.truncatedByBudget;
  }
  return stats;
}

function normalizeTraceStep(value: unknown, index: number): AgentTraceStep | null {
  if (!isPlainRecord(value)) return null;
  return {
    step: asFiniteNumber(value.step, index + 1),
    action: asString(value.action, ""),
    input: isPlainRecord(value.input) ? (cleanFreeform(value.input) as PlainRecord) : {},
    status: isOneOf(value.status, TRACE_STATUSES) ? value.status : "skipped",
    summary: asString(value.summary, ""),
    durationMs: Math.max(0, asFiniteNumber(value.durationMs, 0)),
  };
}

function normalizeBrief(value: unknown, fallbackRepo: string): TriageBrief | null {
  if (!isPlainRecord(value)) return null;
  const repo =
    typeof value.repo === "string" && value.repo.trim() ? value.repo.trim() : fallbackRepo.trim();
  if (!repo || isUnsafeKey(repo)) return null;
  const brief: TriageBrief = {
    repo,
    oneLiner: asString(value.oneLiner, ""),
    verdict: isOneOf(value.verdict, BRIEF_VERDICTS) ? value.verdict : "worth_checking",
    highlights: asStringArray(value.highlights),
    libraryComparison:
      typeof value.libraryComparison === "string" ? value.libraryComparison : null,
    healthSignal: asString(value.healthSignal, ""),
    evidence: normalizeEvidenceCitations(value.evidence),
    mode: isOneOf(value.mode, BRIEF_MODES) ? value.mode : "heuristic",
    generatedAt: asString(value.generatedAt, ""),
  };
  if (isOneOf(value.fallbackReason, BRIEF_FALLBACK_REASONS)) {
    brief.fallbackReason = value.fallbackReason;
  }
  if (typeof value.model === "string") brief.model = value.model;
  if (isOneOf(value.repoKind, REPO_KINDS)) brief.repoKind = value.repoKind;
  if (typeof value.whyTrending === "string" && value.whyTrending.trim()) {
    brief.whyTrending = value.whyTrending;
  }
  const communityBuzz = asStringArray(value.communityBuzz);
  if (communityBuzz.length > 0) brief.communityBuzz = communityBuzz;
  const stats = normalizeBriefStats(value.stats);
  if (stats) brief.stats = stats;
  if (Array.isArray(value.trace)) {
    const trace: AgentTraceStep[] = [];
    value.trace.forEach((step, index) => {
      const normalized = normalizeTraceStep(step, index);
      if (normalized) trace.push(normalized);
    });
    brief.trace = trace;
  }
  return brief;
}

function normalizeBriefMap(value: unknown): Record<string, TriageBrief> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, TriageBrief> = {};
  for (const [key, item] of safeEntries(value)) {
    const brief = normalizeBrief(item, key);
    if (brief) out[key] = brief;
  }
  return out;
}

function normalizeBriefMapByLang(value: unknown): Record<string, Record<string, TriageBrief>> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, Record<string, TriageBrief>> = {};
  for (const [lang, map] of safeEntries(value)) {
    if (!isPlainRecord(map)) continue;
    out[lang] = normalizeBriefMap(map);
  }
  return out;
}

function normalizeDiscoveryMetadata(value: unknown): DiscoveryMetadata | undefined {
  if (!isPlainRecord(value)) return undefined;
  const meta: DiscoveryMetadata = {
    lastDiscoveryAt: typeof value.lastDiscoveryAt === "string" ? value.lastDiscoveryAt : null,
    requests: Math.max(0, asFiniteNumber(value.requests, 0)),
    cacheHits: Math.max(0, asFiniteNumber(value.cacheHits, 0)),
    remaining:
      typeof value.remaining === "number" && Number.isFinite(value.remaining)
        ? Math.max(0, value.remaining)
        : null,
    degraded: asBoolean(value.degraded, false),
    sourcesUsed: normalizeDiscoverySources(value.sourcesUsed),
    sampledTastemakers: Math.max(0, asFiniteNumber(value.sampledTastemakers, 0)),
    sampledRepos: Math.max(0, asFiniteNumber(value.sampledRepos, 0)),
  };
  if (value.degradedReason === null) {
    meta.degradedReason = null;
  } else if (isOneOf(value.degradedReason, DEGRADED_REASONS)) {
    meta.degradedReason = value.degradedReason;
  }
  return meta;
}

function normalizeUserOrgs(value: unknown): Record<string, string[]> {
  if (!isPlainRecord(value)) return {};
  const out: Record<string, string[]> = {};
  for (const [login, orgs] of safeEntries(value)) {
    if (Array.isArray(orgs)) out[login] = asStringArray(orgs);
  }
  return out;
}

function normalizeTrending(value: unknown): { repoNames: string[]; updatedAt: string | null } {
  const raw = isPlainRecord(value) ? value : {};
  return {
    repoNames: asStringArray(raw.repoNames),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
  };
}

function normalizeDiffSummary(
  value: unknown,
):
  | { newStars: number; newSignals: number; newRepos: number; newConsensus: number; newGems: number }
  | undefined {
  if (!isPlainRecord(value)) return undefined;
  const newStars = Math.max(0, asFiniteNumber(value.newStars, 0));
  return {
    newStars,
    newSignals: Math.max(0, asFiniteNumber(value.newSignals, newStars)),
    newRepos: Math.max(0, asFiniteNumber(value.newRepos, 0)),
    newConsensus: Math.max(0, asFiniteNumber(value.newConsensus, 0)),
    newGems: Math.max(0, asFiniteNumber(value.newGems, 0)),
  };
}

/** A view keeps its name and query when only its id is unsafe; core then derives a new id. */
function normalizeViews(value: unknown[]): AsterismState["savedViews"] {
  return normalizeSavedViews(
    value.map((item) =>
      isPlainRecord(item) && typeof item.id === "string" && isUnsafeKey(item.id)
        ? { ...item, id: undefined }
        : item,
    ),
  );
}

/**
 * Rebuilds a state from untrusted data. Never throws: a damaged field gets its default and a
 * damaged record is dropped, without affecting anything next to it.
 */
function normalizeStateShape(rawInput: unknown): AsterismState {
  const raw: PlainRecord = isPlainRecord(rawInput) ? rawInput : {};

  const summariesByLang = normalizeStringMapByLang(raw.summariesByLang);
  const briefsByLang = normalizeBriefMapByLang(raw.briefsByLang);
  const summaries = normalizeStringMap(raw.summaries);
  const briefs = normalizeBriefMap(raw.briefs);
  const newRepoKeys = Array.isArray(raw.newRepoKeys) ? asStringArray(raw.newRepoKeys) : undefined;
  const newSignalRepos = Array.isArray(raw.newSignalRepos)
    ? asStringArray(raw.newSignalRepos)
    : undefined;
  const demoSeed = typeof raw.demoSeed === "boolean" ? raw.demoSeed : undefined;
  const syncDiffSummary = normalizeDiffSummary(raw.syncDiffSummary);
  const decisionAnnotations = normalizeDecisionAnnotations(raw.decisionAnnotations);

  const state: StarSyncState & GistSyncMetaState = {
    version: 2,
    config: normalizeConfig(raw.config),
    repos: normalizeRepos(raw.repos),
    events: normalizeEvents(raw.events),
    userOrgs: normalizeUserOrgs(raw.userOrgs),
    summaries,
    briefs,
    summariesByLang,
    briefsByLang,
    decisions: normalizeDecisions(raw.decisions),
    suggestions: normalizeSuggestions(raw.suggestions),
    tasteMemory: normalizeTasteMemory(raw.tasteMemory),
    trending: normalizeTrending(raw.trending),
  };
  if (typeof raw.lastDiscoveryAt === "string" || raw.lastDiscoveryAt === null) {
    state.lastDiscoveryAt = raw.lastDiscoveryAt;
  }
  if (isPlainRecord(raw.discoveryMeta)) {
    const discoveryMeta = normalizeDiscoveryMetadata(raw.discoveryMeta);
    if (discoveryMeta) state.discoveryMeta = discoveryMeta;
  }
  if (newRepoKeys !== undefined) {
    state.newRepoKeys = newRepoKeys;
  }
  if (newSignalRepos !== undefined) {
    state.newSignalRepos = newSignalRepos;
  }
  if (demoSeed !== undefined) {
    state.demoSeed = demoSeed;
  }
  if (syncDiffSummary !== undefined) {
    state.syncDiffSummary = syncDiffSummary;
  }
  if (decisionAnnotations !== undefined) {
    state.decisionAnnotations = decisionAnnotations;
  }
  if (Array.isArray(raw.exploreCaptures)) {
    state.exploreCaptures = asStringArray(raw.exploreCaptures).filter((name) => !isUnsafeKey(name));
  }
  const starCollections = normalizeStarCollections(raw.starCollections);
  if (starCollections) state.starCollections = starCollections;
  if (Array.isArray(raw.savedViews)) state.savedViews = normalizeViews(raw.savedViews);
  if (Array.isArray(raw.curationRules)) {
    state.curationRules = normalizeCurationRules(raw.curationRules);
  }
  const repoUsageStatus = normalizeRepoMap<RepoUsageStatus>(raw.repoUsageStatus, (item) =>
    isRepoUsageStatus(item) ? item : undefined,
  );
  if (repoUsageStatus) state.repoUsageStatus = repoUsageStatus;
  const statusUpdatedAt = normalizeRepoMap(raw.repoUsageStatusUpdatedAt, asIsoDate);
  if (statusUpdatedAt) state.repoUsageStatusUpdatedAt = statusUpdatedAt;
  const releaseRadar = normalizeReleaseRadar(raw.releaseRadar);
  if (releaseRadar) state.releaseRadar = releaseRadar;
  const starHistory = normalizeStarHistory(raw.starHistory, { maxRepos: MAX_STORED_HISTORY_REPOS });
  if (Object.keys(starHistory).length > 0) state.starHistory = starHistory;
  const gistSyncMeta = normalizeGistSyncMeta(raw.gistSyncMeta);
  if (gistSyncMeta) state.gistSyncMeta = gistSyncMeta;
  const syncQueue = normalizeSyncQueueState(raw.syncQueue);
  if (syncQueue.items.length > 0) state.syncQueue = syncQueue;
  const starSyncStatus = normalizeStarSyncStatus(raw.starSyncStatus);
  if (starSyncStatus) {
    state.starSyncStatus = starSyncStatus;
  }
  return state;
}

/**
 * Derives whether a legacy (pre-demoSeed-flag) state still contains the demo
 * snapshot.
 *
 * The check is fingerprint-based (demo account, seeded demo decision, demo
 * tastemakers, demo suggestions) instead of a single hand-written marker, so a
 * real live user is never mistaken for a demo user.
 */
export function detectLegacyDemoSeed(state: AsterismState): boolean {
  return hasDemoResidue(state);
}

export interface MigrateStateOptions {
  /**
   * Demo trending seed used to self-heal a persisted demo snapshot that predates
   * the trending seed. Loaded lazily by the app so the snapshot stays out of the
   * main chunk.
   */
  demoTrendingSeed?: DemoTrendingSeed;
  /**
   * Language of a first run. It replaces the one in `raw`, so pass it only when nothing was
   * stored: a saved choice must never be overridden.
   */
  firstRunLocale?: SupportedLocale;
}

/** Sections holding data the user would miss, with the container type each must have. */
const BACKUP_SECTIONS: ReadonlyArray<[string, (value: unknown) => boolean]> = [
  ["config", isPlainRecord],
  ["repos", isPlainRecord],
  ["events", Array.isArray],
  ["decisions", isPlainRecord],
  ["decisionAnnotations", isPlainRecord],
  ["starCollections", Array.isArray],
  ["savedViews", Array.isArray],
  ["curationRules", Array.isArray],
  ["repoUsageStatus", isPlainRecord],
];

/**
 * Validates an imported backup. Damage is isolated: broken records and fields are dropped or
 * defaulted and everything else is restored. Only a file that is not a version 2 backup, or in
 * which no section is readable, is refused, so it cannot replace the library with nothing.
 */
export function validateAndNormalizeImportedState(
  raw: unknown,
  options?: MigrateStateOptions,
):
  | { ok: true; state: AsterismState }
  | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "備份資料最外層必須是 JSON 物件" };
  }
  if (raw.version !== 2) {
    return { ok: false, error: "備份資料 version 必須是 2" };
  }
  const present = BACKUP_SECTIONS.filter(([key]) => raw[key] !== undefined);
  if (present.length > 0 && !present.some(([key, isReadable]) => isReadable(raw[key]))) {
    return { ok: false, error: `備份資料格式錯誤：${present.map(([key]) => key).join("、")} 皆無法讀取` };
  }
  return { ok: true, state: migrateAndNormalizeState(raw as unknown as AsterismState, options) };
}

export function migrateAndNormalizeState(
  raw: AsterismState,
  options: MigrateStateOptions = {},
): AsterismState {
  raw = normalizeStateShape(raw);

  const uiLanguage = options.firstRunLocale ?? normalizeLocale(raw.config.uiLanguage, "zh-TW");
  // One language: older states and backups may hold a different summary language.
  const summaryLang = uiLanguage;
  const hadExcludeCurated = typeof raw.config.gems?.excludeCuratedLists === "boolean";
  const excludeCuratedLists = raw.config.gems?.excludeCuratedLists ?? true;
  const excludeImpractical = raw.config.gems?.excludeImpractical ?? true;

  let nextRepos = raw.repos;
  let nextTrending = raw.trending;

  const summariesByLang: Record<string, Record<string, string>> = raw.summariesByLang
    ? { ...raw.summariesByLang }
    : {};
  if (Object.keys(summariesByLang).length === 0 && raw.summaries && Object.keys(raw.summaries).length > 0) {
    summariesByLang["zh-TW"] = { ...raw.summaries };
  }

  // Self-heal persisted demo snapshots missing the trending seed
  if (raw.config.mode === "demo" && (!nextTrending || nextTrending.repoNames.length === 0)) {
    const seed = options.demoTrendingSeed;
    if (seed) {
      nextRepos = { ...seed.repos, ...raw.repos };
      nextTrending = seed.trending;
      summariesByLang["zh-TW"] = {
        ...seed.summariesZhTw,
        ...(summariesByLang["zh-TW"] ?? {}),
      };
      summariesByLang.en = {
        ...seed.summariesEn,
        ...(summariesByLang.en ?? {}),
      };
    }
  }

  const briefsByLang: Record<string, Record<string, TriageBrief>> = raw.briefsByLang
    ? { ...raw.briefsByLang }
    : {};
  if (Object.keys(briefsByLang).length === 0 && raw.briefs && Object.keys(raw.briefs).length > 0) {
    briefsByLang["zh-TW"] = { ...raw.briefs };
  }

  let nextTasteMemory = raw.tasteMemory;
  const summaryHasAwesome = /\bawesome(?:-lists?)?\b/i.test(raw.tasteMemory?.summary ?? "");
  const hasAutoAwesomePref = (raw.tasteMemory?.preferences ?? []).some(
    (p) => p.origin === "agent" && p.keywords.some((k) => /^awesome(?:-lists?)?$/i.test(k)),
  );
  if (
    raw.config.mode === "demo" &&
    excludeCuratedLists &&
    (!hadExcludeCurated || summaryHasAwesome || hasAutoAwesomePref)
  ) {
    const meLower = raw.config.me.toLowerCase();
    const myRepoNames = raw.events
      .filter((ev) => meLower && ev.login.toLowerCase() === meLower)
      .map((ev) => ev.repo);
    nextTasteMemory = buildHeuristicTasteMemory({
      myRepoNames,
      repos: nextRepos,
      decisions: raw.decisions,
      existing: raw.tasteMemory,
      language: summaryLang,
      excludeCuratedLists: true,
      signalTimestamps: collectSignalTimestamps(raw.events, raw.config.me, raw.decisions),
    });
  }

  const demoSeed =
    typeof raw.demoSeed === "boolean" ? raw.demoSeed : detectLegacyDemoSeed(raw);

  const normalizedState: AsterismState = {
    ...raw,
    demoSeed,
    config: {
      ...raw.config,
      language: summaryLang,
      uiLanguage,
      gems: {
        ...raw.config.gems,
        excludeCuratedLists,
        excludeImpractical,
      },
    },
    repos: nextRepos,
    summariesByLang,
    briefsByLang,
    summaries: summariesByLang[summaryLang] ?? {},
    briefs: briefsByLang[summaryLang] ?? {},
    tasteMemory: nextTasteMemory,
    trending: nextTrending ?? { repoNames: [], updatedAt: null },
  };

  // A legacy live state may still carry demo residue next to real user data.
  // Clean it row by row so no real event, repo, tastemaker or decision is lost.
  if (normalizedState.config.mode === "live" && hasDemoResidue(normalizedState)) {
    return clearDemoDataForLive(normalizedState);
  }
  return normalizedState;
}

/** Star history observations kept per repo once storage is full. */
export const QUOTA_HISTORY_POINTS = 10;
/** Other people's star events kept once storage is full; the user's own stars do not count. */
export const QUOTA_MAX_EVENTS = 2000;

/** 1: duplicate and other-language AI caches. 2: also older star history. 3: also the oldest star events. */
export type QuotaCompactionLevel = 1 | 2 | 3;

function keepLanguage<T>(
  byLang: Record<string, T> | undefined,
  lang: string,
): Record<string, T> | undefined {
  if (!byLang || Object.keys(byLang).every((key) => key === lang)) return byLang;
  return Object.hasOwn(byLang, lang) ? { [lang]: byLang[lang] } : {};
}

function trimHistory(history: AsterismState["starHistory"]): AsterismState["starHistory"] {
  if (!history || Object.values(history).every((points) => points.length <= QUOTA_HISTORY_POINTS)) {
    return history;
  }
  return Object.fromEntries(
    Object.entries(history).map(([repo, points]) => [repo, points.slice(-QUOTA_HISTORY_POINTS)]),
  );
}

function trimEvents(events: StarEvent[], me: string): StarEvent[] {
  const own = me.trim().toLowerCase();
  const others = events
    .map((event, index) => ({ index, login: event.login, at: Date.parse(event.starredAt) || 0 }))
    .filter(({ login }) => !own || login.toLowerCase() !== own);
  if (others.length <= QUOTA_MAX_EVENTS) return events;
  const dropped = new Set(
    others
      .sort((a, b) => b.at - a.at || a.index - b.index)
      .slice(QUOTA_MAX_EVENTS)
      .map(({ index }) => index),
  );
  return events.filter((_, index) => !dropped.has(index));
}

/**
 * Shrinks a normalized state that no longer fits into storage, cheapest loss first. Only data that
 * can be fetched or generated again is touched; the user's stars, decisions, notes, tags,
 * collections, views, curation rules, tracked people, settings and sync queue keep their identity.
 * Pure: untouched fields are shared with the input, which is returned as is when there is nothing
 * to cut.
 */
export function compactStateForQuota(
  state: AsterismState,
  level: QuotaCompactionLevel = 3,
): AsterismState {
  const lang = normalizeLocale(state.config.uiLanguage ?? state.config.language, "zh-TW");
  const next: AsterismState = { ...state };
  const summariesByLang = keepLanguage(state.summariesByLang, lang);
  if (summariesByLang) next.summariesByLang = summariesByLang;
  const briefsByLang = keepLanguage(state.briefsByLang, lang);
  if (briefsByLang) next.briefsByLang = briefsByLang;
  // `summaries` and `briefs` repeat the active language; migration fills them again on load.
  if (summariesByLang?.[lang] && Object.keys(state.summaries).length > 0) next.summaries = {};
  if (briefsByLang?.[lang] && Object.keys(state.briefs).length > 0) next.briefs = {};
  if (level >= 2) {
    const starHistory = trimHistory(state.starHistory);
    if (starHistory) next.starHistory = starHistory;
  }
  if (level >= 3) next.events = trimEvents(state.events, state.config.me);
  const changed = (Object.keys(next) as Array<keyof AsterismState>).some(
    (key) => next[key] !== state[key],
  );
  return changed ? next : state;
}
