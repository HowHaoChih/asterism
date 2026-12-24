import { useState } from "react";
import { Check } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { useDailyBriefDone, useLocalDay } from "../../hooks/useDailyBriefDone";
import { lazyView } from "../../lib/lazyView";
import { ExploreTool } from "./ExploreTool";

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

/** The daily brief in the row above the list. A check mark shows that today is done. */
export function DailyBriefStrip({ locale, scope, recordedAt, onOpenRepo }: DailyBriefStripProps) {
  const [open, setOpen] = useState(false);
  const day = useLocalDay();
  const mark = useDailyBriefDone(scope, day);
  const copy = COPY[locale];
  return (
    <ExploreTool
      locale={locale}
      testId="daily-brief"
      title={{ name: copy.title }}
      status={
        mark.done && (
          <>
            <Check size={13} weight="bold" aria-hidden="true" className="shrink-0" style={{ color: "var(--status-ok)" }} />
            <span className="sr-only">{copy.done}</span>
          </>
        )
      }
      open={open}
      onOpenChange={setOpen}
      placeholderClass="min-h-[260px]"
    >
      <DailyBriefHost locale={locale} day={day} recordedAt={recordedAt} onOpenRepo={onOpenRepo} {...mark} />
    </ExploreTool>
  );
}
