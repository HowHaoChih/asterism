import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Article,
  CaretDown,
  ClockCounterClockwise,
  Compass,
  IdentificationCard,
  Intersect,
  Newspaper,
  Path,
  UserPlus,
  Users,
  UsersThree,
} from "@phosphor-icons/react";
import {
  computeTasteFingerprint,
  filterSuggestedPeople,
  type Affinity,
  type DiscoveryProgress,
  type SupportedLocale,
  type TastePreference,
} from "@asterism/core";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { CurationMomentumCard, getCurationMomentumCopy } from "../components/CurationMomentumCard";
import { TabList, tabPanelProps } from "../components/TabList";
import { TasteConstellationMap } from "../components/TasteConstellationMap";
import { UserAvatar } from "../components/UserAvatar";
import { useStableCallback } from "../hooks/useStableCallback";
import { createTranslator } from "../i18n";
import { localizeDemoNote } from "../store/demoLocale";
import type { FollowSyncState } from "../store/githubFollowSync";
import { ARTICLE_SCOUT_LABEL, RECAP_LABEL, STARTER_PACKS_LABEL } from "../lib/curationLabels";
import { languageColor } from "../lib/format";
import { lazyView } from "../lib/lazyView";
import { completeOnboardingStep } from "../lib/onboarding";
import { ColdStartCard } from "./coldstart/ColdStartCard";
import type { PeopleViewSlice } from "./viewSlices";
import {
  computeTastemakerInsights,
  sortTastemakers,
  type PeopleSortKey,
} from "./people/insights";
import { AddPersonPopover } from "./people/AddPersonPopover";
import { ConstellationGraph } from "./people/ConstellationGraph";
import { CuratorInsightsCard } from "./people/CuratorInsightsCard";
import { DiscoverStatus } from "./people/DiscoverStatus";
import { ExportMenu } from "./people/ExportMenu";
import { ObservatorySignalsSection } from "./people/ObservatorySignalsSection";
import { PeopleSectionNav, type TasteGroupId } from "./people/PeopleSectionNav";
import { RosterTable } from "./people/RosterTable";
import { SuggestionCard } from "./people/SuggestionCard";
import { buildCurationActivity, buildPassportData, latestActivityDate } from "./people/tasteProfile";
import { TasteMemorySection } from "./people/TasteMemorySection";
import { TasteTimeline } from "./people/TasteTimeline";
import { buildTastePeriods, TasteTimelineChart } from "./people/TasteTimelineChart";
import { listShortcutKey, useKeyboardList, useWindowKeydown } from "./library/useKeyboardList";
import { CelestialEmptyState } from "../components/CelestialEmptyState";
import { TopicTrendPanel } from "./people/TopicTrendPanel";
import { PHONE_QUERY, useMediaQuery } from "./people/useMediaQuery";
import "./people/people.css";
import "./people/peopleLayout.css";

/** `React.lazy`: the card generator is only fetched once somebody opens it. */
const TastePassportDialog = lazyView(() =>
  import("../components/TastePassportDialog").then((m) => m.TastePassportDialog),
);

const PASSPORT_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "品味護照",
  "zh-CN": "品味护照",
  en: "Taste Passport",
  ja: "テイストパスポート",
  ko: "취향 여권",
};

/** `React.lazy` too, with its texts and the pack engine around it. */
const FollowPackHost = lazyView(() =>
  import("./people/FollowPackHost").then((m) => m.FollowPackHost),
);

const FOLLOW_PACK_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "伯樂名單分享包（Follow Pack）",
  "zh-CN": "伯乐名单分享包（Follow Pack）",
  en: "Follow Pack",
  ja: "フォローパック（Follow Pack）",
  ko: "팔로우 팩(Follow Pack)",
};

/** Under the Follow Pack in the export menu. */
const FOLLOW_PACK_HINT: Record<SupportedLocale, string> = {
  "zh-TW": "挑人並附上說明分享，或匯入名單",
  "zh-CN": "挑人并附上说明分享，或导入名单",
  en: "Share a picked list with a note, or import one",
  ja: "選んだ人に説明を添えて共有、または読み込み",
  ko: "고른 사람에 설명을 붙여 공유하거나 목록을 가져옵니다",
};

/** `React.lazy` too: the digest engine and its dialog load on the first opening. */
const CuratorDigestHost = lazyView(() =>
  import("./people/CuratorDigestHost").then((m) => m.CuratorDigestHost),
);

const CURATOR_DIGEST_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "策展電子報",
  "zh-CN": "策展通讯",
  en: "Curator digest",
  ja: "ダイジェスト",
  ko: "큐레이션 다이제스트",
};

/** `React.lazy` too: the path builder, its dialog and their texts load on the first opening. */
const LearningPathHost = lazyView(() =>
  import("./people/LearningPathHost").then((m) => m.LearningPathHost),
);

const LEARNING_PATH_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "產生學習路徑",
  "zh-CN": "生成学习路径",
  en: "Build a learning path",
  ja: "学習パスを作成",
  ko: "학습 경로 만들기",
};

/** `React.lazy` too: the comparison engine, its dialog and their texts load on the first opening. */
const TasteTwinHost = lazyView(() => import("./people/TasteTwinHost").then((m) => m.TasteTwinHost));

const TASTE_TWIN_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "品味雙生",
  "zh-CN": "品味双生",
  en: "Taste Twin",
  ja: "テイストツイン",
  ko: "취향 쌍둥이",
};

type PeopleSubTab = "following" | "discover" | "taste";

const TABS = [
  { id: "following", icon: Users },
  { id: "discover", icon: UserPlus },
  { id: "taste", icon: Compass },
] as const satisfies ReadonlyArray<{ id: PeopleSubTab; icon: unknown }>;

const NO_LOGINS: readonly string[] = [];

/** Below this, topic counts differ by so little that a bar would only exaggerate it. */
const MIN_TOPIC_BAR_COUNT = 5;

/** A quiet button in the page header. Narrow windows keep its icon; readers still get the name. */
function HeaderTool({
  id,
  label,
  icon,
  wide = false,
  onClick,
}: {
  id: string;
  label: string;
  icon: ReactNode;
  /** A long name that only fits from 1280px on. */
  wide?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={id}
      aria-haspopup="dialog"
      title={label}
      onClick={onClick}
      className="btn-secondary people-tool"
    >
      {icon}
      <span className={wide ? "max-xl:sr-only" : "max-lg:sr-only"}>{label}</span>
    </button>
  );
}

/** Related cards of the taste profile. The index of the page leads here. */
function TasteGroup({ id, children }: { id: TasteGroupId; children: ReactNode }) {
  return (
    <div className="people-group" data-taste-group={id} tabIndex={-1}>
      {children}
    </div>
  );
}

/** One weighted row of the taste profile: label, right-aligned figure, 4px bar. */
function TasteBar({
  label,
  value,
  ratio,
  dot,
  mono = false,
}: {
  label: string;
  value: string;
  ratio: number;
  dot?: string;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12.5px]">
        <span
          className={`inline-flex min-w-0 items-center gap-2 ${mono ? "font-mono-code" : "font-medium"}`}
          style={{ color: "var(--ink)" }}
        >
          {dot && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />}
          <span className="truncate">{label}</span>
        </span>
        <span className="shrink-0 text-right tabular text-[12px]" style={{ color: "var(--ink-muted)" }}>
          {value}
        </span>
      </div>
      <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-active)]">
        <div
          className="h-full rounded-full bg-[var(--ink-secondary)]"
          style={{ width: `${Math.max(4, Math.round(ratio * 100))}%` }}
        />
      </div>
    </div>
  );
}

export interface PeopleViewProps {
  /**
   * The store fields this view reads. Passing a slice instead of the whole state keeps
   * the memoized view stable while unrelated store writes (toasts, sync progress) happen.
   */
  slice: PeopleViewSlice;
  locale: SupportedLocale;
  /** Shared taste affinities from App's single computeTasteDiff call. */
  affinities: Affinity[];
  /** Set by the command palette: opens the passport once, then reports back. */
  passportRequested?: boolean;
  onPassportOpened?: () => void;
  /** One-time command palette request to focus a person in the following roster. */
  personTargetRequest?: { login: string; sequence: number } | null;
  onPersonTargetHandled?: (sequence: number) => void;
  /** Opens the article scout. Without it the button is left out. */
  onOpenScout?: () => void;
  /** Opens the Starter Packs browser. Without it the button is left out. */
  onOpenStarterPacks?: () => void;
  /** Opens the observatory recap. Without it the button is left out. */
  onOpenRecap?: () => void;
  /** Shows one topic or language of the trends in Explore. */
  onSelectTopic?: (topic: string) => void;
  /** Shows a short result message. */
  onNotify?: (text: string) => void;
  reflecting: boolean;
  discoveryProgress?: DiscoveryProgress;
  onAddTastemaker: (login: string, note: string, weight?: number) => boolean;
  onRemoveTastemaker: (login: string) => void;
  onUpdateWeight: (login: string, weight: number) => void;
  onRefreshSuggestions?: () => void;
  onFollowSuggestion?: (login: string, note?: string, weight?: number) => boolean;
  onDismissSuggestion: (login: string) => void;
  onRestoreExcluded: (login: string) => void;
  onRefreshTasteMemory: () => void;
  onTogglePreference: (id: string) => void;
  onAddPreference: (pref: Omit<TastePreference, "id" | "origin" | "enabled">) => void;
  onRemovePreference: (id: string) => void;
  onGoSettings?: () => void;
  /** Opens a repository in the in-app drawer. Without it, star chart repositories link to GitHub. */
  onOpenRepo?: (repo: string) => void;
  /** The last known GitHub follow sync of every tracked person. */
  followSyncStatus?: FollowSyncState;
  /** Repeats the sync of one person so GitHub matches the local list again. */
  onRetryFollowSync?: (login: string) => void;
  /** Follows every tracked person who is not followed on GitHub yet. */
  onSyncAllFollowingToGithub?: () => Promise<{
    ok: boolean;
    total: number;
    synced: string[];
    alreadyFollowing: string[];
    remaining: string[];
    stopped: string | null;
  }>;
}

function missingPersonTargetCopy(locale: SupportedLocale, login: string): string {
  const copy: Record<SupportedLocale, string> = {
    "zh-TW": `追蹤清單中找不到 @${login}`,
    "zh-CN": `在关注列表中找不到 @${login}`,
    en: `@${login} is no longer in your following list`,
    ja: `フォロー中の一覧に @${login} はありません`,
    ko: `팔로잉 목록에서 @${login}님을 찾을 수 없습니다`,
  };
  return copy[locale] ?? copy.en;
}

function PeopleViewInner({
  slice,
  locale,
  affinities,
  passportRequested,
  onPassportOpened,
  personTargetRequest,
  onPersonTargetHandled,
  onOpenScout,
  onOpenStarterPacks,
  onOpenRecap,
  onSelectTopic,
  onNotify,
  reflecting,
  discoveryProgress,
  onAddTastemaker,
  onRemoveTastemaker,
  onUpdateWeight,
  onRefreshSuggestions,
  onFollowSuggestion,
  onDismissSuggestion,
  onRestoreExcluded,
  onRefreshTasteMemory,
  onTogglePreference,
  onAddPreference,
  onRemovePreference,
  onGoSettings,
  onOpenRepo,
  followSyncStatus,
  onRetryFollowSync,
  onSyncAllFollowingToGithub,
}: PeopleViewProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const {
    mode,
    me,
    tastemakers,
    excludedPeople,
    excludedTastemakers,
    excludeCuratedLists,
    events,
    decisions,
    repos,
    suggestions,
    tasteMemory,
    discoveryMeta,
    lastDiscoveryAt: lastDiscoveryAtFromSlice,
    showColdStart,
    githubLogin,
    syncFollowToGithub,
  } = slice;
  const followSyncEnabled = syncFollowToGithub !== false;
  const [subTab, setSubTab] = useState<PeopleSubTab>("following");
  const rootRef = useRef<HTMLDivElement>(null);
  /** The one group of the taste profile a phone shows. */
  const [segment, setSegment] = useState<TasteGroupId>("map");
  const phone = useMediaQuery(PHONE_QUERY);
  const [followingSyncBusy, setFollowingSyncBusy] = useState(false);
  const [followingSyncNotice, setFollowingSyncNotice] = useState<string | null>(null);

  const handleSubTabChange = useStableCallback((next: PeopleSubTab) => {
    setSubTab(next);
    rootRef.current?.closest("main")?.scrollTo({ top: 0 });
  });

  /** Pins a curator in the star chart. The chart draws only so many; the roster has everybody. */
  const showCurator = useStableCallback((login: string) => {
    const key = login.toLowerCase();
    const find = (selector: string) =>
      [...(rootRef.current?.querySelectorAll<HTMLElement | SVGElement>(selector) ?? [])].find(
        (el) => el.getAttribute("data-login")?.toLowerCase() === key,
      );
    const star = find(".cg-node[data-login]");
    if (star) {
      // The chart may sit in a group a phone is not showing.
      if (window.matchMedia?.(PHONE_QUERY)?.matches) flushSync(() => setSegment("trajectory"));
      // A click on a pinned star releases it, unless the panel shows a pair instead.
      const pinned =
        star.getAttribute("aria-pressed") === "true" &&
        !rootRef.current?.querySelector('[data-testid="constellation-pair"]');
      if (!pinned) star.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      star.focus({ preventScroll: true });
      star.closest(".cg-root")?.scrollIntoView({ block: "center", behavior: "instant" });
      return;
    }
    flushSync(() => handleSubTabChange("following"));
    const row = find("tr[data-login]");
    // The focus also makes it the current row.
    row?.querySelector("a")?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "center", behavior: "instant" });
  });

  const { statsByLogin, myRepos } = useMemo(() => {
    const stats = new Map<string, { latest: string }>();
    const mine = new Set<string>();
    const meLower = me.toLowerCase();

    for (const ev of events) {
      if (meLower && ev.login.toLowerCase() === meLower) {
        mine.add(ev.repo);
      }
      const cur = stats.get(ev.login) ?? { latest: "" };
      if (ev.starredAt > cur.latest) cur.latest = ev.starredAt;
      stats.set(ev.login, cur);
    }
    return { statsByLogin: stats, myRepos: mine };
  }, [me, events]);

  const [sortKey, setSortKey] = useState<PeopleSortKey>("weight");
  const insights = useMemo(
    () => computeTastemakerInsights(tastemakers, events, decisions),
    [tastemakers, events, decisions],
  );
  const isDemo = mode === "demo";
  const sortedTastemakers = useMemo(() => {
    const sorted = sortTastemakers(tastemakers, insights, sortKey);
    return isDemo
      ? sorted.map((person) => ({ ...person, note: localizeDemoNote(person.note, locale) }))
      : sorted;
  }, [tastemakers, insights, sortKey, isDemo, locale]);

  // An empty list of logins switches J / K and O off on the other tabs.
  const rosterRef = useRef<HTMLTableSectionElement>(null);
  const addRef = useRef<HTMLSpanElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const handledPersonTargetRef = useRef<number | null>(null);
  const logins = useMemo(() => sortedTastemakers.map((person) => person.login), [sortedTastemakers]);
  const { index: currentIndex, select, beginAction } = useKeyboardList({
    keys: subTab === "following" ? logins : NO_LOGINS,
    listKey: sortKey,
    listRef: rosterRef,
    onMove: (next) =>
      setAnnouncement(
        tr("explore.selectionStatus", {
          index: next + 1,
          total: logins.length,
          repo: `@${logins[next]}`,
        }),
      ),
    onKey: (key, ev) => {
      if (key !== "o") return;
      ev.preventDefault();
      beginAction();
      window.open(
        `https://github.com/${encodeURIComponent(logins[currentIndex])}`,
        "_blank",
        "noopener,noreferrer",
      );
    },
  });
  useLayoutEffect(() => {
    if (!personTargetRequest || handledPersonTargetRef.current === personTargetRequest.sequence) return;
    if (subTab !== "following") {
      handleSubTabChange("following");
      return;
    }

    const target = logins.find(
      (login) => login.toLowerCase() === personTargetRequest.login.toLowerCase(),
    );
    if (target) {
      select(target);
      const sequence = personTargetRequest.sequence;
      const requestedLogin = personTargetRequest.login.toLowerCase();
      // The palette restores its opener in a passive effect after this view's layout effect.
      // Focus on the next task so that restoration cannot overwrite the requested row.
      const timer = window.setTimeout(() => {
        const row = [...(rootRef.current?.querySelectorAll<HTMLElement>("tr[data-login]") ?? [])].find(
          (element) => element.dataset.login?.toLowerCase() === requestedLogin,
        );
        const link = row?.querySelector<HTMLAnchorElement>("a");
        if (row && link) {
          row.scrollIntoView({ block: "center", behavior: "instant" });
          link.focus({ preventScroll: true });
        } else {
          setAnnouncement(missingPersonTargetCopy(locale, personTargetRequest.login));
        }
        handledPersonTargetRef.current = sequence;
        onPersonTargetHandled?.(sequence);
      }, 0);
      return () => window.clearTimeout(timer);
    } else {
      setAnnouncement(missingPersonTargetCopy(locale, personTargetRequest.login));
    }
    handledPersonTargetRef.current = personTargetRequest.sequence;
    onPersonTargetHandled?.(personTargetRequest.sequence);
  }, [
    handleSubTabChange,
    locale,
    logins,
    onPersonTargetHandled,
    personTargetRequest,
    select,
    subTab,
  ]);
  // Also with an empty roster, where adding the first person matters most.
  useWindowKeydown((ev) => {
    if (subTab !== "following" || ev.repeat || listShortcutKey(ev) !== "a") return;
    ev.preventDefault();
    addRef.current?.querySelector("button")?.click();
  });

  const affinityByLogin = useMemo(
    () => new Map(affinities.map((a) => [a.login, a])),
    [affinities],
  );

  const { fingerprint, myStarCount } = useMemo(() => {
    const kept = Object.values(decisions)
      .filter((d) => d.decision === "keep")
      .map((d) => d.repo);
    const fp = computeTasteFingerprint(new Set([...myRepos, ...kept]), repos, {
      excludeCuratedLists,
    });
    return { fingerprint: fp, myStarCount: fp.total };
  }, [excludeCuratedLists, myRepos, decisions, repos]);

  const maxTopicCount = Math.max(1, ...fingerprint.topics.map((t) => t.count));

  const activity = useMemo(
    () => (subTab === "taste" ? buildCurationActivity({ me, events, decisions }) : []),
    [subTab, me, events, decisions],
  );
  const activityEnd = useMemo(
    () => (isDemo ? latestActivityDate({ events, decisions }) : undefined),
    [isDemo, events, decisions],
  );
  const [passportOpen, setPassportOpen] = useState(false);
  const [followPackOpen, setFollowPackOpen] = useState(false);
  const [digestOpen, setDigestOpen] = useState(false);
  const [learningPathOpen, setLearningPathOpen] = useState(false);
  const [tasteTwinOpen, setTasteTwinOpen] = useState(false);
  const excludedLogins = useMemo(
    () => [...Object.keys(excludedPeople), ...(excludedTastemakers ?? [])],
    [excludedPeople, excludedTastemakers],
  );
  const knownLogins = useMemo(
    () => [...tastemakers.map((person) => person.login), ...excludedLogins],
    [tastemakers, excludedLogins],
  );
  useEffect(() => {
    if (!passportRequested) return;
    setSubTab("taste");
    setPassportOpen(true);
    onPassportOpened?.();
  }, [passportRequested, onPassportOpened]);
  useEffect(() => {
    if (passportOpen) completeOnboardingStep("create_passport_or_backup");
  }, [passportOpen]);
  const passport = useMemo(
    () =>
      passportOpen
        ? buildPassportData({
            me,
            events,
            decisions,
            repos,
            fingerprint,
            tastemakers,
            affinities,
            githubLogin,
          })
        : null,
    [passportOpen, me, events, decisions, repos, fingerprint, tastemakers, affinities, githubLogin],
  );

  const visibleSuggestions = useMemo(
    () => filterSuggestedPeople(suggestions, repos, excludeCuratedLists),
    [excludeCuratedLists, repos, suggestions],
  );
  const tastePeriods = useMemo(
    () =>
      subTab === "taste"
        ? buildTastePeriods({ me, decisions, repos, events, excludeCuratedLists })
        : [],
    [subTab, me, decisions, repos, events, excludeCuratedLists],
  );

  const excludedEntries = Object.entries(excludedPeople);
  const counts: Partial<Record<PeopleSubTab, number>> = {
    following: tastemakers.length,
    discover: visibleSuggestions.length,
  };

  const handleSyncAllFollowing = async () => {
    if (!onSyncAllFollowingToGithub || !followSyncEnabled || followingSyncBusy) return;
    setFollowingSyncBusy(true);
    setFollowingSyncNotice(null);
    try {
      const result = await onSyncAllFollowingToGithub();
      if (result.stopped === "aborted") return;
      setFollowingSyncNotice(
        result.ok
          ? tr("people.syncFollowingDone", {
              synced: result.synced.length,
              remaining: result.remaining.length,
            })
          : tr("people.syncFollowingFailed", {
              detail: result.stopped ?? result.remaining.length,
            }),
      );
    } finally {
      setFollowingSyncBusy(false);
    }
  };

  return (
    <div ref={rootRef} className="people-view min-h-full min-w-0">
      <header className="page-chrome people-chrome">
        <div className="page-shell">
          <div className="page-header-row">
            <h1 className="heading-page">{tr("people.title")}</h1>
            <div className="people-tools">
              {subTab === "following" && (
                <ExportMenu
                  tr={tr}
                  tastemakers={tastemakers}
                  followPackLabel={FOLLOW_PACK_LABEL[locale]}
                  followPackHint={FOLLOW_PACK_HINT[locale]}
                  onOpenFollowPack={() => setFollowPackOpen(true)}
                />
              )}
              {/* The cold-start card already lists the packs while it is shown. */}
              {subTab === "following" && !showColdStart && onOpenStarterPacks && (
                <HeaderTool
                  id="open-starter-packs"
                  label={STARTER_PACKS_LABEL[locale]}
                  icon={<UsersThree size={15} weight="regular" aria-hidden="true" />}
                  wide
                  onClick={onOpenStarterPacks}
                />
              )}
              {subTab !== "taste" && onOpenScout && (
                <HeaderTool
                  id="open-article-scout"
                  label={ARTICLE_SCOUT_LABEL[locale]}
                  icon={<Article size={15} weight="regular" aria-hidden="true" />}
                  onClick={onOpenScout}
                />
              )}
              {subTab === "following" && (
                // The cold-start card owns the primary action while it is shown.
                <span ref={addRef} className="contents">
                  <AddPersonPopover
                    tr={tr}
                    primary={!showColdStart}
                    onAdd={(login, note) => onAddTastemaker(login, note, 1.0)}
                  />
                </span>
              )}
              {subTab === "taste" && (
                <>
                  {onOpenRecap && (
                    <HeaderTool
                      id="open-retrospective"
                      label={RECAP_LABEL[locale]}
                      icon={<ClockCounterClockwise size={15} weight="regular" aria-hidden="true" />}
                      onClick={onOpenRecap}
                    />
                  )}
                  <HeaderTool
                    id="open-curator-digest"
                    label={CURATOR_DIGEST_LABEL[locale]}
                    icon={<Newspaper size={15} weight="regular" aria-hidden="true" />}
                    onClick={() => setDigestOpen(true)}
                  />
                  <HeaderTool
                    id="open-taste-twin"
                    label={TASTE_TWIN_LABEL[locale]}
                    icon={<Intersect size={15} weight="regular" aria-hidden="true" />}
                    wide
                    onClick={() => setTasteTwinOpen(true)}
                  />
                  <HeaderTool
                    id="open-taste-passport"
                    label={PASSPORT_LABEL[locale]}
                    icon={<IdentificationCard size={15} weight="regular" aria-hidden="true" />}
                    onClick={() => setPassportOpen(true)}
                  />
                </>
              )}
            </div>
          </div>
          <div className="page-tabs-row">
            <TabList<PeopleSubTab>
              ariaLabel={tr("people.tabsAria")}
              activeId={subTab}
              onSelect={handleSubTabChange}
              panelIdPrefix="people"
              items={TABS.map(({ id, icon: Icon }) => {
                const active = subTab === id;
                const count = counts[id];
                return {
                  id,
                  label: tr(`people.tab.${id}`),
                  icon: <Icon size={14} weight={active ? "bold" : "regular"} />,
                  badge: count !== undefined && (
                    <span
                      className="tabular text-[11.5px]"
                      style={{ color: active ? "var(--ink-secondary)" : "var(--ink-faint)" }}
                    >
                      {count}
                    </span>
                  ),
                };
              })}
            />
          </div>
        </div>
      </header>

      {passport && (
        <AppErrorBoundary locale={locale} onClose={() => setPassportOpen(false)}>
          <Suspense fallback={null}>
            <TastePassportDialog
              open
              data={passport}
              locale={locale}
              onClose={() => setPassportOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {followPackOpen && (
        <AppErrorBoundary locale={locale} onClose={() => setFollowPackOpen(false)}>
          <Suspense fallback={null}>
            <FollowPackHost
              locale={locale}
              tastemakers={tastemakers}
              me={githubLogin}
              excludedLogins={excludedLogins}
              onFollow={(login, note) => onAddTastemaker(login, note, 1.0)}
              onDone={(text) => onNotify?.(text)}
              onClose={() => setFollowPackOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {digestOpen && (
        <AppErrorBoundary locale={locale} onClose={() => setDigestOpen(false)}>
          <Suspense fallback={null}>
            <CuratorDigestHost
              locale={locale}
              isDemo={isDemo}
              me={githubLogin}
              onClose={() => setDigestOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {learningPathOpen && (
        <AppErrorBoundary locale={locale} onClose={() => setLearningPathOpen(false)}>
          <Suspense fallback={null}>
            <LearningPathHost
              locale={locale}
              tasteTopics={fingerprint.topics.map((topic) => topic.label)}
              onOpenRepo={onOpenRepo}
              onClose={() => setLearningPathOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {tasteTwinOpen && (
        <AppErrorBoundary locale={locale} onClose={() => setTasteTwinOpen(false)}>
          <Suspense fallback={null}>
            <TasteTwinHost
              locale={locale}
              me={githubLogin || me}
              excludedLogins={knownLogins}
              excludeCuratedLists={excludeCuratedLists}
              onFollow={(login, note) => onAddTastemaker(login, note, 1.0)}
              onOpenSettings={onGoSettings}
              onClose={() => setTasteTwinOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      <div
        key={subTab}
        {...tabPanelProps("people", subTab)}
        className="people-panel page-shell min-w-0 pt-5 pb-16"
      >
        {/* Following: the roster, then ways to grow it */}
        {subTab === "following" && (() => {
          const coldStart = showColdStart && (
            <ColdStartCard
              key="coldstart"
              locale={locale}
              githubLogin={githubLogin}
              demoMode={isDemo}
              followSyncEnabled={followSyncEnabled}
              trackedLogins={tastemakers.map((t) => t.login)}
              onGoToSettings={onGoSettings ?? (() => undefined)}
            />
          );
          const syncOffReason = followSyncEnabled
            ? undefined
            : `${tr("settings.github.followSyncLabel")} · ${tr("settings.desktop.shortcutOff")}`;
          const syncFollowing = onSyncAllFollowingToGithub && (
            <button
              type="button"
              data-testid="people-sync-following"
              disabled={!followSyncEnabled || followingSyncBusy}
              aria-disabled={!followSyncEnabled || followingSyncBusy}
              aria-describedby={syncOffReason && "people-sync-following-off"}
              title={syncOffReason}
              onClick={() => void handleSyncAllFollowing()}
              className="btn-ghost h-[30px]"
              style={{ padding: "0 8px", fontSize: 12.5 }}
            >
              <ArrowsClockwise
                size={14}
                weight="regular"
                className={followingSyncBusy ? "animate-spin motion-reduce:animate-none" : ""}
              />
              {followingSyncBusy
                ? tr("people.syncFollowingSyncing")
                : tr("people.syncFollowingToGithub")}
            </button>
          );
          const syncNotice = followingSyncNotice && (
            <p
              role="status"
              aria-live="polite"
              className="people-sync-notice"
              data-testid="people-sync-following-result"
            >
              {followingSyncNotice}
            </p>
          );
          const roster = (
            <div key="roster" className="min-w-0">
              <p aria-live="polite" className="sr-only" data-testid="people-keyboard-status">
                {announcement}
              </p>
              {tastemakers.length === 0 ? (
                <>
                  {syncNotice}
                  <CelestialEmptyState
                    mark="constellation"
                    title={tr("people.emptyFollowing")}
                    className="people-empty"
                    data-testid="people-empty-following"
                  />
                </>
              ) : (
                <RosterTable
                  tr={tr}
                  locale={locale}
                  tastemakers={sortedTastemakers}
                  insights={insights}
                  affinityByLogin={affinityByLogin}
                  latestByLogin={statsByLogin}
                  sortKey={sortKey}
                  onSortKeyChange={setSortKey}
                  onUpdateWeight={onUpdateWeight}
                  onRemove={onRemoveTastemaker}
                  followSyncStatus={followSyncStatus}
                  onRetryFollowSync={onRetryFollowSync}
                  notice={syncNotice}
                  actions={
                    <>
                      {/* A title only shows on hover; keyboard and touch users read it here. */}
                      {syncFollowing && syncOffReason && (
                        <span
                          id="people-sync-following-off"
                          className="min-w-0 text-[12px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {syncOffReason}
                        </span>
                      )}
                      {syncFollowing}
                    </>
                  }
                  currentLogin={logins[currentIndex]}
                  rowsRef={rosterRef}
                  onActivate={select}
                />
              )}
            </div>
          );
          // With people already followed, their numbers come first. The keys keep the
          // cold-start state (roster preview, import preview) across the reorder.
          return (
            <div className="flex min-w-0 flex-col gap-10">
              {tastemakers.length > 0 ? [roster, coldStart] : [coldStart, roster]}
            </div>
          );
        })()}

        {/* Discover: the scan, then the people it found */}
        {subTab === "discover" && (() => {
          const isDiscovering = discoveryProgress?.phase === "running";
          const lastDiscoveryAt = lastDiscoveryAtFromSlice ?? discoveryMeta?.lastDiscoveryAt ?? null;
          const handleFollowCandidate = (login: string) => {
            const note = tr("people.discover.followNote");
            if (onFollowSuggestion) {
              onFollowSuggestion(login, note, 1.0);
            } else {
              onAddTastemaker(login, note, 1.0);
            }
          };

          return (
            <div>
              <DiscoverStatus
                locale={locale}
                isDemo={isDemo}
                meta={discoveryMeta}
                lastDiscoveryAt={lastDiscoveryAt}
                progress={discoveryProgress}
                onRefresh={onRefreshSuggestions}
                onGoSettings={onGoSettings}
              />

              {visibleSuggestions.length === 0 ? (
                <CelestialEmptyState
                  mark="signal"
                  titleAs="h2"
                  title={tr("people.discover.emptyTitle")}
                  description={tr("people.discover.emptyBody")}
                  className="people-empty"
                  data-testid="people-empty-discover"
                  action={
                    onRefreshSuggestions && (
                      <button
                        type="button"
                        disabled={isDiscovering}
                        onClick={onRefreshSuggestions}
                        className="btn-primary"
                      >
                        <ArrowsClockwise
                          size={14}
                          weight="regular"
                          className={isDiscovering ? "animate-spin motion-reduce:animate-none" : ""}
                        />
                        {isDiscovering ? tr("people.discover.scanning") : tr("people.discover.refresh")}
                      </button>
                    )
                  }
                />
              ) : (
                <div
                  className="people-discover-grid grid auto-rows-auto grid-cols-1 gap-4 md:grid-cols-2"
                  aria-busy={isDiscovering || undefined}
                >
                  {visibleSuggestions.map((s, i) => (
                    <SuggestionCard
                      key={s.login}
                      tr={tr}
                      locale={locale}
                      person={s}
                      lead={i === 0}
                      orphan={
                        i === visibleSuggestions.length - 1 &&
                        visibleSuggestions.length > 1 &&
                        visibleSuggestions.length % 2 === 0
                      }
                      onFollow={handleFollowCandidate}
                      onDismiss={onDismissSuggestion}
                    />
                  ))}
                </div>
              )}

              {/* Collapsible Excluded People Hairline Strip */}
              {excludedEntries.length > 0 && (
                <details
                  className="group mt-8 border-t pt-4"
                  style={{ borderColor: "var(--border)" }}
                >
                  <summary
                    className="people-fold"
                  >
                    <span>{tr("people.excluded.summary", { count: excludedEntries.length })}</span>
                    <CaretDown
                      size={14}
                      weight="regular"
                      className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
                      style={{ color: "var(--ink-muted)" }}
                    />
                  </summary>
                  <ul
                    className="mt-2 m-0 p-0 list-none border-t divide-y"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    {excludedEntries.map(([login, reason]) => (
                      <li
                        key={login}
                        className="flex items-center justify-between gap-3 py-2.5 text-[13px]"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <UserAvatar login={login} size={20} />
                          <div className="min-w-0 truncate">
                            <span className="font-mono-code font-medium" style={{ color: "var(--ink)" }}>
                              @{login}
                            </span>
                            {reason && (
                              <span className="ml-2.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                                {isDemo ? localizeDemoNote(reason, locale) : reason}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRestoreExcluded(login)}
                          className="btn-ghost shrink-0"
                          style={{ padding: "4px 8px", fontSize: 12, color: "var(--accent)" }}
                        >
                          <ArrowCounterClockwise size={13} weight="regular" />
                          {tr("people.excluded.restore")}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          );
        })()}

        {/* Taste profile: the star chart, the reader's own taste, the curators, the rules */}
        {subTab === "taste" && (
          <div className="people-taste min-w-0" data-segment={segment}>
            <PeopleSectionNav locale={locale} segment={segment} onSegmentChange={setSegment} />
            <TasteGroup id="map">
              <TasteConstellationMap
                locale={locale}
                languages={fingerprint.languages}
                topics={fingerprint.topics}
                tastemakers={tastemakers}
                events={events}
                repos={repos}
                totalProjects={myStarCount}
                onSelectTopic={onSelectTopic}
              />
            </TasteGroup>

            <TasteGroup id="trajectory">
              <ConstellationGraph
                locale={locale}
                me={me}
                tastemakers={tastemakers}
                events={events}
                decisions={decisions}
                repos={repos}
                onOpenRepo={onOpenRepo}
              />
              <div className="grid grid-cols-1 items-start gap-x-6 gap-y-3 max-lg:gap-y-8 lg:grid-cols-12">
                <div className="min-w-0 lg:col-span-7">
                  <TasteTimeline
                    locale={locale}
                    me={me}
                    decisions={decisions}
                    repos={repos}
                    events={events}
                    excludeCuratedLists={excludeCuratedLists}
                  />
                  {/* Without any activity the timeline already says so. */}
                  {tastePeriods.some((period) => period.total > 0) && (
                    <TasteTimelineChart locale={locale} periods={tastePeriods} className="mt-3" />
                  )}
                </div>

                {/* The rhythm and the make-up of the same activity, one card each. */}
                <aside
                  aria-label={`${getCurationMomentumCopy(locale).title} · ${tr("people.taste.langDistTitle")}`}
                  className="min-w-0 space-y-3 lg:col-span-5"
                >
                  <CurationMomentumCard
                    events={activity}
                    referenceDate={activityEnd}
                    locale={locale}
                  />

                  <div className="card-surface p-4">
                    <div className="mb-3 flex items-baseline justify-between gap-2">
                      <h3 className="heading-section m-0">{tr("people.taste.langDistTitle")}</h3>
                      <span
                        className="tabular text-[11.5px]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {tr("people.taste.langDistCount", { count: myStarCount })}
                      </span>
                    </div>

                    {fingerprint.languages.length === 0 ? (
                      <p className="text-[13px] m-0" style={{ color: "var(--ink-muted)" }}>
                        {tr("people.taste.langDistEmpty")}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {fingerprint.languages.slice(0, 6).map((item) => (
                          <TasteBar
                            key={item.label}
                            label={item.label}
                            dot={languageColor(item.label)}
                            value={`${item.count} · ${Math.round(item.ratio * 100)}%`}
                            ratio={item.ratio}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </aside>

                <section
                  aria-label={tr("people.taste.topicsTitle")}
                  className="card-surface min-w-0 p-4 lg:col-span-12"
                >
                  <div className="mb-3 flex items-baseline justify-between gap-2">
                    <h3 className="heading-section m-0">{tr("people.taste.topicsTitle")}</h3>
                    <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                      {tr("people.taste.topicsBadge")}
                    </span>
                  </div>

                  {fingerprint.topics.length === 0 ? (
                    <p className="text-[13px] m-0" style={{ color: "var(--ink-muted)" }}>
                      {tr("people.taste.topicsEmpty")}
                    </p>
                  ) : maxTopicCount < MIN_TOPIC_BAR_COUNT ? (
                    <ul
                      className="m-0 grid list-none grid-cols-2 gap-x-6 gap-y-1.5 p-0 md:grid-cols-3 lg:grid-cols-4"
                      data-testid="topic-index"
                    >
                      {fingerprint.topics.map((t) => (
                        <li
                          key={t.label}
                          className="flex min-w-0 items-baseline justify-between gap-2 text-[12.5px]"
                        >
                          <span className="truncate font-mono-code" style={{ color: "var(--ink)" }}>
                            #{t.label}
                          </span>
                          <span className="tabular text-[12px]" style={{ color: "var(--ink-muted)" }}>
                            {t.count}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                      {fingerprint.topics.map((t) => (
                        <TasteBar
                          key={t.label}
                          label={`#${t.label}`}
                          mono
                          value={String(t.count)}
                          ratio={t.count / maxTopicCount}
                        />
                      ))}
                    </div>
                  )}

                  {fingerprint.topics.length > 0 && (
                    <button
                      type="button"
                      data-testid="open-learning-path"
                      aria-haspopup="dialog"
                      onClick={() => setLearningPathOpen(true)}
                      className="btn-secondary mt-4 h-8 px-3 text-[12.5px]"
                    >
                      <Path size={14} aria-hidden="true" className="shrink-0" />
                      {LEARNING_PATH_LABEL[locale] ?? LEARNING_PATH_LABEL.en}
                    </button>
                  )}
                </section>
              </div>
            </TasteGroup>

            <TasteGroup id="curators">
              <AppErrorBoundary locale={locale}>
                {/* Part of this chunk: loading it later would push the sections below down. */}
                <TopicTrendPanel
                  locale={locale}
                  events={events}
                  tastemakers={tastemakers}
                  repos={repos}
                  isDemo={isDemo}
                  onSelectTopic={onSelectTopic}
                />
              </AppErrorBoundary>
              <CuratorInsightsCard
                locale={locale}
                me={me}
                tastemakers={tastemakers}
                events={events}
                decisions={decisions}
                repos={repos}
                onSelectCurator={showCurator}
                className="mt-8"
              />
            </TasteGroup>

            <TasteGroup id="rules">
              <TasteMemorySection
                locale={locale}
                isDemo={isDemo}
                memory={tasteMemory}
                reflecting={reflecting}
                onRefresh={onRefreshTasteMemory}
                onToggle={onTogglePreference}
                onAdd={onAddPreference}
                onRemove={onRemovePreference}
              />
            </TasteGroup>

            <TasteGroup id="deeper">
              <ObservatorySignalsSection
                alone={phone && segment === "deeper"}
                locale={locale}
                me={me}
                isDemo={isDemo}
                tastemakers={tastemakers}
                events={events}
                decisions={decisions}
                repos={repos}
                excludeCuratedLists={excludeCuratedLists}
                onOpenRepo={onOpenRepo}
                onSelectCurator={showCurator}
              />
            </TasteGroup>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Memoized People view.
 *
 * The props are stable slices of the store state, so an unrelated store write (a toast,
 * a sync progress tick) does not re-render the directory.
 */
export const PeopleView = memo(PeopleViewInner);
