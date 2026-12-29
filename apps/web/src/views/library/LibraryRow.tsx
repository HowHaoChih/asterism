import { memo } from "react";
import type { SmartCollection, StarCollection } from "@asterism/core";
import type { DecisionNoteEdit } from "../../store/stateTransitions";
import { LibraryRepoCard, type LibraryRepoCardProps } from "./LibraryRepoCard";

interface LibraryRowProps
  extends Pick<
    LibraryRepoCardProps,
    | "tr"
    | "entry"
    | "health"
    | "repo"
    | "collections"
    | "starManager"
    | "syncStatus"
    | "selected"
    | "selecting"
    | "phone"
    | "current"
    | "position"
    | "listSize"
  > {
  locale: NonNullable<LibraryRepoCardProps["locale"]>;
  /** The user-made list on screen, if it is one. */
  collection?: StarCollection;
  smartCollections?: readonly SmartCollection[];
  /** The ids of those the repository is in, one per line: a string stays equal between renders. */
  smartIds: string;
  smartTitle: string;
  /** All of them get the full name, so every row can share the same functions. */
  onActivate: (fullName: string) => void;
  onToggleSelected: (fullName: string) => void;
  onOpen: (fullName: string) => void;
  onRetryStarSync?: (fullName: string) => void;
  onKeep?: (fullName: string) => void;
  onUpdateNote: (fullName: string, edit: DecisionNoteEdit) => boolean | void;
  onRemove: (fullName: string) => void;
  onUnstarFromGithub?: (fullName: string) => void;
  onOpenSmart: (id: string) => void;
}

/**
 * One row of the list. Memoized with props that only change with the row itself, so selecting a
 * repository, moving with J / K or loading more rows leaves the others alone.
 */
export const LibraryRow = memo(function LibraryRow({
  collection,
  smartCollections,
  smartIds,
  smartTitle,
  onActivate,
  onToggleSelected,
  onOpen,
  onRetryStarSync,
  onKeep,
  onUpdateNote,
  onRemove,
  onUnstarFromGithub,
  onOpenSmart,
  ...row
}: LibraryRowProps) {
  const { entry, starManager } = row;
  const { fullName } = entry;
  const memberOf = smartIds.split("\n");
  return (
    <LibraryRepoCard
      {...row}
      onActivate={() => onActivate(fullName)}
      onToggleSelected={() => onToggleSelected(fullName)}
      onOpen={() => onOpen(fullName)}
      onRetryStarSync={onRetryStarSync && (() => onRetryStarSync(fullName))}
      onKeep={onKeep && (() => onKeep(fullName))}
      onUpdateNote={(edit) => onUpdateNote(fullName, edit)}
      onRemove={() => onRemove(fullName)}
      onRemoveFromList={
        collection &&
        starManager &&
        (() => starManager.bulkAssignStarCollection(collection.id, [fullName], "remove"))
      }
      onUnstarFromGithub={onUnstarFromGithub && (() => onUnstarFromGithub(fullName))}
      smart={
        smartCollections && {
          title: smartTitle,
          collections: smartCollections.filter(({ id }) => memberOf.includes(id)),
          onOpen: onOpenSmart,
        }
      }
    />
  );
});
