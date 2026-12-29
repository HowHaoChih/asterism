import {
  sameGistSyncContent, scanForSecrets, validateGistSyncPayload, type GistSyncPayload, type PreferenceKey,
  type PreferenceSnapshot,
} from "@asterism/core";
import { flushSync } from "react-dom";
import { isTauriRuntime, loadTauriInvoke } from "../adapters/tauri";
import type { SyncFolderCopy } from "../views/settings/SyncFolderSection";
import { flushAutosave } from "../store/backupRestoreFlow";
import { getGistStudioAccess } from "../store/gistStudioAccess";
import type { GistPreferenceAccess } from "../store/gistStudio";
import { getGistSyncMeta, withGistSyncMeta, withPreferenceChoices, type GistSyncMeta } from "../store/gistSyncMeta";
import { clearPreferenceChoices, readPreferenceChoiceState } from "./preferenceWrites";

export interface SyncFolderStatus {
  path: string | null;
  automatic: boolean;
  exists: boolean;
  file: { bytes: number; modifiedAt: number | null } | null;
  conflicts: number;
  pendingConflicts: number;
  syncedAt: number | null;
  problem: string | null;
}

type Change = { action: "bind"; path: string } | { action: "clear" } | { action: "automatic"; enabled: boolean };

interface Snapshot {
  revision: string;
  baseRevision?: string;
  main: string | null;
  conflicts: string[];
  base: unknown;
}

interface FolderView {
  status?: SyncFolderStatus;
  busy: boolean;
  error?: keyof SyncFolderCopy;
  synced?: number;
}

const ERROR_COPY = new Map<string, keyof SyncFolderCopy>([
  ["sync_folder_invalid_path", "invalidPath"],
  ["sync_folder_io", "error"],
  ["sync_folder_missing", "missing"],
  ["sync_folder_invalid_file", "invalidFile"],
  ["sync_folder_sensitive", "sensitive"],
  ["sync_folder_too_large", "tooLarge"],
  ["sync_folder_changed", "changed"],
  ["sync_folder_review", "review"],
  ["sync_folder_preferences_review", "preferencesReview"],
]);

export function syncFolderError(error: unknown, fallback: keyof SyncFolderCopy = "error"): keyof SyncFolderCopy {
  return ERROR_COPY.get(error instanceof Error ? error.message : String(error)) ?? fallback;
}

let view: FolderView = { busy: false };
let preferences: GistPreferenceAccess | undefined;
let active: Promise<void> | undefined;
const listeners = new Set<() => void>();

export const readSyncFolderView = () => view;
export function subscribeSyncFolder(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(patch: Partial<FolderView>): void {
  view = { ...view, ...patch };
  for (const listener of listeners) listener();
}

export function connectSyncFolder(access: GistPreferenceAccess): () => void {
  preferences = access;
  return () => { if (preferences === access) preferences = undefined; };
}

function run(task: () => Promise<void>): Promise<void> {
  if (!isTauriRuntime()) return Promise.resolve();
  if (active) return active;
  active = Promise.resolve().then(task).catch((error: unknown) => {
    publish({ error: syncFolderError(error) });
  }).finally(() => {
    active = undefined;
    publish({ busy: false });
  });
  publish({ busy: true, error: undefined, synced: undefined });
  return active;
}

/** Until the folder has its next base, only this device knows what it has stored of a merge. */
function rememberFolderPreferences(folderPreferences: GistSyncMeta["folderPreferences"]): void {
  const store = getGistStudioAccess();
  if (!store || (!folderPreferences && !getGistSyncMeta(store.getState()).folderPreferences)) return;
  flushSync(() => store.setState((prev) => withGistSyncMeta(withPreferenceChoices(prev), { folderPreferences })));
}

export function refreshSyncFolder(): Promise<void> {
  return run(async () => {
    const invoke = await loadTauriInvoke();
    publish({ status: await invoke<SyncFolderStatus>("get_sync_folder_status") });
  });
}

export function configureSyncFolder(change: Change): Promise<void> {
  return run(async () => {
    const invoke = await loadTauriInvoke();
    publish({ status: await invoke<SyncFolderStatus>("configure_sync_folder", { change }) });
    // What was stored from one folder says nothing about the next.
    if (change.action !== "automatic") rememberFolderPreferences(undefined);
  });
}

function validate(raw: unknown): GistSyncPayload {
  if (scanForSecrets(raw).length > 0) throw new Error("sync_folder_sensitive");
  const clean = validateGistSyncPayload(raw);
  if (!clean.ok || !clean.payload) throw new Error("sync_folder_invalid_file");
  return clean.payload;
}

export function syncFolder(automatic = false): Promise<void> {
  return run(async () => {
    const access = getGistStudioAccess();
    const prefs = preferences;
    if (!access || !prefs || !view.status?.path) throw new Error("sync_folder_missing");
    const generation = access.getGeneration();
    const current = () => access === getGistStudioAccess() && generation === access.getGeneration() && prefs === preferences;
    const [invoke, { planSyncFolder }, { writeLocalLists }, { pickPreferences, readForSync }] = await Promise.all([
      loadTauriInvoke(), import("./syncFolderMerge"), import("../store/gistCompanions"), import("../store/gistStudio"),
    ]);
    const snapshot = await invoke<Snapshot>("read_sync_folder", { includeConflicts: true });
    if (!current()) return;
    const main = snapshot.main === null ? undefined : validate(JSON.parse(snapshot.main));
    const copies = snapshot.conflicts.map((content) => validate(JSON.parse(content)));
    const common = snapshot.base == null ? undefined : validate(snapshot.base);
    const history = getGistSyncMeta(withPreferenceChoices(access.getState())).folderPreferences;
    const seen = snapshot.baseRevision && history?.baseRevision === snapshot.baseRevision ? history.seen : undefined;
    const base = common && seen ? { ...common, preferences: { ...common.preferences, ...seen } } : common;
    const files = main ? [main, ...copies] : copies;
    const state = access.getState();
    const { preferences: local, differ, unread } = readForSync(prefs, base?.preferences);
    const choices = readPreferenceChoiceState();
    // Its defaults would look like edits.
    if (unread || choices.unread) throw new Error("sync_folder_io");
    const plan = planSyncFolder(state, files, base, local ?? {}, automatic, new Date().toISOString());
    if (!plan) throw new Error("sync_folder_review");
    if (choices.keys.some((key) => key in plan.preferences)) {
      throw new Error("sync_folder_preferences_review");
    }
    if (scanForSecrets(plan.upload).length > 0) throw new Error("sync_folder_sensitive");
    // Store the merge locally first, so a failed/stale file write cannot take away imported edits.
    if (plan.next !== state) {
      flushSync(() => access.setState((previous) => previous === state ? plan.next : previous));
      if (access.getState() !== plan.next) throw new Error("sync_folder_changed");
    }
    let stored = true;
    let failed: readonly PreferenceKey[] = [];
    let refused: PreferenceSnapshot = {};
    flushSync(() => {
      stored = writeLocalLists(plan.lists);
      const changes = { ...pickPreferences(local, differ), ...plan.preferences };
      if (Object.keys(changes).length === 0) return;
      ({ failed, refused = {} } = prefs.apply(changes));
      stored = failed.length === 0 && stored;
    });
    const comparedChoices = JSON.stringify([choices.keys, prefs.read()]);
    const clearComparedChoices = () => {
      const latest = readPreferenceChoiceState();
      if (!latest.unread && comparedChoices === JSON.stringify([latest.keys, prefs.read()])) clearPreferenceChoices();
    };
    // The file and its base stay as they are when something below fails, but these are stored already.
    const agreed = Object.entries(plan.upload.preferences ?? {}).filter(([name, value]) => {
      const key = name as PreferenceKey;
      return !failed.includes(key) && (key in plan.preferences || main?.preferences?.[key] === value);
    });
    const remember = () => {
      if (!current()) return;
      rememberFolderPreferences({
        baseRevision: snapshot.baseRevision, seen: { ...seen, ...Object.fromEntries(agreed) }, refused,
      });
      clearComparedChoices();
    };
    if (!stored) {
      remember();
      throw new Error("sync_folder_io");
    }
    if (!await flushAutosave(true)) {
      remember();
      throw new Error("sync_folder_io");
    }
    if (!current()) return;
    const keepMain = main !== undefined && sameGistSyncContent(main, plan.upload) &&
      JSON.stringify(main.smartLists) === JSON.stringify(plan.upload.smartLists);
    const status = await invoke<SyncFolderStatus>("write_sync_folder", {
      expected: snapshot.revision, content: JSON.stringify(plan.upload), keepMain, mergeConflicts: true,
    }).catch((error: unknown) => {
      remember();
      throw error;
    });
    if (current()) {
      rememberFolderPreferences(undefined);
      clearComparedChoices();
    }
    publish({ status, synced: copies.length });
  });
}
