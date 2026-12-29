import type { GistAutoFailureCode } from "./gistStudio";
import { clearGistPendingQueue } from "./gistSyncJournal";

export type GistAutoPhase = "idle" | "checking" | "syncing" | "synced" | "paused_attention" | "offline_pending";

export interface GistAutoStatus {
  phase: GistAutoPhase;
  lastCheckedAt?: string;
  error?: GistAutoFailureCode;
}

const INITIAL: GistAutoStatus = { phase: "idle" };
let current = INITIAL;
const listeners = new Set<() => void>();

export function publishGistAutoStatus(next: GistAutoStatus = INITIAL): void {
  current = next;
  for (const listener of listeners) listener();
}

export const getGistAutoStatus = () => current;
export function subscribeGistAutoStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const GIST_AUTO_RETRY = "asterism:gist-auto-retry";
export const GIST_AUTO_CHECK = "asterism:gist-auto-check";
export const GIST_AUTO_QUEUE = "asterism:gist-auto-queue";
export const GIST_CONTENT_CHANGE = "asterism:gist-content-change";
export const GIST_AUTO_PENDING_KEY = "asterism:gist-auto-pending";
export const GIST_AUTO_HISTORY_REVIEW_KEY = "asterism:gist-auto-review-history";

export function notifyGistContentChange(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(GIST_CONTENT_CHANGE));
}

export function hasVerifiedGistWrite(link: { writeVerified?: boolean; reviewRequired?: boolean; lastDirection?: string } | undefined): boolean {
  return !link?.reviewRequired && (link?.writeVerified ?? link?.lastDirection === "push");
}

function hasGistFlag(key: string, gistId: string): boolean {
  try {
    return localStorage.getItem(key) === gistId;
  } catch {
    return false;
  }
}

function saveGistFlag(key: string, gistId?: string): void {
  try {
    if (gistId) localStorage.setItem(key, gistId);
    else localStorage.removeItem(key);
  } catch {
    // The in-memory scheduler still retains pending work.
  }
}

export const gistAutoPending = (gistId: string) => hasGistFlag(GIST_AUTO_PENDING_KEY, gistId);
export const gistAutoNeedsHistoryReview = (gistId: string) => hasGistFlag(GIST_AUTO_HISTORY_REVIEW_KEY, gistId);
export function rememberGistAutoPending(gistId?: string): void {
  saveGistFlag(GIST_AUTO_PENDING_KEY, gistId);
  if (!gistId) clearGistPendingQueue();
}
export const rememberGistAutoHistoryReview = (gistId?: string) => saveGistFlag(GIST_AUTO_HISTORY_REVIEW_KEY, gistId);
export const GIST_CREDENTIAL_CHANGED_KEY = "asterism:gist-credential-changed";

export const isGistCredentialPending = (revision: string | null | undefined) => revision?.startsWith("pending:") === true;

export function readGistCredentialRevision(): string | null {
  try {
    return localStorage.getItem(GIST_CREDENTIAL_CHANGED_KEY);
  } catch {
    return null;
  }
}
