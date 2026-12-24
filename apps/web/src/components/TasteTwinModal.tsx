/**
 * Taste Twin: puts the library next to the stars of one other person.
 *
 * The other list comes from synced curators, from GitHub over the host's reader, or from a pasted
 * export that never leaves the device. A report is a snapshot: following somebody or queueing a
 * project from it does not reorder what is on the screen.
 *
 * The preview of the summary is plain text in a `<pre>`, exactly the bytes that are copied. It
 * names nobody and hides what is only kept locally until that is asked for.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowSquareOut,
  BookmarkSimple,
  Check,
  Copy,
  DownloadSimple,
  FileArrowUp,
  UserPlus,
  X,
} from "@phosphor-icons/react";
import {
  getTasteTwinCopy,
  parseTasteTwinLogin,
  parseTasteTwinStars,
  renderTasteTwinSummary,
  TASTE_TWIN_MAX_IMPORT_BYTES,
  TASTE_TWIN_SUMMARY_FORMATS,
  type TasteTwinCopy,
  type TasteTwinFollowItem,
  type TasteTwinRepo,
  type TasteTwinRepoInput,
  type TasteTwinReport,
  type TasteTwinSummaryFormat,
  type TasteTwinTopic,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";
import { TabList, tabPanelProps } from "./TabList";
import {
  TASTE_TWIN_STRINGS,
  type TasteTwinProblem,
  type TasteTwinSourceKind,
  type TasteTwinStrings,
  type TasteTwinTab,
} from "./tasteTwinStrings";
import { UserAvatar } from "./UserAvatar";

const SOURCES: readonly TasteTwinSourceKind[] = ["known", "github", "paste"];
const TABS: readonly TasteTwinTab[] = ["explore", "shared", "theirs", "mine", "topics", "summary"];
const TOUCH = "[@media(hover:none)]:min-h-11";
const FOCUS =
  "rounded-[var(--radius-xs)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
const LABEL = "text-[12.5px] font-medium text-[var(--ink-secondary)]";
const HINT = "m-0 text-[12px] leading-[1.55] text-[var(--ink-muted)]";

const FILE: Record<TasteTwinSummaryFormat, { suffix: string; mimeType: string }> = {
  markdown: { suffix: ".md", mimeType: "text/markdown;charset=utf-8" },
  text: { suffix: ".txt", mimeType: "text/plain;charset=utf-8" },
};

/** Only a valid login can enter the name, so it never contains a path. */
export function tasteTwinFilename(format: TasteTwinSummaryFormat, login?: string | null): string {
  const valid = parseTasteTwinLogin(login)?.toLowerCase();
  return `asterism-taste-twin${valid ? `-${valid}` : ""}${FILE[format].suffix}`;
}

export interface TasteTwinModalProps {
  /** Any locale; one without texts falls back to English. */
  locale: string;
  /** The reader's own login, when it is known. */
  myLogin?: string;
  libraryCount: number;
  /** Curators whose stars are already here. */
  people: ReadonlyArray<{ login: string; count: number }>;
  getKnownStars: (login: string) => readonly TasteTwinRepoInput[];
  /** Reads public stars from GitHub. Without it, the dialog explains the other ways. */
  fetchStars?: (
    login: string,
    signal: AbortSignal,
  ) => Promise<{ repos: readonly TasteTwinRepoInput[]; truncated: boolean }>;
  /** A sentence for an error of `fetchStars`; blank for the general one. */
  describeError?: (error: unknown) => string;
  onCompare: (theirs: readonly TasteTwinRepoInput[], login: string | null) => TasteTwinReport;
  /** Returns false when the person could not be followed. */
  onFollow: (login: string) => boolean;
  isQueued: (fullName: string) => boolean;
  /** Returns false when the reading queue is full. */
  onQueue: (fullName: string) => boolean;
  onOpenSettings?: () => void;
  onClose: () => void;
}

type Phase =
  | { kind: "setup" }
  | { kind: "loading"; login: string }
  | { kind: "result"; report: TasteTwinReport; notes: string[] };

/** Mounted once per opening, which also restores the private defaults. */
export function TasteTwinModal(props: TasteTwinModalProps) {
  const { locale, myLogin, libraryCount, people, fetchStars, describeError, onCompare, onClose } = props;
  const copy = getTasteTwinCopy(locale);
  const t = TASTE_TWIN_STRINGS[copy.locale];
  const count = (value: number) => value.toLocaleString(copy.locale);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const [phase, setPhase] = useState<Phase>({ kind: "setup" });
  const [source, setSource] = useState<TasteTwinSourceKind>(
    people.length > 0 ? "known" : fetchStars ? "github" : "paste",
  );
  const [person, setPerson] = useState(people[0]?.login ?? "");
  const [login, setLogin] = useState("");
  const [pasted, setPasted] = useState("");
  const [pastedLogin, setPastedLogin] = useState("");
  const [problem, setProblem] = useState<{ kind: TasteTwinProblem; text: string } | null>(null);

  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  // Every step replaces the control that led to it, so the focus moves along.
  const lastStep = useRef(phase);
  useEffect(() => {
    if (lastStep.current === phase) return;
    lastStep.current = phase;
    panelRef.current?.querySelector<HTMLElement>("[data-step-focus]")?.focus({ preventScroll: true });
  }, [phase, panelRef]);

  const fail = (kind: TasteTwinProblem, text = "") => {
    setProblem({ kind, text: text || t.problems[kind] });
    // A failed request brings the form back.
    setPhase((current) => (current.kind === "setup" ? current : { kind: "setup" }));
  };
  const show = (theirs: readonly TasteTwinRepoInput[], twin: string | null, notes: string[]) => {
    const report = onCompare(theirs, twin);
    if (report.listCount > 0) notes.push(t.listsLeftOut(count(report.listCount)));
    setProblem(null);
    setPhase({ kind: "result", report, notes });
  };
  const isMe = (name: string) => Boolean(myLogin) && name.toLowerCase() === myLogin!.toLowerCase();

  const compareText = (raw: string) => {
    const typed = pastedLogin.trim();
    const twin = typed ? parseTasteTwinLogin(typed) : null;
    if (typed && !twin) return fail("login");
    if (twin && isMe(twin)) return fail("self");
    const { repos, skippedCount, truncated, error } = parseTasteTwinStars(raw);
    if (error) return fail(error);
    const notes: string[] = [];
    if (truncated) notes.push(t.listCut);
    if (skippedCount > 0) notes.push(t.skipped(count(skippedCount)));
    show(repos, twin, notes);
  };

  const readFile = async (file: File) => {
    if (file.size > TASTE_TWIN_MAX_IMPORT_BYTES) return fail("tooLarge");
    let text: string;
    try {
      text = await file.text();
    } catch {
      return fail("file");
    }
    compareText(text);
  };

  const compareGithub = async () => {
    const twin = parseTasteTwinLogin(login);
    if (!twin) return fail("login");
    if (isMe(twin)) return fail("self");
    if (!fetchStars) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setProblem(null);
    setPhase({ kind: "loading", login: twin });
    try {
      const { repos, truncated } = await fetchStars(twin, controller.signal);
      if (controller.signal.aborted) return;
      if (repos.length === 0) return fail("noStars");
      show(repos, twin, truncated ? [t.starsCut(count(repos.length))] : []);
    } catch (error) {
      if (!controller.signal.aborted) fail("failed", describeError?.(error));
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (source === "known") show(props.getKnownStars(person), person, []);
    else if (source === "github") void compareGithub();
    else compareText(pasted);
  };
  const selectSource = (next: TasteTwinSourceKind) => {
    setSource(next);
    setProblem(null);
  };
  const backToSetup = () => {
    request.current?.abort();
    setPhase({ kind: "setup" });
  };

  const canSubmit =
    source === "known" ? Boolean(person) : source === "github" ? Boolean(fetchStars) : true;
  const field = {
    "data-step-focus": true,
    "aria-describedby": `${id}-hint${problem ? ` ${id}-problem` : ""}`,
    "aria-invalid": problem ? true : undefined,
  };

  const setup = (
    <form onSubmit={submit} noValidate className="flex min-w-0 flex-col gap-4">
      <TabList<TasteTwinSourceKind>
        ariaLabel={t.sourceLabel}
        items={SOURCES.map((value) => ({ id: value, label: t.sources[value] }))}
        activeId={source}
        onSelect={selectSource}
        panelIdPrefix={`${id}-source`}
        className="flex flex-wrap gap-x-5 border-0 border-b border-solid border-[var(--divider)]"
      />
      <div {...tabPanelProps(`${id}-source`, source)} className="flex min-w-0 flex-col gap-3">
        {source === "known" &&
          (people.length === 0 ? (
            <p className={HINT}>{t.noPeople}</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-person`} className={LABEL}>
                {t.person}
              </label>
              <select
                {...field}
                id={`${id}-person`}
                value={person}
                onChange={(event) => setPerson(event.target.value)}
                data-testid="taste-twin-person"
                className={`field-input h-9 min-w-0 cursor-pointer text-[13px] ${TOUCH}`}
              >
                {people.map((item) => (
                  <option key={item.login} value={item.login}>
                    {t.personStars(item.login, count(item.count))}
                  </option>
                ))}
              </select>
              <p id={`${id}-hint`} className={HINT}>
                {t.personHint}
              </p>
            </div>
          ))}
        {source === "github" &&
          (fetchStars ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-login`} className={LABEL}>
                {t.login}
              </label>
              <input
                {...field}
                id={`${id}-login`}
                type="text"
                value={login}
                onChange={(event) => {
                  setLogin(event.target.value);
                  setProblem(null);
                }}
                placeholder="octocat"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={100}
                data-testid="taste-twin-login"
                className={`field-input h-9 min-w-0 font-mono-code text-[13px] ${TOUCH}`}
              />
              <p id={`${id}-hint`} className={HINT}>
                {t.loginHint}
              </p>
            </div>
          ) : (
            <div data-testid="taste-twin-offline" className="flex min-w-0 flex-col items-start gap-3">
              <p className={HINT}>{t.offline}</p>
              <div className="flex min-w-0 flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    selectSource("paste");
                    // The button leaves with this panel; the tab it chose stays.
                    panelRef.current
                      ?.querySelectorAll<HTMLElement>('[role="tab"]')
                      [SOURCES.indexOf("paste")]?.focus();
                  }}
                  data-testid="taste-twin-use-paste"
                  className={`btn-secondary h-9 ${TOUCH}`}
                >
                  {t.usePaste}
                </button>
                {props.onOpenSettings && (
                  <button
                    type="button"
                    onClick={props.onOpenSettings}
                    className={`btn-ghost h-9 ${TOUCH}`}
                  >
                    {t.settings}
                  </button>
                )}
              </div>
            </div>
          ))}
        {source === "paste" && (
          <>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-paste`} className={LABEL}>
                {t.paste}
              </label>
              <textarea
                {...field}
                id={`${id}-paste`}
                value={pasted}
                onChange={(event) => {
                  setPasted(event.target.value);
                  setProblem(null);
                }}
                rows={7}
                spellCheck={false}
                placeholder={"facebook/react\nhttps://github.com/rust-lang/rust"}
                data-testid="taste-twin-paste"
                className="field-input min-h-[140px] min-w-0 resize-y font-mono-code text-[12.5px]"
              />
              <p id={`${id}-hint`} className={HINT}>
                {t.pasteHint}
              </p>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-paste-login`} className={LABEL}>
                {t.pasteLogin}
              </label>
              <input
                id={`${id}-paste-login`}
                type="text"
                value={pastedLogin}
                onChange={(event) => {
                  setPastedLogin(event.target.value);
                  setProblem(null);
                }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={100}
                data-testid="taste-twin-paste-login"
                className={`field-input h-9 min-w-0 font-mono-code text-[13px] ${TOUCH}`}
              />
            </div>
          </>
        )}
      </div>
      {problem && (
        <p
          id={`${id}-problem`}
          role="alert"
          data-testid="taste-twin-problem"
          className="m-0 text-[12.5px] leading-[1.55] text-[var(--status-danger)] [overflow-wrap:anywhere]"
        >
          {problem.text}
        </p>
      )}
      {canSubmit && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="submit"
            data-testid="taste-twin-compare"
            className={`btn-primary h-9 max-sm:flex-1 ${TOUCH}`}
          >
            {t.compare}
          </button>
          {source === "paste" && <FilePicker label={t.chooseFile} onPick={(file) => void readFile(file)} />}
        </div>
      )}
    </form>
  );

  const step =
    libraryCount === 0 ? (
      <div
        data-testid="taste-twin-empty"
        className="flex flex-col items-center px-4 py-14 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)]"
      >
        <p className="m-0 font-medium text-[var(--ink)]">{t.emptyLibrary}</p>
        <p className="m-0 mt-1">{t.emptyLibraryHint}</p>
      </div>
    ) : phase.kind === "loading" ? (
      <div data-testid="taste-twin-loading" className="flex min-w-0 flex-col gap-4 py-2">
        <p
          data-step-focus
          tabIndex={-1}
          role="status"
          className="m-0 text-[13px] text-[var(--ink-secondary)] outline-none [overflow-wrap:anywhere]"
        >
          {t.reading(phase.login)}
        </p>
        <div aria-hidden="true" className="flex flex-col gap-3">
          {["w-2/3", "w-full", "w-5/6", "w-1/2"].map((width) => (
            <div key={width} className={`skeleton-line ${width}`} />
          ))}
        </div>
        <button type="button" onClick={backToSetup} className={`btn-secondary h-9 self-start ${TOUCH}`}>
          {t.cancel}
        </button>
      </div>
    ) : phase.kind === "setup" ? (
      setup
    ) : null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={copy.locale}
        data-testid="taste-twin-dialog"
        tabIndex={-1}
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
        {step ? (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6">
            <p className="m-0 max-w-[68ch] text-[12.5px] leading-[1.6] text-[var(--ink-muted)]">
              {t.subtitle}
            </p>
            {step}
          </div>
        ) : (
          phase.kind === "result" && (
            <TasteTwinResult
              report={phase.report}
              notes={phase.notes}
              copy={copy}
              t={t}
              count={count}
              myLogin={myLogin}
              isQueued={props.isQueued}
              onQueue={props.onQueue}
              onFollow={props.onFollow}
              onBack={backToSetup}
            />
          )
        )}
      </div>
    </div>,
    document.body,
  );
}

function FilePicker({ label, onPick }: { label: string; onPick: (file: File) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".json,.csv,.tsv,.md,.markdown,.txt,.html,.opml,application/json,text/*"
        aria-label={label}
        data-testid="taste-twin-file"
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

/* -------------------------------------------------------------------------- */
/* Result                                                                     */
/* -------------------------------------------------------------------------- */

interface ResultProps {
  report: TasteTwinReport;
  notes: readonly string[];
  copy: TasteTwinCopy;
  t: TasteTwinStrings;
  count: (value: number) => string;
  myLogin?: string;
  isQueued: (fullName: string) => boolean;
  onQueue: (fullName: string) => boolean;
  onFollow: (login: string) => boolean;
  onBack: () => void;
}

type Status = "copied" | "copyFailed" | "downloaded" | "downloadFailed" | "queueFull";

function TasteTwinResult({
  report,
  notes,
  copy,
  t,
  count,
  myLogin,
  isQueued,
  onQueue,
  onFollow,
  onBack,
}: ResultProps) {
  const id = useId();
  const [tab, setTab] = useState<TasteTwinTab>("explore");
  const [format, setFormat] = useState<TasteTwinSummaryFormat>("markdown");
  const [includeLogins, setIncludeLogins] = useState(false);
  const [includeLocalOnly, setIncludeLocalOnly] = useState(false);
  const [followed, setFollowed] = useState<ReadonlySet<string>>(new Set());
  /** Belongs to one text: any change of the options makes it outdated. */
  const [result, setResult] = useState<{ status: Status; text: string } | null>(null);

  const text = useMemo(
    () =>
      renderTasteTwinSummary(report, {
        locale: copy.locale,
        format,
        includeLogins,
        includeLocalOnly,
        myLogin,
      }),
    [report, copy.locale, format, includeLogins, includeLocalOnly, myLogin],
  );
  const status = result?.text === text ? result.status : null;
  const twin = report.twinLogin ? `@${report.twinLogin}` : copy.twin;
  const me = myLogin ? `@${myLogin}` : copy.me;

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
        filename: tasteTwinFilename(format, includeLogins ? report.twinLogin : null),
        content: text,
        mimeType: FILE[format].mimeType,
      });
      setResult({ status: "downloaded", text });
    } catch {
      setResult({ status: "downloadFailed", text });
    }
  };

  const badges: Partial<Record<TasteTwinTab, number>> = {
    shared: report.sharedCount,
    theirs: report.onlyTheirsCount,
    mine: report.onlyMineCount,
  };

  const queueButton = (fullName: string) => {
    const queued = isQueued(fullName);
    return (
      <button
        type="button"
        // Kept focusable, so the focus is not lost when the button did its work.
        aria-disabled={queued}
        aria-label={`${queued ? t.queued : t.readLater}: ${fullName}`}
        onClick={() => {
          if (!queued && !onQueue(fullName)) setResult({ status: "queueFull", text });
        }}
        data-testid="taste-twin-queue"
        className={`btn-ghost h-8 shrink-0 ${TOUCH}`}
      >
        <BookmarkSimple size={14} weight={queued ? "fill" : "regular"} aria-hidden="true" />
        {queued ? t.queued : t.readLater}
      </button>
    );
  };
  const repoList = (
    repos: readonly TasteTwinRepo[],
    empty: string,
    detail?: (repo: TasteTwinRepo) => ReactNode,
    action?: (fullName: string) => ReactNode,
  ) =>
    repos.length === 0 ? (
      <EmptyLine text={empty} />
    ) : (
      <ul className="m-0 flex min-w-0 list-none flex-col p-0">
        {repos.map((repo) => (
          <li
            key={repo.fullName}
            data-testid="taste-twin-repo"
            className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 border-0 border-b border-solid border-[var(--divider)] py-3 last:border-b-0"
          >
            <div className="min-w-0 flex-1 basis-[220px]">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <GithubLink path={repo.fullName} label={repo.fullName} opens={t.opensGithub} />
                {repo.stars !== null && (
                  <span className="tabular text-[12px] text-[var(--ink-muted)]">★ {count(repo.stars)}</span>
                )}
                {repo.language && (
                  <span className="text-[12px] text-[var(--ink-muted)]">{repo.language}</span>
                )}
                {repo.archived && <span className="badge-subtle">{t.archived}</span>}
                {repo.localOnly && <span className="badge-subtle">{t.localOnly}</span>}
              </div>
              {repo.description && (
                <p className="m-0 mt-1 line-clamp-2 text-[12.5px] leading-[1.55] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                  {repo.description}
                </p>
              )}
              {detail?.(repo)}
            </div>
            {action?.(repo.fullName)}
          </li>
        ))}
      </ul>
    );
  const side = (repos: readonly TasteTwinRepo[], total: number, empty: string) => (
    <>
      {repos.length > 0 && (
        <p className={HINT}>{t.showing(count(repos.length), count(total))}</p>
      )}
      {repoList(repos, empty)}
    </>
  );

  const people = report.follow.filter((item) => item.kind !== "maker");
  const makers = report.follow.filter((item) => item.kind === "maker");
  const personRow = (item: TasteTwinFollowItem) => {
    const done = followed.has(item.login);
    const match =
      item.kind === "twin" ? t.twinMatch : item.kind === "curator" ? t.curatorMatch : t.makerMatch;
    return (
      <li
        key={`${item.kind}:${item.login}`}
        data-testid={`taste-twin-${item.kind}`}
        className="flex min-w-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 last:border-b-0"
      >
        <UserAvatar login={item.login} size={28} />
        <div className="min-w-0 flex-1">
          <GithubLink path={item.login} label={`@${item.login}`} opens={t.opensGithub} />
          <p className="m-0 mt-0.5 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
            {match(count(item.matches))}
          </p>
        </div>
        {item.kind !== "maker" && (
          <button
            type="button"
            aria-disabled={done}
            aria-label={`${done ? t.followed : t.follow}: @${item.login}`}
            onClick={() => {
              if (!done && onFollow(item.login)) setFollowed(new Set([...followed, item.login]));
            }}
            data-testid="taste-twin-follow"
            className={`btn-secondary h-8 shrink-0 ${TOUCH}`}
          >
            {done ? (
              <Check size={14} weight="bold" aria-hidden="true" />
            ) : (
              <UserPlus size={14} aria-hidden="true" />
            )}
            {done ? t.followed : t.follow}
          </button>
        )}
      </li>
    );
  };
  const peopleSection = (title: string, items: readonly TasteTwinFollowItem[]) =>
    items.length > 0 && (
      <section className="min-w-0">
        <h3 className="heading-section m-0">{title}</h3>
        <ul className="m-0 mt-1 list-none p-0">{items.map(personRow)}</ul>
      </section>
    );

  const topicSection = (title: string, topics: readonly TasteTwinTopic[]) =>
    topics.length > 0 && (
      <section className="min-w-0">
        <h3 className="heading-section m-0 [overflow-wrap:anywhere]">{title}</h3>
        <ul className="m-0 mt-3 flex list-none flex-col gap-3.5 p-0">
          {topics.map((topic) => (
            <TopicRow key={topic.topic} topic={topic} me={me} twin={twin} />
          ))}
        </ul>
      </section>
    );
  const { topics } = report;

  const panels: Record<TasteTwinTab, () => ReactNode> = {
    explore: () => (
      <div className="flex min-w-0 flex-col gap-7">
        {repoList(
          report.explore,
          t.emptyExplore,
          (repo) => {
            const { reason, because } = report.explore.find((item) => item.fullName === repo.fullName)!;
            return (
              <p className="m-0 mt-1 text-[12px] leading-[1.5] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
                {reason === "gem" ? t.because.gem : t.because[reason](because.join(", "))}
              </p>
            );
          },
          queueButton,
        )}
        {peopleSection(t.people, people)}
        {peopleSection(t.makers, makers)}
      </div>
    ),
    shared: () => side(report.shared, report.sharedCount, t.emptyShared),
    theirs: () => side(report.onlyTheirs, report.onlyTheirsCount, t.emptySide),
    mine: () => side(report.onlyMine, report.onlyMineCount, t.emptySide),
    topics: () =>
      topics.shared.length + topics.mostlyMine.length + topics.mostlyTheirs.length === 0 ? (
        <EmptyLine text={t.emptyTopics} />
      ) : (
        <div className="flex min-w-0 flex-col gap-8">
          {topicSection(copy.sharedTopics, topics.shared)}
          {topicSection(copy.topicsOf(me), topics.mostlyMine)}
          {topicSection(copy.topicsOf(twin), topics.mostlyTheirs)}
        </div>
      ),
    summary: () => (
      <div className="flex min-w-0 flex-col gap-3.5">
        <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 border-0 p-0">
          <legend className="sr-only">{t.format}</legend>
          {TASTE_TWIN_SUMMARY_FORMATS.map((value) => (
            <label
              key={value}
              className="flex min-h-7 cursor-pointer items-center gap-2 text-[13px] text-[var(--ink)]"
            >
              <input
                type="radio"
                name={`${id}-format`}
                value={value}
                checked={format === value}
                onChange={() => setFormat(value)}
                data-testid={`taste-twin-format-${value}`}
                className="m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
              />
              {t.formats[value]}
            </label>
          ))}
        </fieldset>
        <div className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Option
            name="logins"
            label={t.includeLogins}
            hint={t.includeLoginsHint}
            checked={includeLogins}
            onChange={setIncludeLogins}
          />
          <Option
            name="local"
            label={t.includeLocal}
            hint={t.includeLocalHint}
            checked={includeLocalOnly}
            onChange={setIncludeLocalOnly}
          />
        </div>
        <pre
          tabIndex={0}
          role="region"
          aria-label={t.preview}
          data-testid="taste-twin-preview"
          className="m-0 max-h-[48vh] min-h-[180px] min-w-0 overflow-y-auto whitespace-pre-wrap rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] leading-[1.6] text-[var(--ink)] [overflow-wrap:anywhere]"
        >
          {text}
        </pre>
      </div>
    ),
  };

  const failed = status === "copyFailed" || status === "downloadFailed" || status === "queueFull";
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3
            data-step-focus
            tabIndex={-1}
            className="heading-section m-0 min-w-0 outline-none [overflow-wrap:anywhere]"
          >
            {me} × {twin}
          </h3>
          <button type="button" onClick={onBack} data-testid="taste-twin-back" className={`btn-ghost h-8 ${TOUCH}`}>
            <ArrowLeft size={14} aria-hidden="true" />
            {t.again}
          </button>
        </div>
        <Score report={report} copy={copy} count={count} me={me} twin={twin} />
        {notes.length > 0 && (
          <p data-testid="taste-twin-notes" className={HINT}>
            {notes.join(" ")}
          </p>
        )}
        <div className="flex min-w-0 flex-col gap-3">
          <TabList<TasteTwinTab>
            ariaLabel={t.resultTabs}
            items={TABS.map((value) => ({
              id: value,
              label: t.tabs[value],
              badge: badges[value] !== undefined && (
                <span className="tabular text-[11.5px] text-[var(--ink-muted)]">{count(badges[value])}</span>
              ),
            }))}
            activeId={tab}
            onSelect={setTab}
            panelIdPrefix={id}
            className="flex flex-wrap gap-x-5 border-0 border-b border-solid border-[var(--divider)]"
          />
          <div {...tabPanelProps(id, tab)} className="flex min-w-0 flex-col gap-1">
            {panels[tab]()}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6">
        <p
          role="status"
          data-testid="taste-twin-status"
          className={`m-0 min-h-[18px] min-w-0 flex-1 basis-full text-[12px] leading-[1.5] sm:basis-0 ${
            failed ? "text-[var(--status-danger)]" : "text-[var(--ink-muted)]"
          }`}
        >
          {status && t[status]}
        </p>
        <button
          type="button"
          onClick={() => void copyText()}
          data-testid="taste-twin-copy"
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
          data-testid="taste-twin-download"
          className={`btn-primary h-9 max-sm:flex-1 ${TOUCH}`}
        >
          <DownloadSimple size={15} aria-hidden="true" />
          {t.download}
        </button>
      </div>
    </>
  );
}

function EmptyLine({ text }: { text: string }) {
  return (
    <p className="m-0 px-4 py-10 text-center text-[13px] leading-[1.6] text-[var(--ink-muted)]">{text}</p>
  );
}

/** `path` is a name the core accepted, so the address always stays on GitHub. */
function GithubLink({ path, label, opens }: { path: string; label: string; opens: string }) {
  return (
    <a
      href={`https://github.com/${path}`}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-w-0 max-w-full items-baseline gap-1 font-mono-code text-[13px] font-medium text-[var(--ink)] no-underline hover:underline ${FOCUS}`}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      <ArrowSquareOut size={12} aria-hidden="true" className="shrink-0 self-center text-[var(--ink-muted)]" />
      <span className="sr-only">({opens})</span>
    </a>
  );
}

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0">
      <p className="m-0 mb-1.5 flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className="min-w-0 text-[var(--ink-secondary)]">{label}</span>{" "}
        <span className="tabular shrink-0 font-semibold text-[var(--ink)]">{value}%</span>
      </p>
      <Bar ratio={value / 100} />
    </div>
  );
}

/** The number next to it says the same, so the bar itself is decoration. */
function Bar({ ratio, quiet = false }: { ratio: number; quiet?: boolean }) {
  return (
    <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-active)]">
      <div
        className={`h-full rounded-full ${quiet ? "bg-[var(--ink-faint)]" : "bg-[var(--ink-secondary)]"}`}
        style={{ width: `${Math.round(ratio * 100)}%` }}
      />
    </div>
  );
}

function Score({
  report,
  copy,
  count,
  me,
  twin,
}: {
  report: TasteTwinReport;
  copy: TasteTwinCopy;
  count: (value: number) => string;
  me: string;
  twin: string;
}) {
  if (report.score === null || report.level === null || report.starMatch === null) {
    return (
      <p data-testid="taste-twin-score" className="m-0 text-[13px] text-[var(--ink-muted)]">
        {copy.notComparable}
      </p>
    );
  }
  const remark = [report.topicMatch === null && copy.noTopics, report.smallSample && copy.smallSample]
    .filter(Boolean)
    .join(" ");
  return (
    <div
      data-testid="taste-twin-score"
      className="grid min-w-0 grid-cols-1 items-center gap-x-8 gap-y-4 rounded-[var(--radius-md)] border border-solid border-[var(--border)] bg-[var(--surface-subtle)] p-4 sm:grid-cols-[auto_minmax(0,1fr)]"
    >
      <div className="min-w-0">
        <p className="m-0 text-[12px] text-[var(--ink-muted)]">{copy.affinity}</p>
        <p className="tabular m-0 mt-1 text-[34px] font-semibold leading-none tracking-[-0.02em] text-[var(--ink)]">
          {report.score}
          <span className="text-[14px] font-medium tracking-normal text-[var(--ink-muted)]"> / 100</span>
        </p>
        <p className="m-0 mt-2 text-[13px] font-medium text-[var(--ink)]">{copy.levels[report.level]}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <Meter label={copy.starMatch} value={report.starMatch} />
        {report.topicMatch !== null && <Meter label={copy.topicMatch} value={report.topicMatch} />}
        <p className="tabular m-0 text-[12px] leading-[1.5] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
          {copy.sharedRepos} {count(report.sharedCount)} · {me} {count(report.mineCount)} · {twin}{" "}
          {count(report.theirsCount)}
        </p>
        {remark && <p className="m-0 text-[12px] leading-[1.5] text-[var(--ink-muted)]">{remark}</p>}
      </div>
    </div>
  );
}

function TopicRow({ topic, me, twin }: { topic: TasteTwinTopic; me: string; twin: string }) {
  const percent = (share: number) => `${Math.round(share * 100)}%`;
  return (
    <li data-testid="taste-twin-topic" className="min-w-0">
      <p className="m-0 font-mono-code text-[12.5px] text-[var(--ink)] [overflow-wrap:anywhere]">
        #{topic.topic}
      </p>
      <div className="mt-1.5 grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 text-[12px] text-[var(--ink-muted)]">
        {(
          [
            [me, topic.mineShare, false],
            [twin, topic.theirsShare, true],
          ] as const
        ).map(([who, share, quiet]) => (
          <div key={String(quiet)} className="min-w-0">
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">{who}</span>
              <span className="tabular shrink-0">{percent(share)}</span>
            </div>
            <Bar ratio={share} quiet={quiet} />
          </div>
        ))}
      </div>
    </li>
  );
}

function Option({
  name,
  label,
  hint,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-describedby={`${id}-hint`}
        data-testid={`taste-twin-include-${name}`}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
      />
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block cursor-pointer text-[13px] font-medium text-[var(--ink)] [overflow-wrap:anywhere]"
        >
          {label}
        </label>
        <p id={`${id}-hint`} className={HINT}>
          {hint}
        </p>
      </div>
    </div>
  );
}
