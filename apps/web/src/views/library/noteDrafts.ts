import { repoKey } from "../../store/starCollections";

/** The parts of a note form that differ from what is saved; an untouched part is left out. */
export interface NoteDraft {
  note?: string;
  tags?: string[];
  /** A word in the tag field that is not a tag yet. */
  tagDraft?: string;
}

/**
 * Unsaved notes of the Library, by repository. They live in memory only and are never written to
 * the store: closing the editor with "back" or leaving the view keeps them, saving or cancelling
 * removes them. They belong to one account and mode; any other one drops them.
 */
const drafts = new Map<string, NoteDraft>();
let owner: string | undefined;

function claim(nextOwner: string): void {
  if (owner !== nextOwner) drafts.clear();
  owner = nextOwner;
}

export function readNoteDraft(draftOwner: string, fullName: string): NoteDraft | undefined {
  claim(draftOwner);
  return drafts.get(repoKey(fullName));
}

/** A draft without any change is removed. */
export function writeNoteDraft(draftOwner: string, fullName: string, draft: NoteDraft): void {
  claim(draftOwner);
  const changed = draft.note !== undefined || draft.tags !== undefined || Boolean(draft.tagDraft);
  if (changed) drafts.set(repoKey(fullName), draft);
  else drafts.delete(repoKey(fullName));
}

/** For data that was replaced as a whole: the same repository is another entry then. */
export function clearNoteDrafts(): void {
  drafts.clear();
}
