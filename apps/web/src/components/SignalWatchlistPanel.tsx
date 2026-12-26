import { memo, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { groupVisibleAlerts } from "../views/watchlist/groupVisibleAlerts";

/* =========================================================================== */
/* Types                                                                       */
/*                                                                            */
/* The view shapes match what `signalWatchlistEngine.ts` produces. The panel   */
/* only displays them, so it does not import the engine.                       */
/* ========================================================================== */

export type AlertPriority = "high" | "medium" | "low";

export type SignalEventKind =
  | "curator_star"
  | "release_published"
  | "security_advisory"
  | "repo_milestone";

export interface SignalWatchRuleView {
  id: string;
  name: string;
  enabled: boolean;
  eventKinds?: readonly SignalEventKind[];
  languages?: readonly string[];
  topics?: readonly string[];
  keywords?: readonly string[];
  minStars?: number | null;
  maxStars?: number | null;
  minCurators?: number | null;
  permissiveLicenseOnly?: boolean;
  excludeArchived?: boolean;
  priority?: AlertPriority;
}

export interface TriggeredSignalAlertView {
  alertKey: string;
  watchId: string;
  watchName: string;
  eventId: string;
  kind: SignalEventKind;
  repoFullName: string;
  priority: AlertPriority;
  headline: string;
  body: string;
  matchedReasons: readonly string[];
  occurredAt: string | null;
}

export interface NewWatchRuleDraft {
  name: string;
  languages: string[];
  topics: string[];
  minCurators: number | null;
  maxStars: number | null;
  permissiveLicenseOnly: boolean;
  priority: AlertPriority;
}

export interface SignalWatchlistPanelProps {
  watches: readonly SignalWatchRuleView[];
  alerts: readonly TriggeredSignalAlertView[];
  digestText?: string;
  locale?: string;
  /** Inside a dialog that already has a surface and a title: leaves out the card and the heading. */
  embedded?: boolean;
  onInspectRepo?: (fullName: string) => void;
  onAcknowledgeAlert?: (alertKey: string) => void;
  onAcknowledgeAll?: () => void;
  onToggleWatch?: (watchId: string, enabled: boolean) => void;
  onDeleteWatch?: (watchId: string) => void;
  onCreateWatch?: (draft: NewWatchRuleDraft) => void;
}

/* =========================================================================== */
/* Copy                                                                        */
/* ========================================================================== */

export type SignalWatchlistLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const SIGNAL_WATCHLIST_LOCALES: readonly SignalWatchlistLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export interface SignalWatchlistCopy {
  title: string;
  subtitle: string;
  tablistLabel: string;
  tabs: { alerts: string; watches: string };
  filterLabel: string;
  filters: Record<"all" | AlertPriority, string>;
  acknowledgeAll: string;
  acknowledgeAllHint: string;
  acknowledgeOne: string;
  visibleRuleCount: (count: number) => string;
  collapseRules: string;
  alertsLabel: string;
  digestLabel: string;
  emptyAlerts: string;
  emptyFiltered: string;
  watchListLabel: string;
  emptyWatches: string;
  conditionsLabel: string;
  conditions: {
    languages: string;
    topics: string;
    minCurators: string;
    maxStars: string;
    permissiveLicense: string;
  };
  priorityLabel: string;
  priority: Record<AlertPriority, string>;
  eventKind: Record<SignalEventKind, string>;
  matchedReasons: string;
  inspectRepo: string;
  enabledState: string;
  disabledState: string;
  delete: string;
  formTitle: string;
  formName: string;
  formLanguages: string;
  formTopics: string;
  formMinCurators: string;
  formMaxStars: string;
  formPermissiveLicense: string;
  formPriority: string;
  formSubmit: string;
}

export const SIGNAL_WATCHLIST_COPY: Record<SignalWatchlistLocale, SignalWatchlistCopy> = {
  "zh-TW": {
    title: "訊號守望台",
    subtitle: "管理你對開源訊號的守望規則，並檢視被觸發的高、中、低優先警報。",
    tablistLabel: "守望台分頁",
    tabs: { alerts: "警報動態", watches: "守望規則" },
    filterLabel: "依優先級篩選",
    filters: { all: "全部", high: "高", medium: "中", low: "低" },
    acknowledgeAll: "全部標記已讀",
    acknowledgeAllHint: "會標記所有優先級與篩選結果的警報。",
    acknowledgeOne: "標記已讀",
    visibleRuleCount: (count) => `目前顯示的 ${count} 條規則`,
    collapseRules: "收合規則",
    alertsLabel: "訊號警報",
    digestLabel: "本期摘要",
    emptyAlerts: "目前沒有未讀高優先訊號。",
    emptyFiltered: "這個優先級目前沒有未讀訊號。",
    watchListLabel: "守望規則",
    emptyWatches: "還沒有任何守望規則。從下方新增第一條，開始接收訊號警報。",
    conditionsLabel: "觸發條件",
    conditions: {
      languages: "語言",
      topics: "主題",
      minCurators: "最少伯樂",
      maxStars: "星數上限",
      permissiveLicense: "僅寬鬆授權",
    },
    priorityLabel: "優先級",
    priority: { high: "高", medium: "中", low: "低" },
    eventKind: {
      curator_star: "伯樂加星",
      release_published: "版本發布",
      security_advisory: "資安公告",
      repo_milestone: "專案里程碑",
    },
    matchedReasons: "命中理由",
    inspectRepo: "檢視專案",
    enabledState: "啟用中",
    disabledState: "已停用",
    delete: "刪除",
    formTitle: "新增守望規則",
    formName: "規則名稱",
    formLanguages: "語言（以逗號分隔）",
    formTopics: "主題（以逗號分隔）",
    formMinCurators: "最少伯樂數",
    formMaxStars: "星數上限",
    formPermissiveLicense: "僅寬鬆授權",
    formPriority: "優先級",
    formSubmit: "新增規則",
  },
  "zh-CN": {
    title: "信号守望台",
    subtitle: "管理你对开源信号的守望规则，并查看被触发的高、中、低优先警报。",
    tablistLabel: "守望台分页",
    tabs: { alerts: "警报动态", watches: "守望规则" },
    filterLabel: "按优先级筛选",
    filters: { all: "全部", high: "高", medium: "中", low: "低" },
    acknowledgeAll: "全部标记已读",
    acknowledgeAllHint: "会标记所有优先级和筛选结果中的警报。",
    acknowledgeOne: "标记已读",
    visibleRuleCount: (count) => `当前显示的 ${count} 条规则`,
    collapseRules: "收起规则",
    alertsLabel: "信号警报",
    digestLabel: "本期摘要",
    emptyAlerts: "目前没有未读高优先信号。",
    emptyFiltered: "这个优先级目前没有未读信号。",
    watchListLabel: "守望规则",
    emptyWatches: "还没有任何守望规则。从下方新增第一条，开始接收信号警报。",
    conditionsLabel: "触发条件",
    conditions: {
      languages: "语言",
      topics: "主题",
      minCurators: "最少伯乐",
      maxStars: "星数上限",
      permissiveLicense: "仅宽松授权",
    },
    priorityLabel: "优先级",
    priority: { high: "高", medium: "中", low: "低" },
    eventKind: {
      curator_star: "伯乐加星",
      release_published: "版本发布",
      security_advisory: "安全公告",
      repo_milestone: "项目里程碑",
    },
    matchedReasons: "命中理由",
    inspectRepo: "查看项目",
    enabledState: "启用中",
    disabledState: "已停用",
    delete: "删除",
    formTitle: "新增守望规则",
    formName: "规则名称",
    formLanguages: "语言（以逗号分隔）",
    formTopics: "主题（以逗号分隔）",
    formMinCurators: "最少伯乐数",
    formMaxStars: "星数上限",
    formPermissiveLicense: "仅宽松授权",
    formPriority: "优先级",
    formSubmit: "新增规则",
  },
  en: {
    title: "Signal watchlist",
    subtitle:
      "Keep your open-source watch rules in one place and triage the high, medium and low alerts they raise.",
    tablistLabel: "Watchlist sections",
    tabs: { alerts: "Alerts", watches: "Watch rules" },
    filterLabel: "Filter by priority",
    filters: { all: "All", high: "High", medium: "Medium", low: "Low" },
    acknowledgeAll: "Mark all as read",
    acknowledgeAllHint: "Marks alerts across every priority filter.",
    acknowledgeOne: "Mark as read",
    visibleRuleCount: (count) => `${count} rules currently shown`,
    collapseRules: "Collapse rules",
    alertsLabel: "Signal alerts",
    digestLabel: "Digest",
    emptyAlerts: "No unread high-priority signals right now.",
    emptyFiltered: "No unread signals at this priority.",
    watchListLabel: "Watch rules",
    emptyWatches: "No watch rules yet. Add the first one below to start receiving signal alerts.",
    conditionsLabel: "Trigger conditions",
    conditions: {
      languages: "Languages",
      topics: "Topics",
      minCurators: "Min curators",
      maxStars: "Star ceiling",
      permissiveLicense: "Permissive license only",
    },
    priorityLabel: "Priority",
    priority: { high: "High", medium: "Medium", low: "Low" },
    eventKind: {
      curator_star: "Curator star",
      release_published: "Release published",
      security_advisory: "Security advisory",
      repo_milestone: "Repo milestone",
    },
    matchedReasons: "Matched reasons",
    inspectRepo: "Inspect repo",
    enabledState: "On",
    disabledState: "Off",
    delete: "Delete",
    formTitle: "New watch rule",
    formName: "Rule name",
    formLanguages: "Languages (comma separated)",
    formTopics: "Topics (comma separated)",
    formMinCurators: "Min curators",
    formMaxStars: "Star ceiling",
    formPermissiveLicense: "Permissive license only",
    formPriority: "Priority",
    formSubmit: "Add rule",
  },
  ja: {
    title: "シグナルウォッチリスト",
    subtitle:
      "オープンソースのシグナルのウォッチルールをまとめ、発動した高・中・低の優先度アラートを確認します。",
    tablistLabel: "ウォッチリストのセクション",
    tabs: { alerts: "アラート", watches: "ウォッチルール" },
    filterLabel: "優先度で絞り込む",
    filters: { all: "すべて", high: "高", medium: "中", low: "低" },
    acknowledgeAll: "すべて既読にする",
    acknowledgeAllHint: "優先度の絞り込みに関係なく、すべてのアラートを既読にします。",
    acknowledgeOne: "既読にする",
    visibleRuleCount: (count) => `現在表示中のルール ${count} 件`,
    collapseRules: "ルールを折りたたむ",
    alertsLabel: "シグナルアラート",
    digestLabel: "ダイジェスト",
    emptyAlerts: "未読の高優先度シグナルはありません。",
    emptyFiltered: "この優先度に未読のシグナルはありません。",
    watchListLabel: "ウォッチルール",
    emptyWatches:
      "ウォッチルールがまだありません。下から最初のルールを追加すると、シグナルアラートを受け取り始めます。",
    conditionsLabel: "発動条件",
    conditions: {
      languages: "言語",
      topics: "トピック",
      minCurators: "最小キュレーター数",
      maxStars: "スター上限",
      permissiveLicense: "寛容なライセンスのみ",
    },
    priorityLabel: "優先度",
    priority: { high: "高", medium: "中", low: "低" },
    eventKind: {
      curator_star: "キュレーターのスター",
      release_published: "リリース公開",
      security_advisory: "セキュリティ通知",
      repo_milestone: "リポジトリのマイルストーン",
    },
    matchedReasons: "該当した理由",
    inspectRepo: "リポジトリを見る",
    enabledState: "有効",
    disabledState: "無効",
    delete: "削除",
    formTitle: "ウォッチルールを追加",
    formName: "ルール名",
    formLanguages: "言語（カンマ区切り）",
    formTopics: "トピック（カンマ区切り）",
    formMinCurators: "最小キュレーター数",
    formMaxStars: "スター上限",
    formPermissiveLicense: "寛容なライセンスのみ",
    formPriority: "優先度",
    formSubmit: "ルールを追加",
  },
  ko: {
    title: "시그널 워치리스트",
    subtitle:
      "오픈소스 시그널 워치 규칙을 한곳에서 관리하고, 발생시킨 고·중·저 우선순위 알림을 확인합니다.",
    tablistLabel: "워치리스트 섹션",
    tabs: { alerts: "알림", watches: "워치 규칙" },
    filterLabel: "우선순위로 필터",
    filters: { all: "전체", high: "높음", medium: "중간", low: "낮음" },
    acknowledgeAll: "모두 읽음 처리",
    acknowledgeAllHint: "우선순위 필터와 관계없이 모든 알림을 읽음 처리합니다.",
    acknowledgeOne: "읽음 처리",
    visibleRuleCount: (count) => `현재 표시되는 규칙 ${count}개`,
    collapseRules: "규칙 접기",
    alertsLabel: "시그널 알림",
    digestLabel: "요약",
    emptyAlerts: "읽지 않은 고우선순위 시그널이 없습니다.",
    emptyFiltered: "이 우선순위에 읽지 않은 시그널이 없습니다.",
    watchListLabel: "워치 규칙",
    emptyWatches:
      "아직 워치 규칙이 없습니다. 아래에서 첫 규칙을 추가하면 시그널 알림을 받기 시작합니다.",
    conditionsLabel: "발동 조건",
    conditions: {
      languages: "언어",
      topics: "토픽",
      minCurators: "최소 큐레이터 수",
      maxStars: "스타 상한",
      permissiveLicense: "허용적 라이선스만",
    },
    priorityLabel: "우선순위",
    priority: { high: "높음", medium: "중간", low: "낮음" },
    eventKind: {
      curator_star: "큐레이터 스타",
      release_published: "릴리스 공개",
      security_advisory: "보안 권고",
      repo_milestone: "저장소 이정표",
    },
    matchedReasons: "적중 사유",
    inspectRepo: "저장소 보기",
    enabledState: "사용 중",
    disabledState: "사용 안 함",
    delete: "삭제",
    formTitle: "워치 규칙 추가",
    formName: "규칙 이름",
    formLanguages: "언어(쉼표로 구분)",
    formTopics: "토픽(쉼표로 구분)",
    formMinCurators: "최소 큐레이터 수",
    formMaxStars: "스타 상한",
    formPermissiveLicense: "허용적 라이선스만",
    formPriority: "우선순위",
    formSubmit: "규칙 추가",
  },
};

/** The copy for a locale, with English as the fallback for anything unknown. */
export function signalWatchlistCopy(locale?: string): SignalWatchlistCopy {
  return locale && Object.hasOwn(SIGNAL_WATCHLIST_COPY, locale)
    ? SIGNAL_WATCHLIST_COPY[locale as SignalWatchlistLocale]
    : SIGNAL_WATCHLIST_COPY.en;
}

/* =========================================================================== */
/* Pure helpers                                                                */
/* ========================================================================== */

/** GitHub login rule: alphanumeric, single hyphens allowed, max 39 chars. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
/** GitHub repository rule: letters, digits, dot, underscore, hyphen; max 100 chars. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Whether a string is a legal `owner/repo` pair.
 *
 * An alert may carry a repository name that never came from GitHub. Such a
 * string is never turned into a link, so a hostile value cannot reach a
 * navigation handler.
 */
export function isValidRepoFullName(fullName: unknown): fullName is string {
  if (typeof fullName !== "string") return false;
  const parts = fullName.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!OWNER_PATTERN.test(owner)) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  if (owner.includes("--") || owner.includes("..")) return false;
  if (repo === "." || repo === ".." || repo.includes("..")) return false;
  return true;
}

/**
 * Parses a comma separated list into trimmed, non-empty entries.
 *
 * The order of the first appearance is kept and an exact duplicate is
 * dropped, so "Rust, rust , Rust" becomes ["Rust", "rust"].
 */
export function parseCommaList(value: string): string[] {
  if (typeof value !== "string") return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    items.push(trimmed);
  }
  return items;
}

/**
 * A list the panel can trust.
 *
 * A host that passes something else than a list gets no list at all, and an
 * empty entry never reaches the view.
 */
export function toList<T>(value: readonly T[] | undefined | null): readonly T[] {
  if (!Array.isArray(value)) return [];
  return (value as readonly T[]).filter((item) => Boolean(item));
}

/**
 * Turns a typed figure into a safe count.
 *
 * An empty field, a negative number and anything that is not a finite number
 * all become `null`, so a broken input never becomes a rule condition.
 */
export function toSafeCount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < 0) return null;
  return Math.floor(parsed);
}

/* =========================================================================== */
/* Constants                                                                   */
/* ========================================================================== */

export type SignalWatchlistTab = "alerts" | "watches";
export type AlertPriorityFilter = "all" | AlertPriority;

const TAB_ORDER: readonly SignalWatchlistTab[] = ["alerts", "watches"];
const FILTER_ORDER: readonly AlertPriorityFilter[] = ["all", "high", "medium", "low"];

/** The priority colours never carry the meaning alone; the word does. */
const PRIORITY_STYLE: Record<AlertPriority, { ink: string; fill: string }> = {
  high: { ink: "var(--status-danger)", fill: "var(--status-danger-soft)" },
  medium: { ink: "var(--status-warn)", fill: "var(--status-warn-soft)" },
  low: { ink: "var(--signal-accent)", fill: "var(--signal-accent-soft)" },
};

const EMPTY_DRAFT = {
  name: "",
  languages: "",
  topics: "",
  minCurators: "",
  maxStars: "",
  permissiveLicenseOnly: false,
  priority: "medium" as AlertPriority,
};

/* =========================================================================== */
/* Panel                                                                       */
/* ========================================================================== */

function SignalWatchlistPanelInner({
  watches,
  alerts,
  digestText,
  locale = "en",
  embedded = false,
  onInspectRepo,
  onAcknowledgeAlert,
  onAcknowledgeAll,
  onToggleWatch,
  onDeleteWatch,
  onCreateWatch,
}: SignalWatchlistPanelProps) {
  const copy = signalWatchlistCopy(locale);
  const [tab, setTab] = useState<SignalWatchlistTab>("alerts");
  const [filter, setFilter] = useState<AlertPriorityFilter>("all");
  const [expandedEventIds, setExpandedEventIds] = useState<ReadonlySet<string>>(() => new Set());
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const tablistRef = useRef<HTMLDivElement>(null);
  const rawId = useId();
  const baseId = rawId.replace(/[^A-Za-z0-9_-]/g, "");

  const safeWatches = useMemo(() => toList(watches), [watches]);
  const safeAlerts = useMemo(() => toList(alerts), [alerts]);

  const counts = useMemo(() => {
    const result: Record<AlertPriorityFilter, number> = {
      all: safeAlerts.length,
      high: 0,
      medium: 0,
      low: 0,
    };
    for (const alert of safeAlerts) {
      if (alert.priority === "high" || alert.priority === "medium" || alert.priority === "low") {
        result[alert.priority] += 1;
      }
    }
    return result;
  }, [safeAlerts]);

  const visibleAlerts = useMemo(
    () => (filter === "all" ? safeAlerts : safeAlerts.filter((a) => a.priority === filter)),
    [safeAlerts, filter],
  );
  const visibleAlertGroups = useMemo(() => groupVisibleAlerts(visibleAlerts), [visibleAlerts]);

  const acknowledgeAlert = (alert: TriggeredSignalAlertView, button: HTMLButtonElement) => {
    const group = button.closest<HTMLElement>("[data-testid='signal-watchlist-alert-group']");
    const groupToggle = group?.querySelector<HTMLButtonElement>("[data-testid='signal-watchlist-group-toggle']");
    const groupAlertCount = group?.querySelectorAll("[data-testid='signal-watchlist-alert']").length ?? 0;
    const persistentTarget = groupToggle && groupAlertCount > 2
      ? groupToggle
      : button.closest("[data-testid='signal-watchlist-panel']")?.querySelector<HTMLButtonElement>(
          "[data-testid='signal-watchlist-acknowledge-all']",
        );
    persistentTarget?.focus();
    onAcknowledgeAlert?.(alert.alertKey);
  };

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

  const submitDraft = () => {
    const name = draft.name.trim();
    if (!name) return;
    // The figures are guarded here, not by the browser: a negative or a broken
    // number becomes no condition at all instead of a silent rule.
    const payload: NewWatchRuleDraft = {
      name,
      languages: parseCommaList(draft.languages),
      topics: parseCommaList(draft.topics),
      minCurators: toSafeCount(draft.minCurators),
      maxStars: toSafeCount(draft.maxStars),
      permissiveLicenseOnly: draft.permissiveLicenseOnly,
      priority: draft.priority,
    };
    onCreateWatch?.(payload);
    setDraft(EMPTY_DRAFT);
  };

  const nameId = `${baseId}-name`;
  const languagesId = `${baseId}-languages`;
  const topicsId = `${baseId}-topics`;
  const minCuratorsId = `${baseId}-min-curators`;
  const maxStarsId = `${baseId}-max-stars`;
  const permissiveId = `${baseId}-permissive`;
  const priorityId = `${baseId}-priority`;

  return (
    <section
      className={embedded ? "min-w-0" : "card-surface min-w-0 p-4"}
      aria-label={copy.title}
      data-testid="signal-watchlist-panel"
    >
      <header className="min-w-0">
        {!embedded && <h2 className="heading-section m-0">{copy.title}</h2>}
        <p className={embedded ? "m-0 text-[12.5px]" : "mt-1 mb-0 text-[12.5px]"} style={{ color: "var(--ink-muted)" }}>
          {copy.subtitle}
        </p>
      </header>

      {/* Tabs ---------------------------------------------------------------- */}
      <div
        ref={tablistRef}
        role="tablist"
        aria-label={copy.tablistLabel}
        className="mt-4 flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-b"
        style={{ borderColor: "var(--divider)" }}
        data-testid="signal-watchlist-tablist"
      >
        {TAB_ORDER.map((id, index) => {
          const active = id === tab;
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
              data-testid={`signal-watchlist-tab-${id}`}
            >
              {id === "alerts" ? copy.tabs.alerts : copy.tabs.watches}
            </button>
          );
        })}
      </div>

      {/* Alerts -------------------------------------------------------------- */}
      <div
        role="tabpanel"
        id={`${baseId}-panel-alerts`}
        aria-labelledby={`${baseId}-tab-alerts`}
        tabIndex={0}
        hidden={tab !== "alerts"}
        className="mt-3 min-w-0 focus:outline-none"
        data-testid="signal-watchlist-panel-alerts"
      >
        {typeof digestText === "string" && digestText.trim().length > 0 && (
          <p
            className="mb-3 mt-0 min-w-0 break-words text-[12.5px]"
            style={{ color: "var(--ink-secondary)" }}
            data-testid="signal-watchlist-digest"
          >
            <span className="font-medium">{copy.digestLabel}</span> {digestText}
          </p>
        )}

        <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={copy.filterLabel}
            className="flex min-w-0 flex-wrap gap-1.5"
            data-testid="signal-watchlist-filters"
          >
            {FILTER_ORDER.map((id) => {
              const selected = filter === id;
              const label = id === "all" ? copy.filters.all : copy.filters[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setFilter(id)}
                  className={`inline-flex min-h-7 items-center gap-1.5 rounded-[var(--radius-sm)] border border-solid px-2.5 py-1 text-[12.5px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                    selected
                      ? "border-[var(--border-strong)] bg-[var(--surface-active)] text-[var(--ink)]"
                      : "border-[var(--border)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                  data-testid={`signal-watchlist-filter-${id}`}
                  data-count={counts[id]}
                >
                  <span>{label}</span>
                  <span className="tabular">{counts[id]}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => onAcknowledgeAll?.()}
            disabled={safeAlerts.length === 0}
            className="btn-secondary ml-auto"
            style={{ padding: "6px 12px" }}
            data-testid="signal-watchlist-acknowledge-all"
          >
            {copy.acknowledgeAll}
          </button>
        </div>
        <p className="mb-3 mt-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }} data-testid="signal-watchlist-acknowledge-all-hint">
          {copy.acknowledgeAllHint}
        </p>

        {safeAlerts.length === 0 ? (
          <p
            className="card-surface m-0 px-6 py-8 text-center text-[13px]"
            style={{ color: "var(--ink-muted)" }}
            data-testid="signal-watchlist-empty"
          >
            {copy.emptyAlerts}
          </p>
        ) : visibleAlerts.length === 0 ? (
          <p
            className="card-surface m-0 px-6 py-8 text-center text-[13px]"
            style={{ color: "var(--ink-muted)" }}
            data-testid="signal-watchlist-filtered-empty"
          >
            {copy.emptyFiltered}
          </p>
        ) : (
          <ul
            className="m-0 min-w-0 list-none space-y-2 p-0"
            aria-label={copy.alertsLabel}
            data-testid="signal-watchlist-alert-list"
          >
            {visibleAlertGroups.map((group) => {
              const priority = group.priority;
              const expanded = expandedEventIds.has(group.eventId);
              const firstAlert = group.alerts[0];
              const groupStyle = PRIORITY_STYLE[priority] ?? PRIORITY_STYLE.low;
              return (
                <li
                  key={group.eventId}
                  className="min-w-0"
                  data-testid="signal-watchlist-alert-group"
                  data-event-id={group.eventId}
                  data-priority={priority}
                >
                  {group.alerts.length > 1 && (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`${firstAlert.headline}: ${expanded ? copy.collapseRules : copy.visibleRuleCount(group.alerts.length)}`}
                      onClick={() => setExpandedEventIds((current) => {
                        const next = new Set(current);
                        if (next.has(group.eventId)) next.delete(group.eventId);
                        else next.add(group.eventId);
                        return next;
                      })}
                      className="card-surface mb-2 flex w-full min-w-0 items-center justify-between gap-3 p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                      data-testid="signal-watchlist-group-toggle"
                    >
                      <span className="min-w-0">
                        <span
                          className="mb-1 inline-flex rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px] font-medium"
                          style={{ color: groupStyle.ink, background: groupStyle.fill }}
                          data-testid="signal-watchlist-priority-badge"
                          data-priority={priority}
                        >
                          {copy.priority[priority] ?? copy.priority.low}
                        </span>
                        <span className="block break-words text-[13px] font-medium" style={{ color: "var(--ink)" }}>{firstAlert.headline}</span>
                        <span className="mt-1 block text-[11.5px]" style={{ color: "var(--ink-muted)" }}>{copy.visibleRuleCount(group.alerts.length)}</span>
                      </span>
                      <span className="shrink-0 text-[12px]" style={{ color: "var(--signal-accent)" }}>{expanded ? copy.collapseRules : "+"}</span>
                    </button>
                  )}
                  {group.alerts.map((alert) => {
                  const cardPriority = alert.priority;
                  const cardStyle = PRIORITY_STYLE[cardPriority] ?? PRIORITY_STYLE.low;
                  const repoValid = isValidRepoFullName(alert.repoFullName);
                  return (
                <article
                  key={alert.alertKey}
                  className="card-surface mb-2 min-w-0 p-3 last:mb-0"
                  hidden={group.alerts.length > 1 && !expanded}
                  data-testid="signal-watchlist-alert"
                  data-alert-key={alert.alertKey}
                  data-priority={cardPriority}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className="tabular inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px] font-medium"
                      style={{ color: cardStyle.ink, background: cardStyle.fill }}
                      data-testid="signal-watchlist-priority-badge"
                      data-priority={cardPriority}
                    >
                      {copy.priority[cardPriority] ?? copy.priority.low}
                    </span>
                    <span
                      className="min-w-0 truncate text-[11.5px]"
                      style={{ color: "var(--ink-muted)" }}
                      data-testid="signal-watchlist-alert-kind"
                    >
                      {copy.eventKind[alert.kind] ?? alert.kind}
                    </span>
                    <span
                      className="min-w-0 truncate text-[11.5px]"
                      style={{ color: "var(--ink-muted)" }}
                      data-testid="signal-watchlist-alert-watch"
                    >
                      {alert.watchName}
                    </span>
                  </div>

                  <h3
                    className="mt-1.5 mb-0 min-w-0 break-words text-[13.5px] font-medium"
                    style={{ color: "var(--ink)" }}
                    data-testid="signal-watchlist-alert-headline"
                  >
                    {alert.headline}
                  </h3>
                  <p
                    className="mt-1 mb-0 min-w-0 break-words text-[12.5px]"
                    style={{ color: "var(--ink-secondary)" }}
                    data-testid="signal-watchlist-alert-body"
                  >
                    {alert.body}
                  </p>

                  {alert.matchedReasons.length > 0 && (
                    <ul
                      className="m-0 mt-2 flex min-w-0 list-none flex-wrap gap-1.5 p-0"
                      aria-label={copy.matchedReasons}
                      data-testid="signal-watchlist-alert-reasons"
                    >
                      {alert.matchedReasons.map((reason, reasonIndex) => (
                        <li
                          key={`${reason}-${reasonIndex}`}
                          className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                          style={{
                            color: "var(--starlight-ink)",
                            background: "var(--starlight-soft)",
                          }}
                        >
                          {reason}
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                    {repoValid ? (
                      <button
                        type="button"
                        onClick={() => onInspectRepo?.(alert.repoFullName)}
                        title={copy.inspectRepo}
                        className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 font-mono-code text-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                        style={{ color: "var(--signal-accent)" }}
                        data-testid="signal-watchlist-alert-repo"
                      >
                        {alert.repoFullName}
                      </button>
                    ) : (
                      <span
                        className="min-w-0 max-w-full truncate font-mono-code text-[12px]"
                        style={{ color: "var(--ink-faint)" }}
                        data-testid="signal-watchlist-alert-repo-invalid"
                      >
                        {alert.repoFullName}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(event) => acknowledgeAlert(alert, event.currentTarget)}
                      aria-label={`${copy.acknowledgeOne}: ${alert.headline}`}
                      className="ml-auto shrink-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] px-2.5 py-1 text-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                      style={{ color: "var(--ink-secondary)" }}
                      data-testid="signal-watchlist-acknowledge-one"
                    >
                      {copy.acknowledgeOne}
                    </button>
                  </div>
                </article>
              );
                  })}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Watches ------------------------------------------------------------- */}
      <div
        role="tabpanel"
        id={`${baseId}-panel-watches`}
        aria-labelledby={`${baseId}-tab-watches`}
        tabIndex={0}
        hidden={tab !== "watches"}
        className="mt-3 min-w-0 focus:outline-none"
        data-testid="signal-watchlist-panel-watches"
      >
        {safeWatches.length === 0 ? (
          <p
            className="card-surface m-0 px-6 py-8 text-center text-[13px]"
            style={{ color: "var(--ink-muted)" }}
            data-testid="signal-watchlist-watches-empty"
          >
            {copy.emptyWatches}
          </p>
        ) : (
          <ul
            className="m-0 min-w-0 list-none space-y-2 p-0"
            aria-label={copy.watchListLabel}
            data-testid="signal-watchlist-watch-list"
          >
            {safeWatches.map((watch) => {
              const priority = watch.priority ?? "medium";
              const style = PRIORITY_STYLE[priority] ?? PRIORITY_STYLE.low;
              const stateText = watch.enabled ? copy.enabledState : copy.disabledState;
              return (
                <li
                  key={watch.id}
                  className="card-surface min-w-0 p-3"
                  data-testid="signal-watchlist-watch"
                  data-watch-id={watch.id}
                  data-enabled={String(watch.enabled)}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3
                      className="m-0 min-w-0 break-words text-[13.5px] font-medium"
                      style={{ color: "var(--ink)" }}
                      data-testid="signal-watchlist-watch-name"
                    >
                      {watch.name}
                    </h3>
                    <span
                      className="tabular inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px] font-medium"
                      style={{ color: style.ink, background: style.fill }}
                      data-testid="signal-watchlist-watch-priority"
                      data-priority={priority}
                    >
                      {copy.priority[priority] ?? copy.priority.medium}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={watch.enabled}
                      aria-label={`${stateText} ${watch.name}`}
                      onClick={() => onToggleWatch?.(watch.id, !watch.enabled)}
                      className="ml-auto inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] px-2.5 py-1 text-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                      style={{ color: watch.enabled ? "var(--status-ok)" : "var(--ink-muted)" }}
                      data-testid="signal-watchlist-watch-toggle"
                    >
                      {stateText}
                    </button>
                  </div>

                  <ul
                    className="m-0 mt-2 flex min-w-0 list-none flex-wrap gap-1.5 p-0"
                    aria-label={copy.conditionsLabel}
                    data-testid="signal-watchlist-watch-conditions"
                  >
                    {(watch.eventKinds ?? []).map((kind) => (
                      <li
                        key={`kind-${kind}`}
                        className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                        style={{ color: "var(--ink-secondary)", background: "var(--surface-active)" }}
                        data-testid="signal-watchlist-condition-kind"
                      >
                        {copy.eventKind[kind] ?? kind}
                      </li>
                    ))}
                    {(watch.languages ?? []).map((language) => (
                      <li
                        key={`lang-${language}`}
                        className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                        style={{ color: "var(--ink-secondary)", background: "var(--surface-active)" }}
                        data-testid="signal-watchlist-condition-language"
                      >
                        {`${copy.conditions.languages}: ${language}`}
                      </li>
                    ))}
                    {(watch.topics ?? []).map((topic) => (
                      <li
                        key={`topic-${topic}`}
                        className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                        style={{ color: "var(--ink-secondary)", background: "var(--surface-active)" }}
                        data-testid="signal-watchlist-condition-topic"
                      >
                        {`${copy.conditions.topics}: ${topic}`}
                      </li>
                    ))}
                    {typeof watch.minCurators === "number" &&
                      Number.isFinite(watch.minCurators) && (
                        <li
                          className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                          style={{ color: "var(--ink-secondary)", background: "var(--surface-active)" }}
                          data-testid="signal-watchlist-condition-min-curators"
                        >
                          {`${copy.conditions.minCurators}: ${watch.minCurators}`}
                        </li>
                      )}
                    {typeof watch.maxStars === "number" &&
                      Number.isFinite(watch.maxStars) && (
                        <li
                          className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                          style={{ color: "var(--ink-secondary)", background: "var(--surface-active)" }}
                          data-testid="signal-watchlist-condition-max-stars"
                        >
                          {`${copy.conditions.maxStars}: ${watch.maxStars}`}
                        </li>
                      )}
                    {watch.permissiveLicenseOnly === true && (
                      <li
                        className="min-w-0 max-w-full truncate rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11.5px]"
                        style={{ color: "var(--starlight-ink)", background: "var(--starlight-soft)" }}
                        data-testid="signal-watchlist-condition-permissive"
                      >
                        {copy.conditions.permissiveLicense}
                      </li>
                    )}
                  </ul>

                  <div className="mt-2 flex min-w-0 justify-end">
                    <button
                      type="button"
                      onClick={() => onDeleteWatch?.(watch.id)}
                      aria-label={`${copy.delete} ${watch.name}`}
                      className="shrink-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] px-2.5 py-1 text-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                      style={{ color: "var(--status-danger)" }}
                      data-testid="signal-watchlist-watch-delete"
                    >
                      {copy.delete}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* New rule --------------------------------------------------------- */}
        <form
          className="mt-4 min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            submitDraft();
          }}
          data-testid="signal-watchlist-form"
        >
          <h3 className="m-0 text-[12.5px] font-semibold" style={{ color: "var(--ink)" }}>
            {copy.formTitle}
          </h3>

          <div className="mt-2 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor={nameId}
                className="mb-1 block text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.formName}
              </label>
              <input
                id={nameId}
                type="text"
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                className="w-full min-w-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] bg-[var(--field-bg)] px-2.5 py-1.5 text-[13px] text-[var(--ink)]"
                data-testid="signal-watchlist-form-name"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={languagesId}
                className="mb-1 block text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.formLanguages}
              </label>
              <input
                id={languagesId}
                type="text"
                value={draft.languages}
                onChange={(event) => setDraft({ ...draft, languages: event.target.value })}
                className="w-full min-w-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] bg-[var(--field-bg)] px-2.5 py-1.5 text-[13px] text-[var(--ink)]"
                data-testid="signal-watchlist-form-languages"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={topicsId}
                className="mb-1 block text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.formTopics}
              </label>
              <input
                id={topicsId}
                type="text"
                value={draft.topics}
                onChange={(event) => setDraft({ ...draft, topics: event.target.value })}
                className="w-full min-w-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] bg-[var(--field-bg)] px-2.5 py-1.5 text-[13px] text-[var(--ink)]"
                data-testid="signal-watchlist-form-topics"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={minCuratorsId}
                className="mb-1 block text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.formMinCurators}
              </label>
              <input
                id={minCuratorsId}
                type="number"
                value={draft.minCurators}
                onChange={(event) => setDraft({ ...draft, minCurators: event.target.value })}
                className="w-full min-w-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] bg-[var(--field-bg)] px-2.5 py-1.5 text-[13px] text-[var(--ink)]"
                data-testid="signal-watchlist-form-min-curators"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={maxStarsId}
                className="mb-1 block text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.formMaxStars}
              </label>
              <input
                id={maxStarsId}
                type="number"
                value={draft.maxStars}
                onChange={(event) => setDraft({ ...draft, maxStars: event.target.value })}
                className="w-full min-w-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] bg-[var(--field-bg)] px-2.5 py-1.5 text-[13px] text-[var(--ink)]"
                data-testid="signal-watchlist-form-max-stars"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor={priorityId}
                className="mb-1 block text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {copy.formPriority}
              </label>
              <select
                id={priorityId}
                value={draft.priority}
                onChange={(event) =>
                  setDraft({ ...draft, priority: event.target.value as AlertPriority })
                }
                className="w-full min-w-0 rounded-[var(--radius-sm)] border border-solid border-[var(--border)] bg-[var(--field-bg)] px-2.5 py-1.5 text-[13px] text-[var(--ink)]"
                data-testid="signal-watchlist-form-priority"
              >
                {(["high", "medium", "low"] as const).map((option) => (
                  <option key={option} value={option}>
                    {copy.priority[option]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex min-w-0 items-center">
              <label className="flex min-w-0 items-center gap-2 text-[12px]" htmlFor={permissiveId}>
                <input
                  id={permissiveId}
                  type="checkbox"
                  checked={draft.permissiveLicenseOnly}
                  onChange={(event) =>
                    setDraft({ ...draft, permissiveLicenseOnly: event.target.checked })
                  }
                  data-testid="signal-watchlist-form-permissive"
                />
                <span className="min-w-0 break-words" style={{ color: "var(--ink-secondary)" }}>
                  {copy.formPermissiveLicense}
                </span>
              </label>
            </div>
          </div>

          <div className="mt-3 flex min-w-0 justify-end">
            <button
              type="submit"
              disabled={draft.name.trim().length === 0}
              className="btn-primary shrink-0"
              data-testid="signal-watchlist-form-submit"
            >
              {copy.formSubmit}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

/**
 * The watchlist panel: the alerts a set of watch rules raised, and the rules
 * themselves.
 *
 * Everything the panel shows is defensive. A repository name that is not a
 * legal `owner/repo` pair stays plain text, a broken figure becomes no
 * condition at all, and an unknown locale falls back to English.
 */
export const SignalWatchlistPanel = memo(SignalWatchlistPanelInner);
