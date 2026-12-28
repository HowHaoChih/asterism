import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useBackLayer } from "../../hooks/useBackNavigation";
import { focusSetting, unfoldSetting } from "../../lib/settingsSearch";
import type { SettingsNavItem } from "./SettingsNav";
import { LEGACY_GIST_ANCHORS, SETTINGS_SECTIONS, sectionAnchorId } from "./settingsLocation";
import type { Translator } from "./types";

const PHONE_QUERY = "(max-width: 767px)";
export function usePhoneSettings() {
  const [phone, setPhone] = useState(() => window.matchMedia?.(PHONE_QUERY).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_QUERY);
    if (!query) return;
    const update = () => setPhone(query.matches);
    query.addEventListener("change", update);
    update();
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

interface Page {
  id: string;
  restore: { top: number; focus: HTMLElement | null };
}

export function useSettingsPages(phone: boolean, sections: RefObject<HTMLDivElement | null>) {
  const [pages, setPages] = useState<Page[]>([]);
  const active = phone ? pages.at(-1)?.id : undefined;
  const location = useRef<{ id: string; target?: HTMLElement } | null>(null);
  const restore = useRef<Page["restore"] | null>(null);
  const restoringFocus = useRef(false);
  const scrollArea = () => sections.current?.closest<HTMLElement>(".workspace-scroll")
    ?? document.scrollingElement;
  const visit = (id: string, target?: HTMLElement, trigger?: HTMLElement) => {
    if (phone && active !== id) {
      const previous = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      location.current = { id, target };
      setPages([...pages, { id, restore: { top: scrollArea()?.scrollTop ?? 0, focus: previous } }]);
      return;
    }
    jump(id, target);
  };
  const jump = (id: string, target?: HTMLElement) => {
    const anchor = sections.current?.querySelector<HTMLElement>(`[data-section="${id}"]`);
    if (!anchor || anchor.hidden) return;
    if (!target || target === anchor) {
      anchor.focus({ preventScroll: true });
      if (phone) {
        const area = scrollArea();
        if (area) area.scrollTop = 0;
      } else anchor.scrollIntoView?.({ block: "start" });
      return;
    }
    unfoldSetting(target);
    if (target.getAttribute("hidden") === "until-found") target.dispatchEvent(new Event("beforematch"));
    requestAnimationFrame(() => {
      if (!target.isConnected || target.closest(".settings-anchor[hidden]")) return;
      if (target.matches("button, a[href], input, select, textarea")) target.focus({ preventScroll: true });
      else focusSetting(target);
      target.scrollIntoView?.({ block: target.tagName === "SECTION" ? "start" : "center" });
    });
  };
  const back = () => {
    const leaving = pages.at(-1);
    if (!leaving) return;
    location.current = null;
    restore.current = leaving.restore;
    setPages(pages.slice(0, -1));
  };

  useLayoutEffect(() => {
    if (!phone) {
      if (pages.length) setPages([]);
      return;
    }
    if (restore.current) {
      const previous = restore.current;
      restore.current = null;
      // Focus events from this return should not open the finder's results.
      restoringFocus.current = true;
      if (previous.focus?.isConnected && previous.focus !== document.body) {
        if (previous.focus.matches("[data-setting]")) focusSetting(previous.focus);
        else previous.focus.focus({ preventScroll: true });
      } else {
        const fallback = active
          ? document.getElementById(sectionAnchorId(active))
          : document.getElementById("settings-finder-input");
        fallback?.focus({ preventScroll: true });
      }
      restoringFocus.current = false;
      const area = scrollArea();
      if (area) area.scrollTop = previous.top;
    } else if (location.current && location.current.id === active) {
      const { id, target } = location.current;
      location.current = null;
      jump(id, target);
    }
  });

  const handleHash = useRef<() => void>(() => {});
  handleHash.current = () => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const element = document.getElementById(hash);
    const id = LEGACY_GIST_ANCHORS.has(hash) ? "gist"
      : SETTINGS_SECTIONS.find((section) => sectionAnchorId(section) === hash)
        ?? element?.closest<HTMLElement>("[data-section]")?.dataset.section;
    if (!id || !SETTINGS_SECTIONS.includes(id) || (phone && id === "desktop")) return;
    visit(id, element?.closest("[data-section]") ? element : undefined);
  };

  useEffect(() => {
    const navigate = () => handleHash.current();
    window.addEventListener("hashchange", navigate);
    navigate();
    return () => window.removeEventListener("hashchange", navigate);
  }, [phone]);

  return { active, depth: phone ? pages.length : 0, visit, back, restoringFocus };
}

// Each pushed page gets a marker on the existing browser/native back stack.
export function SettingsPageBackLayer({ back }: { back: () => void }) {
  useBackLayer(true, back, "view");
  return null;
}

export function SettingsRootList({ items, status, tr, hidden, open }: {
  items: SettingsNavItem[];
  status: Record<string, string>;
  tr: Translator;
  hidden: boolean;
  open: (id: string, trigger: HTMLElement) => void;
}) {
  return (
    <nav aria-label={tr("settings.nav.aria")} data-testid="settings-mobile-root" hidden={hidden}>
      <ul className="settings-phone-list">
        {items.map(({ id, label }) => (
          <li key={id}>
            <button
              type="button"
              className="settings-phone-row"
              data-testid={`settings-mobile-${id}`}
              onClick={(event) => open(id, event.currentTarget)}
            >
              <span>{label}</span>
              <span className="settings-phone-status">{status[id]}</span>
              <CaretRight size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
