import type { CurationRule } from "./curationRules.ts";
import type { SupportedLocale } from "./i18n.ts";
import type { SyncQueueState } from "./syncQueue.ts";
import type { ReleaseRadarHistoryEntry, ReleaseRadarItem } from "./releaseRadar.ts";
import type { SavedLibraryView } from "./savedViews.ts";
import type { RepoUsageStatus, StarCollection } from "./smartLists.ts";
import type { StarHistoryMap } from "./starHistory.ts";

export interface Repo {
  fullName: string;
  description: string;
  language: string;
  stars: number;
  topics: string[];
  createdAt: string;
  pushedAt: string;
  archived: boolean;
  htmlUrl: string;
  /** SPDX license id; absent when unknown or not a recognized license. */
  license?: string;
  // The fields below are absent until GitHub reported them, which is not the same as "none".
  /** Project website; an empty string means that the owner set none. */
  homepage?: string;
  forks?: number;
  /** Open issues and pull requests together, the way GitHub counts them. */
  openIssues?: number;
  isFork?: boolean;
  /** `owner/name` of the repository this one was forked from. */
  parentFullName?: string;
  /** Whether GitHub reports a security policy for the repository (`isSecurityPolicyEnabled`). */
  hasSecurityPolicy?: boolean;
}

export interface StarEvent {
  login: string;
  repo: string;
  starredAt: string;
  starsWhenSeen: number | null;
}

export interface Tastemaker {
  login: string;
  note: string;
  weight: number;
  /** Profile metadata from GitHub; absent until hydrated. */
  displayName?: string;
  avatarUrl?: string;
  bio?: string;
}

export interface ConsensusItem {
  repo: string;
  logins: string[];
  starred: Array<{ login: string; starredAt: string }>;
  firstAt: string;
  lastAt: string;
  score: number;
}

export interface GemItem {
  repo: string;
  login: string;
  starredAt: string;
  starsWhenSeen: number;
}

export interface Affinity {
  login: string;
  shared: number;
  total: number;
  score: number;
}

/**
 * Memory-boost signal carried on data instead of a pre-rendered UI string.
 * Core never emits localized text: it reports the kind plus the raw labels,
 * and the presentation layer localizes it.
 */
export type MemoryBoostKind = "prefer" | "avoid";

export interface MemoryBoost {
  kind: MemoryBoostKind;
  /** Raw preference labels that triggered the boost (not localized). */
  labels: string[];
}

export interface TasteItem {
  repo: string;
  score: number;
  logins: string[];
  because: string[];
  matchedTopics: string[];
  matchKind: "topic" | "similar_repo" | "memory";
  latestStarredAt: string;
  memoryBoost?: MemoryBoost;
}

export interface TrendingItem {
  repo: string;
  scope: "global" | "tailored";
  starsPerDay: number;
  ageDays: number;
  matchedTopics: string[];
  because: string[];
  memoryBoost?: MemoryBoost;
  score: number;
}

export type DiscoverySourceKind =
  | "two_hop"
  | "user_following"
  | "repo_costarrer"
  | "repo_overlap";

export interface DiscoveryReason {
  kind: "vouched_by" | "user_following" | "repo_costarrer" | "repo_overlap" | "repo_author";
  count?: number;
  logins?: string[];
  repos?: string[];
  summary: string;
}

export interface SuggestedPerson {
  login: string;
  followed: boolean;
  costar: number;
  vouched: number;
  overlap: number;
  recent: number;
  /** Verified stars in the last 90 days; absent/null when not checked. */
  recent90dStars?: number | null;
  score: number;
  shared: string[];
  avatarUrl?: string;
  name?: string;
  bio?: string;
  vouchedBy?: string[];
  sources?: DiscoverySourceKind[];
  reasons?: DiscoveryReason[];
  updatedAt?: string;
}

export interface DiscoveryProgress {
  phase: "idle" | "running" | "done" | "error";
  stage?: "user_following" | "two_hop" | "repo_overlap" | "profiles" | "scoring";
  currentTarget?: string;
  completed: number;
  total: number;
  candidatesFound: number;
  requests: number;
  cacheHits: number;
  remaining: number | null;
  degraded: boolean;
  /** Developer-facing fallback text; the UI prefers `messageCode` when present. */
  message: string;
  /** Machine-readable message code; the web layer localizes it per locale. */
  messageCode?: string;
  /** Interpolation params for `messageCode`. */
  messageParams?: Record<string, string | number>;
}

export interface DiscoveryMetadata {
  lastDiscoveryAt: string | null;
  requests: number;
  cacheHits: number;
  remaining: number | null;
  degraded: boolean;
  degradedReason?: "anonymous_budget" | "rate_limit" | "budget_cap" | "partial_errors" | null;
  sourcesUsed: DiscoverySourceKind[];
  sampledTastemakers: number;
  sampledRepos: number;
}

export type DecisionKind = "keep" | "skip";

/**
 * Machine-readable skip reasons.
 *
 * A skip reason is persisted as a code, never as the localized display string,
 * so stored data stays language independent. The presentation layer translates
 * the code for the active locale. Free-text reasons are kept verbatim in
 * `Decision.reason`.
 */
export const SKIP_REASON_CODES = ["duplicate", "stack", "heavy", "notNeeded"] as const;

export type SkipReasonCode = (typeof SKIP_REASON_CODES)[number];

export function isSkipReasonCode(value: unknown): value is SkipReasonCode {
  return (
    typeof value === "string" &&
    (SKIP_REASON_CODES as readonly string[]).includes(value)
  );
}

export interface Decision {
  repo: string;
  decision: DecisionKind;
  decidedAt: string;
  /** Preset skip reason code; localized at display time. */
  reasonCode?: SkipReasonCode;
  /** Free-text reason, stored verbatim. */
  reason?: string;
  note?: string;
  tags?: string[];
  /** Unique id of the user action that produced this decision (undo identity). */
  actionId?: string;
}

/**
 * Note / tags kept for a repository whose decision was undone.
 *
 * Undoing a decision only rolls back the keep/skip state; the user's written
 * note and tags must never be deleted, so they live here until the repo is
 * decided again (at which point they move back onto the new Decision).
 */
export interface DecisionAnnotation {
  note?: string;
  tags?: string[];
}

export interface HealthIssue {
  repo: string;
  kind: "archived" | "stale";
  pushedAt: string;
  daysSincePush: number;
}

export interface EvidenceCitation {
  source: "readme" | "manifest" | "activity" | "library" | "stars";
  label: string;
  excerpt: string;
}

export interface AgentTraceStep {
  step: number;
  action: string;
  input: Record<string, unknown>;
  status: "ok" | "error" | "skipped";
  summary: string;
  durationMs: number;
}

/** What a repository actually is; decides which quality yardstick a brief applies. */
export type RepoKind =
  | "software"
  | "manifesto-or-license"
  | "curated-resource"
  | "research-or-benchmark"
  | "template-or-config";

/** Why a brief came from the local rules although a model was asked. */
export type TriageFallbackReason =
  /** The answer hit the output limit, even after a retry with a larger one. */
  | "output_truncated"
  /** The time or step budget ran out before the model answered. */
  | "budget_exhausted"
  /** The model was retired or unknown, or the key or quota does not allow using it. */
  | "model_unavailable"
  | "llm_output_unparsable"
  /** The provider could not be reached, was overloaded or limited the request rate. */
  | "network_error"
  | "agent_error";

export interface TriageBrief {
  repo: string;
  oneLiner: string;
  verdict: "strong_fit" | "worth_checking" | "caution";
  highlights: string[];
  libraryComparison: string | null;
  healthSignal: string;
  evidence: EvidenceCitation[];
  mode: "agent" | "heuristic";
  /** Set when the agent run could not produce a structured brief. */
  fallbackReason?: TriageFallbackReason;
  /** Short provider error such as "HTTP 404: ...", without credentials. Not kept across reloads. */
  fallbackDetail?: string;
  generatedAt: string;
  model?: string;
  stats?: {
    steps: number;
    toolCalls: number;
    durationMs: number;
    truncatedByBudget?: boolean;
  };
  trace?: AgentTraceStep[];
  repoKind?: RepoKind;
  /** One or two sentences on the event, pain point or breakthrough behind the current attention. */
  whyTrending?: string;
  /** Up to three community discussion focal points (GitHub issues, Hacker News). */
  communityBuzz?: string[];
}

export interface TastePreference {
  id: string;
  label: string;
  kind: "prefer" | "avoid";
  keywords: string[];
  enabled: boolean;
  origin: "agent" | "manual";
}

export interface TasteMemory {
  summary: string;
  preferences: TastePreference[];
  updatedAt: string;
  source: "agent" | "heuristic" | "manual";
}

export interface GemRules {
  minStars: number;
  maxStars: number;
  excludeOwnOrgs: boolean;
  excludePersonal: boolean;
  excludeCuratedLists?: boolean;
  excludeImpractical?: boolean;
  personalPatterns: string[] | null;
  excludeOwners: string[];
}

export type LlmProtocol =
  | "openai-responses"
  | "openai-chat"
  | "anthropic"
  | "gemini"
  | "ollama";

export type LlmProviderPresetId =
  | "openai"
  | "anthropic"
  | "gemini"
  | "deepseek"
  | "minimax"
  | "openrouter"
  | "xai"
  | "ollama"
  | "custom";

export interface LlmConfig {
  providerPreset: LlmProviderPresetId;
  protocol?: LlmProtocol;
  baseUrl: string;
  model: string;
  apiKeyEnv?: string;
  maxTokens: number;
  tokenParam: "max_tokens" | "max_completion_tokens";
  extraJson: string;
}

export interface AgentBudget {
  maxSteps: number;
  maxToolCalls: number;
  timeoutMs: number;
  /** Set by state migrations once stored defaults have been upgraded. */
  defaultsRevision?: number;
}

/** Private gist sync settings. Credentials are never stored here. */
export interface GistSyncConfig {
  gistId?: string;
  lastSyncedAt?: string;
  lastDirection?: "push" | "pull";
  /** A write to this link has succeeded on this device. */
  writeVerified?: boolean;
  /** Device-local credential revision for which write access was confirmed. */
  credentialRevision?: string;
  /** Verified GitHub owner of this private Gist. */
  ownerId?: number;
  /** This link requires a new manual preview and confirmation before it can write. */
  reviewRequired?: boolean;
  /** Validator of the last remote representation applied to this device. */
  etag?: string;
}

/** What the last release check saw for one repository. */
export interface ReleaseRadarSeen {
  /** Null when the repository had no published release. */
  lastSeenTag: string | null;
  previousTag: string | null;
  checkedAt?: string;
  /** The name as GitHub spells it; the key is in lower case. Missing in older data. */
  fullName?: string;
  /** A few recent releases, newest first. Missing in older data. */
  releases?: ReleaseRadarHistoryEntry[];
}

export interface ReleaseRadarState {
  /** Newest first. */
  items: ReleaseRadarItem[];
  /** Keyed by the lowercased `owner/name`. */
  seen: Record<string, ReleaseRadarSeen>;
  lastCheckedAt?: string;
}

export interface AppConfig {
  mode: "demo" | "live";
  me: string;
  language: string;
  uiLanguage?: SupportedLocale;
  tastemakers: Tastemaker[];
  excludedPeople: Record<string, string>;
  /** Lowercased logins removed by the user; GitHub following auto-import skips them. */
  excludedTastemakers?: string[];
  gems: GemRules;
  llm: LlmConfig;
  agentBudget: AgentBudget;
  lastSyncedAt: string | null;
  gistSync?: GistSyncConfig;
  /** Mirror added / removed tracked people to the user's GitHub following. On unless `false`. */
  syncFollowToGithub?: boolean;
  /** Reserved for two-way sync with native GitHub star lists. Off unless `true`. */
  syncListsToGithub?: boolean;
  /** Check the linked private gist on foreground and sync edits in the background. Off by default. */
  autoGistSync?: boolean;
  /** Desktop only: system-wide shortcut that toggles the window. None is registered when unset. */
  desktopGlobalShortcut?: string | null;
}

export interface AsterismState {
  version: number;
  config: AppConfig;
  repos: Record<string, Repo>;
  events: StarEvent[];
  userOrgs: Record<string, string[]>;
  summaries: Record<string, string>;
  briefs: Record<string, TriageBrief>;
  summariesByLang?: Record<string, Record<string, string>>;
  briefsByLang?: Record<string, Record<string, TriageBrief>>;
  decisions: Record<string, Decision>;
  /** Notes / tags preserved after a decision was undone (repo -> annotation). */
  decisionAnnotations?: Record<string, DecisionAnnotation>;
  starCollections?: StarCollection[];
  savedViews?: SavedLibraryView[];
  /** Auto-curation rules, built-in ones included; absent until the user changes one. */
  curationRules?: CurationRule[];
  /** Keyed by the lowercased `owner/name`. */
  repoUsageStatus?: Record<string, RepoUsageStatus>;
  /** When each usage status last changed (same keys); decides which device wins a sync. */
  repoUsageStatusUpdatedAt?: Record<string, string>;
  releaseRadar?: ReleaseRadarState;
  /** Star counts seen by past syncs, one per repo and UTC day. */
  starHistory?: StarHistoryMap;
  suggestions: SuggestedPerson[];
  lastDiscoveryAt?: string | null;
  discoveryMeta?: DiscoveryMetadata;
  tasteMemory: TasteMemory;
  trending?: {
    repoNames: string[];
    updatedAt: string | null;
  };
  /** Repositories the user queued in Explore by hand, newest first; decided ones stay hidden. */
  exploreCaptures?: string[];
  /** True while the built-in demo snapshot data is still present in this state. */
  demoSeed?: boolean;
  newRepoKeys?: string[];
  /** Repo keys that received at least one new star event in the latest sync. */
  newSignalRepos?: string[];
  /** Offline outbox for remote mutations that could not be delivered yet. */
  syncQueue?: SyncQueueState;
  syncDiffSummary?: {
    newStars: number;
    newSignals: number;
    newRepos: number;
    newConsensus: number;
    newGems: number;
  } | null;
}

export interface SyncProgress {
  phase: "idle" | "running" | "done" | "error";
  currentLogin?: string;
  completed: number;
  total: number;
  newEvents: number;
  requests: number;
  cacheHits: number;
  remaining: number | null;
  /** Developer-facing fallback text; the UI prefers `messageCode` when present. */
  message: string;
  /** Machine-readable message code; the web layer localizes it per locale. */
  messageCode?: string;
  /** Interpolation params for `messageCode`. */
  messageParams?: Record<string, string | number>;
  /** Number of logins whose sync failed without aborting the whole run. */
  failedCount?: number;
  /** Logins whose sync failed (403 forbidden, 5xx, malformed JSON, ...). */
  failedLogins?: string[];
}
