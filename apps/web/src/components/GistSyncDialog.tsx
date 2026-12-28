/**
 * Gist sync: link a private Gist, see what differs, then merge, overwrite or apply it.
 *
 * The dialog holds no rules of its own. The owner compares and syncs; nothing is written before the
 * reader confirms a direction, and notes that would be replaced need a second, explicit yes.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowClockwise,
  ArrowSquareOut,
  Check,
  Copy,
  Key,
  LinkBreak,
  ShieldCheck,
  Warning,
  X,
} from "@phosphor-icons/react";
import {
  parseGistReference,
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
  GistStudioOutdated,
  GistStudioPreview,
  GistSyncRequest,
} from "../store/gistStudio";
import { GistConflictList } from "./GistConflictList";
import { GistSyncHistory } from "./GistSyncHistory";
import { GIST_JOURNAL_STRINGS } from "./gistJournalStrings";
import { GIST_SYNC_STRINGS, type GistSyncStrings } from "./gistSyncStrings";
import { GistDiscovery } from "./GistDiscovery";

/** Sentences the Settings page already has. */
export interface GistSyncSharedCopy {
  safety: string;
  visibility: string;
  open: string;
  lastSync: string;
  /** For every code the dialog does not explain itself. */
  error: (code: Exclude<GistStudioErrorCode, "gist_sync.not_writable">) => string;
}

export interface GistSyncDialogProps {
  locale: SupportedLocale;
  shared: GistSyncSharedCopy;
  /** The id of the linked gist. */
  linkedId?: string;
  hasAuth: boolean;
  autoSync?: ReactNode;
  history?: readonly GistSyncEvent[];
  /** Opens the dialog on the sync log. */
  showHistory?: boolean;
  verifyWrite?: boolean;
  /** What a new gist would hold; every row counts as only here. */
  content: GistSyncComparison;
  onPreview: (gistId?: string) => Promise<GistStudioPreview | GistStudioFailure>;
  onCreate: () => Promise<GistStudioDone | GistStudioFailure>;
  onSync: (request: GistSyncRequest) => Promise<GistStudioDone | GistStudioFailure | GistStudioOutdated>;
  onUnlink: () => Promise<{ ok: true } | GistStudioFailure>;
  onOpenGithubSettings: () => void;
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

const TITLE = "m-0 text-[13px] font-semibold text-[var(--ink)]";
const HINT = "m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]";
const CARD = "rounded-[var(--radius-md)] border border-solid border-[var(--border)]";
const BUTTON = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";
const SMALL_BUTTON = "h-8 [@media(hover:none)]:h-11";
const BODY =
  "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pb-4 pt-1 sm:px-6";
const FOOTER =
  "flex shrink-0 flex-col gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:flex-row sm:justify-end sm:px-6";
const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

type Busy = "compare" | "create" | "sync" | "unlink";

export function GistSyncDialog({
  locale,
  shared,
  linkedId,
  hasAuth,
  autoSync,
  history = [],
  showHistory,
  verifyWrite,
  content,
  onPreview,
  onCreate,
  onSync,
  onUnlink,
  onOpenGithubSettings,
  onClose,
}: GistSyncDialogProps) {
  const t = GIST_SYNC_STRINGS[locale];
  const id = useId();
  const [busy, setBusy] = useState<Busy | null>(null);
  const [failure, setFailure] = useState<GistStudioFailure | null>(null);
  const [preview, setPreview] = useState<GistStudioPreview | null>(null);
  const [outdated, setOutdated] = useState(false);
  const [mode, setMode] = useState<GistStudioMode>("merge");
  const [acknowledged, setAcknowledged] = useState(false);
  const [choices, setChoices] = useState<Record<string, GistConflictChoice>>({});
  const [done, setDone] = useState<GistStudioDone | null>(null);
  const [reference, setReference] = useState("");
  const [badReference, setBadReference] = useState(false);
  const [unlinked, setUnlinked] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  const started = useRef(false);

  // A running write is not left alone: its result would have nowhere to go.
  const writing = busy !== null && busy !== "compare";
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
    setPreview(next);
    setOutdated(isOutdated);
    setMode("merge");
    setAcknowledged(false);
    setChoices({});
  }, []);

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
      else setFailure(result);
    },
    [show],
  );

  const compare = useCallback(
    (gistId?: string) =>
      perform("compare", () => onPreview(gistId), (next: GistStudioPreview) => show(next, false)),
    [onPreview, perform, show],
  );

  // A gist that is linked when the dialog opens is compared at once: reading changes nothing.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (linkedId && hasAuth) void compare();
  }, [compare, hasAuth, linkedId]);

  const step = done ? "done" : preview ? "preview" : "start";
  const lastStep = useRef(step);
  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    // The control that led here is gone with its step.
    headingRef.current?.focus();
  }, [step]);

  const check = () => {
    const gistId = parseGistReference(reference);
    setBadReference(!gistId);
    if (gistId) void compare(gistId);
  };
  const sync = (request: GistSyncRequest) =>
    void perform("sync", () => onSync(request), (result: GistStudioDone) => setDone(result));
  const unlink = () =>
    void perform("unlink", onUnlink, () => {
      setPreview(null);
      setReference("");
      setUnlinked(true);
    });

  const failureText =
    failure && (failure.code === "gist_sync.not_writable" ? t.notWritable : shared.error(failure.code));
  const needsToken =
    failure?.code === "gist_sync.unauthorized" ||
    failure?.code === "gist_sync.missing_scope" ||
    failure?.code === "gist_sync.not_found" ||
    failure?.code === "gist_sync.not_writable";
  const problem = failureText && (
    <Notice tone="danger" testId="gist-sync-problem">
      <p className="m-0">{failureText}</p>
      {failure?.localApplied && <p className="m-0 mt-1">{t.localApplied}</p>}
      {needsToken && hasAuth && (
        <button
          type="button"
          data-testid="gist-sync-fix-token"
          onClick={onOpenGithubSettings}
          className={`btn-secondary mt-2 ${SMALL_BUTTON}`}
        >
          {t.openGithub}
        </button>
      )}
    </Notice>
  );

  const heading = (text: string) => (
    <h3 ref={headingRef} tabIndex={-1} className={`${TITLE} outline-none`}>
      {text}
    </h3>
  );

  const log = (linkedId || history.length > 0) && (
    <GistSyncHistory locale={locale} history={history} initiallyOpen={showHistory} errorText={shared.error} />
  );

  let body: ReactNode;
  let footer: ReactNode;
  if (done) {
    const { device, gist } = done;
    body = (
      <div className={BODY} data-testid="gist-sync-done">
        <div className="flex items-start gap-2">
          <Check size={16} weight="bold" aria-hidden className="mt-0.5 shrink-0 text-[var(--status-ok)]" />
          {heading(done.mode === "create" ? t.created : t.modes[done.mode].done)}
        </div>
        {done.mode !== "create" && <Effects t={t} device={device} gist={gist} />}
        {!done.stored && (
          <Notice tone="danger" testId="gist-sync-not-stored">
            {t.notStored}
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
          {linkedPanel}
          {hasAuth && <GistDiscovery locale={locale} onSelected={(gist) => { setReference(gist.id); setPreview(null); setFailure(null); }} />}
          {linkedId && autoSync}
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
                  else setPreview(null);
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
              className={`btn-secondary ${BUTTON}`}
            >
              {t.cancel}
            </button>
            <button
              type="button"
              data-testid="gist-sync-confirm"
              disabled={busy !== null || (atRisk.length > 0 && !acknowledged)}
              onClick={() => sync({ preview, mode: chosen, acknowledged, choices })}
              className={`btn-primary ${BUTTON}`}
            >
              {linkOnly ? t.link : t.modes[chosen].confirm}
            </button>
          </>
        );
    } else {
      body = (
        <div className={BODY} data-testid="gist-sync-start" aria-busy={busy !== null}>
          {unlinked && (
            <p role="status" data-testid="gist-sync-unlinked" className="m-0 text-[12.5px] leading-[1.6]">
              {t.unlinked}
            </p>
          )}
          {linkedPanel ?? <p className={HINT}>{t.intro}</p>}
          {hasAuth && <GistDiscovery locale={locale} onSelected={(gist) => { setReference(gist.id); setPreview(null); setFailure(null); }} />}
          {linkedId && autoSync}
          {!hasAuth && (
            <section data-testid="gist-sync-sign-in" className={`${CARD} p-3`}>
              <h3 ref={headingRef} tabIndex={-1} className={`${TITLE} flex items-center gap-2 outline-none`}>
                <Key size={15} aria-hidden className="shrink-0" />
                {t.signInTitle}
              </h3>
              <p className={`${HINT} mt-1`}>{t.signIn}</p>
              <button
                type="button"
                data-testid="gist-sync-open-github"
                onClick={onOpenGithubSettings}
                className={`btn-primary mt-3 ${BUTTON}`}
              >
                {t.openGithub}
              </button>
            </section>
          )}
          {!linkedId && hasAuth && (
            <>
              <section>
                {heading(t.createTitle)}
                <p className={HINT}>{t.createHint}</p>
                <button
                  type="button"
                  data-testid="gist-sync-create"
                  disabled={busy !== null}
                  onClick={() => void perform("create", onCreate, (result: GistStudioDone) => setDone(result))}
                  className={`btn-primary mt-2 ${BUTTON}`}
                >
                  {busy === "create" ? t.creating : t.create}
                </button>
              </section>
              <form
                className="m-0"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy === null) check();
                }}
              >
                <h3 className={TITLE}>{t.existingTitle}</h3>
                <p id={`${id}-reference-hint`} className={HINT}>
                  {t.referenceHint}
                </p>
                <label
                  htmlFor={`${id}-reference`}
                  className="mt-2 block text-[12.5px] font-medium text-[var(--ink-secondary)]"
                >
                  {t.reference}
                </label>
                <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                  <input
                    id={`${id}-reference`}
                    type="text"
                    data-testid="gist-sync-reference"
                    value={reference}
                    disabled={busy !== null}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-invalid={badReference || undefined}
                    aria-describedby={`${id}-reference-${badReference ? "problem" : "hint"}`}
                    onChange={(event) => {
                      setReference(event.target.value);
                      setBadReference(false);
                    }}
                    className="field-input h-9 w-full min-w-0 py-0 sm:flex-1 font-mono-code text-[12.5px] [@media(hover:none)]:h-11 [@media(hover:none)]:text-[16px]"
                  />
                  <button
                    type="submit"
                    data-testid="gist-sync-check"
                    disabled={busy !== null}
                    className={`btn-secondary shrink-0 ${BUTTON}`}
                  >
                    {t.check}
                  </button>
                </div>
                <div role="alert">
                  {badReference && (
                    <p
                      id={`${id}-reference-problem`}
                      data-testid="gist-sync-bad-reference"
                      className="m-0 mt-1.5 text-[12.5px] leading-[1.6] text-[var(--status-danger)]"
                    >
                      {t.invalidReference}
                    </p>
                  )}
                </div>
              </form>
            </>
          )}
          {problem}
          {linkedId && hasAuth && failure && (
            <button
              type="button"
              data-testid="gist-sync-compare-again"
              onClick={() => void compare()}
              className={`btn-secondary self-start ${BUTTON}`}
            >
              <ArrowClockwise size={15} aria-hidden />
              {t.compareAgain}
            </button>
          )}
          {!linkedId && (
            <section>
              <h3 className={`${TITLE} mb-2`}>{t.included}</h3>
              <dl
                data-testid="gist-sync-content"
                className={`${CARD} m-0 grid grid-cols-2 gap-x-6 gap-y-1 px-3 py-2.5 text-[12.5px] leading-[1.5]`}
              >
                {content.sections.map(({ section, localOnly }) => (
                  <div key={section} data-section={section} className="flex min-w-0 justify-between gap-2">
                    <dt className="min-w-0 text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                      {t.sections[section]}
                    </dt>
                    <dd className="tabular m-0 text-[var(--ink)]">{localOnly.toLocaleString(locale)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2 flex items-start gap-2 text-[12px] leading-[1.6]">
                <ShieldCheck
                  size={15}
                  weight="fill"
                  aria-hidden
                  className="mt-0.5 shrink-0 text-[var(--status-ok)]"
                />
                <p className="m-0 min-w-0 text-[var(--ink-secondary)]">
                  {shared.safety} {shared.visibility}
                </p>
              </div>
            </section>
          )}
          {log}
        </div>
      );
      footer = null;
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" lang={locale}>
      <div className="drawer-backdrop fixed inset-0" onClick={close} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        data-testid="gist-sync-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden"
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
          className="m-0 shrink-0 px-4 text-[12.5px] leading-[1.6] text-[var(--ink-secondary)] sm:px-6 [&:not(:empty)]:pb-3"
        >
          {busy === "compare" && t.comparing}
          {(busy === "sync" || busy === "create") && t.working}
        </p>
        {footer && <div className={FOOTER}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

function Notice({ tone, testId, children }: { tone: "warn" | "danger"; testId: string; children: ReactNode }) {
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      data-testid={testId}
      className={`${CARD} flex items-start gap-2 px-3 py-2.5 text-[12.5px] leading-[1.6] text-[var(--ink)]`}
    >
      <Warning
        size={15}
        weight="fill"
        aria-hidden
        className="mt-0.5 shrink-0"
        style={{ color: tone === "danger" ? "var(--status-danger)" : "var(--status-warn)" }}
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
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
      <table
        data-testid="gist-sync-table"
        className="mt-3 w-full table-fixed border-collapse text-[12.5px] leading-[1.4]"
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
