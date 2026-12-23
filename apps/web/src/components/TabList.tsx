import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<Id extends string> {
  id: Id;
  label: string;
  icon?: ReactNode;
  /** Shown after the label, usually a count. */
  badge?: ReactNode;
}

interface TabListProps<Id extends string> {
  ariaLabel: string;
  items: ReadonlyArray<TabItem<Id>>;
  activeId: Id;
  onSelect: (id: Id) => void;
  /**
   * Connects the tabs with their panel; spread `tabPanelProps` with the same prefix on it.
   * Leave it out while no panel carries the id, so `aria-controls` never points at nothing.
   */
  panelIdPrefix?: string;
  className?: string;
}

const tabId = (prefix: string, id: string) => `${prefix}-tab-${id}`;
const panelId = (prefix: string, id: string) => `${prefix}-panel-${id}`;

/** The attributes of the panel that shows the active tab. */
export function tabPanelProps(prefix: string, activeId: string) {
  return {
    id: panelId(prefix, activeId),
    role: "tabpanel",
    "aria-labelledby": tabId(prefix, activeId),
  } as const;
}

/**
 * The tab strip of a page header (WAI-ARIA tabs with automatic activation).
 *
 * The strip is a single Tab stop. Left / Right wrap around, Home / End jump to the ends, and
 * the tab that receives the focus is selected at once. `app.css` draws the sliding bar.
 */
export function TabList<Id extends string>({
  ariaLabel,
  items,
  activeId,
  onSelect,
  panelIdPrefix,
  className,
}: TabListProps<Id>) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (ev: KeyboardEvent<HTMLButtonElement>, index: number) => {
    // Alt + Left is "back" in the browser.
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const last = items.length - 1;
    let next: number;
    if (ev.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (ev.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = last;
    else return;
    ev.preventDefault();
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    if (items[next].id !== activeId) onSelect(items[next].id);
  };

  return (
    <div ref={listRef} role="tablist" aria-label={ariaLabel} className={className}>
      {items.map(({ id, label, icon, badge }, index) => {
        const active = id === activeId;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={panelIdPrefix && tabId(panelIdPrefix, id)}
            aria-selected={active}
            aria-controls={panelIdPrefix && panelId(panelIdPrefix, id)}
            tabIndex={active ? 0 : -1}
            onClick={() => onSelect(id)}
            onKeyDown={(ev) => onKeyDown(ev, index)}
            className="tab-underline"
          >
            {icon}
            <span className="no-shift-label" data-label={label}>
              {label}
            </span>
            {badge}
          </button>
        );
      })}
    </div>
  );
}
