import { useEffect, useRef, useState, type MouseEvent } from "react";
import { prefersReducedMotion } from "../../lib/motion";
import type { SettingsHealth, Translator } from "./types";

export interface SettingsNavItem {
  id: string;
  label: string;
  /** Only for sections that can really fail or be unset; the others show no dot. */
  health?: SettingsHealth;
}

export const sectionAnchorId = (id: string) => `settings-section-${id}`;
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
      // The reading band: from below the sticky header to the upper part of the page.
      { rootMargin: "-80px 0px -65% 0px" },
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

/** Sticky chapter index; the dot after a name is a live health check of that section. */
export function SettingsNav({ tr, items }: { tr: Translator; items: SettingsNavItem[] }) {
  const [active, select] = useActiveSection(items.map((item) => item.id));

  const jump = (event: MouseEvent, id: string) => {
    const target = document.getElementById(sectionAnchorId(id));
    if (!target) return;
    event.preventDefault();
    select(id);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  return (
    <nav className="settings-nav" aria-label={tr("settings.nav.aria")} data-testid="settings-nav">
      <ul>
        {items.map(({ id, label, health }) => (
          <li key={id}>
            <a
              href={`#${sectionAnchorId(id)}`}
              className="settings-nav-item"
              aria-current={active === id ? "location" : undefined}
              data-testid={`settings-nav-${id}`}
              onClick={(event) => jump(event, id)}
            >
              <span className="truncate">{label}</span>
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
