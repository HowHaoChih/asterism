import type { ComponentProps } from "react";
import {
  ArrowUpRight,
  BookmarkSimple,
  FolderSimpleMinus,
  Lightning,
  NotePencil,
  Star,
  Trash,
} from "@phosphor-icons/react";
import {
  isRepoUsageStatus,
  REPO_USAGE_STATUSES,
  type StarCollection,
  type StarHealthRepoReport,
} from "@asterism/core";
import { SelectField } from "../settings/controls";
import { CollectionNameForm, type CollectionMenu } from "./CollectionMenu";
import { LibrarySheet } from "./LibrarySheet";
import type { LibraryMobileCopy } from "./mobileStrings";
import type { LibraryEntry, StarManagerActions, Translate } from "./model";
import { MENU_ITEM_CLASS } from "./Popover";

interface RowActionsSheetProps {
  tr: Translate;
  copy: LibraryMobileCopy;
  entry: LibraryEntry;
  health?: StarHealthRepoReport;
  summary: string;
  details: readonly string[];
  noteLabel: string;
  collections: readonly StarCollection[];
  starManager?: StarManagerActions;
  smart?: ComponentProps<typeof CollectionMenu>["smart"];
  onClose: () => void;
  onEdit: () => void;
  onKeep?: () => void;
  onRemove: () => void;
  onRemoveFromList?: () => void;
  onUnstar?: () => void;
}

/** Everything about one repository that a row has no room for on a phone. */
export function RowActionsSheet({
  tr,
  copy,
  entry,
  health,
  summary,
  details,
  noteLabel,
  collections,
  starManager,
  smart,
  onClose,
  onEdit,
  onKeep,
  onRemove,
  onRemoveFromList,
  onUnstar,
}: RowActionsSheetProps) {
  const { star } = entry;
  const { fullName } = star;
  const memberOf = new Set(star.collections.map((collection) => collection.id));
  const readOnly = !starManager;
  /** Closes the sheet first: the dialog hands the focus back before the action moves it. */
  const then = (run?: () => void) => () => {
    onClose();
    if (run) window.setTimeout(run, 0);
  };
  const problems = health
    ? [
        health.archived && tr("library.health.statusArchived"),
        health.deprecated && tr("library.health.deprecated"),
        health.dormant && copy.dormant,
        health.noLicense && copy.noLicense,
        health.unorganized && copy.unorganized,
      ].filter(Boolean)
    : [];

  return (
    <LibrarySheet tr={tr} title={fullName} testId="library-row-sheet" onClose={onClose}>
      {summary && <p className="m-0 mb-2 text-[13px] text-[var(--ink-secondary)]">{summary}</p>}
      {details.length > 0 && (
        <p className="m-0 break-words text-[12px] leading-[1.6] text-[var(--ink-muted)]">
          {details.join(" · ")}
        </p>
      )}

      {health && (
        <section className="library-sheet-section" data-testid="library-row-health">
          <h3>{copy.health}</h3>
          <p className="m-0">{problems.length > 0 ? problems.join(" · ") : copy.healthy}</p>
          {health.replacementHint && (
            <a
              href={`https://github.com/${health.replacementHint}`}
              target="_blank"
              rel="noopener noreferrer"
              className="library-sheet-link"
            >
              {tr("library.health.replacement", { repo: health.replacementHint })}
            </a>
          )}
        </section>
      )}

      <section className="library-sheet-section">
        {readOnly && <p className="m-0 text-[var(--ink-muted)]">{tr("library.readOnly")}</p>}
        <SelectField
          value={star.usageStatus}
          disabled={readOnly}
          aria-label={tr("library.stage.aria", { repo: fullName })}
          onChange={(event) => {
            const status = event.target.value;
            if (isRepoUsageStatus(status)) starManager?.setRepoUsageStatus(fullName, status);
          }}
          className="h-11 w-full text-[16px]"
        >
          {REPO_USAGE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {tr(`library.stage.${status}`)}
            </option>
          ))}
        </SelectField>
      </section>

      <section className="library-sheet-section">
        <h3>{tr("library.collection.menu")}</h3>
        {collections.map((collection) => (
          <label key={collection.id} className={MENU_ITEM_CLASS}>
            <input
              type="checkbox"
              className="library-checkbox"
              disabled={readOnly}
              checked={memberOf.has(collection.id)}
              onChange={() => starManager?.toggleRepoCollection(collection.id, fullName)}
            />
            <span className="min-w-0 truncate">{collection.name}</span>
          </label>
        ))}
        {smart?.collections.map((collection) => (
          <button
            key={collection.id}
            type="button"
            className={MENU_ITEM_CLASS}
            onClick={then(() => smart.onOpen(collection.id))}
          >
            <Lightning size={14} weight="regular" aria-hidden="true" />
            <span className="min-w-0 truncate">{collection.name}</span>
          </button>
        ))}
        {!readOnly && (
          <CollectionNameForm
            tr={tr}
            label={tr("library.rail.create")}
            submitLabel={tr("library.collection.confirmCreate")}
            onSubmit={(name) =>
              Boolean(starManager?.createStarCollection(name, { repoFullNames: [fullName] }))
            }
          />
        )}
      </section>

      <section className="library-sheet-section">
        <button type="button" className={MENU_ITEM_CLASS} onClick={then(onEdit)}>
          <NotePencil size={16} weight="regular" aria-hidden="true" />
          {noteLabel}
        </button>
        {!star.fromAsterismKeep && (
          <button
            type="button"
            disabled={!onKeep}
            className={MENU_ITEM_CLASS}
            onClick={then(onKeep)}
          >
            <BookmarkSimple size={16} weight="regular" aria-hidden="true" />
            {tr("library.convert")}
          </button>
        )}
        <a
          href={star.htmlUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={tr("library.goGithubAria", { repo: fullName })}
          className={`${MENU_ITEM_CLASS} box-border no-underline`}
          onClick={onClose}
        >
          <ArrowUpRight size={16} weight="regular" aria-hidden="true" />
          {tr("library.goGithub")}
        </a>
        {onRemoveFromList && (
          <button type="button" className={MENU_ITEM_CLASS} onClick={then(onRemoveFromList)}>
            <FolderSimpleMinus size={16} weight="regular" aria-hidden="true" />
            {tr("library.select.removeFromList")}
          </button>
        )}
        {star.fromAsterismKeep && (
          <button type="button" className={MENU_ITEM_CLASS} onClick={then(onRemove)}>
            <Trash size={16} weight="regular" aria-hidden="true" />
            {tr("library.remove")}
          </button>
        )}
        {onUnstar && (
          <button
            type="button"
            data-testid={`library-unstar-github-${fullName}`}
            className={MENU_ITEM_CLASS}
            style={{ color: "var(--status-danger)" }}
            onClick={then(onUnstar)}
          >
            <Star size={16} weight="regular" aria-hidden="true" />
            {tr("library.unstarGithub")}
          </button>
        )}
      </section>
    </LibrarySheet>
  );
}
