import { useId, useState, type ReactNode } from "react";
import { TabList, tabPanelProps } from "./TabList";

/**
 * A look back at a starred library: what was starred on this day in earlier years, the
 * projects found early, and which project was the 1st, 10th, 100th star.
 *
 * Controlled and self-contained. The report is described structurally, so this card depends
 * on no engine, and every number and date is checked before it reaches the page. A value that
 * is unknown is shown as a dash or left out, never as a made-up zero. All report text is
 * rendered as plain text.
 */

export interface OnThisDayMemoryView {
  fullName: string;
  yearsAgo: number;
  /** `YYYY-MM-DD`. */
  starredDateKey: string;
  language: string | null;
  currentStars: number;
}

export interface NthStarMilestoneView {
  rank: number;
  fullName: string;
  starredDateKey: string;
  label: string;
}

export interface EarlyScoutGemView {
  fullName: string;
  starsAtDiscovery: number;
  currentStars: number;
  growthMultiplier: number;
  starredDateKey: string;
}

export interface CurationMilestonesViewData {
  totalStarred: number;
  firstStarDateKey: string | null;
  onThisDay: readonly OnThisDayMemoryView[];
  nthMilestones: readonly NthStarMilestoneView[];
  earlyScoutGems: readonly EarlyScoutGemView[];
}

export interface CurationMilestonesCardProps {
  report: CurationMilestonesViewData;
  locale?: string;
  /** Without it, project names are plain text instead of buttons that do nothing. */
  onSelectRepo?: (fullName: string) => void;
  className?: string;
}

/* -------------------------------------------------------------------------- */
/* Copy                                                                        */
/* -------------------------------------------------------------------------- */

export type CurationMilestonesLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const CURATION_MILESTONES_LOCALES: readonly CurationMilestonesLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export type CurationMilestonesTab = "onThisDay" | "earlyScout" | "milestones";

const TAB_ORDER: readonly CurationMilestonesTab[] = ["onThisDay", "earlyScout", "milestones"];

export interface CurationMilestonesCopy {
  title: string;
  /** Takes {count}. */
  total: string;
  /** Takes {date}. */
  firstStar: string;
  /** Takes {date}. */
  starredOn: string;
  tabs: Record<CurationMilestonesTab, string>;
  oneYearAgo: string;
  /** Takes {count}. */
  yearsAgo: string;
  /** Visible labels of the two star counts of an early find. */
  then: string;
  now: string;
  /** Spoken forms; {count} and {growth} are already formatted. */
  stars: string;
  starsUnknown: string;
  growth: string;
  /** For a milestone that comes without a label; takes {rank}. */
  nthStar: string;
  emptyTitle: string;
  emptyBody: string;
  tabEmpty: Record<CurationMilestonesTab, string>;
}

export const CURATION_MILESTONES_COPY: Record<CurationMilestonesLocale, CurationMilestonesCopy> = {
  "zh-TW": {
    title: "收藏里程碑",
    total: "共 {count} 顆星標",
    firstStar: "第一顆：{date}",
    starredOn: "收藏於 {date}",
    tabs: { onThisDay: "歷史上的今天", earlyScout: "慧眼先鋒", milestones: "里程碑" },
    oneYearAgo: "1 年前今天",
    yearsAgo: "{count} 年前今天",
    then: "收藏時",
    now: "如今",
    stars: "{count} 顆星",
    starsUnknown: "星數不明",
    growth: "成長為 {growth} 倍",
    nthStar: "第 {rank} 顆星標",
    emptyTitle: "回憶正在累積中",
    emptyBody: "繼續替喜歡的專案加上星標，值得回顧的時刻會出現在這裡。",
    tabEmpty: {
      onThisDay: "過去的今天沒有收藏紀錄，明天再來看看。",
      earlyScout: "還沒有早期收藏後大幅成長的專案。",
      milestones: "還沒有達成的里程碑。",
    },
  },
  "zh-CN": {
    title: "收藏里程碑",
    total: "共 {count} 颗星标",
    firstStar: "第一颗：{date}",
    starredOn: "收藏于 {date}",
    tabs: { onThisDay: "历史上的今天", earlyScout: "慧眼先锋", milestones: "里程碑" },
    oneYearAgo: "1 年前的今天",
    yearsAgo: "{count} 年前的今天",
    then: "收藏时",
    now: "如今",
    stars: "{count} 颗星",
    starsUnknown: "星数未知",
    growth: "增长为 {growth} 倍",
    nthStar: "第 {rank} 颗星标",
    emptyTitle: "回忆正在积累中",
    emptyBody: "继续给喜欢的项目加上星标，值得回顾的时刻会出现在这里。",
    tabEmpty: {
      onThisDay: "往年的今天没有收藏记录，明天再来看看。",
      earlyScout: "还没有早期收藏后大幅增长的项目。",
      milestones: "还没有达成的里程碑。",
    },
  },
  en: {
    title: "Star milestones",
    total: "Total stars: {count}",
    firstStar: "First star: {date}",
    starredOn: "Starred {date}",
    tabs: { onThisDay: "On this day", earlyScout: "Early finds", milestones: "Milestones" },
    oneYearAgo: "1 year ago today",
    yearsAgo: "{count} years ago today",
    then: "Then",
    now: "Now",
    stars: "{count} stars",
    starsUnknown: "star count unknown",
    growth: "grown to {growth} times the size",
    nthStar: "Star no. {rank}",
    emptyTitle: "Your memories are still taking shape",
    emptyBody: "Keep starring projects you like, and moments worth revisiting will show up here.",
    tabEmpty: {
      onThisDay: "You starred nothing on this day in earlier years. Check back tomorrow.",
      earlyScout: "None of your early stars has taken off yet.",
      milestones: "No milestones reached yet.",
    },
  },
  ja: {
    title: "スターの節目",
    total: "スター合計 {count} 件",
    firstStar: "最初のスター：{date}",
    starredOn: "{date} にスター",
    tabs: { onThisDay: "過去の今日", earlyScout: "先見の明", milestones: "マイルストーン" },
    oneYearAgo: "1 年前の今日",
    yearsAgo: "{count} 年前の今日",
    then: "当時",
    now: "現在",
    stars: "スター {count} 個",
    starsUnknown: "スター数不明",
    growth: "{growth} 倍に成長",
    nthStar: "{rank} 個目のスター",
    emptyTitle: "思い出はこれから増えていきます",
    emptyBody: "気に入ったプロジェクトにスターを付けていくと、振り返りたい瞬間がここに表示されます。",
    tabEmpty: {
      onThisDay: "過去の今日に付けたスターはありません。明日また見てみましょう。",
      earlyScout: "早くに見つけて大きく成長したプロジェクトは、まだありません。",
      milestones: "達成したマイルストーンはまだありません。",
    },
  },
  ko: {
    title: "스타 마일스톤",
    total: "전체 스타 {count}개",
    firstStar: "첫 스타: {date}",
    starredOn: "{date}에 스타",
    tabs: { onThisDay: "과거의 오늘", earlyScout: "빠른 안목", milestones: "마일스톤" },
    oneYearAgo: "1년 전 오늘",
    yearsAgo: "{count}년 전 오늘",
    then: "당시",
    now: "현재",
    stars: "스타 {count}개",
    starsUnknown: "스타 수 알 수 없음",
    growth: "{growth}배로 성장",
    nthStar: "{rank}번째 스타",
    emptyTitle: "추억이 쌓이는 중입니다",
    emptyBody: "마음에 드는 프로젝트에 계속 스타를 누르면 돌아볼 만한 순간이 여기에 표시됩니다.",
    tabEmpty: {
      onThisDay: "과거의 오늘에 누른 스타가 없습니다. 내일 다시 확인해 보세요.",
      earlyScout: "일찍 발견한 뒤 크게 성장한 프로젝트가 아직 없습니다.",
      milestones: "아직 달성한 마일스톤이 없습니다.",
    },
  },
};

/** Reads a language tag the way the app does, except that unknown tags are English. */
export function resolveCurationMilestonesLocale(locale?: string | null): CurationMilestonesLocale {
  const tag = typeof locale === "string" ? locale.trim().replace(/_/g, "-").toLowerCase() : "";
  if (/^zh-(tw|hk|mo|hant)(-|$)/.test(tag)) return "zh-TW";
  if (/^zh(-(cn|sg|hans)(-|$)|$)/.test(tag)) return "zh-CN";
  if (/^ja(-|$)/.test(tag)) return "ja";
  if (/^ko(-|$)/.test(tag)) return "ko";
  return "en";
}

/* -------------------------------------------------------------------------- */
/* Formatting                                                                  */
/* -------------------------------------------------------------------------- */

const UNKNOWN = "—";

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** One decimal at most, without a trailing ".0". */
const oneDecimal = (value: number) => String(Math.round(value * 10) / 10);

/** `980`, `12.4k`, `1.2M`; a dash for NaN, negative and infinite values. */
export function formatMilestoneStars(value: unknown): string {
  if (!isCount(value)) return UNKNOWN;
  const count = Math.floor(value);
  if (count < 1000) return String(count);
  // 999,950 would round to "1000k"
  return count < 999_950 ? `${oneDecimal(count / 1000)}k` : `${oneDecimal(count / 1_000_000)}M`;
}

/** `14.2` or `1,250`; null when there is no growth to speak of. */
export function formatGrowthMultiplier(value: unknown): string | null {
  if (!isCount(value) || value === 0) return null;
  return value < 100 ? oneDecimal(value) : Math.round(value).toLocaleString("en-US");
}

/** The date in the words of the locale, or null when the key is not a real calendar day. */
export function formatMilestoneDate(
  dateKey: unknown,
  locale: CurationMilestonesLocale,
): string | null {
  if (typeof dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const date = new Date(`${dateKey}T00:00:00Z`);
  // Some engines roll February 30 over to March
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) return null;
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: locale === "en" ? "short" : "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** Entries that name a project; the tab counts and the lists both use this. */
function named<T extends { fullName: string }>(items: readonly T[] | null | undefined): T[] {
  return (items ?? []).filter(
    (item) => typeof item?.fullName === "string" && item.fullName.trim() !== "",
  );
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const LIST_CLASS = "m-0 list-none p-0";
const META_CLASS =
  "tabular mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-muted)]";

function RepoName({ name, onSelect }: { name: string; onSelect?: (name: string) => void }) {
  const className =
    "font-mono-code block min-w-0 max-w-full truncate text-left text-[13px] font-medium text-[var(--ink)]";
  if (!onSelect) {
    return (
      <span title={name} className={className}>
        {name}
      </span>
    );
  }
  return (
    <button
      type="button"
      title={name}
      onClick={() => onSelect(name)}
      className={`${className} cursor-pointer border-0 bg-transparent p-0 hover:underline`}
      style={{ minHeight: 24 }}
    >
      {name}
    </button>
  );
}

/** `12.4k ★` on screen, a full phrase for screen readers. */
function Stars({ value, copy }: { value: number; copy: CurationMilestonesCopy }) {
  const text = formatMilestoneStars(value);
  return (
    <span className="whitespace-nowrap">
      <span aria-hidden="true">{text} ★</span>
      <span className="sr-only">
        {text === UNKNOWN ? copy.starsUnknown : copy.stars.replace("{count}", text)}
      </span>
    </span>
  );
}

function StarredOn({
  dateKey,
  language,
}: {
  dateKey: string;
  language: CurationMilestonesLocale;
}) {
  const date = formatMilestoneDate(dateKey, language);
  if (!date) return null;
  return (
    <time dateTime={dateKey}>
      {CURATION_MILESTONES_COPY[language].starredOn.replace("{date}", date)}
    </time>
  );
}

export function CurationMilestonesCard({
  report,
  locale,
  onSelectRepo,
  className,
}: CurationMilestonesCardProps) {
  const language = resolveCurationMilestonesLocale(locale);
  const copy = CURATION_MILESTONES_COPY[language];
  const id = useId();
  // Until the reader picks a tab, the card follows the data, which may arrive later.
  const [chosenTab, setChosenTab] = useState<CurationMilestonesTab | null>(null);

  const memories = named(report.onThisDay);
  const gems = named(report.earlyScoutGems);
  const milestones = named(report.nthMilestones);
  const counts: Record<CurationMilestonesTab, number> = {
    onThisDay: memories.length,
    earlyScout: gems.length,
    milestones: milestones.length,
  };
  const firstWithData = TAB_ORDER.find((tab) => counts[tab] > 0);
  const activeTab = chosenTab ?? firstWithData ?? TAB_ORDER[0];

  const firstDate = formatMilestoneDate(report.firstStarDateKey, language);
  const summary = [
    isCount(report.totalStarred) &&
      copy.total.replace("{count}", Math.floor(report.totalStarred).toLocaleString(language)),
    firstDate && copy.firstStar.replace("{date}", firstDate),
  ].filter(Boolean);

  const yearsAgoLabel = (value: number) => {
    const years = isCount(value) ? Math.floor(value) : 0;
    if (years < 1) return null;
    return years === 1 ? copy.oneYearAgo : copy.yearsAgo.replace("{count}", String(years));
  };

  const renderPanel = (tab: CurationMilestonesTab): ReactNode => {
    if (counts[tab] === 0) {
      return (
        <div
          data-testid="milestones-empty"
          className="mt-3 rounded-[var(--radius-sm)] bg-[var(--surface-active)] p-3"
        >
          {!firstWithData && (
            <p className="m-0 mb-0.5 text-[13px] font-medium text-[var(--ink)]">
              {copy.emptyTitle}
            </p>
          )}
          <p className="m-0 text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
            {firstWithData ? copy.tabEmpty[tab] : copy.emptyBody}
          </p>
        </div>
      );
    }

    if (tab === "onThisDay") {
      return (
        <ul className={LIST_CLASS}>
          {memories.map((memory, index) => {
            const years = yearsAgoLabel(memory.yearsAgo);
            return (
              <li key={`${memory.fullName}-${index}`} data-testid="memory-item" className="py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {years && <span className="badge-subtle">{years}</span>}
                  <RepoName name={memory.fullName} onSelect={onSelectRepo} />
                </div>
                <div className={META_CLASS}>
                  {memory.language && <span>{memory.language}</span>}
                  <Stars value={memory.currentStars} copy={copy} />
                  <StarredOn dateKey={memory.starredDateKey} language={language} />
                </div>
              </li>
            );
          })}
        </ul>
      );
    }

    if (tab === "earlyScout") {
      return (
        <ul className={LIST_CLASS}>
          {gems.map((gem, index) => {
            const growth = formatGrowthMultiplier(gem.growthMultiplier);
            return (
              <li key={`${gem.fullName}-${index}`} data-testid="gem-item" className="py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <RepoName name={gem.fullName} onSelect={onSelectRepo} />
                  {growth && (
                    <span data-testid="growth-badge" className="badge-starlight">
                      <span aria-hidden="true">{growth}×</span>
                      <span className="sr-only">{copy.growth.replace("{growth}", growth)}</span>
                    </span>
                  )}
                </div>
                <div className={META_CLASS}>
                  <span className="flex flex-wrap items-center gap-x-1.5 text-[var(--ink-secondary)]">
                    <span className="whitespace-nowrap">
                      {copy.then} <Stars value={gem.starsAtDiscovery} copy={copy} />
                    </span>
                    <span aria-hidden="true">→</span>
                    <span className="whitespace-nowrap">
                      {copy.now} <Stars value={gem.currentStars} copy={copy} />
                    </span>
                  </span>
                  <StarredOn dateKey={gem.starredDateKey} language={language} />
                </div>
              </li>
            );
          })}
        </ul>
      );
    }

    return (
      <ol className={LIST_CLASS}>
        {milestones.map((milestone, index) => {
          const rank =
            isCount(milestone.rank) && milestone.rank >= 1
              ? Math.floor(milestone.rank).toLocaleString(language)
              : null;
          const label = milestone.label?.trim() || (rank && copy.nthStar.replace("{rank}", rank));
          return (
            <li
              key={`${milestone.fullName}-${index}`}
              data-testid="milestone-item"
              className="relative flex items-start gap-3 py-2.5"
            >
              {/* The axis runs from this marker to the next one, behind both */}
              {index < milestones.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute w-px bg-[var(--border-strong)]"
                  style={{ left: 24, top: 22, bottom: -22 }}
                />
              )}
              {/* The label next to it says the rank in words */}
              <span
                aria-hidden="true"
                data-testid="milestone-rank"
                className="tabular relative flex shrink-0 items-center justify-center rounded-full bg-[var(--surface)] text-[12px] font-medium text-[var(--ink)]"
                style={{
                  minWidth: 48,
                  height: 24,
                  padding: "0 6px",
                  boxShadow: "inset 0 0 0 1px var(--border-strong)",
                }}
              >
                {rank ?? "★"}
              </span>
              <div className="min-w-0 flex-1">
                <RepoName name={milestone.fullName} onSelect={onSelectRepo} />
                <div className={META_CLASS}>
                  {label && (
                    <span className="min-w-0 text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                      {label}
                    </span>
                  )}
                  <StarredOn dateKey={milestone.starredDateKey} language={language} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    );
  };

  return (
    <section
      lang={language}
      aria-labelledby={`${id}-title`}
      data-testid="curation-milestones-card"
      className={["card-surface min-w-0 p-4", className].filter(Boolean).join(" ")}
    >
      <h3 id={`${id}-title`} className="heading-section m-0">
        {copy.title}
      </h3>
      {summary.length > 0 && (
        <p
          data-testid="milestones-summary"
          className="tabular m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]"
        >
          {summary.join(" · ")}
        </p>
      )}

      <div className="page-tabs-row mt-2">
        <TabList<CurationMilestonesTab>
          ariaLabel={copy.title}
          activeId={activeTab}
          onSelect={setChosenTab}
          panelIdPrefix={id}
          items={TAB_ORDER.map((tab) => ({
            id: tab,
            label: copy.tabs[tab],
            badge: (
              <span className="tabular text-[11.5px] font-normal text-[var(--ink-muted)]">
                {counts[tab]}
              </span>
            ),
          }))}
        />
      </div>

      {/* Every panel stays in the page, so each tab's aria-controls has a target */}
      {TAB_ORDER.map((tab) => {
        const active = tab === activeTab;
        const hasButtons = Boolean(onSelectRepo) && counts[tab] > 0;
        return (
          <div
            key={tab}
            {...tabPanelProps(id, tab)}
            hidden={!active}
            tabIndex={active && !hasButtons ? 0 : undefined}
            className="pt-1"
          >
            {active && renderPanel(tab)}
          </div>
        );
      })}
    </section>
  );
}
