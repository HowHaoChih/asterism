/**
 * Contribution Radar: open issues that welcome new contributors.
 *
 * The issues come from GitHub over the host's search, or from pasted JSON that never leaves the
 * device. The starred switch and the language work twice: they choose where a search looks and,
 * right away, what is shown of the issues that are here already.
 *
 * Everything a stranger wrote is cleaned in core and rendered as text. A link is only drawn for an
 * address that core accepted.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowSquareOut,
  CaretDown,
  Check,
  Copy,
  DownloadSimple,
  FileArrowUp,
  MagnifyingGlass,
  Star,
  X,
} from "@phosphor-icons/react";
import {
  buildContributionRadar,
  CONTRIBUTION_LABEL_FILTERS,
  CONTRIBUTION_RADAR_MAX_IMPORT_BYTES,
  CONTRIBUTION_RADAR_MAX_ISSUES,
  CONTRIBUTION_SUMMARY_FORMATS,
  getContributionRadarCopy,
  parseContributionIssues,
  renderContributionRadarSummary,
  type ContributionLabelFilter,
  type ContributionOpportunity,
  type ContributionRadarCopy,
  type ContributionRadarReport,
  type ContributionRepo,
  type ContributionSummaryFormat,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import type { ContributionScan, ContributionScope } from "../lib/contributionScan";
import { downloadTextFile } from "../lib/download";
import { compactAge } from "../lib/format";
import {
  CONTRIBUTION_RADAR_STRINGS,
  type ContributionBlock,
  type ContributionPeriod,
  type ContributionProblem,
  type ContributionRadarStrings,
} from "./contributionRadarStrings";

const PERIODS: ReadonlyArray<readonly [ContributionPeriod, number | null]> = [
  ["any", null],
  ["week", 7],
  ["month", 30],
  ["quarter", 90],
];
const PAGE = 30;
/** Core returns at most this many. */
const MAX_SHOWN = 200;
const TOUCH = "[@media(hover:none)]:min-h-11";
const FOCUS =
  "rounded-[var(--radius-xs)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
const LABEL = "text-[12.5px] font-medium text-[var(--ink-secondary)]";
const HINT = "m-0 text-[12px] leading-[1.55] text-[var(--ink-muted)]";
const PRESSED_STYLE = {
  background: "var(--surface-active)",
  color: "var(--ink)",
  boxShadow: "inset 0 0 0 1px var(--ink-secondary)",
} as const;

const COMMAND =
  'gh search issues --label "good first issue" --state open --limit 100 --json url,title,labels,commentsCount,createdAt,updatedAt,author,assignees,state';

const FILE: Record<ContributionSummaryFormat, { suffix: string; mimeType: string }> = {
  markdown: { suffix: ".md", mimeType: "text/markdown;charset=utf-8" },
  text: { suffix: ".txt", mimeType: "text/plain;charset=utf-8" },
};

/** Only a date can enter the name, so it never contains a path. */
export function contributionRadarFilename(format: ContributionSummaryFormat, asOf: string | null): string {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(asOf ?? "")?.[0];
  return `asterism-contribution-radar${date ? `-${date}` : ""}${FILE[format].suffix}`;
}

/** Made-up issues in GitHub's own demonstration project, dated relative to today. */
export function contributionRadarExample(now: number): string {
  const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const issue = (number: number, title: string, labels: string[], comments: number, updated: number) => ({
    html_url: `https://github.com/octocat/Hello-World/issues/${number}`,
    title,
    labels: labels.map((name) => ({ name })),
    state: "open",
    comments,
    created_at: daysAgo(updated + 20),
    updated_at: daysAgo(updated),
    user: { login: "octocat" },
  });
  return JSON.stringify(
    [
      issue(1, "Example: explain the install steps for Windows", ["good first issue", "documentation"], 2, 2),
      issue(2, "Example: add a test for empty input", ["good first issue", "help wanted"], 0, 12),
      issue(3, "Example: speed up the first start", ["help wanted", "needs design"], 24, 70),
    ],
    null,
    2,
  );
}

export interface ContributionRadarModalProps {
  /** Any locale; one without texts falls back to English. */
  locale: string;
  /** The starred projects of the reader. */
  starred: readonly ContributionRepo[];
  /** Searches GitHub. Without it, `blocked` says why and pasting is offered. */
  scan?: (scope: ContributionScope, signal: AbortSignal) => Promise<ContributionScan>;
  blocked?: ContributionBlock;
  /** Tells apart what the reader can do about an error of `scan`; `text` may explain more. */
  describeError?: (error: unknown) => { kind: "offline" | "rateLimited" | "failed"; text?: string };
  onOpenSettings?: () => void;
  onClose: () => void;
}

interface Loaded {
  issues: readonly unknown[];
  repos: readonly ContributionRepo[];
  now: number;
  /** What was searched; null for an import. */
  scan: { scope: ContributionScope; result: ContributionScan } | null;
}

/** Mounted once per opening. */
export function ContributionRadarModal(props: ContributionRadarModalProps) {
  const { locale, starred, scan, describeError, onClose } = props;
  const blocked = scan ? null : (props.blocked ?? "disconnected");
  const copy = getContributionRadarCopy(locale);
  const t = CONTRIBUTION_RADAR_STRINGS[copy.locale];
  const count = (value: number) => value.toLocaleString(copy.locale);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const allPillRef = useRef<HTMLButtonElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);

  const [starredOnly, setStarredOnly] = useState(starred.length > 0);
  const [language, setLanguage] = useState("");
  const [topic, setTopic] = useState("");
  const [label, setLabel] = useState<ContributionLabelFilter>("all");
  const [period, setPeriod] = useState<ContributionPeriod>("any");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<{ kind: ContributionProblem; text: string } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(blocked !== null);
  const [pasted, setPasted] = useState("");

  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const report = useMemo(
    () =>
      loaded &&
      buildContributionRadar(loaded.issues, {
        // The stars come last: they win over what a search told about the same project.
        repos: [...loaded.repos, ...starred.map((repo) => ({ ...repo, starred: true }))],
        now: loaded.now,
        limit,
        filters: {
          label,
          language,
          starredOnly,
          availableOnly,
          updatedWithinDays: PERIODS.find(([key]) => key === period)?.[1],
        },
      }),
    [loaded, starred, limit, label, language, starredOnly, availableOnly, period],
  );

  const languages = useMemo(() => {
    const names = new Map<string, string>();
    for (const name of [
      ...starred.map((repo) => repo.language ?? ""),
      ...(report?.languages.map((item) => item.language) ?? []),
      ...(starredOnly ? [] : COMMON_LANGUAGES),
      language,
    ]) {
      if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b, "en"));
  }, [starred, report, starredOnly, language]);

  const fail = (kind: ContributionProblem, text = "") => setProblem({ kind, text: text || t.problems[kind] });
  const stop = () => {
    request.current?.abort();
    request.current = null;
    setLoading(false);
  };

  const search = async () => {
    if (!scan) return;
    // The browser knows, so no request has to fail first.
    if (navigator.onLine === false) return fail("offline");
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const scope = { starredOnly, language, topic: topic.trim() };
    setProblem(null);
    setLoaded(null);
    setLimit(PAGE);
    setLoading(true);
    try {
      const result = await scan(scope, controller.signal);
      if (controller.signal.aborted) return;
      setLoaded({ issues: result.issues, repos: result.repos, now: Date.now(), scan: { scope, result } });
    } catch (error) {
      if (controller.signal.aborted) return;
      const { kind, text } = describeError?.(error) ?? { kind: "failed" as const };
      fail(kind, text);
    }
    setLoading(false);
  };

  const read = (raw: string) => {
    const { issues, error } = parseContributionIssues(raw);
    if (error) return fail(error);
    const now = Date.now();
    if (buildContributionRadar(issues, { now, limit: 1 }).totalCount === 0) return fail("noIssues");
    stop();
    setProblem(null);
    // A list from elsewhere is shown as it is, not through the filters of the last search.
    clearFilters();
    setLoaded({ issues, repos: [], now, scan: null });
    setPasteOpen(false);
  };
  const readFile = async (file: File) => {
    if (file.size > CONTRIBUTION_RADAR_MAX_IMPORT_BYTES) return fail("tooLarge");
    let text: string;
    try {
      text = await file.text();
    } catch {
      return fail("file");
    }
    read(text);
  };

  const clearFilters = () => {
    setLabel("all");
    setPeriod("any");
    setAvailableOnly(false);
    setStarredOnly(false);
    setLanguage("");
    setLimit(PAGE);
  };
  const openPaste = () => {
    setPasteOpen(true);
    // It may only be rendered by the next commit.
    requestAnimationFrame(() => pasteRef.current?.focus());
  };

  const searched = loaded?.scan ?? null;
  const scopeChanged =
    searched !== null &&
    (searched.scope.starredOnly !== starredOnly ||
      searched.scope.language !== language ||
      searched.scope.topic !== topic.trim());

  const pasteProblem = problem !== null && !["failed", "offline", "rateLimited"].includes(problem.kind);
  const problemText = problem && (
    <p
      id={`${id}-problem`}
      role="alert"
      data-testid="contribution-radar-problem"
      data-kind={problem.kind}
      className="m-0 text-[12.5px] leading-[1.55] text-[var(--status-danger)] [overflow-wrap:anywhere]"
    >
      {problem.text}
    </p>
  );

  const status = loading
    ? t.scanning
    : report
      ? report.totalCount === 0
        ? loaded?.scan?.result.searched === 0
          ? t.noProjects
          : t.noIssues
        : t.found(count(report.matchedCount), count(report.repoCount))
      : "";

  return createPortal(
    <div className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={copy.locale}
        data-testid="contribution-radar-dialog"
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[820px] flex-col overflow-hidden sm:h-[760px]"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-heading`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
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

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6">
          <p className="m-0 max-w-[68ch] text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">{t.subtitle}</p>

          {blocked && (
            <div
              data-testid="contribution-radar-blocked"
              className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-3"
            >
              <p className="m-0 min-w-0 flex-1 basis-[260px] text-[12.5px] leading-[1.55] text-[var(--ink-secondary)]">
                {t.blocked[blocked]}
              </p>
              {props.onOpenSettings && (
                <button type="button" onClick={props.onOpenSettings} className={`btn-secondary h-8 ${TOUCH}`}>
                  {t.settings}
                </button>
              )}
            </div>
          )}

          {(scan || report) && (
            <form
              noValidate
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                if (loading) stop();
                else void search();
              }}
              className="flex min-w-0 flex-wrap items-end gap-x-3 gap-y-3"
            >
              <div className="flex min-w-0 flex-1 basis-[160px] flex-col gap-1.5">
                <label htmlFor={`${id}-language`} className={LABEL}>
                  {t.language}
                </label>
                <select
                  id={`${id}-language`}
                  value={language}
                  onChange={(event) => setLanguage(event.target.value)}
                  data-testid="contribution-radar-language"
                  className={`field-input h-9 min-w-0 cursor-pointer text-[13px] ${TOUCH}`}
                >
                  <option value="">{t.anyLanguage}</option>
                  {languages.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              {scan && (
                <div className="flex min-w-0 flex-1 basis-[140px] flex-col gap-1.5">
                  <label htmlFor={`${id}-topic`} className={LABEL}>
                    {t.topic}
                  </label>
                  <input
                    id={`${id}-topic`}
                    type="text"
                    value={topic}
                    onChange={(event) => setTopic(event.target.value)}
                    placeholder={t.topicHint}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={50}
                    data-testid="contribution-radar-topic"
                    className={`field-input h-9 min-w-0 text-[13px] ${TOUCH}`}
                  />
                </div>
              )}
              <div className="flex min-w-0 flex-wrap items-center gap-2 max-sm:basis-full">
                <Pill
                  pressed={starredOnly}
                  onClick={() => setStarredOnly(!starredOnly)}
                  className="h-9 max-sm:flex-1"
                  data-testid="contribution-radar-starred"
                >
                  <Star size={14} weight={starredOnly ? "fill" : "regular"} aria-hidden="true" />
                  {t.starredOnly}
                </Pill>
                {scan && (
                  // One button for both, so that the focus stays while a search runs.
                  <button
                    type="submit"
                    data-testid="contribution-radar-scan"
                    className={`${loading ? "btn-secondary" : "btn-primary"} h-9 max-sm:flex-1 ${TOUCH}`}
                  >
                    {loading ? (
                      <X size={15} aria-hidden="true" />
                    ) : (
                      <MagnifyingGlass size={15} aria-hidden="true" />
                    )}
                    {loading ? t.cancel : t.scan}
                  </button>
                )}
              </div>
            </form>
          )}

          {problem && !pasteProblem && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-md)] bg-[var(--status-danger-soft)] p-3">
              <div className="min-w-0 flex-1 basis-[260px]">{problemText}</div>
              {!pasteOpen && (
                <button
                  type="button"
                  onClick={openPaste}
                  data-testid="contribution-radar-use-paste"
                  className={`btn-secondary h-8 ${TOUCH}`}
                >
                  {t.usePaste}
                </button>
              )}
            </div>
          )}

          <div className="flex min-w-0 flex-col gap-3">
            <button
              type="button"
              aria-expanded={pasteOpen}
              aria-controls={pasteOpen ? `${id}-paste-panel` : undefined}
              onClick={() => setPasteOpen(!pasteOpen)}
              data-testid="contribution-radar-paste-toggle"
              className={`btn-ghost h-8 self-start ${TOUCH}`}
              style={{ marginLeft: -8 }}
            >
              <CaretDown
                size={14}
                aria-hidden="true"
                className={`shrink-0 transition-transform motion-reduce:transition-none ${pasteOpen ? "rotate-180" : ""}`}
              />
              {t.paste}
            </button>
            {pasteOpen && (
              <form
                id={`${id}-paste-panel`}
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  read(pasted);
                }}
                className="flex min-w-0 flex-col gap-2"
              >
                <label htmlFor={`${id}-paste`} className={LABEL}>
                  {t.pasteLabel}
                </label>
                <textarea
                  ref={pasteRef}
                  id={`${id}-paste`}
                  value={pasted}
                  onChange={(event) => {
                    setPasted(event.target.value);
                    if (pasteProblem) setProblem(null);
                  }}
                  rows={5}
                  spellCheck={false}
                  aria-describedby={`${id}-paste-hint${pasteProblem ? ` ${id}-problem` : ""}`}
                  aria-invalid={pasteProblem || undefined}
                  data-testid="contribution-radar-paste"
                  className="field-input min-h-[110px] min-w-0 resize-y font-mono-code text-[12.5px]"
                />
                <p id={`${id}-paste-hint`} className={HINT}>
                  {t.pasteHint}
                </p>
                <code
                  tabIndex={0}
                  role="region"
                  aria-label={t.pasteCommand}
                  className={`block min-w-0 select-all bg-[var(--surface-subtle)] px-2.5 py-2 font-mono-code text-[11.5px] leading-[1.6] text-[var(--ink-secondary)] [overflow-wrap:anywhere] ${FOCUS}`}
                >
                  {COMMAND}
                </code>
                {pasteProblem && problemText}
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    data-testid="contribution-radar-read"
                    className={`btn-secondary h-9 max-sm:flex-1 ${TOUCH}`}
                  >
                    {t.read}
                  </button>
                  <FilePicker label={t.chooseFile} onPick={(file) => void readFile(file)} />
                  <button
                    type="button"
                    onClick={() => {
                      setPasted(contributionRadarExample(Date.now()));
                      if (pasteProblem) setProblem(null);
                    }}
                    data-testid="contribution-radar-example"
                    className={`btn-ghost h-9 max-sm:flex-1 ${TOUCH}`}
                  >
                    {t.example}
                  </button>
                </div>
              </form>
            )}
          </div>

          {report && report.totalCount > 0 && (
            <div className="flex min-w-0 flex-col gap-2 border-0 border-t border-solid border-[var(--divider)] pt-4">
              <div role="group" aria-label={t.labelGroup} className="flex min-w-0 flex-wrap gap-1.5">
                {CONTRIBUTION_LABEL_FILTERS.map((value) => (
                  <Pill
                    key={value}
                    buttonRef={value === "all" ? allPillRef : undefined}
                    pressed={label === value}
                    onClick={() => setLabel(value)}
                    data-testid={`contribution-radar-label-${value}`}
                  >
                    {t.labels[value]}
                  </Pill>
                ))}
              </div>
              <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-2">
                <div role="group" aria-label={t.periodGroup} className="flex min-w-0 flex-wrap gap-1.5">
                  {PERIODS.map(([value]) => (
                    <Pill
                      key={value}
                      pressed={period === value}
                      onClick={() => setPeriod(value)}
                      data-testid={`contribution-radar-period-${value}`}
                    >
                      {t.periods[value]}
                    </Pill>
                  ))}
                </div>
                <Pill
                  pressed={availableOnly}
                  onClick={() => setAvailableOnly(!availableOnly)}
                  data-testid="contribution-radar-available"
                >
                  {t.available}
                </Pill>
              </div>
            </div>
          )}

          <div className="flex min-w-0 flex-col gap-1">
            <p
              role="status"
              data-testid="contribution-radar-status"
              className="tabular m-0 text-[13px] font-medium text-[var(--ink)]"
            >
              {status}
            </p>
            {report && <Notes report={report} loaded={loaded!} t={t} count={count} />}
            {scopeChanged && (
              <p data-testid="contribution-radar-scope-changed" className={HINT}>
                {t.scopeChanged}
              </p>
            )}
          </div>

          {loading && (
            <div aria-hidden="true" data-testid="contribution-radar-loading" className="flex flex-col gap-3">
              {["w-2/3", "w-full", "w-5/6", "w-1/2"].map((width) => (
                <div key={width} className={`skeleton-line ${width}`} />
              ))}
            </div>
          )}
          {!loading && !report && !problem && !blocked && (
            <Calm testId="contribution-radar-ready" title={t.ready} hint={t.readyHint} />
          )}
          {report && report.totalCount > 0 && report.matchedCount === 0 && (
            <Calm testId="contribution-radar-no-match" title={t.noMatch(count(report.totalCount))}>
              <button
                type="button"
                onClick={() => {
                  clearFilters();
                  // The button leaves with this message.
                  allPillRef.current?.focus();
                }}
                data-testid="contribution-radar-clear"
                className={`btn-secondary mt-3 h-8 ${TOUCH}`}
              >
                {t.clearFilters}
              </button>
            </Calm>
          )}
          {report && report.items.length > 0 && (
            <>
              <ul aria-label={copy.title} className="m-0 flex min-w-0 list-none flex-col gap-2.5 p-0">
                {report.items.map((item) => (
                  <Card key={item.url} item={item} copy={copy} t={t} count={count} />
                ))}
              </ul>
              {report.items.length < Math.min(report.matchedCount, MAX_SHOWN) && (
                <button
                  type="button"
                  onClick={() => setLimit(limit + PAGE)}
                  data-testid="contribution-radar-more"
                  className={`btn-secondary h-9 self-center ${TOUCH}`}
                >
                  {t.showMore(count(Math.min(PAGE, report.matchedCount - report.items.length)))}
                </button>
              )}
            </>
          )}
        </div>

        {report && report.items.length > 0 && <Export report={report} locale={copy.locale} t={t} />}
      </div>
    </div>,
    document.body,
  );
}

/** Offered outside the stars; the languages of the library and of the results join them. */
const COMMON_LANGUAGES = [
  "C",
  "C#",
  "C++",
  "Go",
  "Java",
  "JavaScript",
  "Kotlin",
  "PHP",
  "Python",
  "Ruby",
  "Rust",
  "Swift",
  "TypeScript",
];

function Pill({
  pressed,
  className = "h-8",
  buttonRef,
  ...button
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "style"> & {
  pressed: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      {...button}
      ref={buttonRef}
      type="button"
      aria-pressed={pressed}
      className={`btn-secondary ${className} ${TOUCH}`}
      style={{ padding: "0 10px", fontSize: 12.5, ...(pressed ? PRESSED_STYLE : {}) }}
    />
  );
}

function FilePicker({ label, onPick }: { label: string; onPick: (file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,.txt,application/json"
        aria-label={label}
        data-testid="contribution-radar-file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after it was changed.
          event.target.value = "";
          if (file) onPick(file);
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className={`btn-secondary h-9 max-sm:flex-1 ${TOUCH}`}
      >
        <FileArrowUp size={15} aria-hidden="true" />
        {label}
      </button>
    </>
  );
}

function Calm({
  testId,
  title,
  hint,
  children,
}: {
  testId: string;
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div data-testid={testId} className="flex flex-col items-center px-4 py-10 text-center">
      <p className="m-0 max-w-[52ch] text-[13px] leading-[1.6] text-[var(--ink-secondary)]">{title}</p>
      {hint && <p className={`${HINT} mt-1`}>{hint}</p>}
      {children}
    </div>
  );
}

/** Says where the issues come from and what is missing. */
function Notes({
  report,
  loaded,
  t,
  count,
}: {
  report: ContributionRadarReport;
  loaded: Loaded;
  t: ContributionRadarStrings;
  count: (value: number) => string;
}) {
  const notes: string[] = [];
  if (loaded.scan) {
    const { scope, result } = loaded.scan;
    if (result.searched > 0) {
      notes.push(
        scope.starredOnly
          ? t.searchedStars(count(result.searched), count(result.available))
          : t.searchedPublic(count(result.searched)),
      );
    }
    if (result.more) notes.push(t.newestOnly);
    if (result.incomplete) notes.push(t.incomplete);
  } else {
    const { invalid, duplicate, closed, unlabelled } = report.skipped;
    const leftOut = invalid + duplicate + closed + unlabelled;
    if (report.truncated) notes.push(t.cut(count(CONTRIBUTION_RADAR_MAX_ISSUES)));
    if (leftOut > 0) notes.push(t.leftOut(count(leftOut)));
  }
  if (notes.length === 0) return null;
  return (
    <p data-testid="contribution-radar-notes" className={HINT}>
      {notes.join(" ")}
    </p>
  );
}

function Card({
  item,
  copy,
  t,
  count,
}: {
  item: ContributionOpportunity;
  copy: ContributionRadarCopy;
  t: ContributionRadarStrings;
  count: (value: number) => string;
}) {
  // The labels show these two already.
  const reasons = item.reasons.filter((reason) => reason !== "goodFirst" && reason !== "helpWanted");
  return (
    <li
      data-testid="contribution-radar-item"
      data-level={item.level}
      className="card-surface min-w-0 px-4 py-3"
    >
      <p className="m-0 flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12px] text-[var(--ink-muted)]">
        <span className="min-w-0 font-mono-code text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
          {item.fullName}
        </span>
        <span className="tabular">#{item.number}</span>
        {item.language && <span>{item.language}</span>}
      </p>
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`mt-1 inline-block max-w-full text-[13.5px] font-medium leading-[1.45] text-[var(--ink)] no-underline [overflow-wrap:anywhere] hover:underline ${FOCUS}`}
      >
        {item.title}{" "}
        <ArrowSquareOut size={12} aria-hidden="true" className="inline shrink-0 text-[var(--ink-muted)]" />
        <span className="sr-only">({t.opensGithub})</span>
      </a>
      <p className="m-0 mt-1 text-[12px] leading-[1.55] text-[var(--ink-muted)]">
        <span className="font-medium text-[var(--ink-secondary)]">{copy.levels[item.level]}</span>
        {reasons.map((reason) => ` · ${copy.reasons[reason]}`).join("")}
      </p>
      {item.labels.length > 0 && (
        <ul className="m-0 mt-2 flex min-w-0 list-none flex-wrap gap-1.5 p-0">
          {item.labels.map((name) => (
            <li key={name} className="badge-subtle max-w-full shrink! whitespace-normal! [overflow-wrap:anywhere]">
              {name}
            </li>
          ))}
        </ul>
      )}
      <p className="tabular m-0 mt-2 flex min-w-0 flex-wrap gap-x-3 text-[12px] text-[var(--ink-muted)]">
        {item.updatedAt && (
          <time dateTime={item.updatedAt} title={item.updatedAt.slice(0, 10)}>
            {copy.updated(compactAge(item.updatedAt, copy.locale))}
          </time>
        )}
        {item.comments !== null && <span>{copy.comments(count(item.comments))}</span>}
        {item.author && <span className="min-w-0 [overflow-wrap:anywhere]">{t.openedBy(item.author)}</span>}
      </p>
    </li>
  );
}

type ExportStatus = "copied" | "copyFailed" | "downloaded" | "downloadFailed";

function Export({
  report,
  locale,
  t,
}: {
  report: ContributionRadarReport;
  locale: string;
  t: ContributionRadarStrings;
}) {
  const [format, setFormat] = useState<ContributionSummaryFormat>("markdown");
  /** Belongs to one text: any change of the list makes it outdated. */
  const [result, setResult] = useState<{ status: ExportStatus; text: string } | null>(null);
  // Exactly the issues on the screen.
  const text = useMemo(
    () => renderContributionRadarSummary(report, { locale, format, maxItems: report.items.length }),
    [report, locale, format],
  );
  const status = result?.text === text ? result.status : null;
  const failed = status === "copyFailed" || status === "downloadFailed";

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ status: "copied", text });
    } catch {
      setResult({ status: "copyFailed", text });
    }
  };
  const download = () => {
    try {
      downloadTextFile({
        filename: contributionRadarFilename(format, report.asOf),
        content: text,
        mimeType: FILE[format].mimeType,
      });
      setResult({ status: "downloaded", text });
    } catch {
      setResult({ status: "downloadFailed", text });
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6">
      <p
        role="status"
        data-testid="contribution-radar-export-status"
        className={`m-0 min-w-0 flex-1 basis-full text-[12px] leading-[1.5] sm:basis-0 ${
          failed ? "text-[var(--status-danger)]" : "text-[var(--ink-muted)]"
        }`}
      >
        {status && t[status]}
      </p>
      <select
        aria-label={t.format}
        value={format}
        onChange={(event) => setFormat(event.target.value as ContributionSummaryFormat)}
        data-testid="contribution-radar-format"
        className={`field-input h-9 w-auto! min-w-0 cursor-pointer text-[13px] ${TOUCH}`}
      >
        {CONTRIBUTION_SUMMARY_FORMATS.map((value) => (
          <option key={value} value={value}>
            {t.formats[value]}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => void copyText()}
        data-testid="contribution-radar-copy"
        className={`btn-secondary h-9 max-sm:flex-1 ${TOUCH}`}
      >
        {status === "copied" ? (
          <Check size={15} weight="bold" aria-hidden="true" />
        ) : (
          <Copy size={15} aria-hidden="true" />
        )}
        {t.copy}
      </button>
      <button
        type="button"
        onClick={download}
        data-testid="contribution-radar-download"
        className={`btn-secondary h-9 max-sm:flex-1 ${TOUCH}`}
      >
        <DownloadSimple size={15} aria-hidden="true" />
        {t.download}
      </button>
    </div>
  );
}
