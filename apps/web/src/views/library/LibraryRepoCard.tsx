import { useRef, useState, type ComponentProps, type FormEvent } from "react";
import {
  ArrowClockwise,
  ArrowUpRight,
  BookmarkSimple,
  DotsThree,
  FolderSimpleMinus,
  NotePencil,
  Star,
  Trash,
} from "@phosphor-icons/react";
import {
  isRepoUsageStatus,
  REPO_USAGE_STATUSES,
  type Repo,
  type StarCollection,
  type StarHealthRepoReport,
  type SupportedLocale,
} from "@asterism/core";
import { useBackLayer } from "../../hooks/useBackNavigation";
import { useJustSynced } from "../../hooks/useJustSynced";
import { compactAge, formatStars, languageColor } from "../../lib/format";
import { cleanRepoDescription } from "../../lib/repoText";
import type { StarSyncStatus } from "../../store/githubStarSync";
import { CollectionMenu } from "./CollectionMenu";
import { LIBRARY_MOBILE_COPY, type LibraryMobileCopy } from "./mobileStrings";
import { isStale, type LibraryEntry, type StarManagerActions, type Translate } from "./model";
import { readNoteDraft, writeNoteDraft } from "./noteDrafts";
import { MENU_ITEM_CLASS, Popover } from "./Popover";
import { RowActionsSheet } from "./RowActionsSheet";
import { StageRing } from "./StageRing";
import { addTags, TagTokenInput } from "./TagTokenInput";

const MAX_TAGS = 2;
/** Tags one repository can carry. Rows that already have more (auto-tagging) keep them. */
const TAG_LIMIT = 6;

/** Only a failed sync is worth a badge; it retries on click. */
function StarSyncFailure({
  tr,
  status,
  onRetry,
}: {
  tr: Translate;
  status: StarSyncStatus;
  onRetry?: () => void;
}) {
  if (status === "pending" || status === "synced") return null;
  const label = tr(status === "no_token" ? "library.sync.noToken" : "library.sync.failed");
  return (
    <button
      type="button"
      onClick={onRetry}
      disabled={!onRetry}
      aria-label={label}
      title={label}
      className="badge-subtle btn-press cursor-pointer border-0 disabled:cursor-not-allowed"
      style={{ background: "var(--status-danger-soft)", color: "var(--status-danger)" }}
    >
      <ArrowClockwise size={11} weight="bold" />
      {tr("library.row.syncFailed")}
    </button>
  );
}

function NoteEditor({
  tr,
  copy,
  owner,
  fullName,
  note,
  tags,
  onSave,
  onClose,
}: {
  tr: Translate;
  copy: LibraryMobileCopy;
  /** The account and mode the draft belongs to. */
  owner: string;
  fullName: string;
  note: string;
  tags: readonly string[];
  onSave: (note: string, tags: string[]) => void;
  onClose: () => void;
}) {
  const [saved] = useState(() => ({ note, tags: [...tags] }));
  const [restored] = useState(() => readNoteDraft(owner, fullName));
  const [form, setForm] = useState(() => ({
    note: restored?.note ?? note,
    tags: restored?.tags ?? saved.tags,
    tagDraft: restored?.tagDraft ?? "",
  }));
  const { note: noteDraft, tags: tagList, tagDraft } = form;
  const limit = Math.max(TAG_LIMIT, tags.length);

  const edit = (patch: Partial<typeof form>) => {
    const next = { ...form, ...patch };
    setForm(next);
    writeNoteDraft(owner, fullName, {
      note: next.note === saved.note ? undefined : next.note,
      tags: next.tags.join("\n") === saved.tags.join("\n") ? undefined : next.tags,
      tagDraft: next.tagDraft,
    });
  };
  const discardDraft = () => writeNoteDraft(owner, fullName, {});
  // Back and Escape only leave the editor; the draft goes when it is saved or cancelled.
  useBackLayer(true, onClose);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // A word that was typed but not yet turned into a token counts too.
    const added = addTags(tagList, tagDraft, limit);
    // Too many: the form stays open and says so, instead of dropping some.
    if (added.rest.length > 0) return;
    onSave(noteDraft.trim(), added.tags);
    discardDraft();
    onClose();
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        // An input method uses Escape itself, to drop the word it is composing.
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        onClose();
      }}
      className="mt-3 space-y-2.5"
    >
      {/* A one-line field would join the lines of a longer note, such as a template. */}
      {/[\r\n]/.test(note + (restored?.note ?? "")) ? (
        <textarea
          value={noteDraft}
          rows={8}
          onChange={(event) => edit({ note: event.target.value })}
          placeholder={tr("library.notePlaceholder")}
          className="field-input block resize-y text-[13px]"
          autoFocus
        />
      ) : (
        <input
          type="text"
          value={noteDraft}
          onChange={(event) => edit({ note: event.target.value })}
          placeholder={tr("library.notePlaceholder")}
          className="field-input text-[13px]"
          autoFocus
        />
      )}
      <TagTokenInput
        copy={copy}
        tags={tagList}
        draft={tagDraft}
        limit={limit}
        hint={tr("library.tagsPlaceholder")}
        onChange={(nextTags, nextDraft) => edit({ tags: nextTags, tagDraft: nextDraft })}
      />
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            discardDraft();
            onClose();
          }}
          className="btn-ghost"
          style={{ padding: "6px 10px", fontSize: 12.5 }}
        >
          {tr("library.cancel")}
        </button>
        <button type="submit" className="btn-primary" style={{ padding: "6px 12px", fontSize: 12.5 }}>
          {tr("library.saveNote")}
        </button>
      </div>
    </form>
  );
}

export interface LibraryRepoCardProps {
  tr: Translate;
  locale?: SupportedLocale;
  entry: LibraryEntry;
  health?: StarHealthRepoReport;
  repo: Repo | undefined;
  /** The account and mode on screen; unsaved notes are kept for it alone. */
  draftOwner?: string;
  collections: readonly StarCollection[];
  starManager?: StarManagerActions;
  syncStatus?: StarSyncStatus;
  selected: boolean;
  /** A tap anywhere on the row picks it. */
  selecting?: boolean;
  /** Actions open in a sheet from the bottom. */
  phone?: boolean;
  /** The row that the list shortcuts act on. */
  current?: boolean;
  /** Its place in the whole list, from 1. The page holds only some of the rows. */
  position?: number;
  /** The length of the whole list. */
  listSize?: number;
  /** A click or focus inside the row makes it the current one. */
  onActivate?: () => void;
  onToggleSelected: () => void;
  onOpen: () => void;
  onRetryStarSync?: () => void;
  /** Saves a repository that is only starred on GitHub. */
  onKeep?: () => void;
  onUpdateNote: (note: string, tags: string[]) => void;
  /** Applies to repositories saved in Asterism. */
  onRemove: () => void;
  /** Takes the repository out of the list on screen. Omit outside a user-made list. */
  onRemoveFromList?: () => void;
  /** Removes the GitHub star of this repository; asks for a confirmation first. */
  onUnstarFromGithub?: () => void;
  /** The Smart Collections this repository is in, for the list menu. */
  smart?: ComponentProps<typeof CollectionMenu>["smart"];
}

export function LibraryRepoCard({
  tr,
  locale = "zh-TW",
  entry,
  health,
  repo,
  draftOwner = "",
  collections,
  starManager,
  syncStatus,
  selected,
  selecting = false,
  phone = false,
  current = false,
  position,
  listSize,
  onActivate,
  onToggleSelected,
  onOpen,
  onRetryStarSync,
  onKeep,
  onUpdateNote,
  onRemove,
  onRemoveFromList,
  onUnstarFromGithub,
  smart,
}: LibraryRepoCardProps) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [editing, setEditing] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const copy = LIBRARY_MOBILE_COPY[locale];
  // The unstar action is destructive, so it needs its own confirmation.
  const [confirmingUnstar, setConfirmingUnstar] = useState(false);
  const { star } = entry;
  const { fullName, note, tags } = star;
  const justSynced = useJustSynced(fullName, syncStatus);
  const kept = star.fromAsterismKeep;
  const [owner, name] = fullName.split("/", 2);
  const summary =
    cleanRepoDescription(entry.summary) ||
    cleanRepoDescription(entry.brief?.oneLiner) ||
    cleanRepoDescription(star.description);
  const readOnly = !starManager;
  const readOnlyTitle = readOnly ? tr("library.readOnly") : undefined;
  const noteLabel = tr(note || tags.length > 0 ? "library.editNote" : "library.addNote");
  const stageLabel = tr(`library.stage.${star.usageStatus}`);
  const sourceLabel = tr(star.fromGithubStar ? "library.source.both" : "library.source.kept");
  const pushedOn = star.pushedAt && tr("library.pushedOn", { date: star.pushedAt.slice(0, 10) });
  /** What the row leaves out, or cuts off when it is narrow. */
  const details = [
    pushedOn,
    star.keptAt && tr("library.savedOn", { date: star.keptAt.slice(0, 10) }),
    repo?.license,
    star.curators.map((login) => `@${login}`).join(", "),
    tags.map((tag) => `#${tag}`).join(" "),
    health?.replacementHint && tr("library.health.replacement", { repo: health.replacementHint }),
  ].filter(Boolean);

  /** The menu and the editor unmount what had focus; hand it back to the row's menu button. */
  const focusMenu = () =>
    rowRef.current?.querySelector<HTMLButtonElement>(".library-row-menu button")?.focus();
  const closeEditor = () => {
    setEditing(false);
    // Opened with a shortcut: back to the list, where the next key continues.
    const list = rowRef.current?.closest<HTMLElement>('ul[data-input="keyboard"]');
    if (list) list.focus({ preventScroll: true });
    else focusMenu();
  };

  return (
    <li
      ref={rowRef}
      data-testid={kept ? "library-saved-item" : "library-starred-item"}
      data-repo={fullName}
      data-selected={selected}
      data-current={current}
      aria-current={current || undefined}
      aria-posinset={position}
      aria-setsize={listSize}
      onFocus={onActivate}
      onClick={onActivate}
      onClickCapture={
        selecting
          ? (event) => {
              const target = event.target as Element;
              // A sheet in a portal bubbles here through React, but is not part of the row.
              if (!event.currentTarget.contains(target)) return;
              // The checkbox toggles by itself; anything else on the row toggles it too.
              if (target.closest("input.library-checkbox, .library-row-extra")) return;
              event.preventDefault();
              event.stopPropagation();
              onActivate?.();
              onToggleSelected();
            }
          : undefined
      }
      className={`library-row ${current ? "row-selected" : "row-interactive"}`}
    >
      <span className="library-row-check">
        <input
          type="checkbox"
          className="library-checkbox"
          checked={selected}
          onChange={onToggleSelected}
          aria-label={tr("library.select.one", { repo: fullName })}
        />
      </span>

      <div className="library-row-main">
        <div className="library-row-title">
          <button
            type="button"
            onClick={onOpen}
            title={fullName}
            className="library-row-name cursor-pointer border-0 bg-transparent p-0 text-left font-mono-code text-[14px] text-[var(--ink)] hover:underline"
          >
            <span className="library-row-owner text-[var(--ink-muted)]">{owner}/</span>
            <span className="library-row-repo font-semibold">{name}</span>
          </button>
          {star.archived && (
            <span className="badge-subtle" title={tr("library.health.statusArchived")}>
              {tr("library.list.archived")}
            </span>
          )}
          {health?.deprecated && (
            <span data-testid="library-deprecated" className="contents">
              <span className="badge-subtle" title={tr("library.health.deprecated")}>
                {tr("library.row.deprecated")}
              </span>
              {health.replacementHint && (
                <a
                  href={`https://github.com/${health.replacementHint}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="library-row-detail truncate hover:underline"
                >
                  {tr("library.health.replacement", { repo: health.replacementHint })}
                </a>
              )}
            </span>
          )}
          {syncStatus && <StarSyncFailure tr={tr} status={syncStatus} onRetry={onRetryStarSync} />}
          {star.usageStatus !== "inbox" && (
            <span data-testid="library-row-stage" className="library-row-detail truncate">
              {stageLabel}
            </span>
          )}
          {tags.length > 0 && (
            <span
              className="library-row-detail truncate"
              title={tags.map((tag) => `#${tag}`).join(" ")}
            >
              {tags
                .slice(0, MAX_TAGS)
                .map((tag) => `#${tag}`)
                .join(" ")}
            </span>
          )}
        </div>
        <p
          title={summary || undefined}
          className="m-0 truncate text-[13px] leading-[20px] text-[var(--ink-secondary)]"
        >
          {summary || tr("library.noDescription")}
        </p>
        {!editing && note && (
          <p className="library-row-note truncate" title={note}>
            {note}
          </p>
        )}
      </div>

      <div className="library-row-aside">
        <span className="library-row-stars">
          {kept && (
            <span
              role="img"
              aria-label={sourceLabel}
              title={sourceLabel}
              className={justSynced ? "sync-pop inline-flex" : "inline-flex"}
            >
              <BookmarkSimple size={12} weight="fill" />
            </span>
          )}
          {star.stars !== null && (
            <span className="inline-flex items-center gap-1">
              <Star size={11} weight="fill" className="text-[var(--ink-muted)]" />
              {formatStars(star.stars)}
            </span>
          )}
        </span>
        <div className="library-row-swap">
          <div className="library-row-facts">
            <span className="library-row-language" title={star.language || undefined}>
              {star.language && (
                <>
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: languageColor(star.language) }}
                  />
                  <span className="library-row-language-name truncate">{star.language}</span>
                </>
              )}
            </span>
            {star.pushedAt && (
              <time
                dateTime={star.pushedAt}
                title={pushedOn}
                style={isStale(star) ? { color: "var(--status-warn)" } : undefined}
              >
                {compactAge(star.pushedAt, locale)}
              </time>
            )}
          </div>

          <div className="library-row-actions">
            <span
              className="btn-ghost library-icon-button focus-ring-within"
              title={readOnlyTitle ?? stageLabel}
              style={readOnly ? { opacity: 0.5 } : undefined}
            >
              <StageRing stage={star.usageStatus} />
              <select
                value={star.usageStatus}
                onChange={(event) => {
                  const status = event.target.value;
                  if (isRepoUsageStatus(status)) starManager?.setRepoUsageStatus(fullName, status);
                }}
                disabled={readOnly}
                aria-label={tr("library.stage.aria", { repo: fullName })}
                className="library-stage-select"
              >
                {REPO_USAGE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {tr(`library.stage.${status}`)}
                  </option>
                ))}
              </select>
            </span>
            <CollectionMenu
              tr={tr}
              label={tr("library.collection.assignAria", { repo: fullName })}
              text={tr("library.collection.menu")}
              iconOnly
              collections={collections}
              memberOf={new Set(star.collections.map((collection) => collection.id))}
              disabled={readOnly}
              onPick={(id) => starManager?.toggleRepoCollection(id, fullName)}
              onCreate={(listName) =>
                Boolean(starManager?.createStarCollection(listName, { repoFullNames: [fullName] }))
              }
              smart={smart}
            />
            <button
              type="button"
              onClick={() => setEditing(true)}
              aria-label={noteLabel}
              title={noteLabel}
              className="btn-ghost library-icon-button library-note-button"
            >
              <NotePencil size={14} weight="regular" />
            </button>
            <span className="library-row-menu inline-flex">
              {phone ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={tr("library.row.more", { repo: fullName })}
                  className="btn-ghost library-icon-button"
                  onClick={() => setSheetOpen(true)}
                >
                  <DotsThree size={18} weight="bold" />
                </button>
              ) : (
              <Popover
                label={tr("library.row.more", { repo: fullName })}
                trigger={<DotsThree size={16} weight="bold" />}
                triggerProps={{
                  className: "btn-ghost library-icon-button",
                  title: tr("library.row.more", { repo: fullName }),
                }}
              >
                {(close) => (
                  <>
                    <button
                      type="button"
                      className={`${MENU_ITEM_CLASS} library-touch-item`}
                      onClick={() => {
                        close();
                        setEditing(true);
                      }}
                    >
                      <NotePencil size={14} weight="regular" />
                      {noteLabel}
                    </button>
                    {!kept && (
                      <button
                        type="button"
                        disabled={!onKeep}
                        title={onKeep ? undefined : tr("library.readOnly")}
                        className={MENU_ITEM_CLASS}
                        onClick={() => {
                          close();
                          onKeep?.();
                        }}
                      >
                        <BookmarkSimple size={14} weight="regular" />
                        {tr("library.convert")}
                      </button>
                    )}
                    <a
                      href={star.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={tr("library.goGithubAria", { repo: fullName })}
                      className={`${MENU_ITEM_CLASS} box-border no-underline`}
                      onClick={close}
                    >
                      <ArrowUpRight size={14} weight="regular" />
                      {tr("library.goGithub")}
                    </a>
                    {onRemoveFromList && (
                      <button
                        type="button"
                        className={MENU_ITEM_CLASS}
                        onClick={() => {
                          close();
                          onRemoveFromList();
                        }}
                      >
                        <FolderSimpleMinus size={14} weight="regular" />
                        {tr("library.select.removeFromList")}
                      </button>
                    )}
                    {kept && (
                      <button
                        type="button"
                        className={MENU_ITEM_CLASS}
                        onClick={() => {
                          close();
                          onRemove();
                        }}
                      >
                        <Trash size={14} weight="regular" />
                        {tr("library.remove")}
                      </button>
                    )}
                    {star.fromGithubStar && onUnstarFromGithub && (
                      <div className="mt-1 border-0 border-t border-solid border-[var(--divider)] pt-1">
                        <button
                          type="button"
                          data-testid={`library-unstar-github-${fullName}`}
                          className={MENU_ITEM_CLASS}
                          style={{ color: "var(--status-danger)" }}
                          onClick={() => {
                            close();
                            setConfirmingUnstar(true);
                          }}
                        >
                          <Star size={14} weight="regular" />
                          {tr("library.unstarGithub")}
                        </button>
                      </div>
                    )}
                    {details.length > 0 && (
                      <p className="m-0 mt-1 whitespace-normal break-words border-0 border-t border-solid border-[var(--divider)] px-2 pb-1 pt-2 text-[11.5px] leading-[1.5] text-[var(--ink-muted)]">
                        {details.join(" · ")}
                      </p>
                    )}
                  </>
                )}
              </Popover>
              )}
            </span>
          </div>
        </div>
      </div>

      {sheetOpen && (
        <RowActionsSheet
          tr={tr}
          copy={copy}
          entry={entry}
          health={health}
          summary={summary}
          details={details.filter((detail): detail is string => Boolean(detail))}
          noteLabel={noteLabel}
          collections={collections}
          starManager={starManager}
          smart={smart}
          onClose={() => setSheetOpen(false)}
          onEdit={() => setEditing(true)}
          onKeep={onKeep}
          onRemove={onRemove}
          onRemoveFromList={onRemoveFromList}
          onUnstar={
            star.fromGithubStar && onUnstarFromGithub ? () => setConfirmingUnstar(true) : undefined
          }
        />
      )}

      <div className="library-row-extra">
        {confirmingUnstar && (
          <div
            role="alertdialog"
            aria-label={tr("library.unstarGithubConfirm", { repo: fullName })}
            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-[12.5px]"
            style={{ background: "var(--status-danger-soft)", color: "var(--ink)" }}
            data-testid="library-unstar-github-confirm"
          >
            <span className="min-w-0 flex-1">
              {tr("library.unstarGithubConfirm", { repo: fullName })}
            </span>
            <span className="inline-flex shrink-0 items-center gap-2">
              <button
                type="button"
                className="btn-ghost library-tool library-tool-sm"
                style={{ paddingInline: 8, fontSize: 12 }}
                onClick={() => {
                  setConfirmingUnstar(false);
                  focusMenu();
                }}
              >
                {tr("library.unstarGithubCancel")}
              </button>
              <button
                type="button"
                autoFocus
                className="btn-secondary library-tool library-tool-sm"
                style={{ paddingInline: 8, fontSize: 12, color: "var(--status-danger)" }}
                onClick={() => {
                  setConfirmingUnstar(false);
                  onUnstarFromGithub?.();
                }}
              >
                {tr("library.unstarGithubConfirmAction")}
              </button>
            </span>
          </div>
        )}

        {editing && (
          <NoteEditor
            tr={tr}
            copy={copy}
            owner={draftOwner}
            fullName={fullName}
            note={note}
            tags={tags}
            onSave={onUpdateNote}
            onClose={closeEditor}
          />
        )}
      </div>
    </li>
  );
}
