import type { KeyboardEvent } from "react";
import { X } from "@phosphor-icons/react";
import type { LibraryMobileCopy } from "./mobileStrings";

const SEPARATOR = /[,，、\s]+/;

/** Adds the words of `text` to `tags`, without repeats and up to `limit`. */
export function addTags(tags: readonly string[], text: string, limit: number): string[] {
  const next = [...tags];
  for (const word of text.split(SEPARATOR)) {
    const tag = word.replace(/^#/, "");
    if (tag && next.length < limit && !next.includes(tag)) next.push(tag);
  }
  return next;
}

/** Tags as removable tokens. A comma, a space or Enter turns the typed word into one. */
export function TagTokenInput({
  copy,
  tags,
  draft,
  limit,
  onChange,
}: {
  copy: LibraryMobileCopy;
  tags: readonly string[];
  draft: string;
  limit: number;
  onChange: (tags: string[], draft: string) => void;
}) {
  const take = (value: string) => {
    if (!SEPARATOR.test(value)) return onChange([...tags], value);
    // The last word is still being typed unless a separator follows it.
    const words = value.split(SEPARATOR);
    const rest = words.pop() ?? "";
    onChange(addTags(tags, words.join(" "), limit), rest);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && draft.trim()) {
      // Enter on an empty field saves the form as before.
      event.preventDefault();
      onChange(addTags(tags, draft, limit), "");
    } else if (event.key === "Backspace" && !draft && tags.length > 0) {
      onChange(tags.slice(0, -1), "");
    }
  };
  return (
    <div className="field-input library-tokens">
      {tags.map((tag) => (
        <button
          key={tag}
          type="button"
          className="library-token"
          aria-label={copy.removeTag(tag)}
          onClick={() =>
            onChange(
              tags.filter((other) => other !== tag),
              draft,
            )
          }
        >
          #{tag}
          <X size={10} weight="bold" aria-hidden="true" />
        </button>
      ))}
      <input
        type="text"
        value={draft}
        aria-label={copy.addTag}
        placeholder={copy.addTag}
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
  );
}
