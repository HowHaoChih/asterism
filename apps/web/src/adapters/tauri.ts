import {
  FetchHttpPort,
  hasAuthHeader,
  isStorageConflictError,
  StorageConflictError,
  type AsterismState,
  type CacheEntry,
  type HttpAuthHint,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type SecretPort,
  type StoragePort,
  type StoredStateEnvelope,
  type SupportedLocale,
} from "@asterism/core";
import { BrowserSecretPort, BrowserStoragePort, isNewer, unwrapStoredState } from "./browser";
import type { LocalBridgeState, LocalFollowConfig } from "./bridge";
import { revokeStoredGistPermission } from "../store/gistSyncMeta";
import {
  applyJournal,
  DESKTOP_UNLOAD_JOURNAL_KEY,
  diffState,
  readUnloadJournal,
  removeUnloadJournal,
  writeUnloadJournal,
} from "./unloadJournal";
import { isApplePlatform, mobilePlatform } from "../lib/platform";

/**
 * Tauri v2 desktop runtime adapter.
 *
 * Binds the core ports to the native commands registered in `apps/desktop/src-tauri`:
 * - HttpPort    → `desktop_http_request` (reqwest, no CORS, SSRF guard, env secrets injected natively)
 * - StoragePort → `storage_*` (atomic JSON documents in the OS app data dir)
 * - SecretPort  → `secret_*` (OS keychain)
 * - bootstrap   → `desktop_bootstrap` (env var names, follow.json, Ollama models — never raw env secrets)
 *
 * `@tauri-apps/api/core` is imported lazily so plain web bundles never execute Tauri code.
 */

export type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export const DESKTOP_RUNTIME = "desktop-native" as const;

/** Tauri v2 injects `window.__TAURI_INTERNALS__` into every webview it owns. */
export function isTauriRuntime(target: unknown = typeof window === "undefined" ? undefined : window): boolean {
  return Boolean(
    target &&
      typeof target === "object" &&
      "__TAURI_INTERNALS__" in target &&
      (target as Record<string, unknown>).__TAURI_INTERNALS__,
  );
}

export function signalNotificationsAvailable(): boolean {
  return isTauriRuntime() && mobilePlatform() !== "ios";
}

export function usesMacSignalNotifications(): boolean {
  return isTauriRuntime() && !mobilePlatform() && isApplePlatform();
}

let defaultInvokePromise: Promise<TauriInvoke> | null = null;

/** Lazily resolves `invoke` from `@tauri-apps/api/core` (mockable with `vi.mock`). */
export function loadTauriInvoke(): Promise<TauriInvoke> {
  if (!defaultInvokePromise) {
    defaultInvokePromise = import("@tauri-apps/api/core").then((mod) => mod.invoke as TauriInvoke);
    defaultInvokePromise.catch(() => {
      defaultInvokePromise = null;
    });
  }
  return defaultInvokePromise;
}

/** Optional explicit `invoke` (tests / custom shells); defaults to the lazy `@tauri-apps/api/core` import. */
type InvokeSource = TauriInvoke;

function makeInvoker(source?: InvokeSource): () => Promise<TauriInvoke> {
  if (!source) return loadTauriInvoke;
  return async () => source;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function warn(scope: string, err: unknown): void {
  if (typeof console !== "undefined") {
    console.warn(`[asterism:tauri] ${scope} failed, using browser fallback: ${errorMessage(err)}`);
  }
}

const UNAVAILABLE_STATE: LocalBridgeState = {
  checked: true,
  available: false,
  detectedEnvVars: [],
  hasGithubToken: false,
  followConfig: null,
  ollamaModels: [],
};

export interface DesktopBootstrapPayload {
  available: boolean;
  runtime?: string;
  platform?: string;
  version?: string;
  detectedEnvVars?: unknown[];
  hasGithubToken?: boolean;
  followConfig?: LocalFollowConfig | null;
  followConfigPath?: string | null;
  ollamaModels?: unknown[];
  dataDir?: string;
  secretStore?: string;
}

/** Native equivalent of `fetchLocalBootstrap()`; resolves to the same `LocalBridgeState` shape. */
export async function fetchTauriBootstrap(
  source?: InvokeSource,
  onMetadata?: (data: DesktopBootstrapPayload) => void,
): Promise<LocalBridgeState> {
  try {
    const invoke = await makeInvoker(source)();
    const data = await invoke<DesktopBootstrapPayload>("desktop_bootstrap");
    if (!data || data.available !== true) return UNAVAILABLE_STATE;
    onMetadata?.(data);
    return {
      checked: true,
      available: true,
      detectedEnvVars: Array.isArray(data.detectedEnvVars) ? data.detectedEnvVars.map(String) : [],
      hasGithubToken: Boolean(data.hasGithubToken),
      followConfig: data.followConfig ?? null,
      ollamaModels: Array.isArray(data.ollamaModels) ? data.ollamaModels.map(String) : [],
    };
  } catch (err) {
    warn("desktop_bootstrap", err);
    return UNAVAILABLE_STATE;
  }
}

interface NativeHttpResponse {
  status: number;
  headers: Record<string, string>;
  text: string;
}

/**
 * Native HttpPort. Every request goes through Rust (no CORS). Credentials from env vars are
 * injected natively only when the caller did not supply its own key, mirroring BridgeHttpPort.
 * Native policy rejections (SSRF, credential scope) surface as errors — they never silently
 * fall back to the webview's fetch.
 */
export class TauriHttpPort implements HttpPort {
  private readonly getInvoke: () => Promise<TauriInvoke>;
  private readonly fallback: HttpPort;
  private state: LocalBridgeState = UNAVAILABLE_STATE;
  private requestSeq = 0;

  constructor(source?: InvokeSource, fallback: HttpPort = new FetchHttpPort()) {
    this.getInvoke = makeInvoker(source);
    this.fallback = fallback;
  }

  setBridgeState(next: LocalBridgeState): void {
    this.state = next;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    let invoke: TauriInvoke;
    try {
      invoke = await this.getInvoke();
    } catch (err) {
      warn("http bridge", err);
      return this.fallback.request(req);
    }

    const callerAuth = hasAuthHeader(req.headers);
    let auth: HttpAuthHint | undefined;
    if (req.auth?.kind === "llm") {
      auth = callerAuth ? undefined : req.auth;
    } else if (req.url.startsWith("https://api.github.com/") && !callerAuth && this.state.hasGithubToken) {
      auth = { kind: "github" };
    } else if (req.auth?.kind === "github" && !callerAuth) {
      auth = req.auth;
    }

    const signal = req.signal;
    if (signal?.aborted) {
      throw new Error("Request aborted.");
    }
    // Every native request carries an id so an abort can be routed to the in-flight
    // request on the Rust side.
    this.requestSeq += 1;
    const requestId = `http-${Date.now().toString(36)}-${this.requestSeq}`;
    let aborted = false;
    const onAbort = (): void => {
      aborted = true;
      void invoke("desktop_http_cancel", { requestId }).catch(() => undefined);
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const res = await invoke<NativeHttpResponse>("desktop_http_request", {
        req: {
          url: req.url,
          method: req.method ?? "GET",
          headers: req.headers,
          body: req.body,
          timeoutMs: req.timeoutMs ?? 45_000,
          auth,
        },
        requestId,
      });
      return {
        status: typeof res?.status === "number" ? res.status : 502,
        headers: res?.headers && typeof res.headers === "object" ? res.headers : {},
        text: typeof res?.text === "string" ? res.text : "",
      };
    } catch (err) {
      if (aborted || signal?.aborted) {
        throw new Error("Request aborted.");
      }
      throw new Error(errorMessage(err));
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

/**
 * Native StoragePort. Falls back to the webview's IndexedDB if a command fails, and migrates a
 * pre-existing webview state into native storage on first launch.
 */
/** Envelope marker shared with the webview storage port. */
const STATE_ENVELOPE_VERSION = 1;

interface StateCandidate {
  state: AsterismState;
  revision: number;
  savedAt: number;
  enveloped: boolean;
}

function toCandidate(envelope: StoredStateEnvelope): StateCandidate {
  return {
    state: envelope.state,
    revision: envelope.revision ?? 0,
    savedAt: envelope.savedAt ?? 0,
    enveloped: envelope.enveloped ?? false,
  };
}

/** Prefix of the error string Rust returns when its checked save finds a newer revision. */
const NATIVE_CONFLICT_MARKER = "storage_conflict";

const savesInFlight = new Set<Promise<void>>();
let restoreInFlight: Promise<void> | null = null;

/**
 * Runs a restore while no save is running. A save writes the native document first and its
 * webview mirror second; a restore between the two would leave a mirror that looks newer than the
 * restored state, and the next load would bring the replaced state back.
 */
async function withSavesPaused<T>(restore: () => Promise<T>): Promise<T> {
  while (restoreInFlight) await restoreInFlight;
  let done = (): void => undefined;
  restoreInFlight = new Promise((resolve) => {
    done = resolve;
  });
  try {
    await Promise.allSettled([...savesInFlight]);
    return await restore();
  } finally {
    restoreInFlight = null;
    done();
  }
}

export class TauriStoragePort implements StoragePort {
  private readonly getInvoke: () => Promise<TauriInvoke>;
  private readonly fallback: StoragePort;
  private lastRevision = 0;
  private lastSavedAt = 0;
  /**
   * Revision of the native `state.json` this window last read or wrote. Passed to
   * `storage_save_state` as `expectedRevision` so Rust refuses (inside its write lock) a save
   * that would overwrite a newer document written by another window.
   */
  private nativeBaseRevision = 0;
  /**
   * One save at a time: a second save started before the first returned would still expect the
   * old revision, and Rust would refuse it as if another window had written.
   */
  private saveChain: Promise<void> = Promise.resolve();
  private committedState: AsterismState | null = null;
  private requestedState: AsterismState | null = null;
  private loadedStoredState = false;
  private pendingSaves = 0;
  private journalSeq = 0;
  private readonly writerId = `d${Date.now().toString(36)}`;

  constructor(source?: InvokeSource, fallback: StoragePort = new BrowserStoragePort()) {
    this.getInvoke = makeInvoker(source);
    this.fallback = fallback;
  }

  private async loadNative(): Promise<StateCandidate | null> {
    try {
      const invoke = await this.getInvoke();
      const doc = await invoke<unknown>("storage_load_state");
      const unwrapped = unwrapStoredState(doc);
      return unwrapped ? toCandidate(unwrapped) : null;
    } catch (err) {
      warn("storage_load_state", err);
      return null;
    }
  }

  private async loadWebview(): Promise<StateCandidate | null> {
    try {
      if (typeof this.fallback.loadStateEnvelope === "function") {
        const envelope = await this.fallback.loadStateEnvelope();
        return envelope ? toCandidate(envelope) : null;
      }
      const state = await this.fallback.loadState();
      return state ? { state, revision: 0, savedAt: 0, enveloped: false } : null;
    } catch {
      return null;
    }
  }

  private async writeNative(candidate: StateCandidate, expectedRevision: number): Promise<void> {
    try {
      const invoke = await this.getInvoke();
      await invoke("storage_save_state", {
        value: {
          __asterismEnvelope: STATE_ENVELOPE_VERSION,
          revision: candidate.revision,
          savedAt: candidate.savedAt,
          state: candidate.state,
        },
        expectedRevision,
      });
      this.nativeBaseRevision = candidate.revision;
    } catch (err) {
      warn("storage_save_state", err);
    }
  }

  async loadState(): Promise<AsterismState | null> {
    await Promise.allSettled([...savesInFlight]);
    const native = await this.loadNative();
    const webview = await this.loadWebview();
    this.lastRevision = Math.max(
      this.lastRevision,
      native?.revision ?? 0,
      webview?.revision ?? 0,
    );
    this.lastSavedAt = Math.max(
      this.lastSavedAt,
      native?.savedAt ?? 0,
      webview?.savedAt ?? 0,
    );
    this.nativeBaseRevision = native?.revision ?? 0;

    // The webview copy may be newer than the native one (e.g. the native data directory was
    // wiped or the app crashed between the two writes); the newer copy always wins.
    // Without a native copy nobody knows whether this one is the latest: a save it missed may have
    // withdrawn the permission to write to a Gist, so it is taken over without that.
    const rescued = !native;
    if (rescued && webview) webview.state = revokeStoredGistPermission(webview.state);
    const selected = native && webview ? (isNewer(webview, native) ? webview : native) : (native ?? webview);
    this.loadedStoredState = selected !== null;
    if (selected && selected === webview) {
      await this.writeNative(selected, this.nativeBaseRevision);
    }
    return this.replayJournal(selected?.state ?? null, native ?? webview, rescued);
  }

  /** Applies what a reload or a closing window could not save in time. */
  private async replayJournal(
    stored: AsterismState | null,
    newest: StateCandidate | null,
    rescued: boolean,
  ): Promise<AsterismState | null> {
    const journal = readUnloadJournal(DESKTOP_UNLOAD_JOURNAL_KEY);
    if (!journal) return stored;
    const replayed = applyJournal(stored, journal);
    const state = rescued ? revokeStoredGistPermission(replayed) : replayed;
    if (newest && (newest.revision > journal.revision || newest.savedAt > journal.savedAt)) {
      // Something was stored after the journal: keep it recoverable instead of merging it.
      await this.saveRecoveryBackup(
        state,
        new StorageConflictError(newest.revision, journal.baseRevision),
      );
      removeUnloadJournal(DESKTOP_UNLOAD_JOURNAL_KEY);
      return stored;
    }
    if (stored) this.acknowledgeHydratedState(stored);
    this.loadedStoredState = true;
    try {
      await this.saveState(state);
      removeUnloadJournal(DESKTOP_UNLOAD_JOURNAL_KEY);
    } catch (err) {
      warn("unload journal replay", err);
    }
    return state;
  }

  /** Synchronous last resort for a webview that is going away. */
  journalUnsaved(state: AsterismState): void {
    const written = writeUnloadJournal(DESKTOP_UNLOAD_JOURNAL_KEY, {
      writerId: this.writerId,
      baseRevision: this.nativeBaseRevision,
      revision: this.lastRevision,
      savedAt: Math.max(Date.now(), this.lastSavedAt + 1),
      ...diffState(
        this.committedState,
        this.pendingSaves > 0 ? this.requestedState : null,
        state,
      ),
    });
    if (written) this.journalSeq += 1;
  }

  listRecoveryBackups() {
    return this.fallback.listRecoveryBackups?.() ?? Promise.resolve([]);
  }

  readRecoveryBackup(id: string) {
    return this.fallback.readRecoveryBackup?.(id) ?? Promise.resolve(null);
  }

  discardRecoveryBackup(id: string) {
    return this.fallback.discardRecoveryBackup?.(id) ?? Promise.resolve();
  }

  saveRecoveryBackup(state: AsterismState, conflict: StorageConflictError) {
    return this.fallback.saveRecoveryBackup?.(state, conflict) ?? Promise.resolve();
  }

  acknowledgeHydratedState(state: AsterismState): void {
    if (this.loadedStoredState) this.committedState = state;
    this.fallback.acknowledgeHydratedState?.(state);
  }

  async saveState(state: AsterismState): Promise<void> {
    while (restoreInFlight) await restoreInFlight;
    const journalSeq = this.journalSeq;
    this.lastRevision += 1;
    this.lastSavedAt = Math.max(Date.now(), this.lastSavedAt + 1);
    const envelope = {
      __asterismEnvelope: STATE_ENVELOPE_VERSION,
      revision: this.lastRevision,
      savedAt: this.lastSavedAt,
      state,
    };
    this.pendingSaves += 1;
    this.requestedState = state;
    const save = this.saveChain.then(() => this.commitState(envelope));
    this.saveChain = save.catch(() => undefined);
    savesInFlight.add(save);
    try {
      await save;
      this.committedState = state;
      // This save was requested after the last journal was written, so it covers it.
      if (journalSeq > 0 && journalSeq === this.journalSeq) {
        removeUnloadJournal(DESKTOP_UNLOAD_JOURNAL_KEY);
      }
    } finally {
      this.pendingSaves -= 1;
      savesInFlight.delete(save);
    }
  }

  private async commitState(envelope: {
    __asterismEnvelope: number;
    revision: number;
    savedAt: number;
    state: AsterismState;
  }): Promise<void> {
    const { state } = envelope;
    let nativeError: unknown = null;
    try {
      const invoke = await this.getInvoke();
      await invoke("storage_save_state", {
        value: envelope,
        expectedRevision: this.nativeBaseRevision,
      });
      this.nativeBaseRevision = envelope.revision;
    } catch (err) {
      const message = errorMessage(err);
      if (message.includes(NATIVE_CONFLICT_MARKER)) {
        // Another window already committed a newer native document: nothing was written,
        // so do not mirror this stale state either. Keep the unsaved changes recoverable.
        const stored = Number(/stored revision (\d+)/.exec(message)?.[1] ?? Number.NaN);
        const conflict = new StorageConflictError(
          Number.isFinite(stored) ? stored : this.nativeBaseRevision + 1,
          this.nativeBaseRevision,
        );
        try {
          await this.fallback.saveRecoveryBackup?.(state, conflict);
        } catch {
          // best effort
        }
        throw conflict;
      }
      nativeError = err;
      warn("storage_save_state", err);
    }
    // Mirror into the webview store so a wiped native data directory never loses state.
    try {
      await this.fallback.saveState(state);
    } catch (err) {
      // A conflict means another window holds newer webview data: surface it, never mask it.
      // Stored nowhere: the caller must know, so it keeps the change and tries again.
      if (isStorageConflictError(err) || nativeError !== null) throw err;
      warn("state mirror", err);
    }
  }

  async getCache(key: string): Promise<CacheEntry | null> {
    try {
      const invoke = await this.getInvoke();
      return (await invoke<CacheEntry | null>("storage_get_cache", { key })) ?? null;
    } catch (err) {
      warn("storage_get_cache", err);
      return this.fallback.getCache(key);
    }
  }

  async setCache(key: string, entry: CacheEntry): Promise<void> {
    try {
      const invoke = await this.getInvoke();
      await invoke("storage_set_cache", { key, entry });
    } catch (err) {
      warn("storage_set_cache", err);
      await this.fallback.setCache(key, entry);
    }
  }
}

/** Native SecretPort, with a webview localStorage fallback on desktop only. */
export class TauriSecretPort implements SecretPort {
  private readonly getInvoke: () => Promise<TauriInvoke>;
  private readonly fallback: SecretPort;

  constructor(
    source?: InvokeSource,
    fallback: SecretPort = new BrowserSecretPort(),
    private readonly useFallback: () => boolean = () => true,
  ) {
    this.getInvoke = makeInvoker(source);
    this.fallback = fallback;
  }

  async getSecret(key: string, nativeOnly = false): Promise<string> {
    try {
      const invoke = await this.getInvoke();
      const value = await invoke<string>("secret_get", { key });
      if (typeof value === "string") return value;
      if (nativeOnly) throw new Error("Native credential storage returned an invalid result.");
      return "";
    } catch (err) {
      if (nativeOnly || !this.useFallback()) throw err;
      warn("secret_get", err);
      return this.fallback.getSecret(key);
    }
  }

  async setSecret(key: string, value: string, nativeOnly = false): Promise<void> {
    try {
      const invoke = await this.getInvoke();
      await invoke("secret_set", { key, value });
      // Never leave a stale plaintext copy behind once the keychain holds the value.
      if (this.useFallback()) await this.fallback.clearSecret(key).catch(() => undefined);
    } catch (err) {
      if (nativeOnly || !this.useFallback()) throw err;
      warn("secret_set", err);
      await this.fallback.setSecret(key, value);
    }
  }

  async clearSecret(key: string): Promise<void> {
    try {
      const invoke = await this.getInvoke();
      await invoke("secret_clear", { key });
    } catch (err) {
      if (!this.useFallback()) throw err;
      warn("secret_clear", err);
    }
    if (this.useFallback()) await this.fallback.clearSecret(key).catch(() => undefined);
  }
}

/** The Rust commands take counts as u32. */
function toU32(count: number): number {
  return Number.isFinite(count) ? Math.min(Math.max(Math.trunc(count), 0), 0xffff_ffff) : 0;
}

/**
 * Runs a cosmetic desktop command (title, theme, tray): a no-op outside the shell and on phones,
 * which register none of them, and a failure is only logged.
 */
async function runShellCommand(
  cmd: string,
  args: Record<string, unknown>,
  source?: InvokeSource,
): Promise<boolean> {
  if (mobilePlatform() || (!source && !isTauriRuntime())) return false;
  try {
    const invoke = await makeInvoker(source)();
    await invoke(cmd, args);
    return true;
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn(`[asterism:tauri] ${cmd} failed: ${errorMessage(err)}`);
    }
    return false;
  }
}

/** Runs a native command without arguments; null outside the shell and on (logged) failure. */
async function readShellCommand<T>(
  cmd: string,
  source?: InvokeSource,
  args?: Record<string, unknown>,
): Promise<T | null> {
  if (!source && !isTauriRuntime()) return null;
  try {
    const invoke = await makeInvoker(source)();
    return (await (args ? invoke<T | null>(cmd, args) : invoke<T | null>(cmd))) ?? null;
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn(`[asterism:tauri] ${cmd} failed: ${errorMessage(err)}`);
    }
    return null;
  }
}

/**
 * Shows the unread signal count in the native window title (`Asterism (5 new)`; 0 restores
 * `Asterism`). Outside the desktop shell this does nothing. Resolves to whether the native
 * title was updated and never rejects, so callers can fire and forget.
 */
export async function setDesktopUnreadBadge(count: number, source?: InvokeSource): Promise<boolean> {
  return runShellCommand("desktop_set_window_badge", { count: toU32(count) }, source);
}

export type DesktopWindowTheme = "dark" | "light" | "system";

/**
 * Applies the theme to the native title bar. It also decides what `prefers-color-scheme`
 * reports inside the webview, so pass `system` until the user has picked a theme. Outside the
 * desktop shell this does nothing; it never rejects.
 */
export async function setDesktopWindowTheme(
  theme: DesktopWindowTheme,
  source?: InvokeSource,
): Promise<void> {
  await runShellCommand("desktop_set_window_theme", { theme }, source);
}

/**
 * Sets the tray tooltip and syncs the native macOS menu with the current app language.
 * Outside the desktop shell this does nothing; it never rejects.
 */
export async function setDesktopTraySummary(
  unreadCount: number,
  statusText?: string,
  locale?: SupportedLocale,
  source?: InvokeSource,
): Promise<void> {
  await runShellCommand(
    "desktop_set_tray_summary",
    { unreadCount: toU32(unreadCount), statusText: statusText ?? null, locale: locale ?? null },
    source,
  );
}

/**
 * Opens the app's data folder in the system file manager. Resolves to its path, or to null
 * outside the desktop shell and on failure; it never rejects.
 */
export async function openDesktopDataDir(source?: InvokeSource): Promise<string | null> {
  return readShellCommand<string>("desktop_open_data_dir", source);
}

export type DesktopShortcutResult =
  | { ok: true; shortcut: string | null }
  | { ok: false; code: string; message: string };

/**
 * Registers the system-wide shortcut that toggles the window; null or a blank text clears it.
 * On success `shortcut` is the canonical form to store. `code` is one of the `shortcut_*` codes
 * of `shortcut.rs`: outside the desktop shell `shortcut_unavailable`, and `shortcut_failed` for
 * an error without a code. It never rejects.
 */
export async function setDesktopGlobalShortcut(
  shortcut: string | null,
  source?: InvokeSource,
): Promise<DesktopShortcutResult> {
  if (!source && !isTauriRuntime()) {
    return {
      ok: false,
      code: "shortcut_unavailable",
      message: "Global shortcuts need the desktop app.",
    };
  }
  try {
    const invoke = await makeInvoker(source)();
    const registered = await invoke<string | null>("desktop_set_global_shortcut", { shortcut });
    return { ok: true, shortcut: registered ?? null };
  } catch (err) {
    const raw = errorMessage(err);
    const [, code, message] = /^(shortcut_[a-z_]+): ([\s\S]*)$/.exec(raw) ?? [];
    return code ? { ok: false, code, message } : { ok: false, code: "shortcut_failed", message: raw };
  }
}

/** A local snapshot of the saved state; mirrors `BackupEntry` in `backup.rs`. */
export interface DesktopStateBackup {
  id: string;
  sizeBytes: number;
  createdUnixMs: number;
}

/**
 * `code` is one of the `backup_*` codes of `backup.rs`: outside the desktop shell
 * `backup_unavailable`, and `backup_failed` for an error without a code.
 */
export interface DesktopBackupFailure {
  ok: false;
  code: string;
  message: string;
}

export type DesktopBackupResult = { ok: true; backup: DesktopStateBackup } | DesktopBackupFailure;

export type DesktopRestoreResult =
  | {
      ok: true;
      /** Snapshot of the replaced state, which undoes the restore; null if there was none. */
      undo: DesktopStateBackup | null;
      /** Revision of the restored state. */
      revision: number;
    }
  | DesktopBackupFailure;

function parseStateBackup(raw: unknown): DesktopStateBackup | null {
  if (!raw || typeof raw !== "object") return null;
  const { id, sizeBytes, createdUnixMs } = raw as Record<string, unknown>;
  if (typeof id !== "string" || typeof sizeBytes !== "number" || typeof createdUnixMs !== "number") {
    return null;
  }
  return { id, sizeBytes, createdUnixMs };
}

async function runBackupCommand<T extends { ok: true }>(
  run: (invoke: TauriInvoke) => Promise<T>,
  source?: InvokeSource,
): Promise<T | DesktopBackupFailure> {
  if (!source && !isTauriRuntime()) {
    return { ok: false, code: "backup_unavailable", message: "State backups need the desktop app." };
  }
  try {
    return await run(await makeInvoker(source)());
  } catch (err) {
    const raw = errorMessage(err);
    const [, code, message] = /^(backup_[a-z_]+): ([\s\S]*)$/.exec(raw) ?? [];
    return code ? { ok: false, code, message } : { ok: false, code: "backup_failed", message: raw };
  }
}

/**
 * Lists the local state snapshots, newest first. Resolves to null outside the desktop shell and
 * on failure; it never rejects.
 */
export async function listDesktopStateBackups(
  source?: InvokeSource,
): Promise<DesktopStateBackup[] | null> {
  const raw = await readShellCommand<unknown>("list_state_backups", source);
  return Array.isArray(raw) ? raw.map(parseStateBackup).filter((entry) => entry !== null) : null;
}

export type DesktopBackupContent = { ok: true; state: AsterismState } | DesktopBackupFailure;

/**
 * Reads the state inside a snapshot without changing anything, to preview a restore. The state is
 * as it was saved: normalize it before use. It never rejects.
 */
export async function readDesktopStateBackup(
  id: string,
  source?: InvokeSource,
): Promise<DesktopBackupContent> {
  return runBackupCommand(async (invoke) => {
    const stored = unwrapStoredState(await invoke<unknown>("read_state_backup", { id }));
    if (!stored) throw new Error("backup_invalid_data: the snapshot holds no state");
    return { ok: true as const, state: stored.state };
  }, source);
}

/**
 * Snapshots the saved state now, after any save that is still running. Only the newest five
 * snapshots are kept. It never rejects.
 */
export async function createDesktopStateBackup(source?: InvokeSource): Promise<DesktopBackupResult> {
  await Promise.allSettled([...savesInFlight]);
  return runBackupCommand(async (invoke) => {
    const backup = parseStateBackup(await invoke<unknown>("create_state_backup"));
    if (!backup) throw new Error("Unexpected answer from the desktop shell.");
    return { ok: true as const, backup };
  }, source);
}

/**
 * Replaces the saved state with a snapshot; the current state is snapshotted first. Reload the
 * page after a success: the running UI still holds the replaced state, and its saves are refused
 * with a `storage_conflict` until it loads the restored one. It never rejects.
 */
export async function restoreDesktopStateBackup(
  id: string,
  source?: InvokeSource,
): Promise<DesktopRestoreResult> {
  return withSavesPaused(() =>
    runBackupCommand(async (invoke) => {
      const raw = await invoke<{ undo?: unknown; revision?: unknown } | null>("restore_state_backup", {
        id,
      });
      if (typeof raw?.revision !== "number") {
        throw new Error("Unexpected answer from the desktop shell.");
      }
      return { ok: true as const, undo: parseStateBackup(raw.undo), revision: raw.revision };
    }, source),
  );
}

/** Mirrors `DesktopRuntimeInfo` in `diagnostics.rs`. Safe to paste into a public issue. */
export interface DesktopRuntimeInfo {
  runtime?: "desktop-native" | "mobile-native";
  appVersion: string;
  /** `windows`, `macos` or `linux`. */
  platform: string;
  /** `x86_64`, `aarch64`, ... */
  arch: string;
  /** The data folder with the home folder shortened to `~`. For display only. */
  dataDirDisplay: string;
  trayAvailable: boolean;
  /** The registered shortcut. */
  globalShortcut: string | null;
}

/** Resolves to null outside the desktop shell and on failure; it never rejects. */
export async function getDesktopRuntimeInfo(
  source?: InvokeSource,
): Promise<DesktopRuntimeInfo | null> {
  return readShellCommand<DesktopRuntimeInfo>("desktop_runtime_info", source);
}

/**
 * Size and condition of the stored files; mirrors `StorageHealthReport` in `storage.rs`. Only
 * numbers and flags, so it is safe to paste into a public issue.
 */
export interface DesktopStorageHealth {
  stateExists: boolean;
  stateBytes: number;
  /** Null until the state was read or saved in this session, and for a state without one. */
  stateRevision: number | null;
  /** An unreadable state was set aside earlier. The current state may be fine. */
  hasCorruptState: boolean;
  backupCount: number;
  backupTotalBytes: number;
  maxBackups: number;
  cacheEntryCount: number;
  cacheTotalBytes: number;
  cacheMaxEntries: number;
  cacheMaxBytes: number;
  /** Temp files left behind by interrupted writes. */
  tempFileCount: number;
}

/** Resolves to null outside the desktop shell and on failure; it never rejects. */
export async function getDesktopStorageHealth(
  source?: InvokeSource,
): Promise<DesktopStorageHealth | null> {
  return readShellCommand<DesktopStorageHealth>("get_storage_health", source);
}

/**
 * What a compaction removed and what is left; mirrors `StorageCompactionReport` in
 * `compaction.rs`. Only numbers, so it is safe to paste into a public issue.
 */
export interface StorageCompactionReport {
  /** The age limit in use, after clamping. */
  maxAgeDays: number;
  removedCacheFiles: number;
  removedTempFiles: number;
  prunedBackupFiles: number;
  /** Size of all removed files. */
  freedBytes: number;
  remainingCacheBytes: number;
  remainingBackupCount: number;
}

/**
 * Removes cached responses unused for more than `maxAgeDays` (1 to 365, 30 by default), temp files
 * left by interrupted writes, and surplus state snapshots. The saved state is not touched.
 * Resolves to null outside the desktop shell and on failure; it never rejects.
 */
export async function compactStorage(
  maxAgeDays?: number,
  source?: InvokeSource,
): Promise<StorageCompactionReport | null> {
  const days =
    maxAgeDays === undefined || Number.isNaN(maxAgeDays)
      ? null
      : Math.min(Math.max(Math.trunc(maxAgeDays), 1), 365);
  return readShellCommand<StorageCompactionReport>("compact_storage", source, { maxAgeDays: days });
}

/** One file of a notes vault; mirrors `VaultFileInput` in `vault_export.rs`. */
export interface VaultFileInput {
  /** `INDEX.md`, `topics/rust.md`, ... */
  relativePath: string;
  content: string;
}

/** Mirrors `VaultExportResult` in `vault_export.rs`. */
export interface VaultExportResult {
  /** Name of the new folder inside `exports/` in the data folder, never a full path. */
  folderName: string;
  fileCount: number;
  totalBytes: number;
}

/**
 * `code` is one of the `vault_*` codes of `vault_export.rs`: outside the desktop shell
 * `vault_unavailable`, and `vault_failed` for an error without a code.
 */
export type DesktopVaultExportOutcome =
  | ({ ok: true } & VaultExportResult)
  | { ok: false; code: string; message: string };

/**
 * Writes a notes vault to a new folder in the app's own `exports/` folder: all files or none. The
 * native side reduces `vaultName` to a safe folder name and adds the time. It never rejects.
 */
export async function exportMarkdownVault(
  files: readonly VaultFileInput[],
  vaultName?: string,
  source?: InvokeSource,
): Promise<DesktopVaultExportOutcome> {
  if (!source && !isTauriRuntime()) {
    return { ok: false, code: "vault_unavailable", message: "Saving a vault needs the desktop app." };
  }
  try {
    const invoke = await makeInvoker(source)();
    const raw = await invoke<Partial<VaultExportResult> | null>("export_markdown_vault", {
      vaultName: vaultName ?? null,
      files: files.map(({ relativePath, content }) => ({ relativePath, content })),
    });
    const { folderName, fileCount, totalBytes } = raw ?? {};
    if (
      typeof folderName !== "string" ||
      typeof fileCount !== "number" ||
      typeof totalBytes !== "number"
    ) {
      throw new Error("Unexpected answer from the desktop shell.");
    }
    return { ok: true, folderName, fileCount, totalBytes };
  } catch (err) {
    const raw = errorMessage(err);
    const [, code, message] = /^(vault_[a-z_]+): ([\s\S]*)$/.exec(raw) ?? [];
    return code ? { ok: false, code, message } : { ok: false, code: "vault_failed", message: raw };
  }
}

/**
 * `code` is one of the `export_folder_*` codes of `export_folder.rs`: outside the desktop shell
 * `export_folder_unavailable`, and `export_folder_failed` for an error without a code.
 */
export type DesktopOpenFolderOutcome = { ok: true } | { ok: false; code: string; message: string };

/**
 * Shows one exported vault in the system file manager. `folderName` is the one that
 * `exportMarkdownVault` returned; the native side refuses paths and links. It never rejects.
 */
export async function openExportFolder(
  folderName: string,
  source?: InvokeSource,
): Promise<DesktopOpenFolderOutcome> {
  if (!source && !isTauriRuntime()) {
    return {
      ok: false,
      code: "export_folder_unavailable",
      message: "Opening a folder needs the desktop app.",
    };
  }
  try {
    const invoke = await makeInvoker(source)();
    await invoke("open_export_folder", { folderName });
    return { ok: true };
  } catch (err) {
    const raw = errorMessage(err);
    const [, code, message] = /^(export_folder_[a-z_]+): ([\s\S]*)$/.exec(raw) ?? [];
    return code
      ? { ok: false, code, message }
      : { ok: false, code: "export_folder_failed", message: raw };
  }
}

/** A native failure; mirrors `DiagnosticEvent` in `diagnostics.rs`. */
export interface DesktopDiagnosticEvent {
  timestampUnixMs: number;
  /** `storage`, `backup`, `http`, ... */
  subsystem: string;
  /** `state_save_failed`, ... */
  code: string;
  /** Already redacted, at most 240 characters. */
  message: string;
}

/**
 * Everything a bug report needs; mirrors `DiagnosticsReport` in `diagnostics.rs`. The native side
 * redacts it, so it can be pasted into a public issue as JSON.
 */
export interface DesktopDiagnosticsReport {
  generatedUnixMs: number;
  appVersion: string;
  /** `windows`, `macos` or `linux`. */
  os: string;
  /** `x86_64`, `aarch64`, ... */
  arch: string;
  /** Null when the files could not be measured; `recentErrors` then says why. */
  storageHealth: DesktopStorageHealth | null;
  /** Failures since the app started, oldest first, at most 50. */
  recentErrors: DesktopDiagnosticEvent[];
}

/** Resolves to null outside the desktop shell and on failure; it never rejects. */
export async function exportDesktopDiagnosticsReport(
  source?: InvokeSource,
): Promise<DesktopDiagnosticsReport | null> {
  return readShellCommand<DesktopDiagnosticsReport>("export_diagnostics_report", source);
}

const TRAY_ACTION_EVENT = "asterism:tray-action";
const TRAY_VIEWS = ["explore", "library", "people"] as const;

/** What a tray menu entry asks the UI to do; mirrors `TrayActionPayload` in `tray.rs`. */
export type DesktopTrayAction =
  | { kind: "navigate"; view: (typeof TRAY_VIEWS)[number] }
  | { kind: "sync" };

function parseTrayAction(payload: unknown): DesktopTrayAction | null {
  if (!payload || typeof payload !== "object") return null;
  const { kind, view: rawView } = payload as { kind?: unknown; view?: unknown };
  if (kind === "sync") return { kind };
  const view = TRAY_VIEWS.find((known) => known === rawView);
  return kind === "navigate" && view ? { kind, view } : null;
}

/**
 * Calls `handler` for each valid tray menu action. Resolves to a function that stops listening.
 * Outside the desktop shell this does nothing. It never rejects: a failure is only logged.
 */
export async function listenDesktopTrayActions(
  handler: (action: DesktopTrayAction) => void,
): Promise<() => void> {
  if (!isTauriRuntime() || mobilePlatform()) return () => undefined;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen<unknown>(TRAY_ACTION_EVENT, ({ payload }) => {
      const action = parseTrayAction(payload);
      if (action) handler(action);
    });
    return unlisten;
  } catch (err) {
    if (typeof console !== "undefined") {
      console.warn(`[asterism:tauri] ${TRAY_ACTION_EVENT} listener failed: ${errorMessage(err)}`);
    }
    return () => undefined;
  }
}

/**
 * Submits a native notification about new signals. Outside the desktop shell this does nothing.
 * Rust sanitizes and truncates both texts. A true result means the native submission succeeded.
 * Presentation is controlled by the OS. This function never rejects.
 */
export async function notifyDesktopSignals(
  title: string,
  body: string,
  source?: InvokeSource,
): Promise<boolean> {
  if (!source && !isTauriRuntime()) return false;
  try {
    const invoke = await makeInvoker(source)();
    const result = await invoke<boolean | { status: string }>("desktop_notify_signals", { title, body });
    return result === true || (typeof result === "object" &&
      (result?.status === "sent" || result?.status === "scheduled"));
  } catch {
    return false;
  }
}

const MAC_NOTIFICATION_STATUSES = [
  "scheduled",
  "permission-granted",
  "permission-not-determined",
  "permission-denied",
  "permission-unavailable",
  "outcome-unknown",
] as const;
export type MacNotificationStatus = (typeof MAC_NOTIFICATION_STATUSES)[number];

/** Without a payload this checks authorization. Only the native tray can request permission. */
export async function macSignalNotification(
  payload?: { title: string; body: string },
): Promise<MacNotificationStatus> {
  if (!usesMacSignalNotifications()) return "permission-unavailable";
  try {
    const invoke = await loadTauriInvoke();
    const result = await invoke<{ status?: unknown } | null>(
      "desktop_notify_signals",
      payload ?? { title: "", body: "", checkPermission: true },
    );
    const status = MAC_NOTIFICATION_STATUSES.find((known) => known === result?.status);
    if ((payload && status === "permission-granted") || (!payload && status === "scheduled")) {
      return "outcome-unknown";
    }
    return status ?? "outcome-unknown";
  } catch {
    return "outcome-unknown";
  }
}

export async function listenMacNotificationPermissionChanged(handler: () => void): Promise<() => void> {
  if (!usesMacSignalNotifications()) return () => {};
  try {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen("asterism:notification-permission-changed", handler);
  } catch {
    // The next window focus still refreshes the permission.
    return () => {};
  }
}

/**
 * Parses `raw` and returns it only if it is a web link the system browser may open: `http` or
 * `https`, with a host and no embedded credentials. The shell's own `*.localhost` hosts are not
 * web pages, so they are refused too. Rust validates again before opening.
 */
function toExternalWebUrl(raw: string, base?: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password) return null;
  if (url.hostname === "tauri.localhost" || url.hostname === "ipc.localhost") return null;
  return url;
}

/**
 * Opens an absolute `http(s)` URL in the system's default browser. Resolves to whether the
 * native command accepted it and never rejects, so callers can fire and forget.
 */
export async function openExternalUrl(url: string, source?: InvokeSource): Promise<boolean> {
  const target = toExternalWebUrl(url);
  if (!target) return false;
  try {
    const invoke = await makeInvoker(source)();
    await invoke("desktop_open_external_url", { url: target.href });
    return true;
  } catch {
    // Native errors can include the full URL, including private paths or query parameters.
    return false;
  }
}

const externalLinkHandlers = new WeakMap<Window, () => void>();
export const EXTERNAL_LINK_FAILED = "asterism:external-link-failed";

interface ExternalLinkFailure {
  retry: () => Promise<boolean>;
  dismiss: () => void;
}

const externalLinkFailures = new WeakMap<Window, ExternalLinkFailure>();

export function getExternalLinkFailure(target: Window): ExternalLinkFailure | undefined {
  return externalLinkFailures.get(target);
}

/**
 * WebView2 does not hand `target="_blank"` links or `window.open` to the system browser, so this
 * routes both through {@link openExternalUrl}. Installing twice on a window binds nothing new.
 * Outside the Tauri runtime it does nothing. Returns a function that removes the listener and
 * restores `window.open`.
 */
export function installTauriExternalLinkHandler(
  target: Window | undefined = typeof window === "undefined" ? undefined : window,
  source?: InvokeSource,
): () => void {
  if (!target?.document || !isTauriRuntime(target)) return () => undefined;
  const installed = externalLinkHandlers.get(target);
  if (installed) return installed;

  let active = true;
  let latestRequest = 0;
  const pending = new Set<string>();
  const notify = () => {
    // No event detail. The URL stays in this adapter and is used only for the native opener.
    const event = target.document.createEvent("Event");
    event.initEvent(EXTERNAL_LINK_FAILED, false, false);
    target.dispatchEvent(event);
  };
  const requestOpen = async (href: string) => {
    if (pending.has(href) || externalLinkFailures.has(target)) return;
    const request = ++latestRequest;
    pending.add(href);
    const opened = await openExternalUrl(href, source);
    pending.delete(href);
    if (opened || !active || request !== latestRequest) return;

    let retryUrl: string | undefined = href;
    const failure: ExternalLinkFailure = {
      async retry() {
        const url = retryUrl;
        retryUrl = undefined;
        if (!url || !active || externalLinkFailures.get(target) !== failure) return false;
        const reopened = await openExternalUrl(url, source);
        if (reopened) failure.dismiss();
        return reopened;
      },
      dismiss() {
        retryUrl = undefined;
        if (externalLinkFailures.get(target) !== failure) return;
        externalLinkFailures.delete(target);
        notify();
      },
    };
    externalLinkFailures.set(target, failure);
    notify();
  };

  const onClick = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return;
    const anchor = (event.target as Partial<Element> | null)?.closest?.("a[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (href.startsWith("#")) return;
    const url = toExternalWebUrl(href, target.document.baseURI);
    if (!url) return;
    if (url.origin === target.location.origin && anchor.getAttribute("target") !== "_blank") return;
    event.preventDefault();
    void requestOpen(url.href);
  };

  const originalOpen = target.open;
  const open: Window["open"] = (url, name, features) => {
    const external = url ? toExternalWebUrl(String(url), target.document.baseURI) : null;
    if (external && external.origin !== target.location.origin) {
      void requestOpen(external.href);
      return null;
    }
    return originalOpen.call(target, url, name, features);
  };

  target.document.addEventListener("click", onClick, true);
  target.open = open;

  const uninstall = (): void => {
    active = false;
    getExternalLinkFailure(target)?.dismiss();
    target.document.removeEventListener("click", onClick, true);
    if (target.open === open) target.open = originalOpen;
    externalLinkHandlers.delete(target);
  };
  externalLinkHandlers.set(target, uninstall);
  return uninstall;
}

// Install as soon as the desktop webview loads this adapter; a no-op in plain web bundles.
installTauriExternalLinkHandler();
