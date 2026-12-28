import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SupportedLocale } from "@asterism/core";
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "../../lib/motion";
import { PHONE_QUERY, useMediaQuery } from "./useMediaQuery";

/** The groups of the taste profile in reading order. */
export const TASTE_GROUPS = ["map", "trajectory", "curators", "rules", "deeper"] as const;
export type TasteGroupId = (typeof TASTE_GROUPS)[number];

export const TASTE_NAV_COPY: Record<SupportedLocale, Record<TasteGroupId | "index", string>> = {
  "zh-TW": {
    index: "品味畫像目錄",
    map: "星群",
    trajectory: "軌跡",
    curators: "策展人",
    rules: "規則",
    deeper: "進階",
  },
  "zh-CN": {
    index: "品味画像目录",
    map: "星群",
    trajectory: "轨迹",
    curators: "策展人",
    rules: "规则",
    deeper: "进阶",
  },
  en: {
    index: "Sections of the taste profile",
    map: "Map",
    trajectory: "Over time",
    curators: "Curators",
    rules: "Rules",
    deeper: "Deeper",
  },
  ja: {
    index: "嗜好プロファイルの目次",
    map: "星図",
    trajectory: "推移",
    curators: "キュレーター",
    rules: "ルール",
    deeper: "詳細",
  },
  ko: {
    index: "취향 프로필 목차",
    map: "별자리",
    trajectory: "변화",
    curators: "큐레이터",
    rules: "규칙",
    deeper: "심화",
  },
};

/** Space between the index and a group that was jumped to. */
const JUMP_GAP = 16;

/** The group being read: the last one whose start has passed below the index. */
function readActive(
  scroller: HTMLElement,
  groupOf: (id: TasteGroupId) => HTMLElement | null,
  line: number,
): TasteGroupId {
  if (scroller.scrollTop <= 4) return TASTE_GROUPS[0];
  // The last group is one folded line, so it never reaches the index.
  if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) {
    return TASTE_GROUPS[TASTE_GROUPS.length - 1];
  }
  let active: TasteGroupId = TASTE_GROUPS[0];
  for (const id of TASTE_GROUPS) {
    if ((groupOf(id)?.getBoundingClientRect().top ?? Infinity) <= line) active = id;
  }
  return active;
}

/**
 * Index of the taste profile: shows where the reader is and jumps to a group. The groups are
 * its siblings, marked with `data-taste-group`. On a phone only the chosen group (`segment`)
 * is shown, so the index switches between them instead.
 */
export function PeopleSectionNav({
  locale,
  segment,
  onSegmentChange,
}: {
  locale: SupportedLocale;
  segment?: TasteGroupId;
  onSegmentChange?: (id: TasteGroupId) => void;
}) {
  const copy = TASTE_NAV_COPY[locale] ?? TASTE_NAV_COPY.en;
  const [scrolled, setActive] = useState<TasteGroupId>(TASTE_GROUPS[0]);
  const phone = useMediaQuery(PHONE_QUERY);
  const single = phone && segment !== undefined;
  const active = single ? segment : scrolled;
  const navRef = useRef<HTMLElement>(null);
  /** A jump names its group until the reader moves on, even where it cannot reach the top. */
  const jumped = useRef(false);

  const scrollerOf = () => navRef.current?.closest("main") ?? null;
  const groupOf = (id: TasteGroupId) =>
    navRef.current?.parentElement?.querySelector<HTMLElement>(`[data-taste-group="${id}"]`) ?? null;
  /** Where the index ends once it is pinned, measured from the top of the window. */
  const pinnedEnd = (scroller: HTMLElement) => {
    const nav = navRef.current!;
    const top = Number.parseFloat(getComputedStyle(nav).top) || 0;
    return scroller.getBoundingClientRect().top + top + nav.offsetHeight;
  };

  useEffect(() => {
    const scroller = scrollerOf();
    if (!scroller || single) return;
    let frame = 0;
    const onScroll = () => {
      if (jumped.current || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (jumped.current || !navRef.current) return;
        setActive(readActive(scroller, groupOf, pinnedEnd(scroller) + JUMP_GAP * 2));
      });
    };
    const release = () => {
      jumped.current = false;
    };
    const inputs = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    scroller.addEventListener("scroll", onScroll, { passive: true });
    for (const type of inputs) scroller.addEventListener(type, release, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll);
      for (const type of inputs) scroller.removeEventListener(type, release);
    };
  }, [single]);

  // Where the index is wider than the page, it follows the reader.
  useEffect(() => {
    const list = navRef.current?.firstElementChild;
    const link = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !link) return;
    const box = link.getBoundingClientRect();
    const frame = list.getBoundingClientRect();
    if (box.left < frame.left) list.scrollLeft += box.left - frame.left - JUMP_GAP;
    else if (box.right > frame.right) list.scrollLeft += box.right - frame.right + JUMP_GAP;
  }, [active]);

  const jump = (id: TasteGroupId, fromKeyboard: boolean) => {
    const scroller = scrollerOf();
    const group = groupOf(id);
    if (!group) return;
    if (single) {
      flushSync(() => onSegmentChange?.(id));
      // A new group starts at its top; the header above the index stays where it was.
      if (scroller) {
        const nav = navRef.current!;
        const top = Number.parseFloat(getComputedStyle(nav).top) || 0;
        const past = nav.parentElement!.getBoundingClientRect().top - scroller.getBoundingClientRect().top - top;
        if (past < 0) scroller.scrollTo({ top: scroller.scrollTop + past });
      }
      group.focus({ preventScroll: true });
      return;
    }
    onSegmentChange?.(id);
    jumped.current = true;
    setActive(id);
    scroller?.scrollTo({
      top:
        id === TASTE_GROUPS[0]
          ? 0
          : scroller.scrollTop + group.getBoundingClientRect().top - pinnedEnd(scroller) - JUMP_GAP,
      behavior: fromKeyboard || prefersReducedMotion() ? "auto" : "smooth",
    });
    // The next Tab goes on from the group, not from the index.
    group.focus({ preventScroll: true });
  };

  const onKeyDown = (ev: KeyboardEvent<HTMLElement>) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
    const links = [...ev.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = links.indexOf(ev.target as HTMLElement);
    const next = {
      ArrowRight: links[at + 1],
      ArrowLeft: links[at - 1],
      Home: links[0],
      End: links[links.length - 1],
    }[ev.key];
    if (at < 0 || !next) return;
    ev.preventDefault();
    next.focus();
  };

  return (
    <nav
      ref={navRef}
      aria-label={copy.index}
      className="people-index"
      data-testid="people-taste-index"
      onKeyDown={onKeyDown}
    >
      <ul>
        {TASTE_GROUPS.map((id) => (
          <li key={id}>
            <button
              type="button"
              data-testid={`people-taste-index-${id}`}
              aria-current={id === active ? "true" : undefined}
              onClick={(ev) => jump(id, ev.detail === 0)}
              className="people-index-link"
            >
              {copy[id]}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
