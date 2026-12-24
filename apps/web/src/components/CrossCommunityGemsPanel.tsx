import { memo, useMemo, useState } from "react";

/**
 * CrossCommunityGemsPanel — the radar for projects that independent curators in
 * different technical communities happen to star at the same time.
 *
 * The panel is a pure view. It declares its own copy of the shapes the engine
 * (`coStarredDiscovery.ts`) produces and never imports it; the host passes the
 * report in and decides what every action means.
 *
 * Everything the panel shows is defensive: a broken number shows a dash, a
 * project name that is not a plain `owner/repo` never becomes a control, a
 * login that is not a plain GitHub handle is shown as text and never becomes a
 * button, and an unknown locale falls back to English.
 */

/* ============================================================================
 * Types (mirrors of the engine shapes, kept local on purpose)
 * ========================================================================== */

export type ConvergenceSignalTier =
  | "cross_community_breakout"
  | "early_consensus"
  | "rising_pick";

export interface ConvergenceGemView {
  fullName: string;
  stars: number;
  language: string | null;
  topics: readonly string[];
  curators: readonly string[];
  distinctClusters: readonly string[];
  convictionScore: number;
  tier: ConvergenceSignalTier;
  tierLabel?: string;
  reasonText: string;
  latestStarredAt: string | null;
}

export interface CoStarredDiscoveryReportView {
  evaluatedAt: string;
  totalEventsScanned: number;
  uniqueReposEvaluated: number;
  gems: readonly ConvergenceGemView[];
  crossCommunityCount: number;
  summaryText?: string;
}

export interface CrossCommunityGemsPanelProps {
  report: CoStarredDiscoveryReportView;
  locale?: string;
  onInspectRepo?: (fullName: string) => void;
  onSelectCurator?: (login: string) => void;
  onAddToQueue?: (fullName: string) => void;
}

/* ============================================================================
 * Copy
 * ========================================================================== */

/** The tiers, in the order the filter capsules show them. */
export const CONVERGENCE_TIER_ORDER: readonly ConvergenceSignalTier[] = [
  "cross_community_breakout",
  "early_consensus",
  "rising_pick",
];

/** The filter capsules: every tier plus the "all" bucket. */
export type ConvergenceTierFilter = "all" | ConvergenceSignalTier;

export const CONVERGENCE_TIER_FILTER_ORDER: readonly ConvergenceTierFilter[] = [
  "all",
  ...CONVERGENCE_TIER_ORDER,
];

export interface CrossCommunityGemsCopy {
  title: string;
  subtitle: string;
  overviewTitle: string;
  crossCommunityLabel: string;
  totalGemsLabel: string;
  scannedEventsLabel: string;
  uniqueReposLabel: string;
  summaryLabel: string;
  filterLabel: string;
  filterAll: string;
  crossOnlyLabel: string;
  crossOnlyHint: string;
  tier: Record<ConvergenceSignalTier, string>;
  tierUnknown: string;
  starsLabel: string;
  languageLabel: string;
  convictionLabel: string;
  communitiesLabel: string;
  curatorsLabel: string;
  topicsLabel: string;
  reasonLabel: string;
  lastStarredLabel: string;
  viewRepo: string;
  selectCurator: string;
  addToQueue: string;
  listLabel: string;
  emptyTitle: string;
  emptyBody: string;
  noMatchTitle: string;
  noMatchBody: string;
  unknown: string;
}

export const CROSS_COMMUNITY_GEMS_COPY: Record<string, CrossCommunityGemsCopy> = {
  "zh-TW": {
    title: "跨社群共振黑馬",
    subtitle: "不同技術社群的獨立伯樂，不約而同星標的早期專案。",
    overviewTitle: "共振訊號總覽",
    crossCommunityLabel: "跨社群共振專案",
    totalGemsLabel: "入選黑馬",
    scannedEventsLabel: "掃描星標事件",
    uniqueReposLabel: "評估獨立專案",
    summaryLabel: "摘要",
    filterLabel: "依訊號等級篩選",
    filterAll: "全部等級",
    crossOnlyLabel: "僅看跨社群",
    crossOnlyHint: "僅看跨社群（2 個以上社群）",
    tier: {
      cross_community_breakout: "跨社群突圍",
      early_consensus: "早期共識",
      rising_pick: "上升黑馬",
    },
    tierUnknown: "未知等級",
    starsLabel: "星數",
    languageLabel: "主要語言",
    convictionLabel: "突圍信心",
    communitiesLabel: "社群",
    curatorsLabel: "策展人",
    topicsLabel: "主題",
    reasonLabel: "理由",
    lastStarredLabel: "最近星標",
    viewRepo: "檢視專案",
    selectCurator: "檢視策展人",
    addToQueue: "加入研讀清單",
    listLabel: "跨社群黑馬清單",
    emptyTitle: "還沒有黑馬訊號",
    emptyBody: "先追蹤幾位分屬不同社群的開發者。當他們不約而同星標同一個專案，這裡就會冒出跨社群共振。",
    noMatchTitle: "這個等級目前沒有黑馬",
    noMatchBody: "換一個等級，或關掉「僅看跨社群」，就能看到更多候選專案。",
    unknown: "未知",
  },
  "zh-CN": {
    title: "跨社群共振黑马",
    subtitle: "不同技术社群的独立伯乐，不约而同加星的早期项目。",
    overviewTitle: "共振信号总览",
    crossCommunityLabel: "跨社群共振项目",
    totalGemsLabel: "入选黑马",
    scannedEventsLabel: "扫描加星事件",
    uniqueReposLabel: "评估独立项目",
    summaryLabel: "摘要",
    filterLabel: "按信号等级筛选",
    filterAll: "全部等级",
    crossOnlyLabel: "仅看跨社群",
    crossOnlyHint: "仅看跨社群（2 个以上社群）",
    tier: {
      cross_community_breakout: "跨社群突围",
      early_consensus: "早期共识",
      rising_pick: "上升黑马",
    },
    tierUnknown: "未知等级",
    starsLabel: "星数",
    languageLabel: "主要语言",
    convictionLabel: "突围信心",
    communitiesLabel: "社群",
    curatorsLabel: "策展人",
    topicsLabel: "主题",
    reasonLabel: "理由",
    lastStarredLabel: "最近加星",
    viewRepo: "查看项目",
    selectCurator: "查看策展人",
    addToQueue: "加入研读清单",
    listLabel: "跨社群黑马清单",
    emptyTitle: "还没有黑马信号",
    emptyBody: "先关注几位分属不同社群的开发者。当他们不约而同加星同一个项目，这里就会出现跨社群共振。",
    noMatchTitle: "这个等级目前没有黑马",
    noMatchBody: "换一个等级，或关掉「仅看跨社群」，就能看到更多候选项目。",
    unknown: "未知",
  },
  en: {
    title: "Cross-community gems",
    subtitle: "Early projects that independent curators in different communities happen to star at the same time.",
    overviewTitle: "Convergence overview",
    crossCommunityLabel: "Cross-community finds",
    totalGemsLabel: "Gems selected",
    scannedEventsLabel: "Star events scanned",
    uniqueReposLabel: "Unique projects evaluated",
    summaryLabel: "Summary",
    filterLabel: "Filter by signal tier",
    filterAll: "All tiers",
    crossOnlyLabel: "Cross-community only",
    crossOnlyHint: "Cross-community only (2 or more communities)",
    tier: {
      cross_community_breakout: "Cross-community breakout",
      early_consensus: "Early consensus",
      rising_pick: "Rising pick",
    },
    tierUnknown: "Unknown tier",
    starsLabel: "Stars",
    languageLabel: "Main language",
    convictionLabel: "Conviction",
    communitiesLabel: "Communities",
    curatorsLabel: "Curators",
    topicsLabel: "Topics",
    reasonLabel: "Why it stands out",
    lastStarredLabel: "Latest star",
    viewRepo: "View project",
    selectCurator: "View curator",
    addToQueue: "Add to queue",
    listLabel: "Cross-community gem list",
    emptyTitle: "No gem signals yet",
    emptyBody: "Follow a few developers from different communities. When they happen to star the same project, the convergence shows up here.",
    noMatchTitle: "No gems in this tier",
    noMatchBody: "Try another tier, or turn off cross-community only, to see more candidates.",
    unknown: "Unknown",
  },
  ja: {
    title: "コミュニティ横断のスター候補",
    subtitle: "異なる技術コミュニティの独立したキュレーターが、偶然同じ時期にスターした初期プロジェクト。",
    overviewTitle: "共鳴シグナル概要",
    crossCommunityLabel: "横断的に共鳴したプロジェクト",
    totalGemsLabel: "採用された候補",
    scannedEventsLabel: "スキャンしたスターイベント",
    uniqueReposLabel: "評価した固有プロジェクト",
    summaryLabel: "概要",
    filterLabel: "信号グレードで絞り込む",
    filterAll: "すべてのグレード",
    crossOnlyLabel: "横断のみ",
    crossOnlyHint: "横断のみ（2 コミュニティ以上）",
    tier: {
      cross_community_breakout: "横断ブレイクアウト",
      early_consensus: "初期コンセンサス",
      rising_pick: "上昇中の候補",
    },
    tierUnknown: "不明なグレード",
    starsLabel: "スター",
    languageLabel: "主な言語",
    convictionLabel: "確信度",
    communitiesLabel: "コミュニティ",
    curatorsLabel: "キュレーター",
    topicsLabel: "テーマ",
    reasonLabel: "注目理由",
    lastStarredLabel: "最新のスター",
    viewRepo: "プロジェクトを見る",
    selectCurator: "キュレーターを見る",
    addToQueue: "読書キューに追加",
    listLabel: "コミュニティ横断の候補リスト",
    emptyTitle: "まだシグナルがありません",
    emptyBody: "異なるコミュニティの開発者を数人フォローしましょう。偶然同じプロジェクトをスターすると、ここに共鳴が現れます。",
    noMatchTitle: "このグレードに候補はありません",
    noMatchBody: "別のグレードを選ぶか、「横断のみ」を解除すると、さらに候補を見られます。",
    unknown: "不明",
  },
  ko: {
    title: "커뮤니티를 넘나드는 스타 후보",
    subtitle: "서로 다른 기술 커뮤니티의 독립적인 발견자들이 우연히 함께 스타한 초기 프로젝트.",
    overviewTitle: "공명 신호 요약",
    crossCommunityLabel: "횡단 공명 프로젝트",
    totalGemsLabel: "선정된 후보",
    scannedEventsLabel: "스캔한 스타 이벤트",
    uniqueReposLabel: "평가한 고유 프로젝트",
    summaryLabel: "요약",
    filterLabel: "신호 등급으로 거르기",
    filterAll: "모든 등급",
    crossOnlyLabel: "횡단만 보기",
    crossOnlyHint: "횡단만 보기 (2개 이상 커뮤니티)",
    tier: {
      cross_community_breakout: "횡단 돌파",
      early_consensus: "초기 합의",
      rising_pick: "상승 후보",
    },
    tierUnknown: "알 수 없는 등급",
    starsLabel: "스타",
    languageLabel: "주요 언어",
    convictionLabel: "확신도",
    communitiesLabel: "커뮤니티",
    curatorsLabel: "큐레이터",
    topicsLabel: "주제",
    reasonLabel: "주목 이유",
    lastStarredLabel: "최근 스타",
    viewRepo: "프로젝트 보기",
    selectCurator: "큐레이터 보기",
    addToQueue: "독서 큐에 추가",
    listLabel: "횡단 후보 목록",
    emptyTitle: "아직 후보 신호가 없습니다",
    emptyBody: "서로 다른 커뮤니티의 개발자를 몇 명 팔로우해 보세요. 우연히 같은 프로젝트를 스타하면 여기서 공명이 나타납니다.",
    noMatchTitle: "이 등급에는 후보가 없습니다",
    noMatchBody: "다른 등급을 고르거나 '횡단만 보기'를 끄면 더 많은 후보를 볼 수 있습니다.",
    unknown: "알 수 없음",
  },
};

/** A dash for a figure that is not a number at all. */
const MISSING = "\u2014";

/** The copy for a locale, with English as the fallback for anything unknown. */
export function crossCommunityGemsCopy(locale?: string): CrossCommunityGemsCopy {
  return (locale && CROSS_COMMUNITY_GEMS_COPY[locale]) || CROSS_COMMUNITY_GEMS_COPY.en;
}

/* ============================================================================
 * Numbers
 * ========================================================================== */

/** 0..100 as a whole number, clamped. Anything that is not a number shows a dash. */
export function formatScore(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(Math.min(100, Math.max(0, value))));
}

/** The same clamp, but for the number a progress bar reports. */
export function clampScore(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** A plain count, clamped to whole numbers. Anything that is not a number shows a dash. */
export function formatCount(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(value));
}

/**
 * A star count. A broken number shows a dash, and a negative count is a
 * mistake that must never reach the screen as `-3`.
 */
export function formatStars(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(Math.max(0, value)));
}

/** An ISO timestamp as a plain day, or a dash when it cannot be read. */
export function formatDate(value: string | null | undefined): string {
  if (typeof value !== "string" || value.trim().length === 0) return MISSING;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return MISSING;
  return new Date(parsed).toISOString().slice(0, 10);
}

/* ============================================================================
 * Names
 * ========================================================================== */

/** The characters a GitHub owner or repository name may hold. */
const NAME_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

/** A GitHub handle: letters, digits and single hyphens, at most 39 characters. */
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

function isSafeNameSegment(segment: string, maxLength: number): boolean {
  if (segment.length === 0 || segment.length > maxLength) return false;
  if (!NAME_SEGMENT_PATTERN.test(segment)) return false;
  if (segment.startsWith(".") || segment.endsWith(".")) return false;
  return true;
}

/**
 * Whether a project name is a plain `owner/repo` that may become a control.
 * Anything else — a URL, a path, markup, an empty string — is not.
 */
export function isSafeRepoFullName(fullName: unknown): fullName is string {
  if (typeof fullName !== "string") return false;
  if (fullName.length === 0 || fullName.length > 140) return false;
  const parts = fullName.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!isSafeNameSegment(owner, 39)) return false;
  if (!isSafeNameSegment(repo, 100)) return false;
  return true;
}

/** A project name with every character that cannot belong to one removed. */
export function sanitizeRepoFullName(fullName: unknown): string {
  if (typeof fullName !== "string") return "";
  const [owner = "", repo = ""] = fullName.split("/");
  const clean = (value: string) =>
    value
      .replace(/[^A-Za-z0-9._-]/g, "")
      .replace(/^\.+/, "")
      .replace(/\.+$/, "")
      .slice(0, 100);
  const safeOwner = clean(owner).slice(0, 39);
  const safeRepo = clean(repo).slice(0, 100);
  if (!safeOwner || !safeRepo) return "";
  return `${safeOwner}/${safeRepo}`;
}

/** Whether a login is a plain handle that may become a control. */
export function isSafeCuratorLogin(login: unknown): login is string {
  return typeof login === "string" && LOGIN_PATTERN.test(login);
}

/** A login with every character that cannot belong to a handle removed. */
export function sanitizeCuratorLogin(login: unknown): string {
  if (typeof login !== "string") return "";
  return login.replace(/[^A-Za-z0-9-]/g, "").slice(0, 39);
}

/* ============================================================================
 * Gems
 * ========================================================================== */

/** A gem counts as cross-community when two or more communities found it. */
export const CROSS_COMMUNITY_MIN_CLUSTERS = 2;

/** Whether a gem was found by two or more independent communities. */
export function isCrossCommunityGem(gem: ConvergenceGemView): boolean {
  const clusters = Array.isArray(gem?.distinctClusters) ? gem.distinctClusters : [];
  return clusters.length >= CROSS_COMMUNITY_MIN_CLUSTERS;
}

/**
 * The gems the panel is allowed to show: only the ones whose project name is
 * a plain `owner/repo`. A name that is not can never be opened, so it is
 * dropped instead of being shown as a dead control.
 */
export function safeGems(gems: readonly ConvergenceGemView[]): ConvergenceGemView[] {
  if (!Array.isArray(gems)) return [];
  return gems.filter((gem) => isSafeRepoFullName(gem?.fullName));
}

/** The gems left after the tier capsule and the cross-community switch. */
export function filterGems(
  gems: readonly ConvergenceGemView[],
  tier: ConvergenceTierFilter,
  crossOnly: boolean,
): ConvergenceGemView[] {
  return safeGems(gems).filter((gem) => {
    if (tier !== "all" && gem?.tier !== tier) return false;
    if (crossOnly && !isCrossCommunityGem(gem)) return false;
    return true;
  });
}

/** How many gems sit in each tier. */
export function countGemsByTier(
  gems: readonly ConvergenceGemView[],
): Record<ConvergenceTierFilter, number> {
  const counts = {
    all: 0,
    cross_community_breakout: 0,
    early_consensus: 0,
    rising_pick: 0,
  } as Record<ConvergenceTierFilter, number>;
  for (const gem of safeGems(gems)) {
    counts.all += 1;
    const tier = gem?.tier;
    if (tier === "cross_community_breakout" || tier === "early_consensus" || tier === "rising_pick") {
      counts[tier] += 1;
    }
  }
  return counts;
}

/* ============================================================================
 * Component
 * ========================================================================== */

/** The chosen filter is told apart by more than the pressed state. */
const PRESSED_STYLE = {
  background: "var(--surface-active)",
  color: "var(--ink)",
  boxShadow: "inset 0 0 0 1px var(--ink-secondary)",
} as const;

/** The look of a small tag. */
const TAG_STYLE = {
  background: "var(--surface-active)",
  color: "var(--ink-secondary)",
  boxShadow: "inset 0 0 0 1px var(--border)",
} as const;

function CrossCommunityGemsPanelInner({
  report,
  locale = "en",
  onInspectRepo,
  onSelectCurator,
  onAddToQueue,
}: CrossCommunityGemsPanelProps) {
  const copy = crossCommunityGemsCopy(locale);
  const [tier, setTier] = useState<ConvergenceTierFilter>("all");
  const [crossOnly, setCrossOnly] = useState(false);

  const gems = useMemo<readonly ConvergenceGemView[]>(
    () => (Array.isArray(report?.gems) ? report.gems : []),
    [report],
  );

  const counts = useMemo(() => countGemsByTier(gems), [gems]);
  const visibleGems = useMemo(
    () => filterGems(gems, tier, crossOnly),
    [gems, tier, crossOnly],
  );
  const hasGems = safeGems(gems).length > 0;

  const kpis = [
    {
      id: "cross-community",
      label: copy.crossCommunityLabel,
      value: formatCount(report?.crossCommunityCount),
    },
    { id: "gems", label: copy.totalGemsLabel, value: formatCount(gems.length) },
    {
      id: "events",
      label: copy.scannedEventsLabel,
      value: formatCount(report?.totalEventsScanned),
    },
    {
      id: "repos",
      label: copy.uniqueReposLabel,
      value: formatCount(report?.uniqueReposEvaluated),
    },
  ];

  return (
    <section
      className="card-surface @container min-w-0 p-3.5 sm:p-4"
      aria-label={copy.title}
      data-testid="cross-community-gems-panel"
    >
      <header className="min-w-0">
        <h2 className="heading-section m-0">{copy.title}</h2>
        <p className="mt-1 mb-0 text-[12.5px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
          {copy.subtitle}
        </p>
      </header>

      {/* Overview ---------------------------------------------------------- */}
      <div
        className="mt-3 min-w-0 border-0 border-t border-solid border-[var(--divider)] pt-3"
        data-testid="cross-community-gems-overview"
      >
        <h3 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
          {copy.overviewTitle}
        </h3>

        <dl className="mt-2 grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
          {kpis.map((kpi) => (
            <div key={kpi.id} className="min-w-0" data-testid={`kpi-${kpi.id}`}>
              <dt className="m-0 truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                {kpi.label}
              </dt>
              <dd
                className="tabular m-0 text-[15px] font-medium"
                style={{ color: "var(--ink)" }}
                data-testid={`kpi-${kpi.id}-value`}
              >
                {kpi.value}
              </dd>
            </div>
          ))}
        </dl>

        {typeof report?.summaryText === "string" && report.summaryText.length > 0 ? (
          <p
            className="mt-3 mb-0 text-[12px]"
            style={{ color: "var(--ink-secondary)" }}
            data-testid="cross-community-gems-summary"
          >
            <span className="font-medium">{copy.summaryLabel}</span> {report.summaryText}
          </p>
        ) : null}
      </div>

      {/* Filters ----------------------------------------------------------- */}
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={copy.filterLabel}
          className="flex min-w-0 flex-wrap gap-1.5"
          data-testid="cross-community-gems-filters"
        >
          {CONVERGENCE_TIER_FILTER_ORDER.map((id) => {
            const selected = tier === id;
            const label = id === "all" ? copy.filterAll : copy.tier[id];
            const count = counts[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={selected}
                aria-label={`${label} (${count})`}
                onClick={() => setTier(id)}
                className="btn-secondary"
                style={{ padding: "5px 10px", ...(selected ? PRESSED_STYLE : {}) }}
                data-testid={`filter-${id}`}
                data-tier={id}
                data-count={count}
              >
                {`${label} (${count})`}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          aria-pressed={crossOnly}
          aria-label={`${copy.crossOnlyLabel} — ${copy.crossOnlyHint}`}
          onClick={() => setCrossOnly((value) => !value)}
          className="btn-ghost"
          style={{ padding: "5px 10px", ...(crossOnly ? PRESSED_STYLE : {}) }}
          data-testid="cross-community-only-toggle"
        >
          {copy.crossOnlyLabel}
        </button>
      </div>

      {/* Gems -------------------------------------------------------------- */}
      {!hasGems ? (
        <div
          className="min-w-0 px-6 py-8 text-center"
          data-testid="cross-community-gems-empty"
        >
          <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
            {copy.emptyTitle}
          </p>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.emptyBody}
          </p>
        </div>
      ) : visibleGems.length === 0 ? (
        <div
          className="min-w-0 px-6 py-8 text-center"
          data-testid="cross-community-gems-no-match"
        >
          <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
            {copy.noMatchTitle}
          </p>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.noMatchBody}
          </p>
        </div>
      ) : (
        <ul
          className="m-0 mt-3 flex min-w-0 list-none flex-col p-0"
          aria-label={copy.listLabel}
          data-testid="cross-community-gems-list"
        >
          {visibleGems.map((gem, index) => {
            const fullName = gem.fullName;
            const clusters = Array.isArray(gem.distinctClusters) ? gem.distinctClusters : [];
            const curators = Array.isArray(gem.curators) ? gem.curators : [];
            const topics = Array.isArray(gem.topics) ? gem.topics : [];
            const conviction = clampScore(gem.convictionScore);
            const convictionText = formatScore(gem.convictionScore);
            const tierLabel =
              typeof gem.tier === "string" && gem.tier in copy.tier
                ? copy.tier[gem.tier as ConvergenceSignalTier]
                : typeof gem.tierLabel === "string" && gem.tierLabel.length > 0
                  ? gem.tierLabel
                  : copy.tierUnknown;
            const tierKey =
              typeof gem.tier === "string" && gem.tier in copy.tier
                ? (gem.tier as ConvergenceSignalTier)
                : "unknown";
            return (
              <li
                key={`${fullName}-${index}`}
                className="min-w-0 border-0 border-t border-solid border-[var(--divider)] py-3.5 last:pb-0"
                data-testid="cross-community-gem-card"
                data-full-name={fullName}
                data-tier={tierKey}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <button
                    type="button"
                    onClick={() => onInspectRepo?.(fullName)}
                    aria-label={`${copy.viewRepo}: ${fullName}`}
                    className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono-code text-[13px] hover:underline"
                    data-testid="gem-repo"
                  >
                    {fullName}
                  </button>

                  <span
                    className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                    style={{
                      background: "var(--starlight-soft)",
                      color: "var(--starlight-ink)",
                      boxShadow: "inset 0 0 0 1px var(--starlight-line)",
                    }}
                    data-testid="gem-tier"
                    data-tier={tierKey}
                  >
                    {tierLabel}
                  </span>

                  <span
                    className="tabular shrink-0 text-[11.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="gem-stars"
                  >
                    {copy.starsLabel} {formatStars(gem.stars)}
                  </span>

                  <span
                    className="shrink-0 text-[11.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="gem-language"
                  >
                    {copy.languageLabel} {gem.language ?? MISSING}
                  </span>

                  <span
                    className="tabular ml-auto shrink-0 text-[11.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="gem-last-starred"
                  >
                    {copy.lastStarredLabel} {formatDate(gem.latestStarredAt)}
                  </span>
                </div>

                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="shrink-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    {copy.convictionLabel}
                  </span>
                  <div
                    role="progressbar"
                    aria-label={`${copy.convictionLabel}: ${convictionText}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={conviction}
                    aria-valuetext={convictionText}
                    data-testid="gem-conviction-bar"
                    className="h-1.5 min-w-0 max-w-60 flex-1 overflow-hidden rounded-full"
                    style={{ background: "var(--surface-subtle)" }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${conviction}%`, background: "var(--starlight)" }}
                    />
                  </div>
                  <span
                    className="tabular shrink-0 text-[11.5px]"
                    style={{ color: "var(--ink-secondary)" }}
                    data-testid="gem-conviction-value"
                  >
                    {convictionText}
                  </span>
                </div>

                {/* The three kinds of tags share a line where they fit. */}
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
                  {clusters.length > 0 ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {copy.communitiesLabel}
                      </span>
                      {clusters.map((cluster) => (
                        <span
                          key={cluster}
                          className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                          style={TAG_STYLE}
                          data-testid="gem-cluster"
                          title={cluster}
                        >
                          {cluster}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {topics.length > 0 ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {copy.topicsLabel}
                      </span>
                      {topics.map((topic) => (
                        <span
                          key={topic}
                          className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                          style={TAG_STYLE}
                          data-testid="gem-topic"
                          title={topic}
                        >
                          {topic}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {curators.length > 0 ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {copy.curatorsLabel}
                      </span>
                      {curators.map((curator) => {
                        const safe = isSafeCuratorLogin(curator);
                        const display = safe
                          ? `@${curator}`
                          : sanitizeCuratorLogin(curator)
                            ? `@${sanitizeCuratorLogin(curator)}`
                            : MISSING;
                        return safe ? (
                          <button
                            key={curator}
                            type="button"
                            onClick={() => onSelectCurator?.(curator)}
                            aria-label={`${copy.selectCurator}: @${curator}`}
                            className="inline-block max-w-full cursor-pointer truncate rounded-[var(--radius-xs)] border-0 bg-transparent px-1.5 py-0.5 font-mono-code text-[11px] hover:underline"
                            style={TAG_STYLE}
                            data-testid="gem-curator"
                          >
                            {display}
                          </button>
                        ) : (
                          <span
                            key={curator}
                            className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 font-mono-code text-[11px]"
                            style={TAG_STYLE}
                            data-testid="gem-curator"
                            data-unsafe-login="true"
                            title={typeof curator === "string" ? curator : undefined}
                          >
                            {display}
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                <div className="mt-2 flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <p
                    className="m-0 min-w-0 max-w-full text-[12px] break-words"
                    style={{ color: "var(--ink-secondary)" }}
                    data-testid="gem-reason"
                  >
                    <span className="font-medium">{copy.reasonLabel}</span> {gem.reasonText}
                  </p>

                  {onAddToQueue ? (
                    <button
                      type="button"
                      onClick={() => onAddToQueue(fullName)}
                      aria-label={`${copy.addToQueue}: ${fullName}`}
                      className="btn-secondary shrink-0"
                      style={{ padding: "5px 10px" }}
                      data-testid="gem-add-to-queue"
                    >
                      {copy.addToQueue}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Early projects that independent curators in different communities happen to
 * star at the same time.
 *
 * A pure view: it holds no engine state and asks the host for every action.
 */
export const CrossCommunityGemsPanel = memo(CrossCommunityGemsPanelInner);
