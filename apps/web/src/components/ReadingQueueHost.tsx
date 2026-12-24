import { useMemo, useSyncExternalStore } from "react";
import type { Repo, SupportedLocale } from "@asterism/core";
import type { UpdateReadingQueue } from "../hooks/useReadingQueue";
import {
  MAX_READING_QUEUE_ITEMS,
  addReadingQueueItems,
  clearCompletedReadingQueue,
  isValidReadingQueueFullName,
  removeReadingQueueItem,
  reorderReadingQueueItem,
  setReadingQueueStatus,
  upsertReadingQueueItem,
  type ReadingQueueEntry,
} from "../lib/readingQueue";
import { cleanRepoDescription } from "../lib/repoText";
import { parseGitHubRepoInput } from "../lib/repoUrlParser";
import { isBlankRepo } from "../store/quickCapture";
import { getLibrarySource, subscribeLibrarySource } from "../store/librarySource";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import {
  ReadingQueueDrawer,
  type ReadingQueueAddError,
  type ReadingQueueRepoMeta,
} from "./ReadingQueueDrawer";

export interface ReadingQueueHostProps {
  locale: SupportedLocale;
  items: readonly ReadingQueueEntry[];
  onUpdate: UpdateReadingQueue;
  repos: Readonly<Record<string, Repo>>;
  /** Repositories opened this session, offered in the add field. */
  recentRepoKeys: readonly string[];
  onOpenRepo: (fullName: string) => void;
  /** Shows a notice of the focus timer in the app. */
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/** Connects the reading queue drawer to the saved queue and the known repositories. */
export function ReadingQueueHost({
  locale,
  items,
  onUpdate,
  repos,
  recentRepoKeys,
  onOpenRepo,
  onNotify,
  onClose,
}: ReadingQueueHostProps) {
  const known = useMemo(
    () => new Map(Object.values(repos).map((repo) => [repoKey(repo.fullName), repo])),
    [repos],
  );
  const queued = useMemo(() => new Set(items.map((item) => repoKey(item.fullName))), [items]);
  const meta = useMemo(() => {
    const result: Record<string, ReadingQueueRepoMeta> = {};
    for (const { fullName } of items) {
      const repo = known.get(repoKey(fullName));
      if (!repo) continue;
      result[fullName] = {
        description: cleanRepoDescription(repo.description),
        language: repo.language,
        stars: isBlankRepo(repo) ? undefined : repo.stars,
      };
    }
    return result;
  }, [items, known]);

  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const library = useMemo(() => (source ? buildUnifiedStarLibrary(source) : []), [source]);

  const handleAddMany = (fullNames: readonly string[]) => {
    const { added, existing, leftOut } = addReadingQueueItems(items, fullNames);
    if (added > 0) onUpdate((queue) => addReadingQueueItems(queue, fullNames).items);
    return { added, existing, leftOut };
  };

  const handleAdd = (input: string): ReadingQueueAddError | null => {
    const parsed = parseGitHubRepoInput(input);
    if (!parsed || !isValidReadingQueueFullName(parsed.fullName)) return "invalid";
    const key = repoKey(parsed.fullName);
    if (queued.has(key)) return "exists";
    // A finished project makes room by itself; an unfinished one must never vanish unasked.
    if (items.length >= MAX_READING_QUEUE_ITEMS && items.every((item) => item.status !== "done")) {
      return "full";
    }
    const fullName = known.get(key)?.fullName ?? parsed.fullName;
    onUpdate((queue) => upsertReadingQueueItem(queue, { fullName }));
    return null;
  };

  return (
    <ReadingQueueDrawer
      open
      locale={locale}
      items={items}
      repoMetaByFullName={meta}
      onSelectRepo={onOpenRepo}
      onSetStatus={(fullName, status) =>
        onUpdate((queue) => setReadingQueueStatus(queue, fullName, status))
      }
      onUpdateGoalNote={(fullName, goalNote) =>
        onUpdate((queue) => upsertReadingQueueItem(queue, { fullName, goalNote }))
      }
      onReorder={(fullName, direction) =>
        onUpdate((queue) => reorderReadingQueueItem(queue, fullName, direction))
      }
      onAdd={handleAdd}
      addSuggestions={recentRepoKeys.filter((name) => !queued.has(repoKey(name)))}
      onRemove={(fullName) => onUpdate((queue) => removeReadingQueueItem(queue, fullName))}
      learningPathRepos={library}
      onAddMany={handleAddMany}
      onClearCompleted={() => onUpdate(clearCompletedReadingQueue)}
      onNotify={onNotify}
      onClose={onClose}
    />
  );
}
