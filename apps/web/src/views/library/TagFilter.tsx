import type { CSSProperties } from "react";

interface TagFilterProps {
  ariaLabel: string;
  allLabel: string;
  tags: Array<{ tag: string; count: number }>;
  active: string | null;
  onChange: (tag: string | null) => void;
}

const CHIP =
  "btn-press library-chip inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] border-0 px-2.5 text-[12px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]";

function chipStyle(selected: boolean): CSSProperties {
  return {
    background: selected ? "var(--surface-active)" : "transparent",
    color: selected ? "var(--ink)" : "var(--ink-muted)",
  };
}

/** Tag filter with single-select/cancel chips. The row around it scrolls. */
export function TagFilter({ ariaLabel, allLabel, tags, active, onChange }: TagFilterProps) {
  return (
    <div className="library-filters-group" role="group" aria-label={ariaLabel}>
      <button
        type="button"
        aria-pressed={active === null}
        onClick={() => onChange(null)}
        className={CHIP}
        style={chipStyle(active === null)}
      >
        {allLabel}
      </button>
      {tags.map(({ tag, count }) => (
        <button
          key={tag}
          type="button"
          aria-pressed={active === tag}
          onClick={() => onChange(active === tag ? null : tag)}
          className={CHIP}
          style={chipStyle(active === tag)}
        >
          #{tag}
          <span className="tabular text-[11px]" style={{ color: "var(--ink-muted)" }}>
            {count}
          </span>
        </button>
      ))}
    </div>
  );
}
