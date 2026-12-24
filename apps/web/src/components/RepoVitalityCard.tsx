import { useEffect, useId, useRef, useState } from "react";
import { CaretDown, CaretUp, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { DrawerSectionHeader } from "./DrawerSectionHeader";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The health grade of one repository, from a healthy `A+` down to a neglected `F`.
 * The letter is the signal; the colour behind it only repeats what the letter says.
 */
export type VitalityGrade = "A+" | "A" | "B" | "C" | "D" | "F";

/**
 * The plain data this card renders. It mirrors the shape the scoring engine
 * produces, but the card never imports that engine: it only reads fields, so
 * the score can arrive from a cache, a test or a future service without
 * dragging the module in.
 */
export interface RepoVitalityView {
  fullName: string;
  score: number;
  grade: VitalityGrade;
  daysSinceLastPush: number | null;
  subscores: {
    freshness: number;
    governance: number;
    communityBalance: number;
  };
  greenFlags: readonly string[];
  redFlags: readonly string[];
  archived: boolean;
}

export interface RepoVitalityCardProps {
  vitality: RepoVitalityView;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Whether the breakdown starts open. Defaults to true. */
  defaultExpanded?: boolean;
  /** Called with the next expanded state whenever the reader folds or unfolds. */
  onToggleExpanded?: (expanded: boolean) => void;
  /** One section of the drawer: no card of its own, and the folding header all sections share. */
  embedded?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Locales and copy                                                            */
/* -------------------------------------------------------------------------- */

export type VitalityLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const VITALITY_LOCALES: readonly VitalityLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

export interface VitalityCopy {
  /** The label of the card itself, above the repository name. */
  title: string;
  scoreLabel: string;
  gradeLabel: string;
  /** The visible text of the fold button. Its accessible name keeps this text. */
  details: string;
  expand: string;
  collapse: string;
  pushToday: string;
  /** Takes the formatted day count and the raw count, so a language can pick a plural form. */
  pushDays: (days: string, count: number) => string;
  pushUnknown: string;
  archived: string;
  unknownRepo: string;
  subscores: string;
  freshness: string;
  governance: string;
  communityBalance: string;
  greenFlags: string;
  redFlags: string;
  noFlags: string;
  greenNone: string;
  redNone: string;
  /** Between a label and its value, in the punctuation of the language. */
  colon: string;
}

export const VITALITY_COPY: Record<VitalityLocale, VitalityCopy> = {
  "zh-TW": {
    title: "專案生命力",
    scoreLabel: "生命力總分",
    gradeLabel: "評級",
    details: "詳細資料",
    expand: "展開細項",
    collapse: "收合細項",
    pushToday: "今天有推送",
    pushDays: (days) => `上次推送於 ${days} 天前`,
    pushUnknown: "上次推送時間未知",
    archived: "已封存",
    unknownRepo: "未知專案",
    subscores: "三大維度",
    freshness: "活躍度",
    governance: "治理與授權",
    communityBalance: "社群均衡度",
    greenFlags: "綠燈亮點",
    redFlags: "紅燈警訊",
    noFlags: "沒有特別的亮點或警訊",
    greenNone: "沒有亮點",
    redNone: "沒有警訊",
    colon: "：",
  },
  "zh-CN": {
    title: "项目生命力",
    scoreLabel: "生命力总分",
    gradeLabel: "等级",
    details: "详细资料",
    expand: "展开细项",
    collapse: "收起细项",
    pushToday: "今天有推送",
    pushDays: (days) => `上次推送于 ${days} 天前`,
    pushUnknown: "上次推送时间未知",
    archived: "已归档",
    unknownRepo: "未知项目",
    subscores: "三大维度",
    freshness: "活跃度",
    governance: "治理与授权",
    communityBalance: "社群均衡度",
    greenFlags: "绿灯亮点",
    redFlags: "红灯警示",
    noFlags: "没有特别的亮点或警示",
    greenNone: "没有亮点",
    redNone: "没有警示",
    colon: "：",
  },
  en: {
    title: "Project vitality",
    scoreLabel: "Vitality score",
    gradeLabel: "Grade",
    details: "Details",
    expand: "Expand details",
    collapse: "Collapse details",
    pushToday: "Pushed today",
    pushDays: (days, count) => (count === 1 ? `Pushed ${days} day ago` : `Pushed ${days} days ago`),
    pushUnknown: "Last push unknown",
    archived: "Archived",
    unknownRepo: "Unknown repository",
    subscores: "Three dimensions",
    freshness: "Freshness",
    governance: "Governance & license",
    communityBalance: "Community balance",
    greenFlags: "Green flags",
    redFlags: "Red flags",
    noFlags: "No notable highlights or warnings",
    greenNone: "No highlights",
    redNone: "No warnings",
    colon: ": ",
  },
  ja: {
    title: "プロジェクト生命力",
    scoreLabel: "生命力スコア",
    gradeLabel: "評価",
    details: "詳細",
    expand: "細部を開く",
    collapse: "細部を閉じる",
    pushToday: "本日プッシュ",
    pushDays: (days) => `${days} 日前にプッシュ`,
    pushUnknown: "最終プッシュ日時が不明です",
    archived: "アーカイブ済み",
    unknownRepo: "不明なリポジトリ",
    subscores: "3つの評価軸",
    freshness: "活発さ",
    governance: "ガバナンスとライセンス",
    communityBalance: "コミュニティの均衡",
    greenFlags: "グリーンフラグ",
    redFlags: "レッドフラグ",
    noFlags: "特に目立ったハイライトや警告はありません",
    greenNone: "ハイライトなし",
    redNone: "警告なし",
    colon: "：",
  },
  ko: {
    title: "프로젝트 활성도",
    scoreLabel: "활성도 점수",
    gradeLabel: "등급",
    details: "상세",
    expand: "세부 정보 펼치기",
    collapse: "세부 정보 접기",
    pushToday: "오늘 푸시됨",
    pushDays: (days) => `${days}일 전에 푸시`,
    pushUnknown: "마지막 푸시 시점을 알 수 없음",
    archived: "보관됨",
    unknownRepo: "알 수 없는 저장소",
    subscores: "세 가지 평가 축",
    freshness: "활발도",
    governance: "거버넌스 및 라이선스",
    communityBalance: "커뮤니티 균형",
    greenFlags: "그린 플래그",
    redFlags: "레드 플래그",
    noFlags: "눈에 띄는 장점이나 경고가 없습니다",
    greenNone: "장점 없음",
    redNone: "경고 없음",
    colon: ": ",
  },
};

/**
 * The locale of the card. The rules mirror the ones the app uses elsewhere, so
 * a script or a region variant lands on the same language, and anything the
 * app does not speak falls back to English.
 */
export function resolveVitalityLocale(input?: string | null): VitalityLocale {
  if (!input || typeof input !== "string") return "en";
  const cleaned = input.trim().replace(/_/g, "-");
  if (!cleaned) return "en";
  const low = cleaned.toLowerCase();

  if (low === "zh-tw" || low === "zh-hant" || low.startsWith("zh-hant-") || low === "zh-hk" || low === "zh-mo") {
    return "zh-TW";
  }
  if (low === "zh-cn" || low === "zh-hans" || low.startsWith("zh-hans-") || low === "zh-sg" || low === "zh") {
    return "zh-CN";
  }
  if (low === "en" || low.startsWith("en-")) return "en";
  if (low === "ja" || low.startsWith("ja-")) return "ja";
  if (low === "ko" || low.startsWith("ko-")) return "ko";
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Sanitising                                                                  */
/* -------------------------------------------------------------------------- */

/** A score is always a whole number between 0 and 100; anything else reads as 0. */
function clampScore(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(100, Math.max(0, Math.round(numeric)));
}

/** An unknown grade is read as the weakest one, never as a healthy project. */
function safeGrade(value: unknown): VitalityGrade {
  return typeof value === "string" && value in GRADE_TONE ? (value as VitalityGrade) : "F";
}

/** Days since the last push, or null when the repository never said. */
function safeDays(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

/** Flag lines that carry nothing are dropped; the rest keep their own wording. */
function safeFlags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
}

/* -------------------------------------------------------------------------- */
/* Tone                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The colour of every grade. The letter carries the meaning on its own, so the
 * colour only repeats it. Every value is a theme token, never a fixed colour.
 */
const GRADE_TONE: Record<VitalityGrade, { ink: string; background: string; tone: string }> = {
  "A+": { ink: "var(--status-ok)", background: "var(--status-ok-soft)", tone: "ok" },
  A: { ink: "var(--status-ok)", background: "var(--status-ok-soft)", tone: "ok" },
  B: { ink: "var(--signal-accent)", background: "var(--signal-accent-soft)", tone: "signal" },
  C: { ink: "var(--status-warn)", background: "var(--status-warn-soft)", tone: "warn" },
  D: { ink: "var(--status-danger)", background: "var(--status-danger-soft)", tone: "danger" },
  F: { ink: "var(--status-danger)", background: "var(--status-danger-soft)", tone: "danger" },
};

/** The empty part of a bar, drawn from the theme so it follows the skin. */
const TRACK = "color-mix(in srgb, var(--ink) 12%, transparent)";

/** Every score is written the same way, so the numbers line up in a column. */
const OUT_OF = " / 100";

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The vitality of one open-source project: a grade, a score, the three numbers
 * behind it and the green and red flags that explain the grade.
 *
 * The card is self-contained. It reads plain data, never an engine, and every
 * number is sanitised before it reaches the page, so a broken record shows an
 * empty bar instead of `NaN`. The breakdown folds away, which keeps a drawer
 * that lists many repositories readable.
 */
export function RepoVitalityCard({
  vitality,
  locale,
  defaultExpanded = true,
  onToggleExpanded,
  embedded = false,
}: RepoVitalityCardProps) {
  const language = resolveVitalityLocale(locale);
  const copy = VITALITY_COPY[language];
  const titleId = useId();
  const panelId = `${titleId}-panel`;
  const [expanded, setExpanded] = useState(defaultExpanded);
  /** Set once the reader folds the card; after that the reader owns the state. */
  const touched = useRef(false);

  useEffect(() => {
    // The default only applies while the reader has not decided for themselves.
    if (!touched.current) setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  const data: Partial<RepoVitalityView> = vitality ?? {};
  const fullName =
    typeof data.fullName === "string" && data.fullName.trim().length > 0
      ? data.fullName.trim()
      : copy.unknownRepo;
  const score = clampScore(data.score);
  const grade = safeGrade(data.grade);
  const tone = GRADE_TONE[grade];
  const days = safeDays(data.daysSinceLastPush);
  const archived = data.archived === true;
  const freshness = clampScore(data.subscores?.freshness);
  const governance = clampScore(data.subscores?.governance);
  const communityBalance = clampScore(data.subscores?.communityBalance);
  const greenFlags = safeFlags(data.greenFlags);
  const redFlags = safeFlags(data.redFlags);

  const toggle = () => {
    const next = !expanded;
    touched.current = true;
    setExpanded(next);
    onToggleExpanded?.(next);
  };

  const dayCount = days === null ? 0 : days;
  const dayText = new Intl.NumberFormat(language).format(dayCount);
  const lastPush =
    days === null ? copy.pushUnknown : days === 0 ? copy.pushToday : copy.pushDays(dayText, days);

  const toggleLabel = `${copy.details}${copy.colon}${expanded ? copy.collapse : copy.expand}`;
  const gradeBadge = (
    <span
      data-testid="vitality-grade"
      data-tone={tone.tone}
      aria-label={`${copy.gradeLabel} ${grade}`}
      className="badge-subtle"
      style={{ color: tone.ink, background: tone.background }}
    >
      {grade}
    </span>
  );
  const scoreText = (
    <span data-testid="vitality-score" className="tabular text-[13px] font-semibold text-[var(--ink)]">
      {`${score}${OUT_OF}`}
    </span>
  );
  const scoreBar = (
    <div
      role="progressbar"
      aria-label={`${copy.scoreLabel}${copy.colon}${score}${OUT_OF}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score}
      aria-valuetext={`${score}${OUT_OF}`}
      data-testid="vitality-score-bar"
      className={`w-full overflow-hidden rounded-full ${embedded ? "mt-2 h-1" : "mt-1 h-1.5"}`}
      style={{ background: TRACK }}
    >
      <div
        data-testid="vitality-score-fill"
        className="h-full rounded-full"
        style={{ width: `${score}%`, background: tone.ink }}
      />
    </div>
  );
  const activity = (
    <>
      {archived ? (
        <span data-testid="vitality-archived" className="badge-subtle">
          {copy.archived}
        </span>
      ) : null}
      <span data-testid="vitality-last-push" className="text-[12px] text-[var(--ink-muted)]">
        {lastPush}
      </span>
    </>
  );

  return (
    <section
      lang={language}
      aria-labelledby={titleId}
      data-testid="repo-vitality-card"
      data-grade={grade}
      data-expanded={expanded ? "true" : "false"}
      className={embedded ? "min-w-0" : "card-surface min-w-0 p-4"}
    >
      {embedded ? (
        <DrawerSectionHeader
          title={
            <>
              <span data-testid="vitality-title">{copy.title}</span>
              {/* The drawer is already titled after the project, so this is only read out. */}
              <span data-testid="vitality-repo-name" className="sr-only">
                {fullName}
              </span>
            </>
          }
          titleId={titleId}
          expanded={expanded}
          panelId={panelId}
          toggleLabel={`${toggleLabel} — ${copy.title}`}
          toggleTestId="vitality-toggle"
          onToggle={toggle}
        >
          <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            {gradeBadge}
            {scoreText}
            {activity}
          </div>
          {scoreBar}
        </DrawerSectionHeader>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="min-w-0">
              <p
                data-testid="vitality-title"
                className="m-0 text-[11px] font-medium tracking-[0.08em] text-[var(--ink-muted)] uppercase"
              >
                {copy.title}
              </p>
              <h3
                id={titleId}
                data-testid="vitality-repo-name"
                className="heading-section m-0 mt-0.5 break-words [overflow-wrap:anywhere]"
              >
                {fullName}
              </h3>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {gradeBadge}
              <button
                type="button"
                data-testid="vitality-toggle"
                aria-expanded={expanded}
                aria-controls={panelId}
                /* The accessible name keeps the visible word, so voice control can say it. */
                aria-label={toggleLabel}
                onClick={toggle}
                className="btn-ghost h-8 shrink-0 [@media(hover:none)]:h-10"
              >
                {copy.details}
                {expanded ? (
                  <CaretUp size={14} aria-hidden="true" />
                ) : (
                  <CaretDown size={14} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="text-[12px] text-[var(--ink-secondary)]">{copy.scoreLabel}</span>
            {scoreText}
          </div>
          {scoreBar}

          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">{activity}</div>
        </>
      )}

      <div
        id={panelId}
        data-testid="vitality-details"
        hidden={!expanded}
        className={embedded ? "drawer-section-body" : "mt-3 border-t border-[var(--divider)] pt-3"}
      >
        <div
          role="group"
          aria-label={copy.subscores}
          data-testid="vitality-subscores"
          className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <SubscoreBar
            id={`${titleId}-freshness`}
            testId="vitality-subscore-freshness"
            label={copy.freshness}
            value={freshness}
          />
          <SubscoreBar
            id={`${titleId}-governance`}
            testId="vitality-subscore-governance"
            label={copy.governance}
            value={governance}
          />
          <SubscoreBar
            id={`${titleId}-community`}
            testId="vitality-subscore-community"
            label={copy.communityBalance}
            value={communityBalance}
          />
        </div>

        {greenFlags.length === 0 && redFlags.length === 0 ? (
          <p
            data-testid="vitality-no-flags"
            className="m-0 mt-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
          >
            {copy.noFlags}
          </p>
        ) : (
          <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <FlagList
              headingId={`${titleId}-green`}
              testId="vitality-green-flags"
              itemTestId="vitality-green-flag"
              emptyTestId="vitality-green-empty"
              heading={copy.greenFlags}
              empty={copy.greenNone}
              flags={greenFlags}
              tone="ok"
              Icon={CheckCircle}
            />
            <FlagList
              headingId={`${titleId}-red`}
              testId="vitality-red-flags"
              itemTestId="vitality-red-flag"
              emptyTestId="vitality-red-empty"
              heading={copy.redFlags}
              empty={copy.redNone}
              flags={redFlags}
              tone="danger"
              Icon={WarningCircle}
            />
          </div>
        )}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Parts                                                                       */
/* -------------------------------------------------------------------------- */

function SubscoreBar({
  id,
  testId,
  label,
  value,
}: {
  id: string;
  testId: string;
  label: string;
  value: number;
}) {
  return (
    <div className="min-w-0" data-testid={`${testId}-row`}>
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span id={id} className="min-w-0 text-[12px] text-[var(--ink-secondary)]">
          {label}
        </span>
        <span
          data-testid={`${testId}-value`}
          className="tabular shrink-0 text-[12px] font-medium text-[var(--ink)]"
        >
          {`${value}${OUT_OF}`}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`${label} ${value}${OUT_OF}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value}${OUT_OF}`}
        data-testid={testId}
        className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: TRACK }}
      >
        <div
          data-testid={`${testId}-fill`}
          className="h-full rounded-full"
          style={{ width: `${value}%`, background: "var(--ink-secondary)" }}
        />
      </div>
    </div>
  );
}

function FlagList({
  headingId,
  testId,
  itemTestId,
  emptyTestId,
  heading,
  empty,
  flags,
  tone,
  Icon,
}: {
  headingId: string;
  testId: string;
  itemTestId: string;
  emptyTestId: string;
  heading: string;
  empty: string;
  flags: readonly string[];
  tone: "ok" | "danger";
  Icon: typeof CheckCircle;
}) {
  const ink = tone === "ok" ? "var(--status-ok)" : "var(--status-danger)";
  return (
    <section aria-labelledby={headingId} data-testid={testId} data-tone={tone} className="min-w-0">
      <h4
        id={headingId}
        className="m-0 flex items-center gap-1.5 text-[12px] font-medium"
        style={{ color: ink }}
      >
        <Icon size={14} aria-hidden="true" />
        {heading}
      </h4>
      {flags.length === 0 ? (
        <p data-testid={emptyTestId} className="m-0 mt-1 text-[12px] text-[var(--ink-muted)]">
          {empty}
        </p>
      ) : (
        <ul className="m-0 mt-1 list-disc space-y-1 pl-4">
          {flags.map((flag, index) => (
            <li
              key={`${index}-${flag}`}
              data-testid={itemTestId}
              className="text-[12px] leading-[1.5] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
            >
              {flag}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
