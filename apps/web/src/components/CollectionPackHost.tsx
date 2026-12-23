import { useCallback, useMemo, useState } from "react";
import {
  buildCollectionBundle,
  parseAndPreviewCollectionBundle,
  serializeCollectionBundleJson,
  serializeCollectionBundleMarkdown,
  type AsterismState,
  type SupportedLocale,
} from "@asterism/core";
import { cleanRepoDescription } from "../lib/repoText";
import type { QuickCaptureInput } from "../store/quickCapture";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import { CollectionPackDialog, type CollectionPackDialogProps } from "./CollectionPackDialog";

export interface CollectionPackHostProps {
  locale: SupportedLocale;
  state: AsterismState;
  /** What to export; without it, the whole library. */
  fullNames?: readonly string[];
  /** Undefined in demo mode, whose account is made up. */
  curatorHandle?: string;
  onCapture: (input: QuickCaptureInput) => void;
  onClose: () => void;
}

/** Connects the pack dialog to the library: public fields out, new repositories in. */
export function CollectionPackHost({
  locale,
  state,
  fullNames,
  curatorHandle,
  onCapture,
  onClose,
}: CollectionPackHostProps) {
  const [createdAt] = useState(() => new Date().toISOString());
  const library = useMemo(() => buildUnifiedStarLibrary(state), [state]);
  const owned = useMemo(() => new Set(library.map((item) => repoKey(item.fullName))), [library]);
  // Notes and tags are private, so they are never handed to the dialog.
  const items = useMemo(() => {
    const byKey = new Map(library.map((item) => [repoKey(item.fullName), item]));
    const picked = fullNames ? fullNames.flatMap((name) => byKey.get(repoKey(name)) ?? []) : library;
    return picked.map(({ fullName, description, language, topics }) => ({
      fullName,
      description: cleanRepoDescription(description),
      language,
      topics,
    }));
  }, [fullNames, library]);

  const buildExport = useCallback<NonNullable<CollectionPackDialogProps["onBuildExport"]>>(
    ({ title, summary, includeCuratorHandle, format }) => {
      const bundle = buildCollectionBundle({
        title,
        summary,
        curatorHandle,
        includeCuratorHandle,
        createdAt,
        items,
      });
      return format === "markdown"
        ? serializeCollectionBundleMarkdown(bundle)
        : serializeCollectionBundleJson(bundle);
    },
    [createdAt, curatorHandle, items],
  );
  const previewImport = useCallback(
    (raw: string) => parseAndPreviewCollectionBundle(raw, owned),
    [owned],
  );

  return (
    <CollectionPackDialog
      open
      locale={locale}
      curatorHandle={curatorHandle}
      exportItems={items}
      onBuildExport={buildExport}
      onPreviewImport={previewImport}
      onConfirmImport={({ newItems }) =>
        onCapture({
          fullNames: newItems.map((item) => item.fullName),
          destination: "library",
          tags: [],
          note: "",
          known: newItems,
        })
      }
      onClose={onClose}
    />
  );
}
