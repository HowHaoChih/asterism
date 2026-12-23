export function LibraryEmpty({ title, body }: { title: string; body?: string }) {
  return (
    <div className="border-0 border-y border-solid border-[var(--border-subtle)] px-4 py-16 text-center">
      <p className="m-0 text-[14.5px] font-medium text-[var(--ink)]">{title}</p>
      {body && (
        <p className="mx-auto mb-0 mt-1.5 max-w-[52ch] text-[13px] text-[var(--ink-muted)]">{body}</p>
      )}
    </div>
  );
}
