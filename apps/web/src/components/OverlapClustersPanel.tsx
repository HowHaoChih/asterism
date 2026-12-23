import { memo, useState } from "react";

/**
 * Why a project keeps its place inside an overlap cluster.
 *
 * The names match the ones the detection engine uses, but the shapes are declared here on
 * purpose: the panel stays a pure view and never imports the engine, so it can be rendered
 * from a preview, a test or a future library view without wiring the engine first.
 */
export type OverlapReason =
  | "active"
  | "most_starred"
  | "annotated"
  | "archived_penalty"
  | "stale_penalty";

export interface OverlapClusterMemberView {
  fullName: string;
  /** 0..100; higher means "keep this one". */
  keepScore: number;
  isRecommendedPrimary: boolean;
  reasons: readonly OverlapReason[];
}

export interface OverlapClusterView {
  id: string;
  sharedConcepts: readonly string[];
  /** 0..1 */
  averageSimilarity: number;
  members: readonly OverlapClusterMemberView[];
  recommendedPrimary: string;
}

export interface OverlapClustersPanelProps {
  clusters: readonly OverlapClusterView[];
  locale?: string;
  /** How many clusters are shown before the panel is folded; defaults to 5. */
  maxVisibleClusters?: number;
  onCompareCluster?: (fullNames: string[]) => void;
  onSelectRepo?: (fullName: string) => void;
  onDismissCluster?: (clusterId: string) => void;
  onRemoveRepo?: (fullName: string) => void;
  className?: string;
}

/** At most four shared topics are shown; the rest would only crowd the header. */
const MAX_CONCEPTS = 4;
/** The default fold of the panel. */
const DEFAULT_MAX_VISIBLE = 5;
/** A dash for a figure that is not a number at all. */
const MISSING = "—";

const REASON_ORDER: readonly OverlapReason[] = [
  "active",
  "most_starred",
  "annotated",
  "archived_penalty",
  "stale_penalty",
];

interface PanelCopy {
  title: string;
  subtitle: string;
  empty: string;
  concepts: string;
  similarity: string;
  memberCount: (n: number) => string;
  compare: string;
  dismiss: string;
  recommended: string;
  keepScore: (score: string) => string;
  reason: Record<OverlapReason, string>;
  remove: string;
  showAll: (n: number) => string;
  showLess: string;
  openDetail: string;
}

const COPY: Record<string, PanelCopy> = {
  "zh-TW": {
    title: "同質重疊專案叢集",
    subtitle: "功能相近的星標專案可以只留一個。以下群組由主題、標籤與說明推算。",
    empty: "目前星標庫沒有顯著的同質重疊，每一顆星都有自己的位置。",
    concepts: "共同主題",
    similarity: "平均相似度",
    memberCount: (n) => `${n} 個專案`,
    compare: "並排比較",
    dismiss: "忽略此群組",
    recommended: "主力推薦",
    keepScore: (score) => `保留分 ${score}`,
    reason: {
      active: "活躍",
      most_starred: "最多星標",
      annotated: "有筆記",
      archived_penalty: "已封存",
      stale_penalty: "停更",
    },
    remove: "移出精簡",
    showAll: (n) => `展開全部（另有 ${n} 組）`,
    showLess: "收合",
    openDetail: "開啟詳情",
  },
  "zh-CN": {
    title: "同质重叠项目簇",
    subtitle: "功能相近的星标项目可以只留一个。以下分组由主题、标签与说明推算。",
    empty: "目前星标库没有明显的同质重叠，每一颗星都有自己的位置。",
    concepts: "共同主题",
    similarity: "平均相似度",
    memberCount: (n) => `${n} 个项目`,
    compare: "并排比较",
    dismiss: "忽略此分组",
    recommended: "主力推荐",
    keepScore: (score) => `保留分 ${score}`,
    reason: {
      active: "活跃",
      most_starred: "最多星标",
      annotated: "有笔记",
      archived_penalty: "已归档",
      stale_penalty: "停更",
    },
    remove: "移出精简",
    showAll: (n) => `展开全部（另有 ${n} 组）`,
    showLess: "收起",
    openDetail: "打开详情",
  },
  en: {
    title: "Overlapping project clusters",
    subtitle:
      "Starred projects that do nearly the same job may only need one of them. These groups come from topics, tags and descriptions.",
    empty: "No significant overlap in your library right now. Every star still has its own place.",
    concepts: "Shared themes",
    similarity: "Average similarity",
    memberCount: (n) => `${n} ${n === 1 ? "project" : "projects"}`,
    compare: "Compare",
    dismiss: "Dismiss group",
    recommended: "Recommended",
    keepScore: (score) => `Keep score ${score}`,
    reason: {
      active: "Active",
      most_starred: "Most starred",
      annotated: "Has a note",
      archived_penalty: "Archived",
      stale_penalty: "Stale",
    },
    remove: "Slim down",
    showAll: (n) => `Show all (${n} more)`,
    showLess: "Show fewer",
    openDetail: "Open details",
  },
  ja: {
    title: "重複したプロジェクト群",
    subtitle:
      "似た機能を持つスターは一つで足ります。これらの群はトピック・タグ・説明から推測しています。",
    empty: "今は目立った重複はありません。どのスターにも、居場所があります。",
    concepts: "共通テーマ",
    similarity: "平均類似度",
    memberCount: (n) => `${n} 件`,
    compare: "並べて比較",
    dismiss: "この群を無視",
    recommended: "推奨",
    keepScore: (score) => `保持スコア ${score}`,
    reason: {
      active: "活発",
      most_starred: "最多スター",
      annotated: "メモあり",
      archived_penalty: "アーカイブ済み",
      stale_penalty: "更新停止",
    },
    remove: "整理から外す",
    showAll: (n) => `すべて表示（ほか ${n} 群）`,
    showLess: "折りたたむ",
    openDetail: "詳細を開く",
  },
  ko: {
    title: "중복 프로젝트 묶음",
    subtitle:
      "기능이 비슷한 스타는 하나만 남겨도 충분합니다. 이 묶음은 토픽·태그·설명으로 추정했습니다.",
    empty: "지금은 뚜렷한 중복이 없습니다. 모든 스타에 제자리가 있습니다.",
    concepts: "공통 주제",
    similarity: "평균 유사도",
    memberCount: (n) => `프로젝트 ${n}개`,
    compare: "나란히 비교",
    dismiss: "이 묶음 무시",
    recommended: "추천 유지",
    keepScore: (score) => `유지 점수 ${score}`,
    reason: {
      active: "활발함",
      most_starred: "최다 스타",
      annotated: "메모 있음",
      archived_penalty: "보관됨",
      stale_penalty: "업데이트 중단",
    },
    remove: "정리에서 제외",
    showAll: (n) => `모두 보기 (묶음 ${n}개 더 있음)`,
    showLess: "접기",
    openDetail: "상세 열기",
  },
};

/** 0..1 as a whole percentage, clamped. Anything that is not a number shows a dash. */
export function formatSimilarity(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  const clamped = Math.min(1, Math.max(0, value));
  return `${Math.round(clamped * 100)}%`;
}

/** 0..100 as a whole number, clamped. Anything that is not a number shows a dash. */
export function formatKeepScore(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(Math.min(100, Math.max(0, value))));
}

/** The copy for a locale, with English as the fallback for anything unknown. */
export function panelCopy(locale?: string): PanelCopy {
  return (locale && COPY[locale]) || COPY.en;
}

function reasonBadges(reasons: readonly OverlapReason[]) {
  const seen: OverlapReason[] = [];
  for (const reason of REASON_ORDER) {
    if (Array.isArray(reasons) && reasons.includes(reason) && !seen.includes(reason)) {
      seen.push(reason);
    }
  }
  return seen;
}

function OverlapClustersPanelInner({
  clusters,
  locale = "en",
  maxVisibleClusters = DEFAULT_MAX_VISIBLE,
  onCompareCluster,
  onSelectRepo,
  onDismissCluster,
  onRemoveRepo,
  className = "",
}: OverlapClustersPanelProps) {
  const copy = panelCopy(locale);
  const [expanded, setExpanded] = useState(false);

  const all = Array.isArray(clusters) ? clusters : [];
  const limit =
    typeof maxVisibleClusters === "number" &&
    Number.isFinite(maxVisibleClusters) &&
    maxVisibleClusters > 0
      ? Math.floor(maxVisibleClusters)
      : DEFAULT_MAX_VISIBLE;
  const visible = expanded ? all : all.slice(0, limit);
  const hidden = all.length - visible.length;

  return (
    <section
      className={`@container min-w-0 ${className}`}
      aria-label={copy.title}
      data-testid="overlap-clusters-panel"
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>
        </div>
      </div>

      {all.length === 0 ? (
        <p
          className="card-surface m-0 px-6 py-8 text-center text-[13px]"
          style={{ color: "var(--ink-muted)" }}
          data-testid="overlap-clusters-empty"
        >
          {copy.empty}
        </p>
      ) : (
        <div className="flex flex-col gap-3" data-testid="overlap-clusters-list">
          {visible.map((cluster) => {
            const members = (
              Array.isArray(cluster?.members) ? cluster.members : []
            ) as readonly OverlapClusterMemberView[];
            const names = members.map((member) => member.fullName);
            const concepts = (
              (Array.isArray(cluster?.sharedConcepts) ? cluster.sharedConcepts : []) as readonly string[]
            ).slice(0, MAX_CONCEPTS);
            return (
              <article
                key={cluster.id}
                className="card-surface min-w-0 px-4 py-4 sm:px-5"
                data-testid="overlap-cluster"
                data-cluster-id={cluster.id}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <ul
                    className="m-0 flex min-w-0 flex-1 flex-wrap list-none gap-1.5 p-0"
                    aria-label={copy.concepts}
                  >
                    {concepts.map((concept: string) => (
                      <li key={concept}>
                        <span
                          className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
                          style={{
                            background: "var(--starlight-soft)",
                            color: "var(--starlight-ink)",
                            boxShadow: "inset 0 0 0 1px var(--starlight-line)",
                          }}
                          data-testid="overlap-concept"
                          title={concept}
                        >
                          {concept}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <span
                    className="tabular shrink-0 text-[12px]"
                    style={{ color: "var(--ink-secondary)" }}
                    data-testid="overlap-similarity"
                    title={copy.similarity}
                  >
                    {copy.similarity} {formatSimilarity(cluster.averageSimilarity)}
                  </span>
                  <span
                    className="tabular shrink-0 text-[12px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="overlap-member-count"
                  >
                    {copy.memberCount(members.length)}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-label={`${copy.compare}: ${names.join(", ")}`}
                    onClick={() => onCompareCluster?.(names)}
                    className="btn-secondary"
                    style={{ padding: "6px 11px" }}
                    data-testid="overlap-compare"
                  >
                    {copy.compare}
                  </button>
                  {onDismissCluster ? (
                    <button
                      type="button"
                      aria-label={`${copy.dismiss}: ${names.join(", ")}`}
                      onClick={() => onDismissCluster(cluster.id)}
                      className="btn-ghost"
                      style={{ padding: "6px 10px" }}
                      data-testid="overlap-dismiss"
                    >
                      {copy.dismiss}
                    </button>
                  ) : null}
                </div>

                <ul className="m-0 mt-3 list-none p-0" aria-label={copy.title}>
                  {members.map((member: OverlapClusterMemberView) => {
                    const badges = reasonBadges(member.reasons ?? []);
                    const name = (
                      <span className="block truncate font-mono-code text-[13px]">
                        {member.fullName}
                      </span>
                    );
                    return (
                      <li
                        key={member.fullName}
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                        data-testid="overlap-member"
                        data-repo={member.fullName}
                      >
                        {onSelectRepo ? (
                          <button
                            type="button"
                            aria-label={`${member.fullName} · ${copy.openDetail}`}
                            title={member.fullName}
                            onClick={() => onSelectRepo(member.fullName)}
                            className="min-w-0 max-w-full cursor-pointer border-0 bg-transparent p-0 text-left hover:underline"
                            data-testid="overlap-repo"
                          >
                            {name}
                          </button>
                        ) : (
                          <span
                            className="min-w-0 max-w-full"
                            data-testid="overlap-repo"
                            title={member.fullName}
                          >
                            {name}
                          </span>
                        )}

                        {member.isRecommendedPrimary ? (
                          <span
                            className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px] font-medium"
                            style={{
                              background: "var(--starlight-soft)",
                              color: "var(--starlight-ink)",
                              boxShadow: "inset 0 0 0 1px var(--starlight-line)",
                            }}
                            data-testid="overlap-recommended"
                          >
                            {copy.recommended}
                          </span>
                        ) : null}

                        <span
                          className="tabular shrink-0 text-[12px]"
                          style={{ color: "var(--ink-secondary)" }}
                          data-testid="overlap-keep-score"
                        >
                          {copy.keepScore(formatKeepScore(member.keepScore))}
                        </span>

                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {badges.map((reason: OverlapReason) => (
                            <span
                              key={reason}
                              className="inline-block shrink-0 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                              style={{
                                background: "var(--surface-active)",
                                color: "var(--ink-secondary)",
                                boxShadow: "inset 0 0 0 1px var(--border)",
                              }}
                              data-testid="overlap-reason"
                              data-reason={reason}
                            >
                              {copy.reason[reason]}
                            </span>
                          ))}
                        </span>

                        {onRemoveRepo && !member.isRecommendedPrimary ? (
                          <button
                            type="button"
                            aria-label={`${copy.remove}: ${member.fullName}`}
                            onClick={() => onRemoveRepo(member.fullName)}
                            className="btn-ghost ml-auto shrink-0"
                            style={{ padding: "5px 9px", color: "var(--status-danger)" }}
                            data-testid="overlap-remove"
                          >
                            {copy.remove}
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </article>
            );
          })}

          {hidden > 0 ? (
            <div className="text-center">
              <button
                type="button"
                aria-label={copy.showAll(hidden)}
                aria-expanded={false}
                onClick={() => setExpanded(true)}
                className="btn-secondary"
                style={{ padding: "6px 12px" }}
                data-testid="overlap-expand"
              >
                {copy.showAll(hidden)}
              </button>
            </div>
          ) : expanded ? (
            <div className="text-center">
              <button
                type="button"
                aria-label={copy.showLess}
                aria-expanded={true}
                onClick={() => setExpanded(false)}
                className="btn-ghost"
                style={{ padding: "6px 10px" }}
                data-testid="overlap-collapse"
              >
                {copy.showLess}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

/**
 * Groups of starred projects that do nearly the same job, with the one to keep marked.
 *
 * The panel is a pure view: it holds no engine state and asks the host for every action.
 */
export const OverlapClustersPanel = memo(OverlapClustersPanelInner);
