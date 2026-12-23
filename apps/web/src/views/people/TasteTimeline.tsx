import { memo, useMemo, useState } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import type { Decision, Repo, StarEvent, SupportedLocale } from "@asterism/core";
import { buildTasteTimeline, type TasteSegment } from "./constellationLayout";
import { findRise, toBands, toRows, type Dimension } from "./timelineBands";

interface TimelineCopy {
  title: string;
  subtitle: string;
  dimensionAria: string;
  topics: string;
  languages: string;
  other: string;
  quiet: string;
  shift: string;
  /** Explains the amber band. */
  rise: (gain: number) => string;
  repos: (n: number) => string;
  emptyTitle: string;
  emptyBody: string;
}

const COPY: Record<SupportedLocale, TimelineCopy> = {
  "zh-TW": {
    title: "你的開源品味軌跡",
    subtitle: "近 6 個月收錄與星標專案的組成變化。",
    dimensionAria: "檢視維度",
    topics: "主題",
    languages: "語言",
    other: "其他",
    quiet: "無新增",
    rise: (n) => `較上月 +${n}`,
    shift: "重心轉移",
    repos: (n) => `${n} 個專案`,
    emptyTitle: "近 6 個月還沒有軌跡",
    emptyBody: "收錄專案或同步你的 GitHub 星標後，這裡會逐月呈現你的興趣變化。",
  },
  "zh-CN": {
    title: "你的开源品味轨迹",
    subtitle: "近 6 个月收录与星标项目的组成变化。",
    dimensionAria: "查看维度",
    topics: "主题",
    languages: "语言",
    other: "其他",
    quiet: "无新增",
    rise: (n) => `较上月 +${n}`,
    shift: "重心转移",
    repos: (n) => `${n} 个项目`,
    emptyTitle: "近 6 个月还没有轨迹",
    emptyBody: "收录项目或同步你的 GitHub 星标后，这里会逐月呈现你的兴趣变化。",
  },
  en: {
    title: "Your taste over time",
    subtitle: "What you kept and starred over the last 6 months.",
    dimensionAria: "Group by",
    topics: "Topics",
    languages: "Languages",
    other: "Other",
    quiet: "Nothing new",
    rise: (n) => `+${n} on last month`,
    shift: "Focus moved",
    repos: (n) => `${n} ${n === 1 ? "repo" : "repos"}`,
    emptyTitle: "Nothing from the last 6 months yet",
    emptyBody: "Keep a repo or sync your GitHub stars to see your interests change month by month.",
  },
  ja: {
    title: "好みの移り変わり",
    subtitle: "直近 6 か月に保存・スターしたリポジトリの内訳です。",
    dimensionAria: "表示する項目",
    topics: "トピック",
    languages: "言語",
    other: "その他",
    quiet: "追加なし",
    rise: (n) => `前月比 +${n}`,
    shift: "関心の移動",
    repos: (n) => `${n} 件`,
    emptyTitle: "直近 6 か月の記録はまだありません",
    emptyBody: "リポジトリを保存するか GitHub のスターを同期すると、関心の変化が月ごとに表示されます。",
  },
  ko: {
    title: "취향의 변화",
    subtitle: "최근 6개월 동안 보관하고 스타한 저장소의 구성입니다.",
    dimensionAria: "보기 기준",
    topics: "주제",
    languages: "언어",
    other: "기타",
    quiet: "추가 없음",
    rise: (n) => `지난달보다 +${n}`,
    shift: "관심 이동",
    repos: (n) => `${n}개`,
    emptyTitle: "최근 6개월 기록이 아직 없습니다",
    emptyBody: "저장소를 보관하거나 GitHub 스타를 동기화하면 관심사의 변화가 월별로 표시됩니다.",
  },
};

const bandColor = (band: TasteSegment, rising: boolean): string =>
  rising ? "var(--starlight)" : band.label === null ? "var(--tt-rest)" : `var(--tt-${band.seriesIndex})`;

export interface TasteTimelineProps {
  locale: SupportedLocale;
  /** The user's GitHub login; without it only kept repositories are counted. */
  me?: string;
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
  events: StarEvent[];
  excludeCuratedLists?: boolean;
  className?: string;
}

function TasteTimelineInner({
  locale,
  me,
  decisions,
  repos,
  events,
  excludeCuratedLists = true,
  className = "",
}: TasteTimelineProps) {
  const copy = COPY[locale] ?? COPY.en;
  const [dimension, setDimension] = useState<Dimension>("topics");
  const timeline = useMemo(
    () => buildTasteTimeline({ me, decisions, repos, events, excludeCuratedLists }),
    [me, decisions, repos, events, excludeCuratedLists],
  );
  const monthFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", timeZone: "UTC" }),
    [locale],
  );
  const rows = useMemo(() => toRows(timeline.months), [timeline]);
  const rise = useMemo(() => findRise(timeline.months, dimension), [timeline, dimension]);
  const dateOf = (month: string) => new Date(`${month}-01T00:00:00Z`);
  const shift = dimension === "topics" ? timeline.topicShift : timeline.languageShift;

  return (
    <section className={`tt-root ${className}`} aria-label={copy.title}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>
        </div>
        {!timeline.isEmpty && (
          <div
            role="group"
            aria-label={copy.dimensionAria}
            className="flex shrink-0 gap-0.5 rounded-[7px] p-0.5"
            style={{ background: "var(--surface-active)", boxShadow: "inset 0 0 0 1px var(--border)" }}
          >
            {(["topics", "languages"] as const).map((key) => {
              const selected = dimension === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setDimension(key)}
                  className="tt-toggle cursor-pointer rounded-[5px] border-0 px-2.5 py-1 text-[12px] font-medium"
                  style={{
                    background: selected ? "var(--segment-active-bg)" : "transparent",
                    boxShadow: selected ? "var(--shadow-control)" : "none",
                    color: selected ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  {copy[key]}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {timeline.isEmpty ? (
        <div className="card-surface px-6 py-12 text-center" data-testid="taste-timeline-empty">
          <p className="m-0 text-[14.5px] font-medium" style={{ color: "var(--ink)" }}>
            {copy.emptyTitle}
          </p>
          <p className="mx-auto mt-1.5 mb-0 max-w-[44ch] text-[13px]" style={{ color: "var(--ink-muted)" }}>
            {copy.emptyBody}
          </p>
        </div>
      ) : (
        <div className="card-surface px-4 py-1.5 sm:px-5">
          {shift && (
            <p
              className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 border-b py-2.5 text-[12.5px]"
              style={{ borderColor: "var(--divider)", color: "var(--ink-muted)" }}
              data-testid="taste-timeline-shift"
            >
              {copy.shift}
              <span className="font-medium" style={{ color: "var(--ink)" }}>{shift.from}</span>
              <ArrowRight size={12} aria-hidden="true" />
              <span className="font-medium" style={{ color: "var(--ink)" }}>{shift.to}</span>
            </p>
          )}
          <ol className="m-0 list-none p-0">
            {rows.map((row) => {
              if (row.kind === "quiet") {
                const ends = [row.months[0], ...row.months.slice(1).slice(-1)];
                return (
                  <li
                    key={row.months[0].month}
                    className="flex flex-wrap items-center gap-x-2.5 border-t py-2 text-[12px] first:border-t-0"
                    style={{ borderColor: "var(--divider)", color: "var(--ink-muted)" }}
                    data-testid="taste-timeline-quiet"
                  >
                    <span className="tabular">{ends.map(({ month }) => monthFormat.format(dateOf(month))).join(" – ")}</span>
                    <span>{copy.quiet}</span>
                    {/* One hollow dot per month, so a long pause still looks longer. */}
                    <span aria-hidden="true" className="inline-flex gap-1">
                      {row.months.map(({ month }) => (
                        <span
                          key={month}
                          data-month={month}
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ boxShadow: "inset 0 0 0 1px var(--border-strong)" }}
                        />
                      ))}
                    </span>
                  </li>
                );
              }
              const { month } = row;
              const bands = toBands(month[dimension]).map((band) => ({
                ...band,
                rising: rise !== null && rise.month === month.month && rise.label === band.label,
              }));
              return (
                <li
                  key={month.month}
                  data-month={month.month}
                  className="grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 border-t py-3 first:border-t-0"
                  style={{ borderColor: "var(--divider)" }}
                >
                  <div>
                    <div className="tabular text-[12.5px] font-medium" style={{ color: "var(--ink)" }}>
                      {monthFormat.format(dateOf(month.month))}
                    </div>
                    <div className="tabular text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                      {copy.repos(month.total)}
                    </div>
                  </div>
                  <div className="min-w-0 pt-1">
                    <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-[4px]" aria-hidden="true">
                      {bands.map((band) => (
                        <span
                          key={band.label ?? ""}
                          title={`${band.label ?? copy.other} · ${copy.repos(band.count)}`}
                          className="min-w-[3px]"
                          data-rising={band.rising ? "" : undefined}
                          style={{ flex: `${band.count} 1 0`, background: bandColor(band, band.rising) }}
                        />
                      ))}
                    </div>
                    <ul className="mt-2 mb-0 flex list-none flex-wrap gap-x-3.5 gap-y-1 p-0 text-[12px]">
                      {bands.map((band) => (
                        <li key={band.label ?? ""} className="inline-flex min-w-0 items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: bandColor(band, band.rising) }}
                          />
                          <span className="truncate" style={{ color: "var(--ink-secondary)" }}>
                            {band.label ?? copy.other}
                          </span>
                          <span className="tabular" style={{ color: "var(--ink-muted)" }}>
                            {Math.round(band.share * 100)}%
                          </span>
                          {band.rising && rise && (
                            <span className="tabular" style={{ color: "var(--starlight-ink)" }}>
                              {copy.rise(rise.gain)}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

/** One proportional bar per month: how the user's topics and languages shifted. */
export const TasteTimeline = memo(TasteTimelineInner);
