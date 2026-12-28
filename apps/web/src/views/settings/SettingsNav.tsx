import { useEffect, useRef, useState, type MouseEvent } from "react";
import { prefersReducedMotion } from "../../lib/motion";
import { sectionAnchorId } from "./settingsLocation";
import type { SettingsHealth, Translator } from "./types";

export interface SettingsNavItem {
  id: string;
  label: string;
  /** Only for sections that can really fail or be unset; the others show no dot. */
  health?: SettingsHealth;
}

export { sectionAnchorId } from "./settingsLocation";
/** Empty marker after the last section. */
export const SETTINGS_END_ID = "settings-section-end";

/** A click keeps its highlight while the smooth scroll passes the sections in between. */
const CLICK_HOLD_MS = 800;

const HEALTH_KEYS = {
  ok: "settings.nav.statusOk",
  off: "settings.nav.statusOff",
  error: "settings.nav.statusError",
} as const;

function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  const heldUntil = useRef(0);
  const key = ids.join(" ");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const order = key.split(" ");
    const visible = new Set<string>();
    let atEnd = false;
    const update = () => {
      if (performance.now() < heldUntil.current) return;
      // The last sections are too short to reach the band, so the page end selects the last one.
      const current = atEnd ? order[order.length - 1] : order.find((id) => visible.has(id));
      if (current) setActive(current);
    };

    const sections = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.section ?? "";
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        update();
      },
      // The reading band: from below everything that is pinned to the upper part of the page.
      { rootMargin: "-96px 0px -65% 0px" },
    );
    for (const id of order) {
      const el = document.getElementById(sectionAnchorId(id));
      if (el) sections.observe(el);
    }

    const end = document.getElementById(SETTINGS_END_ID);
    const bottom = new IntersectionObserver(([entry]) => {
      // A page that fits the window without scrolling has no end to reach.
      const scrolled = (end?.closest(".workspace-scroll")?.scrollTop ?? 0) > 0;
      atEnd = entry.isIntersecting && scrolled;
      update();
    });
    if (end) bottom.observe(end);

    return () => {
      sections.disconnect();
      bottom.disconnect();
    };
  }, [key]);

  const select = (id: string) => {
    heldUntil.current = performance.now() + CLICK_HOLD_MS;
    setActive(id);
  };
  return [active, select] as const;
}

/**
 * Sticky chapter index: a column beside the sections, and below 1152px a row that scrolls inside
 * itself above them. The dot after a name is a live health check of that section.
 */
export function SettingsNav({ tr, items }: { tr: Translator; items: SettingsNavItem[] }) {
  const [active, select] = useActiveSection(items.map((item) => item.id));
  const listRef = useRef<HTMLUListElement | null>(null);

  // Where the row is wider than the page, it follows the reader. Only the row itself moves.
  useEffect(() => {
    const list = listRef.current;
    const link = list?.querySelector("[aria-current]");
    if (!list || !link || list.scrollWidth <= list.clientWidth) return;
    const [box, frame] = [link.getBoundingClientRect(), list.getBoundingClientRect()];
    list.scrollTo({
      left: list.scrollLeft + box.left - frame.left - (frame.width - box.width) / 2,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [active]);

  const jump = (event: MouseEvent, id: string) => {
    const target = document.getElementById(sectionAnchorId(id));
    if (!target) return;
    event.preventDefault();
    select(id);
    target.focus({ preventScroll: true });
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    const page = target.closest(".workspace-scroll");
    // The first section begins with the title of the page.
    if (id === items[0].id && page) page.scrollTo({ top: 0, behavior });
    else target.scrollIntoView({ block: "start", behavior });
  };

  return (
    <nav className="settings-nav" aria-label={tr("settings.nav.aria")} data-testid="settings-nav">
      <ul ref={listRef}>
        {items.map(({ id, label, health }) => (
          <li key={id}>
            <a
              href={`#${sectionAnchorId(id)}`}
              className="settings-nav-item"
              aria-current={active === id ? "location" : undefined}
              data-testid={`settings-nav-${id}`}
              onClick={(event) => jump(event, id)}
            >
              <span className="settings-nav-label">{label}</span>
              {health && (
                <>
                  <span className="sr-only">{tr(HEALTH_KEYS[health])}</span>
                  <span
                    aria-hidden
                    className="status-dot settings-health"
                    data-health={health}
                    title={tr(HEALTH_KEYS[health])}
                  />
                </>
              )}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
