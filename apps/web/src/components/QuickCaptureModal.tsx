/**
 * Quick Capture: any pasted text, from a bare list of links to a whole article, becomes a list of
 * repositories to add.
 *
 * The core parser (`parseQuickCaptureText`) finds them while the user types. This dialog shows what it
 * found, what is there already and what it left out, and hands the ticked ones to the host, which
 * saves them. Nothing is requested, and everything from the text is rendered as text.
 *
 * What the user has to decide starts unticked: a name that may be no repository, and a repository
 * that was skipped earlier, because adding it to the library or Explore takes that decision back.
 */
import {
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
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
import { PHONE_LAYOUT, TOUCH_INPUT, useMediaQuery } from "../hooks/useMediaQuery";
import { QUICK_CAPTURE_LABEL } from "../lib/curationLabels";
import { MAX_READING_QUEUE_GOAL_NOTE_LENGTH } from "../lib/readingQueue";
import { useProgressiveWindow } from "../lib/useProgressiveWindow";
import { QUICK_CAPTURE_STRINGS, type QuickCaptureStrings } from "./quickCaptureStrings";
import "./quickCapture.css";

/** Kept in the library, waiting in Explore for a decision, or lined up in the reading queue. */
export type QuickCaptureDestination = "library" | "explore" | "queue";

export interface QuickCaptureItem {
  fullName: string;
  /** A private note, or the goal in the reading queue. */
  note: string;
  tags: string[];
}

/** What was entered but not added yet. */
export interface QuickCaptureDraft {
  text: string;
  destination?: QuickCaptureDestination;
  sharedTags?: string;
  sharedNote?: string;
  edits?: ReadonlyMap<string, QuickCaptureEdit>;
}

/**
 * "partly": the rest found no room, so the dialog stays open with it. "notSaved": nothing was added,
 * so the same can be tried again.
 */
export type QuickCaptureOutcome = "added" | "partly" | "notSaved";

export interface QuickCaptureModalProps {
  initialDraft?: QuickCaptureDraft;
  /** Always holds the current input, for whatever interrupts it; null without text, undefined once closed. */
  inputRef?: RefObject<QuickCaptureDraft | null | undefined>;
  /** Further drafts that wait to be added or cancelled. */
  otherDrafts?: ReadonlyArray<{ id: number; text: string }>;
  onOpenDraft?: (id: number) => void;
  /** Unknown languages fall back to English. */
  locale: SupportedLocale | (string & {});
  /** Lower-case `owner/repo` of everything in the library. */
  libraryKeys: ReadonlySet<string>;
  /** Lower-case names that wait in Explore for a decision. */
  exploreKeys: ReadonlySet<string>;
  /** Lower-case names the user decided to skip. */
  skippedKeys: ReadonlySet<string>;
  /** Lower-case names in the reading queue. */
  queueKeys: ReadonlySet<string>;
  /** How many more projects the reading queue takes. */
  queueRoom: number;
  /** The reading queue does not accept every valid name. */
  canQueue: (fullName: string) => boolean;
  /** Saves the items and, when all were added, closes the dialog. After an error nothing is lost. */
  onAdd: (destination: QuickCaptureDestination, items: QuickCaptureItem[]) => QuickCaptureOutcome | void;
  /** Gets the draft when "back" closes the dialog on a phone, and null when nothing is to be kept. */
  onClose: (draft: QuickCaptureDraft | null) => void;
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
export interface QuickCaptureEdit {
  picked?: boolean;
  note?: string;
  tags?: string;
}

interface Row {
  candidate: QuickCaptureCandidate;
  /** It cannot be added to this destination. */
  blocked: "there" | "unsupported" | null;
  inLibrary: boolean;
  inExplore: boolean;
  inQueue: boolean;
  skippedBefore: boolean;
  picked: boolean;
  note: string;
  tags: string;
}

type RowContext = Pick<
  QuickCaptureModalProps,
  "libraryKeys" | "exploreKeys" | "skippedKeys" | "queueKeys" | "canQueue"
> & {
  destination: QuickCaptureDestination;
  edits: ReadonlyMap<string, QuickCaptureEdit>;
};

function buildRows(parsed: QuickCaptureParseResult, context: RowContext): Row[] {
  const { libraryKeys, exploreKeys, skippedKeys, queueKeys, canQueue, destination, edits } = context;
  return parsed.candidates.map((candidate) => {
    const { key, fullName, certain } = candidate;
    const edit = edits.get(key);
    const inLibrary = libraryKeys.has(key);
    const inExplore = exploreKeys.has(key);
    const inQueue = queueKeys.has(key);
    const skippedBefore = skippedKeys.has(key);
    // Explore only asks about projects that are not in the library yet.
    const there = {
      library: inLibrary,
      explore: inLibrary || inExplore,
      queue: inQueue,
    }[destination];
    const blocked =
      there
        ? "there"
        : destination === "queue" && !canQueue(fullName)
          ? "unsupported"
          : null;
    return {
      candidate,
      blocked,
      inLibrary,
      inExplore,
      inQueue,
      skippedBefore,
      picked:
        blocked === null &&
        (edit?.picked ?? (certain && !(destination !== "queue" && skippedBefore))),
      note: edit?.note ?? candidate.note,
      tags: edit?.tags ?? candidate.tags.join(", "),
    };
  });
}

interface RepoRowProps {
  row: Row;
  destination: QuickCaptureDestination;
  open: boolean;
  copy: QuickCaptureStrings;
  format: (value: number) => string;
  onEdit: (edit: QuickCaptureEdit) => void;
  onToggleOpen: () => void;
}

function RepoRow({ row, destination, open, copy, format, onEdit, onToggleOpen }: RepoRowProps) {
  const id = useId();
  const { candidate, blocked, picked, note, tags } = row;
  const { fullName, reference, snippet } = candidate;
  const queued = destination === "queue";
  const badges = [
    row.inLibrary && copy.inLibrary,
    row.inExplore && copy.inExplore,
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
      data-testid="quick-capture-row"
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
  initialDraft,
  inputRef: draftRef,
  otherDrafts = [],
  onOpenDraft,
  locale,
  libraryKeys,
  exploreKeys,
  skippedKeys,
  queueKeys,
  queueRoom,
  canQueue,
  onAdd,
  onClose,
}: QuickCaptureModalProps) {
  const lang: SupportedLocale = Object.hasOwn(QUICK_CAPTURE_STRINGS, locale)
    ? (locale as SupportedLocale)
    : "en";
  const copy = QUICK_CAPTURE_STRINGS[lang];
  const format = useMemo(() => {
    const formatter = new Intl.NumberFormat(lang);
    return (value: number) => formatter.format(value);
  }, [lang]);
  const id = useId();
  // Declared before the effect that focuses the text field: the hook has to record the opener.
  // Its onClose is Escape, which is also what "back" sends. The buttons of the dialog discard.
  const panelRef = useDialogFocus<HTMLDivElement>(true, {
    onClose: () =>
      onClose(phone || touch ? draft : null),
  });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pasteRef = useRef<HTMLButtonElement>(null);
  const sharedTagsRef = useRef<HTMLInputElement>(null);
  const pressedBackdrop = useRef(false);

  const [text, setText] = useState(initialDraft?.text ?? "");
  const [destination, setDestination] = useState<QuickCaptureDestination>(
    initialDraft?.destination ?? "library",
  );
  const [sharedTags, setSharedTags] = useState(initialDraft?.sharedTags ?? "");
  const [sharedNote, setSharedNote] = useState(initialDraft?.sharedNote ?? "");
  const [edits, setEdits] = useState<ReadonlyMap<string, QuickCaptureEdit>>(
    () => initialDraft?.edits ?? new Map(),
  );
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [problem, setProblem] = useState<"paste" | "clipboardEmpty" | "add" | "notSaved" | null>(null);
  const phone = useMediaQuery(PHONE_LAYOUT);
  const touch = useMediaQuery(TOUCH_INPUT);

  useEffect(() => {
    // Pasting comes first: with a finger, a focused field would raise the keyboard over the preview.
    (touch ? pasteRef : inputRef).current?.focus({ preventScroll: true });
  }, []);

  // A long text takes a moment to read; typing goes first.
  const readText = useDeferredValue(text);
  const parsed = useMemo(() => parseQuickCaptureText(readText), [readText]);
  const context: RowContext = {
    libraryKeys,
    exploreKeys,
    skippedKeys,
    queueKeys,
    canQueue,
    destination,
    edits,
  };
  const rows = buildRows(parsed, context);
  const picked = rows.filter((row) => row.picked).length;
  const there = rows.filter((row) => row.blocked === "there").length;
  const toCheck = rows.filter((row) => row.blocked === null && !row.candidate.certain).length;
  const addable = destination === "queue" ? Math.min(picked, queueRoom) : picked;
  const list = useProgressiveWindow<HTMLLIElement>({ total: rows.length, resetKey: destination });
  const { stats, skipped } = parsed;
  const hasText = text.trim() !== "";
  const queued = destination === "queue";
  const draft: QuickCaptureDraft | null = hasText
    ? { text, destination, sharedTags, sharedNote, edits }
    : null;
  useLayoutEffect(() => {
    if (!draftRef) return;
    draftRef.current = draft;
    return () => {
      draftRef.current = undefined;
    };
  });
  const destinations = [
    { value: "library", label: copy.library, hint: copy.libraryHint },
    { value: "explore", label: copy.explore, hint: copy.exploreHint },
    { value: "queue", label: copy.queue, hint: copy.queueHint },
  ] as const;
  const addLabel = { library: copy.addToLibrary, explore: copy.addToExplore, queue: copy.addToQueue }[
    destination
  ];

  const changeText = (next: string) => {
    // One character over the limit is enough for the parser to report it.
    setText(next.slice(0, QUICK_CAPTURE_MAX_CHARS + 1));
    setProblem(null);
  };

  const editRow = (key: string, edit: QuickCaptureEdit) =>
    setEdits((prev) => new Map(prev).set(key, { ...prev.get(key), ...edit }));

  const pickAll = (value: boolean) =>
    setEdits((prev) => {
      const next = new Map(prev);
      for (const { candidate, blocked } of rows) {
        if (blocked === null) next.set(candidate.key, { ...next.get(candidate.key), picked: value });
      }
      return next;
    });

  const append = (clip: string) =>
    changeText(text.trim() ? `${text.replace(/\n?$/, "\n")}${clip}` : clip);

  /** The clipboard is read here only, when the button is pressed. */
  const paste = async () => {
    let clip: string;
    try {
      clip = await navigator.clipboard.readText();
    } catch {
      setProblem("paste");
      inputRef.current?.focus();
      return;
    }
    if (clip.trim()) append(clip);
    else setProblem("clipboardEmpty");
    if (!touch) inputRef.current?.focus();
  };

  // A paste shortcut also works while a button has the focus.
  const handlePaste = (event: ReactClipboardEvent) => {
    if ((event.target as HTMLElement).closest("input, textarea")) return;
    const clip = event.clipboardData.getData("text/plain");
    if (!clip.trim()) return;
    event.preventDefault();
    append(clip);
  };

  const add = () => {
    // The list may still be one keystroke behind the field.
    const current = readText === text ? rows : buildRows(parseQuickCaptureText(text), context);
    const chosen = current.filter((row) => row.picked);
    const items = chosen.map((row) => {
      const own = row.note.trim();
      return queued
        ? { fullName: row.candidate.fullName, note: own, tags: [] }
        : {
            fullName: row.candidate.fullName,
            note: [...new Set([sharedNote.trim(), own])].filter(Boolean).join("\n"),
            tags: readQuickCaptureTags(`${sharedTags},${row.tags}`),
          };
    });
    if (items.length === 0 || (queued && queueRoom === 0)) return;
    try {
      setProblem(onAdd(destination, items) === "notSaved" ? "notSaved" : null);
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
    // In the one-line field for all, a plain Enter adds too, as in any form.
    const adds = event.ctrlKey || event.metaKey || event.target === sharedTagsRef.current;
    if (event.key === "Enter" && adds) {
      event.preventDefault();
      if (!event.repeat) add();
    }
  };

  const notices = [
    parsed.truncated && copy.truncated(format(QUICK_CAPTURE_MAX_CHARS)),
    stats.leftOut > 0 && copy.leftOut(format(stats.leftOut), format(QUICK_CAPTURE_MAX_REPOS)),
    stats.masked > 0 && copy.masked,
    !queued && rows.some((row) => row.skippedBefore && !row.blocked) && copy.skippedHint,
    queued && queueRoom === 0 && copy.queueFull,
    queued &&
      queueRoom > 0 &&
      picked > queueRoom &&
      copy.queueRoom(format(queueRoom), format(picked - queueRoom)),
  ].filter((notice): notice is string => Boolean(notice));

  return createPortal(
    <div
      className="quick-capture-frame drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="quick-capture-backdrop"
      // Selecting text and releasing outside the panel is not a request to close.
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // A stray click does not throw the text away.
        if (event.target === event.currentTarget && pressedBackdrop.current && !hasText) onClose(null);
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-subtitle${otherDrafts.length > 0 ? ` ${id}-others` : ""}`}
        lang={lang}
        data-testid="quick-capture"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        className="quick-capture-surface dialog-surface flex max-h-full w-full min-w-0 max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3">
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="heading-section m-0" style={{ fontSize: 15 }}>
              {QUICK_CAPTURE_LABEL[lang]}
            </h2>
            <p id={`${id}-subtitle`} className="m-0 mt-1 text-[12.5px] text-[var(--ink-muted)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onClose(null)}
            aria-label={copy.close}
            data-testid="quick-capture-close"
            className={`btn-ghost w-9 shrink-0 [@media(hover:none)]:w-11 ${TOUCH} ${FOCUS}`}
            style={{ padding: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-3 text-[13px]">
          {otherDrafts.length > 0 && (
            <div role="group" aria-labelledby={`${id}-others`} className="flex min-w-0 shrink-0 flex-col gap-1.5">
              <p id={`${id}-others`} className={`m-0 ${LABEL}`}>
                {copy.otherDrafts(format(otherDrafts.length))}
              </p>
              <div className="flex max-h-[152px] min-w-0 flex-col gap-1.5 overflow-y-auto overscroll-contain">
                {otherDrafts.map((other) => {
                  const title = other.text.trim().split("\n", 1)[0].trim().slice(0, 120);
                  return (
                    <button
                      key={other.id}
                      type="button"
                      onClick={() => onOpenDraft?.(other.id)}
                      aria-label={copy.continueDraft(title)}
                      data-testid="quick-capture-other-draft"
                      className={`btn-secondary w-full shrink-0 justify-start focus-visible:-outline-offset-2 ${TOUCH} ${FOCUS}`}
                    >
                      <span className="min-w-0 truncate">{title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="quick-capture-source flex min-w-0 items-center justify-between gap-2">
              <label htmlFor={`${id}-input`} className={LABEL}>
                {copy.input}
              </label>
              <div className="flex shrink-0 items-center gap-1 max-sm:contents">
                {text !== "" && (
                  <button
                    type="button"
                    onClick={() => {
                      changeText("");
                      (touch ? pasteRef : inputRef).current?.focus();
                    }}
                    data-testid="quick-capture-clear"
                    className={`btn-ghost ${TOUCH} ${FOCUS}`}
                  >
                    {copy.clear}
                  </button>
                )}
                <button
                  ref={pasteRef}
                  type="button"
                  onClick={() => void paste()}
                  data-testid="quick-capture-paste"
                  className={`quick-capture-paste ${phone && !hasText ? "btn-primary" : "btn-secondary"} ${TOUCH} ${FOCUS}`}
                >
                  <ClipboardText size={phone ? 18 : 14} aria-hidden="true" />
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
              rows={phone ? 3 : 5}
              spellCheck={false}
              autoComplete="off"
              data-testid="quick-capture-input"
              className="field-input font-mono-code min-w-0 max-w-full resize-y text-[13px]"
            />
            <p id={`${id}-input-hint`} className={HINT}>
              {copy.inputHint}
            </p>
            {(problem === "paste" || problem === "clipboardEmpty") && (
              <p
                role="alert"
                data-testid="quick-capture-problem"
                className="m-0 text-[12.5px] text-[var(--status-danger)]"
              >
                {problem === "paste" ? copy.pasteFailed : copy.clipboardEmpty}
              </p>
            )}
          </div>

          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={`mb-1.5 p-0 ${LABEL}`}>{copy.destination}</legend>
            {/* On a phone the three share one line, and only the chosen one is explained. */}
            <div className="flex min-w-0 gap-2 sm:grid sm:grid-cols-3">
              {destinations.map(({ value, label, hint }) => (
                <label
                  key={value}
                  className={`flex min-w-0 cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border border-solid px-3 py-2 max-sm:flex-auto max-sm:items-center max-sm:gap-2 max-sm:px-2.5 ${TOUCH} ${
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
                    onChange={() => {
                      setDestination(value);
                      setProblem(null);
                    }}
                    aria-label={label}
                    aria-describedby={`${id}-${value}`}
                    className={`${BOX} sm:mt-0.5`}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium text-[var(--ink)]">{label}</span>
                    <span
                      id={`${id}-${value}`}
                      className="text-[12px] text-[var(--ink-secondary)] max-sm:hidden"
                    >
                      {hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <p aria-hidden="true" className={`${HINT} mt-1.5 sm:hidden`}>
              {destinations.find(({ value }) => value === destination)?.hint}
            </p>
          </fieldset>

          {!queued && rows.length > 0 && (
            <div className="grid min-w-0 gap-x-3 gap-y-2.5 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-shared`} className={LABEL}>
                  {copy.sharedTags}
                </label>
                <input
                  id={`${id}-shared`}
                  ref={sharedTagsRef}
                  type="text"
                  value={sharedTags}
                  onChange={(event) => setSharedTags(event.target.value)}
                  placeholder={copy.tagsPlaceholder}
                  aria-describedby={`${id}-shared-hint`}
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="quick-capture-shared-tags"
                  className={`field-input min-w-0 text-[13px] ${TOUCH}`}
                />
                <p id={`${id}-shared-hint`} className={HINT}>
                  {copy.sharedTagsHint}
                </p>
              </div>
              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-shared-note`} className={LABEL}>
                  {copy.sharedNote}
                </label>
                <textarea
                  id={`${id}-shared-note`}
                  value={sharedNote}
                  onChange={(event) => setSharedNote(event.target.value)}
                  maxLength={QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH}
                  rows={2}
                  data-testid="quick-capture-shared-note"
                  className="field-input min-w-0 max-w-full flex-1 resize-y text-[13px]"
                />
              </div>
            </div>
          )}

          <section aria-label={copy.results} className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p
                role="status"
                data-testid="quick-capture-status"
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
                data-testid="quick-capture-notices"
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
                data-testid="quick-capture-list"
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
                      data-testid="quick-capture-more"
                      className={`btn-ghost ${TOUCH} ${FOCUS}`}
                    >
                      {copy.showMore(format(rows.length - list.mounted))}
                    </button>
                  </li>
                )}
              </ul>
            )}
            {stats.skipped > 0 && (
              <details className="min-w-0" data-testid="quick-capture-skipped">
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

        <div className="quick-capture-footer flex shrink-0 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-2.5">
          {/* Next to the button that failed: the text field may be scrolled away. */}
          {(problem === "add" || problem === "notSaved") && (
            <p
              role="alert"
              data-testid="quick-capture-problem"
              className="m-0 w-full text-[12.5px] text-[var(--status-danger)]"
            >
              {problem === "add" ? copy.failed : copy.queueNotSaved}
            </p>
          )}
          <span className="text-[12px] text-[var(--ink-muted)] max-sm:hidden [@media(hover:none)]:hidden">
            {copy.shortcut}
          </span>
          <div className="ml-auto flex min-w-0 items-center gap-2 max-sm:w-full">
            <button type="button" onClick={() => onClose(null)} className={`btn-secondary ${TOUCH} ${FOCUS}`}>
              {copy.cancel}
            </button>
            <button
              type="button"
              onClick={add}
              disabled={addable === 0}
              data-testid="quick-capture-add"
              className={`btn-primary tabular max-sm:flex-1 ${TOUCH} ${FOCUS}`}
            >
              {addLabel(format(addable))}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
