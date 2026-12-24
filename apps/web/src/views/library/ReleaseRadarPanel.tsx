import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Broadcast, CalendarCheck, Pulse, Rss } from "@phosphor-icons/react";
import type { ReleaseRadarItem, ReleaseRadarState, SupportedLocale } from "@asterism/core";
import { formatRelativeTime } from "../../lib/format";
import { lazyView } from "../../lib/lazyView";
import { prefersReducedMotion } from "../../lib/motion";
import { repoKey } from "../../store/starCollections";
import type { ReleaseScanOutcome } from "../../store/useStarManager";
import { LibraryEmpty } from "./LibraryEmpty";
import { EditorialText } from "../../components/EditorialText";
import { StarChartEmpty } from "../../components/StarChartEmpty";
import { releaseReport } from "./releaseReport";
import {
  filterReleases,
  RELEASE_FILTERS,
  releaseTier,
  type ReleaseFilter,
  type ReleaseTier,
  type Translate,
} from "./model";

const PAGE_SIZE = 40;

const ReleaseImpactModal = lazyView(() =>
  import("../../components/ReleaseImpactModal").then((m) => m.ReleaseImpactModal),
);

const ReleaseCadenceHost = lazyView(() =>
  import("./ReleaseCadenceHost").then((m) => m.ReleaseCadenceHost),
);

const SyndicationFeedHost = lazyView(() =>
  import("./SyndicationFeedHost").then((m) => m.SyndicationFeedHost),
);

/** The other texts of both tools load with them. */
const BRIEF_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "每週升級簡報",
  "zh-CN": "每周升级简报",
  en: "Weekly upgrade brief",
  ja: "週次アップグレード概要",
  ko: "주간 업그레이드 브리핑",
};
const FEED_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "訂閱源工作室",
  "zh-CN": "订阅源工作室",
  en: "Feed studio",
  ja: "フィードスタジオ",
  ko: "피드 스튜디오",
};

const BRIEF_ID = "release-cadence-brief";
const TOOL_STYLE = { paddingInline: 10, fontSize: 12.5 };

const IMPACT_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "影響分析",
  "zh-CN": "影响分析",
  en: "Impact",
  ja: "影響分析",
  ko: "영향 분석",
};

function ImpactBadge({ tr, tier }: { tr: Translate; tier: ReleaseTier }) {
  const className =
    tier === "major" ? "badge-starlight" : tier === "minor" ? "badge-signal" : "badge-subtle";
  return (
    <span
      className={className}
      style={
        tier === "breaking"
          ? { background: "var(--status-danger-soft)", color: "var(--status-danger)" }
          : undefined
      }
    >
      {tr(`library.impact.${tier}`)}
    </span>
  );
}

function ReleaseCard({
  tr,
  locale,
  item,
  onOpen,
  onImpact,
}: {
  tr: Translate;
  locale: SupportedLocale;
  item: ReleaseRadarItem;
  onOpen: () => void;
  onImpact: () => void;
}) {
  const [owner, name] = item.fullName.split("/", 2);
  const tier = releaseTier(item);
  return (
    <li
      data-testid="library-release"
      data-repo={item.fullName}
      data-tier={tier}
      className="library-timeline-item"
    >
      <span
        aria-hidden
        data-major={tier === "breaking" || tier === "major"}
        className="library-timeline-point"
      />
      <div className="library-timeline-body py-3.5 pr-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <button
            type="button"
            onClick={onOpen}
            // The two parts would otherwise be read as "owner/ name", unlike the visible text.
            aria-label={item.fullName}
            className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono-code text-[13.5px] text-[var(--ink)] hover:underline"
          >
            <span className="text-[var(--ink-muted)]">{owner}/</span>
            <span className="font-semibold">{name}</span>
          </button>
          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-mono-code text-[12.5px] text-[var(--ink-secondary)]">
            {item.previousTag && (
              <>
                <span className="truncate text-[var(--ink-muted)]">{item.previousTag}</span>
                <ArrowRight size={11} weight="regular" className="shrink-0" />
              </>
            )}
            <span className="truncate font-medium text-[var(--ink)]">{item.tagName}</span>
          </span>
          <ImpactBadge tr={tr} tier={tier} />
          {tier === "breaking" && item.impact === "major" && <ImpactBadge tr={tr} tier="major" />}
          {item.isNewSinceLastCheck && <span className="badge-subtle">{tr("library.radar.new")}</span>}
          <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            <time dateTime={item.publishedAt} className="text-[12px] tabular text-[var(--ink-muted)]">
              {item.publishedAt.slice(0, 10)}
            </time>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={onImpact}
              className="btn-ghost library-tool library-tool-sm"
              style={{ paddingInline: 8, fontSize: 12 }}
              // Starts with the visible text (WCAG 2.5.3).
              aria-label={`${IMPACT_LABEL[locale]}: ${item.fullName} ${item.tagName}`}
            >
              <Pulse size={12} weight="regular" aria-hidden="true" />
              {IMPACT_LABEL[locale]}
            </button>
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ghost library-tool library-tool-sm no-underline"
              style={{ paddingInline: 8, fontSize: 12 }}
              aria-label={tr("library.radar.open", { repo: item.fullName, tag: item.tagName })}
            >
              {tr("library.radar.notes")}
              <ArrowUpRight size={12} weight="regular" />
            </a>
          </span>
        </div>
        <p className="m-0 mt-1.5 line-clamp-3 max-w-[90ch] break-words text-[13px] leading-[1.55] text-[var(--ink-secondary)]">
          <EditorialText>{item.excerpt || tr("library.radar.noExcerpt")}</EditorialText>
        </p>
      </div>
    </li>
  );
}

export type ScanReport = ReleaseScanOutcome | "failed" | null;

interface ReleaseRadarPanelProps {
  tr: Translate;
  locale: SupportedLocale;
  radar: ReleaseRadarState | undefined;
  /** Releases of the repositories matching the search. */
  items: readonly ReleaseRadarItem[];
  scanning: boolean;
  /** Result of the last scan of this visit. */
  report: ScanReport;
  /** Omit in read-only mode. */
  onScan?: () => Promise<void>;
  onOpen: (fullName: string) => void;
}

export function ReleaseRadarPanel({
  tr,
  locale,
  radar,
  items,
  scanning,
  report,
  onScan,
  onOpen,
}: ReleaseRadarPanelProps) {
  const [filter, setFilter] = useState<ReleaseFilter>("all");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [impact, setImpact] = useState<ReleaseRadarItem | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  // A new object each time, so picking the same repository again moves the focus again.
  const [target, setTarget] = useState<{ fullName: string } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const impactReport = useMemo(() => impact && releaseReport(impact), [impact]);
  const shown = useMemo(() => filterReleases(items, filter), [items, filter]);
  const outcome = report === "failed" ? null : report;
  const checked = Object.keys(radar?.seen ?? {}).length;
  // The empty state brings its own scan button, and there is nothing to filter yet.
  const hasReleases = Boolean(radar?.items.length);
  // Repositories without a recent release are a finding too.
  const hasBrief =
    hasReleases || Object.values(radar?.seen ?? {}).some((entry) => entry.lastSeenTag);

  useEffect(() => {
    if (!target) return;
    const card = Array.from(listRef.current?.children ?? []).find(
      (child) => (child as HTMLElement).dataset.repo === target.fullName,
    );
    card?.querySelector("button")?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [target]);

  /** Moves to the card of the repository; one without a card opens on its own. */
  const selectRepo = (fullName: string) => {
    const index = filterReleases(items, "all").findIndex((item) => item.fullName === fullName);
    if (index >= 0) {
      setFilter("all");
      setLimit((current) => Math.max(current, index + 1));
      setTarget({ fullName });
      return;
    }
    const known =
      radar?.items.some((item) => item.fullName === fullName) ||
      radar?.seen[repoKey(fullName)]?.fullName === fullName;
    if (known) onOpen(fullName);
    // Older data has the name in lower case only, which the library cannot look up.
    else window.open(`https://github.com/${fullName}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div
          role="group"
          aria-label={tr("library.radar.filterAria")}
          className="flex flex-wrap gap-1"
          hidden={!hasReleases}
        >
          {RELEASE_FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key);
                setLimit(PAGE_SIZE);
              }}
              className="btn-press library-chip inline-flex h-7 cursor-pointer items-center rounded-[var(--radius-sm)] border-0 px-2.5 text-[12.5px]"
              style={{
                background: filter === key ? "var(--surface-active)" : "transparent",
                color: filter === key ? "var(--ink)" : "var(--ink-muted)",
              }}
            >
              <span className="no-shift-label" data-label={tr(`library.radar.filter.${key}`)}>
                {tr(`library.radar.filter.${key}`)}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12px] tabular text-[var(--ink-muted)]">
          <span>
            {radar?.lastCheckedAt
              ? tr("library.radar.lastChecked", {
                  time: formatRelativeTime(radar.lastCheckedAt, locale),
                })
              : tr("library.radar.never")}
          </span>
          {checked > 0 && <span>{tr("library.radar.tracked", { count: checked })}</span>}
          {hasBrief && (
            <button
              type="button"
              data-testid="release-brief-toggle"
              aria-expanded={briefOpen}
              aria-controls={briefOpen ? BRIEF_ID : undefined}
              onClick={() => setBriefOpen(!briefOpen)}
              className="btn-secondary library-tool"
              style={TOOL_STYLE}
            >
              <CalendarCheck size={14} weight="regular" aria-hidden="true" />
              {BRIEF_LABEL[locale]}
            </button>
          )}
          {hasReleases && (
            <button
              type="button"
              data-testid="release-feed-open"
              aria-haspopup="dialog"
              title="JSON Feed 1.1 / RSS 2.0 / Atom 1.0"
              onClick={() => setFeedOpen(true)}
              className="btn-secondary library-tool"
              style={TOOL_STYLE}
            >
              <Rss size={14} weight="regular" aria-hidden="true" />
              {FEED_LABEL[locale]}
            </button>
          )}
          {hasReleases && (
            <button
              type="button"
              disabled={!onScan || scanning}
              title={onScan ? undefined : tr("library.readOnly")}
              onClick={() => void onScan?.()}
              className="btn-secondary library-tool"
              style={TOOL_STYLE}
            >
              <Broadcast size={14} weight="regular" />
              {tr(scanning ? "library.radar.scanning" : "library.radar.scan")}
            </button>
          )}
        </div>
      </div>

      <div role="status">
        {report && (
          <p
            className="m-0 mb-3 rounded-[var(--radius-sm)] px-3 py-2 text-[12.5px] leading-[1.55] text-[var(--ink)]"
            style={{
              background:
                report === "failed" || outcome?.stopped
                  ? "var(--status-warn-soft)"
                  : "var(--surface-active)",
            }}
          >
            {outcome
              ? [
                  tr("library.radar.result", {
                    count: outcome.items.length,
                    checked: outcome.checkedRepos,
                  }),
                  outcome.stopped && tr(`library.radar.stopped.${outcome.stopped}`),
                  outcome.errors.length > 0 &&
                    tr("library.radar.errors", { count: outcome.errors.length }),
                  outcome.skippedRepos > 0 &&
                    tr("library.radar.remaining", { count: outcome.skippedRepos }),
                ]
                  .filter(Boolean)
                  .join(" ")
              : tr("library.radar.failed")}
          </p>
        )}
      </div>

      {briefOpen && hasBrief && (
        <div id={BRIEF_ID}>
          <Suspense fallback={<div aria-hidden className="card-surface mb-4 min-h-[320px]" />}>
            <ReleaseCadenceHost radar={radar} locale={locale} onSelectRepo={selectRepo} />
          </Suspense>
        </div>
      )}

      {shown.length === 0 ? (
        hasReleases ? (
          <LibraryEmpty title={tr("library.radar.emptyFilter")} />
        ) : (
          <fieldset
            disabled={!onScan || scanning}
            title={onScan ? undefined : tr("library.readOnly")}
            className="m-0 min-w-0 border-0 p-0"
          >
            <StarChartEmpty
              variant="radar"
              title={tr("library.radar.emptyTitle")}
              description={tr("library.radar.emptyBody")}
              actionLabel={tr(scanning ? "library.radar.scanning" : "library.radar.scan")}
              onAction={() => void onScan?.()}
            />
          </fieldset>
        )
      ) : (
        <ul ref={listRef} className="card-surface m-0 list-none p-0">
          {shown.slice(0, limit).map((item) => (
            <ReleaseCard
              key={`${item.fullName}@${item.tagName}`}
              tr={tr}
              locale={locale}
              item={item}
              onOpen={() => onOpen(item.fullName)}
              onImpact={() => setImpact(item)}
            />
          ))}
        </ul>
      )}
      {shown.length > limit && (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={() => setLimit(limit + PAGE_SIZE)}
            className="btn-secondary library-tool"
            style={TOOL_STYLE}
          >
            {tr("library.showMore", { count: Math.min(PAGE_SIZE, shown.length - limit) })}
          </button>
        </div>
      )}
      {feedOpen && (
        <Suspense fallback={null}>
          <SyndicationFeedHost locale={locale} releases={shown} onClose={() => setFeedOpen(false)} />
        </Suspense>
      )}
      {impact && (
        <Suspense fallback={null}>
          <ReleaseImpactModal
            open
            report={impactReport}
            previousTagName={impact.previousTag}
            locale={locale}
            excerptOnly={impact.excerpt !== ""}
            onClose={() => setImpact(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
