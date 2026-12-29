import type { DecisionKind } from "@asterism/core";

/** Pure helpers for batch triage. Selection is a set of repository full names. */
export type Selection = ReadonlySet<string>;

export const EMPTY_SELECTION: Selection = new Set<string>();

export function toggleSelected(selection: Selection, repo: string): Selection {
  const next = new Set(selection);
  if (!next.delete(repo)) next.add(repo);
  return next;
}

export function addSelected(selection: Selection, repos: readonly string[]): Selection {
  if (repos.every((repo) => selection.has(repo))) return selection;
  const next = new Set(selection);
  for (const repo of repos) next.add(repo);
  return next;
}

/** Drops names that are no longer on screen. Returns the same set when nothing changed. */
export function pruneSelection(selection: Selection, visible: readonly string[]): Selection {
  if (selection.size === 0) return selection;
  const next = new Set(visible.filter((repo) => selection.has(repo)));
  return next.size === selection.size ? selection : next;
}

/** Decides every selected repo that is still visible, in list order. */
export function runBatchDecision(
  selection: Selection,
  visible: readonly string[],
  kind: DecisionKind,
  onDecide: (repo: string, kind: DecisionKind) => void,
  onBatchDecide?: (repos: readonly string[], kind: DecisionKind) => void,
): number {
  const targets = visible.filter((repo) => selection.has(repo));
  if (onBatchDecide && targets.length) onBatchDecide(targets, kind);
  else for (const repo of targets) onDecide(repo, kind);
  return targets.length;
}
