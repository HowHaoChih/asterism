/**
 * Writes the side chosen for a conflict into what this device holds. Keeping this side writes no
 * content, because the compared copy can be redacted; it only records what the gist had beyond it
 * as removed, so that another device does not bring it back.
 */
import {
  describeGistRow,
  gistConflictId,
  normalizeSmartCollection,
  type AsterismState,
  type GistConflict,
  type GistConflictChoice,
  type GistSyncPayload,
  type PreferenceSnapshot,
} from "@asterism/core";
import type { LocalLists } from "./gistCompanions";
import { recordAnnotationTags, recordNoteEdit, recordNoteEdits, recordRemovedMembers } from "./gistSyncMeta";

const lower = (text: string) => text.toLowerCase();
const keyIn = (record: object | undefined, repoKey: string) =>
  Object.keys(record ?? {}).find((name) => lower(name) === repoKey);
const union = (a: readonly string[], b: readonly string[]) => {
  const known = new Set(a.map(lower));
  return [...a, ...b.filter((name) => !known.has(lower(name)))];
};

function writeTags(state: AsterismState, repoKey: string, theirs: string[], take: boolean, now: string): AsterismState {
  const own = keyIn(state.decisions, repoKey);
  if (own) {
    const decision = state.decisions[own];
    const tags = take ? theirs : (decision.tags ?? []);
    const next = { ...state, decisions: { ...state.decisions, [own]: { ...decision, tags } } };
    return recordNoteEdits(next, [{ ...decision, tags: union(decision.tags ?? [], theirs) }], now);
  }
  const name = keyIn(state.decisionAnnotations, repoKey);
  if (!name) return state;
  const row = state.decisionAnnotations![name];
  const tags = take ? theirs : (row.tags ?? []);
  const next = { ...state, decisionAnnotations: { ...state.decisionAnnotations, [name]: { ...row, tags } } };
  return recordAnnotationTags(next, name, union(row.tags ?? [], theirs), tags, now);
}

function writeNote(state: AsterismState, repoKey: string, note: string, now: string): AsterismState {
  const own = keyIn(state.decisions, repoKey);
  if (own) {
    const decision = state.decisions[own];
    return recordNoteEdit({ ...state, decisions: { ...state.decisions, [own]: { ...decision, note } } }, decision, now);
  }
  const name = keyIn(state.decisionAnnotations, repoKey) ?? repoKey;
  const row = state.decisionAnnotations?.[name];
  return { ...state, decisionAnnotations: { ...state.decisionAnnotations, [name]: { ...row, note } } };
}

function writeRow(
  state: AsterismState,
  { section, key }: GistConflict,
  take: boolean,
  remote: GistSyncPayload,
  now: string,
): AsterismState {
  if (section === "tags") {
    const tags = describeGistRow(remote, { section, key }).split(", ").filter(Boolean);
    return writeTags(state, key, tags, take, now);
  }
  if (section === "collections") {
    const theirs = remote.collections.find((row) => row.id === key);
    const own = state.starCollections?.find((row) => row.id === key);
    if (!theirs || !own) return state;
    const next = {
      ...own,
      ...(take && { name: theirs.name, repoFullNames: theirs.repos }),
      updatedAt: now,
    };
    return recordRemovedMembers(
      { ...state, starCollections: state.starCollections!.map((row) => (row === own ? next : row)) },
      [{ ...own, repoFullNames: union(own.repoFullNames, theirs.repos) }],
      now,
    );
  }
  if (!take) return state;
  switch (section) {
    case "notes":
      return writeNote(state, key, describeGistRow(remote, { section, key }), now);
    case "decisions": {
      const theirs = remote.decisions.find((row) => lower(row.repo) === key);
      const own = keyIn(state.decisions, key);
      if (!theirs || !own) return state;
      const { reason: _reason, reasonCode: _code, actionId: _action, ...rest } = state.decisions[own];
      const decision = {
        ...rest,
        decision: theirs.status,
        decidedAt: now,
        ...(theirs.reasonCode && { reasonCode: theirs.reasonCode as AsterismState["decisions"][string]["reasonCode"] }),
      };
      return { ...state, decisions: { ...state.decisions, [own]: decision } };
    }
    case "curationRules": {
      const theirs = remote.curationRules?.find((rule) => rule.id === key);
      if (!theirs) return state;
      return { ...state, curationRules: state.curationRules?.map((rule) => (rule.id === key ? theirs : rule)) };
    }
    case "savedViews": {
      const theirs = remote.savedViews?.find((view) => view.id === key);
      if (!theirs) return state;
      return {
        ...state,
        savedViews: state.savedViews?.map((view) => (view.id === key ? { ...theirs, updatedAt: now } : view)),
      };
    }
    case "usageStatus": {
      const theirs = remote.usageStatus.find((row) => lower(row.repo) === key);
      const name = keyIn(state.repoUsageStatus, key) ?? key;
      if (!theirs) return state;
      return {
        ...state,
        repoUsageStatus: {
          ...state.repoUsageStatus,
          [name]: theirs.status as NonNullable<AsterismState["repoUsageStatus"]>[string],
        },
        repoUsageStatusUpdatedAt: { ...state.repoUsageStatusUpdatedAt, [name]: now },
      };
    }
    case "people": {
      const theirs = remote.tastemakers.find((row) => lower(row.login) === key);
      if (!theirs) return state;
      const tastemakers = state.config.tastemakers.map((row) =>
        lower(row.login) === key ? { ...row, weight: theirs.weight, note: theirs.note } : row,
      );
      return { ...state, config: { ...state.config, tastemakers } };
    }
    case "taste": {
      const memory = state.tasteMemory;
      if (!memory) return state;
      if (key === "summary") {
        return { ...state, tasteMemory: { ...memory, summary: remote.tasteMemory.summary, updatedAt: now } };
      }
      const idOf = (row: { id?: string; label: string }) => (row.id ? `id:${row.id}` : `label:${lower(row.label)}`);
      const theirs = remote.tasteMemory.preferences.find((row) => idOf(row) === key);
      if (!theirs) return state;
      const preferences = memory.preferences.map((row) =>
        idOf(row) === key
          ? { ...row, label: theirs.label, kind: theirs.kind, keywords: theirs.keywords, enabled: theirs.enabled }
          : row,
      );
      return { ...state, tasteMemory: { ...memory, preferences, updatedAt: now } };
    }
    default:
      return state;
  }
}

/** `picked` holds only the conflicts where one side was chosen. */
export function applyConflictChoices(
  picked: readonly GistConflict[],
  choices: Record<string, GistConflictChoice>,
  remote: GistSyncPayload,
  now: string,
) {
  const takes = (row: GistConflict) => choices[gistConflictId(row)] === "remote";
  const taken = picked.filter(takes);
  return {
    state: (state: AsterismState) =>
      picked.reduce((next, row) => writeRow(next, row, takes(row), remote, now), state),
    lists({ queue, smartCollections }: LocalLists): LocalLists {
      const goals = new Set(taken.filter((row) => row.section === "readingQueue").map((row) => row.key));
      const smart = new Set(taken.filter((row) => row.section === "smartCollections").map((row) => row.key));
      return {
        queue: queue.map((own) => {
          const theirs = goals.has(lower(own.fullName))
            ? remote.readingQueue?.find((row) => lower(row.repo) === lower(own.fullName))
            : undefined;
          return theirs ? { ...own, status: theirs.status, goalNote: theirs.goalNote, updatedAt: now } : own;
        }),
        smartCollections: smartCollections.map((own) => {
          const theirs = smart.has(own.id) ? remote.smartCollections?.find((row) => row.id === own.id) : undefined;
          return (theirs && normalizeSmartCollection(theirs)) ?? own;
        }),
      };
    },
    preferences(own: PreferenceSnapshot): PreferenceSnapshot {
      const chosen = taken
        .filter((row) => row.section === "preferences")
        .map((row) => [row.key, remote.preferences?.[row.key as keyof PreferenceSnapshot]]);
      return { ...own, ...Object.fromEntries(chosen) };
    },
  };
}
