/**
 * What this device remembers about syncing: the changes still waiting to reach the gist and a short
 * log of recent runs. Pure data rules, no I/O.
 *
 * Neither record can hold content. They store section names, counts, times, fixed codes and hashes
 * of row keys, so a token, a note, a repository name or a local path has no field to go into. The
 * readers below rebuild every record field by field and drop whatever else was stored.
 */
import { GIST_SYNC_SECTIONS, type GistSyncSection } from "./gistSyncPreview.ts";
import { GIST_ID_RE } from "./gistSync.ts";

export const GIST_SYNC_HISTORY_LIMIT = 20;
export const GIST_PENDING_KEY_LIMIT = 500;
/** Automatic retries of a temporary failure before the reader is asked. */
export const GIST_RETRY_LIMIT = 6;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 15 * 60_000;
const COUNT_LIMIT = 100_000;

/** Network trouble and GitHub 5xx both arrive as `network_error`. Refusals are never retried. */
export function isTransientGistFailure(code: string | undefined): boolean {
  return code === "gist_sync.network_error";
}

/** 30 s, doubling up to 15 minutes. `attempt` counts from 1. */
export function gistRetryDelay(attempt: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, Math.min(attempt, 20) - 1));
}

export interface GistPendingQueue {
  gistId: string;
  areas: GistSyncSection[];
  /** Hashes of the changed rows, so that editing one row twice counts once. */
  keys: string[];
  /** When the oldest waiting change was made. */
  since: string;
  attempts: number;
  /** Code of the last failure. */
  reason?: string;
}

export type GistSyncTrigger = "startup" | "foreground" | "edit" | "manual" | "offline";
export type GistSyncOutcome = "unchanged" | "merged" | "pushed" | "attention" | "failed";

export interface GistSyncEvent {
  at: string;
  trigger: GistSyncTrigger;
  outcome: GistSyncOutcome;
  /** Rows changed on this device and in the gist. */
  device: number;
  gist: number;
  reason?: string;
}

const TRIGGERS: readonly string[] = ["startup", "foreground", "edit", "manual", "offline"];
const OUTCOMES: readonly string[] = ["unchanged", "merged", "pushed", "attention", "failed"];
const REASON_RE = /^(?:gist_sync\.[a-z_]{1,40}|review|storage|remote_changed|concurrent_write|unknown)$/;
const KEY_RE = /^[0-9a-z]{1,7}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown, max = COUNT_LIMIT): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : 0;
const date = (value: unknown): string | null => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};
const reasonOf = (value: unknown): { reason?: string } =>
  typeof value === "string" && REASON_RE.test(value) ? { reason: value } : {};

export function gistPendingKey(section: GistSyncSection, key: string): string {
  const text = `${section}\n${key}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export function parseGistPendingQueue(value: unknown): GistPendingQueue | null {
  if (!isRecord(value)) return null;
  const since = date(value.since);
  if (typeof value.gistId !== "string" || !GIST_ID_RE.test(value.gistId) || !since) return null;
  const list = (rows: unknown): unknown[] => (Array.isArray(rows) ? rows : []);
  const areas = list(value.areas);
  return {
    gistId: value.gistId,
    areas: GIST_SYNC_SECTIONS.filter((section) => areas.includes(section)),
    keys: [...new Set(list(value.keys).filter((k): k is string => typeof k === "string" && KEY_RE.test(k)))]
      .slice(-GIST_PENDING_KEY_LIMIT),
    since,
    attempts: count(value.attempts, GIST_RETRY_LIMIT),
    ...reasonOf(value.reason),
  };
}

/** Adds changed rows to the queue of `gistId`; a queue of another gist is dropped. */
export function addGistPending(
  queue: GistPendingQueue | null,
  gistId: string,
  rows: ReadonlyArray<{ section: GistSyncSection; key: string }>,
  now: string,
): GistPendingQueue {
  const own = queue?.gistId === gistId ? queue : null;
  const areas = new Set([...(own?.areas ?? []), ...rows.map((row) => row.section)]);
  const keys = new Set([...(own?.keys ?? []), ...rows.map((row) => gistPendingKey(row.section, row.key))]);
  return {
    gistId,
    areas: GIST_SYNC_SECTIONS.filter((section) => areas.has(section)),
    keys: [...keys].slice(-GIST_PENDING_KEY_LIMIT),
    since: own?.since ?? now,
    attempts: own?.attempts ?? 0,
    ...reasonOf(own?.reason),
  };
}

export function parseGistSyncHistory(value: unknown): GistSyncEvent[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((row): GistSyncEvent[] => {
      if (!isRecord(row)) return [];
      const at = date(row.at);
      if (!at || !TRIGGERS.includes(row.trigger as string) || !OUTCOMES.includes(row.outcome as string)) return [];
      return [{
        at,
        trigger: row.trigger as GistSyncTrigger,
        outcome: row.outcome as GistSyncOutcome,
        device: count(row.device),
        gist: count(row.gist),
        ...reasonOf(row.reason),
      }];
    })
    .slice(0, GIST_SYNC_HISTORY_LIMIT);
}

/**
 * Newest first. Checks that found nothing replace each other, so that returning to the app all day
 * does not push the syncs that changed something out of the log.
 */
export function appendGistSyncEvent(history: readonly GistSyncEvent[], event: GistSyncEvent): GistSyncEvent[] {
  const rest = event.outcome === "unchanged" && history[0]?.outcome === "unchanged" ? history.slice(1) : history;
  return parseGistSyncHistory([event, ...rest]);
}
