import { Suspense, useState } from "react";
import { GitPullRequest } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { lazyView } from "../../lib/lazyView";
import { EXPLORE_TOOL_CLASS, ToolLabel, type ToolTitle } from "./ExploreTool";

/** The dialog, its texts and the engine load on the first opening. */
const ContributionRadarHost = lazyView(() =>
  import("./ContributionRadarHost").then((m) => m.ContributionRadarHost),
);

const TITLE: Record<SupportedLocale, ToolTitle> = {
  "zh-TW": { name: "貢獻雷達" },
  "zh-CN": { name: "贡献雷达" },
  en: { lead: "Contribution ", name: "Radar" },
  ja: { name: "貢献レーダー" },
  ko: { name: "기여 레이더" },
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
        className={EXPLORE_TOOL_CLASS}
        data-testid="open-contribution-radar"
      >
        <GitPullRequest size={14} aria-hidden="true" className="shrink-0" />
        <ToolLabel {...TITLE[locale]} />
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
