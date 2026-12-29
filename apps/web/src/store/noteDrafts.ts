import { useSyncExternalStore } from "react";
import { repoKey } from "./starCollections";
import type { DecisionNoteEdit } from "./stateTransitions";

/** The changed fields of a note form, each with the value it started from. */
export interface NoteDraft extends DecisionNoteEdit {
  /** A word in the tag field that is not a tag yet. */
  tagDraft?: string;
}

/**
 * Unsaved notes of the Library, by repository. They live in memory only: closing the editor with
 * "back" or leaving the view keeps them, saving or cancelling removes them.
 *
 * They belong to one session: the data and the account at the time. The store ends the session
 * the moment either is replaced. Whatever still holds the number of an earlier session, such as an
 * open form or a late callback, can neither read nor write any more.
 */
const drafts = new Map<string, NoteDraft>();
const listeners = new Set<() => void>();
let session = 0;

/** For the store: the account, the mode or the whole data was replaced. */
export function endNoteDraftSession(): void {
  session += 1;
  drafts.clear();
  listeners.forEach((listener) => listener());
}

export const currentNoteDraftSession = (): number => session;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Renders again as soon as the session ends. */
export function useNoteDraftSession(): number {
  return useSyncExternalStore(subscribe, currentNoteDraftSession);
}

export function readNoteDraft(from: number, fullName: string): NoteDraft | undefined {
  return from === session ? drafts.get(repoKey(fullName)) : undefined;
}

/** A draft without any change is removed. */
export function writeNoteDraft(from: number, fullName: string, draft: NoteDraft): void {
  if (from !== session) return;
  if (draft.note || draft.tags || draft.tagDraft) drafts.set(repoKey(fullName), draft);
  else drafts.delete(repoKey(fullName));
}
