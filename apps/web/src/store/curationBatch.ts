/**
 * Applying and undoing the suggestions of the auto-curation rules, each as one pure transition
 * over the whole library: a single state write, however many repositories it touches.
 */
import type { AsterismState, Decision, DecisionAnnotation } from "@asterism/core";
import { recordAnnotationTagEdits, recordNoteEdits, recordRemovedRow } from "./gistSyncMeta";
import {
  bulkAssignCollection,
  cleanName,
  cleanRepoNames,
  createCollection,
  deleteCollection,
  repoKey,
} from "./starCollections";
import { addTags, updateStarCollections } from "./starManager";

export interface CurationAddition {
  fullName: string;
  tags: readonly string[];
  /** List names. */
  lists: readonly string[];
  /**
   * Rewrites the tags the repository has when the batch is written, before `tags` are added.
   * The only way a batch takes tags off; the removals are recorded for the gist sync.
   */
  rewriteTags?: (current: readonly string[]) => readonly string[];
}

type NoteRows = Pick<AsterismState, "decisions" | "decisionAnnotations">;

/** What one batch added, which is exactly what undoing it takes back. */
export interface CurationRun {
  tags: Array<{ fullName: string; tags: string[] }>;
  lists: Array<{ id: string; name: string; created: boolean; repos: string[] }>;
  totals: { tags: number; placements: number; repos: number };
  /** The rows around the batch. A row nobody edited since is put back as it was. */
  before: NoteRows;
  after: NoteRows;
}

const labelKey = (label: string) => cleanName(label).toLowerCase();
const noteRows = ({ decisions, decisionAnnotations }: AsterismState): NoteRows => ({
  decisions,
  decisionAnnotations,
});
/** Lowercased repository name to the key in use. */
const keyIndex = (rows: object) => new Map(Object.keys(rows).map((key) => [repoKey(key), key]));

/**
 * Adds tags and list entries. Existing tags only change through `rewriteTags`, and nothing else is
 * ever replaced or removed. New lists take their ids from `createId`. Returns the same state when
 * there is nothing to change.
 */
export function applyCurationBatch(
  state: AsterismState,
  additions: readonly CurationAddition[],
  now: string,
  createId: (listKey: string) => string,
): { state: AsterismState; run: CurationRun } {
  const decisions = { ...state.decisions };
  const annotations = { ...state.decisionAnnotations };
  const decisionKeys = keyIndex(decisions);
  const annotationKeys = keyIndex(annotations);
  const tagged: CurationRun["tags"] = [];
  const members = new Map<string, { name: string; repos: string[] }>();

  const rewrittenDecisions: Decision[] = [];
  const rewrittenAnnotations: Array<{ repo: string; before: string[]; after: string[] }> = [];

  for (const { fullName, tags: wanted, lists, rewriteTags } of additions) {
    const key = repoKey(fullName);
    const decided = decisionKeys.get(key);
    const annotated = annotationKeys.get(key) ?? fullName;
    const annotation: DecisionAnnotation | undefined = annotations[annotated];
    // The library shows the tags of the annotation while the decision has none of its own.
    const current = (decided ? decisions[decided].tags : undefined) ?? annotation?.tags ?? [];
    const kept = rewriteTags ? [...rewriteTags(current)] : current;
    const rewritten =
      kept.length !== current.length || kept.some((tag, index) => tag !== current[index]);
    const tags = addTags(kept, wanted) ?? (rewritten ? kept : null);
    if (tags) {
      if (rewritten && decided) rewrittenDecisions.push({ ...decisions[decided], tags: current });
      if (rewritten && !decided) {
        rewrittenAnnotations.push({ repo: annotated, before: current, after: tags });
      }
      if (decided) decisions[decided] = { ...decisions[decided], tags };
      else if (tags.length > 0 || annotation?.note?.trim()) {
        annotations[annotated] = { ...annotation, tags };
      } else delete annotations[annotated];
      const before = new Set(current);
      tagged.push({ fullName, tags: tags.filter((tag) => !before.has(tag)) });
    }
    for (const name of lists) {
      const list = members.get(labelKey(name));
      if (list) list.repos.push(fullName);
      else members.set(labelKey(name), { name, repos: [fullName] });
    }
  }

  const lists: CurationRun["lists"] = [];
  let next = tagged.length > 0 ? { ...state, decisions, decisionAnnotations: annotations } : state;
  if (rewrittenAnnotations.length > 0 && Object.keys(annotations).length === 0) {
    delete next.decisionAnnotations;
  }
  // Dated, so that the copy another device or the gist still holds cannot bring the tags back.
  next = recordNoteEdits(next, rewrittenDecisions, now);
  next = recordAnnotationTagEdits(next, rewrittenAnnotations, now);
  next = updateStarCollections(
    next,
    (collections) => {
      for (const [key, { name, repos }] of members) {
        const existing = collections.find((collection) => labelKey(collection.name) === key);
        const present = new Set(existing?.repoFullNames.map(repoKey));
        const added = cleanRepoNames(repos).filter((repo) => !present.has(repoKey(repo)));
        if (added.length === 0) continue;
        const id = existing?.id ?? createId(key);
        const after = existing
          ? bulkAssignCollection(collections, id, added)
          : createCollection(collections, { id, name, createdAt: now, repoFullNames: added });
        if (after === collections) continue;
        collections = after;
        lists.push({ id, name: existing?.name ?? cleanName(name), created: !existing, repos: added });
      }
      return collections;
    },
    now,
  );

  const touched = [...tagged.map(({ fullName }) => fullName), ...lists.flatMap(({ repos }) => repos)];
  return {
    state: next,
    run: {
      tags: tagged,
      lists,
      totals: {
        tags: tagged.reduce((sum, { tags }) => sum + tags.length, 0),
        placements: lists.reduce((sum, { repos }) => sum + repos.length, 0),
        repos: new Set(touched.map(repoKey)).size,
      },
      before: noteRows(state),
      after: noteRows(next),
    },
  };
}

/** Takes back what a batch added. Whatever the user changed since then stays. */
export function undoCurationBatch(state: AsterismState, run: CurationRun, now: string): AsterismState {
  const decisions = { ...state.decisions };
  const annotations = { ...state.decisionAnnotations };
  const decisionKeys = keyIndex(decisions);
  const annotationKeys = keyIndex(annotations);
  const edited: Decision[] = [];
  let changed = false;

  for (const { fullName, tags } of run.tags) {
    const added = new Set(tags.map(labelKey));
    const without = (list: readonly string[] = []) => list.filter((tag) => !added.has(labelKey(tag)));
    const decided = decisionKeys.get(repoKey(fullName));
    if (decided) {
      const row = decisions[decided];
      const rest = without(row.tags);
      if (rest.length === (row.tags?.length ?? 0)) continue;
      const original = row === run.after.decisions[decided] && run.before.decisions[decided];
      decisions[decided] = original || { ...row, tags: rest };
      edited.push(row);
      changed = true;
      continue;
    }
    const annotated = annotationKeys.get(repoKey(fullName));
    if (!annotated) continue;
    const row = annotations[annotated];
    const rest = without(row.tags);
    if (rest.length === (row.tags?.length ?? 0)) continue;
    const untouched = row === run.after.decisionAnnotations?.[annotated];
    const original = untouched ? run.before.decisionAnnotations?.[annotated] : undefined;
    if (original) annotations[annotated] = original;
    else if (rest.length > 0 || row.note?.trim()) annotations[annotated] = { ...row, tags: rest };
    else delete annotations[annotated];
    changed = true;
  }

  let next = state;
  if (changed) {
    next = { ...state, decisions, decisionAnnotations: annotations };
    if (Object.keys(annotations).length === 0) delete next.decisionAnnotations;
    // Dated, so that the copy another device or the gist still holds cannot bring the tags back.
    next = recordNoteEdits(next, edited, now);
  }

  for (const { id, name, created, repos } of run.lists) {
    const current = next.starCollections?.find((collection) => collection.id === id);
    if (!current) continue;
    const added = new Set(repos.map(repoKey));
    // A list the user renamed or filled further is theirs by now.
    const untouched =
      created && current.name === name && current.repoFullNames.every((repo) => added.has(repoKey(repo)));
    next = updateStarCollections(
      next,
      (collections) =>
        untouched
          ? deleteCollection(collections, id)
          : bulkAssignCollection(collections, id, repos, "remove"),
      now,
    );
    if (untouched) {
      next = recordRemovedRow(next, "removedCollections", id, current.updatedAt ?? current.createdAt, now);
    }
  }
  return next;
}
