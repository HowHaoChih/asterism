/**
 * Gist sync: find the private Gist of the account, see what differs, then merge, overwrite or
 * apply it. Without one, create it.
 *
 * The dialog holds no rules of its own. The owner compares and syncs; nothing is written before the
 * reader confirms a direction, and notes that would be replaced need a second, explicit yes.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowSquareOut,
  Check,
  Copy,
  LinkBreak,
  Warning,
  X,
} from "@phosphor-icons/react";
import {
  PREFERENCE_KEYS,
  preferenceLabel,
  type GistConflictChoice,
  type GistSyncChange,
  type GistSyncComparison,
  type GistSyncEvent,
  type GistSyncDifference,
  type PreferenceKey,
  type SupportedLocale,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import type {
  GistStudioDone,
  GistStudioErrorCode,
  GistStudioFailure,
  GistStudioMode,
  GistStudioOnlyCode,
  GistStudioOutdated,
  GistStudioPreview,
  GistSyncRequest,
} from "../store/gistStudio";
import { GistConflictList } from "./GistConflictList";
import { GistSyncHistory } from "./GistSyncHistory";
import { GIST_JOURNAL_STRINGS } from "./gistJournalStrings";
import { gistProblem, GIST_ONBOARDING_STRINGS } from "./gistOnboardingStrings";
import type { GistCreateStatus } from "../store/gistCreateRecovery";
import type { GistDiscoveryResult } from "../store/gistStudioAccess";
import { currentSearch, SUPERSEDED, type GistSearchResult } from "./gistSearch";
import {
  GistCandidates,
  GistReferenceForm,
  GistStartState,
  GistUploadContent,
  type GistStartView,
} from "./GistStartStep";
import { GIST_SYNC_STRINGS, type GistSyncStrings } from "./gistSyncStrings";
import { BUTTON, CARD, FOCUS_RING, HINT, Notice, SMALL_BUTTON, TITLE } from "./gistDialogParts";

/** Sentences the Settings page already has. */
export interface GistSyncSharedCopy {
  safety: string;
  visibility: string;
  open: string;
  lastSync: string;
  /** For every code the dialog does not explain itself. */
  error: (code: Exclude<GistStudioErrorCode, GistStudioOnlyCode>) => string;
}

export interface GistSyncDialogProps {
  locale: SupportedLocale;
  shared: GistSyncSharedCopy;
  /** The id of the linked gist. */
  linkedId?: string;
  hasAuth: boolean;
  /** Changes with every sign-in. A failure of an earlier one is not shown to the next. */
  session?: AbortSignal;
  authorization?: string;
  /** Signed in with GitHub instead of a token that was typed in. */
  oauth?: boolean;
  /** Signing in works right here, without a setup. */
  canSignIn?: boolean;
  /** A gist the reader has picked already; it is compared as soon as the search confirms it. */
  initialGistId?: string;
  autoSync?: ReactNode;
  history?: readonly GistSyncEvent[];
  /** Opens the dialog on the sync log. */
  showHistory?: boolean;
  /** The account has not written to the linked gist yet, so it may belong to another one. */
  verifyWrite?: boolean;
  /** What a new gist would hold; every row counts as only here. */
  content: GistSyncComparison;
  /** Whether a gist may be created, read on every render. */
  creationStatus?: () => GistCreateStatus;
  /** Lists the sync gists of the account. Changes nothing. `accepted`: the yes it checks before a creation. */
  onFind: (accepted?: string) => Promise<GistSearchResult>;
  onPreview: (gistId?: string) => Promise<GistStudioPreview | GistStudioFailure>;
  /** What the reader may agree to now, after a creation without a clear answer. */
  creationAttempt?: () => string | null;
  /** `acceptedAttempt`: the one the reader agreed to. */
  onCreate: (acceptedAttempt?: string) => Promise<GistStudioDone | GistStudioFailure>;
  onSync: (request: GistSyncRequest) => Promise<GistStudioDone | GistStudioFailure | GistStudioOutdated>;
  onUnlink: () => Promise<{ ok: true } | GistStudioFailure>;
  onOpenGithubSettings: () => void;
  onSignIn: () => void;
  onClose: () => void;
}

const MODES: readonly GistStudioMode[] = ["merge", "push", "pull"];
const CHANGES: readonly GistSyncChange[] = ["local_only", "remote_only", "changed", "conflict"];
const COUNTS = {
  local_only: "localOnly",
  remote_only: "remoteOnly",
  changed: "changed",
  conflict: "conflicts",
} as const satisfies Record<GistSyncChange, keyof GistSyncComparison["totals"]>;
const MAX_ROWS = 100;
const SIGN_IN_NEEDED: GistStudioFailure = { ok: false, code: "gist_sync.unauthorized" };
const mayHaveArrived = ({ code }: { code: string }) => code === "gist_sync.upload_unknown" || code === "unknown";
/** An upload that may have arrived although the sign-in is still the same. */
interface UncertainUpload {
  result: GistStudioFailure;
  session?: AbortSignal;
  gistId: string;
  found?: GistDiscoveryResult;
}

const BODY =
  "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-4 pt-3 sm:px-6 sm:pt-1";
const FOOTER =
  "flex shrink-0 flex-col gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:flex-row sm:justify-end sm:px-6";
type Busy = "find" | "compare" | "create" | "sync" | "unlink";

export function GistSyncDialog({
  locale,
  shared,
  linkedId,
  hasAuth,
  session,
  authorization,
  oauth = false,
  canSignIn = false,
  initialGistId,
  autoSync,
  history = [],
  showHistory,
  verifyWrite,
  content,
  creationStatus = () => "clear",
  creationAttempt = () => null,
  onFind,
  onPreview,
  onCreate,
  onSync,
  onUnlink,
  onOpenGithubSettings,
  onSignIn,
  onClose,
}: GistSyncDialogProps) {
  const t = GIST_SYNC_STRINGS[locale];
  const s = GIST_ONBOARDING_STRINGS[locale];
  const id = useId();
  // What happens on opening is known before the first paint.
  const [busy, setBusy] = useState<Busy | null>(
    !hasAuth ? null : linkedId && !verifyWrite ? "compare" : "find",
  );
  const [lastSearch, setSearch] = useState<GistSearchResult | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [appeared, setAppeared] = useState(false);
  /** The search the compared gist was picked from. */
  const [found, setFound] = useState<GistDiscoveryResult>();
  /** What the reader agreed to. A newer attempt or another search needs another yes. */
  const [accepted, setAccepted] = useState<string | null>(null);
  /** Whether a gist might be created when the reader asked for it. */
  const [asked, setAsked] = useState<{ status: GistCreateStatus; attempt: string | null }>({ status: "clear", attempt: null });
  const [lastFailure, setFailure] = useState<{ result: GistStudioFailure; session?: AbortSignal } | null>(null);
  const failure = lastFailure?.session === session ? (lastFailure?.result ?? null) : null;
  const [lastUpload, setLastUpload] = useState<UncertainUpload | null>(null);
  const boundary = useMemo(() => ({ session, authorization }), [session, authorization]);
  const [shown, setPreview] = useState<{ value: GistStudioPreview; boundary: typeof boundary } | null>(null);
  const preview = hasAuth && !session?.aborted && shown?.boundary === boundary ? shown.value : null;
  const [outdated, setOutdated] = useState(false);
  const [mode, setMode] = useState<GistStudioMode>("merge");
  const [acknowledged, setAcknowledged] = useState(false);
  const [choices, setChoices] = useState<Record<string, GistConflictChoice>>({});
  const [finished, setDone] = useState<{ value: GistStudioDone; boundary: typeof boundary } | null>(null);
  const done = hasAuth && !session?.aborted && finished?.boundary === boundary ? finished.value : null;
  const [unlinked, setUnlinked] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  const started = useRef(false);
  const syncing = useRef(false);

  // A running write is not left alone: its result would have nowhere to go.
  const writing = busy !== null && busy !== "compare" && busy !== "find";
  const close = () => {
    if (!writing) onClose();
  };
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: close });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const show = useCallback((next: GistStudioPreview, isOutdated: boolean) => {
    setPreview({ value: next, boundary });
    setOutdated(isOutdated);
    setMode("merge");
    setAcknowledged(false);
    setChoices({});
  }, [boundary]);

  /** One task at a time; a result that comes after the dialog was closed is dropped. */
  const perform = useCallback(
    async <T extends { ok: true } | GistStudioPreview>(
      kind: Busy,
      task: () => Promise<T | GistStudioFailure | GistStudioOutdated>,
      onSuccess: (result: T) => void,
    ) => {
      setBusy(kind);
      setFailure(null);
      setUnlinked(false);
      const result = await task().catch((): GistStudioFailure => ({ ok: false, code: "unknown" }));
      if (!mounted.current) return;
      setBusy(null);
      if (!("ok" in result) || result.ok) onSuccess(result as T);
      else if (result.code === "outdated") show(result.preview, true);
      else if (result.code === "gist_sync.superseded" || result.code === "gist_sync.write_unconfirmed") {
        // The account or the data was replaced: what is on screen no longer belongs to it.
        setPreview(null);
        setSearch(result);
      }
      else if (kind === "sync" && mayHaveArrived(result)) {
        // The comparison, and the yes given for it, are from before the upload.
        setPreview(null);
        setSearch(result);
      }
      else setFailure({ result, session });
    },
    [session, show],
  );

  const compare = useCallback(
    (gistId?: string, batch?: GistDiscoveryResult) =>
      perform(
        "compare",
        // The candidate of an earlier account must not even be read as the next one.
        async () => (batch && !batch.isCurrent() ? SUPERSEDED : onPreview(gistId)),
        (next: GistStudioPreview) => {
          setFound(batch);
          show(next, false);
        },
      ),
    [onPreview, perform, show],
  );

  const find = useCallback(
    async (kind: "find" | "create" = "find"): Promise<GistSearchResult | null> => {
      setBusy(kind);
      setFailure(null);
      setAppeared(false);
      const result = await onFind(kind === "create" ? (accepted ?? undefined) : undefined).catch((): GistStudioFailure => ({ ok: false, code: "unknown" }));
      if (!mounted.current) return null;
      setBusy(null);
      return result;
    },
    [accepted, onFind],
  );

  /** Looks for what can be compared, and compares it when there is no choice left to make. */
  const begin = useCallback(
    async (linked?: string, picked?: string) => {
      // Written to from here before, so it is known to belong to this account.
      if (linked && !verifyWrite) return compare();
      const result = await find();
      if (!result) return;
      setSearch(result);
      setAccepted(null);
      const wanted = linked ?? picked;
      if (!result.ok || !result.gists.some((gist) => gist.id === wanted)) return;
      await (linked ? compare() : compare(wanted, result));
    },
    [compare, find, verifyWrite],
  );

  // Reading changes nothing, so it does not wait for a click.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (hasAuth) void begin(linkedId, initialGistId);
  }, [begin, hasAuth, initialGistId, linkedId]);

  const uploadShown = lastUpload !== null && lastSearch === lastUpload.result;
  // The next account learns nothing about the upload of the one before.
  const sameReader = hasAuth && !session?.aborted && failure?.code !== "gist_sync.wrong_owner";
  const uncertain = uploadShown && sameReader && lastUpload.session === session ? lastUpload : null;
  const search = uploadShown && !uncertain ? SUPERSEDED : currentSearch(lastSearch);
  // While a creation runs its outcome is open anyway; that is no news yet.
  const { status: creation, attempt } = busy === "create" ? asked : { status: creationStatus(), attempt: creationAttempt() };
  const createAnyway = attempt !== null && accepted === attempt;
  const unsure = creation !== "clear";
  const gists = search?.ok ? search.gists : [];
  const chosenGist = gists.find((gist) => gist.id === selected) ?? gists[0];
  // The failure that keeps this step from going on; others are shown beside what still works.
  const unusable = search?.ok === false ? search : null;
  // A refusal also ends the search it came after. What GitHub said then counts, not the old search.
  const oldPreview = (shown && !preview) || (finished && !done);
  const blocker = linkedId || (unusable && lastSearch?.ok)
    ? (failure ?? unusable ?? (oldPreview && !search ? SUPERSEDED : null))
    : unusable;
  // A refused upload ends its comparison too, but not what the merge did on this device before it.
  const kept = uncertain?.result.local ?? blocker?.local;
  const neverSent = shown && !preview && !finished && blocker?.code === "gist_sync.network_error";
  const view: GistStartView = !hasAuth
    ? "signIn"
    : busy === "find"
      ? "searching"
      : linkedId
        ? blocker
          ? "failed"
          : search?.ok && busy === null
            ? "foreign"
            : "comparing"
        : blocker
          ? "failed"
          : !search
            ? "searching"
            : gists.length === 0
              ? unsure && attempt === null
                ? "unsure"
                : "none"
              : gists.length === 1
                ? "one"
                : "many";

  const step = done ? "done" : preview ? "preview" : "start";
  const lastStep = useRef(step);
  useEffect(() => {
    const moved = lastStep.current !== step;
    lastStep.current = step;
    // The control that led here is gone with its step, or with the state it belonged to.
    if (moved || !panelRef.current?.contains(document.activeElement)) headingRef.current?.focus();
    // A failure can replace the button that was pressed while everything else stays.
  }, [failure, panelRef, step, view]);

  const create = async () => {
    setAsked({ status: creation, attempt });
    // Another device may have created one since, or an earlier try whose answer got lost.
    const result = await find("create");
    if (!result) return;
    const status = creationStatus();
    setSearch(result);
    const mayCreate = status === "clear" || (accepted !== null && creationAttempt() === accepted);
    if (!result.ok || result.gists.length > 0 || !mayCreate) {
      setAppeared(result.ok && result.gists.length > 0);
      return;
    }
    await perform("create", () => onCreate(status === "clear" ? undefined : accepted!), (value: GistStudioDone) => setDone({ value, boundary }));
    // A yes is good for one try.
    setAccepted(null);
  };
  const sync = async (request: GistSyncRequest) => {
    // One yes is one upload, however often it is pressed.
    if (syncing.current) return;
    syncing.current = true;
    await perform(
      "sync",
      async () => {
        const result = await onSync(request).catch((): GistStudioFailure => ({ ok: false, code: "unknown" }));
        if (!result.ok && result.code !== "outdated" && mayHaveArrived(result)) {
          setLastUpload({ result, session, gistId: request.preview.gistId, found: request.found });
        }
        return result;
      },
      (value: GistStudioDone) => setDone({ value, boundary }),
    );
    syncing.current = false;
  };
  /** Only reads: the same gist is compared again, through a new search when it came from one. */
  const compareUncertain = ({ gistId, found: batch }: UncertainUpload) =>
    void (linkedId ? begin(linkedId) : batch ? begin(undefined, gistId) : compare(gistId));
  const unlink = () =>
    void perform("unlink", onUnlink, () => {
      setPreview(null);
      setSearch(null);
      setUnlinked(true);
      void begin();
    });

  const errorText = (code: GistStudioErrorCode) => {
    const kind = gistProblem(code);
    // Advice about tokens is no help to someone who signed in without one.
    const plain = kind === "rateLimit" || kind === "offline" || kind === "account" || (oauth && kind !== "other");
    if (code === "gist_sync.upload_unknown") return t.uploadUnknownHint;
    if (code === "gist_sync.storage_unreadable") return t.storageUnreadable;
    return plain ? s.problems[kind] : code === "gist_sync.not_writable" ? t.notWritable : shared.error(code);
  };
  // The state itself says what an unclear creation means.
  const problem = failure && failure.code !== "gist_sync.create_unknown" && (preview || failure !== blocker) && (
    <Notice tone="danger" testId="gist-sync-problem">
      <p className="m-0">{errorText(failure.code)}</p>
      {preview && failure.code === "gist_sync.network_error" && <p className="m-0 mt-1">{t.notSent}</p>}
      {failure.local && <p className="m-0 mt-1">{t.local[failure.local]}</p>}
    </Notice>
  );
  const device = canSignIn && (oauth || !hasAuth);
  /** The main action when only another sign-in or more permission helps. */
  const access = (failed: GistStudioFailure | null) => {
    const kind = failed && gistProblem(failed.code);
    if (kind !== "signIn" && kind !== "permission" && kind !== "notWritable" && kind !== "account") return null;
    return (
      <button
        type="button"
        data-testid="gist-sync-fix-token"
        onClick={device ? onSignIn : onOpenGithubSettings}
        className={`btn-primary ${BUTTON}`}
      >
        {!device ? t.openGithub : kind === "permission" ? s.authorize : s.signInAgain}
      </button>
    );
  };

  const heading = (text: string) => (
    <h3 ref={headingRef} tabIndex={-1} className={`${TITLE} outline-none`}>
      {text}
    </h3>
  );

  const log = (linkedId || history.length > 0) && (
    <GistSyncHistory locale={locale} history={history} initiallyOpen={showHistory} errorText={errorText} />
  );

  let body: ReactNode;
  let footer: ReactNode;
  /** Said once by a screen reader when the state of the first step changes. */
  let announced = "";
  if (done) {
    const { device, gist, stored, mode: way } = done;
    const partly = !stored && (way === "merge" || way === "pull") ? way : null;
    body = (
      <div className={BODY} data-testid="gist-sync-done">
        <div className="flex items-start gap-2">
          {partly
            ? <Warning size={16} weight="fill" aria-hidden className="mt-0.5 shrink-0 text-[var(--status-warn)]" />
            : <Check size={16} weight="bold" aria-hidden className="mt-0.5 shrink-0 text-[var(--status-ok)]" />}
          {heading(partly ? t.notKept[partly] : way === "create" ? t.created : t.modes[way].done)}
        </div>
        {way !== "create" && !partly && <Effects t={t} device={device} gist={gist} />}
        {partly && (
          <Notice tone="danger" testId="gist-sync-not-stored">
            {t.local[done.local ?? "unknown"]}
          </Notice>
        )}
        <LinkedGist t={t} shared={shared} gistId={done.gistId} />
        {autoSync}
        {log}
        {done.mode === "create" && <p className={HINT}>{t.nextDevice}</p>}
      </div>
    );
    footer = (
      <button
        type="button"
        data-testid="gist-sync-finish"
        onClick={onClose}
        className={`btn-primary ${BUTTON}`}
      >
        {t.done}
      </button>
    );
  } else {
    const linkedPanel = linkedId && (
      <LinkedGist
        t={t}
        shared={shared}
        gistId={linkedId}
        lastSync={shared.lastSync}
        busy={busy !== null}
        onUnlink={unlink}
      />
    );
    if (preview) {
      const { comparison } = preview;
      const linkOnly = comparison.identical && !preview.linked;
      const verify = comparison.identical && preview.linked && verifyWrite;
      // Nothing to merge, so the gist does not have to be written to be linked.
      const chosen = verify ? "merge" : comparison.identical ? "pull" : mode;
      const outcome = preview.outcomes[chosen];
      const atRisk = outcome.atRisk;
      const conflicts = chosen === "merge" ? preview.conflicts : [];
      const oneSided = conflicts.filter((row) => {
        const choice = choices[`${row.section}\n${row.key}`];
        return choice !== undefined && choice !== "both";
      }).length;
      body = (
        <div className={BODY} data-testid="gist-sync-preview" aria-busy={busy !== null}>
          {outdated && (
            <Notice tone="warn" testId="gist-sync-outdated">
              {t.outdated}
            </Notice>
          )}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              {heading(t.compareTitle)}
              <button
                type="button"
                data-testid="gist-sync-compare-again"
                disabled={busy !== null}
                onClick={() => {
                  if (preview.linked) void compare();
                  else {
                    setPreview(null);
                    setFailure(null);
                  }
                }}
                className={`btn-ghost ${SMALL_BUTTON}`}
              >
                {preview.linked ? t.compareAgain : t.otherGist}
              </button>
            </div>
            <p className={HINT}>
              {!preview.linked && (
                <span className="font-mono-code [overflow-wrap:anywhere]">{preview.gistId} · </span>
              )}
              {t.gistDate(new Date(preview.remoteUpdatedAt).toLocaleString(locale))}
            </p>
            {comparison.identical ? (
              <p
                data-testid="gist-sync-identical"
                className="m-0 mt-3 flex items-start gap-2 text-[12.5px] leading-[1.6]"
              >
                <Check size={15} weight="bold" aria-hidden className="mt-0.5 shrink-0 text-[var(--status-ok)]" />
                {t.identical}
              </p>
            ) : (
              <Comparison t={t} locale={locale} comparison={comparison} />
            )}
          </section>
          {!comparison.identical && (
            <>
              <fieldset className="m-0 min-w-0 border-0 p-0" disabled={busy !== null}>
                <legend className={`${TITLE} mb-2 p-0`}>{t.direction}</legend>
                <div className="flex flex-col gap-1.5">
                  {MODES.map((option) => (
                    <label
                      key={option}
                      data-testid={`gist-sync-mode-${option}`}
                      className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border border-solid px-3 py-2.5"
                      style={{
                        borderColor: option === mode ? "var(--accent)" : "var(--border)",
                        background: option === mode ? "var(--surface-active)" : undefined,
                      }}
                    >
                      <input
                        type="radio"
                        name={`${id}-mode`}
                        value={option}
                        checked={option === mode}
                        aria-describedby={`${id}-${option}-hint`}
                        onChange={() => {
                          setMode(option);
                          setAcknowledged(false);
                        }}
                        className={`m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
                      />
                      <span className="min-w-0 flex-1 text-[12.5px] leading-[1.5]">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-[var(--ink)]">
                          {t.modes[option].label}
                          {option === "merge" && <span className="badge-subtle">{t.recommended}</span>}
                        </span>
                        <span id={`${id}-${option}-hint`} className="block text-[var(--ink-secondary)]">
                          {t.modes[option].hint}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {conflicts.length > 0 && (
                <GistConflictList
                  locale={locale}
                  conflicts={conflicts}
                  choices={choices}
                  disabled={busy !== null}
                  onChange={setChoices}
                />
              )}
              <section>
                <h3 className={`${TITLE} mb-2`}>{t.result}</h3>
                {oneSided > 0 ? (
                  // The counts were worked out for keeping both.
                  <p data-testid="gist-sync-chosen" className={HINT}>
                    {GIST_JOURNAL_STRINGS[locale].chosen(oneSided)}
                  </p>
                ) : (
                  <Effects t={t} device={outcome.device} gist={outcome.gist} />
                )}
                {outcome.leftOut > 0 && (
                  <p data-testid="gist-sync-left-out" className={`${HINT} mt-2`}>
                    {t.leftOut(outcome.leftOut)}
                  </p>
                )}
              </section>
            </>
          )}
          {atRisk.length > 0 && (
            <Notice tone="warn" testId="gist-sync-at-risk">
              <p id={`${id}-risk`} className="m-0 font-medium">
                {t.risk[chosen](atRisk.length)}
              </p>
              <ul className="m-0 mt-1 list-none p-0">
                {atRisk.slice(0, MAX_ROWS).map((note) => (
                  <li key={`${note.section} ${note.key}`} className="[overflow-wrap:anywhere]">
                    {note.repo}
                    {note.section === "readingQueue" && ` · ${t.goal}`}
                  </li>
                ))}
                {atRisk.length > MAX_ROWS && <li>{t.more(atRisk.length - MAX_ROWS)}</li>}
              </ul>
              <label className="mt-2 flex cursor-pointer items-start gap-2.5 text-[var(--ink)] [@media(hover:none)]:min-h-11 [@media(hover:none)]:py-2">
                <input
                  type="checkbox"
                  data-testid="gist-sync-acknowledge"
                  checked={acknowledged}
                  disabled={busy !== null}
                  aria-describedby={`${id}-risk`}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                  className={`m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
                />
                {t.acknowledge}
              </label>
            </Notice>
          )}
          {problem}
          {linkedPanel}
          {linkedId && autoSync}
          {log}
        </div>
      );
      footer =
        comparison.identical && !linkOnly && !verify ? (
          <button
            type="button"
            data-testid="gist-sync-finish"
            onClick={close}
            className={`btn-primary ${BUTTON}`}
          >
            {t.done}
          </button>
        ) : (
          <>
            <button
              type="button"
              data-testid="gist-sync-cancel"
              disabled={writing}
              onClick={close}
              // The full page of a phone has its close button in reach already.
              className={`btn-secondary max-sm:hidden! ${BUTTON}`}
            >
              {t.cancel}
            </button>
            {access(failure) ?? (
              <button
                type="button"
                data-testid="gist-sync-confirm"
                disabled={busy !== null || (atRisk.length > 0 && !acknowledged)}
                onClick={() => void sync({ preview, mode: chosen, acknowledged, choices, found })}
                className={`btn-primary ${BUTTON}`}
              >
                {linkOnly ? t.link : t.modes[chosen].confirm}
              </button>
            )}
          </>
        );
    } else {
      // Chinese and Japanese sentences follow each other without one.
      const space = locale === "en" || locale === "ko" ? " " : "";
      const titles: Record<GistStartView, [title: string, hint?: string]> = {
        signIn: [s.signInTitle, canSignIn ? s.signIn : s.signInWithToken],
        searching: [s.searching],
        comparing: [t.comparing],
        one: [s.foundOne, s.previewHint],
        many: [s.foundMany, s.chooseHint + space + s.previewHint],
        none: [s.noneTitle, s.noneHint],
        unsure: [s.unsureTitle, creation === "locked" ? s.unsureLocked : creation === "unnamed" ? s.unsureUnnamed : s.unsureHint],
        foreign: [s.foreignTitle, s.foreignHint],
        failed: [uncertain ? t.uploadUnknown : linkedId ? s.compareFailed : s.searchFailed, blocker ? errorText(blocker.code) : undefined],
      };
      const [title, hint] = titles[view];
      announced = title;
      const ready = view === "one" || view === "many" || view === "none";
      body = (
        <div className={BODY} data-testid="gist-sync-start" aria-busy={busy !== null}>
          {unlinked && (
            <p role="status" data-testid="gist-sync-unlinked" className="m-0 text-[12.5px] leading-[1.6]">
              {t.unlinked}
            </p>
          )}
          {appeared && (
            <p role="status" data-testid="gist-sync-appeared" className="m-0 text-[12.5px] leading-[1.6]">
              {s.appeared}
            </p>
          )}
          <GistStartState view={view} title={title} hint={hint} headingRef={headingRef} />
          {(view === "one" || view === "many") && (
            <GistCandidates
              s={s}
              locale={locale}
              gists={gists}
              selected={chosenGist.id}
              disabled={busy !== null}
              onSelect={setSelected}
            />
          )}
          {view === "none" && (
            <GistUploadContent
              t={t}
              locale={locale}
              content={content}
              privacy={shared.safety + space + shared.visibility}
            />
          )}
          {view === "none" && unsure && (
            <Notice tone="warn" testId="gist-sync-unsure">
              <p id={`${id}-unsure`} className="m-0">
                {creation === "legacy" ? s.legacyNone : s.unsureNone}
              </p>
              <a
                href="https://gist.github.com/mine"
                target="_blank"
                rel="noopener noreferrer"
                className={`btn-ghost mt-1 max-w-full whitespace-normal no-underline ${SMALL_BUTTON}`}
              >
                {s.checkGithub}
                <ArrowSquareOut size={13} aria-hidden className="shrink-0" />
              </a>
              <label className="mt-1 flex cursor-pointer items-start gap-2.5 [@media(hover:none)]:min-h-11 [@media(hover:none)]:py-2">
                <input
                  type="checkbox"
                  data-testid="gist-sync-create-anyway"
                  checked={createAnyway}
                  disabled={busy !== null}
                  aria-describedby={`${id}-unsure`}
                  onChange={(event) => setAccepted(event.target.checked ? attempt : null)}
                  className={`m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${FOCUS_RING}`}
                />
                {creation === "legacy" ? s.legacyCreate : s.createAnyway}
              </label>
            </Notice>
          )}
          {kept && view === "failed" && (
            <Notice tone={kept === "all" ? "warn" : "danger"} testId="gist-sync-local">
              {t.local[kept]}
            </Notice>
          )}
          {view === "failed" && neverSent && (
            <Notice tone="warn" testId="gist-sync-not-sent">
              {t.notSentCompare}
            </Notice>
          )}
          {problem}
          {(ready || view === "unsure" || (view === "failed" && !linkedId)) && (
            <GistReferenceForm t={t} s={s} disabled={busy !== null} onCompare={(gistId) => void compare(gistId)} />
          )}
          {view !== "searching" && view !== "comparing" && view !== "foreign" && linkedPanel}
          {log}
        </div>
      );
      const main = (testId: string, label: string, onClick: () => void) => (
        <button
          // A press meant for one action never lands on the next one.
          key={testId}
          type="button"
          data-testid={`gist-sync-${testId}`}
          disabled={busy !== null}
          onClick={onClick}
          className={`btn-primary ${BUTTON}`}
        >
          {label}
        </button>
      );
      const action =
        view === "signIn"
          ? main("open-github", device ? s.signInAction : t.openGithub, device ? onSignIn : onOpenGithubSettings)
          : view === "searching" || view === "comparing"
            ? null
            : (access(view === "unsure" && creation === "unnamed" ? SIGN_IN_NEEDED : (blocker ?? failure)) ??
              (view === "failed"
                ? uncertain
                  ? main("retry", t.compareAgain, () => compareUncertain(uncertain))
                  : neverSent
                    ? main("retry", t.compareAgain, () => void begin(linkedId, shown.value.gistId))
                    : main("retry", s.retry, () => void begin(linkedId, initialGistId))
                : view === "foreign"
                  ? main("relink", s.foreignAction, unlink)
                  : view === "unsure" || (view === "none" && unsure && !createAnyway)
                    ? main("retry", s.searchAgain, () => void begin())
                    : view === "none"
                      ? main("create", busy === "create" ? t.creating : t.create, () => void create())
                      : main("preview-gist", s.preview, () => void compare(chosenGist.id, search?.ok ? search : undefined))));
      footer = action && (
        <>
          {/* Its text sends the reader here, and reading needs no permission to write. */}
          {view === "failed" && linkedId && kept && access(blocker) && (
            <button
              type="button"
              data-testid="gist-sync-compare-again"
              disabled={busy !== null}
              onClick={() => void begin(linkedId)}
              className={`btn-secondary ${BUTTON}`}
            >
              {t.compareAgain}
            </button>
          )}
          {action}
        </>
      );
    }
  }

  const working =
    busy === "sync" || busy === "create" ? t.working : busy === "compare" && view !== "comparing" ? t.comparing : "";

  return createPortal(
    <div
      // A full page on a phone, whose colour also fills the safe areas around it.
      className="fixed inset-0 z-50 flex items-center justify-center max-sm:bg-[var(--surface-elevated)] sm:p-6"
      lang={locale}
    >
      <div className="drawer-backdrop fixed inset-0 max-sm:hidden" onClick={close} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="gist-sync-dialog"
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden max-sm:h-full max-sm:max-w-none max-sm:rounded-none! max-sm:shadow-none!"
      >
        <div className="flex min-h-12 shrink-0 items-center gap-3 pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            data-testid="gist-sync-close"
            disabled={writing}
            onClick={close}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        {body}
        <p
          role="status"
          data-testid="gist-sync-status"
          className={
            announced && !working
              ? "sr-only"
              : "m-0 shrink-0 px-4 text-[12.5px] leading-[1.6] text-[var(--ink-secondary)] sm:px-6 [&:not(:empty)]:pb-3"
          }
        >
          {working || announced}
        </p>
        {footer && <div className={FOOTER}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** The two sides before a decision, by section. */
function Comparison({
  t,
  locale,
  comparison,
}: {
  t: GistSyncStrings;
  locale: SupportedLocale;
  comparison: GistSyncComparison;
}) {
  const { differences, sections, totals } = comparison;
  const labelOf = ({ section, key, label }: GistSyncDifference) =>
    section === "preferences" && (PREFERENCE_KEYS as readonly string[]).includes(key)
      ? preferenceLabel(key as PreferenceKey, locale)
      : label || t.sections[section];
  return (
    <>
      {/* Beside a notch, equal columns are too narrow for the longest names; there the content decides. */}
      <div className="@container mt-3">
        <table
          data-testid="gist-sync-table"
          className="w-full table-auto border-collapse text-[12.5px] leading-[1.4] @min-[340px]:table-fixed"
        >
          <thead>
            <tr className="align-bottom text-[11.5px] text-[var(--ink-muted)]">
              <th scope="col" className="w-[34%] py-1.5 pr-2 text-left font-medium">
                {t.section}
              </th>
              {CHANGES.map((change) => (
                <th key={change} scope="col" className="py-1.5 pl-1.5 text-right font-medium">
                  {t.changes[change]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sections
              .filter((row) => CHANGES.some((change) => row[COUNTS[change]] > 0))
              .map((row) => (
                <tr
                  key={row.section}
                  data-section={row.section}
                  className="border-0 border-t border-solid border-[var(--divider)]"
                >
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal text-[var(--ink)]">
                    {t.sections[row.section]}
                  </th>
                  {CHANGES.map((change) => {
                    const count = row[COUNTS[change]];
                    const alert = change === "conflict" && count > 0;
                    return (
                      <td
                        key={change}
                        data-change={change}
                        className={`tabular py-1.5 pl-1.5 text-right ${alert ? "font-semibold" : ""}`}
                        style={{
                          color: alert ? "var(--status-warn)" : count > 0 ? "var(--ink)" : "var(--ink-muted)",
                        }}
                      >
                        {count.toLocaleString(locale)}
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {totals.conflicts > 0 && (
        <p data-testid="gist-sync-conflict-hint" className={`${HINT} mt-2`}>
          {t.conflictHint}
        </p>
      )}
      <details className="mt-1" data-testid="gist-sync-differences">
        <summary
          className={`cursor-pointer py-1 text-[12.5px] text-[var(--ink-secondary)] [@media(hover:none)]:py-3 ${FOCUS_RING}`}
        >
          {t.differences(differences.length)}
        </summary>
        <ul className={`${CARD} m-0 mt-1 list-none divide-y divide-[var(--divider)] p-0`}>
          {differences.slice(0, MAX_ROWS).map((row) => (
            <li
              key={`${row.section} ${row.key}`}
              className="flex items-baseline justify-between gap-3 px-3 py-1.5 text-[12.5px] leading-[1.5]"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="text-[var(--ink)]">{labelOf(row)}</span>{" "}
                <span className="text-[var(--ink-muted)]">{t.sections[row.section]}</span>
              </span>
              <span className="shrink-0 text-[var(--ink-secondary)]">{t.changes[row.change]}</span>
            </li>
          ))}
          {differences.length > MAX_ROWS && (
            <li className="px-3 py-1.5 text-[12.5px] text-[var(--ink-muted)]">
              {t.more(differences.length - MAX_ROWS)}
            </li>
          )}
        </ul>
      </details>
    </>
  );
}

function Effects({ t, device, gist }: { t: GistSyncStrings } & Pick<GistStudioDone, "device" | "gist">) {
  return (
    <dl
      data-testid="gist-sync-effects"
      className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12.5px] leading-[1.5]"
    >
      {(["device", "gist"] as const).map((side) => {
        const effect = side === "device" ? device : gist;
        const changes = effect.added + effect.updated + effect.removed > 0;
        return (
          <div key={side} data-side={side} className="contents">
            <dt className="text-[var(--ink-secondary)]">{t[side]}</dt>
            <dd className="tabular m-0 text-[var(--ink)]">{changes ? t.effect(effect) : t.noEffect}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** The id of the gist with what can be done about the link itself. */
function LinkedGist({
  t,
  shared,
  gistId,
  lastSync,
  busy = false,
  onUnlink,
}: {
  t: GistSyncStrings;
  shared: GistSyncSharedCopy;
  gistId: string;
  lastSync?: string;
  busy?: boolean;
  onUnlink?: () => void;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  const unlinkRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) keepRef.current?.focus();
    else if (wasAsking.current) unlinkRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  const copy = () => {
    // The clipboard is missing on pages without a secure origin.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(gistId))
      .then(
        () => setCopied(true),
        () => setCopied(false),
      );
  };

  return (
    <section data-testid="gist-sync-linked" className={`${CARD} p-3`}>
      <h3 className="m-0 text-[12px] font-medium text-[var(--ink-secondary)]">{t.linked}</h3>
      <p
        data-testid="gist-sync-id"
        className="m-0 mt-0.5 select-all font-mono-code text-[13px] text-[var(--ink)] [overflow-wrap:anywhere]"
      >
        {gistId}
      </p>
      {lastSync && (
        <p data-testid="gist-sync-last" className="m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">
          {lastSync}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="gist-sync-copy"
          onClick={copy}
          className={`btn-secondary ${SMALL_BUTTON}`}
        >
          {copied ? <Check size={14} weight="bold" aria-hidden /> : <Copy size={14} aria-hidden />}
          {t.copyId}
        </button>
        <a
          href={`https://gist.github.com/${encodeURIComponent(gistId)}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`btn-ghost no-underline ${SMALL_BUTTON}`}
        >
          {shared.open}
          <ArrowSquareOut size={13} aria-hidden />
        </a>
        {onUnlink && !asking && (
          <button
            ref={unlinkRef}
            type="button"
            data-testid="gist-sync-unlink"
            disabled={busy}
            onClick={() => setAsking(true)}
            className={`btn-ghost ${SMALL_BUTTON}`}
          >
            <LinkBreak size={14} aria-hidden />
            {t.unlink}
          </button>
        )}
      </div>
      <p role="status" className="m-0 text-[12px] leading-[1.6] text-[var(--ink-secondary)]">
        {copied !== null && (copied ? t.copied : t.copyFailed)}
      </p>
      {onUnlink && asking && (
        <div
          role="group"
          aria-labelledby="gist-sync-unlink-question"
          data-testid="gist-sync-unlink-confirm"
          className="mt-2 border-0 border-t border-solid border-[var(--divider)] pt-2.5"
        >
          <p id="gist-sync-unlink-question" className="m-0 text-[12.5px] font-medium">
            {t.unlinkQuestion}
          </p>
          <p className={HINT}>{t.unlinkHint}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              ref={keepRef}
              type="button"
              data-testid="gist-sync-unlink-cancel"
              onClick={() => setAsking(false)}
              className={`btn-secondary ${SMALL_BUTTON}`}
            >
              {t.cancel}
            </button>
            <button
              type="button"
              data-testid="gist-sync-unlink-yes"
              disabled={busy}
              onClick={onUnlink}
              className={`btn-secondary ${SMALL_BUTTON}`}
              style={{ color: "var(--status-danger)" }}
            >
              {t.unlink}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
