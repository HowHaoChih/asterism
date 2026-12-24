import { useState } from "react";
import {
  MAX_SAVED_VIEWS,
  recommendSavedViewKits,
  type SavedLibraryView,
  type SupportedLocale,
} from "@asterism/core";
import {
  SavedViewKitPickerModal,
  type SavedViewKitDefinitionView,
  type SavedViewRecommendationsReportView,
} from "../../components/SavedViewKitPickerModal";
import type { LibraryEntry, StarManagerActions, Translate } from "./model";

const ADDED: Record<SupportedLocale, (names: string) => string> = {
  en: (names) => `Added to your saved views: ${names}`,
  "zh-TW": (names) => `已加入已存檢視：${names}`,
  "zh-CN": (names) => `已加入已存视图：${names}`,
  ja: (names) => `保存済みビューに追加しました: ${names}`,
  ko: (names) => `저장된 보기에 추가했습니다: ${names}`,
};

function buildReport(
  locale: SupportedLocale,
  entries: readonly LibraryEntry[],
  views: readonly SavedLibraryView[],
): SavedViewRecommendationsReportView {
  const report = recommendSavedViewKits(
    entries.map((entry) => ({
      fullName: entry.fullName,
      language: entry.language,
      stars: entry.stars,
      archived: entry.archived,
      topics: entry.topics,
      tags: entry.tags,
      licenseSpdx: entry.license,
      hasPersonalNote: Boolean(entry.note?.trim()),
      inList: Boolean(entry.lists?.length),
      pushedAt: entry.pushedAt,
    })),
    { locale, existingQueries: views.map((view) => view.query) },
  );
  // The engine scores 0 to 100, the dialog expects a share.
  const previews = report.previews.map((preview) => ({
    ...preview,
    relevanceScore: preview.relevanceScore / 100,
  }));
  return { ...report, previews };
}

interface SavedViewKitHostProps {
  tr: Translate;
  locale: SupportedLocale;
  entries: readonly LibraryEntry[];
  views: readonly SavedLibraryView[];
  onCreate: NonNullable<StarManagerActions["createSavedLibraryView"]>;
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/** Connects the template picker with the library and its saved views. */
export function SavedViewKitHost({
  tr,
  locale,
  entries,
  views,
  onCreate,
  onNotify,
  onClose,
}: SavedViewKitHostProps) {
  // Fixed while the dialog is open, so an installed card keeps its place.
  const [report] = useState(() => buildReport(locale, entries, views));

  /** Returns the ids that are installed now. */
  const install = (kits: readonly SavedViewKitDefinitionView[]): string[] => {
    const names = new Set(views.map((view) => view.name.toLowerCase()));
    const added: string[] = [];
    const installed: string[] = [];
    for (const { id, title, query } of kits) {
      // The store sees this batch only after the next render, so the limit is counted here.
      if (views.length + added.length >= MAX_SAVED_VIEWS) break;
      let name = title;
      // Another view may have the title already; its query is a different one.
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${title} (${n})`;
      if (!onCreate({ name, query }).created) continue;
      names.add(name.toLowerCase());
      added.push(name);
      installed.push(id);
    }
    const messages = [
      ...(added.length > 0
        ? [ADDED[locale](new Intl.ListFormat(locale).format(added))]
        : []),
      ...(installed.length < kits.length
        ? [tr("library.savedViews.limit", { count: MAX_SAVED_VIEWS })]
        : []),
    ];
    if (messages.length > 0) onNotify?.(messages.join(" · "));
    return installed;
  };

  return (
    <SavedViewKitPickerModal
      open
      locale={locale}
      report={report}
      onInstallKit={(kit) => install([kit]).length > 0}
      onInstallBatch={install}
      onClose={onClose}
    />
  );
}
