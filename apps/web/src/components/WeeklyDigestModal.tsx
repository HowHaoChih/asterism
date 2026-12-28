import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CircleNotch,
  Copy,
  DownloadSimple,
  ShareNetwork,
  EnvelopeSimple,
  Sparkle,
  Star,
  X,
} from "@phosphor-icons/react";
import {
  buildNewsletterDigest,
  buildWeeklyBriefDeterministic,
  renderWeeklyBriefMarkdown,
  synthesizeWeeklyBriefWithLlm,
  type AsterismState,
  type LlmPort,
  type SupportedLocale,
  type WeeklyBriefInput,
  type WeeklyBriefReport,
  type WeeklyBriefSectionItem,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { createTranslator, type MessageKey } from "../i18n";
import { canShareOnMobile, shareOrCopyText } from "../lib/mobileShare";
import { downloadTextFile } from "../lib/download";
import { formatStars, languageColor } from "../lib/format";
import { lazyView } from "../lib/lazyView";
import { ghostExit } from "../lib/motion";
import { cleanRepoDescription } from "../lib/repoText";
import { EditorialText } from "./EditorialText";
import { AppErrorBoundary } from "./AppErrorBoundary";
import type { NewsletterStudioDialogProps, NewsletterStudioEntry } from "./NewsletterStudioDialog";
import { AvatarStack, UserAvatar } from "./UserAvatar";

const NewsletterStudioDialog = lazyView(() =>
  import("./NewsletterStudioDialog").then((m) => m.NewsletterStudioDialog),
);

const NEWSLETTER_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "匯出電子報",
  "zh-CN": "导出电子报",
  en: "Newsletter",
  ja: "ニュースレター",
  ko: "뉴스레터",
};

/** The part of the store state the brief is compiled from. */
export type WeeklyDigestState = Pick<
  AsterismState,
  "config" | "events" | "repos" | "decisions" | "userOrgs" | "repoUsageStatus" | "releaseRadar"
>;

export interface WeeklyDigestModalProps {
  locale: SupportedLocale;
  state: WeeklyDigestState;
  /** Enables the AI edit. Without a configured client the brief stays local. */
  llm?: LlmPort | null;
  onClose: () => void;
  /** Shows a known repo in the app. Unknown repos, or all without it, link to GitHub. */
  onOpenRepo?: (repoFullName: string) => void;
  /**
   * End of the seven days; defaults to the moment the brief is opened. In demo mode the brief
   * covers the last seven whole UTC days before it.
   */
  now?: Date;
}

/**
 * The newest demo star is alone in its day, and seven days counted back from it cut the first day
 * of the week in half, along with the consensus reached that morning. Whole days keep it.
 */
function startOfUtcDay(date: Date): Date {
  const day = new Date(date);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

/** An AI edit, tied to the local report it was made from so it never outlives those facts. */
interface Polish {
  base: WeeklyBriefReport;
  status: "busy" | "done" | "failed";
  report?: WeeklyBriefReport;
}

const IMPACT_KEYS: Record<string, MessageKey> = {
  major: "digest.impact.major",
  minor: "digest.impact.minor",
  patch: "digest.impact.patch",
  prerelease: "digest.impact.prerelease",
  initial: "digest.impact.initial",
};

const ICON_BUTTON_CLASS =
  "btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10";

const LINK_CLASS =
  "min-w-0 cursor-pointer break-words border-0 bg-transparent p-0 text-left text-[var(--ink)] no-underline hover:underline";

/** Names up to this length fit on one line of the narrowest screen, even in the headline. */
const NOWRAP_NAME_LENGTH = 20;

/** A repository name that is never split at its hyphens, only where a line is too short for it. */
function UnbrokenName({ children }: { children: string }) {
  return (
    <span
      data-unbroken-name
      className={
        children.length <= NOWRAP_NAME_LENGTH
          ? "whitespace-nowrap"
          : "inline-block max-w-full [overflow-wrap:anywhere]"
      }
    >
      {children}
    </span>
  );
}

/** Repository names inside a sentence: "owner/name" may only break after its slash. */
function withUnbrokenNames(text: string, fullNames: readonly string[]): ReactNode {
  const names = [...new Set(fullNames.flatMap((full) => [full, full.split("/")[1] ?? ""]))]
    .filter((name) => /[-/]/.test(name))
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (names.length === 0) return text;
  const pattern = new RegExp(`(?<![\\w./-])(${names.join("|")})(?![\\w/-])`, "gi");
  return text
    .split(pattern)
    .map((part, i) => {
      if (i % 2 === 0) return part;
      const slash = part.indexOf("/") + 1;
      return (
        <Fragment key={i}>
          {slash > 0 && <UnbrokenName>{part.slice(0, slash)}</UnbrokenName>}
          <wbr />
          <UnbrokenName>{part.slice(slash)}</UnbrokenName>
        </Fragment>
      );
    });
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9">
      <h3 className="heading-section m-0 border-0 border-b border-solid border-[var(--divider)] pb-2">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return (
    <ul className="m-0 list-none divide-x-0 divide-y divide-solid divide-[var(--divider)] p-0">
      {children}
    </ul>
  );
}

/** "This week in your constellation": the locally compiled weekly brief, laid out to be read. */
export function WeeklyDigestModal({
  locale,
  state,
  llm,
  onClose,
  onOpenRepo,
  now,
}: WeeklyDigestModalProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const { config, events, repos, decisions, userOrgs, repoUsageStatus, releaseRadar } = state;
  const [openedAt] = useState(() => now ?? new Date());
  const isDemo = config.mode === "demo";
  const end = useMemo(() => (isDemo ? startOfUtcDay(openedAt) : openedAt), [isDemo, openedAt]);

  const input = useMemo<WeeklyBriefInput>(
    () => ({
      events,
      repos,
      decisions,
      tastemakers: config.tastemakers,
      me: config.me,
      gems: config.gems,
      userOrgs,
      repoUsageStatus,
      releases: releaseRadar?.items,
      locale,
      now: end,
    }),
    [
      events,
      repos,
      decisions,
      config.tastemakers,
      config.me,
      config.gems,
      userOrgs,
      repoUsageStatus,
      releaseRadar,
      locale,
      end,
    ],
  );
  const local = useMemo(() => buildWeeklyBriefDeterministic(input), [input]);

  const [polish, setPolish] = useState<Polish | null>(null);
  const [wantsAi, setWantsAi] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  const current = polish?.base === local ? polish : null;
  const busy = current?.status === "busy";
  const report = (wantsAi && current?.report) || local;
  const isEdited = report.mode === "llm";
  // With nothing to tell, core never asks the model.
  const canPolish =
    Boolean(llm) &&
    llm?.enabled !== false &&
    (local.stats.totalSignals > 0 || local.notableReleases.length > 0);

  const togglePolish = async () => {
    if (busy) return;
    if (current?.report) {
      setWantsAi((prev) => !prev);
      return;
    }
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setWantsAi(true);
    setPolish({ base: local, status: "busy" });
    // Never rejects: core answers with the local version when the edit is unusable.
    const edited = await synthesizeWeeklyBriefWithLlm(input, llm, { signal: controller.signal });
    if (controller.signal.aborted) return;
    setPolish(
      edited.mode === "llm"
        ? { base: local, status: "done", report: edited }
        : { base: local, status: "failed" },
    );
  };

  const [publishing, setPublishing] = useState(false);
  /** The picks of the week with public facts only; private notes stay out. */
  const picks = useMemo<NewsletterStudioEntry[]>(
    () =>
      [...report.topConsensus, ...report.hiddenGems].map((item) => ({
        fullName: item.fullName,
        description: cleanRepoDescription(item.description),
        language: item.language,
        stars: item.stars,
        curators: item.starredBy,
        // The reason is counted, not written by a model, so it is no "AI highlight".
        highlights: [item.reason],
        topics: repos[item.fullName]?.topics,
      })),
    [report, repos],
  );
  const buildDigest = useCallback<NonNullable<NewsletterStudioDialogProps["onBuildDigest"]>>(
    (options) => buildNewsletterDigest(picks, options),
    [picks],
  );

  const [copyState, setCopyState] = useState<"ok" | "failed" | "shared" | null>(null);
  useEffect(() => {
    if (!copyState) return;
    const timer = window.setTimeout(() => setCopyState(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copyMarkdown = async () => {
    try {
      const result = await shareOrCopyText(renderWeeklyBriefMarkdown(report));
      if (result !== "cancelled") setCopyState(result === "shared" ? "shared" : "ok");
    } catch {
      setCopyState("failed");
    }
  };
  const downloadMarkdown = () =>
    downloadTextFile({
      filename: `asterism-weekly-${report.periodEnd.slice(0, 10)}.md`,
      content: renderWeeklyBriefMarkdown(report),
      mimeType: "text/markdown;charset=utf-8",
    });

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const playExit = () => {
    ghostExit(backdropRef.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
    ghostExit(panelRef.current, [
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translateY(6px) scale(0.985)" },
    ]);
  };
  const close = () => {
    playExit();
    onClose();
  };
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: close });

  const number = new Intl.NumberFormat(locale);
  const signed = new Intl.NumberFormat(locale, { signDisplay: "exceptZero" });
  // UTC, like the dates in the exported Markdown and its file name.
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const period = [report.periodStart, report.periodEnd]
    .map((iso) => day.format(new Date(iso)))
    .join(" – ");

  const people = new Map(config.tastemakers.map((person) => [person.login.toLowerCase(), person]));
  const nativeShare = canShareOnMobile();
  const copyLabel = tr(copyState === "shared" ? "mobile.share.done" :
    copyState === "ok" ? "digest.copied" : copyState === "failed" ? "digest.copyFailed" :
      nativeShare ? "mobile.share.markdown" : "digest.copy");
  const CopyIcon = copyState === "ok" || copyState === "shared" ? Check : nativeShare ? ShareNetwork : Copy;
  const modeKey: MessageKey = busy
    ? "digest.mode.busy"
    : current?.status === "failed"
      ? "digest.mode.failed"
      : isEdited
        ? "digest.mode.ai"
        : "digest.mode.local";

  const repoLink = (fullName: string, className = "", url = `https://github.com/${fullName}`) => {
    const [owner, name] = fullName.split("/", 2);
    const text = (
      <>
        <span className="font-normal text-[var(--ink-muted)]">{owner}/</span>
        <UnbrokenName>{name}</UnbrokenName>
      </>
    );
    if (!onOpenRepo || !Object.hasOwn(repos, fullName)) {
      return (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className={`${LINK_CLASS} ${className}`}
        >
          {text}
        </a>
      );
    }
    return (
      <button
        type="button"
        title={tr("digest.openRepo", { repo: fullName })}
        onClick={() => {
          playExit();
          onOpenRepo(fullName);
        }}
        className={`${LINK_CLASS} ${className}`}
      >
        {text}
      </button>
    );
  };

  const items = (list: readonly WeeklyBriefSectionItem[]) => (
    <Rows>
      {list.map((item) => (
        <li key={item.fullName} className="py-3.5">
          <div className="flex items-baseline justify-between gap-4">
            {repoLink(item.fullName, "text-[14.5px] font-semibold leading-[1.4]", item.url)}
            <span className="tabular inline-flex shrink-0 items-center gap-1 text-[12px] text-[var(--ink-muted)]">
              <Star size={12} weight="regular" aria-hidden="true" />
              {formatStars(item.stars)}
              {Boolean(item.starsDelta) && (
                <span title={tr("digest.starsDelta", { delta: signed.format(item.starsDelta!) })}>
                  ({signed.format(item.starsDelta!)})
                </span>
              )}
            </span>
          </div>
          {cleanRepoDescription(item.description) && (
            <p className="m-0 mt-1 line-clamp-2 break-words text-[13.5px] leading-[1.65] text-[var(--ink-secondary)]">
              <EditorialText>{cleanRepoDescription(item.description)}</EditorialText>
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-muted)]">
            {item.starredBy.length > 0 && (
              <AvatarStack
                size={18}
                items={item.starredBy.map((login) => ({
                  login,
                  avatarUrl: people.get(login.toLowerCase())?.avatarUrl,
                }))}
              />
            )}
            <span>{item.reason}</span>
            {item.language && (
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                  style={{ background: languageColor(item.language) }}
                />
                {item.language}
              </span>
            )}
          </div>
        </li>
      ))}
    </Rows>
  );

  const namedRepos = [
    ...report.topConsensus,
    ...report.hiddenGems,
    ...report.notableReleases,
    ...report.dormantRevisit,
  ].map((item) => item.fullName);

  const stats: Array<[MessageKey, number]> = [
    ["digest.stat.signals", report.stats.totalSignals],
    ["digest.stat.curators", report.stats.activeCurators],
    ["digest.stat.kept", report.stats.keptCount],
  ];

  return createPortal(
    <div className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div
        ref={backdropRef}
        data-testid="weekly-digest-backdrop"
        className="drawer-backdrop fixed inset-0"
        onClick={close}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={tr("digest.title")}
        data-testid="weekly-digest"
        data-mode={report.mode}
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[720px] flex-col overflow-hidden [--avatar-cut:var(--surface-elevated)]"
      >
        <div className="flex h-12 shrink-0 items-center gap-1 border-0 border-b border-solid border-[var(--divider)] pl-5 pr-3 sm:pl-10">
          <span className="mr-auto min-w-0 truncate text-[12.5px] font-medium text-[var(--ink-muted)]">
            {tr("digest.title")}
          </span>
          {canPolish && (
            <button
              type="button"
              aria-pressed={wantsAi && Boolean(current?.report)}
              aria-disabled={busy}
              aria-label={tr("digest.polish")}
              title={tr("digest.polishHint")}
              onClick={() => void togglePolish()}
              className="btn-ghost h-7 shrink-0 aria-pressed:bg-[var(--surface-active)] aria-pressed:text-[var(--ink)] [@media(hover:none)]:h-10"
              style={{ padding: "0 8px", fontSize: 12.5 }}
            >
              {busy ? (
                <CircleNotch size={15} aria-hidden="true" className="motion-safe:animate-spin" />
              ) : (
                <Sparkle
                  size={15}
                  weight={isEdited ? "fill" : "regular"}
                  aria-hidden="true"
                />
              )}
              <span className="hidden sm:inline">{tr("digest.polish")}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="open-newsletter-studio"
            aria-haspopup="dialog"
            aria-label={NEWSLETTER_LABEL[locale]}
            title={NEWSLETTER_LABEL[locale]}
            onClick={() => setPublishing(true)}
            className="btn-ghost h-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:min-w-10"
            style={{ padding: "0 8px", fontSize: 12.5 }}
          >
            <EnvelopeSimple size={15} aria-hidden="true" />
            <span className="hidden sm:inline">{NEWSLETTER_LABEL[locale]}</span>
          </button>
          <button
            type="button"
            onClick={() => void copyMarkdown()}
            className={ICON_BUTTON_CLASS}
            style={{ padding: 0 }}
            aria-label={copyLabel}
            title={copyLabel}
          >
            <CopyIcon size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={downloadMarkdown}
            className={ICON_BUTTON_CLASS}
            style={{ padding: 0 }}
            aria-label={tr("digest.download")}
            title={tr("digest.download")}
          >
            <DownloadSimple size={15} />
          </button>
          <button
            type="button"
            onClick={close}
            className={ICON_BUTTON_CLASS}
            style={{ padding: 0 }}
            aria-label={tr("app.close")}
            title={tr("app.close")}
          >
            <X size={15} />
          </button>
          <span className="sr-only" role="status">
            {copyState ? copyLabel : ""}
          </span>
        </div>

        <article
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 focus-visible:-outline-offset-2 pb-10 pt-8 sm:px-10"
        >
          <p className="tabular m-0 text-[12.5px] font-medium text-[var(--ink-muted)]">{period}</p>
          <div
            aria-busy={busy}
            className="transition-opacity duration-150"
            style={{ opacity: busy ? 0.6 : 1 }}
          >
            <h2
              data-testid="digest-headline"
              className="m-0 mt-2.5 text-balance break-words text-[24px] font-semibold leading-[1.28] tracking-[-0.022em] text-[var(--ink)] sm:text-[28px]"
            >
              <EditorialText renderText={(text) => withUnbrokenNames(text, namedRepos)}>
                {report.headline}
              </EditorialText>
            </h2>
            <p
              data-testid="digest-summary"
              className="m-0 mt-3.5 max-w-[62ch] break-words text-[15.5px] leading-[1.8] text-[var(--ink-secondary)]"
            >
              <EditorialText>{report.executiveSummary}</EditorialText>
            </p>
          </div>
          <p
            role="status"
            data-testid="digest-mode"
            className="m-0 mt-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
          >
            {tr(modeKey)}
          </p>

          <dl className="m-0 mt-6 grid grid-cols-3 border-0 border-y border-solid border-[var(--divider)] py-3.5">
            {stats.map(([key, value]) => (
              <div key={key} className="flex min-w-0 flex-col-reverse justify-end gap-0.5 pr-3">
                <dt className="text-[12px] leading-[1.4] text-[var(--ink-muted)]">{tr(key)}</dt>
                <dd className="tabular m-0 text-[20px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--ink)]">
                  {number.format(value)}
                </dd>
              </div>
            ))}
          </dl>

          {report.topConsensus.length > 0 && (
            <Section title={tr("digest.section.consensus")}>{items(report.topConsensus)}</Section>
          )}
          {report.hiddenGems.length > 0 && (
            <Section title={tr("digest.section.gems")}>{items(report.hiddenGems)}</Section>
          )}

          {report.topicShifts.length > 0 && (
            <Section title={tr("digest.section.topics")}>
              <Rows>
                {report.topicShifts.map((shift) => (
                  <li key={shift.topic} className="py-3">
                    <div className="flex items-baseline gap-2.5">
                      <span className="min-w-0 break-words text-[14px] font-semibold">
                        {shift.topic}
                      </span>
                      <span
                        className="text-starlight tabular shrink-0 text-[12.5px] font-semibold"
                        title={tr("digest.topicDelta", { count: number.format(shift.delta) })}
                      >
                        {signed.format(shift.delta)}
                      </span>
                      <span className="tabular ml-auto shrink-0 text-[12px] text-[var(--ink-muted)]">
                        {tr("digest.topicCounts", {
                          prev: number.format(shift.prevWeekCount),
                          current: number.format(shift.thisWeekCount),
                        })}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
                      {shift.sampleRepos.map((name) => (
                        <span key={name} className="inline-flex min-w-0 max-w-full">
                          {repoLink(name)}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </Rows>
            </Section>
          )}

          {report.topCurators.length > 0 && (
            // Sorted by hits: when the first has none, nobody earned the "sharpest" title.
            <Section
              title={tr(
                report.topCurators[0].consensusHits > 0
                  ? "digest.section.curators"
                  : "digest.stat.curators",
              )}
            >
              <Rows>
                {report.topCurators.map((curator) => (
                  <li key={curator.login} className="flex items-start gap-3 py-3">
                    <UserAvatar login={curator.login} avatarUrl={curator.avatarUrl} size={24} />
                    <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-[12.5px] leading-[24px]">
                      <a
                        href={`https://github.com/${encodeURIComponent(curator.login)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${LINK_CLASS} text-[13.5px] font-semibold`}
                      >
                        {curator.displayName ?? `@${curator.login}`}
                      </a>
                      <span className="tabular text-[12px] text-[var(--ink-muted)]">
                        {tr("digest.curatorStats", {
                          signals: number.format(curator.signalCount),
                          hits: number.format(curator.consensusHits),
                        })}
                      </span>
                      {curator.standoutRepo && (
                        <span className="flex w-full leading-[1.5]">
                          {repoLink(curator.standoutRepo)}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </Rows>
            </Section>
          )}

          {report.notableReleases.length > 0 && (
            <Section title={tr("digest.section.releases")}>
              <Rows>
                {report.notableReleases.map((release) => (
                  <li key={release.fullName} className="py-3">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      {repoLink(release.fullName, "text-[14px] font-semibold")}
                      <a
                        href={release.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${LINK_CLASS} font-mono-code text-[12.5px]`}
                      >
                        {release.tagName}
                      </a>
                      <span className="badge-subtle ml-auto">
                        {Object.hasOwn(IMPACT_KEYS, release.impact)
                          ? tr(IMPACT_KEYS[release.impact])
                          : release.impact}
                      </span>
                    </div>
                    {release.excerpt && (
                      <p className="m-0 mt-1 line-clamp-2 break-words text-[13px] leading-[1.65] text-[var(--ink-secondary)]">
                        <EditorialText>{release.excerpt}</EditorialText>
                      </p>
                    )}
                  </li>
                ))}
              </Rows>
            </Section>
          )}

          {report.dormantRevisit.length > 0 && (
            <Section title={tr("digest.section.dormant")}>{items(report.dormantRevisit)}</Section>
          )}
        </article>
      </div>
      {publishing && (
        <AppErrorBoundary locale={locale} onClose={() => setPublishing(false)}>
          <Suspense fallback={null}>
            <NewsletterStudioDialog
              open
              locale={locale}
              entries={picks}
              dateRangeLabel={period}
              curatorHandle={isDemo ? undefined : config.me || undefined}
              onBuildDigest={buildDigest}
              onClose={() => setPublishing(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
    </div>,
    document.body,
  );
}
