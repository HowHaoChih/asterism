import {
  compareGistSyncBase, isSafeGistAutoMerge, mergeGistSmartLists, sameGistSyncContent,
  type AsterismState, type GistSyncPayload, type PreferenceSnapshot,
} from "@asterism/core";
import { readLocalLists } from "../store/gistCompanions";
import { localPayload, losesPrivateNotes, planSync } from "../store/gistStudio";
import { getGistSyncMeta, rememberGistContent, withGistSyncMeta } from "../store/gistSyncMeta";

/** Fold the main file and each unmerged replica against the folder's own last common snapshot. */
export function planSyncFolder(
  state: AsterismState,
  snapshots: readonly GistSyncPayload[],
  base: GistSyncPayload | undefined,
  preferences: PreferenceSnapshot,
  automatic: boolean,
  now: string,
) {
  const { seenRows, companions } = getGistSyncMeta(state);
  let next = withGistSyncMeta(state, { seenRows: undefined, companions: undefined });
  if (base) next = rememberGistContent(next, base);
  let lists = readLocalLists();
  let changes: PreferenceSnapshot = {};
  let upload = localPayload({ state: next, lists, preferences }, now);
  let smartLists = snapshots.length === 0 ? base?.smartLists ?? [] : upload.smartLists;
  let changed = false;
  for (const remote of snapshots) {
    const side = { state: next, lists, preferences: { ...preferences, ...changes } };
    const plan = planSync(side, remote, "merge", now, { base, folder: true });
    const unchanged = base ? compareGistSyncBase(plan.local, remote, base) : () => false;
    if (!plan.upload || plan.outcome.leftOut || plan.outcome.atRisk.length > 0 || losesPrivateNotes(next, plan) ||
        (automatic && !isSafeGistAutoMerge(plan.local, remote, plan.after, plan.upload, unchanged, base))) return null;
    next = plan.next;
    lists = plan.lists;
    changes = { ...changes, ...plan.preferences };
    // The device has no UI for legacy Gist smart lists, so keep their union in the uploaded file.
    smartLists = mergeGistSmartLists(smartLists, remote.smartLists);
    upload = plan.upload;
    changed ||= !sameGistSyncContent(plan.local, plan.after);
  }
  return {
    next: changed ? withGistSyncMeta(next, { seenRows, companions }) : state,
    lists,
    preferences: changes,
    upload: { ...upload, smartLists },
  };
}
