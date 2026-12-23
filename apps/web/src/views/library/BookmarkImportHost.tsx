import { parseBrowserBookmarksHtml, type SupportedLocale } from "@asterism/core";
import {
  BookmarkImportModal,
  type BookmarkImportPreviewResult,
  type BookmarkImportSubmission,
} from "../../components/BookmarkImportModal";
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
    added: (n) => `Bookmarks added to your library: ${n}`,
    updated: (n) => `Saved repositories that got new tags: ${n}`,
    none: "Everything you picked is in your library already",
    separator: ". ",
  },
  "zh-TW": {
    added: (n) => `已從書籤加入 ${n} 個專案`,
    updated: (n) => `${n} 個既有專案補上了標籤`,
    none: "選取的專案都已在星標庫中",
    separator: "，",
  },
  "zh-CN": {
    added: (n) => `已从书签加入 ${n} 个项目`,
    updated: (n) => `${n} 个已有项目补上了标签`,
    none: "选中的项目都已在星标库中",
    separator: "，",
  },
  ja: {
    added: (n) => `ブックマークから ${n} 件を追加しました`,
    updated: (n) => `既存の ${n} 件にタグを付けました`,
    none: "選択したリポジトリはすべてライブラリにあります",
    separator: "。",
  },
  ko: {
    added: (n) => `북마크에서 저장소 ${n}개를 추가했습니다`,
    updated: (n) => `기존 저장소 ${n}개에 태그를 추가했습니다`,
    none: "선택한 저장소가 모두 라이브러리에 있습니다",
    separator: ". ",
  },
};

export function bookmarkImportToast(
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

interface BookmarkImportHostProps {
  locale: SupportedLocale;
  /** The whole library, to mark what is there already. */
  entries: readonly LibraryEntry[];
  onImport: (entries: readonly BookmarkImportEntry[]) => StarImportStats;
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/** Connects the bookmark dialog with the parser and the library. Nothing leaves the device. */
export function BookmarkImportHost({
  locale,
  entries,
  onImport,
  onNotify,
  onClose,
}: BookmarkImportHostProps) {
  const parse = (html: string): BookmarkImportPreviewResult => {
    const owned = new Set(entries.map((entry) => repoKey(entry.fullName)));
    const result = parseBrowserBookmarksHtml(html, { existingFullNames: owned });
    if (!result.ok) return result;
    return {
      ...result,
      repos: result.repos.map((repo) => ({
        ...repo,
        alreadyOwned: owned.has(repoKey(repo.fullName)),
      })),
    };
  };

  const confirm = ({ repos, applyFolderTags }: BookmarkImportSubmission) => {
    const stats = onImport(
      repos.map(({ fullName, suggestedTags }) => ({
        fullName,
        tags: applyFolderTags ? suggestedTags : [],
      })),
    );
    onNotify?.(bookmarkImportToast(locale, stats));
    onClose();
  };

  return (
    <BookmarkImportModal
      open
      locale={locale}
      onParseHtml={parse}
      onConfirmImport={confirm}
      onClose={onClose}
    />
  );
}
