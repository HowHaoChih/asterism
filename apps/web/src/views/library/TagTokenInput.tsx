import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { X } from "@phosphor-icons/react";
import type { LibraryMobileCopy } from "./mobileStrings";

const SEPARATOR = /[,，、\s]+/;

/**
 * Adds the words of `text` to `tags`, without repeats and up to `limit`. The words that no longer
 * fit come back in `rest`, so nothing typed is lost.
 */
export function addTags(
  tags: readonly string[],
  text: string,
  limit: number,
): { tags: string[]; rest: string[] } {
  const next = [...tags];
  const rest: string[] = [];
  for (const word of text.split(SEPARATOR)) {
    const tag = word.replace(/^#/, "");
    if (!tag || next.includes(tag)) continue;
    if (next.length < limit) next.push(tag);
    else rest.push(tag);
  }
  return { tags: next, rest };
}

/** Tags as removable tokens. A comma or a space turns the typed word into one. */
export function TagTokenInput({
  copy,
  tags,
  draft,
  limit,
  hint,
  onChange,
}: {
  copy: LibraryMobileCopy;
  tags: readonly string[];
  draft: string;
  limit: number;
  /** Shown while there is no tag yet. */
  hint?: string;
  onChange: (tags: string[], draft: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const removedAt = useRef<number | null>(null);
  // The focused token is gone: go on with the one that took its place, or with the field.
  useLayoutEffect(() => {
    const index = removedAt.current;
    if (index === null) return;
    removedAt.current = null;
    const root = rootRef.current;
    const next = root?.querySelectorAll<HTMLElement>(".library-token")[index];
    (next ?? root?.querySelector("input"))?.focus();
  }, [tags]);
  const take = (value: string) => {
    if (!SEPARATOR.test(value)) return onChange([...tags], value);
    // The last word is still being typed unless a separator follows it.
    const words = value.split(SEPARATOR);
    const typing = words.pop() ?? "";
    const added = addTags(tags, words.join(" "), limit);
    onChange(added.tags, added.rest.length > 0 ? [...added.rest, typing].join(" ") : typing);
  };
  // Enter is left alone: it saves the form, the typed word included.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Backspace" && !draft && tags.length > 0) onChange(tags.slice(0, -1), "");
  };
  const full = addTags(tags, draft, limit).rest.length > 0;
  return (
    <>
    <div ref={rootRef} className="field-input library-tokens">
      {tags.map((tag, index) => (
        <button
          key={tag}
          type="button"
          className="library-token"
          aria-label={copy.removeTag(tag)}
          onClick={() => {
            removedAt.current = index;
            onChange(
              tags.filter((other) => other !== tag),
              draft,
            );
          }}
        >
          #{tag}
          <X size={10} weight="bold" aria-hidden="true" />
        </button>
      ))}
      <input
        type="text"
        value={draft}
        aria-label={copy.addTag}
        placeholder={(tags.length === 0 && hint) || copy.addTag}
        enterKeyHint="done"
        autoCapitalize="none"
        onChange={(event) =>
          (event.nativeEvent as InputEvent).isComposing
            ? onChange([...tags], event.target.value)
            : take(event.target.value)
        }
        onCompositionEnd={(event) => take(event.currentTarget.value)}
        onKeyDown={onKeyDown}
      />
    </div>
    <p role="status" className="m-0 text-[12px] text-[var(--status-danger)] empty:hidden">
      {full && copy.tagLimit(limit)}
    </p>
    </>
  );
}
