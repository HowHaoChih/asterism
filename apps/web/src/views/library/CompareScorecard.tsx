import { useMemo, useState } from "react";
import {
  evaluateDecisionScorecard,
  formatDecisionAdrMarkdown,
  type ScorecardCandidateInput,
  type ScorecardPresetId,
  type SupportedLocale,
} from "@asterism/core";
import { DecisionScorecardPanel, repoProjectUrl } from "../../components/DecisionScorecardPanel";
import { downloadTextFile } from "../../lib/download";

interface CompareScorecardProps {
  locale: SupportedLocale;
  /** Names the decision record until the reader types a title. */
  title: string;
  /** Public facts only: a personal note must not be handed over. */
  candidates: readonly ScorecardCandidateInput[];
  /** Set where the host shows its own title. */
  embedded?: boolean;
}

const openProject = (fullName: string) => {
  const url = repoProjectUrl(fullName);
  if (url) window.open(url, "_blank", "noopener,noreferrer");
};

const downloadAdr = (markdown: string, filename: string) =>
  downloadTextFile({ filename, content: markdown, mimeType: "text/markdown;charset=utf-8" });

/** Scores the compared repositories and turns the result into a decision record. */
export function CompareScorecard({
  locale,
  title,
  candidates,
  embedded,
}: CompareScorecardProps) {
  const [preset, setPreset] = useState<ScorecardPresetId>("balanced");
  const [now] = useState(() => new Date());
  const report = useMemo(
    () => evaluateDecisionScorecard(candidates, { locale, preset, now }),
    [candidates, locale, preset, now],
  );
  return (
    <DecisionScorecardPanel
      report={report}
      locale={locale}
      embedded={embedded}
      onPresetChange={setPreset}
      onSelectCandidate={openProject}
      onFormatAdrMarkdown={(_view, contextTitle) =>
        formatDecisionAdrMarkdown(report, contextTitle?.trim() || title)
      }
      onDownloadAdr={downloadAdr}
    />
  );
}
