import { useState, type FormEvent } from "react";
import { FolderSimplePlus, Lightning } from "@phosphor-icons/react";
import type { SmartCollection, StarCollection } from "@asterism/core";
import type { Translate } from "./model";
import { MENU_ITEM_CLASS, Popover } from "./Popover";

interface NameFormProps {
  tr: Translate;
  label: string;
  submitLabel: string;
  initial?: string;
  autoFocus?: boolean;
  /** Default: the one of a list. */
  placeholder?: string;
  /**
   * Returns false when the name is blank or taken, or a message saying what else is wrong;
   * the form then stays open.
   */
  onSubmit: (name: string) => boolean | string;
  onCancel?: () => void;
}

/** One-line form for the name of a list or view, shared by create and rename. */
export function CollectionNameForm({
  tr,
  label,
  submitLabel,
  initial = "",
  autoFocus,
  placeholder,
  onSubmit,
  onCancel,
}: NameFormProps) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = onSubmit(name);
    setError(result === true ? null : result || tr("library.rail.nameInvalid"));
    if (result === true) setName("");
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !onCancel) return;
        event.stopPropagation();
        onCancel();
      }}
      className="w-full min-w-[190px]"
    >
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          autoFocus={autoFocus}
          maxLength={60}
          placeholder={placeholder ?? tr("library.rail.namePlaceholder")}
          aria-label={label}
          aria-invalid={error !== null}
          className="field-input h-7 min-w-0 flex-1 px-2 py-0 text-[12.5px]"
        />
        <button type="submit" className="btn-secondary library-tool library-tool-sm" style={{ paddingInline: 9, fontSize: 12 }}>
          {submitLabel}
        </button>
      </div>
      {error && (
        <p role="alert" className="m-0 mt-1 text-[11.5px] leading-[1.45] text-[var(--status-danger)]">
          {error}
        </p>
      )}
    </form>
  );
}

interface CollectionMenuProps {
  tr: Translate;
  /** Accessible name; the visible text is `text`. */
  label: string;
  text: string;
  /** Shows only the icon; `text` becomes the tooltip. */
  iconOnly?: boolean;
  collections: readonly StarCollection[];
  /** Ids already containing the repository. Omit for a selection of several. */
  memberOf?: ReadonlySet<string>;
  disabled: boolean;
  placement?: "bottom" | "top";
  onPick: (collectionId: string) => void;
  /** Creates a list holding the repositories; false when the name is rejected. */
  onCreate: (name: string) => boolean;
  /** The Smart Collections the repository is in. Rules decide that, so they can only be opened. */
  smart?: {
    title: string;
    collections: ReadonlyArray<Pick<SmartCollection, "id" | "name">>;
    onOpen: (id: string) => void;
  };
}

/** Puts one repository or a selection into lists. */
export function CollectionMenu({
  tr,
  label,
  text,
  iconOnly = false,
  collections,
  memberOf,
  disabled,
  placement,
  onPick,
  onCreate,
  smart,
}: CollectionMenuProps) {
  return (
    <Popover
      label={label}
      placement={placement}
      trigger={
        <>
          <FolderSimplePlus size={14} weight={memberOf?.size ? "fill" : "regular"} />
          {!iconOnly && <span className="max-sm:hidden">{text}</span>}
        </>
      }
      triggerProps={{
        disabled,
        title: disabled ? tr("library.readOnly") : text,
        ...(iconOnly
          ? { className: "btn-ghost library-icon-button library-lists-button" }
          : {
              className: "btn-ghost library-tool library-tool-sm",
              style: { paddingInline: 8, fontSize: 12 },
            }),
      }}
    >
      {(close) => (
        <>
          {collections.length === 0 ? (
            <p className="m-0 px-2 py-1.5 text-[12px] text-[var(--ink-muted)]">
              {tr("library.collection.none")}
            </p>
          ) : (
            <div className="max-h-[220px] overflow-y-auto">
              {collections.map((collection) =>
                memberOf ? (
                  <label key={collection.id} className={MENU_ITEM_CLASS}>
                    <input
                      type="checkbox"
                      className="library-checkbox"
                      checked={memberOf.has(collection.id)}
                      onChange={() => onPick(collection.id)}
                    />
                    <span className="min-w-0 truncate">{collection.name}</span>
                  </label>
                ) : (
                  <button
                    key={collection.id}
                    type="button"
                    className={MENU_ITEM_CLASS}
                    onClick={() => {
                      onPick(collection.id);
                      close();
                    }}
                  >
                    <span className="min-w-0 truncate">{collection.name}</span>
                  </button>
                ),
              )}
            </div>
          )}
          {smart && smart.collections.length > 0 && (
            <div role="group" aria-label={smart.title} className="mt-1 border-0 border-t border-solid border-[var(--divider)]">
              <p aria-hidden="true" className="library-menu-heading">
                {smart.title}
              </p>
              {smart.collections.map((collection) => (
                <button
                  key={collection.id}
                  type="button"
                  className={MENU_ITEM_CLASS}
                  onClick={() => {
                    close();
                    smart.onOpen(collection.id);
                  }}
                >
                  <Lightning size={14} weight="regular" className="shrink-0" aria-hidden="true" />
                  <span className="min-w-0 truncate">{collection.name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-1 border-0 border-t border-solid border-[var(--divider)] px-1 pb-0.5 pt-2">
            <CollectionNameForm
              tr={tr}
              label={tr("library.rail.create")}
              submitLabel={tr("library.collection.confirmCreate")}
              onSubmit={(name) => {
                const ok = onCreate(name);
                if (ok) close();
                return ok;
              }}
            />
          </div>
        </>
      )}
    </Popover>
  );
}
