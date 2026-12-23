import { useMemo, useState } from "react";
import {
  computeCurationRetrospective,
  type AsterismState,
  type RetrospectiveEventInput,
  type RetrospectivePeriodDays,
  type SupportedLocale,
} from "@asterism/core";
import { aggregateStarredBy } from "../views/library/model";
import { latestActivityDate } from "../views/people/tasteProfile";
import { RetrospectiveModal } from "./RetrospectiveModal";

type RecapSource = Pick<AsterismState, "decisions" | "events" | "repos">;

/** Every keep and skip decision with what is known about its repository. */
export function buildRecapEvents(
  { decisions, events, repos }: RecapSource,
  me: string,
): RetrospectiveEventInput[] {
  const starredBy = aggregateStarredBy(events);
  const own = me.trim().toLowerCase();
  return Object.values(decisions).map(({ repo: name, decision, decidedAt, note }) => {
    const repo = repos[name];
    return {
      repoFullName: name,
      decision,
      timestamp: decidedAt,
      language: repo?.language,
      topics: repo?.topics,
      stars: repo?.stars,
      curators: (starredBy[name] ?? [])
        .map(({ login }) => login)
        .filter((login) => login.toLowerCase() !== own),
      hasPersonalNote: Boolean(note?.trim()),
    };
  });
}

export interface RetrospectiveHostProps {
  locale: SupportedLocale;
  state: Pick<AsterismState, "decisions" | "events" | "repos" | "config">;
  onClose: () => void;
}

/** Connects the recap cards to the saved decisions. Everything is computed locally. */
export function RetrospectiveHost({ locale, state, onClose }: RetrospectiveHostProps) {
  const [periodDays, setPeriodDays] = useState<RetrospectivePeriodDays>(30);
  const { decisions, events, repos } = state;
  const { me, mode } = state.config;
  const recapEvents = useMemo(
    () => buildRecapEvents({ decisions, events, repos }, me),
    [decisions, events, repos, me],
  );
  const summary = useMemo(
    () =>
      computeCurationRetrospective(recapEvents, {
        periodDays,
        // The demo snapshot does not age, so its periods end at its newest entry.
        referenceDate: mode === "demo" ? latestActivityDate({ events, decisions }) : undefined,
      }),
    [recapEvents, periodDays, mode, events, decisions],
  );
  return (
    <RetrospectiveModal
      open
      summary={summary}
      locale={locale}
      onPeriodChange={setPeriodDays}
      onClose={onClose}
    />
  );
}
