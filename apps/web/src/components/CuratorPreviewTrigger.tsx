import { useState, type MouseEvent, type ReactNode } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import type { CuratorPreviewLookup } from "../lib/curatorPreview";
import { CuratorHoverCard } from "./CuratorHoverCard";

const PAGER_COPY: Record<SupportedLocale, { previous: string; next: string }> = {
  "zh-TW": { previous: "上一位伯樂", next: "下一位伯樂" },
  "zh-CN": { previous: "上一位伯乐", next: "下一位伯乐" },
  en: { previous: "Previous curator", next: "Next curator" },
  ja: { previous: "前のキュレーター", next: "次のキュレーター" },
  ko: { previous: "이전 큐레이터", next: "다음 큐레이터" },
};

export interface CuratorPreviewTriggerProps {
  locale: SupportedLocale;
  people: ReadonlyArray<{ login: string; avatarUrl?: string }>;
  /** Without it (or without people) the children stay plain. */
  getPreview?: CuratorPreviewLookup;
  onFilterByCurator?: (login: string) => void;
  tabIndex?: 0 | -1;
  requirePointerMovement?: boolean;
  children: ReactNode;
}

/**
 * One curator card for one or more people. The pointer picks the person by picture; the card
 * pages through everybody, so the people behind "+N" and keyboard users miss nobody, and a row
 * needs a single tab stop.
 */
export function CuratorPreviewTrigger({
  locale,
  people,
  getPreview,
  onFilterByCurator,
  tabIndex,
  requirePointerMovement,
  children,
}: CuratorPreviewTriggerProps) {
  const [picked, setPicked] = useState(0);
  if (!getPreview || people.length === 0) return children;

  const index = Math.min(picked, people.length - 1);
  const person = people[index];
  const copy = PAGER_COPY[locale];
  const step = (delta: number) => setPicked((index + delta + people.length) % people.length);

  const pickByPointer = (ev: MouseEvent) => {
    const login = (ev.target as Element).closest<HTMLElement>("[data-avatar], [data-avatar-rest]");
    const name = login?.dataset.avatar ?? login?.dataset.avatarRest;
    const at = people.findIndex((item) => item.login === name);
    if (at >= 0) setPicked(at);
  };

  const pagerButton = (label: string, delta: number, icon: ReactNode) => (
    <button
      type="button"
      className="btn-ghost h-6 w-6"
      style={{ padding: 0 }}
      aria-label={label}
      title={label}
      onClick={() => step(delta)}
    >
      {icon}
    </button>
  );

  return (
    <CuratorHoverCard
      locale={locale}
      tabIndex={tabIndex}
      requirePointerMovement={requirePointerMovement}
      onFilterByCurator={onFilterByCurator}
      curator={() => {
        const preview = getPreview(person.login);
        return { ...preview, avatarUrl: preview.avatarUrl ?? person.avatarUrl };
      }}
      pager={
        people.length > 1 && (
          <span
            data-testid="curator-pager"
            className="tabular ml-auto inline-flex shrink-0 items-center self-start text-[11px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {pagerButton(copy.previous, -1, <CaretLeft size={12} aria-hidden="true" />)}
            <span aria-live="polite">
              {index + 1}/{people.length}
            </span>
            {pagerButton(copy.next, 1, <CaretRight size={12} aria-hidden="true" />)}
          </span>
        )
      }
    >
      <span className="inline-flex min-w-0 max-w-full items-center gap-2" onMouseOver={pickByPointer}>
        {children}
      </span>
    </CuratorHoverCard>
  );
}
