import { STORAGE_ERROR_CODES, type StorageErrorCode } from "./errorCodes.ts";
import type { AsterismState } from "./types.ts";

// Compatibility: these used to be declared here.
export { STORAGE_ERROR_CODES, type StorageErrorCode };

/**
 * Platform-agnostic boundary ports.
 *
 * Web mode binds these to IndexedDB/localStorage + browser fetch (or local Vite bridge when running locally).
 * Desktop mode (Tauri v2) swaps them for native SQLite + Rust reqwest (no CORS) + OS Keychain
 * without changing any signal, agent, or UI code.
 */
export interface HttpAuthHint {
  kind: "github" | "llm";
  envVar?: string;
  headerStyle?: "bearer" | "x-api-key" | "x-goog-api-key";
}

export interface HttpRequest {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  auth?: HttpAuthHint;
  /** Optional caller-provided cancellation signal (aborts the in-flight request). */
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}

export interface HttpPort {
  request(req: HttpRequest): Promise<HttpResponse>;
}

export interface CacheEntry {
  etag?: string;
  headers?: Record<string, string>;
  body: unknown;
  savedAt: string;
}

/**
 * A persisted state snapshot together with the metadata used to decide which of two copies
 * (native storage vs webview storage) is newer.
 */
export interface StoredStateEnvelope {
  state: AsterismState;
  revision: number;
  savedAt: number;
  /** True when the snapshot was stored inside the revision envelope. */
  enveloped?: boolean;
}

export interface RecoveryBackupInfo {
  id: string;
  /** Wall-clock time (ms) the backup was written. */
  savedAt: number;
  /** Revision the conflicting tab had last read or written. */
  baseRevision: number;
  /** Newer revision that was found in storage. */
  storedRevision: number;
}

export interface StoragePort {
  loadState(): Promise<AsterismState | null>;
  /**
   * Optional: loads the persisted state together with its revision metadata. Ports that
   * cannot expose the metadata simply omit this method.
   */
  loadStateEnvelope?(): Promise<StoredStateEnvelope | null>;
  saveState(state: AsterismState): Promise<void>;
  /**
   * Optional: tells the port which state the app actually hydrated (after migration and
   * default-filling). Sections that were absent from storage are then only persisted once the
   * user changes them, so defaults never overwrite data that might still be recoverable.
   */
  acknowledgeHydratedState?(state: AsterismState): void;
  /**
   * Optional: keeps unsaved changes synchronously for the next load, for a page that is about to
   * reload or close and cannot wait for `saveState`.
   */
  journalUnsaved?(state: AsterismState): void;
  /**
   * Optional: recovery backups of unsaved changes that a refused (conflicting) save left behind.
   * They are never merged automatically; the user can export or discard them.
   */
  listRecoveryBackups?(): Promise<RecoveryBackupInfo[]>;
  readRecoveryBackup?(id: string): Promise<AsterismState | null>;
  discardRecoveryBackup?(id: string): Promise<void>;
  /** Optional: stores `state` as a recovery backup after a conflict raised elsewhere (e.g. native). */
  saveRecoveryBackup?(state: AsterismState, conflict: StorageConflictError): Promise<void>;
  getCache(key: string): Promise<CacheEntry | null>;
  setCache(key: string, entry: CacheEntry): Promise<void>;
}

export interface SecretPort {
  getSecret(key: string): Promise<string>;
  setSecret(key: string, value: string): Promise<void>;
  clearSecret(key: string): Promise<void>;
}

export class FetchHttpPort implements HttpPort {
  async request(req: HttpRequest): Promise<HttpResponse> {
    const controller = new AbortController();
    const timer = req.timeoutMs
      ? setTimeout(() => controller.abort(), req.timeoutMs)
      : null;
    const externalSignal = req.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
    try {
      const res = await fetch(req.url, {
        method: req.method ?? "GET",
        headers: req.headers,
        body: req.body,
        signal: controller.signal,
      });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      const text = await res.text();
      return { status: res.status, headers, text };
    } finally {
      if (timer) clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }
}

export class MemoryStoragePort implements StoragePort {
  private state: AsterismState | null = null;
  private cache = new Map<string, CacheEntry>();

  async loadState(): Promise<AsterismState | null> {
    return this.state ? structuredClone(this.state) : null;
  }

  async saveState(state: AsterismState): Promise<void> {
    this.state = structuredClone(state);
  }

  async getCache(key: string): Promise<CacheEntry | null> {
    return this.cache.get(key) ?? null;
  }

  async setCache(key: string, entry: CacheEntry): Promise<void> {
    this.cache.set(key, entry);
  }
}

export class MemorySecretPort implements SecretPort {
  private secrets = new Map<string, string>();
  async getSecret(key: string): Promise<string> {
    return this.secrets.get(key) ?? "";
  }
  async setSecret(key: string, value: string): Promise<void> {
    this.secrets.set(key, value);
  }
  async clearSecret(key: string): Promise<void> {
    this.secrets.delete(key);
  }
}

/**
 * Thrown by StoragePort.saveState when the persisted state was updated by another writer
 * since this one last read or wrote it. Nothing is merged or overwritten.
 */
export class StorageConflictError extends Error {
  readonly code: StorageErrorCode = STORAGE_ERROR_CODES.conflict;
  readonly storedRevision: number;
  readonly knownRevision: number;

  constructor(storedRevision: number, knownRevision: number) {
    super(
      `Stored state revision ${storedRevision} is newer than the revision this tab last saw (${knownRevision}); save refused.`,
    );
    this.name = "StorageConflictError";
    this.storedRevision = storedRevision;
    this.knownRevision = knownRevision;
  }
}

export function isStorageConflictError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === STORAGE_ERROR_CODES.conflict
  );
}
