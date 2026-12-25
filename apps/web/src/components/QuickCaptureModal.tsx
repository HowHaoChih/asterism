/**
 * Quick Capture studio: any pasted text becomes a list of repositories to add.
 *
 * The core parser (`parseQuickCaptureText`) finds them while the user types. This dialog shows what it
 * found, what is there already and what it left out, and hands the ticked ones to the host, which
 * saves them. Nothing is requested, and everything from the text is rendered as text.
 *
 * What the user has to decide starts unticked: a name that may be no repository, and a repository
 * that was skipped earlier, because adding it to the library takes that decision back.
 */
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { ClipboardText, NotePencil, X } from "@phosphor-icons/react";
import {
  parseQuickCaptureText,
  QUICK_CAPTURE_MAX_CHARS,
  QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH,
  QUICK_CAPTURE_MAX_ITEM_TAGS,
  QUICK_CAPTURE_MAX_REPOS,
  QUICK_CAPTURE_MAX_TAG_LENGTH,
  type QuickCaptureCandidate,
  type QuickCaptureParseResult,
  type SupportedLocale,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { MAX_READING_QUEUE_GOAL_NOTE_LENGTH } from "../lib/readingQueue";
import { useProgressiveWindow } from "../lib/useProgressiveWindow";
import {
  QUICK_CAPTURE_STUDIO_STRINGS,
  type QuickCaptureStudioStrings,
} from "./quickCaptureStudioStrings";

export type QuickCaptureStudioDestination = "library" | "queue";

export interface QuickCaptureStudioItem {
  fullName: string;
  /** A private note, or the goal in the reading queue. */
  note: string;
  tags: string[];
}

export interface QuickCaptureModalProps {
  /** Unknown languages fall back to English. */
  locale: SupportedLocale | (string & {});
  /** Lower-case `owner/repo` of everything in the library. */
  libraryKeys: ReadonlySet<string>;
  /** Lower-case names the user decided to skip. */
  skippedKeys: ReadonlySet<string>;
  /** Lower-case names in the reading queue. */
  queueKeys: ReadonlySet<string>;
  /** How many more projects the reading queue takes. */
  queueRoom: number;
  /** The reading queue does not accept every valid name. */
  canQueue: (fullName: string) => boolean;
  /** Saves the items and closes the dialog. A thrown error is shown and nothing is lost. */
  onAdd: (destination: QuickCaptureStudioDestination, items: QuickCaptureStudioItem[]) => void;
  onClose: () => void;
}

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
/** Comfortable to hit with a finger, compact with a mouse. */
const TOUCH = "min-h-8 [@media(hover:none)]:min-h-11";
const BOX = `m-0 size-4 shrink-0 accent-[var(--accent)] ${FOCUS}`;
const HINT = "m-0 text-[12px] leading-[1.5] text-[var(--ink-muted)]";
const LABEL = "text-[12.5px] font-medium text-[var(--ink-secondary)]";

/** Splits a tag field, without repeated tags and without the sign of a hashtag. */
export function readQuickCaptureTags(raw: string): string[] {
  const tags = new Map<string, string>();
  for (const part of raw.split(/[,，、\n]/)) {
    const tag = part.trim().replace(/^#+/, "").slice(0, QUICK_CAPTURE_MAX_TAG_LENGTH).trim();
    if (tag && !tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  return [...tags.values()].slice(0, QUICK_CAPTURE_MAX_ITEM_TAGS);
}

/** What the user changed about one repository. A missing field keeps what the text says. */
interface Edit {
  picked?: boolean;
  note?: string;
  tags?: string;
}

interface Row {
  candidate: QuickCaptureCandidate;
  /** It cannot be added to this destination. */
  blocked: "there" | "unsupported" | null;
  inLibrary: boolean;
  inQueue: boolean;
  skippedBefore: boolean;
  picked: boolean;
  note: string;
  tags: string;
}

type RowContext = Pick<
  QuickCaptureModalProps,
  "libraryKeys" | "skippedKeys" | "queueKeys" | "canQueue"
> & {
  destination: QuickCaptureStudioDestination;
  edits: ReadonlyMap<string, Edit>;
};

function buildRows(parsed: QuickCaptureParseResult, context: RowContext): Row[] {
  const { libraryKeys, skippedKeys, queueKeys, canQueue, destination, edits } = context;
  return parsed.candidates.map((candidate) => {
    const { key, fullName, certain } = candidate;
    const edit = edits.get(key);
    const inLibrary = libraryKeys.has(key);
    const inQueue = queueKeys.has(key);
    const skippedBefore = skippedKeys.has(key);
    const blocked =
      (destination === "library" ? inLibrary : inQueue)
        ? "there"
        : destination === "queue" && !canQueue(fullName)
          ? "unsupported"
          : null;
    return {
      candidate,
      blocked,
      inLibrary,
      inQueue,
      skippedBefore,
      picked:
        blocked === null &&
        (edit?.picked ?? (certain && !(destination === "library" && skippedBefore))),
      note: edit?.note ?? candidate.note,
      tags: edit?.tags ?? candidate.tags.join(", "),
    };
  });
}

interface RepoRowProps {
  row: Row;
  destination: QuickCaptureStudioDestination;
  open: boolean;
  copy: QuickCaptureStudioStrings;
  format: (value: number) => string;
  onEdit: (edit: Edit) => void;
  onToggleOpen: () => void;
}

function RepoRow({ row, destination, open, copy, format, onEdit, onToggleOpen }: RepoRowProps) {
  const id = useId();
  const { candidate, blocked, picked, note, tags } = row;
  const { fullName, reference, snippet } = candidate;
  const queued = destination === "queue";
  const badges = [
    row.inLibrary && copy.inLibrary,
    row.inQueue && copy.inQueue,
    blocked === "unsupported" && copy.notForQueue,
    reference && copy[reference.kind](reference.number),
  ].filter((text): text is string => Boolean(text));
  const warnings = [
    !candidate.certain && copy.uncertain,
    row.skippedBefore && copy.skippedBefore,
  ].filter((text): text is string => Boolean(text));
  const shownTags = queued ? [] : readQuickCaptureTags(tags);
  const summary = [note.trim(), ...shownTags.map((tag) => `#${tag}`)].filter(Boolean).join(" ");

  return (
    <li
      data-testid="quick-capture-studio-row"
      data-repo={fullName}
      data-state={blocked ?? (picked ? "picked" : "open")}
      className="flex min-w-0 flex-col border-0 border-t border-solid border-[var(--divider)] py-1 first:border-t-0"
    >
      <div className="flex min-w-0 items-start gap-1">
        <label
          className={`flex w-8 shrink-0 items-center justify-center [@media(hover:none)]:w-11 ${TOUCH} ${
            blocked ? "" : "cursor-pointer"
          }`}
        >
          <input
            type="checkbox"
            checked={picked}
            disabled={blocked !== null}
            onChange={(event) => onEdit({ picked: event.target.checked })}
            aria-label={copy.select(fullName)}
            aria-describedby={`${id}-state`}
            className={BOX}
          />
        </label>
        <div className="flex min-w-0 flex-1 flex-col gap-1 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <a
              href={candidate.url}
              target="_blank"
              rel="noopener noreferrer"
              title={fullName}
              aria-label={copy.openRepo(fullName)}
              className={`font-mono-code min-w-0 max-w-full truncate text-[13px] font-medium text-[var(--ink)] underline decoration-[var(--border-strong)] underline-offset-2 ${FOCUS}`}
            >
              {fullName}
            </a>
            <span id={`${id}-state`} className="flex min-w-0 flex-wrap items-center gap-1 empty:hidden">
              {warnings.map((text) => (
                <span key={text} className="badge-starlight">
                  {text}
                </span>
              ))}
              {badges.map((text) => (
                <span key={text} className="badge-subtle">
                  {text}
                </span>
              ))}
            </span>
          </div>
          {!open && (
            <p className={`${HINT} truncate`} title={summary || snippet}>
              {summary || snippet}
            </p>
          )}
        </div>
        {blocked === null && (
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={open}
            aria-controls={`${id}-edit`}
            aria-label={copy.editOf(fullName)}
            title={copy.editOf(fullName)}
            className={`btn-ghost w-8 shrink-0 [@media(hover:none)]:w-11 ${TOUCH} ${FOCUS}`}
            style={{ padding: 0 }}
          >
            <NotePencil size={15} weight={note.trim() ? "fill" : "regular"} aria-hidden="true" />
          </button>
        )}
      </div>
      {blocked === null && (
        <div
          id={`${id}-edit`}
          hidden={!open}
          className="flex min-w-0 flex-col gap-2 pb-2 pl-9 pr-1 [@media(hover:none)]:pl-12"
        >
          {open && (
            <>
              <p className={`${HINT} break-words`}>
                {copy.sourceLine(format(candidate.line))}: {snippet}
              </p>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-note`} className={LABEL}>
                  {queued ? copy.goal : copy.note}
                </label>
                <input
                  id={`${id}-note`}
                  type="text"
                  value={note}
                  onChange={(event) => onEdit({ note: event.target.value })}
                  maxLength={QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH}
                  aria-label={queued ? copy.goalOf(fullName) : copy.noteOf(fullName)}
                  aria-describedby={queued ? `${id}-goal` : undefined}
                  autoComplete="off"
                  className={`field-input min-w-0 text-[13px] ${TOUCH}`}
                />
                {queued && (
                  <p id={`${id}-goal`} className={HINT}>
                    {copy.goalHint(format(MAX_READING_QUEUE_GOAL_NOTE_LENGTH))}
                  </p>
                )}
              </div>
              {!queued && (
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`${id}-tags`} className={LABEL}>
                    {copy.tags}
                  </label>
                  <input
                    id={`${id}-tags`}
                    type="text"
                    value={tags}
                    onChange={(event) => onEdit({ tags: event.target.value })}
                    placeholder={copy.tagsPlaceholder}
                    aria-label={copy.tagsOf(fullName)}
                    autoComplete="off"
                    spellCheck={false}
                    className={`field-input min-w-0 text-[13px] ${TOUCH}`}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function QuickCaptureModal({
  locale,
  libraryKeys,
  skippedKeys,
  queueKeys,
  queueRoom,
  canQueue,
  onAdd,
  onClose,
}: QuickCaptureModalProps) {
  const lang: SupportedLocale = Object.hasOwn(QUICK_CAPTURE_STUDIO_STRINGS, locale)
    ? (locale as SupportedLocale)
    : "en";
  const copy = QUICK_CAPTURE_STUDIO_STRINGS[lang];
  const format = useMemo(() => {
    const formatter = new Intl.NumberFormat(lang);
    return (value: number) => formatter.format(value);
  }, [lang]);
  const id = useId();
  // Declared before the effect that focuses the text field: the hook has to record the opener.
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pressedBackdrop = useRef(false);

  const [text, setText] = useState("");
  const [destination, setDestination] = useState<QuickCaptureStudioDestination>("library");
  const [sharedTags, setSharedTags] = useState("");
  const [edits, setEdits] = useState<ReadonlyMap<string, Edit>>(() => new Map());
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [problem, setProblem] = useState<"paste" | "add" | null>(null);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // A long text takes a moment to read; typing goes first.
  const readText = useDeferredValue(text);
  const parsed = useMemo(() => parseQuickCaptureText(readText), [readText]);
  const context: RowContext = { libraryKeys, skippedKeys, queueKeys, canQueue, destination, edits };
  const rows = buildRows(parsed, context);
  const picked = rows.filter((row) => row.picked).length;
  const there = rows.filter((row) => row.blocked === "there").length;
  const toCheck = rows.filter((row) => row.blocked === null && !row.candidate.certain).length;
  const addable = destination === "queue" ? Math.min(picked, queueRoom) : picked;
  const list = useProgressiveWindow<HTMLLIElement>({ total: rows.length, resetKey: destination });
  const { stats, skipped } = parsed;
  const hasText = text.trim() !== "";

  const changeText = (next: string) => {
    // One character over the limit is enough for the parser to report it.
    setText(next.slice(0, QUICK_CAPTURE_MAX_CHARS + 1));
    setProblem(null);
  };

  const editRow = (key: string, edit: Edit) =>
    setEdits((prev) => new Map(prev).set(key, { ...prev.get(key), ...edit }));

  const pickAll = (value: boolean) =>
    setEdits((prev) => {
      const next = new Map(prev);
      for (const { candidate, blocked } of rows) {
        if (blocked === null) next.set(candidate.key, { ...next.get(candidate.key), picked: value });
      }
      return next;
    });

  const paste = async () => {
    let clip: string;
    try {
      clip = await navigator.clipboard.readText();
    } catch {
      setProblem("paste");
      inputRef.current?.focus();
      return;
    }
    if (clip) changeText(text.trim() ? `${text.replace(/\n?$/, "\n")}${clip}` : clip);
    inputRef.current?.focus();
  };

  const add = () => {
    // The list may still be one keystroke behind the field.
    const current = readText === text ? rows : buildRows(parseQuickCaptureText(text), context);
    const chosen = current.filter((row) => row.picked);
    const items = (destination === "queue" ? chosen.slice(0, queueRoom) : chosen).map((row) => ({
      fullName: row.candidate.fullName,
      note: row.note.trim(),
      tags: destination === "queue" ? [] : readQuickCaptureTags(`${sharedTags},${row.tags}`),
    }));
    if (items.length === 0) return;
    try {
      onAdd(destination, items);
    } catch {
      setProblem("add");
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent) => {
    // Keys that only choose or dismiss an IME candidate belong to the input method.
    if (event.nativeEvent.isComposing) {
      if (event.key === "Escape") event.preventDefault();
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!event.repeat) add();
    }
  };

  const notices = [
    parsed.truncated && copy.truncated(format(QUICK_CAPTURE_MAX_CHARS)),
    stats.leftOut > 0 && copy.leftOut(format(stats.leftOut), format(QUICK_CAPTURE_MAX_REPOS)),
    stats.masked > 0 && copy.masked,
    destination === "library" && rows.some((row) => row.skippedBefore && !row.blocked) && copy.skippedHint,
    destination === "queue" && queueRoom === 0 && copy.queueFull,
    destination === "queue" &&
      queueRoom > 0 &&
      picked > queueRoom &&
      copy.queueRoom(format(queueRoom), format(picked - queueRoom)),
  ].filter((notice): notice is string => Boolean(notice));

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="quick-capture-studio-backdrop"
      // Selecting text and releasing outside the panel is not a request to close.
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // A stray click does not throw the text away.
        if (event.target === event.currentTarget && pressedBackdrop.current && !hasText) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-subtitle`}
        lang={lang}
        data-testid="quick-capture-studio"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="dialog-surface flex max-h-full w-full min-w-0 max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3">
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="heading-section m-0" style={{ fontSize: 15 }}>
              {copy.title}
            </h2>
            <p id={`${id}-subtitle`} className="m-0 mt-1 text-[12.5px] text-[var(--ink-muted)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            data-testid="quick-capture-studio-close"
            className={`btn-ghost w-9 shrink-0 [@media(hover:none)]:w-11 ${TOUCH} ${FOCUS}`}
            style={{ padding: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-3 text-[13px]">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <label htmlFor={`${id}-input`} className={LABEL}>
                {copy.input}
              </label>
              <div className="flex shrink-0 items-center gap-1">
                {text !== "" && (
                  <button
                    type="button"
                    onClick={() => {
                      changeText("");
                      inputRef.current?.focus();
                    }}
                    data-testid="quick-capture-studio-clear"
                    className={`btn-ghost ${TOUCH} ${FOCUS}`}
                  >
                    {copy.clear}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void paste()}
                  data-testid="quick-capture-studio-paste"
                  className={`btn-secondary ${TOUCH} ${FOCUS}`}
                >
                  <ClipboardText size={14} aria-hidden="true" />
                  {copy.paste}
                </button>
              </div>
            </div>
            <textarea
              id={`${id}-input`}
              ref={inputRef}
              value={text}
              onChange={(event) => changeText(event.target.value)}
              placeholder={copy.inputPlaceholder}
              aria-describedby={`${id}-input-hint`}
              rows={5}
              spellCheck={false}
              autoComplete="off"
              data-testid="quick-capture-studio-input"
              className="field-input font-mono-code min-w-0 max-w-full resize-y text-[13px]"
            />
            <p id={`${id}-input-hint`} className={HINT}>
              {copy.inputHint}
            </p>
            {problem && (
              <p
                role="alert"
                data-testid="quick-capture-studio-problem"
                className="m-0 text-[12.5px] text-[var(--status-danger)]"
              >
                {problem === "paste" ? copy.pasteFailed : copy.failed}
              </p>
            )}
          </div>

          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={`mb-1.5 p-0 ${LABEL}`}>{copy.destination}</legend>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  ["library", copy.library, copy.libraryHint],
                  ["queue", copy.queue, copy.queueHint],
                ] as const
              ).map(([value, label, hint]) => (
                <label
                  key={value}
                  className={`flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border border-solid px-3 py-2 ${
                    destination === value
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border)] bg-[var(--surface-subtle)]"
                  }`}
                >
                  <input
                    type="radio"
                    name={`${id}-destination`}
                    value={value}
                    checked={destination === value}
                    onChange={() => setDestination(value)}
                    aria-label={label}
                    aria-describedby={`${id}-${value}`}
                    className={`${BOX} mt-0.5`}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium text-[var(--ink)]">{label}</span>
                    <span id={`${id}-${value}`} className="text-[12px] text-[var(--ink-secondary)]">
                      {hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {destination === "library" && rows.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-shared`} className={LABEL}>
                {copy.sharedTags}
              </label>
              <input
                id={`${id}-shared`}
                type="text"
                value={sharedTags}
                onChange={(event) => setSharedTags(event.target.value)}
                placeholder={copy.tagsPlaceholder}
                aria-describedby={`${id}-shared-hint`}
                autoComplete="off"
                spellCheck={false}
                data-testid="quick-capture-studio-shared-tags"
                className={`field-input min-w-0 text-[13px] ${TOUCH}`}
              />
              <p id={`${id}-shared-hint`} className={HINT}>
                {copy.sharedTagsHint}
              </p>
            </div>
          )}

          <section aria-label={copy.results} className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p
                role="status"
                data-testid="quick-capture-studio-status"
                className="tabular m-0 min-w-0 text-[12.5px] text-[var(--ink-secondary)]"
              >
                {rows.length > 0
                  ? [
                      copy.found(format(rows.length)),
                      there > 0 && copy.alreadyThere(format(there)),
                      toCheck > 0 && copy.toCheck(format(toCheck)),
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : readText.trim()
                    ? copy.nothingFound
                    : copy.empty}
              </p>
              {rows.length > 1 && (
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => pickAll(true)} className={`btn-ghost ${TOUCH} ${FOCUS}`}>
                    {copy.selectAll}
                  </button>
                  <button type="button" onClick={() => pickAll(false)} className={`btn-ghost ${TOUCH} ${FOCUS}`}>
                    {copy.selectNone}
                  </button>
                </div>
              )}
            </div>
            {rows.length === 0 && readText.trim() !== "" && (
              <p className={HINT}>{copy.nothingFoundHint}</p>
            )}
            {notices.length > 0 && (
              <ul
                data-testid="quick-capture-studio-notices"
                className="m-0 flex min-w-0 list-none flex-col gap-1 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px] leading-[1.5] text-[var(--ink-secondary)]"
              >
                {notices.map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            )}
            {rows.length > 0 && (
              <ul
                aria-label={copy.results}
                data-testid="quick-capture-studio-list"
                className="m-0 min-w-0 list-none rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-1 py-0"
              >
                {rows.slice(0, list.mounted).map((row) => {
                  const { key } = row.candidate;
                  return (
                    <RepoRow
                      key={key}
                      row={row}
                      destination={destination}
                      open={openKeys.has(key)}
                      copy={copy}
                      format={format}
                      onEdit={(edit) => editRow(key, edit)}
                      onToggleOpen={() =>
                        setOpenKeys((prev) => {
                          const next = new Set(prev);
                          if (!next.delete(key)) next.add(key);
                          return next;
                        })
                      }
                    />
                  );
                })}
                {list.mounted < rows.length && (
                  <li ref={list.endRef} className="flex justify-center py-2">
                    <button
                      type="button"
                      onClick={list.showMore}
                      data-testid="quick-capture-studio-more"
                      className={`btn-ghost ${TOUCH} ${FOCUS}`}
                    >
                      {copy.showMore(format(rows.length - list.mounted))}
                    </button>
                  </li>
                )}
              </ul>
            )}
            {stats.skipped > 0 && (
              <details className="min-w-0" data-testid="quick-capture-studio-skipped">
                <summary
                  className={`flex cursor-pointer items-center text-[12.5px] text-[var(--ink-secondary)] ${TOUCH} ${FOCUS}`}
                >
                  {copy.skippedLinks(format(stats.skipped))}
                </summary>
                <ul className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-0 pt-1 text-[12px]">
                  {skipped.map(({ line, text: link, reason }, index) => (
                    <li key={index} className="min-w-0 text-[var(--ink-muted)]">
                      <span className="font-mono-code [overflow-wrap:anywhere] text-[var(--ink-secondary)]">
                        {link}
                      </span>
                      <span className="block">
                        {copy.sourceLine(format(line))} · {copy.reasons[reason]}
                      </span>
                    </li>
                  ))}
                  {stats.skipped > skipped.length && (
                    <li className="text-[var(--ink-muted)]">
                      {copy.skippedMore(format(stats.skipped - skipped.length))}
                    </li>
                  )}
                </ul>
              </details>
            )}
          </section>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-2.5">
          <span className="text-[12px] text-[var(--ink-muted)] max-sm:hidden [@media(hover:none)]:hidden">
            {copy.shortcut}
          </span>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <button type="button" onClick={onClose} className={`btn-secondary ${TOUCH} ${FOCUS}`}>
              {copy.cancel}
            </button>
            <button
              type="button"
              onClick={add}
              disabled={addable === 0}
              data-testid="quick-capture-studio-add"
              className={`btn-primary tabular ${TOUCH} ${FOCUS}`}
            >
              {(destination === "queue" ? copy.addToQueue : copy.addToLibrary)(format(addable))}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
