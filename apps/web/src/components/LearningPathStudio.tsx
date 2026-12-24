import { useId, useMemo, useState } from "react";
import {
  buildTopicLearningPath,
  formatLearningPathMarkdown,
  type LearningPathRepoInput,
  type SupportedLocale,
} from "@asterism/core";
import type { ReadingQueueBatchResult } from "../lib/readingQueue";
import { LearningPathModal } from "./LearningPathModal";

/** Public facts and tags. The personal note is left out on purpose. */
export type LearningPathSource = Omit<LearningPathRepoInput, "personalNote" | "hasHomepage">;

type BatchCounts = Omit<ReadingQueueBatchResult, "items">;

interface Strings {
  scope: string;
  library: string;
  topics: string;
  languages: string;
  /** What happened to the projects of a stage. */
  result: (counts: BatchCounts) => string;
}

const sentences = (counts: BatchCounts, texts: Record<keyof BatchCounts, string>, gap: string) =>
  (["added", "existing", "leftOut"] as const)
    .filter((key) => counts[key] > 0)
    .map((key) => texts[key])
    .join(gap);

export const LEARNING_PATH_STUDIO_STRINGS: Record<SupportedLocale, Strings> = {
  "zh-TW": {
    scope: "課綱範圍",
    library: "目前的星標館藏",
    topics: "主題",
    languages: "語言",
    result: (counts) =>
      sentences(
        counts,
        {
          added: `已加入 ${counts.added} 個專案。`,
          existing: `${counts.existing} 個已在清單中。`,
          leftOut: `清單已滿，${counts.leftOut} 個未加入。`,
        },
        "",
      ),
  },
  "zh-CN": {
    scope: "课纲范围",
    library: "当前的星标馆藏",
    topics: "主题",
    languages: "语言",
    result: (counts) =>
      sentences(
        counts,
        {
          added: `已加入 ${counts.added} 个项目。`,
          existing: `${counts.existing} 个已在清单中。`,
          leftOut: `清单已满，${counts.leftOut} 个未加入。`,
        },
        "",
      ),
  },
  en: {
    scope: "Build from",
    library: "My starred library",
    topics: "Topics",
    languages: "Languages",
    result: (counts) =>
      sentences(
        counts,
        {
          added: `Added: ${counts.added}.`,
          existing: `Already in the queue: ${counts.existing}.`,
          leftOut: `The queue is full. Not added: ${counts.leftOut}.`,
        },
        " ",
      ),
  },
  ja: {
    scope: "対象",
    library: "現在のスターライブラリ",
    topics: "トピック",
    languages: "言語",
    result: (counts) =>
      sentences(
        counts,
        {
          added: `${counts.added} 件を追加しました。`,
          existing: `${counts.existing} 件は追加済みです。`,
          leftOut: `キューがいっぱいのため、${counts.leftOut} 件は追加していません。`,
        },
        "",
      ),
  },
  ko: {
    scope: "대상",
    library: "현재 스타 라이브러리",
    topics: "토픽",
    languages: "언어",
    result: (counts) =>
      sentences(
        counts,
        {
          added: `${counts.added}개를 추가했습니다.`,
          existing: `${counts.existing}개는 이미 큐에 있습니다.`,
          leftOut: `큐가 가득 차 ${counts.leftOut}개는 추가하지 못했습니다.`,
        },
        " ",
      ),
  },
};

const MAX_TOPICS = 40;
/** A path about a single project is not a path. */
const MIN_REPOS_PER_SCOPE = 2;

type ScopeKind = "topic" | "language";

interface Scope {
  /** `topic:llm` or `language:rust`; the value of the option. */
  id: string;
  label: string;
  repos: LearningPathSource[];
}

/** Groups the repositories by a label, the largest group first. Case does not matter. */
function groupBy(
  kind: ScopeKind,
  repos: readonly LearningPathSource[],
  labelsOf: (repo: LearningPathSource) => readonly (string | null | undefined)[],
): Scope[] {
  const groups = new Map<string, Scope>();
  for (const repo of repos) {
    const seen = new Set<string>();
    for (const raw of labelsOf(repo)) {
      const label = raw?.trim();
      if (!label) continue;
      const id = `${kind}:${label.toLowerCase()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const group = groups.get(id);
      if (group) group.repos.push(repo);
      else groups.set(id, { id, label, repos: [repo] });
    }
  }
  return [...groups.values()]
    .filter((group) => group.repos.length >= MIN_REPOS_PER_SCOPE)
    .sort((a, b) => b.repos.length - a.repos.length || a.label.localeCompare(b.label));
}

export interface LearningPathStudioProps {
  locale: SupportedLocale;
  /** The starred library. */
  repos: readonly LearningPathSource[];
  /** The path opens on the first of these topics the library can fill, else on the whole library. */
  preferredTopics?: readonly string[];
  onSelectRepo?: (fullName: string) => void;
  onAddMany: (fullNames: readonly string[]) => BatchCounts;
  onClose: () => void;
}

/** Builds a four-stage path from the library, one topic or one language, and shows it. */
export function LearningPathStudio({
  locale,
  repos,
  preferredTopics,
  onSelectRepo,
  onAddMany,
  onClose,
}: LearningPathStudioProps) {
  const strings = LEARNING_PATH_STUDIO_STRINGS[locale];
  const selectId = useId();
  const [now] = useState(() => new Date());

  const topics = useMemo(
    () => groupBy("topic", repos, (repo) => repo.topics ?? []).slice(0, MAX_TOPICS),
    [repos],
  );
  const [scopeId, setScopeId] = useState(
    () =>
      preferredTopics
        ?.map((topic) => `topic:${topic.toLowerCase()}`)
        // A path leaves archived projects out, so a topic needs at least one other.
        .find((id) => topics.some((it) => it.id === id && it.repos.some((repo) => !repo.archived))) ??
      "library",
  );
  const languages = useMemo(() => groupBy("language", repos, (repo) => [repo.language]), [repos]);
  const scope = [...topics, ...languages].find(({ id }) => id === scopeId);
  const scopeRepos = scope?.repos ?? repos;
  const topicLabel = scope?.label ?? strings.library;

  const report = useMemo(
    () => buildTopicLearningPath(scopeRepos, { locale, topicLabel, now }),
    [scopeRepos, locale, topicLabel, now],
  );

  const options = (scopes: readonly Scope[]) =>
    scopes.map(({ id, label, repos: members }) => (
      <option key={id} value={id}>
        {`${label} (${members.length})`}
      </option>
    ));

  return (
    <LearningPathModal
      open
      locale={locale}
      report={report}
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <label
            htmlFor={selectId}
            className="text-[12.5px] font-medium"
            style={{ color: "var(--ink-secondary)" }}
          >
            {strings.scope}
          </label>
          <select
            id={selectId}
            // A scope that left the library falls back to the whole library.
            value={scope?.id ?? "library"}
            onChange={(event) => setScopeId(event.target.value)}
            data-testid="learning-path-scope"
            className="field-input min-w-0 cursor-pointer sm:max-w-[320px]"
          >
            <option value="library">{`${strings.library} (${repos.length})`}</option>
            {topics.length > 0 && <optgroup label={strings.topics}>{options(topics)}</optgroup>}
            {languages.length > 0 && (
              <optgroup label={strings.languages}>{options(languages)}</optgroup>
            )}
          </select>
        </div>
      }
      onSelectRepo={onSelectRepo}
      onAddStageToQueue={(_stage, fullNames) => strings.result(onAddMany(fullNames))}
      onFormatMarkdown={() => formatLearningPathMarkdown(report)}
      onClose={onClose}
    />
  );
}
