import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { SupportedLocale } from "@asterism/core";
import { prefersReducedMotion } from "../lib/motion";

/** The groups of the drawer in reading order. */
export type DrawerGroupId =
  | "overview"
  | "context"
  | "health"
  | "decision"
  | "practice"
  | "sources";

type DrawerNavCopy = Record<DrawerGroupId | "index", string>;

export const DRAWER_NAV_COPY: Record<SupportedLocale, DrawerNavCopy> = {
  "zh-TW": {
    index: "解讀目錄",
    overview: "概要",
    context: "脈絡",
    health: "健康度",
    decision: "決策",
    practice: "實作",
    sources: "資料",
  },
  "zh-CN": {
    index: "解读目录",
    overview: "概要",
    context: "脉络",
    health: "健康度",
    decision: "决策",
    practice: "实践",
    sources: "资料",
  },
  en: {
    index: "Sections of this brief",
    overview: "Brief",
    context: "Context",
    health: "Health",
    decision: "Decision",
    practice: "Build",
    sources: "Sources",
  },
  ja: {
    index: "詳細の目次",
    overview: "概要",
    context: "関連",
    health: "健全性",
    decision: "決定",
    practice: "実践",
    sources: "資料",
  },
  ko: {
    index: "브리프 목차",
    overview: "개요",
    context: "연관성",
    health: "건강도",
    decision: "결정",
    practice: "실습",
    sources: "자료",
  },
};

/** Space between the sticky head and a group that was jumped to. */
const JUMP_GAP = 20;

const findGroup = (panel: HTMLElement, id: DrawerGroupId) =>
  panel.querySelector<HTMLElement>(`[data-drawer-group="${id}"]`);

/** The group being read: the last one whose start has passed below the sticky head. */
function readActive(
  panel: HTMLElement,
  groups: readonly DrawerGroupId[],
  headHeight: number,
): DrawerGroupId {
  if (panel.scrollTop <= 4) return groups[0];
  // The last groups may be too short to ever reach the head.
  if (panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 4) return groups[groups.length - 1];
  const line = panel.getBoundingClientRect().top + headHeight + JUMP_GAP * 2;
  const passed = groups.filter(
    (id) => (findGroup(panel, id)?.getBoundingClientRect().top ?? Infinity) <= line,
  );
  return passed[passed.length - 1] ?? groups[0];
}

interface DrawerSectionNavProps {
  locale: SupportedLocale;
  /** Another project starts at the top again. */
  repoName: string;
  /** The groups that are there for this repo; the first one starts at the top. */
  groups: readonly DrawerGroupId[];
  /** The drawer: it scrolls, and its groups carry `data-drawer-group`. */
  panelRef: RefObject<HTMLElement | null>;
}

/** Index of the drawer: shows where the reader is and jumps to a group. */
export function DrawerSectionNav({ locale, repoName, groups, panelRef }: DrawerSectionNavProps) {
  const copy = DRAWER_NAV_COPY[locale] ?? DRAWER_NAV_COPY.en;
  const [current, setCurrent] = useState(groups[0]);
  const navRef = useRef<HTMLElement | null>(null);
  /** A jump names its group until the reader moves on, even where it cannot reach the top. */
  const jumped = useRef(false);
  const active = groups.includes(current) ? current : groups[0];
  const groupKey = groups.join();

  useEffect(() => {
    jumped.current = false;
    setCurrent(groups[0]);
  }, [repoName]);

  const headHeight = () => navRef.current?.parentElement?.offsetHeight ?? 0;

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    let frame = 0;
    const onScroll = () => {
      if (jumped.current || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!jumped.current) setCurrent(readActive(panel, groups, headHeight()));
      });
    };
    const release = () => {
      jumped.current = false;
    };
    const inputs = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    panel.addEventListener("scroll", onScroll, { passive: true });
    for (const type of inputs) panel.addEventListener(type, release, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      panel.removeEventListener("scroll", onScroll);
      for (const type of inputs) panel.removeEventListener(type, release);
    };
  }, [panelRef, groupKey]);

  // Where the index is wider than the drawer, it follows the reader.
  useEffect(() => {
    const list = navRef.current?.firstElementChild;
    const link = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !link) return;
    const box = link.getBoundingClientRect();
    const frame = list.getBoundingClientRect();
    if (box.left < frame.left) list.scrollLeft += box.left - frame.left - JUMP_GAP;
    else if (box.right > frame.right) list.scrollLeft += box.right - frame.right + JUMP_GAP;
  }, [active]);

  const jump = (id: DrawerGroupId, fromKeyboard: boolean) => {
    const panel = panelRef.current;
    const group = panel && findGroup(panel, id);
    if (!panel || !group) return;
    jumped.current = true;
    setCurrent(id);
    const offset = group.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollTo({
      top: id === groups[0] ? 0 : panel.scrollTop + offset - headHeight() - JUMP_GAP,
      behavior: fromKeyboard || prefersReducedMotion() ? "auto" : "smooth",
    });
    // The next Tab goes on from the group, not from the index.
    group.focus({ preventScroll: true });
  };

  const onKeyDown = (ev: KeyboardEvent<HTMLElement>) => {
    const links = [...ev.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = links.indexOf(ev.target as HTMLElement);
    const next = {
      ArrowRight: links[at + 1],
      ArrowLeft: links[at - 1],
      Home: links[0],
      End: links[links.length - 1],
    }[ev.key];
    if (at < 0 || !next || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    ev.preventDefault();
    next.focus();
  };

  return (
    <nav ref={navRef} aria-label={copy.index} data-testid="drawer-section-nav" onKeyDown={onKeyDown}>
      <ul className="drawer-index">
        {groups.map((id) => (
          <li key={id} className="flex shrink-0">
            <button
              type="button"
              data-testid={`drawer-nav-${id}`}
              aria-current={id === active ? "true" : undefined}
              onClick={(ev) => jump(id, ev.detail === 0)}
              className="drawer-index-link"
            >
              {copy[id]}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
