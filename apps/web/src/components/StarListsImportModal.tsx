/**
 * Brings GitHub Star Lists into the library, with the list names as tags.
 *
 * The lists come from GitHub over the host's reader, from a file or from pasted text. The host
 * parses (`onParse`), reads (`onFetch`) and saves (`onImport`); this file never sees a token.
 *
 * Every row stands for one repository in one list, so a repository in two lists has two boxes and
 * gets the tags of the ticked ones. On request each list also becomes a collection, or fills the
 * one that has its name; nothing is ever taken out of a collection. Repository names and links
 * were validated by the parser, and all of it is rendered as text.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  CaretRight,
  Check,
  Copy,
  FileArrowUp,
  GithubLogo,
  Lock,
  ShieldCheck,
  X,
} from "@phosphor-icons/react";
import {
  describeStarListsNotes,
  exceedsStarListsLimit,
  getStarListsCopy,
  planStarListsCollections,
  planStarListsImport,
  selectAllStarLists,
  STAR_LISTS_MAX_BYTES,
  STAR_LIST_MAX_NAME_LENGTH,
  starListTag,
  type StarListsCollection,
  type StarListsCollectionAddition,
  type StarListsCollectionRow,
  type StarListsImportEntry,
  type StarListsList,
  type StarListsPreview,
  type StarListsRepo,
  type StarListsResult,
  type StarListsSelection,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useProgressiveWindow } from "../lib/useProgressiveWindow";
import {
  STAR_LISTS_IMPORT_STRINGS,
  type StarListsFetchProblem,
  type StarListsImportStrings,
} from "./starListsImportStrings";

export type StarListsFetchOutcome =
  /** `partial`: GitHub did not return every list or every member. */
  | { ok: true; result: StarListsResult; partial: boolean }
  | { ok: false; problem: StarListsFetchProblem };

export interface StarListsImportModalProps {
  locale?: string;
  /** Turns pasted or uploaded text into a preview. */
  onParse: (text: string) => StarListsResult;
  /** Reads the lists of the connected account; missing without a GitHub connection. */
  onFetch?: (signal: AbortSignal) => Promise<StarListsFetchOutcome>;
  /** The user's collections, to tell new ones from those that are added to. */
  collections?: readonly StarListsCollection[];
  /** Saves the additions and closes the dialog. `collections` is empty unless asked for. */
  onImport: (
    entries: readonly StarListsImportEntry[],
    collections: readonly StarListsCollectionAddition[],
  ) => void | Promise<void>;
  onClose: () => void;
}

/** Works in sh, zsh and PowerShell: there is no double quote inside. */
export const STAR_LISTS_EXPORT_COMMAND =
  "gh api graphql --paginate -f query='query($endCursor:String){viewer{lists(first:20,after:$endCursor){nodes{name isPrivate items(first:100){nodes{...on Repository{nameWithOwner isArchived}}pageInfo{hasNextPage}}}pageInfo{hasNextPage endCursor}}}}'";

const FILE_TYPES = /\.(?:json|csv|tsv|md|markdown|txt)$/i;
const TOUCH = "min-h-9 [@media(hover:none)]:min-h-11";
const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
const HINT = "m-0 text-[12px] leading-[1.55] text-[var(--ink-muted)]";
const BOX = `m-0 h-4 w-4 shrink-0 accent-[var(--accent)] ${FOCUS}`;
/** Enlarges the tap target of a checkbox; its name comes from `aria-label`. */
const BOX_TARGET =
  "-ml-1.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center [@media(hover:none)]:h-11 [@media(hover:none)]:w-11";

interface Problem {
  text: string;
  details: readonly string[];
}

interface Loaded {
  source: string;
  partial: boolean;
  preview: StarListsPreview;
}

interface ListSectionProps {
  list: StarListsList;
  repos: ReadonlyMap<string, StarListsRepo>;
  /** Names of all lists by id, for "also in". */
  names: ReadonlyMap<string, string>;
  picked: ReadonlySet<string>;
  /** Null while tags are switched off. */
  tag: string | null;
  /** Null while collections are switched off; `name` is what the field shows. */
  collection: { name: string; row: StarListsCollectionRow } | null;
  open: boolean;
  busy: boolean;
  copy: StarListsImportStrings;
  labels: ReturnType<typeof getStarListsCopy>;
  format: (value: number) => string;
  onToggleOpen: () => void;
  onPick: (keys: ReadonlySet<string>) => void;
  onTag: (tag: string) => void;
  onCollection: (name: string) => void;
}

function collectionStatus(
  { name, isNew, addCount, presentCount }: StarListsCollectionRow,
  copy: StarListsImportStrings,
  format: (value: number) => string,
): string {
  if (!name) return "";
  if (addCount === 0) return isNew ? copy.collectionEmpty : copy.collectionDone;
  return isNew
    ? copy.collectionNew(format(addCount))
    : copy.collectionAdd(format(addCount), format(presentCount));
}

function ListSection({
  list,
  repos,
  names,
  picked,
  tag,
  collection,
  open,
  busy,
  copy,
  labels,
  format,
  onToggleOpen,
  onPick,
  onTag,
  onCollection,
}: ListSectionProps) {
  const id = useId();
  const name = names.get(list.id)!;
  const rows = useProgressiveWindow<HTMLLIElement>({ total: list.repoKeys.length, resetKey: list.id });
  const all = picked.size === list.repoKeys.length;
  const normalizedTag = tag === null ? "" : starListTag(tag);

  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    onPick(next);
  };

  return (
    <li
      data-testid="star-lists-list"
      data-list={list.name}
      className="min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--divider)] px-3 py-1.5"
    >
      <div className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ${open ? "pb-1.5" : ""}`}>
        <div className="flex min-w-0 flex-1 basis-[240px] items-center gap-1">
          <label className={BOX_TARGET}>
            <input
              type="checkbox"
              checked={all}
              ref={(box) => {
                if (box) box.indeterminate = !all && picked.size > 0;
              }}
              disabled={busy}
              onChange={() => onPick(new Set(all ? [] : list.repoKeys))}
              aria-label={copy.selectList(name)}
              data-testid="star-lists-select-list"
              className={BOX}
            />
          </label>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-repos`}
            onClick={onToggleOpen}
            data-testid="star-lists-toggle"
            className={`flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[var(--radius-xs)] border-0 bg-transparent p-0 text-left text-[13px] text-[var(--ink)] ${TOUCH} ${FOCUS}`}
          >
            <CaretRight
              size={12}
              weight="bold"
              aria-hidden="true"
              className={`shrink-0 text-[var(--ink-muted)] ${open ? "rotate-90" : ""}`}
            />
            <span title={name} className="min-w-0 truncate font-medium">
              {name}
            </span>
            {list.isPrivate && (
              <span className="badge-subtle">
                <Lock size={11} weight="fill" aria-hidden="true" />
                {labels.privateList}
              </span>
            )}
            <span className="tabular ml-auto shrink-0 text-[12px] text-[var(--ink-muted)]">
              {copy.listCount(format(picked.size), format(list.repoKeys.length))}
            </span>
          </button>
        </div>
        {tag !== null && (
          <label className="flex min-w-0 max-w-full items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
            <span aria-hidden="true" className="shrink-0">
              {copy.tag}
            </span>
            <input
              type="text"
              value={tag}
              disabled={busy}
              onChange={(event) => onTag(event.target.value)}
              onBlur={() => onTag(normalizedTag)}
              maxLength={STAR_LIST_MAX_NAME_LENGTH}
              placeholder={copy.noTag}
              spellCheck={false}
              autoComplete="off"
              aria-label={copy.tagOf(name)}
              data-testid="star-lists-tag"
              className={`field-input font-mono-code min-w-0 px-2 py-1 text-[12px] ${TOUCH}`}
              style={{ width: 168 }}
            />
          </label>
        )}
      </div>
      {collection !== null && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pb-1.5 text-[12px] text-[var(--ink-muted)]">
          <label className="flex min-w-0 max-w-full items-center gap-1.5">
            <span aria-hidden="true" className="shrink-0">
              {copy.collection}
            </span>
            <input
              type="text"
              value={collection.name}
              disabled={busy}
              onChange={(event) => onCollection(event.target.value)}
              onBlur={() => onCollection(collection.row.name)}
              maxLength={STAR_LIST_MAX_NAME_LENGTH}
              placeholder={copy.noCollection}
              spellCheck={false}
              autoComplete="off"
              aria-label={copy.collectionOf(name)}
              aria-describedby={`${id}-collection`}
              data-testid="star-lists-collection"
              className={`field-input min-w-0 px-2 py-1 text-[12px] ${TOUCH}`}
              style={{ width: 200 }}
            />
          </label>
          <span
            id={`${id}-collection`}
            data-testid="star-lists-collection-status"
            className="tabular min-w-0 break-words"
          >
            {collectionStatus(collection.row, copy, format)}
          </span>
        </div>
      )}
      {list.incomplete && (
        <p className="m-0 pb-1 text-[12px] text-[var(--status-warn)]" data-testid="star-lists-incomplete">
          {labels.incompleteList}
        </p>
      )}
      <ul
        id={`${id}-repos`}
        hidden={!open}
        aria-label={copy.reposOf(name)}
        className="m-0 min-w-0 list-none p-0"
      >
        {open &&
          list.repoKeys.slice(0, rows.mounted).map((key) => {
            const repo = repos.get(key)!;
            const others = repo.listIds.filter((other) => other !== list.id).map((other) => names.get(other)!);
            const hasTag = repo.libraryTags.some((own) => own.trim().toLowerCase() === normalizedTag);
            const state = !repo.inLibrary
              ? "new"
              : normalizedTag && !hasTag
                ? "tag"
                : collection?.row.missingKeys.has(key)
                  ? "collection"
                  : "done";
            return (
              <li
                key={key}
                data-testid="star-lists-row"
                data-repo={repo.fullName}
                data-state={state}
                className="flex min-w-0 items-start gap-1 border-0 border-t border-solid border-[var(--divider)] py-1"
              >
                <label className={BOX_TARGET}>
                  <input
                    type="checkbox"
                    checked={picked.has(key)}
                    disabled={busy}
                    onChange={() => toggle(key)}
                    aria-label={copy.selectRepo(repo.fullName, name)}
                    className={BOX}
                  />
                </label>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <a
                      href={repo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={repo.fullName}
                      aria-label={copy.openRepo(repo.fullName)}
                      className={`min-w-0 truncate font-medium text-[var(--accent)] underline ${FOCUS}`}
                    >
                      {repo.fullName}
                    </a>
                    <span
                      className={`ml-auto shrink-0 ${state === "new" ? "badge-starlight" : "badge-subtle"}`}
                    >
                      {
                        {
                          new: copy.stateNew,
                          tag: copy.stateTag,
                          collection: copy.stateCollection,
                          done: copy.stateDone,
                        }[state]
                      }
                    </span>
                  </div>
                  {others.length > 0 && (
                    <span className="min-w-0 truncate text-[12px] text-[var(--ink-muted)]">
                      {copy.alsoIn(others.join(", "))}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        {open && rows.mounted < list.repoKeys.length && (
          <li ref={rows.endRef} className="flex justify-center py-2">
            <button
              type="button"
              onClick={rows.showMore}
              data-testid="star-lists-more"
              className={`btn-ghost ${TOUCH} ${FOCUS}`}
            >
              {copy.showMore(format(list.repoKeys.length - rows.mounted))}
            </button>
          </li>
        )}
      </ul>
    </li>
  );
}

export function StarListsImportModal({
  locale,
  onParse,
  onFetch,
  collections,
  onImport,
  onClose,
}: StarListsImportModalProps) {
  const labels = useMemo(() => getStarListsCopy(locale), [locale]);
  const lang = labels.locale;
  const copy = STAR_LISTS_IMPORT_STRINGS[lang];
  const format = useMemo(() => {
    const formatter = new Intl.NumberFormat(lang);
    return (value: number) => formatter.format(value);
  }, [lang]);
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [selection, setSelection] = useState<StarListsSelection>(() => new Map());
  const [tags, setTags] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [applyTags, setApplyTags] = useState(true);
  const [applyCollections, setApplyCollections] = useState(false);
  const [collectionNames, setCollectionNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [openLists, setOpenLists] = useState<ReadonlySet<string>>(() => new Set());
  const [problem, setProblem] = useState<Problem | null>(null);
  const [working, setWorking] = useState<"file" | "github" | "import" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copyState, setCopyState] = useState<"copied" | "failed" | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  /** Only the newest source may show its result; a slow older one is ignored. */
  const attempt = useRef(0);
  const request = useRef<AbortController | null>(null);
  const pressedBackdrop = useRef(false);
  const importing = working === "import";

  // The answer would belong to a connection that is gone, or to a closed dialog.
  useEffect(
    () => () => {
      if (!request.current) return;
      request.current.abort();
      request.current = null;
      setWorking((now) => (now === "github" ? null : now));
    },
    [onFetch],
  );

  // The control that had focus is gone after a step change, so focus follows to the new step.
  const hasPreview = loaded !== null;
  const hadPreview = useRef(false);
  useEffect(() => {
    if (hasPreview === hadPreview.current) return;
    hadPreview.current = hasPreview;
    (hasPreview ? previewRef.current : chooseRef.current)?.focus({ preventScroll: true });
  }, [hasPreview]);

  /** A new source replaces whatever is still being read. */
  const startAttempt = (): number => {
    request.current?.abort();
    request.current = null;
    setWorking(null);
    setProblem(null);
    return ++attempt.current;
  };

  /** Returns whether a preview could be shown. */
  const show = (result: StarListsResult, source: string, partial = false): boolean => {
    if (!result.ok) {
      setProblem({
        text: labels.errors[result.error],
        details: [
          ...describeStarListsNotes(result, lang),
          ...(result.error === "no_repos" || result.error === "all_skipped" ? [copy.retryHint] : []),
        ],
      });
      return false;
    }
    setLoaded({ source, partial, preview: result });
    setSelection(selectAllStarLists(result));
    setTags(new Map(result.lists.map(({ id, tag }) => [id, tag])));
    setCollectionNames(new Map());
    setOpenLists(new Set(result.lists.length === 1 ? [result.lists[0].id] : []));
    setText("");
    return true;
  };

  const parse = (input: string, source: string): boolean => {
    try {
      return show(onParse(input), source);
    } catch {
      setProblem({ text: copy.readFailed, details: [] });
      return false;
    }
  };

  const parsePasted = (input: string): boolean => {
    startAttempt();
    return parse(input, copy.pasted);
  };

  /** A paste is previewed at once and never enters the field, which a large one would freeze. */
  const handlePaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = event.clipboardData.getData("text/plain");
    if (!pasted) return;
    const { selectionStart, selectionEnd } = event.currentTarget;
    const input = text.slice(0, selectionStart) + pasted + text.slice(selectionEnd);
    if (parsePasted(input) || exceedsStarListsLimit(input)) event.preventDefault();
  };

  const readFile = async (file: File) => {
    const current = startAttempt();
    if (!FILE_TYPES.test(file.name)) return setProblem({ text: copy.wrongType, details: [] });
    if (file.size > STAR_LISTS_MAX_BYTES) {
      return setProblem({ text: labels.errors.too_large, details: [] });
    }
    setWorking("file");
    let input: string | null = null;
    try {
      input = await file.text();
    } catch {
      // Reported below, unless a newer source has taken over.
    }
    if (current !== attempt.current) return;
    setWorking(null);
    if (input === null) setProblem({ text: copy.readFailed, details: [] });
    else parse(input, file.name);
  };

  const fetchLists = async () => {
    if (!onFetch) return;
    const current = startAttempt();
    const controller = new AbortController();
    request.current = controller;
    setWorking("github");
    let outcome: StarListsFetchOutcome;
    try {
      outcome = await onFetch(controller.signal);
    } catch {
      outcome = { ok: false, problem: "failed" };
    }
    if (current !== attempt.current || controller.signal.aborted) return;
    request.current = null;
    setWorking(null);
    if (outcome.ok) show(outcome.result, copy.fromGithub, outcome.partial);
    else setProblem({ text: copy.fetchProblems[outcome.problem], details: [] });
  };

  const handleDrop = (event: ReactDragEvent) => {
    // Without this the browser would leave the app and open the dropped file.
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !loaded) void readFile(file);
  };

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(STAR_LISTS_EXPORT_COMMAND);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const preview = loaded?.preview ?? null;
  const repos = useMemo(
    () => new Map(preview?.repos.map((repo) => [repo.fullName.toLowerCase(), repo])),
    [preview],
  );
  const names = useMemo(
    () => new Map(preview?.lists.map((list) => [list.id, list.name || labels.unnamedList])),
    [preview, labels],
  );
  const plan = useMemo(
    () => (preview ? planStarListsImport(preview, selection, { tags, applyTags }) : null),
    [preview, selection, tags, applyTags],
  );
  const collectionPlan = useMemo(
    () =>
      preview && applyCollections
        ? planStarListsCollections(preview, selection, { collections, names: collectionNames })
        : null,
    [preview, applyCollections, selection, collections, collectionNames],
  );
  const additions = collectionPlan?.additions ?? [];
  const newCollections = additions.filter(({ isNew }) => isNew).length;
  // A repository that only goes into a collection is a change as well.
  const count = new Set(
    [
      ...(plan?.entries ?? []).map(({ fullName }) => fullName),
      ...additions.flatMap(({ repoFullNames }) => repoFullNames),
    ],
  ).size;
  const unchanged = plan ? plan.newCount + plan.taggedCount + plan.unchangedCount - count : 0;
  const notes = preview ? describeStarListsNotes(preview, lang) : [];

  const pick = (listId: string, keys: ReadonlySet<string>) =>
    setSelection((prev) => new Map(prev).set(listId, keys));

  const pickWhere = (wanted: (repo: StarListsRepo) => boolean) => {
    if (!preview) return;
    setSelection(
      new Map(
        preview.lists.map((list) => [
          list.id,
          new Set(list.repoKeys.filter((key) => wanted(repos.get(key)!))),
        ]),
      ),
    );
  };

  const confirm = async () => {
    if (!plan || count === 0 || working) return;
    setProblem(null);
    setWorking("import");
    try {
      await onImport(plan.entries, additions);
    } catch {
      setProblem({ text: copy.importFailed, details: [] });
    } finally {
      setWorking(null);
    }
  };

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="star-lists-backdrop"
      // Selecting text and releasing outside the panel is not a request to close.
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedBackdrop.current) onClose();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (!loaded) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-subtitle`}
        lang={lang}
        data-testid="star-lists-dialog"
        tabIndex={-1}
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
            <span
              data-testid="star-lists-privacy"
              className="badge-subtle mt-1.5 max-w-full"
              style={{ whiteSpace: "normal", lineHeight: 1.4 }}
            >
              <ShieldCheck size={13} weight="fill" aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 break-words">{copy.privacy}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            data-testid="star-lists-close"
            className={`btn-ghost w-9 shrink-0 [@media(hover:none)]:w-11 ${TOUCH} ${FOCUS}`}
            style={{ padding: 0 }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 text-[13px]">
          {loaded === null || preview === null ? (
            <>
              {onFetch ? (
                <section
                  aria-labelledby={`${id}-fetch`}
                  className="flex min-w-0 flex-col items-start gap-2 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3 py-3"
                >
                  <h3 id={`${id}-fetch`} className="m-0 text-[13px] font-medium">
                    {copy.fetchTitle}
                  </h3>
                  <p id={`${id}-fetch-hint`} className={HINT}>
                    {copy.fetchHint}
                  </p>
                  <button
                    type="button"
                    // One button for both states, so that focus stays where it is.
                    onClick={() => (working === "github" ? void startAttempt() : void fetchLists())}
                    aria-describedby={`${id}-fetch-hint`}
                    data-testid="star-lists-fetch"
                    className={`btn-secondary max-w-full ${TOUCH} ${FOCUS}`}
                  >
                    <GithubLogo size={15} aria-hidden="true" className="shrink-0" />
                    <span className="min-w-0 truncate">
                      {working === "github" ? copy.cancelFetch : copy.fetch}
                    </span>
                  </button>
                </section>
              ) : (
                <p className={HINT} data-testid="star-lists-not-connected">
                  {copy.notConnected}
                </p>
              )}

              <div
                data-testid="star-lists-dropzone"
                data-dragging={dragging}
                className={`flex min-w-0 flex-col items-center gap-2 rounded-[var(--radius-md)] border border-dashed px-3 py-5 text-center ${
                  dragging
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border-strong)] bg-transparent"
                }`}
              >
                <FileArrowUp size={24} aria-hidden="true" className="text-[var(--ink-muted)]" />
                <p className="m-0 max-w-full break-words text-[var(--ink-secondary)]">{copy.dropHint}</p>
                <button
                  ref={chooseRef}
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-describedby={`${id}-limit`}
                  data-testid="star-lists-choose"
                  className={`btn-secondary ${TOUCH} ${FOCUS}`}
                >
                  {copy.chooseFile}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,.tsv,.md,.markdown,.txt"
                  hidden
                  data-testid="star-lists-file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void readFile(file);
                    // Lets the same file be chosen again after an error.
                    event.target.value = "";
                  }}
                />
                <p id={`${id}-limit`} className={HINT}>
                  {copy.fileLimit}
                </p>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <label htmlFor={`${id}-paste`} className="font-medium text-[var(--ink-secondary)]">
                  {copy.pasteLabel}
                </label>
                <textarea
                  id={`${id}-paste`}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onPaste={handlePaste}
                  placeholder={copy.pastePlaceholder}
                  spellCheck={false}
                  rows={5}
                  data-testid="star-lists-paste"
                  className="field-input font-mono-code min-w-0 max-w-full resize-y px-2.5 py-2"
                />
                <button
                  type="button"
                  onClick={() => parsePasted(text)}
                  disabled={text.trim() === ""}
                  data-testid="star-lists-parse"
                  className={`btn-secondary self-end ${TOUCH} ${FOCUS}`}
                >
                  {copy.preview}
                </button>
              </div>

              <details className="min-w-0" data-testid="star-lists-help">
                <summary className={`cursor-pointer py-1 text-[12.5px] text-[var(--ink-secondary)] ${FOCUS}`}>
                  {copy.exportHelp}
                </summary>
                <div className="flex min-w-0 flex-col items-start gap-2 pt-1.5">
                  <p className={HINT}>{copy.exportHint}</p>
                  <code
                    data-testid="star-lists-command"
                    className="font-mono-code block w-full min-w-0 select-all break-all rounded-[var(--radius-xs)] bg-[var(--surface-subtle)] px-2.5 py-2 text-[11.5px]"
                  >
                    {STAR_LISTS_EXPORT_COMMAND}
                  </code>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copyCommand()}
                      data-testid="star-lists-copy"
                      className={`btn-ghost ${TOUCH} ${FOCUS}`}
                    >
                      <Copy size={14} aria-hidden="true" />
                      {copy.copyCommand}
                    </button>
                    <span role="status" className="text-[12px] text-[var(--ink-secondary)]">
                      {copyState && (copyState === "copied" ? copy.copied : copy.copyFailed)}
                    </span>
                  </div>
                </div>
              </details>
            </>
          ) : (
            <section
              ref={previewRef}
              tabIndex={-1}
              aria-label={copy.previewLabel}
              data-testid="star-lists-preview"
              className="flex min-w-0 flex-col gap-3"
              // Focused by code only. Inline, because the global focus ring outranks utilities.
              style={{ outline: "none" }}
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span
                  title={loaded.source}
                  data-testid="star-lists-source"
                  className="min-w-0 truncate font-medium"
                >
                  {loaded.source}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setProblem(null);
                    setLoaded(null);
                  }}
                  disabled={importing}
                  data-testid="star-lists-change"
                  className={`btn-ghost shrink-0 ${TOUCH} ${FOCUS}`}
                >
                  {copy.changeSource}
                </button>
              </div>

              <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ["lists", labels.lists, preview.lists.length],
                    ["repos", labels.repos, preview.repos.length],
                    ["new", labels.newRepos, preview.newCount],
                    ["owned", labels.inLibrary, preview.inLibraryCount],
                  ] as const
                ).map(([key, label, value]) => (
                  <div
                    key={key}
                    data-testid={`star-lists-stat-${key}`}
                    className="flex min-w-0 flex-col-reverse justify-end gap-0.5 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3 py-2"
                  >
                    <dt className="break-words text-[12px] text-[var(--ink-muted)]">{label}</dt>
                    <dd className="tabular m-0 text-[18px] font-semibold">{format(value)}</dd>
                  </div>
                ))}
              </dl>
              {loaded.partial && (
                <p className="m-0 text-[12.5px] text-[var(--status-warn)]" data-testid="star-lists-partial">
                  {copy.partial}
                </p>
              )}
              {notes.length > 0 && (
                <ul
                  data-testid="star-lists-notes"
                  className="tabular m-0 flex min-w-0 list-none flex-col gap-0.5 p-0 text-[12px] text-[var(--ink-muted)]"
                >
                  {notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}

              <div className="flex min-w-0 flex-col">
                <label className={`flex min-w-0 cursor-pointer items-center gap-2 ${TOUCH}`}>
                  <input
                    type="checkbox"
                    checked={applyTags}
                    disabled={importing}
                    onChange={(event) => setApplyTags(event.target.checked)}
                    aria-describedby={`${id}-tags-hint`}
                    data-testid="star-lists-apply-tags"
                    className={BOX}
                  />
                  <span className="min-w-0 font-medium">{copy.applyTags}</span>
                </label>
                <p id={`${id}-tags-hint`} className={`${HINT} pl-6`}>
                  {copy.applyTagsHint}
                </p>
                <label className={`flex min-w-0 cursor-pointer items-center gap-2 ${TOUCH}`}>
                  <input
                    type="checkbox"
                    checked={applyCollections}
                    disabled={importing}
                    onChange={(event) => setApplyCollections(event.target.checked)}
                    aria-describedby={`${id}-collections-hint`}
                    data-testid="star-lists-apply-collections"
                    className={BOX}
                  />
                  <span className="min-w-0 font-medium">{copy.applyCollections}</span>
                </label>
                <p id={`${id}-collections-hint`} className={`${HINT} pl-6`}>
                  {copy.applyCollectionsHint}
                </p>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", copy.selectAll, () => true],
                    ["new", copy.selectNew, (repo) => !repo.inLibrary],
                    ["none", copy.selectNone, () => false],
                  ] as ReadonlyArray<[string, string, (repo: StarListsRepo) => boolean]>
                ).map(([key, label, wanted]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => pickWhere(wanted)}
                    disabled={importing}
                    data-testid={`star-lists-pick-${key}`}
                    className={`${key === "none" ? "btn-ghost" : "btn-secondary"} ${TOUCH} ${FOCUS}`}
                  >
                    {label}
                  </button>
                ))}
                <span
                  role="status"
                  data-testid="star-lists-selected"
                  className="tabular min-w-0 text-[12.5px] text-[var(--ink-secondary)]"
                >
                  {[
                    copy.selected(format(count)),
                    ...(unchanged > 0 ? [copy.unchanged(format(unchanged))] : []),
                    ...(newCollections > 0 ? [copy.newCollections(format(newCollections))] : []),
                    ...(additions.length > newCollections
                      ? [copy.filledCollections(format(additions.length - newCollections))]
                      : []),
                  ].join(" · ")}
                </span>
              </div>

              <ul aria-label={labels.lists} className="m-0 flex min-w-0 list-none flex-col gap-2 p-0">
                {preview.lists.map((list) => (
                  <ListSection
                    key={list.id}
                    list={list}
                    repos={repos}
                    names={names}
                    picked={selection.get(list.id) ?? new Set()}
                    tag={applyTags ? (tags.get(list.id) ?? "") : null}
                    collection={
                      collectionPlan && {
                        name: collectionNames.get(list.id) ?? collectionPlan.rows.get(list.id)!.name,
                        row: collectionPlan.rows.get(list.id)!,
                      }
                    }
                    open={openLists.has(list.id)}
                    busy={importing}
                    copy={copy}
                    labels={labels}
                    format={format}
                    onToggleOpen={() =>
                      setOpenLists((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(list.id)) next.add(list.id);
                        return next;
                      })
                    }
                    onPick={(keys) => pick(list.id, keys)}
                    onTag={(tag) => setTags((prev) => new Map(prev).set(list.id, tag))}
                    onCollection={(name) =>
                      setCollectionNames((prev) => new Map(prev).set(list.id, name))
                    }
                  />
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-0 border-t border-solid border-[var(--divider)] px-4 py-3">
          <div className="min-w-0 flex-1 basis-full text-[12.5px] empty:hidden sm:basis-0">
            {problem !== null && (
              <div role="alert" data-testid="star-lists-error">
                <p className="m-0 text-[var(--status-danger)]">{problem.text}</p>
                {problem.details.map((detail) => (
                  <p key={detail} className={HINT}>
                    {detail}
                  </p>
                ))}
              </div>
            )}
            {(working === "file" || working === "github") && (
              <p role="status" data-testid="star-lists-working" className="m-0 text-[var(--ink-secondary)]">
                {working === "file" ? copy.reading : copy.fetching}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="star-lists-cancel"
            className={`btn-ghost ${TOUCH} ${FOCUS}`}
          >
            {copy.cancel}
          </button>
          {preview !== null && (
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={count === 0 || working !== null}
              aria-busy={importing}
              data-testid="star-lists-confirm"
              className={`btn-primary max-w-full ${TOUCH} ${FOCUS}`}
              style={{ whiteSpace: "normal" }}
            >
              <Check size={15} weight="bold" aria-hidden="true" className="shrink-0" />
              {importing
                ? copy.importing
                : count === 0
                  ? copy.nothingToImport
                  : copy.confirm(format(count))}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
