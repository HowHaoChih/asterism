import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useBackLayer } from "../../hooks/useBackNavigation";
import "./popover.css";

const PHONE = "(max-width: 47.99rem) and (pointer: coarse)";

/** Smallest gap between a panel and the screen edge, in px. */
const SCREEN_MARGIN = 24;
/** Distance of a panel from its trigger, in px. */
const PANEL_GAP = 6;
/** A panel is never cut shorter than this; in a very low window it is better to scroll the page. */
const MIN_PANEL_HEIGHT = 160;
/** Room a panel needs below its trigger; with less than this it opens upwards if that fits. */
const PANEL_ROOM = 260;

interface PopoverProps {
  /** Accessible name of the panel, and of the trigger unless `triggerProps` names it. */
  label: string;
  trigger: ReactNode;
  triggerProps?: ButtonHTMLAttributes<HTMLButtonElement> & { "data-testid"?: string };
  /** Panel width in px; it shrinks on narrow screens. */
  width?: number;
  placement?: "bottom" | "top";
  children: (close: () => void) => ReactNode;
}

/** A button with a small panel. Closes on Escape, an outside press, or when focus leaves. */
export function Popover({
  label,
  trigger,
  triggerProps,
  width = 232,
  placement = "bottom",
  children,
}: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const [side, setSide] = useState(placement);
  const [maxHeight, setMaxHeight] = useState<number>();
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [dock, setDock] = useState<string | null>(null);
  const panelId = useId();

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  };
  useBackLayer(open, close);

  // A portaled panel no longer follows the trigger in the DOM's tab order.
  useLayoutEffect(() => {
    if (open && dock !== null) panelRef.current?.focus({ preventScroll: true });
  }, [open, dock]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    const media = window.matchMedia(PHONE);
    const onLayoutChange = () => {
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", onPointerDown);
    media.addEventListener("change", onLayoutChange);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      media.removeEventListener("change", onLayoutChange);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    setDock(
      window.matchMedia(PHONE).matches && rootRef.current
        ? getComputedStyle(rootRef.current).getPropertyValue("--shell-bottom").trim() || "var(--safe-bottom)"
        : null,
    );
    const trigger = buttonRef.current?.getBoundingClientRect();
    if (trigger) {
      // Left-aligned with the trigger, else right-aligned, but never past the left screen edge.
      const fits = trigger.left + width <= document.documentElement.clientWidth - 40;
      setOffset(fits ? 0 : Math.max(trigger.width - width, SCREEN_MARGIN - trigger.left));
      const below = document.documentElement.clientHeight - trigger.bottom;
      const nextSide = below < PANEL_ROOM && trigger.top > PANEL_ROOM ? "top" : placement;
      setSide(nextSide);
      // A long menu scrolls inside the panel instead of leaving the screen.
      const room = (nextSide === "top" ? trigger.top : below) - 2 * PANEL_GAP;
      setMaxHeight(Math.max(room, MIN_PANEL_HEIGHT));
    }
    setOpen(true);
  };

  const position: CSSProperties = {
    left: offset,
    ...(side === "top" ? { bottom: `calc(100% + ${PANEL_GAP}px)` } : { top: `calc(100% + ${PANEL_GAP}px)` }),
  };
  const panel = open && (
    <div
      ref={panelRef}
      id={panelId}
      role="group"
      tabIndex={dock !== null ? -1 : undefined}
      data-popover
      aria-label={label}
      data-side={dock === null ? side : undefined}
      className={`library-popover ${dock === null ? "absolute z-30" : "library-popover-sheet"} rounded-[var(--radius-md)] bg-[var(--surface-elevated)] p-1.5 text-left shadow-[var(--shadow-dialog)]`}
      style={
        dock === null
          ? { width, maxWidth: `calc(100vw - ${2 * SCREEN_MARGIN}px)`, maxHeight, ...position }
          : ({ "--popover-dock": dock } as CSSProperties)
      }
    >
      {children(close)}
    </div>
  );

  return (
    <span
      ref={rootRef}
      className="relative inline-flex"
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next) && !panelRef.current?.contains(next)) {
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-label={label}
        className="btn-ghost"
        {...triggerProps}
        ref={buttonRef}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      >
        {trigger}
      </button>
      {panel && (dock === null ? panel : createPortal(panel, document.body))}
    </span>
  );
}

export const MENU_ITEM_CLASS =
  "library-menu-item row-interactive flex w-full cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border-0 bg-transparent px-2 py-1.5 text-left text-[13px] text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-50";
