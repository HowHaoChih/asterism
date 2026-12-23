import { useMemo } from "react";
import { CaretDown, CaretUp, Check, Star } from "@phosphor-icons/react";

/* ============================================================================
 * OnboardingChecklistCard — 五步上手進度引導卡
 *
 *  - Zero external dependencies beyond React and the in-repo Phosphor icons.
 *  - Fully controlled: the card owns no state, the host owns `completed`,
 *    `collapsed` and `dismissed`, and calls back through the props.
 *  - Every visible string is bundled for zh-TW / zh-CN / en / ja / ko, so the
 *    card never mutates the shared i18n table.
 *  - Storage access is guarded: private-mode quota errors and SecurityError
 *    never break the interface.
 * ========================================================================== */

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type OnboardingStepId =
  | "connect_github"
  | "follow_curators"
  | "try_zen_triage"
  | "try_command_search"
  | "create_passport_or_backup";

/** The five steps, in the order a new user should walk them. */
export const ONBOARDING_STEP_IDS: readonly OnboardingStepId[] = [
  "connect_github",
  "follow_curators",
  "try_zen_triage",
  "try_command_search",
  "create_passport_or_backup",
];

export const ONBOARDING_TOTAL_STEPS = ONBOARDING_STEP_IDS.length;

export const ONBOARDING_STORAGE_KEY = "asterism:onboarding-checklist";

export interface OnboardingProgressState {
  dismissed: boolean;
  collapsed: boolean;
  completedSteps: Record<OnboardingStepId, boolean>;
}

export interface OnboardingChecklistCardProps {
  /** Which steps are already done. Anything missing counts as "not done". */
  completed: Partial<Record<OnboardingStepId, boolean>>;
  /** A dismissed card renders nothing at all. */
  dismissed?: boolean;
  /** A collapsed card shrinks to one quiet progress line. */
  collapsed?: boolean;
  locale?: string;
  /** Fired by every step action button with the step it belongs to. */
  onActionStep: (stepId: OnboardingStepId) => void;
  /** Fired by the collapse / expand toggle. */
  onToggleCollapse?: () => void;
  /** Fired by the hide controls: the card should stop showing for good. */
  onDismiss: () => void;
  className?: string;
}

/* -------------------------------------------------------------------------- */
/* Persistence helpers                                                        */
/* -------------------------------------------------------------------------- */

function defaultStorage(): Storage | null {
  try {
    const candidate = (globalThis as { localStorage?: Storage }).localStorage;
    return candidate ?? null;
  } catch {
    // Touching localStorage can throw SecurityError in hardened contexts.
    return null;
  }
}

export function createDefaultOnboardingState(): OnboardingProgressState {
  return {
    dismissed: false,
    collapsed: false,
    completedSteps: {
      connect_github: false,
      follow_curators: false,
      try_zen_triage: false,
      try_command_search: false,
      create_passport_or_backup: false,
    },
  };
}

/**
 * Keeps only the five known step ids with boolean values. Unknown keys
 * (including `__proto__`) are dropped, so a hostile or corrupted payload can
 * never reach the object prototype.
 */
function sanitizeCompletedSteps(input: unknown): Record<OnboardingStepId, boolean> {
  const safe = createDefaultOnboardingState().completedSteps;
  if (!input || typeof input !== "object" || Array.isArray(input)) return safe;
  const source = input as Record<string, unknown>;
  for (const id of ONBOARDING_STEP_IDS) {
    const value = source[id];
    if (typeof value === "boolean") safe[id] = value;
  }
  return safe;
}

function sanitizeState(state: OnboardingProgressState): OnboardingProgressState {
  return {
    dismissed: state?.dismissed === true,
    collapsed: state?.collapsed === true,
    completedSteps: sanitizeCompletedSteps(state?.completedSteps),
  };
}

/**
 * Reads the persisted checklist. Any failure — no storage, a throwing
 * storage, broken JSON, a payload of the wrong shape — safely falls back to a
 * fresh, empty checklist.
 */
export function readOnboardingState(
  storage?: Pick<Storage, "getItem"> | null,
): OnboardingProgressState {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return createDefaultOnboardingState();

  let raw: string | null = null;
  try {
    raw = target.getItem(ONBOARDING_STORAGE_KEY);
  } catch {
    return createDefaultOnboardingState();
  }
  if (typeof raw !== "string" || raw.length === 0) {
    return createDefaultOnboardingState();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createDefaultOnboardingState();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return createDefaultOnboardingState();
  }

  const record = parsed as Record<string, unknown>;
  return {
    dismissed: record.dismissed === true,
    collapsed: record.collapsed === true,
    completedSteps: sanitizeCompletedSteps(record.completedSteps),
  };
}

/**
 * Persists the checklist. Storage failures (quota, private mode, a throwing
 * stub) are swallowed so the interface never breaks.
 */
export function writeOnboardingState(
  state: OnboardingProgressState,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return;
  try {
    target.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(sanitizeState(state)));
  } catch {
    // Persistence is best-effort; the UI keeps working without it.
  }
}

/* -------------------------------------------------------------------------- */
/* Bundled i18n (zh-TW / zh-CN / en / ja / ko)                                 */
/* -------------------------------------------------------------------------- */

export type OnboardingLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const ONBOARDING_LOCALES: readonly OnboardingLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export const ONBOARDING_LOCALE_FALLBACK: OnboardingLocale = "en";

export interface OnboardingStepCopy {
  title: string;
  description: string;
  action: string;
}

export interface OnboardingMessages {
  title: string;
  subtitle: string;
  /** Progress text with `{done}` and `{total}` placeholders. */
  progress: string;
  progressLabel: string;
  expand: string;
  collapse: string;
  hide: string;
  done: string;
  celebrationTitle: string;
  celebrationBody: string;
  celebrationHide: string;
  steps: Record<OnboardingStepId, OnboardingStepCopy>;
}

export const ONBOARDING_MESSAGES: Record<OnboardingLocale, OnboardingMessages> = {
  "zh-TW": {
    title: "五步上手",
    subtitle: "照著順序走，五個超能力就位。",
    progress: "{done}/{total} 步完成",
    progressLabel: "上手進度",
    expand: "展開",
    collapse: "收合",
    hide: "隱藏",
    done: "已完成",
    celebrationTitle: "五步都走完了",
    celebrationBody: "品味護照、分診與搜尋都歸位，剩下的交給你。",
    celebrationHide: "永久隱藏此卡",
    steps: {
      connect_github: {
        title: "連接 GitHub 帳號",
        description: "接上星標與追蹤，品味護照立刻有真實資料。",
        action: "連接 GitHub",
      },
      follow_curators: {
        title: "追蹤 3 位伯樂",
        description: "先追蹤三位策展人，Explore 才會有可看的共鳴。",
        action: "挑伯樂",
      },
      try_zen_triage: {
        title: "試一次 Zen 專注分診",
        description: "按 F 進入分診，一次一個，專注比清單快。",
        action: "開始分診",
      },
      try_command_search: {
        title: "試 Cmd+K 語意搜尋",
        description: "一句話或一個縮寫就能找專案，不必逐頁滑。",
        action: "打開搜尋",
      },
      create_passport_or_backup: {
        title: "產生品味護照或備份",
        description: "一鍵產出你的開源品味護照，或先留一份本地備份。",
        action: "生成護照",
      },
    },
  },
  "zh-CN": {
    title: "五步上手",
    subtitle: "按顺序走完，五个超能力就位。",
    progress: "{done}/{total} 步完成",
    progressLabel: "上手进度",
    expand: "展开",
    collapse: "收起",
    hide: "隐藏",
    done: "已完成",
    celebrationTitle: "五步都走完了",
    celebrationBody: "品味护照、分诊与搜索都归位，剩下的交给你。",
    celebrationHide: "永久隐藏此卡",
    steps: {
      connect_github: {
        title: "连接 GitHub 账号",
        description: "接上星标与关注，品味护照立刻有真实数据。",
        action: "连接 GitHub",
      },
      follow_curators: {
        title: "关注 3 位伯乐",
        description: "先关注三位策展人，Explore 才有可看的共鸣。",
        action: "挑伯乐",
      },
      try_zen_triage: {
        title: "试一次 Zen 专注分诊",
        description: "按 F 进入分诊，一次一个，专注比清单快。",
        action: "开始分诊",
      },
      try_command_search: {
        title: "试 Cmd+K 语义搜索",
        description: "一句话或一个缩写就能找到项目，不必逐页滑。",
        action: "打开搜索",
      },
      create_passport_or_backup: {
        title: "生成品味护照或备份",
        description: "一键生成你的开源品味护照，或先留一份本地备份。",
        action: "生成护照",
      },
    },
  },
  en: {
    title: "Start in five steps",
    subtitle: "Follow the order and five superpowers switch on.",
    progress: "{done}/{total} steps done",
    progressLabel: "Onboarding progress",
    expand: "Expand",
    collapse: "Collapse",
    hide: "Hide",
    done: "Done",
    celebrationTitle: "All five steps done",
    celebrationBody: "Passport, triage and search are in place. The rest is yours.",
    celebrationHide: "Hide this card for good",
    steps: {
      connect_github: {
        title: "Connect your GitHub account",
        description: "Link stars and follows so your taste passport has real data.",
        action: "Connect GitHub",
      },
      follow_curators: {
        title: "Follow 3 tastemakers",
        description: "Follow three curators and Explore fills with shared taste.",
        action: "Pick tastemakers",
      },
      try_zen_triage: {
        title: "Try Zen focus triage",
        description: "Press F to triage one repo at a time — focus beats a list.",
        action: "Start triage",
      },
      try_command_search: {
        title: "Try Cmd+K semantic search",
        description: "Ask in a sentence or type a shorthand instead of scrolling pages.",
        action: "Open search",
      },
      create_passport_or_backup: {
        title: "Create a passport or backup",
        description: "Generate your open-source taste passport, or take a local backup.",
        action: "Make a passport",
      },
    },
  },
  ja: {
    title: "5ステップで開始",
    subtitle: "順番に試すと、5つのスーパーパワーが立ち上がります。",
    progress: "{done}/{total} ステップ完了",
    progressLabel: "オンボーディングの進捗",
    expand: "展開",
    collapse: "折りたたむ",
    hide: "隠す",
    done: "完了",
    celebrationTitle: "5ステップすべて完了",
    celebrationBody: "パスポート・トリアージ・検索が揃いました。あとはあなた次第です。",
    celebrationHide: "このカードを完全に隠す",
    steps: {
      connect_github: {
        title: "GitHub アカウントを接続",
        description: "スターとフォローをつなげれば、タイムパポートに実データが入ります。",
        action: "GitHub に接続",
      },
      follow_curators: {
        title: "キュレーターを3人フォロー",
        description: "3人フォローすると Explore に共鳴が生まれます。",
        action: "キュレーターを選ぶ",
      },
      try_zen_triage: {
        title: "Zen 集中トリアージを試す",
        description: "F キーで1件ずつ。リストより集中のほうが速いです。",
        action: "トリアージを始める",
      },
      try_command_search: {
        title: "Cmd+K 意味検索を試す",
        description: "一文か略語で探せます。ページをスクロールする必要なし。",
        action: "検索を開く",
      },
      create_passport_or_backup: {
        title: "パスポートかバックアップを作る",
        description: "オープソースの味覚パスポートを生成、またはローカル保存。",
        action: "パスポートを作る",
      },
    },
  },
  ko: {
    title: "5단계로 시작하기",
    subtitle: "순서대로 따라가면 다섯 가지 슈퍼파워가 깨어납니다.",
    progress: "{done}/{total} 단계 완료",
    progressLabel: "온보딩 진행률",
    expand: "펼치기",
    collapse: "접기",
    hide: "숨기기",
    done: "완료",
    celebrationTitle: "다섯 단계 모두 완료",
    celebrationBody: "여권, 트리아지, 검색이 모두 자리 잡았습니다. 나머지는 당신 몫입니다.",
    celebrationHide: "이 카드를 영구히 숨기기",
    steps: {
      connect_github: {
        title: "GitHub 계정 연결",
        description: "스타와 팔로우를 연결하면 취향 여권에 진짜 데이터가 담깁니다.",
        action: "GitHub 연결",
      },
      follow_curators: {
        title: "큐레이터 3명 팔로우",
        description: "세 명을 팔로우하면 Explore에 공명이 생깁니다.",
        action: "큐레이터 고르기",
      },
      try_zen_triage: {
        title: "Zen 집중 트리아지 체험",
        description: "F 키로 하나씩. 목록보다 집중이 빠릅니다.",
        action: "트리아지 시작",
      },
      try_command_search: {
        title: "Cmd+K 의미 검색 체험",
        description: "한 문장이나 약어로 찾으세요. 페이지를 넘길 필요가 없습니다.",
        action: "검색 열기",
      },
      create_passport_or_backup: {
        title: "여권 또는 백업 만들기",
        description: "오픈소스 취향 여권을 만들거나 로컬 백업을 받아 두세요.",
        action: "여권 만들기",
      },
    },
  },
};

/**
 * Maps an arbitrary locale tag onto the five bundled locales. Anything the
 * card does not know falls back to English.
 */
export function resolveOnboardingLocale(locale?: string | null): OnboardingLocale {
  const raw = typeof locale === "string" ? locale.trim().replace(/_/g, "-").toLowerCase() : "";
  if (!raw) return ONBOARDING_LOCALE_FALLBACK;
  if (raw.startsWith("zh")) {
    if (raw.includes("hant") || raw.includes("tw") || raw.includes("hk") || raw.includes("mo")) {
      return "zh-TW";
    }
    if (raw.includes("hans") || raw.includes("cn") || raw.includes("sg") || raw.includes("my")) {
      return "zh-CN";
    }
    return "zh-TW";
  }
  if (raw.startsWith("ja")) return "ja";
  if (raw.startsWith("ko")) return "ko";
  if (raw.startsWith("en")) return "en";
  return ONBOARDING_LOCALE_FALLBACK;
}

export function translateOnboarding(locale?: string | null): OnboardingMessages {
  return ONBOARDING_MESSAGES[resolveOnboardingLocale(locale)];
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Counts the steps that are genuinely done (strictly `true`). */
export function countCompletedSteps(
  completed?: Partial<Record<OnboardingStepId, boolean>> | null,
): number {
  if (!completed) return 0;
  let count = 0;
  for (const id of ONBOARDING_STEP_IDS) {
    if (completed[id] === true) count += 1;
  }
  return count;
}

function formatProgress(template: string, done: number, total: number): string {
  return template.replace(/\{done\}/g, String(done)).replace(/\{total\}/g, String(total));
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export function OnboardingChecklistCard({
  completed,
  dismissed = false,
  collapsed = false,
  locale,
  onActionStep,
  onToggleCollapse,
  onDismiss,
  className = "",
}: OnboardingChecklistCardProps) {
  const messages = useMemo(() => translateOnboarding(locale), [locale]);

  if (dismissed) return null;

  const done = countCompletedSteps(completed);
  const isComplete = done >= ONBOARDING_TOTAL_STEPS;
  const progressText = formatProgress(messages.progress, done, ONBOARDING_TOTAL_STEPS);
  const percent = Math.round((done / ONBOARDING_TOTAL_STEPS) * 100);

  const progressBar = (
    <div
      role="progressbar"
      aria-valuenow={done}
      aria-valuemin={0}
      aria-valuemax={ONBOARDING_TOTAL_STEPS}
      aria-valuetext={progressText}
      aria-label={messages.progressLabel}
      data-testid="onboarding-progress"
      className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--surface-subtle)]"
    >
      <div
        className="h-full rounded-full bg-[var(--starlight)] transition-[width] duration-200 ease-out"
        style={{ width: `${percent}%` }}
      />
    </div>
  );

  /* Collapsed: one quiet line that still carries the progress and the expand. */
  if (collapsed) {
    return (
      <section
        data-testid="onboarding-checklist-card"
        data-collapsed="true"
        data-complete={isComplete ? "true" : "false"}
        aria-label={messages.title}
        className={`card-surface flex w-full min-w-0 items-center gap-2 px-3 py-2 ${className}`}
      >
        {progressBar}
        <span className="tabular shrink-0 text-[11.5px] text-[var(--ink-muted)]">{progressText}</span>
        <button
          type="button"
          className="btn-ghost shrink-0"
          onClick={() => onToggleCollapse?.()}
          aria-expanded={false}
          data-testid="onboarding-toggle-collapse"
        >
          <CaretDown size={14} aria-hidden="true" />
          {messages.expand}
        </button>
        <button
          type="button"
          className="btn-ghost shrink-0"
          onClick={onDismiss}
          data-testid="onboarding-dismiss"
        >
          {messages.hide}
        </button>
      </section>
    );
  }

  return (
    <section
      data-testid="onboarding-checklist-card"
      data-collapsed="false"
      data-complete={isComplete ? "true" : "false"}
      aria-label={messages.title}
      className={`card-surface flex w-full min-w-0 flex-col gap-3 p-4 ${className}`}
    >
      <header className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="heading-section m-0 text-[var(--ink)]">{messages.title}</h2>
          <p className="m-0 mt-1 text-[12.5px] leading-[1.5] text-pretty text-[var(--ink-muted)]">
            {messages.subtitle}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => onToggleCollapse?.()}
            aria-expanded={true}
            aria-controls="onboarding-checklist-steps"
            data-testid="onboarding-toggle-collapse"
          >
            <CaretUp size={14} aria-hidden="true" />
            {messages.collapse}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={onDismiss}
            data-testid="onboarding-dismiss"
          >
            {messages.hide}
          </button>
        </div>
      </header>

      <div className="flex min-w-0 items-center gap-2">
        {progressBar}
        <span className="tabular shrink-0 text-[11.5px] text-[var(--ink-muted)]">{progressText}</span>
      </div>

      {isComplete ? (
        <div
          data-testid="onboarding-celebration"
          className="flex min-w-0 flex-col items-start gap-1.5 rounded-[var(--radius-sm)] bg-[var(--starlight-soft)] px-3 py-2.5"
        >
          <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-[var(--starlight-ink)]">
            <Star size={14} weight="fill" aria-hidden="true" />
            {messages.celebrationTitle}
          </p>
          <p className="m-0 text-[12.5px] leading-[1.55] text-pretty text-[var(--ink-secondary)]">
            {messages.celebrationBody}
          </p>
          <button
            type="button"
            className="btn-secondary mt-1"
            onClick={onDismiss}
            data-testid="onboarding-celebration-hide"
          >
            {messages.celebrationHide}
          </button>
        </div>
      ) : (
        <ol
          id="onboarding-checklist-steps"
          data-testid="onboarding-steps"
          className="m-0 flex list-none flex-col gap-2 p-0"
        >
          {ONBOARDING_STEP_IDS.map((id, index) => {
            const copy = messages.steps[id];
            const isDone = completed?.[id] === true;
            return (
              <li
                key={id}
                data-testid={`onboarding-step-${id}`}
                data-completed={isDone ? "true" : "false"}
                className="flex min-w-0 flex-col gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 shadow-[inset_0_0_0_1px_var(--border-subtle)] sm:flex-row sm:items-start sm:gap-3"
              >
                <span
                  aria-hidden="true"
                  className="tabular mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--surface-active)] text-[11px] text-[var(--ink-muted)] sm:mt-0"
                >
                  {isDone ? <Check size={12} weight="bold" /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="m-0 flex flex-wrap items-center gap-x-1.5 text-[13px] font-semibold leading-[1.35] text-pretty text-[var(--ink)]">
                    {copy.title}
                    {isDone && (
                      <span className="text-[11px] font-normal text-[var(--starlight-ink)]">
                        {messages.done}
                      </span>
                    )}
                  </p>
                  <p className="m-0 mt-0.5 text-[12px] leading-[1.5] text-pretty text-[var(--ink-muted)]">
                    {copy.description}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-secondary shrink-0 self-start"
                  onClick={() => onActionStep(id)}
                  data-testid={`onboarding-action-${id}`}
                >
                  {copy.action}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
