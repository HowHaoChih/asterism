import { memo, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

/**
 * CuratorTrustSignalsPanel — the signal-quality leaderboard and the echo-chamber watch.
 *
 * The panel is a pure view. It declares its own copy of the shapes the engine
 * (`curatorTrustSignals.ts`) produces and never imports it; the host passes the report in.
 *
 * Everything the panel shows is defensive: a broken number shows a dash, a login that
 * is not a plain GitHub handle is shown as text and never becomes a link, and an
 * unknown locale falls back to English.
 */

/* ============================================================================
 * Types (mirrors of the engine shapes, kept local on purpose)
 * ========================================================================== */

export type CuratorCadence = "active" | "steady" | "quiet" | "dormant";

export type CuratorSignalArchetype =
  | "pioneer"
  | "specialist"
  | "broadcaster"
  | "quiet"
  | "echo_heavy";

export interface CuratorOverlapPeerView {
  peerLogin: string;
  sharedRepos: number;
  /** 0..1 */
  jaccard: number;
  sampleSharedRepos: readonly string[];
}

export interface CuratorSignalProfileView {
  login: string;
  totalStars: number;
  uniqueDiscoveries: number;
  earlyGemHits: number;
  /** 0..100 */
  originalityScore: number;
  /** 0..100 */
  topicBreadthScore: number;
  cadence: CuratorCadence;
  archetype: CuratorSignalArchetype;
  archetypeLabel?: string;
  topLanguages: readonly string[];
  topTopics: readonly string[];
  overlapPeers: readonly CuratorOverlapPeerView[];
  lastStarredAt: string | null;
}

export interface EchoChamberPairView {
  curatorA: string;
  curatorB: string;
  sharedRepos: number;
  /** 0..1 */
  jaccard: number;
  sampleSharedRepos: readonly string[];
}

export interface ObservatorySignalNetworkReportView {
  curatorCount: number;
  uniqueRepoCount: number;
  /** 0..100 */
  networkDiversityScore: number;
  profiles: readonly CuratorSignalProfileView[];
  echoChamberPairs: readonly EchoChamberPairView[];
  quietCurators: readonly string[];
  summaryText?: string;
}

export interface CuratorTrustSignalsPanelProps {
  report: ObservatorySignalNetworkReportView;
  locale?: string;
  onSelectCurator?: (login: string) => void;
  onInspectEchoPair?: (curatorA: string, curatorB: string) => void;
  className?: string;
}

/* ============================================================================
 * Copy
 * ========================================================================== */

/** The archetypes in the order the filter shows them. */
export const CURATOR_ARCHETYPE_ORDER: readonly CuratorSignalArchetype[] = [
  "pioneer",
  "specialist",
  "broadcaster",
  "quiet",
  "echo_heavy",
];

export type CuratorTypeFilter = "all" | CuratorSignalArchetype;

export const CURATOR_TYPE_FILTER_ORDER: readonly CuratorTypeFilter[] = [
  "all",
  ...CURATOR_ARCHETYPE_ORDER,
];

export type CuratorSortKey = "originality" | "breadth" | "earlyGems";

export const CURATOR_SORT_ORDER: readonly CuratorSortKey[] = [
  "originality",
  "breadth",
  "earlyGems",
];

export interface CuratorTrustSignalsCopy {
  title: string;
  subtitle: string;
  overviewTitle: string;
  diversityLabel: string;
  curatorCountLabel: string;
  uniqueRepoCountLabel: string;
  echoPairCountLabel: string;
  quietCuratorCountLabel: string;
  summaryLabel: string;
  leaderboardTab: string;
  echoTab: string;
  tablistLabel: string;
  filterLabel: string;
  filterAll: string;
  sortLabel: string;
  sortOriginality: string;
  sortBreadth: string;
  sortEarlyGems: string;
  emptyTitle: string;
  emptyBody: string;
  noMatch: string;
  unknown: string;
  archetype: Record<CuratorSignalArchetype, string>;
  cadence: Record<CuratorCadence, string>;
  originalityLabel: string;
  breadthLabel: string;
  earlyGemsLabel: string;
  uniqueDiscoveriesLabel: string;
  totalStarsLabel: string;
  languagesLabel: string;
  topicsLabel: string;
  viewCurator: string;
  comparePair: string;
  overlapLabel: string;
  sharedReposLabel: string;
  sampleReposLabel: string;
  echoHealthyTitle: string;
  echoHealthyBody: string;
}

export const CURATOR_TRUST_SIGNALS_COPY: Record<string, CuratorTrustSignalsCopy> = {
  "zh-TW": {
    title: "策展人訊號品質",
    subtitle: "誰在開墾新地，誰只是在同一個角落迴響。",
    overviewTitle: "追蹤網健康度",
    diversityLabel: "網路多元度",
    curatorCountLabel: "追蹤策展人",
    uniqueRepoCountLabel: "獨立專案",
    echoPairCountLabel: "同溫層配對",
    quietCuratorCountLabel: "安靜策展人",
    summaryLabel: "摘要",
    leaderboardTab: "訊號排行榜",
    echoTab: "同溫層偵測",
    tablistLabel: "策展人訊號檢視",
    filterLabel: "依類型篩選",
    filterAll: "全部類型",
    sortLabel: "排序方式",
    sortOriginality: "原創性分數",
    sortBreadth: "主題廣度",
    sortEarlyGems: "早期發掘數",
    emptyTitle: "還沒有策展人訊號",
    emptyBody: "先追蹤幾位開發者、收藏幾個專案。當有東西可以比較時，他們的訊號品質就會出現在這裡。",
    noMatch: "沒有符合這個類型的策展人，換一個篩選試試。",
    unknown: "未知",
    archetype: {
      pioneer: "開拓先鋒",
      specialist: "深度專家",
      broadcaster: "廣域探索",
      quiet: "訊號沉寂",
      echo_heavy: "同溫層偏重",
    },
    cadence: {
      active: "活躍",
      steady: "穩定",
      quiet: "安靜",
      dormant: "休眠",
    },
    originalityLabel: "原創性",
    breadthLabel: "主題廣度",
    earlyGemsLabel: "早期好物",
    uniqueDiscoveriesLabel: "獨家發現",
    totalStarsLabel: "星標總數",
    languagesLabel: "主要語言",
    topicsLabel: "主要主題",
    viewCurator: "檢視策展人",
    comparePair: "比對兩位",
    overlapLabel: "重疊度",
    sharedReposLabel: "共享專案",
    sampleReposLabel: "代表專案",
    echoHealthyTitle: "追蹤網多元度健康",
    echoHealthyBody: "沒有發現明顯同溫層。你追蹤的策展人各自指向平台的不同角落。",
  },
  "zh-CN": {
    title: "策展人信号质量",
    subtitle: "谁在开垦新地，谁只是在同一个角落回响。",
    overviewTitle: "关注网健康度",
    diversityLabel: "网络多元度",
    curatorCountLabel: "关注策展人",
    uniqueRepoCountLabel: "独立项目",
    echoPairCountLabel: "回音室配对",
    quietCuratorCountLabel: "安静策展人",
    summaryLabel: "摘要",
    leaderboardTab: "信号排行榜",
    echoTab: "回音室检测",
    tablistLabel: "策展人信号视图",
    filterLabel: "按类型筛选",
    filterAll: "全部类型",
    sortLabel: "排序方式",
    sortOriginality: "原创性分数",
    sortBreadth: "主题广度",
    sortEarlyGems: "早期发现数",
    emptyTitle: "还没有策展人信号",
    emptyBody: "先关注几位开发者、收藏几个项目。当有东西可以比较时，他们的信号质量就会出现在这里。",
    noMatch: "没有符合这个类型的策展人，换一个筛选试试。",
    unknown: "未知",
    archetype: {
      pioneer: "开拓先锋",
      specialist: "深度专家",
      broadcaster: "广域探索",
      quiet: "信号沉寂",
      echo_heavy: "回音室偏重",
    },
    cadence: {
      active: "活跃",
      steady: "稳定",
      quiet: "安静",
      dormant: "休眠",
    },
    originalityLabel: "原创性",
    breadthLabel: "主题广度",
    earlyGemsLabel: "早期好物",
    uniqueDiscoveriesLabel: "独家发现",
    totalStarsLabel: "星标总数",
    languagesLabel: "主要语言",
    topicsLabel: "主要主题",
    viewCurator: "查看策展人",
    comparePair: "对比两位",
    overlapLabel: "重叠度",
    sharedReposLabel: "共享项目",
    sampleReposLabel: "代表项目",
    echoHealthyTitle: "关注网多元度健康",
    echoHealthyBody: "没有发现明显的回音室。你关注的策展人各自指向平台的不同角落。",
  },
  en: {
    title: "Curator signal quality",
    subtitle: "Who opens new ground, and who only echoes the same corner.",
    overviewTitle: "Following network health",
    diversityLabel: "Network diversity",
    curatorCountLabel: "Curators followed",
    uniqueRepoCountLabel: "Unique projects",
    echoPairCountLabel: "Echo chamber pairs",
    quietCuratorCountLabel: "Quiet curators",
    summaryLabel: "Summary",
    leaderboardTab: "Signal leaderboard",
    echoTab: "Echo chambers",
    tablistLabel: "Curator signal view",
    filterLabel: "Filter by type",
    filterAll: "All types",
    sortLabel: "Sort by",
    sortOriginality: "Originality",
    sortBreadth: "Topic breadth",
    sortEarlyGems: "Early gems",
    emptyTitle: "No curator signals yet",
    emptyBody: "Follow a few developers and star a few projects. Once there is something to compare, their signal quality shows up here.",
    noMatch: "No curator matches this type. Try another filter.",
    unknown: "Unknown",
    archetype: {
      pioneer: "Pioneer",
      specialist: "Specialist",
      broadcaster: "Broadcaster",
      quiet: "Quiet",
      echo_heavy: "Echo heavy",
    },
    cadence: {
      active: "Active",
      steady: "Steady",
      quiet: "Quiet",
      dormant: "Dormant",
    },
    originalityLabel: "Originality",
    breadthLabel: "Topic breadth",
    earlyGemsLabel: "Early gems",
    uniqueDiscoveriesLabel: "Unique finds",
    totalStarsLabel: "Total stars",
    languagesLabel: "Languages",
    topicsLabel: "Topics",
    viewCurator: "View curator",
    comparePair: "Compare both",
    overlapLabel: "Overlap",
    sharedReposLabel: "Shared projects",
    sampleReposLabel: "Shared projects",
    echoHealthyTitle: "The following network is healthy",
    echoHealthyBody: "No echo chamber found. The curators you follow point at different corners of the platform.",
  },
  ja: {
    title: "キュレーターのシグナル品質",
    subtitle: "誰が新しい土地を開拓し、誰が同じ場所で響いているだけか。",
    overviewTitle: "フォロー網の健康状態",
    diversityLabel: "ネットワークの多様性",
    curatorCountLabel: "フォロー中のキュレーター",
    uniqueRepoCountLabel: "固有プロジェクト",
    echoPairCountLabel: "エコーチェンバー対",
    quietCuratorCountLabel: "静かなキュレーター",
    summaryLabel: "概要",
    leaderboardTab: "シグナルランキング",
    echoTab: "エコーチェンバー",
    tablistLabel: "キュレーターのシグナル表示",
    filterLabel: "タイプで絞り込む",
    filterAll: "すべてのタイプ",
    sortLabel: "並び順",
    sortOriginality: "独自性スコア",
    sortBreadth: "テーマの幅",
    sortEarlyGems: "早期発掘数",
    emptyTitle: "まだシグナルがありません",
    emptyBody: "開発者を数人フォローして、プロジェクトをいくつかスターしましょう。比較できるものが増えると、ここにシグナル品質が現れます。",
    noMatch: "このタイプに一致するキュレーターはいません。別の絞り込みを試してください。",
    unknown: "不明",
    archetype: {
      pioneer: "開拓先駆者",
      specialist: "専門領域の達人",
      broadcaster: "広域の探索者",
      quiet: "静かなシグナル",
      echo_heavy: "エコーチェンバー",
    },
    cadence: {
      active: "活発",
      steady: "安定",
      quiet: "静か",
      dormant: "休眠",
    },
    originalityLabel: "独自性",
    breadthLabel: "テーマの幅",
    earlyGemsLabel: "早期発掘",
    uniqueDiscoveriesLabel: "唯一の発見",
    totalStarsLabel: "スター総数",
    languagesLabel: "主な言語",
    topicsLabel: "主なテーマ",
    viewCurator: "キュレーターを見る",
    comparePair: "二人を比較",
    overlapLabel: "重なり",
    sharedReposLabel: "共有プロジェクト",
    sampleReposLabel: "共有プロジェクト",
    echoHealthyTitle: "フォロー網は健康です",
    echoHealthyBody: "エコーチェンバーは見つかりませんでした。フォロー中のキュレーターはそれぞれ違う場所を指しています。",
  },
  ko: {
    title: "큐레이터 신호 품질",
    subtitle: "누가 새 땅을 일구고, 누가 같은 곳에서 되풀이만 하는지.",
    overviewTitle: "팔로우 네트워크 건강도",
    diversityLabel: "네트워크 다양성",
    curatorCountLabel: "팔로우한 큐레이터",
    uniqueRepoCountLabel: "고유 프로젝트",
    echoPairCountLabel: "에코 챔버 쌍",
    quietCuratorCountLabel: "조용한 큐레이터",
    summaryLabel: "요약",
    leaderboardTab: "신호 랭킹",
    echoTab: "에코 챔버",
    tablistLabel: "큐레이터 신호 보기",
    filterLabel: "유형으로 거르기",
    filterAll: "모든 유형",
    sortLabel: "정렬 기준",
    sortOriginality: "독창성 점수",
    sortBreadth: "주제 폭",
    sortEarlyGems: "초기 발견 수",
    emptyTitle: "아직 큐레이터 신호가 없습니다",
    emptyBody: "개발자 몇 명을 팔로우하고 프로젝트를 몇 개 스타해 보세요. 비교할 것이 생기면 신호 품질이 여기에 나타납니다.",
    noMatch: "이 유형에 해당하는 큐레이터가 없습니다. 다른 조건으로 시도해 보세요.",
    unknown: "알 수 없음",
    archetype: {
      pioneer: "선도 탐구자",
      specialist: "전문 분야 전문가",
      broadcaster: "광범위 탐색자",
      quiet: "조용한 신호",
      echo_heavy: "에코 편향",
    },
    cadence: {
      active: "활발함",
      steady: "안정적",
      quiet: "조용함",
      dormant: "휴면",
    },
    originalityLabel: "독창성",
    breadthLabel: "주제 폭",
    earlyGemsLabel: "초기 발견",
    uniqueDiscoveriesLabel: "독점 발견",
    totalStarsLabel: "전체 스타",
    languagesLabel: "주요 언어",
    topicsLabel: "주요 주제",
    viewCurator: "큐레이터 보기",
    comparePair: "두 명 비교",
    overlapLabel: "중복도",
    sharedReposLabel: "공유 프로젝트",
    sampleReposLabel: "공유 프로젝트",
    echoHealthyTitle: "팔로우 네트워크는 건강합니다",
    echoHealthyBody: "뚜렷한 에코 챔버를 찾지 못했습니다. 팔로우한 큐레이터들이 서로 다른 곳을 가리키고 있습니다.",
  },
};

/** A dash for a figure that is not a number at all. */
const MISSING = "\u2014";

/** The copy for a locale, with English as the fallback for anything unknown. */
export function curatorTrustSignalsCopy(locale?: string): CuratorTrustSignalsCopy {
  return (locale && CURATOR_TRUST_SIGNALS_COPY[locale]) || CURATOR_TRUST_SIGNALS_COPY.en;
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

/** 0..1 as a whole percentage, clamped. Anything that is not a number shows a dash. */
export function formatOverlap(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
}

/* ============================================================================
 * Logins
 * ========================================================================== */

/** A GitHub handle: letters, digits and single hyphens, at most 39 characters. */
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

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
 * Sorting
 * ========================================================================== */

function metricOf(profile: CuratorSignalProfileView, key: CuratorSortKey): number {
  const raw =
    key === "originality"
      ? profile?.originalityScore
      : key === "breadth"
        ? profile?.topicBreadthScore
        : profile?.earlyGemHits;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : Number.NEGATIVE_INFINITY;
}

/** Highest first; the login breaks a tie so the order never jumps around. */
export function compareCuratorProfiles(
  a: CuratorSignalProfileView,
  b: CuratorSignalProfileView,
  key: CuratorSortKey,
): number {
  const left = metricOf(a, key);
  const right = metricOf(b, key);
  if (left !== right) return right > left ? 1 : -1;
  const aLogin = typeof a?.login === "string" ? a.login : "";
  const bLogin = typeof b?.login === "string" ? b.login : "";
  return aLogin.localeCompare(bLogin);
}

/* ============================================================================
 * Component
 * ========================================================================== */

type PanelTab = "leaderboard" | "echo";

const TAB_ORDER: readonly PanelTab[] = ["leaderboard", "echo"];

/** The chosen filter and sort order, told apart by more than the pressed state. */
const PRESSED_STYLE = {
  background: "var(--surface-active)",
  color: "var(--ink)",
  boxShadow: "inset 0 0 0 1px var(--ink-secondary)",
} as const;

/** At most five shared repositories are named per pair. */
const MAX_SAMPLE_REPOS = 5;

function CuratorTrustSignalsPanelInner({
  report,
  locale = "en",
  onSelectCurator,
  onInspectEchoPair,
  className = "",
}: CuratorTrustSignalsPanelProps) {
  const copy = curatorTrustSignalsCopy(locale);
  const [tab, setTab] = useState<PanelTab>("leaderboard");
  const [filter, setFilter] = useState<CuratorTypeFilter>("all");
  const [sort, setSort] = useState<CuratorSortKey>("originality");
  const tablistRef = useRef<HTMLDivElement>(null);
  const rawId = useId();
  const baseId = rawId.replace(/[^A-Za-z0-9_-]/g, "");

  const profiles = useMemo<readonly CuratorSignalProfileView[]>(
    () => (Array.isArray(report?.profiles) ? report.profiles : []),
    [report],
  );
  const pairs = useMemo<readonly EchoChamberPairView[]>(
    () => (Array.isArray(report?.echoChamberPairs) ? report.echoChamberPairs : []),
    [report],
  );
  const quietCurators = useMemo<readonly string[]>(
    () => (Array.isArray(report?.quietCurators) ? report.quietCurators : []),
    [report],
  );

  const visibleProfiles = useMemo(() => {
    const filtered =
      filter === "all" ? profiles : profiles.filter((p) => p?.archetype === filter);
    return [...filtered].sort((a, b) => compareCuratorProfiles(a, b, sort));
  }, [profiles, filter, sort]);

  const diversity = clampScore(report?.networkDiversityScore);
  const diversityText = formatScore(report?.networkDiversityScore);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = TAB_ORDER.length - 1;
    let next: number;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const buttons = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
    if (TAB_ORDER[next] !== tab) setTab(TAB_ORDER[next]);
  };

  const kpis = [
    { id: "curators", label: copy.curatorCountLabel, value: formatCount(report?.curatorCount) },
    { id: "repos", label: copy.uniqueRepoCountLabel, value: formatCount(report?.uniqueRepoCount) },
    { id: "echo", label: copy.echoPairCountLabel, value: formatCount(pairs.length) },
    { id: "quiet", label: copy.quietCuratorCountLabel, value: formatCount(quietCurators.length) },
  ];

  return (
    <section
      className={`@container min-w-0 ${className}`}
      aria-label={copy.title}
      data-testid="curator-trust-signals-panel"
    >
      <div className="mb-3 flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>
        </div>
      </div>

      {/* Overview ---------------------------------------------------------- */}
      <div
        className="card-surface min-w-0 px-4 py-4 sm:px-5"
        data-testid="curator-trust-signals-overview"
      >
        <h3 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
          {copy.overviewTitle}
        </h3>

        <div className="mt-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
            {copy.diversityLabel}
          </span>
          <span
            className="tabular text-[13px] font-medium"
            style={{ color: "var(--ink)" }}
            data-testid="network-diversity-value"
          >
            {diversityText}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={`${copy.diversityLabel}: ${diversityText}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={diversity}
          aria-valuetext={diversityText}
          data-testid="network-diversity-bar"
          className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full"
          style={{ background: "var(--surface-subtle)" }}
        >
          <div
            className="h-full rounded-full"
            style={{ width: `${diversity}%`, background: "var(--status-ok)" }}
          />
        </div>

        <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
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
            data-testid="curator-trust-signals-summary"
          >
            <span className="font-medium">{copy.summaryLabel}</span> {report.summaryText}
          </p>
        ) : null}
      </div>

      {/* Tabs -------------------------------------------------------------- */}
      <div
        ref={tablistRef}
        role="tablist"
        aria-label={copy.tablistLabel}
        className="mt-4 flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-b"
        style={{ borderColor: "var(--divider)" }}
        data-testid="curator-trust-signals-tablist"
      >
        {TAB_ORDER.map((id, index) => {
          const active = id === tab;
          const label = id === "leaderboard" ? copy.leaderboardTab : copy.echoTab;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`${baseId}-tab-${id}`}
              aria-selected={active}
              aria-controls={`${baseId}-panel-${id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              className="tab-underline"
              data-testid={`tab-${id}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Leaderboard ------------------------------------------------------- */}
      <div
        role="tabpanel"
        id={`${baseId}-panel-leaderboard`}
        aria-labelledby={`${baseId}-tab-leaderboard`}
        tabIndex={0}
        className="mt-3 min-w-0 focus:outline-none"
        data-testid="curator-trust-signals-panel-leaderboard"
        hidden={tab !== "leaderboard"}
      >
        {profiles.length === 0 ? (
          <div
            className="card-surface min-w-0 px-6 py-8 text-center"
            data-testid="curator-trust-signals-empty"
          >
            <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
              {copy.emptyTitle}
            </p>
            <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              {copy.emptyBody}
            </p>
          </div>
        ) : (
          <>
            <div
              role="group"
              aria-label={copy.filterLabel}
              className="flex min-w-0 flex-wrap gap-1.5"
              data-testid="curator-type-filters"
            >
              {CURATOR_TYPE_FILTER_ORDER.map((id) => {
                const selected = filter === id;
                const label =
                  id === "all"
                    ? copy.filterAll
                    : copy.archetype[id as CuratorSignalArchetype] ?? copy.unknown;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setFilter(id)}
                    className="btn-secondary"
                    style={{ padding: "5px 10px", ...(selected ? PRESSED_STYLE : {}) }}
                    data-testid={`filter-${id}`}
                    data-archetype={id}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label={copy.sortLabel}
              className="mt-2 flex min-w-0 flex-wrap gap-1.5"
              data-testid="curator-sort-controls"
            >
              {CURATOR_SORT_ORDER.map((id) => {
                const selected = sort === id;
                const label =
                  id === "originality"
                    ? copy.sortOriginality
                    : id === "breadth"
                      ? copy.sortBreadth
                      : copy.sortEarlyGems;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSort(id)}
                    className="btn-ghost"
                    style={{ padding: "5px 10px", ...(selected ? PRESSED_STYLE : {}) }}
                    data-testid={`sort-${id}`}
                    data-sort={id}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {visibleProfiles.length === 0 ? (
              <p
                className="card-surface m-0 mt-3 px-6 py-8 text-center text-[13px]"
                style={{ color: "var(--ink-muted)" }}
                data-testid="curator-trust-signals-no-match"
              >
                {copy.noMatch}
              </p>
            ) : (
              <ul
                className="m-0 mt-3 flex list-none flex-col gap-2 p-0"
                aria-label={copy.leaderboardTab}
                data-testid="curator-leaderboard"
              >
                {visibleProfiles.map((profile, index) => {
                  const login = typeof profile?.login === "string" ? profile.login : "";
                  const safeLogin = isSafeCuratorLogin(login);
                  const archetype =
                    typeof profile?.archetype === "string" &&
                    CURATOR_ARCHETYPE_ORDER.includes(profile.archetype as CuratorSignalArchetype)
                      ? (profile.archetype as CuratorSignalArchetype)
                      : null;
                  const archetypeLabel = archetype ? copy.archetype[archetype] : copy.unknown;
                  const cadence =
                    typeof profile?.cadence === "string" && profile.cadence in copy.cadence
                      ? copy.cadence[profile.cadence as CuratorCadence]
                      : copy.unknown;
                  const originality = clampScore(profile?.originalityScore);
                  const originalityText = formatScore(profile?.originalityScore);
                  const languages = Array.isArray(profile?.topLanguages) ? profile.topLanguages : [];
                  const topics = Array.isArray(profile?.topTopics) ? profile.topTopics : [];
                  return (
                    <li
                      key={`${login}-${index}`}
                      className="card-surface min-w-0 px-4 py-3.5"
                      data-testid="curator-row"
                      data-login={login}
                      data-archetype={archetype ?? "unknown"}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                        {safeLogin ? (
                          <button
                            type="button"
                            onClick={() => onSelectCurator?.(login)}
                            aria-label={`${copy.viewCurator}: @${login}`}
                            title={`@${login}`}
                            className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 font-mono-code text-[13px] hover:underline"
                            data-testid="curator-login"
                          >
                            {`@${login}`}
                          </button>
                        ) : (
                          <span
                            className="min-w-0 max-w-full truncate font-mono-code text-[13px]"
                            title={login}
                            data-testid="curator-login"
                            data-unsafe-login="true"
                          >
                            {`@${sanitizeCuratorLogin(login)}`}
                          </span>
                        )}

                        <span
                          className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                          style={{
                            background: "var(--starlight-soft)",
                            color: "var(--starlight-ink)",
                            boxShadow: "inset 0 0 0 1px var(--starlight-line)",
                          }}
                          data-testid="curator-archetype"
                          data-archetype={archetype ?? "unknown"}
                        >
                          {archetypeLabel}
                        </span>

                        <span
                          className="shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-muted)" }}
                          data-testid="curator-cadence"
                        >
                          {cadence}
                        </span>

                        <span
                          className="tabular ml-auto shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-secondary)" }}
                          data-testid="curator-early-gems"
                        >
                          {copy.earlyGemsLabel} {formatCount(profile?.earlyGemHits)}
                        </span>
                      </div>

                      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                        <span className="shrink-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                          {copy.originalityLabel}
                        </span>
                        <div
                          role="progressbar"
                          aria-label={`${copy.originalityLabel}: ${originalityText}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={originality}
                          aria-valuetext={originalityText}
                          data-testid="curator-originality-bar"
                          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full"
                          style={{ background: "var(--surface-subtle)" }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${originality}%`, background: "var(--starlight)" }}
                          />
                        </div>
                        <span
                          className="tabular shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-secondary)" }}
                          data-testid="curator-originality-value"
                        >
                          {originalityText}
                        </span>
                        <span
                          className="tabular shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-muted)" }}
                          data-testid="curator-breadth-value"
                        >
                          {copy.breadthLabel} {formatScore(profile?.topicBreadthScore)}
                        </span>
                        <span
                          className="tabular shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-muted)" }}
                          data-testid="curator-unique-value"
                        >
                          {copy.uniqueDiscoveriesLabel} {formatCount(profile?.uniqueDiscoveries)}
                        </span>
                      </div>

                      {(languages.length > 0 || topics.length > 0) ? (
                        <div className="mt-2 flex min-w-0 flex-wrap items-start gap-x-4 gap-y-1.5">
                          {languages.length > 0 ? (
                            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                                {copy.languagesLabel}
                              </span>
                              {languages.map((language) => (
                                <span
                                  key={language}
                                  className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                                  style={{
                                    background: "var(--surface-active)",
                                    color: "var(--ink-secondary)",
                                    boxShadow: "inset 0 0 0 1px var(--border)",
                                  }}
                                  data-testid="curator-language"
                                  title={language}
                                >
                                  {language}
                                </span>
                              ))}
                            </span>
                          ) : null}
                          {topics.length > 0 ? (
                            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                                {copy.topicsLabel}
                              </span>
                              {topics.map((topic) => (
                                <span
                                  key={topic}
                                  className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                                  style={{
                                    background: "var(--surface-active)",
                                    color: "var(--ink-secondary)",
                                    boxShadow: "inset 0 0 0 1px var(--border)",
                                  }}
                                  data-testid="curator-topic"
                                  title={topic}
                                >
                                  {topic}
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>

      {/* Echo chambers ----------------------------------------------------- */}
      <div
        role="tabpanel"
        id={`${baseId}-panel-echo`}
        aria-labelledby={`${baseId}-tab-echo`}
        tabIndex={0}
        className="mt-3 min-w-0 focus:outline-none"
        data-testid="curator-trust-signals-panel-echo"
        hidden={tab !== "echo"}
      >
        {pairs.length === 0 ? (
          <div
            className="card-surface min-w-0 px-6 py-8 text-center"
            data-testid="curator-trust-signals-echo-healthy"
          >
            <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
              {copy.echoHealthyTitle}
            </p>
            <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              {copy.echoHealthyBody}
            </p>
          </div>
        ) : (
          <ul
            className="m-0 flex list-none flex-col gap-2 p-0"
            aria-label={copy.echoTab}
            data-testid="curator-echo-pairs"
          >
            {pairs.map((pair, index) => {
              const curatorA = typeof pair?.curatorA === "string" ? pair.curatorA : "";
              const curatorB = typeof pair?.curatorB === "string" ? pair.curatorB : "";
              const sampleRepos = (
                Array.isArray(pair?.sampleSharedRepos) ? pair.sampleSharedRepos : []
              ).slice(0, MAX_SAMPLE_REPOS);
              return (
                <li
                  key={`${curatorA}-${curatorB}-${index}`}
                  className="card-surface min-w-0 px-4 py-3.5"
                  data-testid="echo-pair"
                  data-curator-a={curatorA}
                  data-curator-b={curatorB}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span
                      className="min-w-0 max-w-full truncate font-mono-code text-[13px]"
                      data-testid="echo-pair-names"
                    >
                      {`@${curatorA} \u2194 @${curatorB}`}
                    </span>
                    <span
                      className="tabular shrink-0 text-[11.5px]"
                      style={{ color: "var(--ink-secondary)" }}
                      data-testid="echo-overlap"
                    >
                      {copy.overlapLabel} {formatOverlap(pair?.jaccard)}
                    </span>
                    <span
                      className="tabular shrink-0 text-[11.5px]"
                      style={{ color: "var(--ink-muted)" }}
                      data-testid="echo-shared-count"
                    >
                      {copy.sharedReposLabel} {formatCount(pair?.sharedRepos)}
                    </span>
                    {onInspectEchoPair ? (
                      <button
                        type="button"
                        aria-label={`${copy.comparePair}: @${curatorA} \u2194 @${curatorB}`}
                        onClick={() => onInspectEchoPair(curatorA, curatorB)}
                        className="btn-secondary ml-auto shrink-0"
                        style={{ padding: "5px 10px" }}
                        data-testid="echo-compare"
                      >
                        {copy.comparePair}
                      </button>
                    ) : null}
                  </div>

                  {sampleRepos.length > 0 ? (
                    <div className="mt-2 flex min-w-0 flex-wrap items-start gap-1.5">
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {copy.sampleReposLabel}
                      </span>
                      {sampleRepos.map((repo) => (
                        <span
                          key={repo}
                          className="inline-block max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 font-mono-code text-[11px]"
                          style={{
                            background: "var(--surface-active)",
                            color: "var(--ink-secondary)",
                            boxShadow: "inset 0 0 0 1px var(--border)",
                          }}
                          data-testid="echo-sample-repo"
                          title={repo}
                        >
                          {repo}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Who you follow opens new ground, and who only echoes the same corner.
 *
 * A pure view: it holds no engine state and asks the host for every action.
 */
export const CuratorTrustSignalsPanel = memo(CuratorTrustSignalsPanelInner);
