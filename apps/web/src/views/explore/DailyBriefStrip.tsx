import { Suspense, useId, useState } from "react";
import { CaretDown, Check } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { useDailyBriefDone, useLocalDay } from "../../hooks/useDailyBriefDone";
import { lazyView } from "../../lib/lazyView";

/** The card, its texts and the engine load on the first opening. */
const DailyBriefHost = lazyView(() => import("./DailyBriefHost").then((m) => m.DailyBriefHost));

const COPY: Record<SupportedLocale, { title: string; done: string }> = {
  "zh-TW": { title: "今日簡報", done: "今天已完成" },
  "zh-CN": { title: "今日简报", done: "今天已完成" },
  en: { title: "Daily brief", done: "done today" },
  ja: { title: "今日のブリーフ", done: "今日は完了" },
  ko: { title: "오늘의 브리핑", done: "오늘 완료" },
};

export interface DailyBriefStripProps {
  locale: SupportedLocale;
  /** Whose library it is: the demo and each account have their own check marks. */
  scope: string;
  recordedAt?: Date;
  onOpenRepo: (fullName: string) => void;
}

/**
 * A folded line for the wrapping row above the list; the open card takes the next line. It is
 * drawn with the page, so it never moves the list later. A check mark shows that today is done.
 */
export function DailyBriefStrip({ locale, scope, recordedAt, onOpenRepo }: DailyBriefStripProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const day = useLocalDay();
  const mark = useDailyBriefDone(scope, day);
  const copy = COPY[locale];
  return (
    <div className="contents" data-testid="daily-brief">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="btn-ghost h-7 min-w-0 max-w-full shrink-0 [@media(hover:none)]:h-10"
        data-testid="daily-brief-toggle"
      >
        <CaretDown
          size={14}
          aria-hidden="true"
          className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
        <span className="truncate">{copy.title}</span>
        {mark.done && (
          <>
            <Check size={13} weight="bold" aria-hidden="true" className="shrink-0" style={{ color: "var(--status-ok)" }} />
            <span className="sr-only">{copy.done}</span>
          </>
        )}
      </button>
      {open && (
        <div id={id} className="min-w-0 basis-full pb-3 pt-1">
          <AppErrorBoundary locale={locale}>
            <Suspense fallback={<div aria-hidden="true" className="min-h-[260px]" />}>
              <DailyBriefHost locale={locale} day={day} recordedAt={recordedAt} onOpenRepo={onOpenRepo} {...mark} />
            </Suspense>
          </AppErrorBoundary>
        </div>
      )}
    </div>
  );
}
