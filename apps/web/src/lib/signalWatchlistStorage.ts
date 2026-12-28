import type { AlertPriority, SignalEventKind, SignalWatchRule } from "@asterism/core";

/**
 * The watch rules and which of their alerts were read, kept in this browser.
 *
 * Reading never throws: a broken payload falls back to the example rules and a broken entry is
 * dropped on its own. Fields are copied one by one, so a `__proto__` key in the payload never
 * reaches an object of the app. Writing never throws either: with a full or blocked storage the
 * changes last until the app is closed.
 */

export const SIGNAL_WATCHLIST_STORAGE_KEY = "asterism:signal-watchlist";

export const MAX_WATCH_RULES = 50;
/** The oldest keys leave first; by then their events are outside the scanned period. */
export const MAX_ALERT_KEYS = 4000;
const MAX_KEY_LENGTH = 300;
const MAX_NAME_LENGTH = 60;
const MAX_LIST_LENGTH = 20;
const MAX_ENTRY_LENGTH = 40;

/** The example rules. Their names are translated where they are shown. */
export const EXAMPLE_WATCH_IDS = ["example-rust-picks", "example-security-releases"] as const;
export type ExampleWatchId = (typeof EXAMPLE_WATCH_IDS)[number];

export interface SignalWatchlistState {
  watches: readonly SignalWatchRule[];
  seenAlertKeys: readonly string[];
  /** Off by default. Only has an effect in the desktop app. */
  notifyDesktop: boolean;
  /** Alerts that need no desktop notification any more; only kept up while it is on. */
  notifiedAlertKeys: readonly string[];
  /** Already on screen when the user enabled a rule or opted into macOS notifications. */
  quietAlertKeys: readonly string[];
  /** An in-flight or unconfirmed macOS request. Do not resubmit after a lost acknowledgement. */
  unconfirmedAlertKeys: readonly string[];
}

export type NewWatchRule = Pick<
  SignalWatchRule,
  | "name"
  | "languages"
  | "topics"
  | "minCurators"
  | "maxStars"
  | "permissiveLicenseOnly"
  | "priority"
>;

export function defaultSignalWatchlist(): SignalWatchlistState {
  return {
    watches: [
      {
        id: EXAMPLE_WATCH_IDS[0],
        name: "Rust picks",
        enabled: true,
        eventKinds: ["curator_star"],
        languages: ["Rust"],
        minCurators: 2,
        permissiveLicenseOnly: true,
        priority: "high",
      },
      {
        id: EXAMPLE_WATCH_IDS[1],
        name: "Security releases",
        enabled: true,
        eventKinds: ["security_advisory"],
        priority: "high",
      },
    ],
    seenAlertKeys: [],
    notifyDesktop: false,
    notifiedAlertKeys: [],
    quietAlertKeys: [],
    unconfirmedAlertKeys: [],
  };
}

const EVENT_KINDS: readonly SignalEventKind[] = [
  "curator_star",
  "release_published",
  "security_advisory",
  "repo_milestone",
];
const PRIORITIES: readonly AlertPriority[] = ["high", "medium", "low"];
const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return FORBIDDEN_KEYS.some((key) => Object.hasOwn(value, key))
    ? null
    : (value as Record<string, unknown>);
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim())
    .slice(0, max)
    .join("")
    .trimEnd();
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const entries = value.map((entry) => cleanText(entry, MAX_ENTRY_LENGTH)).filter(Boolean);
  return [...new Set(entries)].slice(0, MAX_LIST_LENGTH);
}

function cleanCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

function cleanKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value.filter(
    (key): key is string =>
      typeof key === "string" && key.length > 0 && key.length <= MAX_KEY_LENGTH,
  );
  return [...new Set(keys)].slice(-MAX_ALERT_KEYS);
}

function normalizeWatch(raw: unknown): SignalWatchRule | null {
  const record = asRecord(raw);
  if (!record) return null;
  const { id, enabled, priority } = record;
  const name = cleanText(record.name, MAX_NAME_LENGTH);
  if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || !name) return null;
  const kinds = Array.isArray(record.eventKinds)
    ? EVENT_KINDS.filter((kind) => (record.eventKinds as unknown[]).includes(kind))
    : [];
  return {
    id,
    name,
    // Anything unclear stays off rather than raising alerts nobody asked for.
    enabled: enabled === true,
    eventKinds: kinds,
    languages: cleanList(record.languages),
    topics: cleanList(record.topics),
    minCurators: cleanCount(record.minCurators),
    maxStars: cleanCount(record.maxStars),
    permissiveLicenseOnly: record.permissiveLicenseOnly === true,
    priority: PRIORITIES.find((known) => known === priority) ?? "medium",
  };
}

function normalizeWatches(raw: readonly unknown[]): SignalWatchRule[] {
  const byId = new Map<string, SignalWatchRule>();
  for (const entry of raw) {
    const watch = normalizeWatch(entry);
    if (watch && !byId.has(watch.id)) byId.set(watch.id, watch);
  }
  return [...byId.values()].slice(0, MAX_WATCH_RULES);
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readSignalWatchlist(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): SignalWatchlistState {
  const fallback = defaultSignalWatchlist();
  let record: Record<string, unknown> | null = null;
  try {
    record = asRecord(JSON.parse(storage?.getItem(SIGNAL_WATCHLIST_STORAGE_KEY) ?? "null"));
  } catch {
    return fallback;
  }
  if (!record) return fallback;
  return {
    // An empty list is a choice: the examples do not come back once they are deleted.
    watches: Array.isArray(record.watches) ? normalizeWatches(record.watches) : fallback.watches,
    seenAlertKeys: cleanKeys(record.seenAlertKeys),
    notifyDesktop: record.notifyDesktop === true,
    notifiedAlertKeys: cleanKeys(record.notifiedAlertKeys),
    quietAlertKeys: cleanKeys(record.quietAlertKeys),
    unconfirmedAlertKeys: cleanKeys(record.unconfirmedAlertKeys),
  };
}

export function writeSignalWatchlist(
  state: SignalWatchlistState,
  storage: Pick<Storage, "setItem"> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(SIGNAL_WATCHLIST_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Full or blocked storage: the watchlist stays in memory.
  }
}

/** Adds a rule at the end. Without a usable name, or with the list full, nothing changes. */
export function addWatch(
  state: SignalWatchlistState,
  draft: NewWatchRule,
  id: string = `watch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
): SignalWatchlistState {
  const watch = normalizeWatch({ ...draft, id, enabled: true });
  if (!watch || state.watches.length >= MAX_WATCH_RULES) return state;
  if (state.watches.some((known) => known.id === id)) return state;
  return { ...state, watches: [...state.watches, watch] };
}

export function setWatchEnabled(
  state: SignalWatchlistState,
  id: string,
  enabled: boolean,
): SignalWatchlistState {
  return {
    ...state,
    watches: state.watches.map((watch) => (watch.id === id ? { ...watch, enabled } : watch)),
  };
}

/** Removes a rule together with everything remembered about its alerts. */
export function removeWatch(state: SignalWatchlistState, id: string): SignalWatchlistState {
  const foreign = (key: string) => !key.startsWith(`${id}::`);
  return {
    ...state,
    watches: state.watches.filter((watch) => watch.id !== id),
    seenAlertKeys: state.seenAlertKeys.filter(foreign),
    notifiedAlertKeys: state.notifiedAlertKeys.filter(foreign),
    quietAlertKeys: state.quietAlertKeys.filter(foreign),
    unconfirmedAlertKeys: state.unconfirmedAlertKeys.filter(foreign),
  };
}

export function markAlertsSeen(
  state: SignalWatchlistState,
  keys: readonly string[],
): SignalWatchlistState {
  return { ...state, seenAlertKeys: cleanKeys([...state.seenAlertKeys, ...keys]) };
}

export function markAlertsNotified(
  state: SignalWatchlistState,
  keys: readonly string[],
): SignalWatchlistState {
  return { ...state, notifiedAlertKeys: cleanKeys([...state.notifiedAlertKeys, ...keys]) };
}

export function silenceAlerts(state: SignalWatchlistState, keys: readonly string[]): SignalWatchlistState {
  return { ...state, quietAlertKeys: cleanKeys([...state.quietAlertKeys, ...keys]) };
}

export function beginNotification(state: SignalWatchlistState, keys: readonly string[]): SignalWatchlistState {
  return { ...state, unconfirmedAlertKeys: cleanKeys([...state.unconfirmedAlertKeys, ...keys]) };
}

export function resolveNotification(
  state: SignalWatchlistState,
  keys: readonly string[],
  scheduled: boolean,
): SignalWatchlistState {
  const candidates = new Set(keys);
  const unconfirmedAlertKeys = state.unconfirmedAlertKeys.filter((key) => !candidates.has(key));
  const next = { ...state, unconfirmedAlertKeys };
  // A rule deleted while the OS was scheduling cannot have its alert history resurrected.
  return scheduled
    ? markAlertsNotified(next, state.unconfirmedAlertKeys.filter((key) => candidates.has(key)))
    : next;
}
