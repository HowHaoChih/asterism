/**
 * GitHub sync budget: how much of the API quota is left, when it comes back, and whether the
 * next star sync fits into it.
 *
 * Pure and deterministic: the same snapshot, metadata and `now` give the same report. The report
 * holds numbers, timestamps and codes only. Nothing from the snapshot is passed on as text, so
 * neither a token nor an account name can reach the summary, whatever the input contains.
 *
 * The cost does not depend on the size of the library or of the payload: three known resources
 * are read by name, and the library is described by counts.
 */
import { ME_SYNC_MAX_PAGES } from "./github.ts";
import { DEFAULT_HYDRATE_MAX_REPOS, GRAPHQL_BATCH_SIZE } from "./graphql.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const SYNC_BUDGET_RESOURCES = ["core", "search", "graphql"] as const;
export type SyncBudgetResourceName = (typeof SYNC_BUDGET_RESOURCES)[number];

export type SyncBudgetStatus = "healthy" | "warning" | "critical";

/** Figures as GitHub or a cache reports them. Anything malformed counts as absent. */
export interface SyncBudgetResourceInput {
  limit?: number | string | null;
  remaining?: number | string | null;
  used?: number | string | null;
  /** Epoch seconds, epoch milliseconds or an ISO date. */
  resetAt?: number | string | Date | null;
}

export interface SyncBudgetSnapshot {
  resources: Partial<Record<SyncBudgetResourceName, SyncBudgetResourceInput | null>>;
  /** When the figures were read. */
  capturedAt?: number | string | Date | null;
  /** Whether a token was sent. A known REST limit decides over this flag. */
  authenticated?: boolean | null;
}

/** What the next sync has to cover, as counts. */
export interface SyncBudgetLocalMetadata {
  /** People whose stars are read. */
  trackedPeople?: number | null;
  /** Stars of the user's own account that are stored already; leave out without an account. */
  ownStars?: number | null;
  /** Projects in the library. */
  libraryRepos?: number | null;
  lastSyncedAt?: number | string | Date | null;
  /** Changes waiting to be sent to GitHub. */
  pendingWrites?: number | null;
  /** Changes that gave up. */
  failedWrites?: number | null;
}

/**
 * - `counting`: the reset lies ahead.
 * - `renewed`: the reset has passed since the figures were read, so the quota is full again.
 * - `unknown`: there is no usable reset time.
 */
export type SyncBudgetWindowState = "counting" | "renewed" | "unknown";

export interface SyncBudgetResourceReport {
  name: SyncBudgetResourceName;
  status: SyncBudgetStatus;
  /**
   * - `measured`: the figures are usable.
   * - `unavailable`: GitHub grants no quota at all (limit 0), such as GraphQL without a token.
   * - `unknown`: there are no usable figures.
   */
  availability: "measured" | "unavailable" | "unknown";
  limit: number | null;
  remaining: number | null;
  used: number | null;
  /** 0 to 100, rounded down, so 100 always means used up. Null when it cannot be told. */
  usedPercent: number | null;
  windowState: SyncBudgetWindowState;
  resetAt: string | null;
  secondsUntilReset: number | null;
  /** The reset time contradicts the clock of this device. */
  clockSkewed: boolean;
}

export interface SyncBudgetPlan {
  /** REST requests the next sync is likely to need. */
  coreRequests: number;
  graphqlPoints: number;
  /** Null when the remaining quota is unknown. */
  fits: boolean | null;
  /** How many quota windows the sync needs from a full quota on; null without a limit. */
  windowsNeeded: number | null;
}

export type SyncBudgetReason =
  | "no_data"
  | "exhausted"
  | "sync_does_not_fit"
  | "running_low"
  | "renewed"
  | "healthy";

export type SyncBudgetActionCode =
  | "refresh_figures"
  | "wait_for_reset"
  | "save_quota"
  | "add_token"
  | "split_sync"
  | "pace_search"
  | "retry_failed_writes"
  | "sync_now";

export interface SyncBudgetAction {
  code: SyncBudgetActionCode;
  /** The action in the language of the report. */
  text: string;
}

export interface SyncBudgetReport {
  locale: SupportedLocale;
  status: SyncBudgetStatus;
  reason: SyncBudgetReason;
  /** One sentence in the language of the report. */
  headline: string;
  evaluatedAt: string;
  capturedAt: string | null;
  /** Age of the figures; 0 when they claim to come from the future. */
  ageSeconds: number | null;
  /** The figures are too old to rely on. */
  stale: boolean;
  authenticated: boolean | null;
  /** Always core, search and graphql, in this order. */
  resources: SyncBudgetResourceReport[];
  /** Null without local metadata. */
  plan: SyncBudgetPlan | null;
  lastSyncedAt: string | null;
  pendingWrites: number;
  failedWrites: number;
  /** Most urgent first; empty when there is nothing to do or to sync. */
  actions: SyncBudgetAction[];
}

export interface SyncBudgetOptions {
  /** zh-TW / zh-CN / en / ja / ko; anything else falls back to en. */
  locale?: string | null;
  /** For deterministic results. Defaults to the current time. */
  now?: number | string | Date;
  local?: SyncBudgetLocalMetadata | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const SYNC_BUDGET_WARNING_PERCENT = 70;
export const SYNC_BUDGET_CRITICAL_PERCENT = 90;
/** Figures older than this should be read again. */
export const SYNC_BUDGET_STALE_SECONDS = 15 * 60;

/** Length of one quota window. */
const WINDOW_SECONDS: Record<SyncBudgetResourceName, number> = {
  core: 3600,
  search: 60,
  graphql: 3600,
};
/** GitHub's REST limit per hour for requests without a token. */
const ANONYMOUS_CORE_LIMIT = 60;
/** A reset may lie this far beyond the window before the clock is considered wrong. */
const SKEW_TOLERANCE_SECONDS = 300;
/** Reading takes a moment, so a window may end just before the figures are stamped. */
const CAPTURE_TOLERANCE_MS = 5_000;
const MAX_COUNT = 1_000_000_000;
const MAX_DATE_MS = 8.64e15;
/** Numbers below this are epoch seconds; as milliseconds they would lie before March 1973. */
const SECONDS_BELOW = 1e11;

const SEVERITY: Record<SyncBudgetStatus, number> = { healthy: 0, warning: 1, critical: 2 };

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

export interface SyncBudgetCopy {
  title: string;
  status: Record<SyncBudgetStatus, string>;
  resource: Record<SyncBudgetResourceName, string>;
  headline: Record<SyncBudgetReason, string>;
  /** A duration in whole minutes; 0 means less than one. */
  minutes: (n: number) => string;
  resetsIn: (duration: string) => string;
  renewed: string;
  resetUnknown: string;
  unavailable: string;
  unknown: string;
  plan: (requests: string, points: string) => string;
  planFits: string;
  planDoesNotFit: string;
  action: {
    refresh_figures: string;
    wait_for_reset: (duration: string | null) => string;
    save_quota: string;
    add_token: string;
    split_sync: (windows: string) => string;
    pace_search: string;
    retry_failed_writes: (count: string) => string;
    sync_now: string;
  };
  /** Labels of the exported summary. */
  summary: {
    status: string;
    evaluatedAt: string;
    capturedAt: string;
    access: string;
    withToken: string;
    withoutToken: string;
    quota: string;
    columns: [resource: string, remaining: string, limit: string, used: string, reset: string];
    nextSync: string;
    lastSync: string;
    pendingWrites: string;
    failedWrites: string;
    actions: string;
    privacy: string;
  };
}

const COPY: Record<SupportedLocale, SyncBudgetCopy> = {
  "zh-TW": {
    title: "GitHub 同步額度",
    status: { healthy: "充足", warning: "偏低", critical: "告急" },
    resource: { core: "REST API", search: "搜尋", graphql: "GraphQL" },
    headline: {
      no_data: "還沒有可用的額度數字。",
      exhausted: "額度已經用完，要等下次重置才能繼續同步。",
      sync_does_not_fit: "剩下的額度可能不夠完成下一次同步。",
      running_low: "有一項額度快用完了。",
      renewed: "上次讀取之後額度已經重置。",
      healthy: "額度充足，可以放心同步。",
    },
    minutes: (n) => (n < 1 ? "不到 1 分鐘" : `${n} 分鐘`),
    resetsIn: (d) => `${d}後重置`,
    renewed: "已重置，請重新讀取",
    resetUnknown: "重置時間不明",
    unavailable: "目前的連線方式沒有這項額度",
    unknown: "沒有資料",
    plan: (r, p) => `大約需要 ${r} 次 REST 請求和 ${p} 點 GraphQL 額度。`,
    planFits: "目前的額度足夠。",
    planDoesNotFit: "超過目前剩下的額度。",
    action: {
      refresh_figures: "重新讀取額度，目前的數字可能已經過時。",
      wait_for_reset: (d) => (d ? `等 ${d}，額度重置後再同步。` : "等額度重置後再同步，最多一小時。"),
      save_quota: "額度重置前，先避免額外的同步與大量檢查。",
      add_token: "加入 GitHub 權杖，每小時的 REST 額度就能從 60 次提高到 5,000 次。",
      split_sync: (n) =>
        `完整同步大約需要 ${n} 個額度週期。額度用完時會停下並保留已取得的資料，重置後再同步一次即可。`,
      pace_search: "先暫停搜尋與探索，搜尋額度每分鐘重置一次。",
      retry_failed_writes: (n) => `有 ${n} 筆變更沒有送到 GitHub，額度恢復後請重試。`,
      sync_now: "現在就可以同步。",
    },
    summary: {
      status: "狀態",
      evaluatedAt: "評估時間",
      capturedAt: "讀取時間",
      access: "連線方式",
      withToken: "使用權杖",
      withoutToken: "未使用權杖",
      quota: "額度",
      columns: ["項目", "剩餘", "上限", "已用", "重置"],
      nextSync: "下一次同步",
      lastSync: "上次同步",
      pendingWrites: "等待送出的變更",
      failedWrites: "送出失敗的變更",
      actions: "建議動作",
      privacy: "這份摘要不含權杖、帳號或專案名稱。",
    },
  },
  "zh-CN": {
    title: "GitHub 同步额度",
    status: { healthy: "充足", warning: "偏低", critical: "告急" },
    resource: { core: "REST API", search: "搜索", graphql: "GraphQL" },
    headline: {
      no_data: "还没有可用的额度数字。",
      exhausted: "额度已经用完，要等下次重置才能继续同步。",
      sync_does_not_fit: "剩下的额度可能不够完成下一次同步。",
      running_low: "有一项额度快用完了。",
      renewed: "上次读取之后额度已经重置。",
      healthy: "额度充足，可以放心同步。",
    },
    minutes: (n) => (n < 1 ? "不到 1 分钟" : `${n} 分钟`),
    resetsIn: (d) => `${d}后重置`,
    renewed: "已重置，请重新读取",
    resetUnknown: "重置时间未知",
    unavailable: "当前的连接方式没有这项额度",
    unknown: "没有数据",
    plan: (r, p) => `大约需要 ${r} 次 REST 请求和 ${p} 点 GraphQL 额度。`,
    planFits: "当前的额度足够。",
    planDoesNotFit: "超过当前剩下的额度。",
    action: {
      refresh_figures: "重新读取额度，当前的数字可能已经过时。",
      wait_for_reset: (d) => (d ? `等 ${d}，额度重置后再同步。` : "等额度重置后再同步，最多一小时。"),
      save_quota: "额度重置前，先避免额外的同步与大量检查。",
      add_token: "添加 GitHub 令牌，每小时的 REST 额度就能从 60 次提高到 5,000 次。",
      split_sync: (n) =>
        `完整同步大约需要 ${n} 个额度周期。额度用完时会停下并保留已获取的数据，重置后再同步一次即可。`,
      pace_search: "先暂停搜索与探索，搜索额度每分钟重置一次。",
      retry_failed_writes: (n) => `有 ${n} 条更改没有送到 GitHub，额度恢复后请重试。`,
      sync_now: "现在就可以同步。",
    },
    summary: {
      status: "状态",
      evaluatedAt: "评估时间",
      capturedAt: "读取时间",
      access: "连接方式",
      withToken: "使用令牌",
      withoutToken: "未使用令牌",
      quota: "额度",
      columns: ["项目", "剩余", "上限", "已用", "重置"],
      nextSync: "下一次同步",
      lastSync: "上次同步",
      pendingWrites: "等待发送的更改",
      failedWrites: "发送失败的更改",
      actions: "建议操作",
      privacy: "这份摘要不含令牌、账号或项目名称。",
    },
  },
  en: {
    title: "GitHub sync budget",
    status: { healthy: "Healthy", warning: "Low", critical: "Critical" },
    resource: { core: "REST API", search: "Search", graphql: "GraphQL" },
    headline: {
      no_data: "There are no usable quota figures yet.",
      exhausted: "The quota is used up. Syncing can continue after the next reset.",
      sync_does_not_fit: "The remaining quota may not be enough for the next sync.",
      running_low: "One of the quotas is running low.",
      renewed: "The quota has reset since it was last read.",
      healthy: "There is plenty of quota left for a sync.",
    },
    minutes: (n) => (n < 1 ? "less than a minute" : `${n} min`),
    resetsIn: (d) => `Resets in ${d}`,
    renewed: "Has reset, read it again",
    resetUnknown: "Reset time unknown",
    unavailable: "Not available with the current connection",
    unknown: "No data",
    plan: (r, p) => `Needs about ${r} REST requests and ${p} GraphQL points.`,
    planFits: "The current quota is enough.",
    planDoesNotFit: "That is more than what is left.",
    action: {
      refresh_figures: "Read the quota again. The figures shown may be out of date.",
      wait_for_reset: (d) =>
        d
          ? `Wait for the reset (${d}), then sync.`
          : "Wait for the quota to reset, an hour at most, then sync.",
      save_quota: "Put off extra syncs and large checks until the quota resets.",
      add_token: "Add a GitHub token. It raises the REST quota from 60 to 5,000 requests an hour.",
      split_sync: (n) =>
        `A full sync takes about ${n} quota windows. It stops when the quota runs out and keeps what it has, so sync again after the reset.`,
      pace_search: "Pause searching and discovery for a moment. The search quota resets every minute.",
      retry_failed_writes: (n) =>
        `Changes that did not reach GitHub: ${n}. Retry them once there is quota again.`,
      sync_now: "You can sync now.",
    },
    summary: {
      status: "Status",
      evaluatedAt: "Evaluated",
      capturedAt: "Figures read",
      access: "Connection",
      withToken: "With a token",
      withoutToken: "Without a token",
      quota: "Quota",
      columns: ["Resource", "Remaining", "Limit", "Used", "Reset"],
      nextSync: "Next sync",
      lastSync: "Last sync",
      pendingWrites: "Changes waiting to be sent",
      failedWrites: "Changes that failed",
      actions: "Recommended actions",
      privacy: "This summary contains no token, account name or project name.",
    },
  },
  ja: {
    title: "GitHub 同期の利用枠",
    status: { healthy: "余裕あり", warning: "残りわずか", critical: "危険" },
    resource: { core: "REST API", search: "検索", graphql: "GraphQL" },
    headline: {
      no_data: "利用枠の数値はまだありません。",
      exhausted: "利用枠を使い切りました。次のリセット後に同期を続けられます。",
      sync_does_not_fit: "残りの利用枠では次の同期に足りない可能性があります。",
      running_low: "残りが少ない利用枠があります。",
      renewed: "前回の読み取り後に利用枠がリセットされました。",
      healthy: "利用枠は十分に残っています。",
    },
    minutes: (n) => (n < 1 ? "1 分未満" : `${n} 分`),
    resetsIn: (d) => `リセットまで ${d}`,
    renewed: "リセット済み。もう一度読み取ってください",
    resetUnknown: "リセット時刻は不明",
    unavailable: "現在の接続方法では利用できません",
    unknown: "データなし",
    plan: (r, p) => `REST リクエスト約 ${r} 回と GraphQL 約 ${p} ポイントが必要です。`,
    planFits: "現在の利用枠で足ります。",
    planDoesNotFit: "残りの利用枠を超えています。",
    action: {
      refresh_figures: "利用枠をもう一度読み取ってください。表示中の数値は古い可能性があります。",
      wait_for_reset: (d) =>
        d ? `リセット（${d}）を待ってから同期してください。` : "利用枠のリセット（最長 1 時間）を待ってから同期してください。",
      save_quota: "利用枠がリセットされるまで、追加の同期や大量の確認は控えてください。",
      add_token: "GitHub トークンを追加すると、REST の利用枠が 1 時間 60 回から 5,000 回に増えます。",
      split_sync: (n) =>
        `すべての同期には約 ${n} 回分の利用枠が必要です。使い切ると停止し、取得済みのデータは残るので、リセット後にもう一度同期してください。`,
      pace_search: "検索と探索を少し控えてください。検索の利用枠は 1 分ごとにリセットされます。",
      retry_failed_writes: (n) => `GitHub に届かなかった変更が ${n} 件あります。利用枠が戻ったら再試行してください。`,
      sync_now: "今すぐ同期できます。",
    },
    summary: {
      status: "状態",
      evaluatedAt: "評価時刻",
      capturedAt: "読み取り時刻",
      access: "接続方法",
      withToken: "トークンあり",
      withoutToken: "トークンなし",
      quota: "利用枠",
      columns: ["項目", "残り", "上限", "使用率", "リセット"],
      nextSync: "次の同期",
      lastSync: "前回の同期",
      pendingWrites: "送信待ちの変更",
      failedWrites: "送信に失敗した変更",
      actions: "おすすめの対応",
      privacy: "この要約にトークン、アカウント名、プロジェクト名は含まれません。",
    },
  },
  ko: {
    title: "GitHub 동기화 한도",
    status: { healthy: "여유 있음", warning: "부족", critical: "위험" },
    resource: { core: "REST API", search: "검색", graphql: "GraphQL" },
    headline: {
      no_data: "아직 사용할 수 있는 한도 정보가 없습니다.",
      exhausted: "한도를 모두 사용했습니다. 다음 초기화 후 동기화를 계속할 수 있습니다.",
      sync_does_not_fit: "남은 한도가 다음 동기화에 부족할 수 있습니다.",
      running_low: "얼마 남지 않은 한도가 있습니다.",
      renewed: "마지막으로 읽은 뒤 한도가 초기화되었습니다.",
      healthy: "동기화할 한도가 충분합니다.",
    },
    minutes: (n) => (n < 1 ? "1분 미만" : `${n}분`),
    resetsIn: (d) => `초기화까지 ${d}`,
    renewed: "초기화됨, 다시 읽어 주세요",
    resetUnknown: "초기화 시각을 알 수 없음",
    unavailable: "현재 연결 방식에서는 사용할 수 없음",
    unknown: "데이터 없음",
    plan: (r, p) => `REST 요청 약 ${r}회와 GraphQL 약 ${p}포인트가 필요합니다.`,
    planFits: "현재 한도로 충분합니다.",
    planDoesNotFit: "남은 한도를 넘습니다.",
    action: {
      refresh_figures: "한도를 다시 읽으세요. 표시된 수치가 오래되었을 수 있습니다.",
      wait_for_reset: (d) =>
        d ? `초기화(${d})를 기다린 뒤 동기화하세요.` : "한도가 초기화될 때까지(최대 1시간) 기다린 뒤 동기화하세요.",
      save_quota: "한도가 초기화될 때까지 추가 동기화와 대량 확인은 미루세요.",
      add_token: "GitHub 토큰을 추가하면 REST 한도가 시간당 60회에서 5,000회로 늘어납니다.",
      split_sync: (n) =>
        `전체 동기화에는 한도 주기가 약 ${n}번 필요합니다. 한도를 다 쓰면 멈추고 가져온 데이터는 유지되므로, 초기화 후 다시 동기화하세요.`,
      pace_search: "검색과 탐색을 잠시 멈추세요. 검색 한도는 1분마다 초기화됩니다.",
      retry_failed_writes: (n) => `GitHub에 반영되지 않은 변경이 ${n}건 있습니다. 한도가 회복되면 다시 시도하세요.`,
      sync_now: "지금 동기화할 수 있습니다.",
    },
    summary: {
      status: "상태",
      evaluatedAt: "평가 시각",
      capturedAt: "읽은 시각",
      access: "연결 방식",
      withToken: "토큰 사용",
      withoutToken: "토큰 없음",
      quota: "한도",
      columns: ["항목", "남음", "최대", "사용률", "초기화"],
      nextSync: "다음 동기화",
      lastSync: "마지막 동기화",
      pendingWrites: "전송 대기 중인 변경",
      failedWrites: "전송에 실패한 변경",
      actions: "권장 조치",
      privacy: "이 요약에는 토큰, 계정 이름, 프로젝트 이름이 포함되지 않습니다.",
    },
  },
};

/** The texts of a locale, English for anything unknown. */
export function syncBudgetCopy(locale?: string | null): SyncBudgetCopy {
  return COPY[normalizeLocale(locale, "en")];
}

// ---------------------------------------------------------------------------
// Reading untrusted values
// ---------------------------------------------------------------------------

/** A finite number, or null. Digit strings are accepted because headers carry them. */
function toNumber(value: unknown): number | null {
  if (typeof value === "string") {
    return /^\s*-?\d{1,20}(?:\.\d{1,20})?\s*$/.test(value) ? Number(value) : null;
  }
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A whole count from 0 on; negative figures count as 0. */
function toCount(value: unknown): number | null {
  const n = toNumber(value);
  return n === null ? null : Math.min(MAX_COUNT, Math.max(0, Math.floor(n)));
}

function toMs(value: unknown): number | null {
  let ms: number | null;
  if (value instanceof Date) ms = value.getTime();
  else {
    ms = toNumber(value);
    if (ms !== null && ms < SECONDS_BELOW) ms *= 1000;
    if (ms === null && typeof value === "string" && value.length <= 40) ms = Date.parse(value);
  }
  return ms !== null && ms > 0 && ms <= MAX_DATE_MS ? ms : null;
}

const toIso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * Reads the body of `GET /rate_limit`. Only the figures of the three known resources are kept.
 * Returns null when there are none.
 */
export function parseGitHubRateLimit(
  payload: unknown,
  meta: Pick<SyncBudgetSnapshot, "capturedAt" | "authenticated"> = {},
): SyncBudgetSnapshot | null {
  if (!isRecord(payload)) return null;
  const listed = isRecord(payload.resources) ? payload.resources : {};
  const resources: SyncBudgetSnapshot["resources"] = {};
  for (const name of SYNC_BUDGET_RESOURCES) {
    // `rate` is the older, REST-only form of the same figures.
    const raw = listed[name] ?? (name === "core" ? payload.rate : undefined);
    if (!isRecord(raw)) continue;
    const entry = {
      limit: toNumber(raw.limit),
      remaining: toNumber(raw.remaining),
      used: toNumber(raw.used),
      resetAt: toNumber(raw.reset),
    };
    if (entry.limit === null && entry.remaining === null) continue;
    resources[name] = entry;
  }
  return Object.keys(resources).length > 0 ? { resources, ...meta } : null;
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/** Fills in what the other figures imply. When they contradict each other, `remaining` wins. */
function readQuota(input: SyncBudgetResourceInput | null | undefined) {
  const rawLimit = toNumber(input?.limit);
  let limit = rawLimit !== null && rawLimit >= 0 ? toCount(rawLimit) : null;
  let remaining = toCount(input?.remaining);
  let used = toCount(input?.used);
  if (limit === null && remaining !== null && used !== null) limit = remaining + used;
  if (limit !== null) {
    if (remaining === null && used !== null) remaining = Math.max(0, limit - used);
    if (remaining !== null) {
      remaining = Math.min(remaining, limit);
      used = limit - remaining;
    }
  }
  return { limit, remaining, used };
}

function readWindow(
  name: SyncBudgetResourceName,
  resetMs: number | null,
  capturedMs: number | null,
  nowMs: number,
): Pick<SyncBudgetResourceReport, "windowState" | "resetAt" | "secondsUntilReset" | "clockSkewed"> {
  const unknown = { windowState: "unknown", resetAt: null, secondsUntilReset: null } as const;
  if (resetMs === null) return { ...unknown, clockSkewed: false };
  const seconds = Math.ceil((resetMs - nowMs) / 1000);
  if (seconds <= 0) {
    // A window that was over before it was read says more about the clock than about the quota.
    if (capturedMs !== null && resetMs < capturedMs - CAPTURE_TOLERANCE_MS) {
      return { ...unknown, clockSkewed: true };
    }
    return {
      windowState: "renewed",
      resetAt: toIso(resetMs),
      secondsUntilReset: 0,
      clockSkewed: false,
    };
  }
  const longest = WINDOW_SECONDS[name];
  const clockSkewed = seconds > longest + SKEW_TOLERANCE_SECONDS;
  // No window is longer than this, so the reset comes at that time at the latest.
  const wait = Math.min(seconds, longest);
  return {
    windowState: "counting",
    resetAt: toIso(wait === seconds ? resetMs : nowMs + wait * 1000),
    secondsUntilReset: wait,
    clockSkewed,
  };
}

function evaluateResource(
  name: SyncBudgetResourceName,
  input: SyncBudgetResourceInput | null | undefined,
  capturedMs: number | null,
  nowMs: number,
): SyncBudgetResourceReport {
  let { limit, remaining, used } = readQuota(input);
  const window = readWindow(name, toMs(input?.resetAt), capturedMs, nowMs);
  const base = { name, ...window };
  if (limit === 0) {
    return { ...base, status: "healthy", availability: "unavailable", limit, remaining: 0, used: 0, usedPercent: null };
  }
  if (remaining === null) {
    return { ...base, status: "healthy", availability: "unknown", limit, remaining, used: null, usedPercent: null };
  }
  if (window.windowState === "renewed" && limit !== null) {
    remaining = limit;
    used = 0;
  }
  const usedPercent =
    limit === null ? null : Math.min(100, Math.max(0, Math.floor(((limit - remaining) / limit) * 100)));
  const status: SyncBudgetStatus =
    window.windowState === "renewed"
      ? "healthy"
      : remaining === 0 || (usedPercent ?? 0) >= SYNC_BUDGET_CRITICAL_PERCENT
        ? "critical"
        : (usedPercent ?? 0) >= SYNC_BUDGET_WARNING_PERCENT
          ? "warning"
          : "healthy";
  return { ...base, status, availability: "measured", limit, remaining, used, usedPercent };
}

/**
 * Estimates the next star sync: one request for the followed accounts, the pages of the own
 * stars, and stars plus organizations of every tracked person. Pages that GitHub answers from
 * its cache cost nothing, so the real number is often lower.
 */
function planSync(
  local: SyncBudgetLocalMetadata,
  core: SyncBudgetResourceReport,
  authenticated: boolean | null,
): SyncBudgetPlan {
  const people = toCount(local.trackedPeople) ?? 0;
  const ownStars = toCount(local.ownStars);
  let coreRequests = people * 2 + (toCount(local.pendingWrites) ?? 0);
  if (ownStars !== null) {
    // Without a token, and once the library is complete, only the newest page is read.
    const complete = authenticated === false || ownStars >= ME_SYNC_MAX_PAGES * 100;
    coreRequests += 1 + (complete ? 1 : Math.max(1, Math.ceil(ownStars / 100)));
  }
  const library = toCount(local.libraryRepos) ?? 0;
  // Own stars that are read again only need their security policy, the others a full refresh.
  const reread =
    ownStars !== null && ownStars < ME_SYNC_MAX_PAGES * 100 ? Math.min(ownStars, library) : 0;
  const batches = (repos: number) =>
    Math.ceil(Math.min(repos, DEFAULT_HYDRATE_MAX_REPOS) / GRAPHQL_BATCH_SIZE);
  const graphqlPoints =
    authenticated === false
      ? 0
      : Math.ceil(people / GRAPHQL_BATCH_SIZE) + batches(library - reread) + batches(reread);
  return {
    coreRequests,
    graphqlPoints,
    fits: core.remaining === null ? null : coreRequests <= core.remaining,
    windowsNeeded: core.limit ? Math.max(1, Math.ceil(coreRequests / core.limit)) : null,
  };
}

const count = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

/** Whole minutes, rounded up so that nobody comes back too early; 0 below one minute. */
const minutesUntil = (seconds: number) => (seconds < 60 ? 0 : Math.ceil(seconds / 60));

function actionText(copy: SyncBudgetCopy, code: SyncBudgetActionCode, report: SyncBudgetFacts): string {
  switch (code) {
    case "wait_for_reset": {
      const seconds = waitSeconds(report);
      return copy.action.wait_for_reset(seconds === null ? null : copy.minutes(minutesUntil(seconds)));
    }
    case "split_sync":
      return copy.action.split_sync(count(report.plan?.windowsNeeded ?? 1));
    case "retry_failed_writes":
      return copy.action.retry_failed_writes(count(report.failedWrites));
    default:
      return copy.action[code];
  }
}

type SyncBudgetFacts = Pick<SyncBudgetReport, "resources" | "plan" | "failedWrites">;

/** How long until every quota that holds back a sync is full again; null when it is unknown. */
function waitSeconds({ resources, plan }: SyncBudgetFacts): number | null {
  const blocking = resources.filter(
    ({ name, status }) =>
      name !== "search" && (status === "critical" || (name === "core" && plan?.fits === false)),
  );
  const waits = blocking.map(({ secondsUntilReset }) => secondsUntilReset);
  return waits.length === 0 || waits.includes(null) ? null : Math.max(...(waits as number[]));
}

/** Turns a quota snapshot into a health report. Never throws on malformed figures. */
export function evaluateGitHubSyncBudget(
  snapshot: SyncBudgetSnapshot | null | undefined,
  options: SyncBudgetOptions = {},
): SyncBudgetReport {
  const locale = normalizeLocale(options.locale, "en");
  const copy = COPY[locale];
  const nowMs = toMs(options.now) ?? Date.now();
  const givenCapture = toMs(snapshot?.capturedAt);
  // Figures cannot be newer than now; the device clock was set back in between.
  const capturedMs = givenCapture === null ? null : Math.min(givenCapture, nowMs);
  const ageSeconds = capturedMs === null ? null : Math.floor((nowMs - capturedMs) / 1000);

  const resources = SYNC_BUDGET_RESOURCES.map((name) =>
    evaluateResource(name, snapshot?.resources?.[name], capturedMs, nowMs),
  );
  const [core, search, graphql] = resources;
  const measured = resources.some(({ availability }) => availability === "measured");
  const authenticated = core.limit
    ? core.limit > ANONYMOUS_CORE_LIMIT
    : typeof snapshot?.authenticated === "boolean"
      ? snapshot.authenticated
      : null;

  const local = options.local ?? null;
  const plan = local ? planSync(local, core, authenticated) : null;
  const failedWrites = toCount(local?.failedWrites) ?? 0;

  const hourly = [core, graphql];
  const exhausted = hourly.some(({ availability, remaining }) => availability === "measured" && remaining === 0);
  // Search is back within a minute, so on its own it never makes the budget critical.
  const levels: SyncBudgetStatus[] = [
    ...hourly.map(({ status }) => status),
    search.status === "healthy" ? "healthy" : "warning",
    plan?.fits === false || !measured ? "warning" : "healthy",
  ];
  const status = levels.reduce((worst, next) => (SEVERITY[next] > SEVERITY[worst] ? next : worst));
  const renewed = hourly.some(({ windowState }) => windowState === "renewed");
  const stale = renewed || (ageSeconds !== null && ageSeconds > SYNC_BUDGET_STALE_SECONDS);
  const reason: SyncBudgetReason = !measured
    ? "no_data"
    : exhausted
      ? "exhausted"
      : plan?.fits === false
        ? "sync_does_not_fit"
        : status !== "healthy"
          ? "running_low"
          : renewed
            ? "renewed"
            : "healthy";

  const overOneWindow = plan?.fits === false && (plan.windowsNeeded ?? 1) > 1;
  const codes: SyncBudgetActionCode[] = [];
  if (!measured || stale) codes.push("refresh_figures");
  if (
    hourly.some((resource) => resource.status === "critical") ||
    // From an untouched quota, waiting would not make the sync fit either.
    (plan?.fits === false && !(overOneWindow && core.used === 0))
  ) {
    codes.push("wait_for_reset");
  } else if (hourly.some((resource) => resource.status === "warning")) {
    codes.push("save_quota");
  }
  if (authenticated === false) codes.push("add_token");
  if (overOneWindow) codes.push("split_sync");
  if (search.status !== "healthy") codes.push("pace_search");
  if (failedWrites > 0) codes.push("retry_failed_writes");
  if (plan && reason === "healthy" && !stale) codes.push("sync_now");

  const facts: SyncBudgetFacts = { resources, plan, failedWrites };
  return {
    locale,
    status,
    reason,
    headline: copy.headline[reason],
    evaluatedAt: new Date(nowMs).toISOString(),
    capturedAt: toIso(capturedMs),
    ageSeconds,
    stale,
    authenticated,
    ...facts,
    lastSyncedAt: toIso(toMs(local?.lastSyncedAt)),
    pendingWrites: toCount(local?.pendingWrites) ?? 0,
    actions: codes.map((code) => ({ code, text: actionText(copy, code, facts) })),
  };
}

// ---------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------

/** "Resets in 12 min", or why there is no countdown. */
export function describeSyncBudgetReset(
  resource: SyncBudgetResourceReport,
  locale?: string | null,
): string {
  const copy = syncBudgetCopy(locale);
  if (resource.availability === "unavailable") return copy.unavailable;
  if (resource.availability === "unknown") return copy.unknown;
  if (resource.windowState === "renewed") return copy.renewed;
  if (resource.secondsUntilReset === null) return copy.resetUnknown;
  return copy.resetsIn(copy.minutes(minutesUntil(resource.secondsUntilReset)));
}

/** What the next sync needs, and whether the quota covers it. */
export function describeSyncBudgetPlan(plan: SyncBudgetPlan, locale?: string | null): string {
  const copy = syncBudgetCopy(locale);
  const need = copy.plan(count(plan.coreRequests), count(plan.graphqlPoints));
  if (plan.fits === null) return need;
  // Chinese and Japanese sentences follow each other without a space.
  const gap = /^(?:zh|ja)/.test(normalizeLocale(locale, "en")) ? "" : " ";
  return `${need}${gap}${plan.fits ? copy.planFits : copy.planDoesNotFit}`;
}

/** 2026-12-24 10:42 UTC. The summary is read elsewhere, so it names the time zone. */
const utcMinute = (iso: string | null) => {
  const ms = toMs(iso);
  return ms === null ? "—" : `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
};

export interface SyncBudgetSummaryOptions {
  /** Defaults to the language of the report. */
  locale?: string | null;
  /** Defaults to markdown. */
  format?: "markdown" | "text";
}

/**
 * The report as a document to share. It is built from the numbers and codes of the report, never
 * from its texts, and names no account, project or token.
 */
export function formatSyncBudgetSummary(
  report: SyncBudgetReport,
  options: SyncBudgetSummaryOptions = {},
): string {
  const locale = normalizeLocale(options.locale ?? report.locale, "en");
  const copy = COPY[locale];
  const label = copy.summary;
  const markdown = options.format !== "text";
  const heading = (level: number, text: string) => (markdown ? `${"#".repeat(level)} ${text}` : text);
  const figure = (n: number | null) => {
    const safe = toCount(n);
    return safe === null ? "—" : count(safe);
  };

  const lines = [
    heading(1, copy.title),
    "",
    `- ${label.status}: ${copy.status[report.status]} · ${copy.headline[report.reason]}`,
    `- ${label.evaluatedAt}: ${utcMinute(report.evaluatedAt)}`,
    `- ${label.capturedAt}: ${utcMinute(report.capturedAt)}`,
  ];
  if (report.authenticated !== null) {
    lines.push(`- ${label.access}: ${report.authenticated ? label.withToken : label.withoutToken}`);
  }

  lines.push("", heading(2, label.quota), "");
  if (markdown) lines.push(`| ${label.columns.join(" | ")} |`, "| --- | ---: | ---: | ---: | --- |");
  for (const resource of report.resources) {
    const percent = toCount(resource.usedPercent);
    const reset =
      resource.windowState === "counting" && resource.availability === "measured"
        ? `${describeSyncBudgetReset(resource, locale)} (${utcMinute(resource.resetAt)})`
        : describeSyncBudgetReset(resource, locale);
    const cells = [
      copy.resource[resource.name],
      figure(resource.remaining),
      figure(resource.limit),
      percent === null ? "—" : `${Math.min(100, percent)}%`,
      reset,
    ];
    lines.push(
      markdown
        ? `| ${cells.join(" | ")} |`
        : `- ${cells[0]}: ${cells
            .slice(1)
            .map((cell, i) => `${label.columns[i + 1]} ${cell}`)
            .join(", ")}`,
    );
  }

  if (report.plan) {
    lines.push("", heading(2, label.nextSync), "", `- ${describeSyncBudgetPlan(report.plan, locale)}`);
    if (report.lastSyncedAt) lines.push(`- ${label.lastSync}: ${utcMinute(report.lastSyncedAt)}`);
    if (report.pendingWrites > 0) lines.push(`- ${label.pendingWrites}: ${figure(report.pendingWrites)}`);
    if (report.failedWrites > 0) lines.push(`- ${label.failedWrites}: ${figure(report.failedWrites)}`);
  }
  if (report.actions.length > 0) {
    lines.push("", heading(2, label.actions), "");
    report.actions.forEach(({ code }, i) => lines.push(`${i + 1}. ${actionText(copy, code, report)}`));
  }
  lines.push("", label.privacy);
  return `${lines.join("\n")}\n`;
}

/** File name of the summary: a fixed name plus the UTC date of the report. */
export function syncBudgetFilename(
  report: Pick<SyncBudgetReport, "evaluatedAt">,
  format: "markdown" | "text" = "markdown",
): string {
  const ms = toMs(report.evaluatedAt);
  const date = ms === null ? "" : `-${new Date(ms).toISOString().slice(0, 10).replace(/[^\d-]/g, "")}`;
  return `asterism-github-budget${date}.${format === "text" ? "txt" : "md"}`;
}
