import type { ReactNode } from "react";
import { CaretDown } from "@phosphor-icons/react";

interface DrawerSectionHeaderProps {
  title: ReactNode;
  titleId?: string;
  titleTestId?: string;
  /** What the reader learns without opening the section. */
  children?: ReactNode;
  expanded: boolean;
  /** Id of the element that the button shows and hides. */
  panelId: string;
  /** The accessible name of the button, which only draws a caret. */
  toggleLabel: string;
  toggleTestId: string;
  onToggle: () => void;
}

/** The one header of every folding section in the drawer. All of it can be clicked. */
export function DrawerSectionHeader({
  title,
  titleId,
  titleTestId,
  children,
  expanded,
  panelId,
  toggleLabel,
  toggleTestId,
  onToggle,
}: DrawerSectionHeaderProps) {
  return (
    <div className="drawer-section-head">
      <div className="min-w-0 flex-1">
        <h3
          id={titleId}
          data-testid={titleTestId}
          className="m-0 text-[13.5px] font-semibold leading-[1.45] text-[var(--ink)]"
        >
          {title}
        </h3>
        {children}
      </div>
      <button
        type="button"
        data-testid={toggleTestId}
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-label={toggleLabel}
        onClick={onToggle}
        className="drawer-section-toggle"
      >
        <CaretDown size={13} aria-hidden="true" className="drawer-section-caret" />
      </button>
    </div>
  );
}

/** The line below the title of a section. */
export const SECTION_STATUS_CLASS = "m-0 mt-0.5 text-[12px] leading-[1.5]";

/** Holds the place of a section whose code is still loading; `className` sets its height. */
export function DrawerSectionPlaceholder({ className }: { className: string }) {
  return (
    <div aria-hidden="true" data-section-placeholder className={`px-4 pt-[18px] ${className}`}>
      <div className="skeleton-line w-2/5" />
      <div className="skeleton-line mt-2.5 w-3/5" />
    </div>
  );
}
