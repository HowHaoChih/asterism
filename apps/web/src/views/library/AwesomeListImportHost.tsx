import { useCallback } from "react";
import { parseAwesomeListMarkdown, type SupportedLocale } from "@asterism/core";
import {
  AwesomeListImportModal,
  type AwesomeImportModalEntry,
} from "../../components/AwesomeListImportModal";
import type { BookmarkImportEntry } from "../../store/bookmarkImport";
import { repoKey } from "../../store/starCollections";
import type { StarImportStats } from "../../store/starManager";
import type { LibraryEntry } from "./model";

interface ToastCopy {
  added: (count: string) => string;
  updated: (count: string) => string;
  none: string;
  separator: string;
}

const TOAST: Record<SupportedLocale, ToastCopy> = {
  en: {
    added: (n) => `Repositories added from the Awesome List: ${n}`,
    updated: (n) => `Saved repositories that got new tags: ${n}`,
    none: "Everything you picked is in your library already",
    separator: ". ",
  },
  "zh-TW": {
    added: (n) => `已從 Awesome List 加入 ${n} 個專案`,
    updated: (n) => `${n} 個既有專案補上了標籤`,
    none: "選取的專案都已在星標庫中",
    separator: "，",
  },
  "zh-CN": {
    added: (n) => `已从 Awesome List 加入 ${n} 个项目`,
    updated: (n) => `${n} 个已有项目补上了标签`,
    none: "选中的项目都已在星标库中",
    separator: "，",
  },
  ja: {
    added: (n) => `Awesome List から ${n} 件を追加しました`,
    updated: (n) => `既存の ${n} 件にタグを付けました`,
    none: "選択したリポジトリはすべてライブラリにあります",
    separator: "。",
  },
  ko: {
    added: (n) => `Awesome List에서 저장소 ${n}개를 추가했습니다`,
    updated: (n) => `기존 저장소 ${n}개에 태그를 추가했습니다`,
    none: "선택한 저장소가 모두 라이브러리에 있습니다",
    separator: ". ",
  },
};

export function awesomeImportToast(
  locale: SupportedLocale,
  { addedRepos, updatedRepos }: Pick<StarImportStats, "addedRepos" | "updatedRepos">,
): string {
  const copy = TOAST[locale];
  const parts = [
    ...(addedRepos > 0 ? [copy.added(addedRepos.toLocaleString(locale))] : []),
    ...(updatedRepos > 0 ? [copy.updated(updatedRepos.toLocaleString(locale))] : []),
  ];
  return parts.join(copy.separator) || copy.none;
}

interface AwesomeListImportHostProps {
  locale: SupportedLocale;
  /** The whole library, to mark what is there already. */
  entries: readonly LibraryEntry[];
  /** Saves repositories picked by hand; one that was skipped earlier comes back. */
  onImport: (entries: readonly BookmarkImportEntry[]) => StarImportStats;
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/** Connects the Awesome List dialog with the parser and the library. Nothing leaves the device. */
export function AwesomeListImportHost({
  locale,
  entries,
  onImport,
  onNotify,
  onClose,
}: AwesomeListImportHostProps) {
  const parse = useCallback(
    (markdown: string) =>
      parseAwesomeListMarkdown(markdown, {
        locale,
        existingFullNames: entries.map((entry) => repoKey(entry.fullName)),
      }),
    [locale, entries],
  );

  // The dialog closes itself once this returns, and reports a failure when it throws.
  const confirm = (selected: readonly AwesomeImportModalEntry[], applySuggestedTags: boolean) => {
    const stats = onImport(
      selected.map(({ fullName, suggestedTags }) => ({
        fullName,
        tags: applySuggestedTags ? suggestedTags : [],
      })),
    );
    onNotify?.(awesomeImportToast(locale, stats));
  };

  return (
    <AwesomeListImportModal
      open
      locale={locale}
      onParseMarkdown={parse}
      onImport={confirm}
      onClose={onClose}
    />
  );
}
