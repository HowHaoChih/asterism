/**
 * Observatory recap: the last 30, 90 or 365 days of curation as four story cards.
 *
 * The caller owns the numbers and the period; the dialog only keeps the current card. It shows
 * `summary` as given, renders every name as text and makes no request of its own beyond the
 * avatars. The five-locale copy lives here, so the global message catalogue stays untouched.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Binoculars, CaretLeft, CaretRight, Check, Copy, Star, X } from "@phosphor-icons/react";
import {
  RETROSPECTIVE_PERIODS,
  formatRetrospectiveMarkdown,
  normalizeLocale,
  type RetrospectivePeriodDays,
  type RetrospectiveSummary,
  type SupportedLocale,
} from "@asterism/core";
import { isTopmostDialog, useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { formatStars, languageColor } from "../lib/format";
import { UserAvatar } from "./UserAvatar";

export interface RetrospectiveModalProps {
  open: boolean;
  summary: RetrospectiveSummary;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Called with a period other than the current one; answer with a new `summary`. */
  onPeriodChange: (periodDays: RetrospectivePeriodDays) => void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

interface RetrospectiveStrings {
  title: string;
  close: string;
  periodGroup: string;
  period: (days: number) => string;
  cards: string;
  /** Card titles, in order. */
  slides: readonly [string, string, string, string];
  previous: string;
  next: string;
  reviewed: string;
  kept: string;
  selectivity: string;
  activeDays: string;
  annotated: string;
  busiestDay: string;
  busiestCount: (count: string) => string;
  topics: string;
  keptBy: (count: string) => string;
  curators: (count: string) => string;
  copy: string;
  copied: string;
  copyFailed: string;
  noLanguages: string;
  noCurators: string;
  noStandouts: string;
  emptyTitle: string;
  emptyBody: string;
}

export const RETROSPECTIVE_STRINGS: Record<SupportedLocale, RetrospectiveStrings> = {
  "zh-TW": {
    title: "開源探索回顧",
    close: "關閉開源探索回顧",
    periodGroup: "回顧週期",
    period: (days) => `${days} 天`,
    cards: "回顧卡片",
    slides: ["策展總覽", "技術光譜", "伯樂共振 MVP", "慧眼精選代表作"],
    previous: "上一頁",
    next: "下一頁",
    reviewed: "審閱專案",
    kept: "收錄專案",
    selectivity: "精選率",
    activeDays: "活躍天數",
    annotated: "附個人筆記",
    busiestDay: "最高產日",
    busiestCount: (n) => `${n} 個專案`,
    topics: "熱門主題",
    keptBy: (n) => `帶來 ${n} 個收錄`,
    curators: (n) => `${n} 位伯樂`,
    copy: "複製 Markdown 回顧",
    copied: "已複製",
    copyFailed: "複製失敗，請允許使用剪貼簿",
    noLanguages: "收錄的專案還沒有語言或主題資料。",
    noCurators: "這段期間的收錄還沒有伯樂推薦紀錄。",
    noStandouts: "這段期間還沒有收錄專案，遇到喜歡的就留下來吧。",
    emptyTitle: "這段星空正等著你探索",
    emptyBody: "審閱幾個專案，下次回來就能看到你的策展故事。也可以換個更長的週期看看。",
  },
  "zh-CN": {
    title: "开源探索回顾",
    close: "关闭开源探索回顾",
    periodGroup: "回顾周期",
    period: (days) => `${days} 天`,
    cards: "回顾卡片",
    slides: ["策展总览", "技术光谱", "伯乐共振 MVP", "慧眼精选代表作"],
    previous: "上一页",
    next: "下一页",
    reviewed: "审阅项目",
    kept: "收录项目",
    selectivity: "精选率",
    activeDays: "活跃天数",
    annotated: "附个人笔记",
    busiestDay: "最高产日",
    busiestCount: (n) => `${n} 个项目`,
    topics: "热门主题",
    keptBy: (n) => `带来 ${n} 个收录`,
    curators: (n) => `${n} 位伯乐`,
    copy: "复制 Markdown 回顾",
    copied: "已复制",
    copyFailed: "复制失败，请允许使用剪贴板",
    noLanguages: "收录的项目还没有语言或主题数据。",
    noCurators: "这段时间的收录还没有伯乐推荐记录。",
    noStandouts: "这段时间还没有收录项目，遇到喜欢的就留下来吧。",
    emptyTitle: "这片星空正等着你探索",
    emptyBody: "审阅几个项目，下次回来就能看到你的策展故事。也可以换个更长的周期看看。",
  },
  en: {
    title: "Observatory recap",
    close: "Close observatory recap",
    periodGroup: "Recap period",
    period: (days) => `${days}d`,
    cards: "Recap cards",
    slides: ["Curation overview", "Tech spectrum", "MVP curators", "Standout picks"],
    previous: "Previous",
    next: "Next",
    reviewed: "Reviewed",
    kept: "Kept",
    selectivity: "Keep rate",
    activeDays: "Active days",
    annotated: "With notes",
    busiestDay: "Busiest day",
    busiestCount: (n) => `${n} reviewed`,
    topics: "Top topics",
    keptBy: (n) => `${n} kept`,
    curators: (n) => (n === "1" ? "1 curator" : `${n} curators`),
    copy: "Copy Markdown recap",
    copied: "Copied",
    copyFailed: "Copy failed. Allow clipboard access and try again.",
    noLanguages: "The projects you kept have no language or topic data yet.",
    noCurators: "No curator had starred the projects you kept in this period.",
    noStandouts: "Nothing kept in this period yet. Save the next project you like.",
    emptyTitle: "This patch of sky is waiting for you",
    emptyBody:
      "Review a few projects and your curation story will appear here. A longer period may already have one.",
  },
  ja: {
    title: "オープンソース探索の振り返り",
    close: "オープンソース探索の振り返りを閉じる",
    periodGroup: "振り返りの期間",
    period: (days) => `${days}日`,
    cards: "振り返りカード",
    slides: ["キュレーション概要", "技術スペクトル", "MVP キュレーター", "注目の保存リポジトリ"],
    previous: "前へ",
    next: "次へ",
    reviewed: "確認",
    kept: "保存",
    selectivity: "保存率",
    activeDays: "活動日数",
    annotated: "メモ付き",
    busiestDay: "最も活発な日",
    busiestCount: (n) => `${n}件`,
    topics: "人気トピック",
    keptBy: (n) => `保存 ${n}件`,
    curators: (n) => `キュレーター ${n}人`,
    copy: "Markdown の振り返りをコピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください",
    noLanguages: "保存したリポジトリには、まだ言語やトピックの情報がありません。",
    noCurators: "この期間の保存には、キュレーターの推薦がまだありません。",
    noStandouts: "この期間に保存したリポジトリはまだありません。気に入ったものを残しましょう。",
    emptyTitle: "この星空はあなたの探索を待っています",
    emptyBody:
      "いくつかのリポジトリを確認すると、ここに振り返りが表示されます。より長い期間も試してみてください。",
  },
  ko: {
    title: "오픈소스 탐색 회고",
    close: "오픈소스 탐색 회고 닫기",
    periodGroup: "회고 기간",
    period: (days) => `${days}일`,
    cards: "회고 카드",
    slides: ["큐레이션 개요", "기술 스펙트럼", "MVP 큐레이터", "대표 보관 저장소"],
    previous: "이전",
    next: "다음",
    reviewed: "검토",
    kept: "보관",
    selectivity: "보관율",
    activeDays: "활동 일수",
    annotated: "메모 포함",
    busiestDay: "가장 활발한 날",
    busiestCount: (n) => `${n}개`,
    topics: "인기 주제",
    keptBy: (n) => `보관 ${n}개`,
    curators: (n) => `큐레이터 ${n}명`,
    copy: "Markdown 회고 복사",
    copied: "복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요",
    noLanguages: "보관한 저장소에 아직 언어나 주제 정보가 없습니다.",
    noCurators: "이 기간에 보관한 저장소에는 아직 큐레이터 추천이 없습니다.",
    noStandouts: "이 기간에 보관한 저장소가 아직 없습니다. 마음에 드는 저장소를 보관해 보세요.",
    emptyTitle: "이 밤하늘이 탐색을 기다리고 있습니다",
    emptyBody: "저장소를 몇 개 검토하면 여기에 회고가 나타납니다. 더 긴 기간도 살펴보세요.",
  },
};

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */

const SLIDE_COUNT = 4;
const PANEL_ID = "retrospective-panel";
const tabId = (index: number) => `retrospective-tab-${index}`;
const GITHUB_REPO = /^[\w-]+\/[\w.-]+$/;

function formatDay(dateKey: string, locale: SupportedLocale): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col-reverse justify-end gap-0.5">
      <dt className="text-[12.5px] text-[var(--ink-muted)]">{label}</dt>
      <dd className="m-0 text-[22px] font-semibold tabular-nums leading-tight text-[var(--ink)]">
        {value}
      </dd>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="m-0 text-[14px] leading-[1.6] text-[var(--ink-muted)]">{children}</p>;
}

interface SlideProps {
  summary: RetrospectiveSummary;
  t: RetrospectiveStrings;
  locale: SupportedLocale;
}

function OverviewSlide({ summary, t, locale }: SlideProps) {
  const count = (n: number) => n.toLocaleString(locale);
  return (
    <>
      <p className="m-0 flex flex-wrap items-baseline gap-x-3">
        <span className="text-[56px] font-semibold tabular-nums leading-none tracking-[-0.03em] text-[var(--ink)]">
          {summary.selectivityPercent.toLocaleString(locale)}%
        </span>
        <span className="text-[14px] text-[var(--ink-secondary)]">{t.selectivity}</span>
      </p>
      <dl className="m-0 mt-7 grid grid-cols-2 gap-x-6 gap-y-5">
        <Stat label={t.reviewed} value={count(summary.totalReviewed)} />
        <Stat label={t.kept} value={count(summary.keptCount)} />
        <Stat label={t.activeDays} value={count(summary.activeDays)} />
        <Stat label={t.annotated} value={count(summary.annotatedCount)} />
      </dl>
      {summary.busiestDay && (
        <p className="m-0 mt-6 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-0 border-t border-solid border-[var(--divider)] pt-4 text-[14px]">
          <span className="text-[var(--ink-muted)]">{t.busiestDay}</span>
          <span className="font-medium text-[var(--ink)]">
            {formatDay(summary.busiestDay.dateKey, locale)}
          </span>
          <span className="tabular-nums text-[var(--ink-secondary)]">
            {t.busiestCount(count(summary.busiestDay.count))}
          </span>
        </p>
      )}
    </>
  );
}

function SpectrumSlide({ summary, t, locale }: SlideProps) {
  const { topLanguages, topTopics } = summary;
  if (topLanguages.length === 0 && topTopics.length === 0) return <Note>{t.noLanguages}</Note>;
  return (
    <>
      <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
        {topLanguages.map(({ name, count, percentage }) => (
          <li key={name} data-testid="retrospective-language">
            <div className="flex items-baseline gap-3 text-[14px]">
              <span className="mr-auto min-w-0 font-medium text-[var(--ink)] [overflow-wrap:anywhere]">
                {name}
              </span>
              <span className="tabular-nums text-[var(--ink-muted)]">
                {count.toLocaleString(locale)}
              </span>
              <span className="min-w-12 text-right tabular-nums text-[var(--ink-secondary)]">
                {percentage.toLocaleString(locale)}%
              </span>
            </div>
            <div
              aria-hidden="true"
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--surface-active)]"
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, Math.max(0, percentage))}%`,
                  background: languageColor(name),
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      {topTopics.length > 0 && (
        <>
          <h4 className="m-0 mb-2.5 mt-6 text-[12.5px] font-medium text-[var(--ink-muted)]">
            {t.topics}
          </h4>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {topTopics.map(({ topic, count }) => (
              <li
                key={topic}
                data-testid="retrospective-topic"
                className="inline-flex max-w-full items-baseline gap-1.5 rounded-full bg-[var(--surface-active)] px-2.5 py-1 text-[12.5px] text-[var(--ink-secondary)]"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{topic}</span>
                <span className="tabular-nums text-[var(--ink-muted)]">
                  {count.toLocaleString(locale)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function CuratorsSlide({ summary, t, locale }: SlideProps) {
  if (summary.mvpCurators.length === 0) return <Note>{t.noCurators}</Note>;
  return (
    <ol className="m-0 flex list-none flex-col gap-5 p-0">
      {summary.mvpCurators.map(({ login, keptCount }, index) => {
        const first = index === 0;
        return (
          <li key={login} data-testid="retrospective-curator" className="flex items-center gap-3.5">
            <span className="w-4 shrink-0 text-[14px] tabular-nums text-[var(--ink-muted)]">
              {index + 1}
            </span>
            <UserAvatar login={login} size={first ? 56 : 36} />
            <span className="flex min-w-0 flex-col items-start gap-1">
              <span
                className={`font-mono-code max-w-full text-[var(--ink)] [overflow-wrap:anywhere] ${
                  first ? "text-[17px] font-semibold" : "text-[14px] font-medium"
                }`}
              >
                @{login}
              </span>
              <span className="text-starlight text-[12.5px] tabular-nums">
                {t.keptBy(keptCount.toLocaleString(locale))}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function StandoutsSlide({ summary, t, locale }: SlideProps) {
  if (summary.standoutRepos.length === 0) return <Note>{t.noStandouts}</Note>;
  return (
    <ol className="m-0 list-none divide-x-0 divide-y divide-solid divide-[var(--divider)] p-0">
      {summary.standoutRepos.map(({ fullName, language, stars, curatorsCount }) => (
        <li key={fullName} data-testid="retrospective-repo" className="py-3 first:pt-0">
          {GITHUB_REPO.test(fullName) ? (
            <a
              href={`https://github.com/${fullName}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono-code text-[14px] font-medium text-[var(--ink)] no-underline [overflow-wrap:anywhere] hover:underline"
            >
              {fullName}
            </a>
          ) : (
            <span className="font-mono-code text-[14px] font-medium text-[var(--ink)] [overflow-wrap:anywhere]">
              {fullName}
            </span>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[12.5px] text-[var(--ink-muted)]">
            {language && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                  style={{ background: languageColor(language) }}
                />
                {language}
              </span>
            )}
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Star size={13} aria-hidden="true" />
              {formatStars(stars)}
            </span>
            {curatorsCount > 0 && (
              <span className="text-starlight tabular-nums">
                {t.curators(curatorsCount.toLocaleString(locale))}
              </span>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

const SLIDES = [OverviewSlide, SpectrumSlide, CuratorsSlide, StandoutsSlide];

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

/** Four recap cards. Every opening starts at the first one. */
export function RetrospectiveModal({ open, ...props }: RetrospectiveModalProps) {
  return open ? <RetrospectiveDialog {...props} /> : null;
}

function RetrospectiveDialog({
  summary,
  locale: requestedLocale,
  onPeriodChange,
  onClose,
}: Omit<RetrospectiveModalProps, "open">) {
  const locale = normalizeLocale(requestedLocale, "en");
  const t = RETROSPECTIVE_STRINGS[locale];
  const isEmpty = summary.totalReviewed === 0;

  const [slide, setSlide] = useState(0);
  const [copyState, setCopyState] = useState<"copied" | "failed" | null>(null);
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const tabListRef = useRef<HTMLDivElement>(null);
  /** Changes with the content, so a slow clipboard cannot confirm a recap no longer shown. */
  const copyToken = useRef(0);

  const goTo = (target: number) => {
    const next = Math.min(SLIDE_COUNT - 1, Math.max(0, target));
    if (next === slide) return;
    const active = document.activeElement;
    if (tabListRef.current?.contains(active)) {
      tabListRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    } else if (active?.closest(`#${PANEL_ID}`)) {
      // The focused control leaves with its card.
      panelRef.current?.focus({ preventScroll: true });
    }
    setSlide(next);
  };

  // On the document, so the keys also work when nothing inside the dialog has the focus.
  const onKeyRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKeyRef.current = (event) => {
    if (isEmpty || event.defaultPrevented || !isTopmostDialog(panelRef.current)) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let next: number;
    if (event.key === "ArrowRight") next = slide + 1;
    else if (event.key === "ArrowLeft") next = slide - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = SLIDE_COUNT - 1;
    else return;
    event.preventDefault();
    goTo(next);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onKeyRef.current(event);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    setCopyState(null);
    return () => {
      copyToken.current += 1;
    };
  }, [summary, slide, locale]);

  useEffect(() => {
    if (!copyState) return;
    const timer = window.setTimeout(() => setCopyState(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copyMarkdown = async () => {
    const token = ++copyToken.current;
    let result: "copied" | "failed" = "copied";
    try {
      await navigator.clipboard.writeText(formatRetrospectiveMarkdown(summary, locale));
    } catch {
      result = "failed";
    }
    if (token === copyToken.current) setCopyState(result);
  };

  const Slide = SLIDES[slide];
  const atStart = slide === 0;
  const atEnd = slide === SLIDE_COUNT - 1;

  return createPortal(
    <div className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div
        data-testid="retrospective-backdrop"
        className="drawer-backdrop fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t.title}
        data-testid="retrospective-modal"
        lang={locale}
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[520px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2 className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]">
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-4 sm:px-6">
          <div
            role="group"
            aria-label={t.periodGroup}
            className="inline-flex gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-active)] p-[3px]"
          >
            {RETROSPECTIVE_PERIODS.map((days) => {
              const active = days === summary.periodDays;
              return (
                <button
                  key={days}
                  type="button"
                  data-period={days}
                  aria-pressed={active}
                  onClick={() => {
                    if (!active) onPeriodChange(days);
                  }}
                  className={`btn-press h-7 cursor-pointer rounded-[var(--radius-xs)] border-0 px-3 text-[12.5px] font-medium tabular-nums [@media(hover:none)]:h-10 ${
                    active
                      ? "bg-[var(--segment-active-bg)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
                      : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  }`}
                >
                  {t.period(days)}
                </button>
              );
            })}
          </div>
          {!isEmpty && (
            <div ref={tabListRef} role="tablist" aria-label={t.cards} className="-mr-2 flex">
              {t.slides.map((title, index) => {
                const active = index === slide;
                return (
                  <button
                    key={title}
                    type="button"
                    role="tab"
                    id={tabId(index)}
                    aria-selected={active}
                    aria-controls={PANEL_ID}
                    aria-label={title}
                    title={title}
                    tabIndex={active ? 0 : -1}
                    onClick={() => goTo(index)}
                    className="btn-press grid h-7 w-7 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-9"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${
                        active
                          ? "bg-[var(--accent)]"
                          : "shadow-[inset_0_0_0_1.5px_var(--ink-faint)]"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {isEmpty ? (
          <div
            data-testid="retrospective-empty"
            className="flex min-h-[320px] flex-col items-center justify-center overflow-y-auto px-6 py-10 text-center"
          >
            <Binoculars size={32} aria-hidden="true" className="text-[var(--ink-muted)]" />
            <h3 className="heading-page m-0 mt-4 text-balance">{t.emptyTitle}</h3>
            <p className="m-0 mt-2 max-w-[38ch] text-pretty text-[14px] leading-[1.6] text-[var(--ink-secondary)]">
              {t.emptyBody}
            </p>
          </div>
        ) : (
          <>
            <div
              id={PANEL_ID}
              role="tabpanel"
              aria-labelledby={tabId(slide)}
              data-slide={slide + 1}
              className="min-h-0 flex-[0_1_460px] max-md:flex-1 overflow-y-auto overscroll-contain px-4 pb-5 pt-5 sm:px-6"
            >
              <h3 className="heading-page m-0 mb-5">{t.slides[slide]}</h3>
              <Slide summary={summary} t={t} locale={locale} />
              {atEnd && (
                <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <button
                    type="button"
                    data-testid="retrospective-copy"
                    onClick={() => void copyMarkdown()}
                    className="btn-primary h-9 [@media(hover:none)]:h-11"
                  >
                    {copyState === "copied" ? (
                      <Check size={15} weight="bold" aria-hidden="true" />
                    ) : (
                      <Copy size={15} aria-hidden="true" />
                    )}
                    {copyState === "copied" ? t.copied : t.copy}
                  </button>
                  {copyState === "failed" && (
                    <span className="text-[12.5px] text-[var(--status-danger)]">{t.copyFailed}</span>
                  )}
                </div>
              )}
            </div>
            <div
              data-testid="retrospective-pager"
              className="thumb-dock flex shrink-0 items-center justify-between gap-3 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6"
            >
              {/* aria-disabled keeps the focus where it is on the first and last card */}
              <button
                type="button"
                aria-disabled={atStart}
                onClick={() => goTo(slide - 1)}
                className="btn-secondary h-9 aria-disabled:cursor-default aria-disabled:opacity-50 [@media(hover:none)]:h-11"
              >
                <CaretLeft size={14} aria-hidden="true" />
                {t.previous}
              </button>
              <span className="text-[12.5px] tabular-nums text-[var(--ink-muted)]">
                {slide + 1} / {SLIDE_COUNT}
              </span>
              <button
                type="button"
                aria-disabled={atEnd}
                onClick={() => goTo(slide + 1)}
                className="btn-secondary h-9 aria-disabled:cursor-default aria-disabled:opacity-50 [@media(hover:none)]:h-11"
              >
                {t.next}
                <CaretRight size={14} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
        <span role="status" className="sr-only">
          {copyState
            ? copyState === "copied"
              ? t.copied
              : t.copyFailed
            : isEmpty
              ? t.emptyTitle
              : `${slide + 1} / ${SLIDE_COUNT} ${t.slides[slide]}`}
        </span>
      </div>
    </div>,
    document.body,
  );
}
