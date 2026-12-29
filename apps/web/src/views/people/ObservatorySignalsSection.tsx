import { Suspense, useId, useLayoutEffect, useState } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { lazyView } from "../../lib/lazyView";
import type { ObservatorySignalsLabProps } from "./ObservatorySignalsLab";

/** The panels and their engines only run once somebody opens the section. */
const ObservatorySignalsLab = lazyView(() =>
  import("./ObservatorySignalsLab").then((m) => m.ObservatorySignalsLab),
);

const COPY: Record<SupportedLocale, { title: string; subtitle: string }> = {
  "zh-TW": { title: "進階觀測", subtitle: "主題星系、策展人訊號品質與收藏里程碑" },
  "zh-CN": { title: "进阶观测", subtitle: "主题星系、策展人信号质量与收藏里程碑" },
  en: { title: "Deeper signals", subtitle: "Topic galaxy, curator signal quality and star milestones" },
  ja: { title: "詳細な観測", subtitle: "トピック銀河、キュレーターのシグナル品質、スターの節目" },
  ko: { title: "심화 관측", subtitle: "토픽 은하, 큐레이터 신호 품질, 스타 마일스톤" },
};

/** As tall as the first panel, so the page does not jump when it arrives. */
function LabSkeleton() {
  return (
    <div aria-hidden="true" className="min-h-[560px]" data-testid="observatory-signals-loading">
      <div className="flex h-10 items-center gap-6">
        {[72, 128, 88].map((width) => (
          <div key={width} className="skeleton-line" style={{ width }} />
        ))}
      </div>
      <div className="card-surface mt-5 h-[460px]" />
    </div>
  );
}

/**
 * One folded line at the end of the taste profile. Where it is a page of its own (`alone`, on a
 * phone), arriving there unfolds it: a folded line would leave the page empty.
 */
export function ObservatorySignalsSection({
  alone = false,
  ...props
}: ObservatorySignalsLabProps & { alone?: boolean }) {
  const copy = COPY[props.locale] ?? COPY.en;
  const id = useId();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (alone) setOpen(true);
  }, [alone]);
  return (
    <section
      aria-label={copy.title}
      className="min-w-0"
      data-testid="observatory-signals"
    >
      <h2 className="heading-section m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          aria-describedby={`${id}-subtitle`}
          onClick={() => setOpen(!open)}
          className="flex min-h-9 w-full rounded-[var(--radius-xs)] [@media(hover:none)]:min-h-11 cursor-pointer items-center justify-between gap-3 border-0 bg-transparent p-0 text-left"
          style={{ font: "inherit", letterSpacing: "inherit", color: "inherit" }}
          data-testid="observatory-signals-toggle"
        >
          <span>{copy.title}</span>
          <CaretDown
            size={14}
            weight="regular"
            aria-hidden="true"
            className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
            style={{ color: "var(--ink-muted)" }}
          />
        </button>
      </h2>
      <p id={`${id}-subtitle`} className="m-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
        {copy.subtitle}
      </p>
      {open && (
        <div id={`${id}-body`} className="mt-3 min-w-0">
          <AppErrorBoundary locale={props.locale}>
            <Suspense fallback={<LabSkeleton />}>
              <ObservatorySignalsLab {...props} />
            </Suspense>
          </AppErrorBoundary>
        </div>
      )}
    </section>
  );
}
