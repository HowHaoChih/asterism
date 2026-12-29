/**
 * Measures what Asterism keeps on this device, for the privacy footprint in Settings.
 *
 * Read-only: nothing is written, deleted or requested, not even the permission to keep the data.
 * Only counts and sizes leave this module. What cannot be read is reported as unknown, so a
 * blocked storage never breaks the panel.
 */
import {
  estimateJsonBytes,
  utf8ByteLength,
  type AsterismState,
  type FootprintCategoryId,
  type FootprintFacts,
  type FootprintMetric,
  type FootprintStorageInput,
} from "@asterism/core";
import {
  DB_NAME,
  DB_VERSION,
  LS_FALLBACK_KEY,
  RECOVERY_KEY_PREFIX,
  SECRET_PREFIX,
  STATE_KEY,
  STORE_CACHE,
  STORE_STATE,
} from "../../adapters/browser";
import { DESKTOP_UNLOAD_JOURNAL_KEY, UNLOAD_JOURNAL_KEY } from "../../adapters/unloadJournal";
import { getDesktopStorageHealth, isTauriRuntime } from "../../adapters/tauri";
import { mobilePlatform } from "../../lib/platform";
import {
  CONTRIBUTION_BLUEPRINT_STORAGE_KEY,
  countContributionChecklists,
} from "../../lib/contributionBlueprintStorage";
import { DECISION_REVIEW_STORAGE_KEY } from "../../lib/decisionReviewStorage";
import { LAST_VISIT_STORAGE_KEY } from "../../lib/lastVisitStorage";
import { PALETTE_HISTORY_STORAGE_KEY } from "../../lib/paletteHistory";
import { READING_QUEUE_STORAGE_KEY, readReadingQueue } from "../../lib/readingQueue";
import { SIGNAL_WATCHLIST_STORAGE_KEY, readSignalWatchlist } from "../../lib/signalWatchlistStorage";
import { SMART_COLLECTIONS_STORAGE_KEY } from "../../lib/smartCollectionStorage";
import { SPACED_REVIEW_STORAGE_KEY, readSpacedReviews } from "../../lib/spacedReviewStorage";
import { WEEKLY_REVIEW_STORAGE_KEY, readWeeklyReviewWeeks } from "../../lib/weeklyReviewStorage";
import { PREFERENCE_CHOICE_ACKS_KEY, PREFERENCE_CHOICES_KEY } from "../../lib/preferenceWrites";
import { GIST_AUTO_HISTORY_REVIEW_KEY, GIST_AUTO_PENDING_KEY, GIST_CREDENTIAL_CHANGED_KEY } from "../../store/gistAutoStatus";
import { GIST_CREATE_PENDING_KEY, GIST_CREATE_RECOVERED_KEY } from "../../store/gistCreateRecovery";
import { GIST_SYNC_HISTORY_KEY, GIST_SYNC_QUEUE_KEY } from "../../store/gistSyncJournal";
import { CHANGELOG_BASELINE_KEY } from "../library/changelogBaseline";

/** Longer than any healthy read; a blocked database must not keep the panel waiting. */
const TIMEOUT_MS = 5_000;

export interface FootprintMeasurement {
  metrics: FootprintMetric[];
  storage: FootprintStorageInput | null;
  measuredAt: number;
}

// ---------------------------------------------------------------------------
// The state
// ---------------------------------------------------------------------------

/** Where the parts of the state belong. Everything else, new fields included, is `settings`. */
const SECTION_CATEGORY: Partial<Record<keyof AsterismState, FootprintCategoryId>> = {
  repos: "library",
  events: "library",
  userOrgs: "library",
  starCollections: "library",
  savedViews: "library",
  starHistory: "library",
  exploreCaptures: "library",
  newRepoKeys: "library",
  newSignalRepos: "library",
  decisions: "decisions",
  decisionAnnotations: "decisions",
  repoUsageStatus: "decisions",
  repoUsageStatusUpdatedAt: "decisions",
  tasteMemory: "decisions",
  curationRules: "rules",
  summaries: "briefs",
  briefs: "briefs",
  summariesByLang: "briefs",
  briefsByLang: "briefs",
};

const countKeys = (...records: Array<object | undefined>) =>
  new Set(records.flatMap((record) => Object.keys(record ?? {}))).size;

/** The state is stored section by section as JSON, so each section is measured the same way. */
export function measureState(state: AsterismState): FootprintMetric[] {
  const sizes = Object.entries(state).map(
    ([name, value]): FootprintMetric => ({
      category: SECTION_CATEGORY[name as keyof AsterismState] ?? "settings",
      bytes: estimateJsonBytes(value),
    }),
  );
  return [
    ...sizes,
    { category: "library", items: Object.keys(state.repos).length, bytes: 0 },
    { category: "decisions", items: countKeys(state.decisions, state.decisionAnnotations), bytes: 0 },
    { category: "rules", items: state.curationRules?.length ?? 0, bytes: 0 },
    {
      category: "briefs",
      items: countKeys(
        state.summaries,
        state.briefs,
        ...Object.values(state.summariesByLang ?? {}),
        ...Object.values(state.briefsByLang ?? {}),
      ),
      bytes: 0,
    },
  ];
}

// ---------------------------------------------------------------------------
// localStorage
// ---------------------------------------------------------------------------

/**
 * Every namespace this app writes to `localStorage`, except the copy of the state and the secrets,
 * which are handled on their own. A test compares this list with the sources.
 */
const LOCAL_CATEGORY: ReadonlyMap<string, FootprintCategoryId> = new Map([
  [DECISION_REVIEW_STORAGE_KEY, "decisions"],
  [READING_QUEUE_STORAGE_KEY, "queue"],
  [SPACED_REVIEW_STORAGE_KEY, "queue"],
  ["asterism:reading-sessions", "queue"],
  ["asterism:github-write-account", "queue"],
  ["asterism:github-write-intent", "queue"],
  [WEEKLY_REVIEW_STORAGE_KEY, "reviews"],
  [CONTRIBUTION_BLUEPRINT_STORAGE_KEY, "reviews"],
  ["asterism:daily-brief", "reviews"],
  [SIGNAL_WATCHLIST_STORAGE_KEY, "watchlist"],
  [CHANGELOG_BASELINE_KEY, "snapshots"],
  [LAST_VISIT_STORAGE_KEY, "snapshots"],
  ["asterism:appearance-preferences", "settings"],
  ["asterism:curation-habit-goals", "settings"],
  ["asterism:explore-filter-presets", "settings"],
  ["asterism:list-density", "settings"],
  ["asterism:onboarding-checklist", "settings"],
  ["asterism:github-write-permissions", "settings"],
  ["asterism:github-write-credential-revision", "settings"],
  [SMART_COLLECTIONS_STORAGE_KEY, "settings"],
  [GIST_AUTO_PENDING_KEY, "settings"],
  [PREFERENCE_CHOICES_KEY, "settings"],
  [PREFERENCE_CHOICE_ACKS_KEY, "settings"],
  [GIST_AUTO_HISTORY_REVIEW_KEY, "settings"],
  [GIST_CREDENTIAL_CHANGED_KEY, "settings"],
  [GIST_SYNC_QUEUE_KEY, "settings"],
  [GIST_CREATE_PENDING_KEY, "settings"],
  [GIST_CREATE_RECOVERED_KEY, "settings"],
  [GIST_SYNC_HISTORY_KEY, "settings"],
  [PALETTE_HISTORY_STORAGE_KEY, "settings"],
  ["asterism_theme", "settings"],
  ["asterism_ui_language", "settings"],
  ["asterism_github_oauth_client_id", "settings"],
  ["asterism_github_oauth_proxy_origin", "settings"],
]);

/** `asterism:last-visit:demo` belongs to `asterism:last-visit`: some keys end with a library. */
const localNamespace = (key: string) => key.split(":", 2).join(":");

/** The category of an entry, or null for a name this version does not know. */
export function localStorageCategory(key: string): FootprintCategoryId | null {
  return LOCAL_CATEGORY.get(localNamespace(key)) ?? null;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * The entries of this app in `localStorage`. Keys and tokens are left out entirely, their size
 * included. An unknown entry of this app counts as `settings`, so the total stays complete, and a
 * broken one still takes up its room. `fallbackBytes` is the size of a copy of the state, if any.
 */
export function measureLocalStorage(storage: Storage | null = browserStorage()): {
  metrics: FootprintMetric[];
  fallbackBytes: number | null;
} {
  const unknown = (["queue", "reviews", "watchlist", "snapshots"] as const).map(
    (category): FootprintMetric => ({ category }),
  );
  if (!storage) return { metrics: unknown, fallbackBytes: null };
  try {
    const metrics: FootprintMetric[] = [];
    let fallbackBytes: number | null = null;
    let hasWatchlist = false;
    let reviews = countContributionChecklists(storage);
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      // Other apps can share this origin, for example on localhost.
      if (!key || !/^asterism[:_]/.test(key) || key.startsWith(SECRET_PREFIX)) continue;
      const text = storage.getItem(key) ?? "";
      const bytes = utf8ByteLength(key) + utf8ByteLength(text);
      // The unload journal is part of the state copy until the next load replays it.
      if ([LS_FALLBACK_KEY, UNLOAD_JOURNAL_KEY, DESKTOP_UNLOAD_JOURNAL_KEY].includes(key)) {
        fallbackBytes = (fallbackBytes ?? 0) + bytes;
        continue;
      }
      hasWatchlist ||= key === SIGNAL_WATCHLIST_STORAGE_KEY;
      if (localNamespace(key) === WEEKLY_REVIEW_STORAGE_KEY) {
        // Reads the text at hand: looking it up by library could find another entry twice.
        reviews += readWeeklyReviewWeeks("", { getItem: () => text }).size;
      }
      const category = localStorageCategory(key) ?? "settings";
      metrics.push({ category, items: category === "snapshots" ? 1 : null, bytes });
    }
    const queued = [...readReadingQueue(storage), ...readSpacedReviews(storage)];
    metrics.push(
      { category: "queue", items: new Set(queued.map(({ fullName }) => fullName.toLowerCase())).size, bytes: 0 },
      { category: "reviews", items: reviews, bytes: 0 },
      {
        category: "watchlist",
        // Without a saved list the reader returns examples, which are not stored.
        items: hasWatchlist ? readSignalWatchlist(storage).watches.length : 0,
        bytes: 0,
      },
      { category: "snapshots", items: 0, bytes: 0 },
    );
    return { metrics, fallbackBytes };
  } catch {
    return { metrics: unknown, fallbackBytes: null };
  }
}

// ---------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------

interface DatabaseSizes {
  hasState: boolean;
  recovery: { items: number; bytes: number };
  cache: { items: number; bytes: number };
}

const emptySizes = (): DatabaseSizes => ({
  hasState: false,
  recovery: { items: 0, bytes: 0 },
  cache: { items: 0, bytes: 0 },
});

/** Opens the database without creating it. Null when there is none yet. */
function openExisting(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let missing = false;
    request.onupgradeneeded = () => {
      // Creating the stores is up to the storage adapter. Aborting leaves no database behind.
      missing = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => (missing ? resolve(null) : reject(request.error));
    request.onblocked = () => reject(new Error("blocked"));
  });
}

/** Null when the database cannot be read. */
export async function measureDatabase(): Promise<DatabaseSizes | null> {
  let db: IDBDatabase | null = null;
  let timer: number | undefined;
  let expired = false;
  const read = async () => {
    const opened = await openExisting();
    if (!opened) return emptySizes();
    if (expired) {
      opened.close();
      return null;
    }
    db = opened;
    return new Promise<DatabaseSizes>((resolve, reject) => {
      const sizes = emptySizes();
      const tx = opened.transaction([STORE_STATE, STORE_CACHE], "readonly");
      const add = (store: string, range: IDBKeyRange | null, sum: { items: number; bytes: number }) => {
        const request = tx.objectStore(store).openCursor(range);
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          sum.items += 1;
          sum.bytes += utf8ByteLength(String(cursor.key)) + (estimateJsonBytes(cursor.value) ?? 0);
          cursor.continue();
        };
      };
      add(STORE_CACHE, null, sizes.cache);
      add(STORE_STATE, IDBKeyRange.bound(RECOVERY_KEY_PREFIX, `${RECOVERY_KEY_PREFIX}\uffff`), sizes.recovery);
      const primary = tx.objectStore(STORE_STATE).count(STATE_KEY);
      primary.onsuccess = () => {
        sizes.hasState = primary.result > 0;
      };
      tx.oncomplete = () => resolve(sizes);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  try {
    return await Promise.race([
      read(),
      new Promise<null>((resolve) => {
        timer = window.setTimeout(() => {
          expired = true;
          resolve(null);
        }, TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
    (db as IDBDatabase | null)?.close();
  }
}

// ---------------------------------------------------------------------------
// The whole footprint
// ---------------------------------------------------------------------------

/** What the browser says about its storage. Never asks for a permission. */
export async function readStorageEstimate(): Promise<FootprintStorageInput | null> {
  const manager = typeof navigator === "undefined" ? undefined : navigator.storage;
  const [estimate, persisted] = await Promise.all([
    Promise.resolve(manager?.estimate?.()).catch(() => undefined),
    Promise.resolve(manager?.persisted?.()).catch(() => undefined),
  ]);
  if (!estimate && persisted === undefined) return null;
  return { usage: estimate?.usage, quota: estimate?.quota, persisted };
}

export async function measureFootprint(state: AsterismState): Promise<FootprintMeasurement> {
  const desktop = isTauriRuntime();
  const local = measureLocalStorage();
  const [database, health, storage] = await Promise.all([
    measureDatabase(),
    desktop ? getDesktopStorageHealth() : null,
    // On the desktop the data lies in files, which the figures of the webview do not cover.
    desktop ? null : readStorageEstimate().catch(() => null),
  ]);
  const metrics = [
    ...measureState(state),
    ...local.metrics,
    { category: "cache", ...database?.cache } as FootprintMetric,
    { category: "snapshots", ...database?.recovery } as FootprintMetric,
  ];
  if (desktop) {
    metrics.push(
      { category: "cache", items: health?.cacheEntryCount, bytes: health?.cacheTotalBytes },
      { category: "snapshots", items: health?.backupCount, bytes: health?.backupTotalBytes },
    );
  }
  // Without a state in the database this copy is the state itself, which is measured already.
  if (local.fallbackBytes !== null && (database?.hasState || health?.stateExists)) {
    metrics.push({ category: "snapshots", items: 1, bytes: local.fallbackBytes });
  }
  return { metrics, storage, measuredAt: Date.now() };
}

// ---------------------------------------------------------------------------
// The facts behind the checklist
// ---------------------------------------------------------------------------

export interface FootprintConnection {
  /** A key or token was entered by hand. */
  hasManualKey: boolean;
  /** A key comes from an environment variable. */
  hasEnvironmentKey: boolean;
  /** Requests to GitHub carry a token, from wherever it comes. */
  hasGithubToken: boolean;
  llmEnabled: boolean;
}

/** Only looks for the names of the entries, never at a key. */
function hasStoredSecret(): boolean {
  try {
    const storage = browserStorage();
    for (let i = 0; i < (storage?.length ?? 0); i++) {
      if (storage!.key(i)?.startsWith(SECRET_PREFIX)) return true;
    }
  } catch {
    // Blocked storage holds no key either.
  }
  return false;
}

function isLoopback(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(hostname);
  } catch {
    return false;
  }
}

export function footprintFacts(
  { config }: Pick<AsterismState, "config">,
  { hasManualKey, hasEnvironmentKey, hasGithubToken, llmEnabled }: FootprintConnection,
): FootprintFacts {
  const desktop = isTauriRuntime();
  const { gistSync, autoGistSync, llm } = config;
  return {
    platform: desktop ? "desktop" : "browser",
    credentials:
      // The desktop app falls back to the browser storage when the keychain fails.
      hasStoredSecret() || (hasManualKey && !desktop)
        ? "browser"
        : hasManualKey
          ? // iOS has no keystore yet, see MobileFallbackSecretBackend.
            mobilePlatform() === "ios"
            ? "memory"
            : "keychain"
          : hasEnvironmentKey
            ? "environment"
            : "none",
    // Writes need a token, and the demo never sends any.
    githubSync: config.mode === "live" && hasGithubToken,
    // The automatic backup needs a Gist to write to.
    gistBackup: !gistSync?.gistId ? "off" : autoGistSync === true ? "automatic" : "manual",
    aiProvider: !llmEnabled ? "off" : isLoopback(llm.baseUrl) ? "local" : "remote",
  };
}
