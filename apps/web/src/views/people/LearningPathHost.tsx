import { useMemo, useSyncExternalStore } from "react";
import type { SupportedLocale } from "@asterism/core";
import { resolveLearningPathLocale } from "../../components/LearningPathModal";
import { LearningPathStudio } from "../../components/LearningPathStudio";
import { useReadingQueue } from "../../hooks/useReadingQueue";
import { addReadingQueueItems } from "../../lib/readingQueue";
import { getLibrarySource, subscribeLibrarySource } from "../../store/librarySource";
import { buildUnifiedStarLibrary } from "../../store/starCollections";

interface LearningPathHostProps {
  locale: SupportedLocale;
  /** Topics of the taste profile, the strongest first. */
  tasteTopics: readonly string[];
  /** Opens a repository in the app. Without it, the steps are plain text. */
  onOpenRepo?: (fullName: string) => void;
  onClose: () => void;
}

/** Connects the learning path studio to the library, the taste profile and the reading queue. */
export function LearningPathHost({
  locale,
  tasteTopics,
  onOpenRepo,
  onClose,
}: LearningPathHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const library = useMemo(() => (source ? buildUnifiedStarLibrary(source) : []), [source]);
  const { items, update } = useReadingQueue();

  return (
    <LearningPathStudio
      locale={resolveLearningPathLocale(locale)}
      repos={library}
      preferredTopics={tasteTopics}
      onSelectRepo={
        onOpenRepo &&
        ((fullName) => {
          onClose();
          onOpenRepo(fullName);
        })
      }
      onAddMany={(fullNames) => {
        const { added, existing, leftOut } = addReadingQueueItems(items, fullNames);
        if (added > 0) update((queue) => addReadingQueueItems(queue, fullNames).items);
        return { added, existing, leftOut };
      }}
      onClose={onClose}
    />
  );
}
