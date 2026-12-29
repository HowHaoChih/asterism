import { flushSync } from "react-dom";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import {
  buildHeuristicBrief,
  computeConsensus,
  computeGems,
  computeTasteFingerprint,
  daysAgoIso,
  fetchGithubStarLists,
  fetchTrendingDiscovery,
  getPendingSyncCount,
  getLocaleOption,
  GIST_SYNC_ERROR_CODES,
  GitHubApiError,
  GitHubClient,
  isCuratedListRepo,
  isStorageConflictError,
  LlmClient,
  loadDemoState,
  loadDemoTrendingSeed,
  ME_SYNC_MAX_PAGES,
  normalizeLocale,
  readGistAccount,
  describeTriageFallback,
  runDeepTriageAgent,
  runTasteReflectionAgent,
  syncAllStars,
  syncStarListsBidirectional,
  upgradeStoredAgentBudget,
  type AppConfig,
  type AsterismState,
  type RecoveryBackupInfo,
  type Decision,
  type DecisionKind,
  type DemoTrendingSeed,
  type DiscoveredPrivateSyncGist,
  type SkipReasonCode,
  type DiscoveryProgress,
  type DrainQueueResult,
  type SupportedLocale,
  type SyncProgress,
  type TastePreference,
  type TriageBrief,
} from "@asterism/core";
import { INITIAL_LOCAL_BRIDGE_STATE, type LocalBridgeState } from "../adapters/bridge";
import { createRuntimeAdapters, type RuntimeAdapters } from "../adapters";
import { notifyDesktopSignals } from "../adapters/tauri";
import { deviceFetch } from "../adapters/githubDeviceLogin";
import { SECRET_PREFIX } from "../adapters/browser";
import { detectBrowserLocale, ensureLocaleLoaded, isLocaleLoaded, t } from "../i18n";
import { downloadTextFile } from "../lib/download";
import { translateError, translateSyncProgress } from "../i18n/coreErrors";
import { localizeImportError } from "../i18n/importErrors";
import {
  dismissSuggestionPersistentState,
  followSuggestionState,
  formatDiscoveryToast,
  hasDiscoverySeeds,
  IDLE_DISCOVERY_PROGRESS,
  runDiscoveryRefresh,
  applySyncWithFollowing,
  fetchAutoFollowing,
  resolveSyncTastemakers,
} from "./discovery";
import { hasMatchingLocalEnvKey, pickBestLocalLlmConfig } from "./localLlm";
import {
  flushAutosave,
  formatBackupRestored,
  registerAutosave,
  takeRestoredFlag,
} from "./backupRestoreFlow";
import { planResetToDemo } from "./dataSafety";
import { requestSafetyConfirm } from "./safetyDialog";
import {
  resolveSyncOutcome,
  syncFailureBannerToastText,
} from "./syncFailures";
import { readStoredUiLanguage, writeStoredUiLanguage } from "./uiLanguageStorage";
import { recordSyncedStars } from "./starHistory";
import { migrateAndNormalizeState } from "./stateMigrations";
import {
  createStarSyncController,
  formatKeptAndSynced,
  formatStarScopeHint,
  getStarSyncStatus,
  isConfirmedStarRemoval,
  isSyncKeepToGithubEnabled,
  type StarSyncCode,
  type StarSyncConfig,
  type StarSyncController,
  type StarSyncResult,
  type StarSyncState,
} from "./githubStarSync";
import {
  createFollowSyncController,
  followSyncKey,
  type FollowBatchSyncResult,
  type FollowSyncAction,
  type FollowSyncController,
  type FollowSyncResult,
  type FollowSyncState,
} from "./githubFollowSync";
import { classifySyncError, rateLimitCodeOf, type SyncErrorState } from "./syncError";
import {
  isTransientSyncFailure,
  runSyncQueueDrain,
} from "./offlineSyncQueue";
import {
  createGithubWriteAuthorization,
  githubAccountId,
  type GithubCredentialProof,
  githubWriteKind,
  githubWriteSwitches,
  listWritePlan,
  type GithubWriteJob,
  type GithubWriteLease,
  type GithubWriteOp,
} from "./githubWriteAuthorization";
import {
  addPreference,
  addTastemakerState,
  appendUndoEntry,
  applyConfigUpdate,
  applyDecision,
  applyDecisionNote,
  applyDecisionNoteEdit,
  applyFollowConfig,
  applyFollowingImportState,
  applyLegacyFollowImport,
  applyLocalLlmProfile as applyLocalLlmProfileState,
  applyRestoreDecision,
  applyStarSyncStatus,
  applyStarterPackState,
  applyUiLanguage,
  applyUndoDecision,
  activationClearsDemo,
  classifyImportedJson,
  clearDemoDataIfSeeded,
  createDecisionActionId,
  createPreImportSnapshot,
  filterDemoEventsForSync,
  isDemoSeedState,
  resolveLiveLogin,
  removePreference,
  removeRepoFromUndoStack,
  removeTastemakerState,
  restoreExcludedPersonState,
  restorePreImportSnapshotState,
  isValidGithubLogin,
  normalizeTastemakerLogin,
  takeUndoEntry,
  togglePreference,
  updateTastemakerWeightState,
  type DecisionNoteEdit,
  type DecisionUndoEntry,
  type SyncDiffSummary,
} from "./stateTransitions";

export type { DecisionUndoEntry } from "./stateTransitions";
import {
  fetchFollowingLogins,
  getStarterPack,
  getStarterPackText,
  MAX_FOLLOWING_IMPORT,
} from "./starterPacks";
import {
  planFollowingImport,
  planSkippedCount,
  planStarterPack,
} from "./coldStart";
import {
  setColdStartBridge,
  type ColdStartBridge,
  type ColdStartFollowingOutcome,
  type ColdStartFollowingPreview,
} from "./coldStartBridge";
import { collectSignalTimestamps } from "../lib/signalTimestamps";
import { publishLibrarySource } from "./librarySource";
import { createGithubSearch, publishGithubSearch } from "./githubSearch";
import { publishPublicStarsReader } from "./publicStars";
import { createReleaseNotesReader, publishReleaseNotesReader } from "./githubReleaseNotesReader";
import { publishStarListsReader } from "./githubStarListsReader";
import { endNoteDraftSession } from "./noteDrafts";
import { isBlankRepo } from "./quickCapture";
import { reposToHydrate } from "./starManager";
import { setSyncBudgetSource } from "./syncBudgetSource";
import { refusedListsSync, useStarManager } from "./useStarManager";
import { rememberGistAutoHistoryReview, rememberGistAutoPending } from "./gistAutoStatus";
import { createGithubCredentialStore } from "./githubCredentialStore";
import {
  discoverSyncGists, getGistAuthorizationRevision, getGistStudioAccess, invalidateGistDiscovery, limitToRunningGistPermission,
  noteWithdrawnGistPermission, restoreAfterImport, retireRestoredGistWork,
  type GistDiscoveryResult, type PreImportSnapshot,
} from "./gistStudioAccess";
import { rememberUncertainGistCreate } from "./gistCreateRecovery";
import { clearGistSyncJournal } from "./gistSyncJournal";
import { GIST_CREDENTIAL_CHANGED_KEY, hasVerifiedGistWrite, isGistCredentialPending, readGistCredentialRevision } from "./gistAutoStatus";
import { requireGistReview, removeLegacyGistPushes, withoutGist } from "./gistSyncMeta";

export interface ToastMessage {
  id: number;
  text: string;
  undoRepo?: string;
  undoRunId?: string;
  kind?: "info" | "error";
  persist?: boolean;
  /** Offer a "Reload" action (another tab committed newer data). */
  reload?: boolean;
  /** Offer exporting the current in-memory (unsaved) state. */
  exportUnsaved?: boolean;
  keepAgain?: () => boolean;
  starRecovery?: string;
  /** A recovery error that a later confirmed star in the same session makes stale. */
  unresolvedStar?: { repo: string; signal: AbortSignal };
}

export interface ToastOptions {
  undoRepo?: string;
  undoRunId?: string;
  kind?: "info" | "error";
  persist?: boolean;
  reload?: boolean;
  exportUnsaved?: boolean;
  keepAgain?: () => boolean;
  starRecovery?: string;
}

interface DecisionUndoTarget {
  repo: string;
  onCommit?: () => false | string | void;
}

type BatchKeep = (rateLimited: boolean) => ReturnType<StarSyncController["keep"]>;

export interface FollowingImportProgress {
  active: boolean;
  completed: number;
  total: number;
  message: string;
}

export type ImportJsonOutcome =
  | { ok: true; kind: "backup" | "legacy" }
  | { ok: false; error: string };

export const MAX_UNDO_STACK = 20;

/**
 * Resolves the GitHub login a sync should run for.
 *
 * The demo account placeholder is only dropped while the state still is the
 * demo session. A live user whose own GitHub login equals the demo account
 * name keeps it, so their own stars can be synced.
 */
export function resolveSyncMe(state: AsterismState, me: string | undefined): string {
  return resolveLiveLogin(state, me);
}

const IDLE_FOLLOWING_IMPORT: FollowingImportProgress = {
  active: false,
  completed: 0,
  total: 0,
  message: "",
};

type LocalizedStrings = Record<SupportedLocale, string>;

function localized(locale: SupportedLocale, strings: LocalizedStrings): string {
  return strings[locale] ?? strings["zh-TW"];
}

function cloneDecision(decision: Decision): Decision {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(decision);
    } catch {
      // fall through to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(decision)) as Decision;
}

function formatPersistenceError(locale: SupportedLocale, detail: string): string {
  return localized(locale, {
    "zh-TW": `本機儲存失敗，請檢查瀏覽器空間：${detail}`,
    "zh-CN": `本地存储失败，请检查浏览器空间：${detail}`,
    en: `Failed to save locally. Check browser storage space: ${detail}`,
    ja: `ローカル保存に失敗しました。ブラウザの空き容量を確認してください：${detail}`,
    ko: `로컬 저장에 실패했습니다. 브라우저 저장 공간을 확인하세요: ${detail}`,
  });
}

/** Drops the user's own star event of one repository. */
function removeOwnStarEvent(state: AsterismState, me: string, fullName: string): AsterismState {
  const login = me.trim().toLowerCase();
  const repo = fullName.trim().toLowerCase();
  const events = state.events.filter(
    (ev) => ev.login.toLowerCase() !== login || ev.repo.toLowerCase() !== repo,
  );
  return events.length === state.events.length ? state : { ...state, events };
}

const activeRunTokens = new WeakMap<object, symbol>();

/**
 * Shared epoch-guarded async runner: enforces a synchronous in-flight lock and
 * discards stale write-backs after a reset/import bumped the generation. The
 * lock is always released when the task settles, even if the epoch changed,
 * without clobbering a newer run that already acquired the lock.
 */
export async function runEpochGuardedTask<T>(params: {
  lockRef: { current: boolean };
  generationRef: { current: number };
  task: (epoch: number) => Promise<T>;
  onResult: (result: T, epoch: number) => void;
  onError: (err: unknown, epoch: number) => void;
}): Promise<void> {
  if (params.lockRef.current) return;
  params.lockRef.current = true;
  const token = Symbol("epoch-guarded-task");
  activeRunTokens.set(params.lockRef, token);
  const epoch = params.generationRef.current;
  try {
    const result = await params.task(epoch);
    if (params.generationRef.current !== epoch) return;
    params.onResult(result, epoch);
  } catch (err) {
    if (params.generationRef.current !== epoch) return;
    params.onError(err, epoch);
  } finally {
    if (activeRunTokens.get(params.lockRef) === token) {
      activeRunTokens.delete(params.lockRef);
      params.lockRef.current = false;
    }
  }
}

/** Localized "new repos / new signals / ..." detail for a completed sync. */
export function formatSyncSuccessDetail(
  locale: SupportedLocale,
  diff: SyncDiffSummary | null | undefined,
): string | null {
  if (!diff) return null;
  return t(locale, "toast.syncSummaryDetail", {
    newRepos: diff.newRepos,
    newSignals: diff.newSignals ?? diff.newStars,
    newConsensus: diff.newConsensus,
    newGems: diff.newGems,
  });
}

/** Whether a sync found something worth a desktop notification; the user's own stars are not. */
export function hasNotifiableSignals(
  diff: SyncDiffSummary | null | undefined,
  newEvents: readonly { login: string }[],
  me: string,
): boolean {
  if (!diff) return false;
  if (diff.newConsensus > 0 || diff.newGems > 0) return true;
  const meLower = me.trim().toLowerCase();
  return diff.newSignals > 0 && newEvents.some((ev) => ev.login.toLowerCase() !== meLower);
}

function formatStarterPackUnknown(locale: SupportedLocale): string {
  return localized(locale, {
    "zh-TW": "找不到指定的 Starter Pack。",
    "zh-CN": "找不到指定的 Starter Pack。",
    en: "Starter Pack not found.",
    ja: "指定された Starter Pack が見つかりません。",
    ko: "지정한 Starter Pack을 찾을 수 없습니다.",
  });
}

function formatFollowingStart(locale: SupportedLocale, username: string): string {
  return localized(locale, {
    "zh-TW": `正在匯入 @${username} 的 GitHub following（最多 ${MAX_FOLLOWING_IMPORT} 位）…`,
    "zh-CN": `正在导入 @${username} 的 GitHub following（最多 ${MAX_FOLLOWING_IMPORT} 位）…`,
    en: `Importing @${username}'s GitHub following (up to ${MAX_FOLLOWING_IMPORT})…`,
    ja: `@${username} の GitHub following を読み込み中（最大 ${MAX_FOLLOWING_IMPORT} 名）…`,
    ko: `@${username}의 GitHub following을 가져오는 중입니다 (최대 ${MAX_FOLLOWING_IMPORT}명)…`,
  });
}

function formatFollowingFailed(locale: SupportedLocale, detail: string): string {
  return localized(locale, {
    "zh-TW": `匯入 GitHub following 失敗：${detail}`,
    "zh-CN": `导入 GitHub following 失败：${detail}`,
    en: `Failed to import GitHub following: ${detail}`,
    ja: `GitHub following のインポートに失敗しました：${detail}`,
    ko: `GitHub following 가져오기 실패: ${detail}`,
  });
}

function formatPreImportRestored(locale: SupportedLocale): string {
  return localized(locale, {
    "zh-TW": "已還原匯入前的狀態。",
    "zh-CN": "已恢复导入前的状态。",
    en: "Restored the state from before the import.",
    ja: "インポート前の状態に戻しました。",
    ko: "가져오기 전 상태로 복원했습니다.",
  });
}

// Browser + Vite local bridge, or native Tauri v2 ports when running in the desktop shell.
// Kept across hot reloads of this module: the storage port holds the revision it last read, and
// a fresh one would have its next save refused as outdated.
const runtime: RuntimeAdapters =
  (import.meta.hot?.data.runtime as RuntimeAdapters | undefined) ?? createRuntimeAdapters();
if (import.meta.hot) import.meta.hot.data.runtime = runtime;
import.meta.hot?.dispose(() => void flushAutosave());
const { storage, secrets, http } = runtime;
const nativeDeviceFetch = deviceFetch(http);

const IDLE_SYNC: SyncProgress = {
  phase: "idle",
  completed: 0,
  total: 0,
  newEvents: 0,
  requests: 0,
  cacheHits: 0,
  remaining: null,
  message: "",
};

function formatTrendingToast(
  locale: SupportedLocale,
  kind: "done" | "error",
  detail: number | string,
): string {
  if (kind === "done") {
    return t(locale, "toast.trendingUpdated", { count: detail });
  }
  return t(locale, "toast.trendingFailed", { error: String(detail) });
}

function collectTopReposForSummary(st: AsterismState, limit = 20): string[] {
  const meLower = st.config.me.toLowerCase();
  const mine = new Set<string>();
  const tmSet = new Set(st.config.tastemakers.map((tm) => tm.login));
  const tmEvents = [];
  let latestTs = "";

  for (const ev of st.events) {
    if (ev.starredAt > latestTs) latestTs = ev.starredAt;
    if (meLower && ev.login.toLowerCase() === meLower) mine.add(ev.repo);
    else if (tmSet.has(ev.login)) tmEvents.push(ev);
  }

  const exclude = new Set<string>([...mine, ...Object.keys(st.decisions)]);
  const anchor = st.config.mode === "demo" && latestTs ? new Date(latestTs) : new Date();
  const sinceIso = daysAgoIso(90, anchor);
  const weights = Object.fromEntries(st.config.tastemakers.map((tm) => [tm.login, tm.weight]));

  const excludeCuratedLists = st.config.gems.excludeCuratedLists ?? true;
  const excludeImpractical = st.config.gems.excludeImpractical ?? true;

  const consensus = computeConsensus(tmEvents, {
    windowDays: 14,
    minTastemakers: 2,
    weights,
    excludeRepos: exclude,
    sinceIso,
    repos: st.repos,
    excludeCuratedLists,
  });
  const gems = computeGems(tmEvents, {
    minStars: st.config.gems.minStars,
    maxStars: st.config.gems.maxStars,
    excludeRepos: exclude,
    sinceIso,
    excludePersonal: st.config.gems.excludePersonal,
    excludeCuratedLists,
    excludeImpractical,
    personalPatterns: st.config.gems.personalPatterns,
    excludeOwners: st.config.gems.excludeOwners,
    userOrgs: st.userOrgs,
    excludeOwnOrgs: st.config.gems.excludeOwnOrgs,
    repos: st.repos,
    now: anchor,
  });

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of consensus) {
    if (st.repos[item.repo] && !seen.has(item.repo)) {
      seen.add(item.repo);
      out.push(item.repo);
    }
    if (out.length >= limit) return out;
  }
  for (const item of gems) {
    if (st.repos[item.repo] && !seen.has(item.repo)) {
      seen.add(item.repo);
      out.push(item.repo);
    }
    if (out.length >= limit) return out;
  }
  return out;
}

/** One more than the reader renders, so it can tell that a README was cut. */
const README_PREVIEW_CHARS = 40_001;

/** The newest 1,000 public stars of somebody else; one request per 100. */
const PUBLIC_STARS_MAX_PAGES = 10;
const isOnline = () => navigator.onLine !== false;

function credentialProof(account: Awaited<ReturnType<typeof readGistAccount>> | undefined): GithubCredentialProof | undefined {
  if (!account) return;
  return account.ok
    ? { accountId: githubAccountId(Number(account.id)) }
    : { revoked: account.error.status === 401, retryAfterReconnect: isOnline() };
}

function clearWriteReceipts(state: AsterismState): AsterismState {
  if (!("starSyncStatus" in state)) return state;
  const { starSyncStatus: _status, ...data } = state as StarSyncState;
  return data;
}

function decisionBasis(decision?: Decision): string {
  return decision ? JSON.stringify([decision.decision, decision.decidedAt, decision.actionId ?? ""]) : "";
}

function repoDecision(state: AsterismState, repo: string): Decision | undefined {
  return state.decisions[repo] ?? Object.values(state.decisions).find((decision) => decision.repo.toLowerCase() === repo.toLowerCase());
}

function applyWriteSettings(state: AsterismState, settings: StarSyncConfig): AsterismState {
  const clean = clearWriteReceipts(state);
  const previous = clean.config as StarSyncConfig;
  if (previous.syncKeepToGithub === settings.syncKeepToGithub &&
      previous.syncFollowToGithub === settings.syncFollowToGithub &&
      previous.syncListsToGithub === settings.syncListsToGithub) return clean;
  return { ...clean, config: settings };
}

export function useAsterism() {
  // Lightweight placeholder until hydration decides between persisted state and
  // the lazily-loaded demo snapshot; the App shows a skeleton until then.
  const [state, setState] = useState<AsterismState>(() =>
    migrateAndNormalizeState({} as AsterismState, {
      firstRunLocale: readStoredUiLanguage() ?? detectBrowserLocale(),
    }),
  );
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => publishLibrarySource(state), [state]);
  const [localeRevision, setLocaleRevision] = useState(0);
  const [githubToken, setGithubTokenState] = useState("");
  const githubCredentials = useMemo(() => createGithubCredentialStore(secrets), []);
  const credentialAttemptRef = useRef(0);
  const liveGithubTokenRef = useRef("");
  const verifiedGithubLoginRef = useRef<string | undefined>(undefined);
  /** The same id once its token is the current one. Every other change of the token clears it. */
  const verifiedGithubIdRef = useRef<number | undefined>(undefined);
  const [gistCredential, setGistCredential] = useState(() => ({
    controller: new AbortController(),
    allowInjected: false,
    revision: readGistCredentialRevision(),
  }));
  const liveGistCredentialRef = useRef(gistCredential);
  const deviceGistChoicesRef = useRef<GistDiscoveryResult | null>(null);
  const [llmApiKey, setLlmApiKeyState] = useState("");
  const [localBridge, setLocalBridge] = useState<LocalBridgeState>(INITIAL_LOCAL_BRIDGE_STATE);
  const [syncProgress, setSyncProgress] = useState<SyncProgress>(IDLE_SYNC);
  const [summarizing, setSummarizing] = useState<{ active: boolean; done: number; total: number }>({
    active: false,
    done: 0,
    total: 0,
  });
  const [triagingRepo, setTriagingRepo] = useState<string | null>(null);
  const [reflecting, setReflecting] = useState(false);
  const [refreshingTrending, setRefreshingTrending] = useState(false);
  const [discoveryProgress, setDiscoveryProgress] =
    useState<DiscoveryProgress>(IDLE_DISCOVERY_PROGRESS);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [undoStack, setUndoStack] = useState<DecisionUndoEntry[]>([]);
  const [lastSyncErrorInfo, setLastSyncErrorInfo] = useState<SyncErrorState | null>(null);
  const [canRestorePreImport, setCanRestorePreImport] = useState(false);
  const [followingImportProgress, setFollowingImportProgress] =
    useState<FollowingImportProgress>(IDLE_FOLLOWING_IMPORT);
  /** Session only, keyed by the lowercased login. */
  const [followSyncStatus, setFollowSyncStatus] = useState<FollowSyncState>({});
  const followSyncStatusRef = useRef(followSyncStatus);
  followSyncStatusRef.current = followSyncStatus;
  const toastTimer = useRef<number | null>(null);
  const unmountedRef = useRef(false);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const stateRef = useRef(state);
  stateRef.current = state;
  const undoStackRef = useRef<DecisionUndoEntry[]>(undoStack);
  undoStackRef.current = undoStack;
  const preImportSnapshotRef = useRef<PreImportSnapshot | null>(null);
  const committedConfigRef = useRef(state.config);
  useLayoutEffect(() => {
    const before = committedConfigRef.current;
    committedConfigRef.current = state.config;
    if (preImportSnapshotRef.current) noteWithdrawnGistPermission(preImportSnapshotRef.current, before, state.config);
  }, [state.config]);
  // Unsaved notes end with the account or mode, at once and wherever the reader is.
  const noteOwner = `${state.config.mode}\n${state.config.me.trim().toLowerCase()}`;
  useLayoutEffect(() => endNoteDraftSession, [noteOwner]);
  const summarizeRunIdRef = useRef(0);
  const generationRef = useRef(0);
  const syncInFlightRef = useRef(false);
  /** The running star sync and the account it was started for. */
  const syncRunRef = useRef<{ controller: AbortController; me: string } | null>(null);
  const drainInFlightRef = useRef<AbortSignal | null>(null);
  const followingImportInFlightRef = useRef(false);
  const pendingFollowingRef = useRef<
    | { username: string; logins: string[]; total: number; truncated: boolean }
    | null
  >(null);
  /** The state produced by hydration; saving is skipped until the state moves past it. */
  const hydratedStateRef = useRef<AsterismState | null>(null);
  /** Set once a save was refused because another tab holds newer data; cleared by reloading. */
  const storageConflictRef = useRef(false);
  const [recoveryBackups, setRecoveryBackups] = useState<RecoveryBackupInfo[]>([]);
  const hydratedRef = useRef(hydrated);
  hydratedRef.current = hydrated;
  const [githubWriteStorageIssue, setGithubWriteStorageIssue] = useState<"storage" | "locks" | null>(null);
  const [githubWriteRefusal, setGithubWriteRefusal] = useState<{
    kind: "star" | "follow" | "lists"; reason: "unauthorized" | "missing_scope";
  } | null>(null);
  const [githubWrites] = useState(() => {
    const authority = createGithubWriteAuthorization(
      http,
      () => !unmountedRef.current && hydratedRef.current && stateRef.current.config.mode === "live",
      () => {
        if (unmountedRef.current) return;
        setFollowSyncStatus({});
        setState((prev) => applyWriteSettings(prev, authority.project(prev.config)));
      },
      (issue) => { if (!unmountedRef.current) setGithubWriteStorageIssue(issue); },
      (kind, reason, url) => {
        if (unmountedRef.current) return;
        if (kind === "star" && reason === "missing_scope") {
          const repo = new URL(url).pathname.match(/^\/user\/starred\/([^/]+\/[^/]+)$/)?.[1];
          if (repo) setState((prev) => applyStarSyncStatus(prev, repo, "missing_scope"));
        }
        setGithubWriteRefusal({ kind, reason });
      },
      MAX_UNDO_STACK,
    );
    return authority;
  });
  const [, refreshWriteQueue] = useState(0);
  const noticeWriteQueue = useCallback(() => refreshWriteQueue((version) => version + 1), []);
  const previousIntentState = useRef<AsterismState | undefined>(undefined);
  const publishedWriteIntents = useRef(new Map<string, GithubWriteOp>());
  const importedSkips = useRef(new Map<string, string>());
  const importIntentTransition = useRef<"suspend" | "resume" | undefined>(undefined);
  useLayoutEffect(() => {
    if (!hydrated) return;
    const previous = previousIntentState.current;
    previousIntentState.current = state;
    if (!previous) return;
    const published = publishedWriteIntents.current;
    publishedWriteIntents.current = new Map();
    const record = (kind: "follow_user" | "unfollow_user", target: string) => {
      if (published.get(`follow:${target}`) !== kind) githubWrites.recordIntent(kind, target);
    };
    if (previous.config.tastemakers !== state.config.tastemakers) {
      const before = new Set(previous.config.tastemakers.map(({ login }) => followSyncKey(login)));
      const after = new Set(state.config.tastemakers.map(({ login }) => followSyncKey(login)));
      for (const login of before) if (!after.has(login)) record("unfollow_user", login);
      for (const login of after) if (!before.has(login)) record("follow_user", login);
    }
    if (previous.decisions !== state.decisions) {
      const before = new Map(Object.values(previous.decisions).map((row) => [row.repo.toLowerCase(), row]));
      const after = new Map(Object.values(state.decisions).map((row) => [row.repo.toLowerCase(), row]));
      for (const repo of new Set([...before.keys(), ...after.keys()])) {
        const prior = before.get(repo);
        const next = after.get(repo);
        const basis = decisionBasis(next);
        const from = decisionBasis(prior);
        if (from === basis) continue;
        const keep = next?.decision === "keep";
        const kind = keep ? "star_repo" : "unstar_repo";
        if (published.get(`star:${repo}`) === kind) continue;
        if (next?.decision === "skip") importedSkips.current.set(repo, basis);
        else importedSkips.current.delete(repo);
        const transition = importIntentTransition.current;
        void githubWrites.recordStarDecision(repo, kind, basis, {
          from,
          transition: keep ? (transition === "resume" ? transition : undefined)
            : (transition === "suspend" && prior?.decision === "keep" ? transition : "skip"),
        })
          .then(noticeWriteQueue);
      }
    }
    const plan = listWritePlan(state.starCollections);
    if (plan !== listWritePlan(previous.starCollections)) void githubWrites.publishListsPlan(plan);
  }, [githubWrites, hydrated, noticeWriteQueue, state]);
  const persistTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const pendingSavesRef = useRef(0);
  /** Set by a user action whose result must not wait for the debounce. */
  const saveNowRef = useRef(false);
  const setStateNow = useCallback((next: SetStateAction<AsterismState>) => {
    saveNowRef.current = true;
    setState(next);
  }, []);

  const uiLanguage: SupportedLocale = useMemo(
    () => normalizeLocale(state.config.uiLanguage, "zh-TW"),
    [state.config.uiLanguage],
  );
  const summaryLanguage: SupportedLocale = useMemo(
    () => normalizeLocale(state.config.language, "zh-TW"),
    [state.config.language],
  );

  const activeSummaries = useMemo<Record<string, string>>(
    () => state.summariesByLang?.[summaryLanguage] ?? {},
    [state.summariesByLang, summaryLanguage],
  );
  const activeBriefs = useMemo<Record<string, TriageBrief>>(
    () => state.briefsByLang?.[summaryLanguage] ?? {},
    [state.briefsByLang, summaryLanguage],
  );

  // Sync <html lang="..."> and document.title with active UI language. Until hydration the
  // placeholder language is a guess, so index.html's own lang and neutral title stay.
  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.lang = uiLanguage;
    if (isLocaleLoaded(uiLanguage)) document.title = t(uiLanguage, "app.title");
  }, [hydrated, localeRevision, uiLanguage]);

  // Safety net for language changes that bypass setUiLanguage (e.g. an imported
  // config): load the dictionary, then re-render so memoized rows pick it up.
  useEffect(() => {
    if (isLocaleLoaded(uiLanguage)) return;
    let active = true;
    void ensureLocaleLoaded(uiLanguage)
      .then(() => {
        if (active) setLocaleRevision((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [uiLanguage]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      githubWrites.dispose();
      syncRunRef.current?.controller.abort();
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    };
  }, [githubWrites]);

  useEffect(() => {
    const verify = () => { void githubWrites.verify(); };
    const observe = (event: StorageEvent) => {
      githubWrites.observeStorage(event.key);
      if (githubWrites.observesJournal(event.key)) noticeWriteQueue();
    };
    window.addEventListener("online", verify);
    window.addEventListener("offline", githubWrites.noteOffline);
    window.addEventListener("storage", observe);
    return () => {
      window.removeEventListener("online", verify);
      window.removeEventListener("offline", githubWrites.noteOffline);
      window.removeEventListener("storage", observe);
    };
  }, [githubWrites, noticeWriteQueue]);

  const showToast = useCallback((text: string, undoRepoOrOptions?: string | ToastOptions) => {
    // Work that settles after unmounting must not start a timer nobody clears.
    if (unmountedRef.current) return;
    const opts: ToastOptions =
      typeof undoRepoOrOptions === "string"
        ? { undoRepo: undoRepoOrOptions }
        : (undoRepoOrOptions ?? {});
    const kind = opts.kind ?? "info";
    const persist = opts.persist ?? kind === "error";
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast({
      id: Date.now(),
      text,
      ...(opts.undoRepo ? { undoRepo: opts.undoRepo } : {}),
      ...(opts.undoRunId ? { undoRunId: opts.undoRunId } : {}),
      ...(opts.reload ? { reload: true } : {}),
      ...(opts.exportUnsaved ? { exportUnsaved: true } : {}),
      ...(opts.keepAgain ? { keepAgain: opts.keepAgain } : {}),
      ...(opts.starRecovery ? { starRecovery: opts.starRecovery } : {}),
      kind,
      persist,
    });
    if (!persist) {
      toastTimer.current = window.setTimeout(() => setToast(null), 4200);
    }
  }, []);

  const showErrorToast = useCallback(
    (text: string) => {
      showToast(text, { kind: "error", persist: true });
    },
    [showToast],
  );
  useEffect(() => {
    if (githubWriteStorageIssue) {
      showErrorToast(t(uiLanguage, githubWriteStorageIssue === "locks" ? "settings.github.writeLocks" : "settings.github.writeStorage"));
    }
  }, [githubWriteStorageIssue, showErrorToast, uiLanguage]);
  useEffect(() => {
    if (!githubWriteRefusal) return;
    const { kind, reason } = githubWriteRefusal;
    const nextStep = t(uiLanguage, reason === "missing_scope"
      ? "settings.github.writePermission" : "settings.github.writeAuthorization");
    const explanation = reason !== "missing_scope" ? ""
      : kind === "star" ? formatStarScopeHint(uiLanguage)
      : kind === "lists" ? t(uiLanguage, "settings.github.listsSyncMissingScope") : "";
    showErrorToast(explanation ? `${explanation} ${nextStep}` : nextStep);
    setGithubWriteRefusal(null);
  }, [githubWriteRefusal, showErrorToast, uiLanguage]);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setToast(null);
  }, []);

  const bumpGeneration = useCallback(() => {
    generationRef.current += 1;
    githubWrites.invalidate();
    setFollowSyncStatus({});
    setState(clearWriteReceipts);
    syncRunRef.current?.controller.abort();
    syncRunRef.current = null;
    syncInFlightRef.current = false;
    followingImportInFlightRef.current = false;
    summarizeRunIdRef.current += 1;
    setSummarizing({ active: false, done: 0, total: 0 });
    setFollowingImportProgress(IDLE_FOLLOWING_IMPORT);
    setDiscoveryProgress(IDLE_DISCOVERY_PROGRESS);
    setSyncProgress(IDLE_SYNC);
    setLastSyncErrorInfo(null);
    return generationRef.current;
  }, [githubWrites]);

  /**
   * Stops the running star sync together with its requests and discards what it fetched, without
   * an error message. Returns false when none is running.
   */
  const cancelSync = useCallback((): boolean => {
    const run = syncRunRef.current;
    if (!run) return false;
    run.controller.abort();
    syncRunRef.current = null;
    syncInFlightRef.current = false;
    setSyncProgress(IDLE_SYNC);
    return true;
  }, []);

  // Stars fetched for one account must not land in the library of another.
  const { me: currentMe } = state.config;
  useEffect(() => {
    const run = syncRunRef.current;
    if (run && run.me.trim().toLowerCase() !== currentMe.trim().toLowerCase()) cancelSync();
  }, [cancelSync, currentMe]);

  const dismissSyncError = useCallback(() => {
    setLastSyncErrorInfo(null);
    setSyncProgress((prev) => (prev.phase === "error" ? IDLE_SYNC : prev));
  }, []);

  const clearUndoStack = useCallback(() => {
    undoStackRef.current = [];
    setUndoStack([]);
  }, []);

  const flushPersist = useCallback(async (ensureDurable = false) => {
    if (!hydratedRef.current) return false;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    // After a conflict nothing is written until the user reloads (no repeated toasts).
    if (storageConflictRef.current) return false;
    if (!dirtyRef.current && !(ensureDurable && pendingSavesRef.current > 0)) return true;
    dirtyRef.current = false;
    pendingSavesRef.current += 1;
    try {
      await storage.saveState(stateRef.current);
      return true;
    } catch (err) {
      dirtyRef.current = true;
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      if (isStorageConflictError(err)) {
        // Another tab committed newer data: nothing was overwritten and the unsaved changes
        // were stored as a recovery backup. Pause autosave and ask for a reload.
        storageConflictRef.current = true;
        showToast(t(lang, "error.storage.conflict"), {
          kind: "error",
          persist: true,
          reload: true,
          exportUnsaved: true,
        });
        return false;
      }
      const msg = err instanceof Error ? err.message : String(err);
      showErrorToast(formatPersistenceError(lang, msg));
      return false;
    } finally {
      pendingSavesRef.current -= 1;
    }
  }, [showErrorToast, showToast]);

  /**
   * For a page or component that is going away: an asynchronous save may not finish, so unsaved
   * changes are also journaled synchronously.
   */
  const saveBeforeLeaving = useCallback(() => {
    if (!hydratedRef.current || storageConflictRef.current) return;
    if (!dirtyRef.current && pendingSavesRef.current === 0) return;
    storage.journalUnsaved?.(stateRef.current);
    void flushPersist();
  }, [flushPersist]);

  useEffect(() => saveBeforeLeaving, [saveBeforeLeaving]);

  useEffect(
    () =>
      registerAutosave({
        flush: flushPersist,
        // Same as after a conflict: this window holds outdated data until it reloads.
        stop: () => {
          storageConflictRef.current = true;
        },
      }),
    [flushPersist],
  );

  // Hydrate persisted state, local secrets, and probe Local Bridge on mount
  useEffect(() => {
    // Fast Refresh runs effects again but keeps the state: reading storage now would put an
    // older snapshot over what is on screen.
    if (hydratedRef.current) return;
    let active = true;
    const epoch = generationRef.current;
    const credentialAttempt = credentialAttemptRef.current;
    const session = liveGistCredentialRef.current;
    const bootCheck = new AbortController();
    const cancelBootCheck = () => bootCheck.abort();
    session.controller.signal.addEventListener("abort", cancelBootCheck, { once: true });
    const credentialIsCurrent = () => !session.controller.signal.aborted && session.revision === readGistCredentialRevision();
    (async () => {
      const [saved, { credential: ghTok, revision: writeCredentialRevision, waited }, llmKey, bridge] = await Promise.all([
        storage.loadState(),
        githubWrites.loadCredential(githubCredentials.load),
        secrets.getSecret("llm_api_key").catch(() => ""),
        runtime.bootstrap(),
      ]);
      if (!active) return;
      if (generationRef.current !== epoch) {
        // A reset/import happened before hydration finished; never overwrite it with old persisted state.
        setHydrated(true);
        return;
      }

      http.setBridgeState(bridge);
      setLocalBridge(bridge);
      setLlmApiKeyState(llmKey);

      let nextRaw: AsterismState;
      let demoTrendingSeed: DemoTrendingSeed | undefined;
      // A snapshot recovered with missing sections (even `version`) is still real data:
      // keep what exists and let normalization fill the gaps, instead of discarding it for the demo.
      const savedSnapshot = saved as (AsterismState & { version?: number }) | null;
      const recovered =
        savedSnapshot && savedSnapshot.version === 2
          ? savedSnapshot
          : savedSnapshot && savedSnapshot.version === undefined && Object.keys(savedSnapshot).length > 0
            ? ({ ...savedSnapshot, version: 2 } as AsterismState)
            : null;
      if (recovered) {
        nextRaw = recovered;
        // Self-heal old persisted demo states that predate the trending seed.
        // Only then (or when entering demo mode fresh) do we fetch the snapshot chunk.
        if (
          nextRaw.config?.mode === "demo" &&
          (!nextRaw.trending || nextRaw.trending.repoNames.length === 0)
        ) {
          try {
            demoTrendingSeed = await loadDemoTrendingSeed();
          } catch {
            // Keep going with the unhealed state if the lazy chunk cannot load.
          }
          if (!active) return;
          if (generationRef.current !== epoch) {
            setHydrated(true);
            return;
          }
        }
      } else {
        try {
          nextRaw = await loadDemoState();
        } catch (err) {
          if (!active) return;
          const msg = err instanceof Error ? err.message : String(err);
          showErrorToast(msg);
          setHydrated(true);
          return;
        }
        if (!active) return;
        if (generationRef.current !== epoch) {
          setHydrated(true);
          return;
        }
      }

      // Only a store that is truly empty follows the browser; saved states keep their language.
      let nextState = migrateAndNormalizeState(nextRaw, {
        ...(demoTrendingSeed ? { demoTrendingSeed } : {}),
        ...(saved ? {} : { firstRunLocale: detectBrowserLocale() }),
      });

      // a synchronously stored language choice wins over config.uiLanguage.
      // This override stays in memory only during hydration: hydratedStateRef is set
      // to the same object below, so the 10D autosave never writes on hydration.
      const storedUiLanguage = readStoredUiLanguage();
      if (storedUiLanguage && storedUiLanguage !== nextState.config.uiLanguage) {
        nextState = applyUiLanguage(nextState, storedUiLanguage);
      }

      // Make the persisted UI language dictionary available before the first
      // hydrated paint so non-default locales never flash zh-TW.
      await ensureLocaleLoaded(normalizeLocale(nextState.config.uiLanguage, "zh-TW")).catch(() => {});
      if (!active) return;
      if (generationRef.current !== epoch) {
        setHydrated(true);
        return;
      }

      // Auto-select detected local LLM profile/provider when no manual key is set
      // and the current LLM config does not already match a detected local env var.
      if (bridge.available && !llmKey.trim() && !hasMatchingLocalEnvKey(nextState.config.llm, bridge)) {
        const autoLlm = pickBestLocalLlmConfig(bridge);
        if (autoLlm) {
          nextState = {
            ...nextState,
            config: {
              ...nextState.config,
              llm: autoLlm,
            },
          };
        }
      }

      const savedLink = nextState.config.gistSync;
      const canCheckAccount = Boolean(ghTok) || (ghTok !== null && bridge.available && bridge.hasGithubToken);
      const pendingCredential = isGistCredentialPending(session.revision);
      let account: Awaited<ReturnType<typeof readGistAccount>> | undefined;
      if (savedLink?.ownerId && canCheckAccount && credentialIsCurrent() && !pendingCredential) {
        // Release hydration even if the transport does not settle an aborted request.
        const cancelled = new Promise<undefined>((resolve) => {
          bootCheck.signal.addEventListener("abort", () => resolve(undefined), { once: true });
        });
        account = await Promise.race([cancelled, readGistAccount(http, { token: ghTok || undefined, signal: bootCheck.signal })]);
      }
      if (!active) return;
      if (generationRef.current !== epoch) {
        setHydrated(true);
        return;
      }
      const staleCredential = !credentialIsCurrent();
      const unavailable = account?.ok === false &&
        (account.error.code === GIST_SYNC_ERROR_CODES.networkError || account.error.code === GIST_SYNC_ERROR_CODES.rateLimit);
      const mismatch = Boolean(savedLink?.gistId && !staleCredential && !pendingCredential &&
        !unavailable && (!account?.ok || Number(account.id) !== savedLink.ownerId));
      const outdatedApproval = hasVerifiedGistWrite(savedLink) && (savedLink?.credentialRevision ?? null) !== session.revision;
      const review = staleCredential || pendingCredential || unavailable || outdatedApproval;
      const restored = retireRestoredGistWork(nextState);
      nextState = restored.state;
      if (mismatch) {
        clearGistSyncJournal();
        nextState = withoutGist(nextState);
      } else if (review) {
        nextState = requireGistReview(nextState);
      }
      if (restored.uncertainCreate) {
        showToast(t(normalizeLocale(nextState.config.uiLanguage, "zh-TW"), "settings.gist.error.createUnknown"));
      }

      const restoredDesktopBackup = takeRestoredFlag();
      if (restoredDesktopBackup) {
        void githubWrites.publishListsPlan(listWritePlan(nextState.starCollections));
        for (const decision of Object.values(nextState.decisions)) {
          if (decision.decision === "keep") await githubWrites.reconcileRestoredKeep(decision.repo, decisionBasis(decision));
        }
      }

      if (!active) return;
      if (generationRef.current !== epoch) {
        setHydrated(true);
        return;
      }
      const superseded = staleCredential || !credentialIsCurrent();
      if ((!superseded || waited) && credentialAttemptRef.current === credentialAttempt) {
        // Both scopes can use the same verified id for the exact loaded token.
        // A fresh read after waiting for a save can adopt the write credential
        // without reviving the Gist consent of the superseded boot snapshot.
        const proof = ghTok && !superseded ? credentialProof(account) : undefined;
        const adopted = githubWrites.restoreCredential(ghTok ?? "", writeCredentialRevision, proof);
        liveGithubTokenRef.current = adopted ? (ghTok ?? "") : "";
        if (!proof) void githubWrites.verify();
        setGithubTokenState(liveGithubTokenRef.current);
        const session = { ...liveGistCredentialRef.current, allowInjected: adopted && ghTok !== null && !pendingCredential && !superseded };
        liveGistCredentialRef.current = session;
        setGistCredential(session);
      }
      if (superseded) nextState = requireGistReview(nextState);
      const withWriteSettings = applyWriteSettings(nextState, githubWrites.project(nextState.config));
      importedSkips.current = new Map(Object.values(withWriteSettings.decisions)
        .filter(({ decision }) => decision === "skip")
        .map((decision) => [decision.repo.toLowerCase(), decisionBasis(decision)]));
      // A superseded window must not persist its boot snapshot over the active window.
      hydratedStateRef.current = saved && (superseded || pendingCredential || (!restored.retired && !mismatch && !review))
        ? withWriteSettings : null;
      storage.acknowledgeHydratedState?.(withWriteSettings);
      setState(withWriteSettings);
      setHydrated(true);
      // Surface (never auto-merge) recovery backups left by an earlier tab conflict.
      try {
        const backups = (await storage.listRecoveryBackups?.()) ?? [];
        if (active && backups.length > 0) {
          setRecoveryBackups(backups);
          const lang = normalizeLocale(nextState.config.uiLanguage, "zh-TW");
          showToast(t(lang, "toast.recoveryBackupsFound", { count: backups.length }));
        }
      } catch {
        // recovery listing is best effort
      }
      if (active && restoredDesktopBackup) {
        showToast(formatBackupRestored(normalizeLocale(nextState.config.uiLanguage, "zh-TW")));
      }
    })();
    return () => {
      active = false;
      session.controller.signal.removeEventListener("abort", cancelBootCheck);
      cancelBootCheck();
    };
  }, [githubWrites, showToast]);

  const refreshLocalBridge = useCallback(async () => {
    const bridge = await runtime.bootstrap();
    http.setBridgeState(bridge);
    setLocalBridge(bridge);
    if (bridge.available) {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const count = bridge.detectedEnvVars.length + (bridge.hasGithubToken ? 1 : 0);
      const ollamaSuffix = bridge.ollamaModels.length
        ? t(lang, "toast.bridgeOllamaSuffix", { count: bridge.ollamaModels.length })
        : "";
      showToast(t(lang, "toast.bridgeRefreshed", { count, ollamaSuffix }));
    }
  }, [showToast]);

  // Persist state asynchronously whenever it changes after hydration (500ms debounce)
  useEffect(() => {
    if (!hydrated) return;
    if (state === hydratedStateRef.current) return;
    if (storageConflictRef.current) return;
    dirtyRef.current = true;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    const delay = saveNowRef.current ? 0 : 500;
    saveNowRef.current = false;
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      void flushPersist();
    }, delay);
    return () => {
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, [state, hydrated, flushPersist]);

  // Flush pending writes immediately when the tab becomes hidden or is being closed.
  useEffect(() => {
    if (!hydrated) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        void flushPersist();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", saveBeforeLeaving);
    window.addEventListener("beforeunload", saveBeforeLeaving);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", saveBeforeLeaving);
      window.removeEventListener("beforeunload", saveBeforeLeaving);
    };
  }, [hydrated, flushPersist, saveBeforeLeaving]);

  const commitGithubCredential = useCallback(
    ({ token, login, deviceAccountId, verifiedAccountId, gistRevision }: {
      token: string; login?: string; deviceAccountId?: number; verifiedAccountId?: number; gistRevision?: string;
    }) => {
      const changed = token !== liveGithubTokenRef.current;
      // Names prove nothing, they can change hands. Unsaved notes stay only when GitHub gave the
      // same account id for the token before and for this one.
      const confirmedId = deviceAccountId;
      const sameAccount = confirmedId !== undefined && confirmedId === verifiedGithubIdRef.current;
      const link = stateRef.current.config.gistSync;
      const unlink = Boolean(link?.gistId && gistRevision !== undefined && verifiedAccountId !== link.ownerId);
      if ((changed || login) && !sameAccount) endNoteDraftSession();
      verifiedGithubIdRef.current = confirmedId;
      verifiedGithubLoginRef.current = login;
      if (gistRevision !== undefined) {
        rememberUncertainGistCreate(stateRef.current);
        bumpGeneration();
        liveGistCredentialRef.current.controller.abort();
        const session = { controller: new AbortController(), allowInjected: Boolean(token), revision: gistRevision };
        liveGistCredentialRef.current = session;
        setGistCredential(session);
        deviceGistChoicesRef.current = null;
        rememberGistAutoPending();
        rememberGistAutoHistoryReview();
        if (unlink) clearGistSyncJournal();
        const snapshot = preImportSnapshotRef.current;
        if (snapshot) {
          // Undoing the import must not bring back what only the sign-in before this one allowed.
          const snapshotOwner = snapshot.state.config.gistSync?.ownerId;
          snapshot.accountChanged ||= !confirmedId || (snapshotOwner !== undefined && confirmedId !== snapshotOwner) || !sameAccount;
          snapshot.authorization = null;
        }
      }
      liveGithubTokenRef.current = token;
      setGithubTokenState(token);
      flushSync(() => setStateNow((prev) => {
        const next = unlink ? withoutGist(prev)
          : gistRevision !== undefined ? requireGistReview(removeLegacyGistPushes(prev)) : prev;
        if (!login) return next;
        return {
          ...next,
          config: { ...next.config, mode: "live", me: login },
        };
      }));
    },
    [bumpGeneration, setStateNow],
  );

  const persistGithubCredential = useCallback(async (
    token: string, source: "device" | "manual", check: () => void, identity?: { login: string; accountId?: number },
  ) => {
    // Publish both revision fences under the same credential lock before
    // changing the durable secret shared by GitHub writes and Gist.
    await githubWrites.withCredentialChange(async (writeRevision) => {
      check();
      const priorSession = liveGistCredentialRef.current;
      const previousGistRevision = readGistCredentialRevision();
      const rotateGist = !!identity || token !== liveGithubTokenRef.current || priorSession.controller.signal.aborted ||
        priorSession.revision !== previousGistRevision || isGistCredentialPending(previousGistRevision);
      const account = !identity && rotateGist && token && stateRef.current.config.gistSync?.ownerId
        ? await readGistAccount(http, { token }) : undefined;
      check();
      const proof = identity ? { accountId: identity.accountId, retryAfterReconnect: !identity.accountId } : credentialProof(account);
      const gistRevision = rotateGist ? crypto.randomUUID() : undefined;
      const pendingGist = gistRevision ? `pending:${gistRevision}` : previousGistRevision;
      await githubCredentials.save(token, source, check, () => {
        if (readGistCredentialRevision() !== pendingGist) throw new Error("Credential change superseded.");
        githubWrites.commitCredential(writeRevision, token, proof);
        if (gistRevision) {
          try { localStorage.setItem(GIST_CREDENTIAL_CHANGED_KEY, gistRevision); }
          catch (error) { githubWrites.replace(""); throw error; }
        }
        commitGithubCredential({
          token, login: identity?.login, deviceAccountId: identity?.accountId, verifiedAccountId: proof?.accountId, gistRevision,
        });
        if (!proof) void githubWrites.verify();
      }, () => {
        if (readGistCredentialRevision() !== previousGistRevision) throw new Error("Credential change superseded.");
        if (!gistRevision) return;
        // Invalidate durable approvals before touching the secret or the browser session marker.
        localStorage.setItem(GIST_CREDENTIAL_CHANGED_KEY, `pending:${gistRevision}`);
        priorSession.controller.abort();
        invalidateGistDiscovery();
      });
    });
  }, [commitGithubCredential, githubCredentials, githubWrites, http]);

  const setGithubToken = useCallback(
    async (value: string, deviceLogin = false) => {
      const attempt = ++credentialAttemptRef.current;
      const check = () => {
        if (credentialAttemptRef.current !== attempt) throw new Error("Credential change superseded.");
      };
      const token = value.trim();
      const source = deviceLogin ? "device" : "manual";
      githubWrites.replace("");
      try {
        await persistGithubCredential(token, source, check);
      } catch (error) {
        // Manual saves are fire-and-forget from Settings.
        if (deviceLogin) throw error;
        if (attempt === credentialAttemptRef.current) {
          const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
          showErrorToast(t(lang, "settings.github.writeStorage"));
        }
      }
    },
    [persistGithubCredential, githubWrites, showErrorToast],
  );

  useEffect(() => {
    const changedElsewhere = (event: StorageEvent) => {
      if (event.key !== GIST_CREDENTIAL_CHANGED_KEY && event.key !== `${SECRET_PREFIX}github_token` &&
        event.key !== `${SECRET_PREFIX}github_device_session` && event.key !== null) return;
      const revision = readGistCredentialRevision();
      const session = liveGistCredentialRef.current;
      // Read the live value: storage notifications about older writes can arrive after a new sign-in.
      if (session.controller.signal.aborted || (session.revision === revision &&
        (event.key === GIST_CREDENTIAL_CHANGED_KEY || revision !== null))) return;
      session.controller.abort();
      invalidateGistDiscovery();
      // Require this window to adopt a credential explicitly or on reload before syncing again.
      if (hydratedRef.current) flushSync(() => setStateNow((prev) => withoutGist(prev)));
    };
    window.addEventListener("storage", changedElsewhere);
    return () => window.removeEventListener("storage", changedElsewhere);
  }, [setStateNow]);

  const setLlmApiKey = useCallback(async (val: string) => {
    setLlmApiKeyState(val);
    await secrets.setSecret("llm_api_key", val);
  }, []);

  const updateConfig = useCallback((updater: (cfg: AppConfig) => AppConfig) => {
    const current = githubWrites.project(stateRef.current.config);
    const candidate = updater(current);
    if (current.mode !== candidate.mode) githubWrites.invalidate();
    if (!githubWrites.setPermissions(githubWriteSwitches(current), githubWriteSwitches(candidate))) {
      const locale = normalizeLocale(current.uiLanguage, "zh-TW");
      if (githubWrites.storageIssue) {
        showErrorToast(t(locale, githubWrites.storageIssue === "locks" ? "settings.github.writeLocks" : "settings.github.writeStorage"));
      }
      else {
        void githubWrites.verify(true);
        showToast(t(locale, "settings.github.writeAuthorization"));
      }
    }
    setStateNow((prev) => {
      const next = applyConfigUpdate(prev, (config) => githubWrites.project(updater(config)));
      const id = next.config.gistSync?.gistId;
      if (id === prev.config.gistSync?.gistId) return next;
      const detached = withoutGist(next);
      return id ? requireGistReview({
        ...detached, config: { ...detached.config, gistSync: { gistId: id } },
      }) : detached;
    });
  }, [githubWrites, setStateNow, showErrorToast, showToast]);

  const connectGitHubDevice = async (rawToken: string, signal: AbortSignal): Promise<string> => {
    const token = rawToken.trim();
    const attempt = ++credentialAttemptRef.current;
    const epoch = generationRef.current;
    const check = () => {
      signal.throwIfAborted();
      if (credentialAttemptRef.current !== attempt || generationRef.current !== epoch) {
        throw new Error("GitHub sign-in superseded.");
      }
    };
    check();
    if (!token) throw new Error("GitHub account verification failed.");
    githubWrites.replace("");
    const client = new GitHubClient({ http, token });
    const { data } = await client.getJson<{ login?: string; id?: number }>("https://api.github.com/user", undefined, {
      signal,
      retryNetwork: false,
    });
    check();
    const login = data?.login;
    // Without a valid id the sign-in goes on; it only cannot vouch for unsaved notes.
    if (typeof login !== "string" || !/^[a-z0-9-]{1,39}$/i.test(login)) {
      throw new Error("GitHub account verification failed.");
    }
    await persistGithubCredential(token, "device", check, { login, accountId: githubAccountId(data?.id) });
    return login;
  };

  const discoverDeviceSyncGists = async (token: string): Promise<DiscoveredPrivateSyncGist[]> => {
    const session = liveGistCredentialRef.current;
    const epoch = generationRef.current;
    const selectedToken = token.trim();
    if (!selectedToken || liveGithubTokenRef.current !== selectedToken ||
      isGistCredentialPending(session.revision) || session.revision !== readGistCredentialRevision()) return [];
    deviceGistChoicesRef.current = null;
    const result = await discoverSyncGists({
      http, token: selectedToken, signal: session.controller.signal,
      getGeneration: () => generationRef.current,
      getLinkGeneration: () => getGistStudioAccess()?.getLinkGeneration?.() ?? 0,
      getState: () => stateRef.current,
      setState: setStateNow,
    }, { onlyUnlinked: true });
    if (generationRef.current !== epoch || session !== liveGistCredentialRef.current) return [];
    if (result.gists.length === 1 && !result.select(result.gists[0].id)) {
      throw { code: "gist_sync.superseded" };
    }
    if (result.gists.length > 1) deviceGistChoicesRef.current = result;
    return result.gists;
  };

  const selectDeviceSyncGist = (id: string) => deviceGistChoicesRef.current?.select(id) ?? false;

  const setSyncKeepToGithub = useCallback((enabled: boolean) => {
    updateConfig((config) => ({ ...config, syncKeepToGithub: enabled }));
  }, [updateConfig]);

  const starScopeHintShownRef = useRef(false);
  const onKeepSettled = useCallback((repo: string, code: StarSyncCode) => {
    const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
    if (code === "missing_scope" && !starScopeHintShownRef.current) {
      starScopeHintShownRef.current = true;
      showToast(formatStarScopeHint(lang), { undoRepo: repo, persist: true });
    } else if (code === "ok" && toastRef.current?.undoRepo === repo) {
      // Only upgrade this repo's own "saved" toast, never cover a newer message.
      showToast(formatKeptAndSynced(lang, repo), repo);
    }
  }, [showToast]);
  /**
   * Schedules a remote write that could not be delivered yet, so a dropped connection
   * never loses a keep, a follow or a list change.
   */
  const singleRetries = useRef(new Map<string, { lease: GithubWriteLease; job: GithubWriteJob }>());
  const enqueueSync = useCallback(async (lease: GithubWriteLease, kind: Exclude<GithubWriteOp, "sync_lists">, target: string,
    stillCurrent: () => boolean = () => true) => {
    const current = githubWrites.intentGuard(kind, target);
    const job = await githubWrites.enqueue(lease, kind, target, undefined, { stillPlanned: stillCurrent });
    if (job && lease.isCurrent() && current() && stillCurrent()) {
      singleRetries.current.set(`${githubWriteKind(kind)}:${job.target}`, { lease, job });
    }
    noticeWriteQueue();
  }, [githubWrites, noticeWriteQueue]);
  const discardSync = useCallback((kind: GithubWriteOp, target: string, only?: GithubWriteOp, current?: () => boolean) => {
    const key = `${githubWriteKind(kind)}:${target.trim().toLowerCase()}`;
    if (!only || singleRetries.current.get(key)?.job.kind === only) singleRetries.current.delete(key);
    void githubWrites.discard(kind, target, only, current).then((discarded) => { if (discarded) noticeWriteQueue(); });
  }, [githubWrites, noticeWriteQueue]);
  const recordWriteIntent = useCallback((kind: "follow_user" | "unfollow_user", target: string, changesLocalState = false) => {
    githubWrites.recordIntent(kind, target);
    // The same transition observed at render must not supersede an intervening edit in another tab.
    if (changesLocalState) publishedWriteIntents.current.set(`${githubWriteKind(kind)}:${target.trim().toLowerCase()}`, kind);
  }, [githubWrites]);

  const reportWriteQueueFull = useCallback(() => {
    const locale = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
    showErrorToast(t(locale, "settings.github.writeQueueFull"));
  }, [showErrorToast]);

  const starSyncRef = useRef<{ lease: GithubWriteLease; controller: StarSyncController } | null>(null);
  const getStarSync = useCallback(() => {
    const lease = githubWrites.capture("star");
    if (!lease) return;
    if (starSyncRef.current?.lease.signal === lease.signal) return starSyncRef.current;
    const controller = createStarSyncController({
      http: githubWrites.foregroundHttp(lease, "star", reportWriteQueueFull),
      recoveryLimit: MAX_UNDO_STACK * 2,
      hasUnconfirmedPut: (repo) => githubWrites.hasUnconfirmedStarPut(lease, repo),
      intentGuard: (repo, action) => githubWrites.intentGuard(action === "star" ? "star_repo" : "unstar_repo", repo),
      onIntent: (repo, action, onlyObsoleteStar, current) => discardSync(action === "star" ? "star_repo" : "unstar_repo", repo,
        action === "star" ? "unstar_repo" : onlyObsoleteStar ? "star_repo" : undefined,
        () => lease.isCurrent() && current?.() !== false),
      rememberStarClaim: (repo, stillCurrent) => githubWrites.rememberStarClaim(lease, repo, stillCurrent),
      readStarClaim: (repo) => githubWrites.starClaim(lease, repo),
      captureStarRemoval: (repo) => githubWrites.captureStarRemoval(lease, repo),
      hasPendingUnstar: (repo) => githubWrites.hasPendingUnstar(lease, repo),
      getContext: () => ({ enabled: lease.isCurrent(), live: lease.isCurrent(), token: lease.token }),
      onStatus: (repo, status) => setState((prev) => lease.isCurrent() ? applyStarSyncStatus(prev, repo, status) : prev),
      onKeepSettled: (repo, code) => { if (lease.isCurrent()) onKeepSettled(repo, code); },
      settleKeep: async (repo, code, current) => {
        if (code === "ok") {
          const removed = await githubWrites.discard("star_repo", repo, "star_repo", current);
          if (removed && current()) singleRetries.current.delete(`star:${repo.trim().toLowerCase()}`);
          noticeWriteQueue();
        } else if (isTransientSyncFailure("star", code)) await enqueueSync(lease, "star_repo", repo, current);
      },
      onFailure: (repo, action, code) => {
        if (isTransientSyncFailure("star", code)) void enqueueSync(lease, action === "star" ? "star_repo" : "unstar_repo", repo);
      },
    });
    return starSyncRef.current = { lease, controller };
  }, [discardSync, enqueueSync, githubWrites, noticeWriteQueue, onKeepSettled, reportWriteQueueFull]);

  /**
   * Removes a star on GitHub because the user asked for it, then drops it from the local
   * library. A Keep decision and its notes stay.
   */
  const unstarFromGithub = useCallback(async (fullName: string): Promise<StarSyncResult> => {
    const sync = getStarSync();
    const current = await githubWrites.recordExplicitUnstar(fullName, decisionBasis(repoDecision(stateRef.current, fullName)));
    if (!sync) return { code: "no_token", status: 0 };
    if (!current || !sync.lease.isCurrent()) return { code: "aborted", status: 0 };
    const { me } = stateRef.current.config;
    const result = await sync.controller.unstarExplicitly(fullName, false, current);
    if (!sync.lease.isCurrent() || !current()) return { code: "aborted", status: 0 };
    if (result.code === "ok") setState((prev) => sync.lease.isCurrent() && current() ? removeOwnStarEvent(prev, me, fullName) : prev);
    return result;
  }, [getStarSync, githubWrites]);

  const followSyncRef = useRef<{ lease: GithubWriteLease; controller: FollowSyncController } | null>(null);
  const getFollowSync = useCallback(() => {
    const lease = githubWrites.capture("follow");
    if (!lease) return;
    if (followSyncRef.current?.lease.signal === lease.signal) return followSyncRef.current.controller;
    const controller = createFollowSyncController({
      http: githubWrites.foregroundHttp(lease, "follow", reportWriteQueueFull),
      intentGuard: (login, action) => githubWrites.intentGuard(action === "follow" ? "follow_user" : "unfollow_user", login),
      onIntent: (login, action) => discardSync(action === "follow" ? "follow_user" : "unfollow_user", login),
      getContext: () => ({ live: lease.isCurrent(), syncEnabled: lease.isCurrent(), token: lease.token }),
      onEntry: (key, entry) => setFollowSyncStatus((prev) => {
        if (!lease.isCurrent()) return prev;
        if (entry) return { ...prev, [key]: entry };
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }),
      onFailure: (login, action, code) => {
        if (isTransientSyncFailure("follow", code)) void enqueueSync(lease, action === "follow" ? "follow_user" : "unfollow_user", login);
      },
    });
    followSyncRef.current = { lease, controller };
    return controller;
  }, [discardSync, enqueueSync, githubWrites, reportWriteQueueFull]);

  /** For when the tracked list is replaced: queued follows belong to the old one. */
  const resetFollowSync = useCallback(() => {
    followSyncRef.current?.controller.cancel();
    setFollowSyncStatus({});
  }, []);

  const isMe = useCallback(
    (login: string) => followSyncKey(login) === followSyncKey(stateRef.current.config.me),
    [],
  );

  /** Mirrors a local add / remove to GitHub in the background. */
  const mirrorFollow = useCallback(
    (login: string, action: FollowSyncAction) => {
      if (isMe(login)) return;
      recordWriteIntent(action === "follow" ? "follow_user" : "unfollow_user", login, true);
      void getFollowSync()?.request(login, action);
    },
    [getFollowSync, isMe, recordWriteIntent],
  );

  /** Follows everyone tracked locally who is not followed on GitHub yet. Never unfollows. */
  const syncAllFollowingToGithub = useCallback((): Promise<FollowBatchSyncResult> => {
    const logins = stateRef.current.config.tastemakers
      .map((tm) => tm.login)
      .filter((login) => !isMe(login));
    const sync = getFollowSync();
    if (!sync) {
      return Promise.resolve({
        ok: false,
        total: logins.length,
        synced: [],
        alreadyFollowing: [],
        failed: [],
        remaining: logins,
        stopped: "not_authenticated",
      });
    }
    const lease = followSyncRef.current?.lease;
    for (const login of logins) recordWriteIntent("follow_user", login);
    return sync.followAll(logins, { onlyMissing: true }).then((result) =>
      lease?.isCurrent() ? result : { ...result, ok: false, stopped: "aborted" });
  }, [getFollowSync, isMe, recordWriteIntent]);

  const undoEpoch = useRef(0);
  const pendingUndo = useRef<Promise<string | undefined> | undefined>(undefined);
  const decide = useCallback(
    (repo: string, decision: DecisionKind, reason?: string, reasonCode?: SkipReasonCode,
      scheduleKeep?: (keep: BatchKeep) => void, starRecovery?: string) => {
      undoEpoch.current++;
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const existingDecision = stateRef.current.decisions[repo];
      const decidedAt = new Date().toISOString();
      const actionId = createDecisionActionId();
      const nextReasonCode = reasonCode ?? existingDecision?.reasonCode;
      const nextReason = reasonCode ? undefined : reason?.trim() || existingDecision?.reason;
      const applied: Decision = {
        repo,
        decision,
        decidedAt,
        ...(nextReasonCode ? { reasonCode: nextReasonCode } : {}),
        reason: nextReason,
        note: existingDecision?.note,
        tags: existingDecision?.tags,
        actionId,
      };
      const entry: DecisionUndoEntry = {
        repo,
        previous: existingDecision ? cloneDecision(existingDecision) : null,
        at: decidedAt,
        applied: cloneDecision(applied),
      };
      const nextStack = appendUndoEntry(undoStackRef.current, entry, MAX_UNDO_STACK);
      undoStackRef.current = nextStack;
      setUndoStack(nextStack);
      const kind = decision === "keep" ? "star_repo" : "unstar_repo";
      publishedWriteIntents.current.set(`star:${repo.toLowerCase()}`, kind);
      importedSkips.current.delete(repo.toLowerCase());
      setStateNow((prev) => applyDecision(prev, repo, decision, reason, decidedAt, actionId, reasonCode));
      if (starRecovery) showToast(t(lang, "explore.starSync.pending"), { starRecovery, persist: true });
      else showToast(t(lang, decision === "keep" ? "toast.keptRepo" : "toast.skippedRepo", { repo }), repo);
      if (decision === "keep" || existingDecision?.decision === "keep" || githubWrites.hasSharedStarDecision(repo)) {
        const sync = decision === "keep" ? getStarSync() : undefined;
        const basis = decisionBasis(applied);
        const published = githubWrites.recordStarDecision(repo, kind, basis, { transition: decision === "skip" ? "skip" : undefined, track: !!sync });
        const run: BatchKeep = async (rateLimited) => {
          const current = await published;
          noticeWriteQueue();
          if (!sync?.lease.isCurrent() || !current?.()) return;
          if (!rateLimited) {
            if (!starRecovery) return sync.controller.keep(repo, false, basis, current);
            const result = await sync.controller.keep(repo, false, basis, current, { notify: false });
            return sync.lease.isCurrent() && current() ? result : undefined;
          }
          await enqueueSync(sync.lease, "star_repo", repo, current);
          setState((prev) => sync.lease.isCurrent() && current() ? applyStarSyncStatus(prev, repo, "rate_limit") : prev);
        };
        if (starRecovery) {
          void run(false).then((code) => {
            const locale = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
            const text = code === "ok" ? t(locale, "explore.starSync.synced")
              : code === "rate_limit" ? t(locale, "settings.github.queueRateLimited")
                : t(locale, "settings.github.keepAgainUnconfirmed");
            const unresolvedStar = sync && code !== "ok" ? { repo: repo.toLowerCase(), signal: sync.lease.signal } : undefined;
            setToast((previous) => previous?.starRecovery === starRecovery ? { ...previous, text, unresolvedStar } : previous);
          });
        } else if (scheduleKeep && sync) scheduleKeep(run);
        else void run(false);
      }
    },
    [enqueueSync, getStarSync, githubWrites, noticeWriteQueue, showToast],
  );

  const decideBatch = useCallback(async (repos: readonly string[], decision: DecisionKind) => {
    const keeps: BatchKeep[] = [];
    for (const repo of repos) decide(repo, decision, undefined, undefined, (keep) => keeps.push(keep));
    let rateLimited = false;
    for (const keep of keeps) {
      const result = await keep(rateLimited);
      if (result === "rate_limit") rateLimited = true;
    }
  }, [decide]);

  const restoreDecision = useCallback(async (
    repo: string, current: Decision | undefined, previous: Decision | null, stillCurrent: () => boolean,
    commitStack: () => false | string | void, remove = false,
  ) => {
    const from = decisionBasis(current);
    const to = decisionBasis(previous ?? undefined);
    const kind = previous?.decision === "keep" ? "star_repo" : current?.decision === "keep" ? "unstar_repo" : undefined;
    const sync = kind ? getStarSync() : undefined;
    const keptAnnotation = !remove && (!!current?.note?.trim() || current?.tags?.some((tag) => tag.trim()));
    let committed = false;
    const target = repo.toLowerCase();
    const importedSkip = !kind && current?.decision === "skip" && importedSkips.current.get(target) === from;
    await githubWrites.undoStarDecision(repo, from, to, kind,
      () => stillCurrent() && decisionBasis(repoDecision(stateRef.current, repo)) === from,
      (authorized, suspended) => {
        publishedWriteIntents.current.set(`star:${target}`, kind ?? "unstar_repo");
        importedSkips.current.delete(target);
        const presentation = flushSync(() => {
          setStateNow((prev) => remove ? applyUndoDecision(prev, repo) : applyRestoreDecision(prev, repo, previous));
          return commitStack();
        });
        committed = true;
        const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
        if (presentation !== false) {
          const text = keptAnnotation ? t(lang, "toast.restoredRepoNoteKept", { repo }) : t(lang, "toast.restoredRepo", { repo });
          showToast(text, typeof presentation === "string" ? { undoRunId: presentation } : undefined);
        }
        if (sync?.lease.isCurrent() && authorized) {
          if (kind === "star_repo") {
            if (current?.decision !== "skip" || suspended) sync.controller.restoreKeep(repo, from, to, authorized, suspended);
          } else void sync.controller.undoKeep(repo, false, from, authorized);
        }
      }, importedSkip, previous?.decision === "skip",
    );
    noticeWriteQueue();
    return committed;
  }, [getStarSync, githubWrites, noticeWriteQueue, setStateNow, showToast]);

  const queueDecisionUndo = useCallback((requested?: string | (() => DecisionUndoTarget | undefined)) => {
    const epoch = undoEpoch.current;
    const generation = generationRef.current;
    const ownsSession = githubWrites.captureUndoSession();
    const stillCurrent = () => !unmountedRef.current && undoEpoch.current === epoch &&
      generationRef.current === generation && ownsSession();
    const commitStack = (next: DecisionUndoEntry[]) => {
      undoStackRef.current = next;
      setUndoStack(next);
    };
    let committed = false;
    const run = async () => {
      if (!stillCurrent()) return;
      const stack = undoStackRef.current;
      const choice: DecisionUndoTarget | undefined =
        typeof requested === "function" ? requested() : requested ? { repo: requested } : undefined;
      const selected = requested === undefined ? takeUndoEntry(stack, stateRef.current.decisions) : undefined;
      const target = choice?.repo ?? selected?.entry?.repo;
      if (!target) {
        if (selected && selected.stack.length !== stack.length) commitStack(selected.stack);
        return;
      }
      const current = repoDecision(stateRef.current, target);
      if (!current) return;
      const nextStack = selected?.stack ?? removeRepoFromUndoStack(stack, target);
      const ok = await restoreDecision(target, current, selected?.entry?.previous ?? null,
        stillCurrent, () => {
          commitStack(nextStack);
          committed = true;
          return choice?.onCommit?.();
        }, !!choice);
      // A second keypress behind a failed commit must not advance the stack.
      if (!ok && undoEpoch.current === epoch) undoEpoch.current++;
      return ok ? target : undefined;
    };
    const operation = pendingUndo.current ? pendingUndo.current.then(run) : run();
    if (!committed) {
      pendingUndo.current = operation;
      void operation.then(() => {
        if (pendingUndo.current === operation) pendingUndo.current = undefined;
      });
    }
    return operation;
  }, [githubWrites, restoreDecision]);

  const undoDecision = useCallback((target: string | (() => DecisionUndoTarget | undefined)) => {
    void queueDecisionUndo(target);
  }, [queueDecisionUndo]);

  const undoLastDecision = useCallback(() => {
    return undoStackRef.current.length > 0 ? queueDecisionUndo() : false;
  }, [queueDecisionUndo]);

  const updateDecisionNote = useCallback((repo: string, note: string, tags: string[]) => {
    setStateNow((prev) => applyDecisionNote(prev, repo, note, tags));
  }, []);

  /** Saves the changed fields. False when one was changed elsewhere meanwhile: nothing is saved. */
  const editDecisionNote = useCallback((repo: string, edit: DecisionNoteEdit): boolean => {
    let saved = true;
    // At once: only the state it is applied to can tell.
    flushSync(() =>
      setStateNow((prev) => {
        const next = applyDecisionNoteEdit(prev, repo, edit);
        saved = next !== null;
        return next ?? prev;
      }),
    );
    return saved;
  }, [setStateNow]);

  /** Set by a successful star sync, consumed once its result has been rendered. */

  const syncStars = useCallback(
    async (overrideCfg?: Pick<AppConfig, "mode" | "me" | "tastemakers">) => {
      if (syncInFlightRef.current) return;
      const curState = stateRef.current;
      const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const cfg = overrideCfg ?? curState.config;
      if (cfg.tastemakers.length === 0 && !cfg.me) {
        showToast(t(lang, "toast.syncNeedAccount"));
        return;
      }

      setLastSyncErrorInfo(null);
      setSyncProgress({ ...IDLE_SYNC, phase: "running" });

      const hasAuth = Boolean(githubToken.trim() || (localBridge.available && localBridge.hasGithubToken));
      const client = new GitHubClient({ http, storage, token: githubToken });
      const clearedState = clearDemoDataIfSeeded(curState);
      // Kept demo events may stay in a mixed state; on the first real sync they
      // must not drive the `since` cursor or GitHub would return a truncated slice.
      // Always exclude demo snapshot events: a migrated legacy live state can
      // carry demo residue even with a real lastSyncedAt.
      const existingSyncEvents = filterDemoEventsForSync(clearedState.events);
      // The demo placeholder login is only dropped while the state still
      // carries the demo seed; a live user whose own login equals the
      // demo account name must be able to sync their own stars.
      const me = resolveSyncMe(curState, cfg.me);
      let following: string[] = [];
      const controller = new AbortController();
      const { signal } = controller;
      const run = { controller, me: cfg.me };
      syncRunRef.current = run;
      await runEpochGuardedTask({
        lockRef: syncInFlightRef,
        generationRef,
        task: async (epoch) => {
          // A separate client: a failed or throttled following request must not
          // change the quota state (and error reporting) of the star sync itself.
          following = await fetchAutoFollowing(
            new GitHubClient({
              http: { request: (req) => http.request({ ...req, signal }) },
              storage,
              token: githubToken,
            }),
            me,
          );
          return syncAllStars({
            client,
            me,
            tastemakers: resolveSyncTastemakers(
              stateRef.current,
              me,
              following,
              overrideCfg?.tastemakers,
            ),
            // Never derive `since` from demo snapshot events on the first real sync.
            existingEvents: existingSyncEvents,
            maxPagesPerUser: hasAuth ? 3 : 1,
            // The Star Manager needs the whole library, not just the latest stars.
            ...(hasAuth ? { maxPagesForMe: ME_SYNC_MAX_PAGES } : {}),
            // GraphQL needs a token. Demo repos are already stripped from clearedState.
            ...(hasAuth
              ? { hydrate: { existingRepos: reposToHydrate(clearedState), authenticated: hasAuth } }
              : {}),
            signal,
            onProgress: (p) => {
              if (generationRef.current === epoch && !signal.aborted) setSyncProgress(p);
            },
          });
        },
        onResult: (res) => {
          if (signal.aborted) return;
          const next = recordSyncedStars(
            applySyncWithFollowing(stateRef.current, me, following, res),
            res.updatedRepos,
          );
          const diff = next.syncDiffSummary ?? null;
          setStateNow(next);
          setSyncProgress(res.progress);
          if (hasNotifiableSignals(diff, res.newEvents, me)) {
            // Fire and forget: a no-op in the browser, and it never rejects.
            void notifyDesktopSignals("Asterism", formatSyncSuccessDetail(lang, diff) ?? "");
          }
          // per-login failures are reported instead of being swallowed.
          const failures = res.failures ?? [];
          // core emits a code + params; the UI localizes it. Legacy
          // persisted progress (string only) still renders through the fallback.
          const progressMessage = translateSyncProgress(
            lang,
            res.progress.messageCode,
            res.progress.messageParams,
            res.progress.message,
          );
          const outcome = resolveSyncOutcome({
            locale: lang,
            phase: res.progress.phase,
            message: progressMessage,
            failures,
            failedCount: res.failedCount ?? failures.length,
            totalLogins: res.progress.total,
            successDetail: formatSyncSuccessDetail(lang, diff),
          });
          if (outcome.banner) {
            // prefer the structured code over the message wording, so
            // the rate-limit hint stays correct in every locale.
            const errorCode =
              rateLimitCodeOf(failures) ??
              (res.progress.messageCode?.startsWith("github.")
                ? res.progress.messageCode
                : null);
            const classified = classifySyncError({
              message: outcome.banner.message,
              code: errorCode,
              remaining: client.remaining,
              resetAt: client.resetAt,
            });
            setLastSyncErrorInfo({
              ...classified,
              ...(outcome.banner.title ? { title: outcome.banner.title } : {}),
            });
          } else {
            setLastSyncErrorInfo(null);
          }
          if (outcome.kind === "error") {
            showErrorToast(outcome.toastText);
          } else {
            showToast(outcome.toastText);
            // A successful sync is a good moment to deliver what the network swallowed
            // earlier. Failures stay in the queue and are retried later.
            if (githubWrites.jobs().length || stateRef.current.syncQueue?.items.some(({ kind }) => kind === "push_gist")) {
              void runAuthorizedDrain();
            }
          }
        },
        onError: (err) => {
          if (signal.aborted) return;
          // translate by code when core provides one, else fall back
          // to the plain message so older errors still show something useful.
          const msg =
            translateError(lang, err) ||
            (err instanceof Error ? err.message : String(err));
          setLastSyncErrorInfo(
            classifySyncError({
              message: msg,
              kind: err instanceof GitHubApiError ? err.kind : null,
              code: err instanceof GitHubApiError ? err.code : null,
              remaining: client.remaining,
              resetAt: client.resetAt,
            }),
          );
          setSyncProgress((prev) => ({ ...prev, phase: "error", message: msg }));
          // the banner carries the full message and retry time; the toast
          // only points at it instead of repeating a shorter duplicate.
          showErrorToast(syncFailureBannerToastText(lang));
        },
      });
      if (syncRunRef.current === run) syncRunRef.current = null;
    },
    [
      githubToken,
      localBridge.available,
      localBridge.hasGithubToken,
      showErrorToast,
      showToast,
    ],
  );

  const refreshTrending = useCallback(async () => {
    if (refreshingTrending) return;
    setRefreshingTrending(true);
    const curState = stateRef.current;
    const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
    const epoch = generationRef.current;
    try {
      const meLower = curState.config.me.toLowerCase();
      const myRepoNames = curState.events
        .filter((ev) => meLower && ev.login.toLowerCase() === meLower)
        .map((ev) => ev.repo);
      const keptRepoNames = Object.values(curState.decisions)
        .filter((d) => d.decision === "keep")
        .map((d) => d.repo);
      const excludeCuratedLists = curState.config.gems.excludeCuratedLists ?? true;
      const fp = computeTasteFingerprint(
        new Set([...myRepoNames, ...keptRepoNames]),
        curState.repos,
        { excludeCuratedLists },
      );

      const client = new GitHubClient({ http, storage, token: githubToken });
      const res = await fetchTrendingDiscovery({
        client,
        userTopLanguages: fp.languages.slice(0, 3).map((l) => l.label),
        userTopTopics: fp.topics.slice(0, 4).map((tp) => tp.label),
      });
      if (generationRef.current !== epoch) return;

      const updatedAt = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        repos: { ...prev.repos, ...res.repos },
        trending: {
          repoNames: res.repoNames,
          updatedAt,
        },
      }));
      showToast(formatTrendingToast(lang, "done", res.repoNames.length));
    } catch (err) {
      if (generationRef.current !== epoch) return;
      const msg = err instanceof Error ? err.message : "Unknown error";
      showErrorToast(formatTrendingToast(lang, "error", msg));
    } finally {
      setRefreshingTrending(false);
    }
  }, [githubToken, refreshingTrending, showErrorToast, showToast]);

  /** READMEs read this session, by lowercased name; `null` when the repository has none. */
  const readmeCacheRef = useRef(new Map<string, string | null>());

  /** Reads a README over the existing GitHub connection. Rejects without one. */
  const fetchReadme = useCallback(
    async (repo: string): Promise<string | null> => {
      const key = repo.toLowerCase();
      const cached = readmeCacheRef.current.get(key);
      if (cached !== undefined) return cached;
      const connected =
        Boolean(githubToken.trim()) || (localBridge.available && localBridge.hasGithubToken);
      if (!connected || stateRef.current.config.mode !== "live") {
        throw new Error("GitHub is not connected");
      }
      const client = new GitHubClient({ http, storage, token: githubToken });
      const readme = await client.fetchReadme(repo, README_PREVIEW_CHARS);
      // `null` can also mean a failed request, so only real content is remembered.
      if (readme) readmeCacheRef.current.set(key, readme);
      return readme;
    },
    [githubToken, localBridge.available, localBridge.hasGithubToken],
  );

  const canReadPublicStars =
    state.config.mode === "live" &&
    (Boolean(githubToken.trim()) || (localBridge.available && localBridge.hasGithubToken));
  // Demo mode and an unconnected app never send these requests.
  useEffect(
    () =>
      publishPublicStarsReader(
        canReadPublicStars
          ? async (login, signal) => {
              const client = new GitHubClient({ http, storage, token: githubToken });
              const stars = await client.fetchStarred(login, {
                maxPages: PUBLIC_STARS_MAX_PAGES,
                signal,
              });
              return {
                repos: stars.map(({ repo }) => repo),
                truncated: stars.length >= PUBLIC_STARS_MAX_PAGES * 100,
              };
            }
          : null,
      ),
    [canReadPublicStars, githubToken],
  );
  // The same connection reads the reader's own Star Lists, for the import in the library.
  useEffect(
    () =>
      publishStarListsReader(
        canReadPublicStars
          ? (signal) =>
              fetchGithubStarLists(http, {
                token: githubToken.trim() || undefined,
                // Without a token of its own, the bridge adds the one it holds.
                authenticated: true,
                signal,
              })
          : null,
      ),
    [canReadPublicStars, githubToken],
  );
  // And the releases of one project, once its section in the drawer is opened.
  useEffect(
    () =>
      publishReleaseNotesReader(
        canReadPublicStars ? createReleaseNotesReader({ http, storage, token: githubToken }) : null,
      ),
    [canReadPublicStars, githubToken],
  );
  useEffect(
    () => publishGithubSearch(canReadPublicStars ? createGithubSearch(http, githubToken) : null),
    [canReadPublicStars, githubToken],
  );

  const applyLocalFollowConfig = useCallback(
    (syncAfter = false) => {
      const curState = stateRef.current;
      const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const fc = localBridge.followConfig;
      if (!fc) {
        showToast(t(lang, "toast.followNotFound"));
        return;
      }

      const wasDemo = isDemoSeedState(curState);
      const nextMe = fc.me || resolveLiveLogin(curState, curState.config.me);
      const nextTastemakers =
        fc.tastemakers.length > 0
          ? fc.tastemakers
          : wasDemo
            ? []
            : curState.config.tastemakers;

      bumpGeneration();
      clearUndoStack();
      resetFollowSync();
      setStateNow((prev) => applyFollowConfig(prev, fc));

      if (syncAfter) {
        showToast(t(lang, "toast.followAppliedAndSync", { count: nextTastemakers.length }));
        void syncStars({ mode: "live", me: nextMe, tastemakers: nextTastemakers });
      } else {
        showToast(
          t(lang, "toast.followApplied", {
            me: nextMe || t(lang, "toast.unsetUser"),
            count: nextTastemakers.length,
          }),
        );
      }
    },
    [bumpGeneration, clearUndoStack, localBridge.followConfig, resetFollowSync, showToast, syncStars],
  );

  const applyLocalLlmProfile = useCallback(
    (profileName: string) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const prof = localBridge.followConfig?.llmProfiles[profileName];
      if (!prof) return;
      setStateNow((prev) => applyLocalLlmProfileState(prev, prof));
      showToast(t(lang, "toast.profileSwitched", { name: prof.name, model: prof.model }));
    },
    [localBridge.followConfig, showToast],
  );

  const llmUsingLocalEnv = useMemo(
    () => !llmApiKey.trim() && hasMatchingLocalEnvKey(state.config.llm, localBridge),
    [llmApiKey, state.config.llm, localBridge],
  );

  const llmClient = useMemo(
    () =>
      new LlmClient({
        http,
        config: state.config.llm,
        apiKey: llmApiKey,
        useLocalBridgeAuth: llmUsingLocalEnv,
      }),
    [state.config.llm, llmApiKey, llmUsingLocalEnv],
  );

  const captureListsWrite = useCallback(() => githubWrites.capture("lists"), [githubWrites]);
  const publishListsPlan = useCallback((plan: string) => githubWrites.publishListsPlan(plan), [githubWrites]);
  const captureListsPlan = useCallback((plan: string) => githubWrites.listsPlanGuard(plan), [githubWrites]);

  const starManager = useStarManager({
    http,
    storage,
    stateRef,
    setState: setStateNow,
    generationRef,
    githubToken,
    hasInjectedGithubAuth: localBridge.available && localBridge.hasGithubToken,
    gistCredentialSignal: gistCredential.controller.signal,
    gistCredentialRevision: gistCredential.revision,
    gistAllowsInjectedAuth: gistCredential.allowInjected,
    llmClient,
    captureListsWrite,
    publishListsPlan,
    captureListsPlan,
  });

  const syncGithubStarLists = useCallback(async (options: { mode?: "bidirectional" | "pull_only" } = {}) => {
    if (options.mode === "pull_only") return starManager.syncGithubStarLists(options);
    const lease = captureListsWrite();
    if (!lease) return refusedListsSync(stateRef.current, "GitHub Lists write authorization is unavailable.");
    const outcome = await githubWrites.runListsForeground(lease, () => stateRef.current.starCollections, (attempt) =>
      starManager.syncGithubStarLists({ queued: { ...attempt, collections: attempt.collections ?? [] } }));
    if (outcome === "queue_full") {
      const message = t(normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW"), "settings.github.writeQueueFull");
      showErrorToast(message);
      return refusedListsSync(stateRef.current, message);
    }
    if (outcome) noticeWriteQueue();
    if (!outcome && lease.isCurrent()) showErrorToast(t(normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW"), "settings.github.listsReview"));
    return outcome ?? refusedListsSync(stateRef.current, "Another Lists write is running or awaits confirmation.");
  }, [captureListsWrite, githubWrites, noticeWriteQueue, showErrorToast, starManager]);

  // Offline outbox ---------------------------------------------------------

  const [drainingSyncQueue, setDrainingSyncQueue] = useState(false);

  /** How many remote writes are waiting, and how many gave up for good. */
  const pendingSyncCount = getPendingSyncCount({ items: githubWrites.jobs(), updatedAt: "" });
  const uncertainLists = githubWrites.uncertainListsWork();

  /**
   * Runs every queued remote write.
   *
   * Resolves to null when another drain is still running, so the button and the automatic
   * drain after a star sync never fight over the same queue.
   */
  const runAuthorizedDrain = useCallback(async ({
    retryFailed = false, ticket, reviewId, manual = false,
  }: {
    retryFailed?: boolean;
    ticket?: { lease: GithubWriteLease; job: GithubWriteJob };
    reviewId?: string;
    manual?: boolean;
  } = {}): Promise<DrainQueueResult | null> => {
    const signal = githubWrites.signal;
    if (drainInFlightRef.current === signal) return null;
    const decisions = ticket || reviewId ? undefined : githubWrites.waitForStarIntents();
    if (decisions) {
      await decisions;
      if (signal.aborted || drainInFlightRef.current === signal) return null;
    }
    const selected = ticket ? [ticket.job] : githubWrites.jobs().filter((job) => !reviewId || job.id === reviewId);
    const queue = selected.map((item) => ({ item, waitForTarget: !!ticket }));
    if (stateRef.current.syncQueue?.items.some(({ kind }) => kind === "push_gist")) {
      if (rememberUncertainGistCreate(stateRef.current)) {
        showToast(t(normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW"), "settings.gist.error.createUnknown"));
      }
      setState((prev) => requireGistReview(removeLegacyGistPushes(prev)));
    }
    if (queue.length === 0 || !isOnline()) return null;
    drainInFlightRef.current = signal;
    setDrainingSyncQueue(true);
    const result: DrainQueueResult = {
      state: { items: [], updatedAt: "" },
      succeeded: [], deferred: [], deadLettered: [], stoppedByRateLimit: false,
    };
    let blockedKeep: { repo: string; stillBlocked: () => boolean } | undefined;
    try {
      for (const { item, waitForTarget } of queue) {
        if (signal.aborted || !isOnline()) break;
        if (item.status === "dead_letter" && !retryFailed) continue;
        const readOnly = item.kind === "sync_lists" && item.lastError === "write_unconfirmed";
        const lease = ticket?.lease ?? githubWrites.capture(githubWriteKind(item.kind), readOnly);
        if (!lease || lease.signal !== signal) {
          if (!lease && retryFailed && item.kind === "star_repo" && item.lastError === "missing_scope") {
            showErrorToast(t(normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW"), "settings.github.writePermission"));
          }
          continue;
        }
        const outcome = await githubWrites.runJob(lease, item, retryFailed, async (job) => {
          const explicitRetry = retryFailed && !ticket && !reviewId;
          const attempt = githubWrites.openJob(lease, job, () => stateRef.current.starCollections, (basis) => {
            const state = stateRef.current;
            if (job.kind === "star_repo") {
              const decision = repoDecision(state, job.target);
              return decision?.decision === "keep" && (basis === undefined || decisionBasis(decision) === basis);
            }
            if (job.kind === "unstar_repo") {
              const decision = repoDecision(state, job.target);
              return basis !== undefined && (decision?.decision !== "keep" || decisionBasis(decision) === basis);
            }
            if (job.kind === "follow_user" || job.kind === "unfollow_user") {
              const tracked = state.config.tastemakers.some(({ login }) => followSyncKey(login) === job.target);
              return tracked === (job.kind === "follow_user");
            }
            return true;
          }, {
            reauthorizeKeep: explicitRetry,
            manualKeepReview: explicitRetry && item.lastError === "write_unconfirmed",
          });
          if (manual && attempt.needsFreshKeep()) {
            const repo = repoDecision(stateRef.current, job.target)?.repo ?? job.target;
            if (!blockedKeep?.stillBlocked()) blockedKeep = { repo, stillBlocked: attempt.needsFreshKeep };
            return;
          }
          if (job.kind === "sync_lists" && attempt.wasUnconfirmed) {
            const confirmed = await attempt.verifySubmission(async (http, collections) => {
              const review = await syncStarListsBidirectional(http, collections, { mode: "pull_only", token: lease.token, signal });
              return review.ok && !review.partial && !review.warnings.length
                && !review.plan.listsToCreateOnGithub.length && !review.plan.repoListAssignmentsToPush.length;
            });
            if (!confirmed && lease.isCurrent()) showErrorToast(t(normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW"), "settings.github.listsReview"));
            if (!confirmed) return;
            return {
              state: { items: [], updatedAt: "" }, succeeded: [job], deferred: [], deadLettered: [], stoppedByRateLimit: false,
            };
          }
          if (attempt.reviewKeep) {
            if (!retryFailed) return;
            const locale = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
            const review = await attempt.verifyKeep();
            if (review === "rate_limit") {
              showToast(t(locale, "settings.github.queueRateLimited"));
              return { state: { items: [], updatedAt: "" }, succeeded: [], deferred: [], deadLettered: [], stoppedByRateLimit: true };
            }
            if (review !== "confirmed") {
              if (review === "pending") showToast(t(locale, "settings.github.starReview"));
              return;
            }
            if (!attempt.isCurrent()) return;
            getStarSync()?.controller.rememberKeepSuccess(job.target, attempt.basis);
            showToast(t(locale, "explore.starSync.synced"));
            setState((prev) => attempt.isCurrent() ? applyStarSyncStatus(prev, job.target, "synced") : prev);
            return { state: { items: [], updatedAt: "" }, succeeded: [job], deferred: [], deadLettered: [], stoppedByRateLimit: false };
          }
          if (!attempt.isCurrent()) {
            if (!ticket) await attempt.settle(undefined);
            return;
          }
          const revived = ticket || job.status === "dead_letter"
            ? { ...job, status: "pending" as const, attempts: 0, nextRetryAt: undefined } : job;
          let absent = false;
          let added = false;
          let confirmedAbsent = false;
          const removed = job.kind === "unstar_repo" || job.kind === "star_repo"
            ? (getStarSync()?.controller.captureStarRemoval(job.target) ?? githubWrites.captureStarRemoval(lease, job.target))
            : undefined;
          const pass = await runSyncQueueDrain({ items: [revived], updatedAt: "" }, {
            http: {
              async request(req) {
                const response = await attempt.lease.http.request(req, undefined, undefined, (raw) => {
                  if (removed) confirmedAbsent ||= isConfirmedStarRemoval(req, raw);
                });
                if (job.kind === "star_repo") {
                  if (req.method === "GET") absent = response.status === 404;
                  if (req.method === "PUT") added = absent && response.status === 204;
                }
                return response;
              },
            },
            token: lease.token,
            reconcile: true,
            runListsSync: async () => {
              if (!attempt.collections) return { ok: false, error: "lists_unsupported" };
              const lists = await starManager.syncGithubStarLists({ queued: {
                lease: attempt.lease, collections: attempt.collections, setRetryPlan: attempt.setRetryPlan,
              } });
              return { ok: lists.ok, rateLimited: lists.error?.code === "rate_limit", error: lists.error?.code };
            },
          }, { signal });
          if (confirmedAbsent || (job.kind === "unstar_repo" && pass.succeeded.length)) await removed?.();
          await attempt.settle(pass.state.items[0]);
          if (pass.succeeded.length && attempt.isCurrent()) {
            if (added) await getStarSync()?.controller.confirmAddedStar(job.target, attempt.basis, attempt.isCurrent);
            if (job.kind === "star_repo") {
              // The claim above waits on a lock; a new session must not inherit this success.
              if (lease.isCurrent()) getStarSync()?.controller.rememberKeepSuccess(job.target, attempt.basis);
              setState((prev) => attempt.isCurrent() ? applyStarSyncStatus(prev, job.target, "synced") : prev);
              const locale = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
              setToast((previous) => attempt.isCurrent() && previous?.unresolvedStar?.signal === lease.signal &&
                previous.unresolvedStar.repo === job.target.toLowerCase()
                ? { ...previous, text: t(locale, "explore.starSync.synced"), unresolvedStar: undefined } : previous);
            }
            if (ticket && job.kind === "unstar_repo") {
              const { me } = stateRef.current.config;
              setState((prev) => attempt.isCurrent() ? removeOwnStarEvent(prev, me, job.target) : prev);
            }
          }
          return pass;
        }, {
          exactGrant: !!ticket,
          reauthorizeLists: readOnly || ticket ? undefined : () => stateRef.current.starCollections,
          // Give the other targets a turn before waiting behind a foreground write.
          onTargetBusy: waitForTarget ? undefined : () => queue.push({ item, waitForTarget: true }),
        });
        if (signal.aborted) break;
        if (!outcome) continue;
        result.succeeded.push(...outcome.succeeded);
        result.deadLettered.push(...outcome.deadLettered);
        if (outcome.stoppedByRateLimit) {
          result.stoppedByRateLimit = true;
          break;
        }
      }
      if (signal.aborted) return null;
      if (!result.stoppedByRateLimit && blockedKeep?.stillBlocked()) {
        const { repo, stillBlocked } = blockedKeep;
        const locale = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
        const starRecovery = createDecisionActionId();
        showToast(t(locale, "settings.github.keepAgain", { repo }), {
          persist: true,
          starRecovery,
          keepAgain: () => {
            if (!stillBlocked()) return false;
            decide(repo, "keep", undefined, undefined, undefined, starRecovery);
            return true;
          },
        });
      }
      result.state = { items: githubWrites.jobs(), updatedAt: new Date().toISOString() };
      result.deferred = result.state.items.filter((item) => item.status === "pending");
      return result;
    } finally {
      if (!unmountedRef.current) {
        noticeWriteQueue();
        if (drainInFlightRef.current === signal) {
          drainInFlightRef.current = null;
          setDrainingSyncQueue(false);
        }
      }
    }
  }, [decide, getStarSync, githubWrites, noticeWriteQueue, showErrorToast, showToast, starManager]);

  const drainSyncQueueNow = useCallback(() => runAuthorizedDrain({ manual: true }), [runAuthorizedDrain]);
  const retryDeadLetterSyncOps = useCallback(() => runAuthorizedDrain({ retryFailed: true, manual: true }), [runAuthorizedDrain]);
  const reviewUncertainLists = useCallback(() => uncertainLists ? runAuthorizedDrain({ retryFailed: true, reviewId: uncertainLists.id }) : Promise.resolve(null),
    [runAuthorizedDrain, uncertainLists]);
  const abandonUncertainLists = useCallback(async () => {
    if (!uncertainLists) return false;
    const locale = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
    const label = t(locale, "settings.github.listsAbandon");
    if (!await requestSafetyConfirm({
      title: label,
      body: t(locale, "settings.github.listsAbandonBody"),
      confirmLabel: label,
      cancelLabel: t(locale, "settings.data.resetConfirm.cancel"),
      tone: "danger",
    })) return false;
    if (!await githubWrites.discardUncertainLists(uncertainLists)) {
      noticeWriteQueue();
      showErrorToast(t(locale, "settings.github.listsReview"));
      return false;
    }
    noticeWriteQueue();
    showToast(t(locale, "settings.github.listsAbandoned"));
    return true;
  }, [githubWrites, noticeWriteQueue, showErrorToast, showToast, uncertainLists]);

  /** A row retry may execute only the exact job that produced its receipt. */
  const retryStarSync = useCallback(async (repo: string) => {
    const key = `star:${repo.trim().toLowerCase()}`;
    const ticket = singleRetries.current.get(key);
    const receipt = getStarSyncStatus(stateRef.current)[repo];
    if (!ticket || !receipt) return;
    const pass = await runAuthorizedDrain({ retryFailed: true, ticket });
    if (singleRetries.current.get(key) !== ticket || !pass) return;
    const succeeded = pass.succeeded.some(({ id }) => id === ticket.job.id);
    if (!succeeded && pass.state.items.some(({ id }) => id === ticket.job.id)) return;
    singleRetries.current.delete(key);
    setState((prev) => getStarSyncStatus(prev)[repo] === receipt
      ? applyStarSyncStatus(prev, repo, succeeded && ticket.job.kind === "star_repo" ? "synced" : null) : prev);
  }, [runAuthorizedDrain]);

  const retryFollowSync = useCallback(async (login: string): Promise<FollowSyncResult> => {
    const key = followSyncKey(login);
    const ticketKey = `follow:${key}`;
    const ticket = singleRetries.current.get(ticketKey);
    const receipt = followSyncStatusRef.current[key];
    if (!ticket || receipt?.status !== "failed") return { ok: false, login, code: "not_authenticated", status: 0 };
    const pass = await runAuthorizedDrain({ retryFailed: true, ticket });
    const succeeded = pass?.succeeded.some(({ id }) => id === ticket.job.id) ?? false;
    if (pass && singleRetries.current.get(ticketKey) === ticket && (succeeded || !pass.state.items.some(({ id }) => id === ticket.job.id))) {
      singleRetries.current.delete(ticketKey);
      setFollowSyncStatus((prev) => {
        if (prev[key] !== receipt) return prev;
        const next = { ...prev };
        if (succeeded) next[key] = { ...receipt, status: "synced", code: undefined };
        else delete next[key];
        return next;
      });
    }
    return { ok: succeeded, login, code: succeeded ? "ok" : "aborted", status: 0 };
  }, [runAuthorizedDrain]);

  const summarizeRepos = useCallback(
    async (repoNames: string[], overrideLang?: string) => {
      const curState = stateRef.current;
      const uiLang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const targetLang = normalizeLocale(overrideLang ?? curState.config.language, "zh-TW");
      const langCache = curState.summariesByLang?.[targetLang] ?? {};

      const missing = repoNames.filter((n) => !langCache[n] && curState.repos[n]);
      if (missing.length === 0) {
        if (!overrideLang) {
          showToast(t(uiLang, "toast.allSummarized"));
        }
        return;
      }
      if (!llmClient.enabled) {
        if (!overrideLang) {
          showToast(t(uiLang, "toast.llmNotConfigured"));
        }
        return;
      }

      const runId = ++summarizeRunIdRef.current;
      const epoch = generationRef.current;
      const isCurrentRun = () => summarizeRunIdRef.current === runId && generationRef.current === epoch;
      const abortIfStale = () => {
        if (isCurrentRun()) return false;
        if (summarizeRunIdRef.current === runId) {
          setSummarizing({ active: false, done: 0, total: 0 });
        }
        return true;
      };
      setSummarizing({ active: true, done: 0, total: missing.length });
      let ok = 0;
      let failed = 0;

      for (let i = 0; i < missing.length; i++) {
        if (abortIfStale()) return;
        const name = missing[i];
        const repo = stateRef.current.repos[name];
        if (!repo) continue;
        try {
          const text = await llmClient.summarizeRepo(
            repo.fullName,
            repo.description,
            repo.topics,
            targetLang,
          );
          if (abortIfStale()) return;
          ok++;
          setState((prev) => {
            const prevLangMap = prev.summariesByLang?.[targetLang] ?? {};
            const nextLangMap = { ...prevLangMap, [name]: text };
            const isCurrent = normalizeLocale(prev.config.language, "zh-TW") === targetLang;
            return {
              ...prev,
              summariesByLang: {
                ...(prev.summariesByLang ?? {}),
                [targetLang]: nextLangMap,
              },
              summaries: isCurrent ? nextLangMap : prev.summaries,
            };
          });
        } catch (err) {
          if (abortIfStale()) return;
          failed++;
          const latestUi = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
          const msg = err instanceof Error ? err.message : t(latestUi, "toast.summaryFailed");
          if (failed === 1) showErrorToast(msg);
          break;
        }
        setSummarizing({ active: true, done: i + 1, total: missing.length });
      }

      if (isCurrentRun()) {
        setSummarizing({ active: false, done: 0, total: 0 });
        if (ok > 0) {
          const latestUi = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
          const failedSuffix = failed
            ? t(latestUi, "toast.summaryFailedSuffix", { failed })
            : "";
          showToast(t(latestUi, "toast.summaryDone", { ok, failedSuffix }));
        }
      }
    },
    [llmClient, showErrorToast, showToast],
  );

  const uiLanguageLoadRef = useRef(0);
  const setUiLanguage = useCallback(
    (rawLang: SupportedLocale, { quiet = false } = {}) => {
      const nextLang = normalizeLocale(rawLang, "zh-TW");
      // persist synchronously so an immediate reload keeps the choice even
      // before the lazy dictionary or the 500ms state-save debounce completes.
      writeStoredUiLanguage(nextLang);

      // Cancel any in-flight summarization batch for the previous language
      summarizeRunIdRef.current++;
      setSummarizing({ active: false, done: 0, total: 0 });

      // A newer choice always supersedes one still waiting for its dictionary.
      const token = ++uiLanguageLoadRef.current;
      const apply = () => {
        const curState = stateRef.current;
        const langName = getLocaleOption(nextLang).nativeLabel;

        setState((prev) => applyUiLanguage(prev, nextLang));
        if (quiet) return;

        const topRepos = collectTopReposForSummary(curState, 20);
        const existingCache = curState.summariesByLang?.[nextLang] ?? {};
        const missing = topRepos.filter((name) => !existingCache[name]);

        if (llmClient.enabled) {
          // Demo data only reaches the paid model on request, as in `runTriage`.
          if (missing.length > 0 && curState.config.mode !== "demo") {
            showToast(
              t(nextLang, "toast.summaryLangSwitchingAi", {
                language: langName,
                count: missing.length,
              }),
            );
            void summarizeRepos(missing, nextLang);
          } else {
            showToast(t(nextLang, "toast.summaryLangSwitchedCached", { language: langName }));
          }
        } else {
          showToast(t(nextLang, "toast.summaryLangSwitchedNoAi", { language: langName }));
        }
      };
      if (isLocaleLoaded(nextLang)) {
        apply();
        return;
      }
      // Load the dictionary before flipping the locale so memoized rows never
      // freeze on a zh-TW fallback after the chunk arrives.
      void ensureLocaleLoaded(nextLang)
        .catch(() => {})
        .then(() => {
          if (uiLanguageLoadRef.current !== token) return;
          apply();
        });
    },
    [llmClient.enabled, showToast, summarizeRepos],
  );

  /**
   * Fills the brief of a repo that has none; `forceRefresh` is the reader asking for a new one.
   * Demo data only reaches the paid model on request: looking around must not cost anything.
   */
  const runTriage = useCallback(
    async (repoFullName: string, forceRefresh = false): Promise<TriageBrief | null> => {
      const curState = stateRef.current;
      const epoch = generationRef.current;
      const uiLang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const targetLang = normalizeLocale(curState.config.language, "zh-TW");
      const repo = curState.repos[repoFullName];
      if (!repo) return null;

      const cachedBrief = curState.briefsByLang?.[targetLang]?.[repoFullName];
      if (!forceRefresh && cachedBrief) {
        return cachedBrief;
      }

      // Captured, but not fetched yet: a brief stored now would outlive the missing metadata.
      if (!forceRefresh && isBlankRepo(repo)) return null;

      const starredBy = curState.events
        .filter((ev) => ev.repo === repoFullName && ev.login.toLowerCase() !== curState.config.me.toLowerCase())
        .map((ev) => ({ login: ev.login, starredAt: ev.starredAt }))
        .sort((a, b) => b.starredAt.localeCompare(a.starredAt));

      const myRepoNames = new Set(
        curState.events
          .filter((ev) => ev.login.toLowerCase() === curState.config.me.toLowerCase())
          .map((ev) => ev.repo),
      );
      const excludeCurated = curState.config.gems.excludeCuratedLists ?? true;
      const userLibraryRepos = Array.from(myRepoNames)
        .map((n) => curState.repos[n])
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .filter((r) => !excludeCurated || !isCuratedListRepo(r.fullName, r));

      const existingSummary = curState.summariesByLang?.[targetLang]?.[repoFullName];

      // Without a model, or when a demo repo is merely opened: an immediate local brief
      if (!llmClient.enabled || (curState.config.mode === "demo" && !forceRefresh)) {
        const brief = buildHeuristicBrief({
          repo,
          existingSummary,
          starredBy,
          userLibraryRepos,
          language: targetLang,
        });
        setState((prev) => {
          const prevLangBriefs = prev.briefsByLang?.[targetLang] ?? {};
          const nextLangBriefs = { ...prevLangBriefs, [repoFullName]: brief };
          const isCurrent = normalizeLocale(prev.config.language, "zh-TW") === targetLang;
          return {
            ...prev,
            briefsByLang: {
              ...(prev.briefsByLang ?? {}),
              [targetLang]: nextLangBriefs,
            },
            briefs: isCurrent ? nextLangBriefs : prev.briefs,
          };
        });
        if (forceRefresh) showToast(t(uiLang, "toast.heuristicRefreshed"));
        return brief;
      }

      setTriagingRepo(repoFullName);
      try {
        const github = new GitHubClient({ http, storage, token: githubToken });
        const brief = await runDeepTriageAgent({
          repo,
          starredBy,
          userLibraryRepos,
          tasteMemory: curState.tasteMemory,
          language: targetLang,
          llm: llmClient,
          github,
          budget: upgradeStoredAgentBudget(curState.config.agentBudget),
          existingSummary,
        });
        if (generationRef.current !== epoch) return null;
        setState((prev) => {
          const prevLangBriefs = prev.briefsByLang?.[targetLang] ?? {};
          const nextLangBriefs = { ...prevLangBriefs, [repoFullName]: brief };
          const prevLangSummaries = prev.summariesByLang?.[targetLang] ?? {};
          const shouldStoreSummary = brief.mode === "agent" && !prevLangSummaries[repoFullName];
          const nextLangSummaries = shouldStoreSummary
            ? { ...prevLangSummaries, [repoFullName]: brief.oneLiner }
            : prevLangSummaries;
          const isCurrent = normalizeLocale(prev.config.language, "zh-TW") === targetLang;

          return {
            ...prev,
            briefsByLang: {
              ...(prev.briefsByLang ?? {}),
              [targetLang]: nextLangBriefs,
            },
            summariesByLang: shouldStoreSummary
              ? { ...(prev.summariesByLang ?? {}), [targetLang]: nextLangSummaries }
              : prev.summariesByLang,
            briefs: isCurrent ? nextLangBriefs : prev.briefs,
            summaries: isCurrent && shouldStoreSummary ? nextLangSummaries : prev.summaries,
          };
        });
        const latestUi = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
        showToast(
          brief.mode === "agent"
            ? t(latestUi, "toast.triageDoneAgent", { repo: repoFullName })
            : [t(latestUi, "toast.triageDoneHeuristic"), describeTriageFallback(brief, latestUi)]
                .filter(Boolean)
                .join(" · "),
        );
        return brief;
      } finally {
        setTriagingRepo((prev) => (prev === repoFullName ? null : prev));
      }
    },
    [githubToken, llmClient, showToast],
  );

  const refreshTasteMemory = useCallback(async () => {
    if (reflecting) return;
    setReflecting(true);
    const epoch = generationRef.current;
    try {
      const curState = stateRef.current;
      const uiLang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const targetLang = normalizeLocale(curState.config.language, "zh-TW");
      const myRepoNames = curState.events
        .filter((ev) => ev.login.toLowerCase() === curState.config.me.toLowerCase())
        .map((ev) => ev.repo);
      const next = await runTasteReflectionAgent({
        myRepoNames,
        repos: curState.repos,
        decisions: curState.decisions,
        existing: curState.tasteMemory,
        language: targetLang,
        llm: llmClient.enabled ? llmClient : undefined,
        excludeCuratedLists: curState.config.gems.excludeCuratedLists ?? true,
        signalTimestamps: collectSignalTimestamps(
          curState.events,
          curState.config.me,
          curState.decisions,
        ),
      });
      if (generationRef.current !== epoch) return;
      setStateNow((prev) => ({ ...prev, tasteMemory: next }));
      showToast(
        next.source === "agent"
          ? t(uiLang, "toast.tasteUpdatedAgent")
          : t(uiLang, "toast.tasteUpdatedHeuristic"),
      );
    } finally {
      setReflecting(false);
    }
  }, [llmClient, reflecting, showToast]);

  const togglePreferenceAction = useCallback((id: string) => {
    setStateNow((prev) => togglePreference(prev, id));
  }, []);

  const addPreferenceAction = useCallback(
    (pref: Omit<TastePreference, "id" | "origin" | "enabled">) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const id = `manual-${Date.now()}`;
      setStateNow((prev) => addPreference(prev, pref, id));
      showToast(t(lang, "toast.prefAdded", { label: pref.label }));
    },
    [showToast],
  );

  const removePreferenceAction = useCallback((id: string) => {
    setStateNow((prev) => removePreference(prev, id));
  }, []);

  const addTastemaker = useCallback(
    (rawLogin: string, note = "", weight = 1.0) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const result = addTastemakerState(stateRef.current, rawLogin, note, weight);
      if (result.status === "invalid") {
        showToast(t(lang, "toast.invalidGithubLogin"));
        return false;
      }
      if (result.status === "exists") {
        showToast(t(lang, "toast.tastemakerExists", { login: result.login }));
        return false;
      }
      setStateNow((prev) => {
        const next = addTastemakerState(prev, rawLogin, note, weight);
        return next.status === "added" ? next.state : prev;
      });
      showToast(t(lang, "toast.tastemakerAdded", { login: result.login }));
      mirrorFollow(result.login, "follow");
      return true;
    },
    [mirrorFollow, showToast],
  );

  const removeTastemaker = useCallback(
    (login: string) => {
      const { uiLanguage: rawLang, tastemakers } = stateRef.current.config;
      const lang = normalizeLocale(rawLang, "zh-TW");
      const key = followSyncKey(login);
      const wasTracked = tastemakers.some((tm) => followSyncKey(tm.login) === key);
      setStateNow((prev) => removeTastemakerState(prev, login));
      showToast(t(lang, "toast.tastemakerRemoved", { login }));
      if (wasTracked) mirrorFollow(login, "unfollow");
    },
    [mirrorFollow, showToast],
  );

  const updateTastemakerWeight = useCallback((login: string, weight: number) => {
    setStateNow((prev) => updateTastemakerWeightState(prev, login, weight));
  }, []);

  const dismissSuggestion = useCallback(
    (login: string, reason = "Dismissed") => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      setStateNow((prev) => dismissSuggestionPersistentState(prev, login, reason));
      showToast(t(lang, "toast.suggestionDismissed", { login }));
    },
    [showToast],
  );

  const followSuggestion = useCallback(
    (login: string, note?: string, weight = 1.0) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const finalNote = note ?? t(lang, "people.discover.followNote");
      const check = followSuggestionState(stateRef.current, login, finalNote, weight);
      if (check.status === "invalid") {
        showToast(t(lang, "toast.invalidGithubLogin"));
        return false;
      }
      if (check.status === "exists") {
        showToast(t(lang, "toast.tastemakerExists", { login: check.login }));
        return false;
      }
      setStateNow((prev) => {
        const next = followSuggestionState(prev, login, finalNote, weight);
        return next.status === "added" ? next.state : prev;
      });
      showToast(t(lang, "toast.tastemakerAdded", { login: check.login }));
      mirrorFollow(check.login, "follow");
      return true;
    },
    [mirrorFollow, showToast],
  );

  const refreshSuggestions = useCallback(async () => {
    if (discoveryProgress.phase === "running") return;
    const curState = stateRef.current;
    const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
    if (!hasDiscoverySeeds(curState)) {
      showToast(t(lang, "toast.discoveryNeedSeed"));
      return;
    }

    const hasAuth = Boolean(
      githubToken.trim() || (localBridge.available && localBridge.hasGithubToken),
    );
    const epoch = generationRef.current;
    const client = new GitHubClient({ http, storage, token: githubToken });
    setDiscoveryProgress({
      ...IDLE_DISCOVERY_PROGRESS,
      phase: "running",
      message: t(lang, "people.discover.scanning"),
    });

    try {
      const { result, applyToState } = await runDiscoveryRefresh({
        state: curState,
        client,
        hasAuth,
        onProgress: (p) => {
          if (generationRef.current === epoch) setDiscoveryProgress(p);
        },
      });
      if (generationRef.current !== epoch) return;
      setState((prev) => applyToState(prev));
      showToast(formatDiscoveryToast(lang, result));
    } catch (err) {
      if (generationRef.current !== epoch) return;
      const msg = err instanceof Error ? err.message : "Unknown error";
      setDiscoveryProgress({
        ...IDLE_DISCOVERY_PROGRESS,
        phase: "error",
        degraded: true,
        message: msg,
      });
      showErrorToast(t(lang, "toast.discoveryFailed", { message: msg }));
    }
  }, [
    discoveryProgress.phase,
    githubToken,
    localBridge.available,
    localBridge.hasGithubToken,
    showErrorToast,
    showToast,
  ]);

  const restoreExcludedPerson = useCallback(
    (login: string) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      setStateNow((prev) => restoreExcludedPersonState(prev, login));
      showToast(t(lang, "toast.excludedRestored", { login }));
    },
    [showToast],
  );

  const verifyGitHub = useCallback(async () => {
    const client = new GitHubClient({ http, token: githubToken });
    const res = await client.verifyToken();
    if (githubToken.trim() && liveGithubTokenRef.current === githubToken) void githubWrites.verify(true);
    if (!res.login && !githubToken.trim() && localBridge.available && localBridge.hasGithubToken) {
      try {
        const userRes = await client.getJson<{ login?: string }>("https://api.github.com/user");
        return { ...res, login: userRes.data?.login ?? null };
      } catch {
        // fine-grained PAT with public-repo-only may not expose /user
      }
    }
    return res;
  }, [githubToken, githubWrites, localBridge.available, localBridge.hasGithubToken]);

  useEffect(() => {
    setSyncBudgetSource({
      authenticated: Boolean(
        githubToken.trim() || (localBridge.available && localBridge.hasGithubToken),
      ),
      // A new client each time: neither a cached answer nor an earlier error may stand in for it.
      readRateLimit: async (signal) => {
        const client = new GitHubClient({ http, token: githubToken });
        const url = "https://api.github.com/rate_limit";
        return (await client.getJson(url, undefined, { signal })).data;
      },
    });
    return () => setSyncBudgetSource(null);
  }, [githubToken, localBridge.available, localBridge.hasGithubToken]);

  const testLlm = useCallback(async () => {
    return llmClient.testConnection();
  }, [llmClient]);

  const importJsonConfig = useCallback(
    async (rawText: string): Promise<ImportJsonOutcome> => {
      const curState = stateRef.current;
      const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      let classified;
      try {
        classified = classifyImportedJson(rawText);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        showErrorToast(message || t(lang, "toast.invalidJsonFormat"));
        return { ok: false, error: message || t(lang, "toast.invalidJsonFormat") };
      }
      if (classified.kind === "invalid") {
        const message = localizeImportError(
          lang,
          classified.error || t(lang, "toast.invalidJsonFormat"),
        );
        showErrorToast(message);
        return { ok: false, error: message };
      }

      let demoTrendingSeed: DemoTrendingSeed | undefined;
      if (classified.kind === "backup") {
        const imported = classified.state;
        const importedLang = normalizeLocale(imported.config.uiLanguage, "zh-TW");
        // Keep the synchronous language copy in sync with an imported backup so
        // hydration does not override the imported choice with a stale value.
        writeStoredUiLanguage(importedLang);
        try {
          await ensureLocaleLoaded(importedLang);
        } catch {
          // fall back to zh-TW copy if the locale chunk cannot load
        }
        if (
          imported.config.mode === "demo" &&
          (!imported.trending || imported.trending.repoNames.length === 0)
        ) {
          try {
            demoTrendingSeed = await loadDemoTrendingSeed();
          } catch {
            // keep the imported state even if the lazy seed chunk cannot load
          }
        }
      }

      bumpGeneration();
      clearUndoStack();
      resetFollowSync();
      // Not `curState`: the sign-in or a permission may have changed while the file was read.
      let before = stateRef.current;
      const keepSnapshot = () => {
        preImportSnapshotRef.current = {
          state: createPreImportSnapshot(before),
          authorization: getGistAuthorizationRevision(),
          accountChanged: false,
          autoTurnedOff: false,
        };
        setCanRestorePreImport(true);
      };

      if (classified.kind === "backup") {
        const { state: imported } = retireRestoredGistWork(migrateAndNormalizeState(
          classified.state,
          demoTrendingSeed ? { demoTrendingSeed } : undefined,
        ));
        // At once, so that no timer of the automatic sync finds the link and permission from before.
        importIntentTransition.current = "suspend";
        try {
          flushSync(() => setStateNow((prev) => {
            before = prev;
            const limited = limitToRunningGistPermission(imported, prev, getGistStudioAccess()?.hasAuth === true);
            return applyWriteSettings(limited, githubWrites.project(limited.config));
          }));
        } finally {
          importIntentTransition.current = undefined;
        }
        // Only now, so that what the import itself stops does not count as withdrawn by the reader.
        keepSnapshot();
        endNoteDraftSession();
        showToast(t(lang, "toast.backupImported"));
        return { ok: true, kind: "backup" };
      }
      keepSnapshot();
      setStateNow((prev) => applyLegacyFollowImport(prev, classified.parsed));
      showToast(t(lang, "toast.legacyFollowImported"));
      return { ok: true, kind: "legacy" };
    },
    [bumpGeneration, clearUndoStack, githubWrites, resetFollowSync, showErrorToast, showToast],
  );

  const restorePreImportSnapshot = useCallback((): boolean => {
    const snapshot = preImportSnapshotRef.current;
    if (!snapshot) return false;
    const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
    bumpGeneration();
    clearUndoStack();
    resetFollowSync();
    const restored = restorePreImportSnapshotState(restoreAfterImport(snapshot, stateRef.current, verifiedGithubLoginRef.current));
    // At once, as for the import.
    importIntentTransition.current = "resume";
    try {
      flushSync(() => setStateNow(applyWriteSettings(restored, githubWrites.project(restored.config))));
    } finally {
      importIntentTransition.current = undefined;
    }
    preImportSnapshotRef.current = null;
    setCanRestorePreImport(false);
    endNoteDraftSession();
    showToast(formatPreImportRestored(lang));
    return true;
  }, [bumpGeneration, clearUndoStack, githubWrites, resetFollowSync, showToast]);

  const applyStarterPack = useCallback(
    (packId: string, opts: { syncToGithub?: boolean } = {}): boolean => {
      const curState = stateRef.current;
      const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const pack = getStarterPack(packId);
      if (!pack) {
        showErrorToast(formatStarterPackUnknown(lang));
        return false;
      }
      const runApply = (baseState: AsterismState) => {
        const applyLang = normalizeLocale(baseState.config.uiLanguage, "zh-TW");
        const plan = planStarterPack(baseState, pack, applyLang);
        const clearedDemo = activationClearsDemo(baseState);
        // A pending following preview is stale once the tastemaker set changes.
        pendingFollowingRef.current = null;
        bumpGeneration();
        clearUndoStack();
        setStateNow((prev) => applyStarterPackState(prev, pack, applyLang));
        if (opts.syncToGithub === true) {
          // Not rendered yet, but the follow queue must already see the switch to live mode.
          stateRef.current = applyStarterPackState(baseState, pack, applyLang);
          // People already tracked may still be missing on GitHub; excluded ones stay out.
          const logins = [...plan.added.map((tm) => tm.login), ...plan.skippedExisting];
          const targets = logins.filter((login) => !isMe(login));
          for (const login of targets) recordWriteIntent("follow_user", login, true);
          void getFollowSync()?.followAll(targets);
        }
        const title = getStarterPackText(pack, "title", applyLang);
        showToast(
          t(
            applyLang,
            clearedDemo ? "toast.coldStartPackAppliedLive" : "toast.coldStartPackApplied",
            { title, added: plan.added.length, skipped: planSkippedCount(plan) },
          ),
        );
      };
      // switching demo→live clears the demo snapshot, so ask explicitly first.
      // The single policy point is activationClearsDemo (stateTransitions.ts).
      if (activationClearsDemo(curState)) {
        const plan = planStarterPack(curState, pack, lang);
        const title = getStarterPackText(pack, "title", lang);
        void requestSafetyConfirm({
          title: t(lang, "activation.demoConfirm.packTitle", { title }),
          body: t(lang, "activation.demoConfirm.body"),
          details: [
            t(lang, "activation.demoConfirm.packDetails", {
              added: plan.added.length,
              skipped: planSkippedCount(plan),
            }),
          ],
          confirmLabel: t(lang, "activation.demoConfirm.confirm"),
          cancelLabel: t(lang, "activation.demoConfirm.cancel"),
          tone: "danger",
        }).then((confirmed) => {
          if (!confirmed) {
            showToast(t(lang, "toast.activationCancelled"));
            return;
          }
          runApply(stateRef.current);
        });
        return true;
      }
      runApply(curState);
      return true;
    },
    [bumpGeneration, clearUndoStack, isMe, showErrorToast, showToast],
  );

  /** Fetches the GitHub following list and reports what an import would change. */
  const previewFollowingImport = useCallback(
    async (rawUsername: string): Promise<ColdStartFollowingPreview> => {
      const curState = stateRef.current;
      const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const username = normalizeTastemakerLogin(rawUsername);
      if (!isValidGithubLogin(username)) {
        throw new Error(t(lang, "toast.invalidGithubLogin"));
      }
      const client = new GitHubClient({ http, storage, token: githubToken });
      const result = await fetchFollowingLogins(client, username, {
        limit: MAX_FOLLOWING_IMPORT,
        maxPages: 1,
      });
      const plan = planFollowingImport(curState, result.logins);
      pendingFollowingRef.current = {
        username,
        logins: result.logins,
        total: result.totalReturned,
        truncated: result.truncated,
      };
      return {
        username,
        willAdd: plan.added.length,
        skipped: planSkippedCount(plan),
        total: result.totalReturned,
        truncated: result.truncated,
        logins: plan.added.map((tm) => tm.login),
      };
    },
    [githubToken],
  );

  /** Applies the previously previewed following list; returns added/skipped counts. */
  const commitFollowingImport = useCallback(
    async (): Promise<ColdStartFollowingOutcome> => {
      const pending = pendingFollowingRef.current;
      if (!pending) {
        const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
        return { ok: false, error: t(lang, "coldstart.importNoPreview") };
      }
      if (followingImportInFlightRef.current) {
        const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
        return { ok: false, error: formatFollowingFailed(lang, "import already running") };
      }
      pendingFollowingRef.current = null;
      const initialLang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      // importing following from a demo session switches to live and clears
      // the demo snapshot, so confirm explicitly before touching any state.
      if (activationClearsDemo(stateRef.current)) {
        const initialPlan = planFollowingImport(stateRef.current, pending.logins);
        const confirmed = await requestSafetyConfirm({
          title: t(initialLang, "activation.demoConfirm.followingTitle", {
            username: pending.username,
          }),
          body: t(initialLang, "activation.demoConfirm.body"),
          details: [
            t(initialLang, "activation.demoConfirm.followingDetails", {
              added: initialPlan.added.length,
              skipped: planSkippedCount(initialPlan),
            }),
          ],
          confirmLabel: t(initialLang, "activation.demoConfirm.confirm"),
          cancelLabel: t(initialLang, "activation.demoConfirm.cancel"),
          tone: "danger",
        });
        if (!confirmed) {
          showToast(t(initialLang, "toast.activationCancelled"));
          return { ok: true, added: 0, skipped: 0 };
        }
      }
      const curState = stateRef.current;
      const lang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
      const clearedDemo = activationClearsDemo(curState);
      const plan = planFollowingImport(curState, pending.logins);
      const added = plan.added.length;
      const skipped = planSkippedCount(plan);

      followingImportInFlightRef.current = true;
      const epoch = generationRef.current;
      setFollowingImportProgress({
        active: true,
        completed: 0,
        total: pending.total,
        message: formatFollowingStart(lang, pending.username),
      });
      try {
        bumpGeneration();
        clearUndoStack();
        setStateNow((prev) =>
          applyFollowingImportState(prev, pending.username, pending.logins, {
            limit: MAX_FOLLOWING_IMPORT,
          }),
        );
        const message = t(
          lang,
          clearedDemo
            ? "toast.coldStartFollowingImportedLive"
            : "toast.coldStartFollowingImported",
          { added, skipped },
        );
        setFollowingImportProgress({
          active: false,
          completed: added,
          total: pending.total,
          message,
        });
        showToast(message);
        return { ok: true, added, skipped };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const message = formatFollowingFailed(lang, msg);
        setFollowingImportProgress({ active: false, completed: 0, total: 0, message });
        showErrorToast(message);
        return { ok: false, error: message };
      } finally {
        if (generationRef.current === epoch) {
          followingImportInFlightRef.current = false;
        }
      }
    },
    [bumpGeneration, clearUndoStack, showErrorToast, showToast],
  );

  const cancelFollowingImport = useCallback(() => {
    pendingFollowingRef.current = null;
  }, []);

  // expose the cold-start actions to the People view and the Settings
  // GitHub section without prop-drilling through App.tsx.
  useEffect(() => {
    const bridge: ColdStartBridge = {
      applyStarterPack: (packId, opts) => applyStarterPack(packId, opts),
      previewFollowing: previewFollowingImport,
      commitFollowing: commitFollowingImport,
      cancelFollowing: cancelFollowingImport,
    };
    setColdStartBridge(bridge);
    return () => setColdStartBridge(null);
  }, [applyStarterPack, cancelFollowingImport, commitFollowingImport, previewFollowingImport]);

  const resetToDemo = useCallback(async () => {
    const curState = stateRef.current;
    const curUiLang = normalizeLocale(curState.config.uiLanguage, "zh-TW");
    const plan = planResetToDemo(curState);
    if (plan.needsConfirmation) {
      // never overwrite live/real data silently. Produce a complete backup
      // in the existing export JSON format before asking, then reset only on confirm.
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      downloadTextFile({
        filename: `asterism-backup-before-reset-${stamp}.json`,
        content: JSON.stringify(curState, null, 2),
        mimeType: "application/json",
      });
      const { counts } = plan;
      const confirmed = await requestSafetyConfirm({
        title: t(curUiLang, "settings.data.resetConfirm.title"),
        body: t(curUiLang, "settings.data.resetConfirm.body"),
        details: [
          t(curUiLang, "settings.data.resetConfirm.events", { count: counts.events }),
          t(curUiLang, "settings.data.resetConfirm.repos", { count: counts.repos }),
          t(curUiLang, "settings.data.resetConfirm.decisions", { count: counts.decisions }),
          t(curUiLang, "settings.data.resetConfirm.notes", { count: counts.notes }),
          t(curUiLang, "settings.data.resetConfirm.backupNote"),
        ],
        confirmLabel: t(curUiLang, "settings.data.resetConfirm.confirm"),
        cancelLabel: t(curUiLang, "settings.data.resetConfirm.cancel"),
        tone: "danger",
      });
      if (!confirmed) return;
    }
    let demoState: AsterismState;
    try {
      demoState = await loadDemoState();
    } catch (err) {
      showErrorToast(err instanceof Error ? err.message : String(err));
      return;
    }
    const demo = migrateAndNormalizeState(demoState);
    const autoLlm = !llmApiKey.trim() ? pickBestLocalLlmConfig(localBridge) : null;
    bumpGeneration();
    clearUndoStack();
    resetFollowSync();
    preImportSnapshotRef.current = null;
    setCanRestorePreImport(false);
    const localizedDemo = applyUiLanguage(demo, curUiLang);
    // At once, so that nothing written for the old data comes after it.
    flushSync(() => setStateNow(
      autoLlm
        ? { ...localizedDemo, config: { ...localizedDemo.config, llm: autoLlm } }
        : localizedDemo,
    ));
    endNoteDraftSession();
    showToast(t(curUiLang, "toast.demoReset"));
  }, [bumpGeneration, clearUndoStack, llmApiKey, localBridge, resetFollowSync, showErrorToast, showToast]);

  const exportUnsavedState = useCallback(() => {
    downloadTextFile({
      filename: `asterism-unsaved-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`,
      content: JSON.stringify(stateRef.current, null, 2),
      mimeType: "application/json",
    });
  }, []);

  const exportRecoveryBackup = useCallback(
    async (id: string) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      const backup = await storage.readRecoveryBackup?.(id);
      if (!backup) return;
      downloadTextFile({
        filename: `asterism-recovery-${Date.now()}.json`,
        content: JSON.stringify(backup, null, 2),
        mimeType: "application/json",
      });
      showToast(t(lang, "settings.data.recovery.exportedToast"));
    },
    [showToast],
  );

  const discardRecoveryBackup = useCallback(
    async (id: string) => {
      const lang = normalizeLocale(stateRef.current.config.uiLanguage, "zh-TW");
      await storage.discardRecoveryBackup?.(id);
      setRecoveryBackups((prev) => prev.filter((b) => b.id !== id));
      showToast(t(lang, "settings.data.recovery.discardedToast"));
    },
    [showToast],
  );

  return {
    recoveryBackups,
    exportUnsavedState,
    exportRecoveryBackup,
    discardRecoveryBackup,
    state,
    hydrated,
    uiLanguage,
    summaryLanguage,
    activeSummaries,
    activeBriefs,
    setUiLanguage,
    /** @deprecated Alias of setUiLanguage: there is a single app language. */
    setSummaryLanguage: setUiLanguage,
    githubToken,
    setGithubToken,
    /** Another object after every sign-in, sign-out or new token. For comparing only. */
    credentialSession: gistCredential.controller,
    githubDeviceLogin: {
      native: runtime.mode !== "web",
      nativeFetch: nativeDeviceFetch,
      connect: connectGitHubDevice,
      disconnect: () => setGithubToken("", true),
      discoverSyncGists: discoverDeviceSyncGists,
      canSelectSyncGist: () => deviceGistChoicesRef.current?.isCurrent() ?? false,
      selectSyncGist: selectDeviceSyncGist,
    },
    llmApiKey,
    setLlmApiKey,
    /** Keeps its identity until the model settings or the key change. */
    llmClient,
    llmEnabled: llmClient.enabled,
    llmUsingLocalEnv,
    localBridge,
    syncProgress,
    summarizing,
    triagingRepo,
    reflecting,
    refreshingTrending,
    discoveryProgress,
    toast,
    dismissToast,
    showToast,
    showErrorToast,
    lastSyncError: lastSyncErrorInfo?.message ?? null,
    lastSyncErrorRateLimited: lastSyncErrorInfo?.rateLimited ?? false,
    lastSyncRetryAt: lastSyncErrorInfo?.retryAt ?? null,
    lastSyncErrorTitle: lastSyncErrorInfo?.title ?? null,
    dismissSyncError,
    syncDiffSummary: state.syncDiffSummary ?? null,
    newRepoKeys: state.newRepoKeys ?? [],
    newSignalRepos: state.newSignalRepos ?? state.newRepoKeys ?? [],
    undoStack,
    undoLastDecision,
    canRestorePreImport,
    restorePreImportSnapshot,
    followingImportProgress,
    applyStarterPack,
    updateConfig,
    decide,
    decideBatch,
    undoDecision,
    syncKeepToGithub: isSyncKeepToGithubEnabled(state.config),
    setSyncKeepToGithub,
    starSyncStatus: getStarSyncStatus(state),
    retryStarSync,
    unstarFromGithub,
    followSyncStatus,
    retryFollowSync,
    syncAllFollowingToGithub,
    pendingSyncCount,
    drainSyncQueueNow,
    retryDeadLetterSyncOps,
    reviewUncertainLists: uncertainLists ? reviewUncertainLists : undefined,
    abandonUncertainLists: uncertainLists ? abandonUncertainLists : undefined,
    drainingSyncQueue,
    updateDecisionNote,
    editDecisionNote,
    syncStars,
    cancelSync,
    refreshTrending,
    fetchReadme,
    summarizeRepos,
    runTriage,
    refreshTasteMemory,
    togglePreference: togglePreferenceAction,
    addPreference: addPreferenceAction,
    removePreference: removePreferenceAction,
    addTastemaker,
    removeTastemaker,
    updateTastemakerWeight,
    refreshSuggestions,
    followSuggestion,
    dismissSuggestion,
    restoreExcludedPerson,
    verifyGitHub,
    testLlm,
    importJsonConfig,
    applyLocalFollowConfig,
    applyLocalLlmProfile,
    refreshLocalBridge,
    resetToDemo,
    ...starManager,
    syncGithubStarLists,
  };
}
