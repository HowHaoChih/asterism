import { useMemo } from "react";
import {
  analyzeTagTaxonomy,
  applyTagMergePlan,
  tagTaxonomyKey,
  type SupportedLocale,
} from "@asterism/core";
import {
  TagTaxonomyStudioModal,
  type TagMergeSuggestionView,
  type TagTaxonomyReportView,
} from "../../components/TagTaxonomyStudioModal";
import type { LibraryEntry, StarManagerActions } from "./model";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

interface Feedback {
  merged: (groups: number, repos: number) => string;
  removed: (tag: string, repo: string) => string;
  promoted: (tag: string, repos: number) => string;
}

const FEEDBACK: Record<SupportedLocale, Feedback> = {
  en: {
    merged: (groups, repos) =>
      `Merged ${plural(groups, "tag group", "tag groups")} and updated ${plural(repos, "project", "projects")}`,
    removed: (tag, repo) => `Removed the tag “${tag}” from ${repo}`,
    promoted: (tag, repos) => `Added the tag “${tag}” to ${plural(repos, "project", "projects")}`,
  },
  "zh-TW": {
    merged: (groups, repos) => `已合併 ${groups} 組標籤，更新 ${repos} 個專案`,
    removed: (tag, repo) => `已從 ${repo} 移除標籤「${tag}」`,
    promoted: (tag, repos) => `已為 ${repos} 個專案加上標籤「${tag}」`,
  },
  "zh-CN": {
    merged: (groups, repos) => `已合并 ${groups} 组标签，更新 ${repos} 个项目`,
    removed: (tag, repo) => `已从 ${repo} 移除标签“${tag}”`,
    promoted: (tag, repos) => `已为 ${repos} 个项目加上标签“${tag}”`,
  },
  ja: {
    merged: (groups, repos) =>
      `${groups} 組のタグを統合し、${repos} 件のプロジェクトを更新しました`,
    removed: (tag, repo) => `${repo} からタグ「${tag}」を削除しました`,
    promoted: (tag, repos) => `${repos} 件のプロジェクトにタグ「${tag}」を付けました`,
  },
  ko: {
    merged: (groups, repos) => `태그 ${groups}개 묶음을 병합하고 프로젝트 ${repos}개를 업데이트했습니다`,
    removed: (tag, repo) => `${repo}에서 ‘${tag}’ 태그를 삭제했습니다`,
    promoted: (tag, repos) => `프로젝트 ${repos}개에 ‘${tag}’ 태그를 추가했습니다`,
  },
};

function buildReport(
  entries: readonly LibraryEntry[],
  locale: SupportedLocale,
): TagTaxonomyReportView {
  const report = analyzeTagTaxonomy(
    entries.map(({ fullName, star }) => ({ fullName, tags: star.tags, topics: star.topics })),
    { locale },
  );
  // The engine also counts projects that only have the surviving tag. The dialog announces what
  // a merge will change, so only projects with a duplicate count here.
  const groupOf = new Map<string, string>();
  for (const { id, aliasTags } of report.mergeSuggestions) {
    for (const alias of aliasTags) groupOf.set(alias, id);
  }
  const affected = new Map<string, number>();
  for (const { star } of entries) {
    for (const id of new Set(star.tags.flatMap((tag) => groupOf.get(tag) ?? []))) {
      affected.set(id, (affected.get(id) ?? 0) + 1);
    }
  }
  return {
    ...report,
    mergeSuggestions: report.mergeSuggestions.map((suggestion) => ({
      ...suggestion,
      affectedRepoCount: affected.get(suggestion.id) ?? 0,
    })),
  };
}

interface TagTaxonomyHostProps {
  locale: SupportedLocale;
  /** The whole library, whatever the list on screen. */
  entries: readonly LibraryEntry[];
  /** Writes one batch in a single state change. */
  onApply: StarManagerActions["applyCuration"];
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/** Connects the tag studio with the library. The report follows every repair. */
export function TagTaxonomyHost({
  locale,
  entries,
  onApply,
  onNotify,
  onClose,
}: TagTaxonomyHostProps) {
  const report = useMemo(() => buildReport(entries, locale), [entries, locale]);
  const feedback = FEEDBACK[locale];

  /** Shows the message, unless the batch found nothing left to change. */
  const notify = (repos: number, message: string) => {
    if (repos > 0) onNotify?.(message);
  };

  const applyMerges = (selected: readonly TagMergeSuggestionView[]) => {
    const aliases = new Set(selected.flatMap((suggestion) => suggestion.aliasTags));
    const { totals } = onApply(
      entries
        .filter(({ star }) => star.tags.some((tag) => aliases.has(tag)))
        .map(({ fullName }) => ({
          fullName,
          tags: [],
          lists: [],
          rewriteTags: (tags) =>
            applyTagMergePlan([{ fullName, tags }], selected).updatedRepos[0]?.tags ?? tags,
        })),
    );
    notify(totals.repos, feedback.merged(selected.length, totals.repos));
  };

  const removeOrphan = (orphan: string, fullName: string) => {
    const { totals } = onApply([
      {
        fullName,
        tags: [],
        lists: [],
        rewriteTags: (tags) => tags.filter((tag) => tag.trim() !== orphan),
      },
    ]);
    notify(totals.repos, feedback.removed(orphan, fullName));
  };

  const promoteTopic = (topic: string) => {
    // The engine counts every spelling of a topic, so all of them get the tag.
    const key = tagTaxonomyKey(topic);
    const { totals } = onApply(
      entries
        .filter(({ star }) => star.topics.some((other) => tagTaxonomyKey(other) === key))
        .map(({ fullName }) => ({ fullName, tags: [topic], lists: [] })),
    );
    notify(totals.repos, feedback.promoted(topic, totals.repos));
  };

  return (
    <TagTaxonomyStudioModal
      open
      locale={locale}
      report={report}
      onApplyMerges={applyMerges}
      onRemoveOrphanTag={removeOrphan}
      onPromoteTopic={promoteTopic}
      onClose={onClose}
    />
  );
}
