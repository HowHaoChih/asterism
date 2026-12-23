import { useMemo, useState } from "react";
import {
  computeTopicTrends,
  type Repo,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
  type TopicSignalEventInput,
  type TopicTrendWindowDays,
} from "@asterism/core";
import { TopicTrendMatrix } from "../../components/TopicTrendMatrix";

/** The stars of the followed curators, with the language and topics of each repository. */
export function buildTopicSignals(
  events: readonly StarEvent[],
  tastemakers: readonly Tastemaker[],
  repos: Readonly<Record<string, Repo>>,
): TopicSignalEventInput[] {
  const followed = new Set(tastemakers.map(({ login }) => login.toLowerCase()));
  return events
    .filter(({ login }) => followed.has(login.toLowerCase()))
    .map(({ repo, login, starredAt }) => ({
      repoFullName: repo,
      curatorLogin: login,
      timestamp: starredAt,
      language: repos[repo]?.language,
      topics: repos[repo]?.topics,
    }));
}

export interface TopicTrendPanelProps {
  locale: SupportedLocale;
  events: readonly StarEvent[];
  tastemakers: readonly Tastemaker[];
  repos: Readonly<Record<string, Repo>>;
  /** The demo snapshot does not age, so its window ends at its newest star. */
  isDemo: boolean;
  onSelectTopic?: (topic: string) => void;
}

/** Computes the topic trends of the followed curators and keeps the chosen window. */
export function TopicTrendPanel({
  locale,
  events,
  tastemakers,
  repos,
  isDemo,
  onSelectTopic,
}: TopicTrendPanelProps) {
  const [windowDays, setWindowDays] = useState<TopicTrendWindowDays>(30);
  const signals = useMemo(
    () => buildTopicSignals(events, tastemakers, repos),
    [events, tastemakers, repos],
  );
  const report = useMemo(() => {
    const newest = signals.reduce((max, { timestamp }) => (timestamp > max ? timestamp : max), "");
    return computeTopicTrends(signals, {
      windowDays,
      referenceDate: isDemo && newest ? newest : undefined,
    });
  }, [signals, windowDays, isDemo]);
  return (
    <TopicTrendMatrix
      report={report}
      locale={locale}
      onWindowChange={setWindowDays}
      onSelectTopic={onSelectTopic}
      maxVisibleRows={6}
    />
  );
}
