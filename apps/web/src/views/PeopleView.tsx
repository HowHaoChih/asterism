import { memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  Article,
  CaretDown,
  ClockCounterClockwise,
  Compass,
  Fingerprint,
  IdentificationCard,
  Intersect,
  Newspaper,
  Path,
  ShareNetwork,
  UserPlus,
  Users,
  X,
} from "@phosphor-icons/react";
import {
  computeTasteFingerprint,
  filterSuggestedPeople,
  type Affinity,
  type DiscoveryProgress,
  type DiscoverySourceKind,
  type SupportedLocale,
  type TastePreference,
} from "@asterism/core";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { CurationMomentumCard, getCurationMomentumCopy } from "../components/CurationMomentumCard";
import { TabList, tabPanelProps } from "../components/TabList";
import { UserAvatar } from "../components/UserAvatar";
import { useStableCallback } from "../hooks/useStableCallback";
import { createTranslator, type MessageKey } from "../i18n";
import {
  localizeDemoNote,
  localizeDemoRule,
  localizeDemoTasteSummary,
} from "../store/demoLocale";
import type { FollowSyncState } from "../store/githubFollowSync";
import { translateCode } from "../i18n/coreErrors";
import { ARTICLE_SCOUT_LABEL, RECAP_LABEL } from "../lib/curationLabels";
import { formatRelativeTime, languageColor } from "../lib/format";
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
import { ExportMenu } from "./people/ExportMenu";
import { ObservatorySignalsSection } from "./people/ObservatorySignalsSection";
import { RosterTable } from "./people/RosterTable";
import { Select } from "./people/Select";
import { SuggestionCard } from "./people/SuggestionCard";
import { buildCurationActivity, buildPassportData, latestActivityDate } from "./people/tasteProfile";
import { TasteTimeline } from "./people/TasteTimeline";
import { buildTastePeriods, TasteTimelineChart } from "./people/TasteTimelineChart";
import { listShortcutKey, useKeyboardList, useWindowKeydown } from "./library/useKeyboardList";
import { TopicTrendPanel } from "./people/TopicTrendPanel";
import "./people/people.css";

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

const SOURCE_KEY: Record<DiscoverySourceKind, MessageKey> = {
  two_hop: "people.discover.source.two_hop",
  user_following: "people.discover.source.user_following",
  repo_costarrer: "people.discover.source.repo_costarrer",
  repo_overlap: "people.discover.source.repo_overlap",
};

const STAGE_KEY: Record<NonNullable<DiscoveryProgress["stage"]>, MessageKey> = {
  user_following: "people.discover.stage.user_following",
  two_hop: "people.discover.stage.two_hop",
  repo_overlap: "people.discover.stage.repo_overlap",
  profiles: "people.discover.stage.profiles",
  scoring: "people.discover.stage.scoring",
};

/** Below this, topic counts differ by so little that a bar would only exaggerate it. */
const MIN_TOPIC_BAR_COUNT = 5;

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
  /** Opens the article scout. Without it the button is left out. */
  onOpenScout?: () => void;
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

function PeopleViewInner({
  slice,
  locale,
  affinities,
  passportRequested,
  onPassportOpened,
  onOpenScout,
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
  const [followingSyncBusy, setFollowingSyncBusy] = useState(false);
  const [followingSyncNotice, setFollowingSyncNotice] = useState<string | null>(null);

  // Manual taste preference form
  const [prefLabel, setPrefLabel] = useState("");
  const [prefKeywords, setPrefKeywords] = useState("");
  const [prefKind, setPrefKind] = useState<"prefer" | "avoid">("prefer");

  const handleSubTabChange = (next: PeopleSubTab) => {
    setSubTab(next);
    rootRef.current?.closest("main")?.scrollTo({ top: 0 });
  };

  /** Pins a curator in the star chart. The chart draws only so many; the roster has everybody. */
  const showCurator = useStableCallback((login: string) => {
    const key = login.toLowerCase();
    const find = (selector: string) =>
      [...(rootRef.current?.querySelectorAll<HTMLElement | SVGElement>(selector) ?? [])].find(
        (el) => el.getAttribute("data-login")?.toLowerCase() === key,
      );
    const star = find(".cg-node[data-login]");
    if (star) {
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

  const handleAddPref = (e: React.FormEvent) => {
    e.preventDefault();
    const keywords = prefKeywords
      .split(/[,，\s]+/)
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean);
    if (!prefLabel.trim() || keywords.length === 0) return;
    onAddPreference({ label: prefLabel.trim(), kind: prefKind, keywords });
    setPrefLabel("");
    setPrefKeywords("");
  };

  return (
    <div ref={rootRef} className="min-h-full min-w-0">
      <header className="page-chrome">
        <div className="page-shell">
          <div className="page-header-row">
            <h1 className="heading-page">{tr("people.title")}</h1>
            {subTab !== "taste" && (
              <div className="flex min-w-0 items-center gap-2 max-sm:gap-1.5">
                {subTab === "following" && <ExportMenu tr={tr} tastemakers={tastemakers} />}
                {subTab === "following" && (
                  <button
                    type="button"
                    data-testid="open-follow-pack"
                    aria-haspopup="dialog"
                    title={FOLLOW_PACK_LABEL[locale]}
                    onClick={() => setFollowPackOpen(true)}
                    className="btn-secondary h-[30px] shrink-0 max-sm:px-2! sm:px-2.5!"
                    style={{ fontSize: 12.5 }}
                  >
                    <ShareNetwork size={15} weight="regular" aria-hidden="true" />
                    <span className="max-xl:sr-only">{FOLLOW_PACK_LABEL[locale]}</span>
                  </button>
                )}
                {onOpenScout && (
                  <button
                    type="button"
                    data-testid="open-article-scout"
                    aria-haspopup="dialog"
                    title={ARTICLE_SCOUT_LABEL[locale]}
                    onClick={onOpenScout}
                    className="btn-secondary h-[30px] shrink-0 max-sm:px-2! sm:px-2.5!"
                    style={{ fontSize: 12.5 }}
                  >
                    <Article size={15} weight="regular" aria-hidden="true" />
                    <span className="max-lg:sr-only">{ARTICLE_SCOUT_LABEL[locale]}</span>
                  </button>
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
              </div>
            )}
            {subTab === "taste" && (
              <div className="flex min-w-0 items-center gap-2 max-sm:gap-1.5">
                {onOpenRecap && (
                  <button
                    type="button"
                    data-testid="open-retrospective"
                    aria-haspopup="dialog"
                    title={RECAP_LABEL[locale]}
                    onClick={onOpenRecap}
                    className="btn-secondary h-[30px] shrink-0 max-sm:px-2! sm:px-2.5!"
                    style={{ fontSize: 12.5 }}
                  >
                    <ClockCounterClockwise size={15} weight="regular" aria-hidden="true" />
                    <span className="max-lg:sr-only">{RECAP_LABEL[locale]}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="open-curator-digest"
                  aria-haspopup="dialog"
                  title={CURATOR_DIGEST_LABEL[locale]}
                  onClick={() => setDigestOpen(true)}
                  className="btn-secondary h-[30px] shrink-0 max-sm:px-2! sm:px-2.5!"
                  style={{ fontSize: 12.5 }}
                >
                  <Newspaper size={15} weight="regular" aria-hidden="true" />
                  <span className="max-lg:sr-only">{CURATOR_DIGEST_LABEL[locale]}</span>
                </button>
                <button
                  type="button"
                  data-testid="open-taste-twin"
                  aria-haspopup="dialog"
                  title={TASTE_TWIN_LABEL[locale]}
                  onClick={() => setTasteTwinOpen(true)}
                  className="btn-secondary h-[30px] shrink-0 max-sm:px-2! sm:px-2.5!"
                  style={{ fontSize: 12.5 }}
                >
                  <Intersect size={15} weight="regular" aria-hidden="true" />
                  <span className="max-xl:sr-only">{TASTE_TWIN_LABEL[locale]}</span>
                </button>
                <button
                  type="button"
                  data-testid="open-taste-passport"
                  aria-haspopup="dialog"
                  title={PASSPORT_LABEL[locale]}
                  onClick={() => setPassportOpen(true)}
                  className="btn-secondary h-[30px] shrink-0 max-sm:px-2! sm:px-2.5!"
                  style={{ fontSize: 12.5 }}
                >
                  <IdentificationCard size={15} weight="regular" aria-hidden="true" />
                  <span className="max-lg:sr-only">{PASSPORT_LABEL[locale]}</span>
                </button>
              </div>
            )}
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

      <div {...tabPanelProps("people", subTab)} className="page-shell min-w-0 pt-5 pb-16">
        {/* Sub-tab 1: Following Tastemakers — Command Bar + Structured Directory Table */}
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
                className={followingSyncBusy ? "animate-spin" : ""}
              />
              {followingSyncBusy
                ? tr("people.syncFollowingSyncing")
                : tr("people.syncFollowingToGithub")}
            </button>
          );
          const roster = (
            <div key="roster" className="min-w-0">
              <p aria-live="polite" className="sr-only" data-testid="people-keyboard-status">
                {announcement}
              </p>
              {followingSyncNotice && (
                <p
                  role="status"
                  aria-live="polite"
                  className="m-0 pb-3 text-[12.5px]"
                  style={{ color: "var(--ink-secondary)" }}
                  data-testid="people-sync-following-result"
                >
                  {followingSyncNotice}
                </p>
              )}

              {tastemakers.length === 0 ? (
                <div
                  className="py-16 text-center text-[13.5px] border-b"
                  style={{ color: "var(--ink-muted)", borderColor: "var(--border-subtle)" }}
                >
                  {tr("people.emptyFollowing")}
                </div>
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
            <div className="flex min-w-0 flex-col gap-8">
              {tastemakers.length > 0 ? [roster, coldStart] : [coldStart, roster]}
            </div>
          );
        })()}

        {/* Sub-tab 2: Discover New Tastemakers — Live Discovery Bar + 2-Column Candidate Dossier Grid */}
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

          const progressPct =
            discoveryProgress && discoveryProgress.total > 0
              ? Math.min(100, Math.max(8, Math.round((discoveryProgress.completed / discoveryProgress.total) * 100)))
              : 12;

          return (
            <div>
              {/* Discover Action & Quota Summary Bar */}
              <div
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 mb-5 border-b"
                style={{ borderColor: "var(--border)" }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
                    <span style={{ color: "var(--ink-secondary)" }}>
                      {lastDiscoveryAt
                        ? tr("people.discover.lastUpdated", {
                            time: formatRelativeTime(lastDiscoveryAt, locale),
                          })
                        : tr("people.discover.neverRun")}
                    </span>
                    {discoveryMeta?.remaining !== null && discoveryMeta?.remaining !== undefined && (
                      <span
                        className="tabular text-[11.5px]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {tr("people.discover.quotaRemaining", { remaining: discoveryMeta.remaining })}
                      </span>
                    )}
                  </div>

                  {discoveryMeta && (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                      <span className="tabular text-[11.5px]">
                        {tr("people.discover.metaSummary", {
                          tastemakers: discoveryMeta.sampledTastemakers,
                          repos: discoveryMeta.sampledRepos,
                          requests: discoveryMeta.requests,
                          cacheHits: discoveryMeta.cacheHits,
                        })}
                      </span>
                      {discoveryMeta.sourcesUsed.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          {discoveryMeta.sourcesUsed.map((src) => (
                            <span
                              key={src}
                              className="px-1.5 py-0.5 text-[11px] font-medium"
                              style={{
                                borderRadius: "var(--radius-xs)",
                                background: "var(--surface-subtle)",
                                color: "var(--ink-secondary)",
                                boxShadow: "var(--ring-border)",
                              }}
                            >
                              {tr(SOURCE_KEY[src])}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {onRefreshSuggestions && (
                  <button
                    type="button"
                    disabled={isDiscovering}
                    onClick={onRefreshSuggestions}
                    className="btn-secondary shrink-0"
                  >
                    <ArrowsClockwise
                      size={14}
                      weight="regular"
                      className={isDiscovering ? "animate-spin" : ""}
                    />
                    {isDiscovering
                      ? tr("people.discover.scanning")
                      : lastDiscoveryAt
                        ? tr("people.discover.refreshAgain")
                        : tr("people.discover.refresh")}
                  </button>
                )}
              </div>

              {/* Demo Mode Contextual Notice */}
              {mode === "demo" && !lastDiscoveryAt && (
                <div
                  className="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 text-[12.5px]"
                  style={{
                    background: "var(--surface-subtle)",
                    boxShadow: "var(--ring-border)",
                    borderRadius: "var(--radius-md)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  <p className="m-0 leading-[1.5]">{tr("people.discover.demoBanner")}</p>
                  {onGoSettings && (
                    <button
                      type="button"
                      onClick={onGoSettings}
                      className="btn-ghost shrink-0"
                      style={{ padding: "5px 10px", fontSize: 12, color: "var(--accent)" }}
                    >
                      {tr("people.discover.demoSwitchSettings")}
                    </button>
                  )}
                </div>
              )}

              {/* Live Scanning Progress Strip */}
              {isDiscovering && discoveryProgress && (
                <div
                  className="mb-5 px-4 py-3 space-y-2"
                  style={{
                    background: "var(--surface)",
                    boxShadow: "var(--ring-border)",
                    borderRadius: "var(--radius-md)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                    <span className="inline-flex items-center gap-2 font-medium" style={{ color: "var(--ink)" }}>
                      <span className="status-dot" style={{ background: "var(--accent)" }} />
                      {discoveryProgress.stage
                        ? tr(STAGE_KEY[discoveryProgress.stage])
                        : tr("people.discover.scanning")}
                      {discoveryProgress.currentTarget && (
                        <span className="font-mono-code font-normal" style={{ color: "var(--ink-muted)" }}>
                          {discoveryProgress.currentTarget}
                        </span>
                      )}
                    </span>
                    <span className="tabular text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                      {tr("people.discover.progressDetail", {
                        completed: discoveryProgress.completed,
                        total: discoveryProgress.total,
                        found: discoveryProgress.candidatesFound,
                      })}
                    </span>
                  </div>
                  <div
                    className="h-[3px] w-full rounded-full overflow-hidden"
                    style={{ background: "var(--surface-subtle)" }}
                  >
                    <div
                      className="h-full rounded-full transition-[width]"
                      style={{ width: `${progressPct}%`, background: "var(--accent)" }}
                    />
                  </div>
                </div>
              )}

              {/* Error or Degraded Quota Notice */}
              {!isDiscovering && discoveryProgress?.phase === "error" && discoveryProgress.message && (
                <div
                  className="mb-5 flex items-start gap-2.5 px-4 py-3 text-[12.5px]"
                  style={{
                    background: "var(--status-danger-soft)",
                    boxShadow: "var(--ring-border)",
                    borderRadius: "var(--radius-md)",
                    color: "var(--ink)",
                  }}
                >
                  <span className="status-dot mt-1.5" style={{ background: "var(--status-danger)" }} />
                  <span>
                    {translateCode(
                      locale,
                      discoveryProgress.messageCode,
                      discoveryProgress.messageParams,
                      discoveryProgress.message,
                    )}
                  </span>
                </div>
              )}

              {!isDiscovering && discoveryProgress?.phase !== "error" && discoveryMeta?.degraded && (
                <div
                  className="mb-5 flex items-start justify-between gap-3 px-4 py-3 text-[12.5px]"
                  style={{
                    background: "var(--status-warn-soft)",
                    boxShadow: "var(--ring-border)",
                    borderRadius: "var(--radius-md)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  <div className="flex items-start gap-2.5">
                    <span className="status-dot mt-1.5" style={{ background: "var(--status-warn)" }} />
                    <span>
                      {discoveryMeta.degradedReason === "rate_limit"
                        ? tr("people.discover.degradedRateLimit")
                        : discoveryMeta.degradedReason === "anonymous_budget"
                          ? tr("people.discover.degradedAnon")
                          : tr("people.discover.degradedPartial")}
                    </span>
                  </div>
                  {onGoSettings && discoveryMeta.degradedReason === "anonymous_budget" && (
                    <button
                      type="button"
                      onClick={onGoSettings}
                      className="btn-ghost shrink-0"
                      style={{ padding: "4px 8px", fontSize: 12, color: "var(--accent)" }}
                    >
                      {tr("people.discover.demoSwitchSettings")}
                    </button>
                  )}
                </div>
              )}

              {visibleSuggestions.length === 0 ? (
                <div
                  className="border-y py-16 text-center"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <p className="text-[14.5px] font-medium m-0" style={{ color: "var(--ink)" }}>
                    {tr("people.discover.emptyTitle")}
                  </p>
                  <p className="mt-1.5 mb-0 text-[13px]" style={{ color: "var(--ink-muted)" }}>
                    {tr("people.discover.emptyBody")}
                  </p>
                  {onRefreshSuggestions && (
                    <button
                      type="button"
                      disabled={isDiscovering}
                      onClick={onRefreshSuggestions}
                      className="btn-primary mt-5"
                    >
                      <ArrowsClockwise
                        size={14}
                        weight="regular"
                        className={isDiscovering ? "animate-spin" : ""}
                      />
                      {isDiscovering ? tr("people.discover.scanning") : tr("people.discover.refresh")}
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid auto-rows-auto grid-cols-1 gap-4 md:grid-cols-2">
                  {visibleSuggestions.map((s, i) => (
                    <SuggestionCard
                      key={s.login}
                      tr={tr}
                      locale={locale}
                      person={s}
                      lead={i === 0}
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
                    className="flex cursor-pointer list-none items-center justify-between text-[13px] font-medium select-none"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    <span>{tr("people.excluded.summary", { count: excludedEntries.length })}</span>
                    <CaretDown
                      size={14}
                      weight="regular"
                      className="transition-transform group-open:rotate-180"
                      style={{ color: "var(--ink-muted)" }}
                    />
                  </summary>
                  <ul
                    className="mt-3 m-0 p-0 list-none border-t divide-y"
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

        {/* Sub-tab 3: Taste Profile — the star chart, then the story of the user's own taste (7 / 5) */}
        {subTab === "taste" && (
          <div className="min-w-0">
            <ConstellationGraph
              locale={locale}
              me={me}
              tastemakers={tastemakers}
              events={events}
              decisions={decisions}
              repos={repos}
              onOpenRepo={onOpenRepo}
            />
            <div className="mt-10 min-w-0 border-t pt-8" style={{ borderColor: "var(--divider)" }}>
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
            </div>
            <div
              className="mt-10 grid grid-cols-1 items-start gap-x-8 gap-y-10 border-t pt-8 lg:grid-cols-12"
              style={{ borderColor: "var(--divider)" }}
            >
              {/* Left 7 Cols: timeline, then the editable taste memory */}
              <div className="min-w-0 space-y-10 lg:col-span-7">
                <div>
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
                <CuratorInsightsCard
                  locale={locale}
                  me={me}
                  tastemakers={tastemakers}
                  events={events}
                  decisions={decisions}
                  repos={repos}
                  onSelectCurator={showCurator}
                />
                <section className="min-w-0" aria-label={tr("people.taste.title")}>
                  <div
                    className="flex items-start justify-between gap-4 pb-4 border-b"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="flex-1 min-w-0">
                      <h2 className="heading-section m-0 flex items-center gap-2">
                        <Fingerprint size={16} weight="regular" style={{ color: "var(--ink-secondary)" }} />
                        {tr("people.taste.title")}
                      </h2>
                      <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                        {tr("people.taste.subtitle")}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={reflecting}
                      onClick={onRefreshTasteMemory}
                      className="btn-secondary shrink-0"
                      style={{ padding: "6px 12px", fontSize: 12.5 }}
                    >
                      <ArrowsClockwise
                        size={14}
                        weight="regular"
                        className={reflecting ? "animate-spin" : ""}
                      />
                      {reflecting ? tr("people.taste.reflecting") : tr("people.taste.refresh")}
                    </button>
                  </div>

                  {/* Editorial Taste Narrative */}
                  <blockquote
                    className="my-4 mx-0 max-w-[68ch] border-l-2 pl-4 py-0.5 text-[14px] leading-[1.6]"
                    style={{ borderColor: "var(--border-strong)", color: "var(--ink-secondary)" }}
                  >
                    {isDemo
                      ? localizeDemoTasteSummary(tasteMemory, locale)
                      : tasteMemory.summary}
                  </blockquote>

                  {/* Hairline-Divided Preference Rules */}
                  <div
                    className="border-y divide-y"
                    style={{ borderColor: "var(--border)" }}
                  >
                    {tasteMemory.preferences.length === 0 ? (
                      <div className="py-8 text-center text-[13px]" style={{ color: "var(--ink-muted)" }}>
                        {tr("people.taste.empty")}
                      </div>
                    ) : (
                      tasteMemory.preferences.map((pref) => {
                        const isPrefer = pref.kind === "prefer";
                        const label = isDemo ? localizeDemoRule(pref, locale) : pref.label;
                        return (
                          <div
                            key={pref.id}
                            className="row-interactive flex items-center justify-between gap-3 py-3 px-1.5 transition-opacity"
                            style={{
                              borderColor: "var(--border-subtle)",
                              opacity: pref.enabled ? 1 : 0.48,
                            }}
                          >
                            <label className="flex items-start sm:items-center gap-3 cursor-pointer flex-1 min-w-0">
                              <input
                                type="checkbox"
                                checked={pref.enabled}
                                onChange={() => onTogglePreference(pref.id)}
                                className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 accent-[var(--accent)] cursor-pointer"
                              />
                              <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                                <span
                                  className="inline-flex items-center gap-1.5 text-[11.5px] font-medium shrink-0"
                                  style={{ color: isPrefer ? "var(--ink-secondary)" : "var(--ink-muted)" }}
                                >
                                  <span
                                    className="status-dot"
                                    style={{
                                      background: isPrefer ? "var(--ink-secondary)" : "var(--ink-faint)",
                                    }}
                                  />
                                  {isPrefer ? tr("people.taste.prefer") : tr("people.taste.avoid")}
                                </span>
                                <span
                                  className="text-[13.5px] font-medium"
                                  style={{ color: "var(--ink)" }}
                                >
                                  {label}
                                </span>
                                <span
                                  className="text-[11.5px] truncate"
                                  style={{ color: "var(--ink-muted)" }}
                                >
                                  {pref.keywords.join(", ")}
                                </span>
                              </div>
                            </label>
                            <button
                              type="button"
                              onClick={() => onRemovePreference(pref.id)}
                              className="btn-ghost shrink-0"
                              style={{ padding: 5, color: "var(--ink-muted)" }}
                              aria-label={tr("people.taste.deleteRuleAria", { label })}
                              title={tr("people.taste.deleteRuleAria", { label })}
                            >
                              <X size={14} weight="regular" />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Inline Manual Preference Form (2 balanced rows so placeholders never clip) */}
                  <form onSubmit={handleAddPref} className="mt-5">
                    <div
                      className="text-[12px] font-medium mb-2.5"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {tr("people.taste.addRuleTitle")}
                    </div>
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-[124px_1fr] gap-2">
                        <Select
                          value={prefKind}
                          onChange={(e) => setPrefKind(e.target.value as "prefer" | "avoid")}
                          aria-label={tr("people.taste.ruleKindAria")}
                          wrapperClassName="w-full"
                        >
                          <option value="prefer">{tr("people.taste.prefer")}</option>
                          <option value="avoid">{tr("people.taste.avoid")}</option>
                        </Select>
                        <input
                          type="text"
                          value={prefLabel}
                          onChange={(e) => setPrefLabel(e.target.value)}
                          placeholder={tr("people.taste.ruleLabelPlaceholder")}
                          aria-label={tr("people.taste.ruleLabelAria")}
                          className="field-input"
                          style={{ fontSize: 13 }}
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                        <input
                          type="text"
                          value={prefKeywords}
                          onChange={(e) => setPrefKeywords(e.target.value)}
                          placeholder={tr("people.taste.ruleKeywordsPlaceholder")}
                          aria-label={tr("people.taste.ruleKeywordsAria")}
                          className="field-input"
                          style={{ fontSize: 12.5 }}
                        />
                        <button
                          type="submit"
                          className="btn-secondary shrink-0"
                          style={{ padding: "7px 14px", fontSize: 12.5 }}
                        >
                          {tr("people.taste.addRuleButton")}
                        </button>
                      </div>
                    </div>
                  </form>
                </section>
              </div>

              {/* Right 5 Cols: Language Proportion Bars & Mono Topic Index */}
              <aside
                aria-label={`${getCurationMomentumCopy(locale).title} · ${tr("people.taste.langDistTitle")} · ${tr("people.taste.topicsTitle")}`}
                className="min-w-0 lg:col-span-5 lg:border-l lg:pl-8 space-y-8"
                style={{ borderColor: "var(--border)" }}
              >
                <CurationMomentumCard
                  events={activity}
                  referenceDate={activityEnd}
                  locale={locale}
                />

                {/* Language Distribution */}
                <div>
                  <div className="flex items-baseline justify-between gap-2 mb-4">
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

                {/* Compact Mono Topic Index */}
                <div className="border-t pt-8" style={{ borderColor: "var(--divider)" }}>
                  <div className="flex items-baseline justify-between gap-2 mb-3.5">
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
                      className="m-0 grid list-none grid-cols-2 gap-x-6 gap-y-1.5 p-0"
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
                    <div className="space-y-3">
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
                      className="btn-secondary mt-4 h-8 px-3 text-[12.5px] [@media(hover:none)]:h-10"
                    >
                      <Path size={14} aria-hidden="true" className="shrink-0" />
                      {LEARNING_PATH_LABEL[locale] ?? LEARNING_PATH_LABEL.en}
                    </button>
                  )}
                </div>
              </aside>
            </div>
            <ObservatorySignalsSection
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
