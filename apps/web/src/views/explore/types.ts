import type {
  Affinity,
  AsterismState,
  DecisionKind,
  MemoryBoost,
  Repo,
  SkipReasonCode,
  SupportedLocale,
} from "@asterism/core";
import type { ListDensity } from "../../components/ListDensityToggle";
import type { CuratorPreviewLookup } from "../../lib/curatorPreview";
import type { OnboardingStepId } from "../../lib/onboarding";
import type { TopicFilter } from "../../lib/topicFilter";
import type { StarSyncStatus } from "../../store/githubStarSync";

export type ExploreSubTab = "consensus" | "gems" | "for_you" | "trending";
export type TrendingScope = "global" | "tailored";

/** User-tunable Explore thresholds. Lifted to App so badges and rows share one calculation. */
export interface ExploreSettings {
  sinceDays: number | null;
  windowDays: number;
  minTastemakers: number;
  maxGemStars: number;
}

/** Per-tab counts derived from the shared Explore signals. */
export interface ExploreCounts {
  consensus: number;
  gems: number;
  /** Null until the relevance check has run once. */
  forYou: number | null;
  trending: number;
  trendingTailored: number;
}

/**
 * Cheap, view-ready projection of the shared Explore signals. Built by a
 * selector (no core signal calls) so decision changes only filter this view.
 */
export interface ExploreWorkspace {
  /** Rows for the currently active tab only. Empty when Explore is not active. */
  activeRows: UnifiedRow[];
  counts: ExploreCounts;
  myRepos: Set<string>;
  keptRepos: Set<string>;
  /** Taste affinities from the one shared computeTasteDiff call (People + For You). */
  affinities: Affinity[];
}

export interface UnifiedRow {
  repoFullName: string;
  repo: Repo;
  summary: string | null;
  hasBrief: boolean;
  kind: ExploreSubTab;
  starredBy: Array<{ login: string; starredAt: string }>;
  starsWhenSeen?: number;
  starsPerDay?: number;
  ageDays?: number;
  matchedTopics?: string[];
  because?: string[];
  /** Structured boost from core; legacy payloads may still carry the old localized string. */
  memoryBoost?: MemoryBoost | string;
  emphasis: "strong" | "gem" | "normal";
  /** Ranking inputs shown by the "why this repo" breakdown. */
  detail?: SignalDetail;
}

export interface SignalDetail {
  /** Trending: queued by the user with Quick Capture instead of found by the search. */
  captured?: boolean;
  /** Consensus: weighted score and first / last star inside the resonance window. */
  score?: number;
  firstAt?: string;
  lastAt?: string;
  /** Gems: recommending tastemaker's weight and the star ceiling applied. */
  weight?: number;
  minStars?: number;
  maxStars?: number;
  /** Gems: which exclusion filters were switched on. */
  excluded?: Array<"curated" | "personal" | "impractical">;
  /** For You: how core matched the repo. */
  matchKind?: "topic" | "similar_repo" | "memory";
  /** Trending: which ranking produced the row. */
  scope?: TrendingScope;
}

export interface ExploreViewProps {
  state: AsterismState;
  locale: SupportedLocale;
  llmEnabled: boolean;
  summarizing: { active: boolean; done: number; total: number };
  refreshingTrending: boolean;
  onDecide: (repo: string, decision: DecisionKind, reason?: string, reasonCode?: SkipReasonCode) => void;
  onBatchDecide?: (repos: readonly string[], decision: DecisionKind) => void;
  /** Stores the note typed in focus triage next to the decision, keeping the given tags. */
  onUpdateNote?: (repo: string, note: string, tags: string[]) => void;
  /** Row spacing of the list; shared with the Library. */
  density?: ListDensity;
  onDensityChange?: (density: ListDensity) => void;
  /** Undo the most recent decision from the store's undo stack (multi-step). */
  onUndoLast: () => false | Promise<string | undefined>;
  onOpenDrawer: (
    repoFullName: string,
    starredBy: Array<{ login: string; starredAt: string }>,
  ) => void;
  onSummarizeVisible: (repoNames: string[]) => void;
  onRefreshTrending: () => void;
  onGoSettings: () => void;
  onSync: () => void;
  onPullRefresh?: () => Promise<void> | void;
  /** True when a GitHub token is available (manual or via Local Bridge). */
  hasGithubToken?: boolean;
  /** Last sync failure (kept until dismissed or superseded) — rendered as a persistent alert banner. */
  syncError?: string | null;
  syncErrorRateLimited?: boolean;
  syncErrorRetryAt?: string | null;
  /** Optional banner heading override (e.g. "3 位同步失敗"). */
  syncErrorTitle?: string | null;
  syncRetrying?: boolean;
  onDismissSyncError?: () => void;
  /** GitHub star sync record per repo (`useAsterism().starSyncStatus`); shown on kept repos. */
  starSyncStatus?: Record<string, StarSyncStatus>;
  onRetryStarSync?: (repoFullName: string) => void;
  /** Must be referentially stable. Without it the curators of a row have no preview card. */
  getCuratorPreview?: CuratorPreviewLookup;
  /** Asks for the signals of one curator only (from the drawer); reported back once applied. */
  curatorRequest?: string | null;
  onCuratorRequestHandled?: () => void;
  /** Asks for one language or topic only (from the topic trends); reported back once applied. */
  topicRequest?: TopicFilter | null;
  onTopicRequestHandled?: () => void;
  /** Leads to a step of the checklist outside Explore. Without it the checklist is left out. */
  onOnboardingStep?: (step: OnboardingStepId) => void;
  drawerOpen: boolean;
  /** Repo currently shown in the triage drawer (if any). */
  drawerRepoName?: string | null;
  /** Lets the shell drive prev/next + auto-advance of the triage drawer through this list. */
  registerDrawerNavigator?: (navigator: DrawerNavigator | null) => void;
  /** Shared Explore signals / active-tab rows (computed once in App). */
  workspace: ExploreWorkspace;
  settings: ExploreSettings;
  subTab: ExploreSubTab;
  trendingScope: TrendingScope;
  onSubTabChange: (tab: ExploreSubTab) => void;
  onTrendingScopeChange: (scope: TrendingScope) => void;
  onSettingsChange: (patch: Partial<ExploreSettings>) => void;
}

export interface DrawerNavigator {
  /** Open the previous (-1) or next (+1) repo of the visible list in the drawer. */
  navigate: (delta: -1 | 1) => void;
  /**
   * Called right after a decision made inside the drawer. Opens the next undecided repo
   * and returns true, or returns false when the list has no further item.
   */
  advanceFrom: (repoFullName: string) => boolean;
}
