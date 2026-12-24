import type { ReactNode } from "react";

interface LibraryEmptyProps {
  title: string;
  body?: string;
  /** The way out, e.g. a button that takes the filters back. */
  action?: ReactNode;
}

export function LibraryEmpty({ title, body, action }: LibraryEmptyProps) {
  return (
    <div className="library-empty">
      <p className="m-0 text-[14.5px] font-medium text-[var(--ink)]">{title}</p>
      {body && (
        <p className="m-0 mt-1.5 max-w-[52ch] text-[13px] text-[var(--ink-muted)]">{body}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
