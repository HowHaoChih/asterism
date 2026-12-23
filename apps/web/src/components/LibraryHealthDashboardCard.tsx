import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy } from "@phosphor-icons/react";

/**
 * The health check of a starred library: one score, three subscores, the key counts
 * and the clean-up actions worth taking first.
 *
 * Controlled and self-contained. The report is described structurally, so this card
 * depends on no engine, and every number is sanitized before it reaches the page.
 * Grades and priorities are spelled out, so nothing rests on colour alone, and all
 * report text is rendered as plain text.
 */

export type HealthDashboardGrade = "A+" | "A" | "B" | "C" | "D";
export type HealthDashboardPriority = "high" | "medium" | "low";

export interface HealthDashboardAction {
  id: string;
  priority: HealthDashboardPriority;
  affectedCount: number;
  title: string;
  detail: string;
}

export interface LibraryHealthDashboardData {
  totalRepos: number;
  score: number;
  grade: HealthDashboardGrade;
  subscores: { freshness: number; organization: number; diversity: number };
  counts: {
    active: number;
    aging: number;
    stale: number;
    archived: number;
    tagged: number;
    annotated: number;
    collected: number;
    missingLicense: number;
  };
  topLanguages: readonly { name: string; count: number; percentage: number }[];
  actions: readonly HealthDashboardAction[];
}

export interface LibraryHealthDashboardCardProps {
  report: LibraryHealthDashboardData;
  /** The document to copy; a short summary is built from the report without it. */
  markdownReport?: string;
  locale?: string;
  onRunAction?: (actionId: string) => void;
  className?: string;
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                        */
/* -------------------------------------------------------------------------- */

export type HealthDashboardLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const HEALTH_DASHBOARD_LOCALES: readonly HealthDashboardLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export interface HealthDashboardCopy {
  title: string;
  total: string;
  score: string;
  /** Accessible name of the gauge; takes {score} and {grade}. */
  gauge: string;
  grade: string;
  subscores: string;
  freshness: string;
  organization: string;
  diversity: string;
  counts: string;
  active: string;
  stale: string;
  archived: string;
  annotated: string;
  missingLicense: string;
  languages: string;
  actions: string;
  /** Takes {count}. */
  affected: string;
  run: string;
  high: string;
  medium: string;
  low: string;
  allClearTitle: string;
  allClearBody: string;
  emptyTitle: string;
  emptyBody: string;
  copy: string;
  copied: string;
  copyFailed: string;
  /** Between a label and its value, in the punctuation of the language. */
  colon: string;
}

export const HEALTH_DASHBOARD_COPY: Record<HealthDashboardLocale, HealthDashboardCopy> = {
  "zh-TW": {
    title: "館藏健康度",
    total: "共 {count} 個專案",
    score: "健康分數",
    gauge: "健康分數 {score}，滿分 100，等第 {grade}",
    grade: "等第",
    subscores: "子分數",
    freshness: "活躍度",
    organization: "整理度",
    diversity: "多樣性",
    counts: "館藏統計",
    active: "活躍",
    stale: "停更",
    archived: "已封存",
    annotated: "有筆記",
    missingLicense: "缺授權",
    languages: "主要語言",
    actions: "優先整理建議",
    affected: "影響 {count} 個專案",
    run: "前往整理",
    high: "高優先",
    medium: "中優先",
    low: "低優先",
    allClearTitle: "館藏狀態極佳",
    allClearBody: "目前沒有待處理的整理建議，可以安心繼續探索。",
    emptyTitle: "館藏還是空的",
    emptyBody: "替專案加上星標後，這裡就會出現整理建議。",
    copy: "複製體檢報告（Markdown）",
    copied: "已複製",
    copyFailed: "複製失敗，請再試一次",
    colon: "：",
  },
  "zh-CN": {
    title: "馆藏健康度",
    total: "共 {count} 个项目",
    score: "健康分数",
    gauge: "健康分数 {score}，满分 100，等级 {grade}",
    grade: "等级",
    subscores: "子分数",
    freshness: "活跃度",
    organization: "整理度",
    diversity: "多样性",
    counts: "馆藏统计",
    active: "活跃",
    stale: "停更",
    archived: "已归档",
    annotated: "有笔记",
    missingLicense: "缺许可证",
    languages: "主要语言",
    actions: "优先整理建议",
    affected: "影响 {count} 个项目",
    run: "前往整理",
    high: "高优先级",
    medium: "中优先级",
    low: "低优先级",
    allClearTitle: "馆藏状态极佳",
    allClearBody: "目前没有待处理的整理建议，可以安心继续探索。",
    emptyTitle: "馆藏还是空的",
    emptyBody: "给项目加上星标后，这里就会出现整理建议。",
    copy: "复制体检报告（Markdown）",
    copied: "已复制",
    copyFailed: "复制失败，请重试",
    colon: "：",
  },
  en: {
    title: "Library health",
    total: "Repositories: {count}",
    score: "Health score",
    gauge: "Health score {score} out of 100, grade {grade}",
    grade: "Grade",
    subscores: "Subscores",
    freshness: "Freshness",
    organization: "Organization",
    diversity: "Diversity",
    counts: "Library counts",
    active: "Active",
    stale: "Stale",
    archived: "Archived",
    annotated: "With notes",
    missingLicense: "No license",
    languages: "Top languages",
    actions: "Clean up first",
    affected: "Repositories affected: {count}",
    run: "Clean up",
    high: "High priority",
    medium: "Medium priority",
    low: "Low priority",
    allClearTitle: "Your library is in great shape",
    allClearBody: "There is nothing to clean up right now. Keep exploring.",
    emptyTitle: "Your library is empty",
    emptyBody: "Star a repository and clean-up suggestions will show up here.",
    copy: "Copy health report (Markdown)",
    copied: "Copied",
    copyFailed: "Copy failed. Try again.",
    colon: ": ",
  },
  ja: {
    title: "ライブラリの健康度",
    total: "リポジトリ {count} 件",
    score: "健康スコア",
    gauge: "健康スコア 100 点満点中 {score} 点、評価 {grade}",
    grade: "評価",
    subscores: "サブスコア",
    freshness: "活発さ",
    organization: "整理度",
    diversity: "多様性",
    counts: "ライブラリの統計",
    active: "活発",
    stale: "更新停止",
    archived: "アーカイブ済み",
    annotated: "メモあり",
    missingLicense: "ライセンスなし",
    languages: "主な言語",
    actions: "優先して整理する項目",
    affected: "対象 {count} 件",
    run: "整理する",
    high: "優先度 高",
    medium: "優先度 中",
    low: "優先度 低",
    allClearTitle: "ライブラリはとても良い状態です",
    allClearBody: "いま整理が必要な項目はありません。安心して探索を続けられます。",
    emptyTitle: "ライブラリはまだ空です",
    emptyBody: "リポジトリにスターを付けると、ここに整理の提案が表示されます。",
    copy: "健康レポートをコピー（Markdown）",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした。もう一度お試しください",
    colon: "：",
  },
  ko: {
    title: "라이브러리 건강도",
    total: "저장소 {count}개",
    score: "건강 점수",
    gauge: "건강 점수 100점 만점에 {score}점, 등급 {grade}",
    grade: "등급",
    subscores: "세부 점수",
    freshness: "활성도",
    organization: "정리도",
    diversity: "다양성",
    counts: "라이브러리 통계",
    active: "활성",
    stale: "업데이트 중단",
    archived: "보관됨",
    annotated: "메모 있음",
    missingLicense: "라이선스 없음",
    languages: "주요 언어",
    actions: "먼저 정리할 항목",
    affected: "대상 저장소 {count}개",
    run: "정리하기",
    high: "우선순위 높음",
    medium: "우선순위 중간",
    low: "우선순위 낮음",
    allClearTitle: "라이브러리 상태가 아주 좋습니다",
    allClearBody: "지금 정리할 항목이 없습니다. 안심하고 계속 둘러보세요.",
    emptyTitle: "라이브러리가 아직 비어 있습니다",
    emptyBody: "저장소에 스타를 누르면 여기에 정리 제안이 표시됩니다.",
    copy: "건강 보고서 복사(Markdown)",
    copied: "복사했습니다",
    copyFailed: "복사하지 못했습니다. 다시 시도하세요",
    colon: ": ",
  },
};

/** Reads a language tag the way the app does, except that unknown tags are English. */
export function resolveHealthDashboardLocale(locale?: string | null): HealthDashboardLocale {
  const tag = typeof locale === "string" ? locale.trim().replace(/_/g, "-").toLowerCase() : "";
  if (/^zh-(tw|hk|mo|hant)(-|$)/.test(tag)) return "zh-TW";
  if (/^zh(-(cn|sg|hans)(-|$)|$)/.test(tag)) return "zh-CN";
  if (/^ja(-|$)/.test(tag)) return "ja";
  if (/^ko(-|$)/.test(tag)) return "ko";
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Sanitizing                                                                  */
/* -------------------------------------------------------------------------- */

const GRADES: readonly HealthDashboardGrade[] = ["A+", "A", "B", "C", "D"];
const PRIORITIES: readonly HealthDashboardPriority[] = ["high", "medium", "low"];
const MAX_ACTIONS = 5;
const MAX_LANGUAGES = 5;

/** A whole number from 0 to 100; NaN and missing values count as 0. */
export function clampHealthScore(value: unknown): number {
  if (typeof value !== "number" || Number.isNaN(value)) return 0;
  return Math.round(Math.min(100, Math.max(0, value)));
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function safeGrade(grade: HealthDashboardGrade): HealthDashboardGrade {
  return GRADES.includes(grade) ? grade : "D";
}

/** The five most urgent actions. Actions of equal priority keep their order. */
export function selectHealthActions(
  actions: readonly HealthDashboardAction[] | undefined,
): HealthDashboardAction[] {
  return (actions ?? [])
    .map((action) => ({
      ...action,
      priority: PRIORITIES.includes(action.priority) ? action.priority : ("low" as const),
    }))
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority))
    .slice(0, MAX_ACTIONS);
}

const GAUGE_SIZE = 128;
const GAUGE_STROKE = 9;
const GAUGE_RADIUS = (GAUGE_SIZE - GAUGE_STROKE) / 2;
const GAUGE_LENGTH = Number((2 * Math.PI * GAUGE_RADIUS).toFixed(3));

/** The dash offset that leaves `score` percent of the ring painted. */
export function healthGaugeOffset(score: unknown): number {
  return Number((GAUGE_LENGTH * (1 - clampHealthScore(score) / 100)).toFixed(3));
}

/* -------------------------------------------------------------------------- */
/* Markdown                                                                    */
/* -------------------------------------------------------------------------- */

function escapeMarkdown(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ")
    .trim()
    .replace(/[\\`*_[\]|~]/g, "\\$&")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** A short summary, for callers that bring no Markdown report of their own. */
export function buildHealthMarkdown(report: LibraryHealthDashboardData, locale?: string): string {
  const copy = HEALTH_DASHBOARD_COPY[resolveHealthDashboardLocale(locale)];
  const { subscores, counts } = report;
  const item = (label: string, value: string | number) => `- ${label}${copy.colon}${value}`;
  const lines = [
    `# ${copy.title}`,
    "",
    `- ${copy.total.replace("{count}", String(safeCount(report.totalRepos)))}`,
    item(copy.score, `${clampHealthScore(report.score)} / 100`),
    item(copy.grade, safeGrade(report.grade)),
    "",
    `## ${copy.subscores}`,
    "",
    item(copy.freshness, clampHealthScore(subscores?.freshness)),
    item(copy.organization, clampHealthScore(subscores?.organization)),
    item(copy.diversity, clampHealthScore(subscores?.diversity)),
    "",
    `## ${copy.counts}`,
    "",
    ...COUNT_KEYS.map((key) => item(copy[key], safeCount(counts?.[key]))),
  ];
  const actions = selectHealthActions(report.actions);
  if (actions.length > 0) {
    lines.push("", `## ${copy.actions}`, "");
    actions.forEach((action, index) => {
      const affected = copy.affected.replace("{count}", String(safeCount(action.affectedCount)));
      lines.push(
        `${index + 1}. **${copy[action.priority]}** · ${escapeMarkdown(action.title)} · ${affected}`,
        `   ${escapeMarkdown(action.detail)}`,
      );
    });
  }
  return `${lines.join("\n")}\n`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const SUBSCORE_KEYS = ["freshness", "organization", "diversity"] as const;
const COUNT_KEYS = ["active", "stale", "archived", "annotated", "missingLicense"] as const;

const GRADE_COLOR: Record<HealthDashboardGrade, string> = {
  "A+": "var(--status-ok)",
  A: "var(--status-ok)",
  B: "var(--signal-accent)",
  C: "var(--status-warn)",
  D: "var(--status-danger)",
};

/** Theme tokens per priority: a symbol, its ink, and the soft background behind it. */
export const HEALTH_PRIORITY_TONES: Record<
  HealthDashboardPriority,
  { symbol: string; ink: string; background: string }
> = {
  high: { symbol: "▲", ink: "--status-danger", background: "--status-danger-soft" },
  medium: { symbol: "◆", ink: "--status-warn", background: "--status-warn-soft" },
  low: { symbol: "●", ink: "--ink-secondary", background: "--surface-active" },
};

const TRACK = "color-mix(in srgb, var(--ink) 12%, transparent)";
const SUBHEADING_CLASS = "m-0 text-[12.5px] font-medium text-[var(--ink-secondary)]";

function Gauge({
  score,
  grade,
  label,
}: {
  score: number;
  grade: HealthDashboardGrade;
  label: string;
}) {
  const center = GAUGE_SIZE / 2;
  const ring = {
    cx: center,
    cy: center,
    r: GAUGE_RADIUS,
    fill: "none",
    strokeWidth: GAUGE_STROKE,
  };
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="health-gauge"
      width={GAUGE_SIZE}
      height={GAUGE_SIZE}
      viewBox={`0 0 ${GAUGE_SIZE} ${GAUGE_SIZE}`}
      className="block shrink-0"
    >
      <circle {...ring} style={{ stroke: TRACK }} />
      {/* A round cap would leave a dot behind at 0 */}
      {score > 0 && (
        <circle
          {...ring}
          data-testid="health-gauge-arc"
          strokeLinecap="round"
          strokeDasharray={GAUGE_LENGTH}
          strokeDashoffset={healthGaugeOffset(score)}
          transform={`rotate(-90 ${center} ${center})`}
          style={{ stroke: GRADE_COLOR[grade] }}
        />
      )}
      <text
        x={center}
        y={center + 6}
        textAnchor="middle"
        style={{ fill: "var(--ink)", fontSize: 34, fontWeight: 600 }}
      >
        {score}
      </text>
      <text
        x={center}
        y={center + 28}
        textAnchor="middle"
        style={{ fill: "var(--ink-secondary)", fontSize: 15, fontWeight: 600 }}
      >
        {grade}
      </text>
    </svg>
  );
}

function SubscoreBar({ label, value }: { label: string; value: number }) {
  const labelId = useId();
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
        <span id={labelId} className="min-w-0 text-[var(--ink-secondary)]">
          {label}
        </span>
        <span className="tabular shrink-0 font-medium text-[var(--ink)]">{value} / 100</span>
      </div>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-1 h-1.5 overflow-hidden rounded-full"
        style={{ background: TRACK }}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${value}%`, background: "var(--accent)" }}
        />
      </div>
    </div>
  );
}

export function LibraryHealthDashboardCard({
  report,
  markdownReport,
  locale,
  onRunAction,
  className,
}: LibraryHealthDashboardCardProps) {
  const language = resolveHealthDashboardLocale(locale);
  const copy = HEALTH_DASHBOARD_COPY[language];
  const id = useId();
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timerRef.current);
    };
  }, []);

  const format = (value: unknown) => safeCount(value).toLocaleString(language);
  const score = clampHealthScore(report.score);
  const grade = safeGrade(report.grade);
  const actions = selectHealthActions(report.actions);
  const isEmpty = safeCount(report.totalRepos) === 0;
  const languages = (report.topLanguages ?? []).slice(0, MAX_LANGUAGES);

  const handleCopy = async () => {
    const text = markdownReport?.trim() ? markdownReport : buildHealthMarkdown(report, language);
    let result: "copied" | "copyFailed" = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = "copyFailed";
    }
    if (!mountedRef.current) return;
    setFeedback(result);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setFeedback(null), 2000);
  };

  return (
    <section
      lang={language}
      aria-labelledby={`${id}-title`}
      data-testid="library-health-dashboard"
      className={["card-surface min-w-0 p-4", className].filter(Boolean).join(" ")}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="heading-section m-0">
            {copy.title}
          </h3>
          <p className="tabular m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">
            {copy.total.replace("{count}", format(report.totalRepos))}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="btn-secondary h-8 [@media(hover:none)]:h-10"
            style={{ padding: "0 10px", fontSize: 12.5 }}
          >
            {feedback === "copied" ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Copy size={14} aria-hidden="true" />
            )}
            {copy.copy}
          </button>
          <span role="status" className="text-[12px] text-[var(--ink-secondary)]">
            {feedback && copy[feedback]}
          </span>
        </div>
      </header>

      <div className="mt-4 flex flex-wrap items-center justify-center gap-4">
        <Gauge
          score={score}
          grade={grade}
          label={copy.gauge.replace("{score}", String(score)).replace("{grade}", grade)}
        />
        <div
          role="group"
          aria-label={copy.subscores}
          className="flex min-w-0 flex-col gap-3"
          style={{ flex: "1 1 200px" }}
        >
          {SUBSCORE_KEYS.map((key) => (
            <SubscoreBar
              key={key}
              label={copy[key]}
              value={clampHealthScore(report.subscores?.[key])}
            />
          ))}
        </div>
      </div>

      <dl
        aria-label={copy.counts}
        className="m-0 mt-4 grid gap-3 border-0 border-t border-solid border-[var(--divider)] pt-3"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 88px), 1fr))" }}
      >
        {COUNT_KEYS.map((key) => (
          <div key={key} data-testid={`health-count-${key}`} className="min-w-0">
            <dt className="text-[12px] text-[var(--ink-muted)]">{copy[key]}</dt>
            <dd className="tabular m-0 text-[18px] font-medium text-[var(--ink)]">
              {format(report.counts?.[key])}
            </dd>
          </div>
        ))}
      </dl>

      {languages.length > 0 && (
        <p
          data-testid="health-languages"
          className="tabular m-0 mt-3 text-[12px] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
        >
          {copy.languages}
          {copy.colon}
          {languages.map((entry) => `${entry.name} ${clampHealthScore(entry.percentage)}%`).join(" · ")}
        </p>
      )}

      <div className="mt-4 border-0 border-t border-solid border-[var(--divider)] pt-3">
        <h4 id={`${id}-actions`} className={SUBHEADING_CLASS}>
          {copy.actions}
        </h4>
        {actions.length > 0 ? (
          <ol aria-labelledby={`${id}-actions`} className="m-0 list-none p-0">
            {actions.map((action, index) => {
              const tone = HEALTH_PRIORITY_TONES[action.priority];
              return (
                <li
                  key={`${action.id}-${index}`}
                  data-priority={action.priority}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <div
                    className="min-w-0 [overflow-wrap:anywhere]"
                    style={{ flex: "1 1 200px" }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium"
                        style={{ color: `var(${tone.ink})`, background: `var(${tone.background})` }}
                      >
                        <span aria-hidden="true">{tone.symbol}</span>
                        {copy[action.priority]}
                      </span>
                      <span className="min-w-0 text-[13px] font-medium text-[var(--ink)]">
                        {action.title}
                      </span>
                    </div>
                    <p className="m-0 mt-1 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
                      {action.detail}
                    </p>
                    <p className="tabular m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">
                      {copy.affected.replace("{count}", format(action.affectedCount))}
                    </p>
                  </div>
                  {onRunAction && (
                    <button
                      type="button"
                      aria-label={`${copy.run}${copy.colon}${action.title}`}
                      onClick={() => onRunAction(action.id)}
                      className="btn-secondary h-8 shrink-0 [@media(hover:none)]:h-10"
                      style={{ padding: "0 10px", fontSize: 12.5 }}
                    >
                      {copy.run}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <div
            data-testid="health-all-clear"
            className="mt-2 flex items-start gap-2 rounded-[var(--radius-sm)] p-3"
            style={{ background: isEmpty ? "var(--surface-active)" : "var(--status-ok-soft)" }}
          >
            {!isEmpty && (
              <Check
                size={16}
                weight="bold"
                aria-hidden="true"
                className="mt-0.5 shrink-0"
                style={{ color: "var(--status-ok)" }}
              />
            )}
            <div className="min-w-0">
              <p className="m-0 text-[13px] font-medium text-[var(--ink)]">
                {isEmpty ? copy.emptyTitle : copy.allClearTitle}
              </p>
              <p className="m-0 mt-0.5 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
                {isEmpty ? copy.emptyBody : copy.allClearBody}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
