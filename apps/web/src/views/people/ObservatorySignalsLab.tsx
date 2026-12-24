import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import {
  analyzeCuratorTrustSignals,
  buildTopicGalaxyGraph,
  computeCurationMilestones,
  type SupportedLocale,
} from "@asterism/core";
import { CurationMilestonesCard } from "../../components/CurationMilestonesCard";
import { CuratorTrustSignalsPanel } from "../../components/CuratorTrustSignalsPanel";
import { TabList, tabPanelProps } from "../../components/TabList";
import { TopicGalaxyCanvas } from "../../components/TopicGalaxyCanvas";
import {
  buildCuratorInputs,
  buildGalaxyInputs,
  buildMilestoneInputs,
  compareCuratorStars,
  findTopicMatches,
  type ObservatorySource,
} from "./observatorySignals";
import { latestActivityDate } from "./tasteProfile";

export interface ObservatorySignalsLabProps extends ObservatorySource {
  locale: SupportedLocale;
  /** The demo snapshot does not age, so its clock stops at its newest entry. */
  isDemo: boolean;
  /** Opens a repository in the app. Without it, repositories link to GitHub. */
  onOpenRepo?: (repo: string) => void;
  /** Shows a curator in the star chart or the roster. */
  onSelectCurator: (login: string) => void;
}

type LabTab = "galaxy" | "signals" | "milestones";
const TABS: readonly LabTab[] = ["galaxy", "signals", "milestones"];

interface LabCopy {
  tabsAria: string;
  tabs: Record<LabTab, string>;
  topicRepos: (n: number) => string;
  topicCurators: string;
  pair: (a: string, b: string) => string;
  shared: (n: number) => string;
  only: (login: string, n: number) => string;
  curator: (login: string) => string;
  more: (n: number) => string;
  close: string;
}

export const OBSERVATORY_LAB_COPY: Record<SupportedLocale, LabCopy> = {
  "zh-TW": {
    tabsAria: "進階觀測面板",
    tabs: { galaxy: "主題星系圖", signals: "策展人訊號與同溫層", milestones: "收藏里程碑" },
    topicRepos: (n) => `${n} 個專案`,
    topicCurators: "常收藏此主題的策展人",
    pair: (a, b) => `@${a} 與 @${b}`,
    shared: (n) => `共同收藏 ${n} 個`,
    only: (login, n) => `僅 @${login}：${n} 個`,
    curator: (login) => `@${login}，在本頁查看`,
    more: (n) => `顯示其餘 ${n} 個`,
    close: "關閉篩選結果",
  },
  "zh-CN": {
    tabsAria: "进阶观测面板",
    tabs: { galaxy: "主题星系图", signals: "策展人信号与回音室", milestones: "收藏里程碑" },
    topicRepos: (n) => `${n} 个项目`,
    topicCurators: "常收藏此主题的策展人",
    pair: (a, b) => `@${a} 与 @${b}`,
    shared: (n) => `共同收藏 ${n} 个`,
    only: (login, n) => `仅 @${login}：${n} 个`,
    curator: (login) => `@${login}，在本页查看`,
    more: (n) => `显示其余 ${n} 个`,
    close: "关闭筛选结果",
  },
  en: {
    tabsAria: "Deeper signal panels",
    tabs: { galaxy: "Topic galaxy", signals: "Curator signals & echo", milestones: "Milestones" },
    topicRepos: (n) => `${n} ${n === 1 ? "project" : "projects"}`,
    topicCurators: "Curators who star this topic most",
    pair: (a, b) => `@${a} and @${b}`,
    shared: (n) => `${n} shared`,
    only: (login, n) => `Only @${login}: ${n}`,
    curator: (login) => `@${login}, show on this page`,
    more: (n) => `Show ${n} more`,
    close: "Close the filtered list",
  },
  ja: {
    tabsAria: "詳細な観測パネル",
    tabs: { galaxy: "トピック銀河", signals: "シグナルとエコーチェンバー", milestones: "スターの節目" },
    topicRepos: (n) => `${n} 件のプロジェクト`,
    topicCurators: "このトピックによくスターするキュレーター",
    pair: (a, b) => `@${a} と @${b}`,
    shared: (n) => `共通 ${n} 件`,
    only: (login, n) => `@${login} のみ：${n} 件`,
    curator: (login) => `@${login}、このページで表示`,
    more: (n) => `残り ${n} 件を表示`,
    close: "絞り込み結果を閉じる",
  },
  ko: {
    tabsAria: "심화 관측 패널",
    tabs: { galaxy: "토픽 은하", signals: "큐레이터 신호와 에코 챔버", milestones: "스타 마일스톤" },
    topicRepos: (n) => `프로젝트 ${n}개`,
    topicCurators: "이 토픽에 자주 스타하는 큐레이터",
    pair: (a, b) => `@${a} 및 @${b}`,
    shared: (n) => `공통 ${n}개`,
    only: (login, n) => `@${login}만: ${n}개`,
    curator: (login) => `@${login}, 이 페이지에서 보기`,
    more: (n) => `나머지 ${n}개 보기`,
    close: "필터 결과 닫기",
  },
};

const VISIBLE_REPOS = 12;
const VISIBLE_CURATORS = 5;
const LINK_CLASS =
  "inline-flex min-h-7 max-w-full min-w-0 cursor-pointer items-center border-0 bg-transparent p-0 text-left font-mono-code text-[12.5px] no-underline hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/** The repositories behind a topic or a curator pair, right below the panel that asked. */
function FocusCard({
  copy,
  title,
  facts,
  repos,
  onOpenRepo,
  onClose,
  children,
}: {
  copy: LabCopy;
  title: string;
  facts: readonly string[];
  repos: readonly string[];
  onOpenRepo?: (repo: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // The result can lie below the fold, so the focus leads there and returns on close.
  useEffect(() => headingRef.current?.focus(), []);
  const shown = expanded ? repos : repos.slice(0, VISIBLE_REPOS);

  return (
    <section
      aria-labelledby={id}
      className="card-surface mt-3 min-w-0 px-4 py-3.5"
      data-testid="observatory-focus"
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            id={id}
            ref={headingRef}
            tabIndex={-1}
            className="m-0 text-[13.5px] font-medium outline-none [overflow-wrap:anywhere]"
            style={{ color: "var(--ink)" }}
          >
            {title}
          </h3>
          <p
            className="tabular mt-0.5 mb-0 flex flex-wrap gap-x-3 text-[12px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {facts.map((fact) => (
              <span key={fact} className="[overflow-wrap:anywhere]">
                {fact}
              </span>
            ))}
          </p>
        </div>
        <button
          type="button"
          className="btn-ghost shrink-0"
          style={{ padding: 6 }}
          aria-label={copy.close}
          title={copy.close}
          onClick={onClose}
        >
          <X size={14} weight="regular" aria-hidden="true" />
        </button>
      </div>
      <ul
        ref={listRef}
        className="m-0 mt-2 grid list-none grid-cols-1 gap-x-6 p-0 sm:grid-cols-2"
        data-testid="observatory-focus-repos"
      >
        {shown.map((repo) => (
          <li key={repo} className="flex min-w-0">
            {onOpenRepo ? (
              <button
                type="button"
                title={repo}
                onClick={() => onOpenRepo(repo)}
                className={LINK_CLASS}
                style={{ color: "var(--ink)" }}
              >
                <span className="truncate">{repo}</span>
              </button>
            ) : (
              <a
                title={repo}
                href={`https://github.com/${repo.split("/").map(encodeURIComponent).join("/")}`}
                target="_blank"
                rel="noopener noreferrer"
                className={LINK_CLASS}
                style={{ color: "var(--ink)" }}
              >
                <span className="truncate">{repo}</span>
              </a>
            )}
          </li>
        ))}
      </ul>
      {repos.length > shown.length && (
        <button
          type="button"
          className="btn-ghost mt-1"
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => {
            // This button leaves with the click; the focus goes on in the list.
            listRef.current?.querySelector<HTMLElement>("li:last-child > *")?.focus();
            setExpanded(true);
          }}
        >
          {copy.more(repos.length - shown.length)}
        </button>
      )}
      {children}
    </section>
  );
}

type Focus =
  | { kind: "topic"; id: string }
  | { kind: "pair"; a: string; b: string };

/** Topic galaxy, curator signal quality and star milestones, one at a time. */
export function ObservatorySignalsLab({
  locale,
  me,
  isDemo,
  tastemakers,
  events,
  decisions,
  repos,
  excludeCuratedLists,
  onOpenRepo,
  onSelectCurator,
}: ObservatorySignalsLabProps) {
  const copy = OBSERVATORY_LAB_COPY[locale] ?? OBSERVATORY_LAB_COPY.en;
  const id = useId();
  const [tab, setTab] = useState<LabTab>("galaxy");
  const [focus, setFocus] = useState<Focus | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // A new clock only with new data, so a re-render never shifts the reference.
  const now = useMemo(
    () => (isDemo ? latestActivityDate({ events, decisions }) : undefined) ?? new Date(),
    [isDemo, events, decisions],
  );
  const curatorStars = useMemo(
    () => buildCuratorInputs({ me, tastemakers, events, repos }),
    [me, tastemakers, events, repos],
  );
  const library = useMemo(
    () => buildGalaxyInputs({ me, events, decisions, repos, excludeCuratedLists }),
    [me, events, decisions, repos, excludeCuratedLists],
  );
  // Each engine runs only while its panel is on screen.
  const galaxy = useMemo(
    () => (tab === "galaxy" ? buildTopicGalaxyGraph(library) : null),
    [tab, library],
  );
  const signals = useMemo(() => {
    if (tab !== "signals") return null;
    // The summary sentence repeats the figures the panel already shows.
    const { summaryText: _, ...report } = analyzeCuratorTrustSignals(curatorStars, { locale, now });
    return report;
  }, [tab, curatorStars, locale, now]);
  const milestones = useMemo(
    () =>
      tab === "milestones"
        ? computeCurationMilestones(buildMilestoneInputs({ me, events, decisions, repos }), {
            locale,
            referenceDate: now,
          })
        : null,
    [tab, me, events, decisions, repos, locale, now],
  );

  const topic =
    focus?.kind === "topic" ? galaxy?.nodes.find((node) => node.id === focus.id) : undefined;
  const topicMatches = useMemo(
    () => (topic ? findTopicMatches(topic.id, library, curatorStars) : null),
    [topic, library, curatorStars],
  );
  const pair = useMemo(
    () => (focus?.kind === "pair" ? compareCuratorStars(focus.a, focus.b, curatorStars) : null),
    [focus, curatorStars],
  );

  const openFocus = (next: Focus) => {
    openerRef.current = document.activeElement as HTMLElement | null;
    setFocus(next);
  };
  const closeFocus = () => {
    setFocus(null);
    openerRef.current?.focus();
  };

  return (
    <div className="min-w-0" data-testid="observatory-signals-lab">
      <div className="page-tabs-row">
        <TabList<LabTab>
          ariaLabel={copy.tabsAria}
          activeId={tab}
          onSelect={(next) => {
            setTab(next);
            setFocus(null);
          }}
          panelIdPrefix={id}
          items={TABS.map((tabId) => ({ id: tabId, label: copy.tabs[tabId] }))}
        />
      </div>
      <div {...tabPanelProps(id, tab)} className="min-w-0 pt-5">
        {galaxy && (
          <TopicGalaxyCanvas
            graph={galaxy}
            locale={locale}
            onSelectTopic={(topicId) => openFocus({ kind: "topic", id: topicId })}
          />
        )}
        {signals && (
          <CuratorTrustSignalsPanel
            report={signals}
            locale={locale}
            onSelectCurator={onSelectCurator}
            onInspectEchoPair={(a, b) => openFocus({ kind: "pair", a, b })}
          />
        )}
        {milestones && (
          <CurationMilestonesCard report={milestones} locale={locale} onSelectRepo={onOpenRepo} />
        )}
        {topic && topicMatches && (
          <FocusCard
            key={topic.id}
            copy={copy}
            title={topic.label}
            facts={[copy.topicRepos(topicMatches.repos.length)]}
            repos={topicMatches.repos}
            onOpenRepo={onOpenRepo}
            onClose={closeFocus}
          >
            {topicMatches.curators.length > 0 && (
              <div
                className="mt-2 border-t pt-2 text-[12px]"
                style={{ borderColor: "var(--divider)", color: "var(--ink-muted)" }}
                data-testid="observatory-focus-curators"
              >
                {copy.topicCurators}
                <ul className="m-0 flex list-none flex-wrap gap-x-4 p-0">
                  {topicMatches.curators.slice(0, VISIBLE_CURATORS).map(({ login, count }) => (
                    <li key={login} className="flex min-w-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={copy.curator(login)}
                        onClick={() => onSelectCurator(login)}
                        className={LINK_CLASS}
                        style={{ color: "var(--ink)" }}
                      >
                        <span className="truncate">@{login}</span>
                      </button>
                      <span className="tabular">{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </FocusCard>
        )}
        {focus?.kind === "pair" && pair && (
          <FocusCard
            key={`${focus.a} ${focus.b}`}
            copy={copy}
            title={copy.pair(focus.a, focus.b)}
            facts={[
              copy.shared(pair.shared.length),
              copy.only(focus.a, pair.onlyA),
              copy.only(focus.b, pair.onlyB),
            ]}
            repos={pair.shared}
            onOpenRepo={onOpenRepo}
            onClose={closeFocus}
          />
        )}
      </div>
    </div>
  );
}
