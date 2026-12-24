import { Suspense, useState } from "react";
import { GitPullRequest } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { lazyView } from "../../lib/lazyView";

/** The dialog, its texts and the engine load on the first opening. */
const ContributionRadarHost = lazyView(() =>
  import("./ContributionRadarHost").then((m) => m.ContributionRadarHost),
);

const TITLE: Record<SupportedLocale, string> = {
  "zh-TW": "貢獻雷達",
  "zh-CN": "贡献雷达",
  en: "Contribution Radar",
  ja: "貢献レーダー",
  ko: "기여 레이더",
};

interface ContributionRadarTriggerProps {
  locale: SupportedLocale;
  demo: boolean;
  onOpenSettings?: () => void;
}

/** A button for the wrapping row above the list. */
export function ContributionRadarTrigger({ locale, demo, onOpenSettings }: ContributionRadarTriggerProps) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="btn-ghost h-7 min-w-0 max-w-full shrink-0 [@media(hover:none)]:h-10"
        data-testid="open-contribution-radar"
      >
        <GitPullRequest size={14} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{TITLE[locale]}</span>
      </button>
      {open && (
        <AppErrorBoundary locale={locale} onClose={close}>
          <Suspense fallback={null}>
            <ContributionRadarHost locale={locale} demo={demo} onOpenSettings={onOpenSettings} onClose={close} />
          </Suspense>
        </AppErrorBoundary>
      )}
    </>
  );
}
