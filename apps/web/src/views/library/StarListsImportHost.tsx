import { useMemo, useSyncExternalStore } from "react";
import {
  parseStarLists,
  previewGithubStarLists,
  type GithubListsErrorCode,
  type GithubListsFetchResult,
  type StarCollection,
  type StarListsCollectionAddition,
  type StarListsImportEntry,
  type StarListsLibraryEntry,
  type SupportedLocale,
} from "@asterism/core";
import {
  StarListsImportModal,
  type StarListsFetchOutcome,
} from "../../components/StarListsImportModal";
import type { StarListsFetchProblem } from "../../components/starListsImportStrings";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { BookmarkImportEntry, CollectionImportEntry } from "../../store/bookmarkImport";
import { getStarListsReader, subscribeStarListsReader } from "../../store/githubStarListsReader";
import type { StarImportStats } from "../../store/starManager";
import type { LibraryEntry } from "./model";

interface ToastCopy {
  added: (count: string) => string;
  updated: (count: string) => string;
  created: (count: string) => string;
  filled: (count: string) => string;
  none: string;
  separator: string;
}

const TOAST: Record<SupportedLocale, ToastCopy> = {
  en: {
    added: (n) => `Repositories added from your star lists: ${n}`,
    updated: (n) => `Saved repositories that got new tags: ${n}`,
    created: (n) => `Custom lists created: ${n}`,
    filled: (n) => `Custom lists updated: ${n}`,
    none: "Everything you picked is in your library already",
    separator: ". ",
  },
  "zh-TW": {
    added: (n) => `已從星標清單加入 ${n} 個專案`,
    updated: (n) => `${n} 個既有專案補上了標籤`,
    created: (n) => `已建立 ${n} 份自訂清單`,
    filled: (n) => `已更新 ${n} 份自訂清單`,
    none: "選取的專案都已在星標庫中",
    separator: "，",
  },
  "zh-CN": {
    added: (n) => `已从星标列表加入 ${n} 个项目`,
    updated: (n) => `${n} 个已有项目补上了标签`,
    created: (n) => `已创建 ${n} 份自定义清单`,
    filled: (n) => `已更新 ${n} 份自定义清单`,
    none: "选中的项目都已在星标库中",
    separator: "，",
  },
  ja: {
    added: (n) => `スターリストから ${n} 件を追加しました`,
    updated: (n) => `既存の ${n} 件にタグを付けました`,
    created: (n) => `コレクションを ${n} 個作成しました`,
    filled: (n) => `コレクションを ${n} 個更新しました`,
    none: "選択したリポジトリはすべてライブラリにあります",
    separator: "。",
  },
  ko: {
    added: (n) => `스타 목록에서 저장소 ${n}개를 추가했습니다`,
    updated: (n) => `기존 저장소 ${n}개에 태그를 추가했습니다`,
    created: (n) => `컬렉션 ${n}개를 만들었습니다`,
    filled: (n) => `컬렉션 ${n}개를 업데이트했습니다`,
    none: "선택한 저장소가 모두 라이브러리에 있습니다",
    separator: ". ",
  },
};

export function starListsImportToast(
  locale: SupportedLocale,
  {
    addedRepos,
    updatedRepos,
    newCollections = 0,
    updatedCollections = 0,
  }: Pick<StarImportStats, "addedRepos" | "updatedRepos"> & {
    newCollections?: number;
    updatedCollections?: number;
  },
): string {
  const copy = TOAST[locale];
  const parts = [
    ...(addedRepos > 0 ? [copy.added(addedRepos.toLocaleString(locale))] : []),
    ...(updatedRepos > 0 ? [copy.updated(updatedRepos.toLocaleString(locale))] : []),
    ...(newCollections > 0 ? [copy.created(newCollections.toLocaleString(locale))] : []),
    ...(updatedCollections > 0 ? [copy.filled(updatedCollections.toLocaleString(locale))] : []),
  ];
  return parts.join(copy.separator) || copy.none;
}

const PROBLEMS: Record<GithubListsErrorCode, StarListsFetchProblem> = {
  unauthorized: "unauthorized",
  missing_scope: "missing_scope",
  rate_limit: "rate_limit",
  network_error: "network_error",
  not_supported: "failed",
  graphql_error: "failed",
};

/** What was read is shown even when the run stopped early; the messages of GitHub are not. */
export function starListsFetchOutcome(
  fetched: GithubListsFetchResult,
  library: Iterable<StarListsLibraryEntry>,
): StarListsFetchOutcome {
  if (fetched.lists.length === 0) {
    if (fetched.error) return { ok: false, problem: PROBLEMS[fetched.error.code] };
    return { ok: false, problem: fetched.complete ? "no_lists" : "failed" };
  }
  const result = previewGithubStarLists(fetched.lists, {
    library,
    incompleteLists: fetched.warnings.flatMap(({ code, list }) =>
      code === "incomplete_remote" && list ? [list] : [],
    ),
  });
  return { ok: true, result, partial: !fetched.complete };
}

interface StarListsImportHostProps {
  locale: SupportedLocale;
  /** The whole library, to mark what is there already. */
  entries: readonly LibraryEntry[];
  /** The user's collections, to tell new ones from those that are added to. */
  collections?: readonly StarCollection[];
  /** Saves repositories picked by hand; one that was skipped earlier comes back. */
  onImport: (
    entries: readonly BookmarkImportEntry[],
    collections?: readonly CollectionImportEntry[],
  ) => StarImportStats;
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/**
 * Connects the Star Lists dialog with the parser, the library and the GitHub connection. Pasted
 * text and files stay on the device; GitHub is only asked when the button is pressed.
 */
export function StarListsImportHost({
  locale,
  entries,
  collections,
  onImport,
  onNotify,
  onClose,
}: StarListsImportHostProps) {
  const read = useSyncExternalStore(subscribeStarListsReader, getStarListsReader);
  const parse = useStableCallback((text: string) => parseStarLists(text, { library: entries }));
  const outcomeOf = useStableCallback((fetched: GithubListsFetchResult) =>
    starListsFetchOutcome(fetched, entries),
  );
  // A new identity stops a running request, so it only changes with the connection.
  const fetchLists = useMemo(
    () => read && (async (signal: AbortSignal) => outcomeOf(await read(signal))),
    [outcomeOf, read],
  );

  const confirm = (
    picked: readonly StarListsImportEntry[],
    additions: readonly StarListsCollectionAddition[],
  ) => {
    const stats = onImport(picked, additions);
    const updatedCollections = additions.length - stats.newCollections;
    onNotify?.(starListsImportToast(locale, { ...stats, updatedCollections }));
    onClose();
  };

  return (
    <StarListsImportModal
      locale={locale}
      collections={collections}
      onParse={parse}
      onFetch={fetchLists ?? undefined}
      onImport={confirm}
      onClose={onClose}
    />
  );
}
