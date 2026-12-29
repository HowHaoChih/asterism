import { memo, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  ArrowUpRight,
  BookmarkSimple,
  BookOpenText,
  Check,
  Question,
  Star,
  X,
} from "@phosphor-icons/react";
import type { DecisionKind, SupportedLocale } from "@asterism/core";
import { EditorialText } from "../../components/EditorialText";
import { CuratorPreviewTrigger } from "../../components/CuratorPreviewTrigger";
import { AvatarStack } from "../../components/UserAvatar";
import { t } from "../../i18n";
import { useSwipeTriage } from "../../hooks/useSwipeTriage";
import { formatRelativeTime, formatStars, languageColor } from "../../lib/format";
import type { CuratorPreviewLookup } from "../../lib/curatorPreview";
import type { StarSyncStatus } from "../../store/githubStarSync";
import { isBlankRepo } from "../../store/quickCapture";
import {
  formatMemoryBoostLabel,
  formatVelocityRate,
  rowTabIndex,
} from "./helpers";
import { explainSignal } from "./explainSignal";
import { StarSyncIndicator } from "./RepoMeta";
import { ResonanceTrack } from "./ResonanceTrack";
import type { UnifiedRow } from "./types";

interface RepoRowProps {
  locale: SupportedLocale;
  row: UnifiedRow;
  index: number;
  /** Total rows in the filtered list (may exceed mounted rows in a long list). */
  totalCount?: number;
  isSelected: boolean;
  /** Repo first appeared in the most recent sync. */
  isNew?: boolean;
  /** Set as a headline: larger type and a two-line summary. */
  isLead?: boolean;
  /** Most rows are new, so NEW is a dot instead of a badge. */
  quietNew?: boolean;
  /** Time domain of the resonance track. */
  days?: number;
  /** Trending: length of the rate bar, 0..1, and whether the rate is among the top three. */
  rateShare?: number;
  isHot?: boolean;
  /** Real pointer movement over the row (never fired by scrolling under a still cursor). */
  onPointerMove: (index: number, x: number, y: number) => void;
  registerRow: (index: number, el: HTMLLIElement | null) => void;
  onOpenDrawer: (
    repoFullName: string,
    starredBy: Array<{ login: string; starredAt: string }>,
  ) => void;
  /** `byPointer` is false when a key activated the button. */
  onDecide: (repo: string, kind: DecisionKind, byPointer: boolean) => void;
  /** Part of the batch selection. */
  isChecked?: boolean;
  onToggleChecked?: (repo: string) => void;
  /** Known avatar addresses by lower-case login. Must be referentially stable. */
  avatarUrls?: ReadonlyMap<string, string>;
  /** Both must be referentially stable. */
  getCuratorPreview?: CuratorPreviewLookup;
  onFilterByCurator?: (login: string) => void;
  /** GitHub star sync record; pass it for kept repos only. */
  starSync?: StarSyncStatus;
  onRetryStarSync?: (repo: string) => void;
  /** Phone card: the name, one summary and the reason, with both decisions in reach. */
  phone?: boolean;
  /** A finger is the main pointer: only what has room for it on the line of the actions reacts. */
  touch?: boolean;
}

/**
 * Shown on hover, focus and selection; always visible on touch. Showing them never moves
 * anything. `row-reveal` lets explore.css hide them again while the keyboard drives the list.
 */
const REVEAL_CLASS =
  "row-reveal opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 group-data-[selected=true]:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100";
const ICON_ACTION_STYLE = { padding: 0, width: 26 } as const;
const ACTION_STYLE = { padding: "0 7px", fontSize: 12.5, gap: 4 } as const;

/**
 * Fixed-size slot: the selected row swaps the icon for its keycap without moving anything.
 * The letter is drawn by CSS: as text it would join the visible label of the button ("XSkip"),
 * which no longer matches its name (WCAG 2.5.3); `aria-hidden` does not change what is visible.
 */
function ActionGlyph({ showKey, keycap, icon }: { showKey: boolean; keycap: string; icon: ReactNode }) {
  return (
    <span aria-hidden="true" className="inline-flex h-[18px] w-[18px] items-center justify-center">
      {showKey ? (
        <kbd
          aria-hidden="true"
          data-key={keycap}
          className="kbd-key before:content-[attr(data-key)]"
          style={{ padding: "2px 5px" }}
        />
      ) : (
        icon
      )}
    </span>
  );
}

/** The single strongest reason a For You row was recommended. */
function strongestReason(locale: SupportedLocale, row: UnifiedRow): string {
  if (row.because && row.because.length > 0) {
    const separator = locale === "en" || locale === "ko" ? ", " : "、";
    return t(locale, "explore.sharedBecause", { repos: row.because.slice(0, 2).join(separator) });
  }
  if (row.matchedTopics && row.matchedTopics.length > 0) {
    return t(locale, "explore.why.topics", {
      topics: row.matchedTopics.slice(0, 2).map((topic) => `#${topic}`).join(" "),
    });
  }
  return row.memoryBoost ? formatMemoryBoostLabel(locale, row.memoryBoost) : "";
}

/** The one reason a phone card has room for. */
function cardReason(locale: SupportedLocale, row: UnifiedRow): string {
  if (row.kind === "consensus") {
    return t(locale, "explore.consensusCount", { count: row.starredBy.length });
  }
  if (row.kind === "gems" && row.starredBy[0]) return `@${row.starredBy[0].login}`;
  if (row.kind === "trending" && row.starsPerDay !== undefined) {
    return t(locale, "explore.trending.velocity", { rate: formatVelocityRate(row.starsPerDay) });
  }
  return (
    (row.kind === "for_you" && strongestReason(locale, row)) || explainSignal(locale, row)[0] || ""
  );
}

function RepoRowImpl({
  locale,
  row,
  index,
  totalCount,
  isSelected,
  isNew = false,
  isLead = false,
  quietNew = false,
  days = 90,
  rateShare = 0,
  isHot = false,
  onPointerMove,
  registerRow,
  onOpenDrawer,
  onDecide,
  isChecked = false,
  onToggleChecked,
  avatarUrls,
  getCuratorPreview,
  onFilterByCurator,
  starSync,
  onRetryStarSync,
  phone = false,
  touch = false,
}: RepoRowProps) {
  /** A finger went down on an action that waits for the mouse: the tap shows it and does no more. */
  const unseenRef = useRef(false);
  const swipe = useSwipeTriage((kind) => onDecide(row.repoFullName, kind, false));
  const swipeKind = swipe.offset === 0 ? undefined : swipe.offset > 0 ? "keep" : "skip";
  const [showWhy, setShowWhy] = useState(false);
  const whyId = useId();
  const [owner, name] = row.repoFullName.split("/", 2);
  const grew = row.starsWhenSeen !== undefined && row.repo.stars > row.starsWhenSeen + 10;
  const starrers = row.starredBy.map(({ login }) => ({
    login,
    avatarUrl: avatarUrls?.get(login.toLowerCase()),
  }));
  const handleTitle = row.starredBy.map((s) => `@${s.login}`).join(", ");
  const latestStarredAt = row.starredBy.reduce(
    (latest, s) => (s.starredAt > latest ? s.starredAt : latest),
    "",
  );
  const reason = row.kind === "for_you" ? strongestReason(locale, row) : "";
  const consensusCount = row.kind === "consensus" ? row.starredBy.length : 0;
  const repoLabel = (label: string) => `${label}: ${row.repoFullName}`;
  const tabIndex = rowTabIndex(isSelected);
  const curatorCard = {
    locale,
    people: starrers,
    getPreview: getCuratorPreview,
    onFilterByCurator,
  };
  const briefLabel = row.hasBrief ? t(locale, "explore.viewBrief") : t(locale, "explore.deepBrief");

  const whyLabel = t(locale, "explore.why.button");

  // Growth comes straight from the data (never estimated). Without one, the column shows when
  // the stars came in. For You rows only know the newest date, so they get a single dot.
  const trackStars =
    row.kind === "for_you" ? row.starredBy.slice(0, 1) : row.starredBy;
  let growth: ReactNode = null;
  let amberGrowth = false;
  if (row.kind === "trending" && row.starsPerDay !== undefined) {
    const rate = formatVelocityRate(row.starsPerDay);
    amberGrowth = isHot;
    growth = (
      <span
        data-testid="row-growth"
        data-hot={isHot ? "true" : "false"}
        className="relative block w-full min-w-0 font-medium"
        style={{ color: isHot ? "var(--starlight-ink)" : "var(--ink-secondary)" }}
        title={
          row.ageDays !== undefined
            ? t(locale, "explore.trending.velocityTitle", { days: row.ageDays, rate })
            : undefined
        }
      >
        {t(locale, "explore.trending.velocity", { rate })}
        <span
          aria-hidden="true"
          className="absolute right-0 h-[2px] rounded-full"
          style={{
            // Out of the text flow, so the rate shares its line with the star count.
            bottom: -5,
            width: `${Math.round(rateShare * 100)}%`,
            background: isHot ? "var(--starlight)" : "var(--ink-secondary)",
          }}
        />
      </span>
    );
  } else if (grew) {
    amberGrowth = true;
    growth = (
      <span
        data-testid="row-growth"
        className="badge-starlight"
        title={t(locale, "explore.growthTooltip", {
          before: row.starsWhenSeen!,
          after: row.repo.stars,
        })}
      >
        +{formatStars(row.repo.stars - row.starsWhenSeen!)}
      </span>
    );
  } else if (trackStars.length > 0) {
    growth = (
      <span className="hidden min-[640px]:block">
        <ResonanceTrack locale={locale} stars={trackStars} days={days} />
      </span>
    );
  }

  const newTitle = t(locale, "explore.newBadgeTitle");
  const newDot = (size: number) => (
    <span
      aria-hidden="true"
      className="shrink-0 rounded-full"
      style={{ width: size, height: size, background: "var(--starlight)" }}
    />
  );
  let newBadge: ReactNode = null;
  if (isNew && quietNew) {
    newBadge = (
      <span
        data-testid="new-badge"
        role="img"
        aria-label={newTitle}
        title={newTitle}
        className="inline-flex shrink-0 items-center"
      >
        {newDot(5)}
      </span>
    );
  } else if (isNew && (amberGrowth || consensusCount >= 3)) {
    // Next to an amber metric or consensus badge, NEW steps down to a dot and plain text.
    newBadge = (
      <span
        data-testid="new-badge"
        className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-[550]"
        style={{ color: "var(--ink-secondary)" }}
        title={newTitle}
      >
        {newDot(6)}
        {t(locale, "explore.newBadgeLabel")}
      </span>
    );
  } else if (isNew) {
    newBadge = (
      <span data-testid="new-badge" className="badge-starlight" title={newTitle}>
        {t(locale, "explore.newBadgeLabel")}
      </span>
    );
  }

  const githubLink = !phone && (
    <a
      href={row.repo.htmlUrl}
      target="_blank"
      rel="noopener noreferrer"
      tabIndex={tabIndex}
      className={
        touch
          ? "btn-ghost"
          : `inline-flex shrink-0 items-center text-[var(--ink-muted)] hover:text-[var(--ink)] ${REVEAL_CLASS}`
      }
      style={touch ? ICON_ACTION_STYLE : undefined}
      title={t(locale, "explore.openGithubTitle")}
      aria-label={t(locale, "explore.openRepoAria", {
        repo: row.repoFullName,
      })}
    >
      <ArrowUpRight size={touch ? 15 : 13} weight="regular" />
    </a>
  );
  const people = (
    <AvatarStack
      items={starrers}
      size={18}
      tooltip={!getCuratorPreview}
      className="[--avatar-cut:var(--surface-canvas)]"
    />
  );
  const consensusBadge = (
    <span
      className={consensusCount >= 3 ? "badge-starlight" : "badge-subtle"}
      title={getCuratorPreview && !touch ? undefined : handleTitle}
    >
      {t(locale, "explore.consensusCount", {
        count: consensusCount,
      })}
    </span>
  );

  return (
    <li
      {...swipe.handlers}
      onPointerDownCapture={(ev) => {
        // Before the tap counts as hovering, so this is what the finger aimed at.
        const waiting = ev.pointerType === "mouse" ? null : (ev.target as Element).closest(".row-reveal");
        unseenRef.current = waiting !== null && getComputedStyle(waiting).opacity === "0";
      }}
      onClickCapture={(ev) => {
        // A click by the keyboard has no pointer behind it (detail 0).
        if (unseenRef.current && ev.detail > 0) {
          ev.preventDefault();
          ev.stopPropagation();
        }
        unseenRef.current = false;
      }}
      ref={(el) => registerRow(index, el)}
      onMouseMove={(ev) => onPointerMove(index, ev.clientX, ev.clientY)}
      aria-current={isSelected ? "true" : undefined}
      aria-setsize={totalCount}
      aria-posinset={index + 1}
      data-testid="repo-row"
      data-repo={row.repoFullName}
      data-selected={isSelected ? "true" : "false"}
      data-lead={isLead ? "true" : undefined}
      data-swipe={swipeKind}
      data-swipe-ready={swipe.ready || undefined}
      className={`explore-swipe-row group relative -mx-5 rounded-[var(--radius-md)] sm:-mx-6 after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-[var(--divider)] last:after:hidden sm:after:inset-x-6 ${
        isSelected ? "row-selected" : "row-interactive"
      }`}
      style={{
        scrollMarginTop: "calc(var(--explore-sticky-height, 140px) + 8px)",
        scrollMarginBottom: "calc(var(--batch-bar-offset, 0px) + 24px)",
      }}
    >
      {swipeKind && (
        <div className="explore-swipe-hint" aria-hidden="true">
          {swipeKind === "keep" ? <BookmarkSimple size={18} /> : <X size={18} />}
          {t(locale, swipeKind === "keep" ? "mobile.swipe.keep" : "mobile.swipe.skip")}
        </div>
      )}
      <div
        className={`explore-swipe-content px-5 sm:px-6 ${isLead ? "py-[18px]" : "py-3"}`}
        style={swipeKind ? { "--swipe-offset": `${swipe.offset}px` } as CSSProperties : undefined}
      >
        {onToggleChecked && (
          // A button, not <input>: inputs count as text entry and would mute list shortcuts.
          <button
            type="button"
            role="checkbox"
            aria-checked={isChecked}
            aria-label={t(locale, "explore.batch.selectRow", { repo: row.repoFullName })}
            aria-keyshortcuts="V"
            data-testid="row-checkbox"
            onClick={() => onToggleChecked(row.repoFullName)}
            tabIndex={tabIndex}
            className={`absolute -left-[3px] ${isLead ? "top-9" : "top-[11px]"} z-[1] inline-flex h-6 w-6 cursor-pointer items-center justify-center border-0 bg-transparent p-0 sm:left-0 ${
              isChecked ? "" : `group-data-[batch=true]/list:opacity-100 ${REVEAL_CLASS}`
            }`}
          >
            <span
              aria-hidden="true"
              className="inline-flex h-[14px] w-[14px] items-center justify-center rounded-[4px] border"
              style={{
                borderColor: isChecked ? "var(--accent)" : "var(--ink-faint)",
                background: isChecked ? "var(--accent)" : "transparent",
                color: "var(--accent-ink)",
              }}
            >
              {isChecked && <Check size={10} weight="bold" />}
            </span>
          </button>
        )}

        {/* Line 1: what it is, plus metrics in fixed columns that align down the list */}
        {isLead && (
          <p
            className="m-0 flex h-[calc(18px*var(--font-scale,1))] min-w-0 items-center gap-1.5 text-[12px] whitespace-nowrap"
            style={{ color: "var(--ink-muted)" }}
          >
            <span className="shrink-0">{owner}</span>
            {reason && !phone && (
              <>
                <span aria-hidden="true">·</span>
                <span className="min-w-0 truncate" title={reason}>
                  {reason}
                </span>
              </>
            )}
          </p>
        )}
        <div className={`flex items-center gap-4 ${isLead ? "h-[calc(24px*var(--font-scale,1))]" : "h-[calc(22px*var(--font-scale,1))]"}`}>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              data-row-open
              onClick={() => onOpenDrawer(row.repoFullName, row.starredBy)}
              tabIndex={tabIndex}
              title={row.repoFullName}
              aria-label={isLead ? row.repoFullName : undefined}
              className={`explore-row-name min-w-0 cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-left hover:underline ${
                phone && !isLead ? "explore-card-name" : ""
              } ${
                isLead
                  ? "text-[19px] font-semibold leading-6 tracking-[-0.024em]"
                  : "font-mono-code text-[14px] tracking-[-0.01em]"
              }`}
              style={{ color: "var(--ink)" }}
            >
              {/* The text is cut here and not by the button, whose target reaches past its box */}
              <span className={phone && !isLead ? "contents" : "block truncate"}>
                {isLead ? (
                  name
                ) : (
                  <>
                    <span className="font-normal" style={{ color: "var(--ink-muted)" }}>
                      {owner}/
                    </span>
                    <span className="font-semibold">{name}</span>
                  </>
                )}
              </span>
            </button>

            {newBadge}

            {!phone &&
              consensusCount >= 2 &&
              (touch ? (
                consensusBadge
              ) : (
                // For the pointer only: the pictures below open the same card from the keyboard.
                <CuratorPreviewTrigger {...curatorCard} tabIndex={-1}>
                  {consensusBadge}
                </CuratorPreviewTrigger>
              ))}

            {row.repo.archived && (
              <span className="badge-subtle">
                <span
                  aria-hidden="true"
                  className="status-dot"
                  style={{ background: "var(--status-danger)" }}
                />
                {t(locale, "explore.archived")}
              </span>
            )}

            <StarSyncIndicator
              locale={locale}
              repo={row.repoFullName}
              status={starSync}
              onRetry={onRetryStarSync}
              tabIndex={tabIndex}
            />

            {!phone && !isLead && reason && (
              <span
                className="min-w-0 truncate text-[12px] max-sm:hidden"
                style={{ color: "var(--ink-muted)" }}
                title={reason}
              >
                {reason}
              </span>
            )}

            {!touch && githubLink}
          </div>

          {!phone && <div
            data-testid="row-metrics"
            className="tabular grid shrink-0 grid-cols-[52px_auto] items-center gap-2 text-right text-[12px] min-[640px]:grid-cols-[64px_72px] min-[640px]:gap-3 min-[1025px]:grid-cols-[88px_64px_72px] min-[1680px]:grid-cols-[88px_64px_120px]"
            style={{ color: "var(--ink-secondary)" }}
          >
            <span
              className="hidden min-w-0 items-center gap-1.5 text-left min-[1025px]:flex"
              style={{ color: "var(--ink-muted)" }}
              title={row.repo.language || undefined}
            >
              {row.repo.language && (
                <>
                  <span
                    aria-hidden="true"
                    className="h-[7px] w-[7px] shrink-0 rounded-full"
                    style={{ background: languageColor(row.repo.language) }}
                  />
                  <span className="truncate">{row.repo.language}</span>
                </>
              )}
            </span>
            <span className="inline-flex items-center justify-end gap-1 font-medium">
              <Star size={13} weight="regular" style={{ color: "var(--ink-muted)" }} />
              {isBlankRepo(row.repo) ? "–" : formatStars(row.repo.stars)}
            </span>
            <span className="flex min-w-0 justify-end">{growth}</span>
          </div>}
        </div>

        {/* Line 2: why it is useful, who vouches for it, and what to do with it. Below 1024px the
            summary gets this line to itself, and the rest moves to a third one. */}
        <div
          className={`explore-row-body mt-1 flex gap-x-4 max-lg:flex-wrap ${
            isLead ? "items-end justify-between" : "items-center lg:h-[26px]"
          }`}
        >
          <p
            data-row-summary
            onClick={() => onOpenDrawer(row.repoFullName, row.starredBy)}
            className={`m-0 min-w-0 cursor-pointer break-words max-lg:w-full ${
              isLead
                ? "line-clamp-2 max-w-[62ch] text-pretty text-[15px] leading-[1.6]"
                : "line-clamp-1 flex-1 text-[13.5px] leading-[1.55] max-lg:flex-none"
            }`}
            style={{ color: isLead ? "var(--ink)" : "var(--ink-secondary)" }}
          >
            <EditorialText>
              {row.summary || row.repo.description || t(locale, "explore.noDescription")}
            </EditorialText>
          </p>

          {!phone && <div className="explore-row-actions flex h-[26px] shrink-0 items-center gap-3 max-lg:w-full max-lg:justify-between">
            <div className="relative -mr-[7px] flex shrink-0 items-center gap-0.5 max-lg:order-last">
              <div className="row-secondary-actions flex items-center gap-0.5">
                {touch && githubLink}
                <button
                  type="button"
                  onClick={() => setShowWhy((open) => !open)}
                  tabIndex={tabIndex}
                  aria-expanded={showWhy}
                  aria-controls={showWhy ? whyId : undefined}
                  aria-label={repoLabel(whyLabel)}
                  title={whyLabel}
                  className={`btn-ghost h-[26px] ${showWhy ? "" : REVEAL_CLASS}`}
                  style={ICON_ACTION_STYLE}
                >
                  <Question size={15} weight={showWhy ? "fill" : "regular"} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDrawer(row.repoFullName, row.starredBy)}
                  tabIndex={tabIndex}
                  aria-label={repoLabel(briefLabel)}
                  title={briefLabel}
                  className={`btn-ghost h-[26px] ${REVEAL_CLASS}`}
                  style={ICON_ACTION_STYLE}
                >
                  <BookOpenText size={15} weight={row.hasBrief ? "fill" : "regular"} />
                </button>
                <button
                  type="button"
                  onClick={(ev) => onDecide(row.repoFullName, "skip", ev.detail > 0)}
                  tabIndex={tabIndex}
                  className={`btn-ghost h-[26px] ${REVEAL_CLASS}`}
                  style={ACTION_STYLE}
                  title={t(locale, "explore.skipTitle")}
                  aria-label={repoLabel(t(locale, "explore.skip"))}
                  aria-keyshortcuts="X"
                >
                  <ActionGlyph
                    showKey={isSelected}
                    keycap="X"
                    icon={<X size={13} weight="regular" />}
                  />
                  {t(locale, "explore.skip")}
                </button>
              </div>
              <button
                type="button"
                onClick={(ev) => onDecide(row.repoFullName, "keep", ev.detail > 0)}
                tabIndex={tabIndex}
                className="btn-ghost h-[26px]"
                style={ACTION_STYLE}
                title={t(locale, "explore.keepTitle")}
                aria-label={repoLabel(t(locale, "explore.keep"))}
                aria-keyshortcuts="S"
              >
                <ActionGlyph
                  showKey={isSelected}
                  keycap="S"
                  icon={<BookmarkSimple size={13} weight="regular" />}
                />
                {t(locale, "explore.keep")}
              </button>
            </div>

            {/* A fixed column, so the actions line up down the list */}
            {starrers.length > 0 && (
              <div
                className="flex min-w-0 items-center gap-2 text-[12px] whitespace-nowrap lg:w-[132px] lg:justify-end min-[75rem]:w-[148px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {/* The stack names every login, in its title and to assistive tech */}
                <CuratorPreviewTrigger {...curatorCard} tabIndex={tabIndex}>
                  {touch ? (
                    <span className="inline-flex min-h-11 min-w-11 items-center">{people}</span>
                  ) : (
                    people
                  )}
                </CuratorPreviewTrigger>
                {latestStarredAt && (
                  <span className="tabular" title={latestStarredAt.slice(0, 10)}>
                    {formatRelativeTime(latestStarredAt, locale)}
                  </span>
                )}
              </div>
            )}
          </div>}
        </div>

        {phone && (
          <div className="explore-card-foot">
            <button
              type="button"
              data-testid="card-reason"
              onClick={() => setShowWhy((open) => !open)}
              tabIndex={tabIndex}
              aria-expanded={showWhy}
              aria-controls={showWhy ? whyId : undefined}
              className="btn-press explore-card-reason"
            >
              {starrers.length > 0 && (
                <span aria-hidden="true" className="inline-flex shrink-0">
                  <AvatarStack
                    items={starrers}
                    size={20}
                    tooltip={false}
                    className="[--avatar-cut:var(--surface-canvas)]"
                  />
                </span>
              )}
              <span className="truncate">{cardReason(locale, row)}</span>
              {latestStarredAt && (
                <span className="tabular shrink-0" style={{ color: "var(--ink-muted)" }}>
                  {formatRelativeTime(latestStarredAt, locale)}
                </span>
              )}
              <span className="sr-only">{repoLabel(whyLabel)}</span>
            </button>
            <button
              type="button"
              onClick={(ev) => onDecide(row.repoFullName, "skip", ev.detail > 0)}
              tabIndex={tabIndex}
              className="btn-ghost explore-card-action"
              aria-label={repoLabel(t(locale, "explore.skip"))}
              aria-keyshortcuts="X"
            >
              <X size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(ev) => onDecide(row.repoFullName, "keep", ev.detail > 0)}
              tabIndex={tabIndex}
              className="btn-ghost explore-card-action"
              aria-label={repoLabel(t(locale, "explore.keep"))}
              aria-keyshortcuts="S"
            >
              <BookmarkSimple size={20} aria-hidden="true" />
            </button>
          </div>
        )}

        {showWhy && (
          <dl
            id={whyId}
            data-testid="signal-breakdown"
            className="m-0 mb-1 mt-2 grid grid-cols-[88px_1fr] gap-x-3 gap-y-2 rounded-[var(--radius-sm)] p-3 text-[12px] leading-[1.6]"
            style={{ background: "var(--surface-subtle)", color: "var(--ink-secondary)" }}
          >
            <dt style={{ color: "var(--ink-muted)" }}>{t(locale, "explore.why.reasonLabel")}</dt>
            <dd className="m-0 min-w-0">
              {explainSignal(locale, row).map((line) => (
                <div key={line} className="break-words">
                  {line}
                </div>
              ))}
            </dd>
            {row.repo.topics.length > 0 && (
              <>
                <dt style={{ color: "var(--ink-muted)" }}>{t(locale, "explore.why.topicsLabel")}</dt>
                <dd className="font-mono-code m-0 min-w-0 break-words">
                  {row.repo.topics.map((topic) => `#${topic}`).join("  ")}
                </dd>
              </>
            )}
          </dl>
        )}
      </div>
    </li>
  );
}

/** Memoised so hover/selection changes only re-render the rows whose props actually change. */
export const RepoRow = memo(RepoRowImpl);
