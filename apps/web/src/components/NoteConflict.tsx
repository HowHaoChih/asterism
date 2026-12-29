import { useId } from "react";
import type { LibraryMobileCopy } from "../views/library/mobileStrings";

/** A field that was changed here and elsewhere. Nothing is saved until one of both is chosen. */
export function NoteConflict({
  copy,
  message,
  saved,
  onKeepMine,
  onUseNewer,
}: {
  copy: LibraryMobileCopy;
  message: string;
  saved: string;
  onKeepMine: () => void;
  onUseNewer: () => void;
}) {
  const id = useId();
  return (
    <div
      data-note-conflict
      className="space-y-2 rounded-[var(--radius-sm)] px-3 py-2 text-[12.5px]"
      style={{ background: "var(--status-warn-soft)", color: "var(--ink)" }}
    >
      <p id={id} role="alert" className="m-0 whitespace-pre-wrap break-words">
        {message} <span className="font-medium">{saved || copy.emptyValue}</span>
      </p>
      <div className="flex flex-wrap justify-end gap-3">
        <button
          type="button"
          aria-describedby={id}
          className="btn-secondary"
          style={{ padding: "6px 10px", fontSize: 12.5 }}
          onClick={onKeepMine}
        >
          {copy.keepMine}
        </button>
        <button
          type="button"
          aria-describedby={id}
          className="btn-secondary"
          style={{ padding: "6px 10px", fontSize: 12.5 }}
          onClick={onUseNewer}
        >
          {copy.useNewer}
        </button>
      </div>
    </div>
  );
}
