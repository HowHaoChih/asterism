import {
  evaluateSignalWatches,
  type AsterismState,
  type IncomingSignalEvent,
  type SignalWatchEvaluationReport,
  type SignalWatchRule,
  type StarEvent,
  type SupportedLocale,
  type TriggeredSignalAlert,
} from "@asterism/core";
import { cleanRepoDescription } from "../../lib/repoText";
import {
  EXAMPLE_WATCH_IDS,
  type ExampleWatchId,
  type SignalWatchlistState,
} from "../../lib/signalWatchlistStorage";
import { repoKey } from "../../store/starCollections";
import { releaseReport } from "../library/releaseReport";

/** Loaded after the first screen: neither the engine nor this module is needed before that. */

/** Older signals raise no alerts. */
export const WATCH_PERIOD_DAYS = 30;
/** One more than the largest number the badge shows. */
export const MAX_SHOWN_ALERTS = 100;

const EXAMPLE_NAMES: Record<ExampleWatchId, Record<SupportedLocale, string>> = {
  "example-rust-picks": {
    "zh-TW": "多位伯樂推薦的 Rust 專案",
    "zh-CN": "多位伯乐推荐的 Rust 项目",
    en: "Rust projects several curators picked",
    ja: "複数のキュレーターが選んだ Rust プロジェクト",
    ko: "여러 큐레이터가 고른 Rust 프로젝트",
  },
  "example-security-releases": {
    "zh-TW": "已星標專案的資安版本",
    "zh-CN": "已星标项目的安全版本",
    en: "Security releases of starred projects",
    ja: "スター済みプロジェクトのセキュリティリリース",
    ko: "스타한 프로젝트의 보안 릴리스",
  },
};

/** The rules with the names of the examples in the language of the interface. */
export function localizeWatches(
  watches: readonly SignalWatchRule[],
  locale: SupportedLocale,
): SignalWatchRule[] {
  return watches.map((watch) => {
    const example = EXAMPLE_WATCH_IDS.find((id) => id === watch.id);
    return example ? { ...watch, name: EXAMPLE_NAMES[example][locale] } : watch;
  });
}

export interface SignalSource {
  /** Stars of the followed curators, without the user's own. */
  starEvents: readonly StarEvent[];
  myRepos: ReadonlySet<string>;
  repos: AsterismState["repos"];
  decisions: AsterismState["decisions"];
  releaseRadar: AsterismState["releaseRadar"];
  /** The end of the watched period; for the demo snapshot, its newest entry. */
  now: Date;
}

/**
 * What happened in the watched period: one event for each repository that curators starred, and
 * one for the latest release of each repository on the Release Radar. As in Explore,
 * repositories the user already starred or decided on are no curator signal any more. Notes are
 * never passed on.
 */
export function buildSignalEvents(source: SignalSource): IncomingSignalEvent[] {
  const { starEvents, myRepos, repos, decisions, releaseRadar, now } = source;
  const since = now.getTime() - WATCH_PERIOD_DAYS * 86_400_000;
  const recent = (iso: string) => Date.parse(iso) >= since;

  const picks = new Map<string, { repo: string; curators: Set<string>; latest: string }>();
  for (const { repo, login, starredAt } of starEvents) {
    const key = repoKey(repo);
    let pick = picks.get(key);
    if (!pick) picks.set(key, (pick = { repo, curators: new Set(), latest: starredAt }));
    pick.curators.add(login.trim().toLowerCase());
    if (starredAt > pick.latest) pick.latest = starredAt;
  }

  const describe = (fullName: string) => {
    const repo = repos[fullName];
    return {
      repoFullName: fullName,
      language: repo?.language,
      topics: repo?.topics,
      stars: repo?.stars,
      curatorCount: picks.get(repoKey(fullName))?.curators.size ?? 0,
      licenseSpdx: repo?.license,
      archived: repo?.archived,
    };
  };

  const settled = new Set([...myRepos, ...Object.keys(decisions)].map(repoKey));
  const events: IncomingSignalEvent[] = [];
  for (const [key, { repo, latest }] of picks) {
    if (settled.has(key) || !recent(latest)) continue;
    events.push({
      ...describe(repo),
      // One more star is a new signal, so it raises an alert that was read before again.
      eventId: `star:${key}@${latest}`,
      kind: "curator_star",
      title: cleanRepoDescription(repos[repo]?.description),
      occurredAt: latest,
    });
  }

  const names = new Map(Object.keys(repos).map((name) => [repoKey(name), name]));
  for (const item of releaseRadar?.items ?? []) {
    if (!recent(item.publishedAt)) continue;
    const key = repoKey(item.fullName);
    const security = releaseReport(item).impactLevel === "critical_security";
    events.push({
      ...describe(names.get(key) ?? item.fullName),
      eventId: `release:${key}@${item.tagName}`,
      kind: security ? "security_advisory" : "release_published",
      title: item.name && item.name !== item.tagName ? `${item.tagName} ${item.name}` : item.tagName,
      summary: item.excerpt,
      occurredAt: item.publishedAt,
    });
  }
  return events;
}

type WatchState = Pick<SignalWatchlistState, "watches" | "seenAlertKeys" | "notifiedAlertKeys">;

function evaluate(
  events: readonly IncomingSignalEvent[],
  watches: readonly SignalWatchRule[],
  seenAlertKeys: Iterable<string>,
  locale: SupportedLocale,
  limit: number,
): SignalWatchEvaluationReport {
  return evaluateSignalWatches(
    localizeWatches(watches, locale).map((watch) => ({ ...watch, maxAlertsPerRun: limit })),
    events,
    { locale, seenAlertKeys, maxTotalAlerts: limit },
  );
}

/** The unread alerts, most important first. */
export function evaluateUnread(
  events: readonly IncomingSignalEvent[],
  state: WatchState,
  locale: SupportedLocale,
): SignalWatchEvaluationReport {
  return evaluate(events, state.watches, state.seenAlertKeys, locale, MAX_SHOWN_ALERTS);
}

/** Every unread alert, also those past the display limit; oldest first, as the storage keeps them. */
export function allUnreadKeys(
  events: readonly IncomingSignalEvent[],
  state: WatchState,
): string[] {
  return evaluate(events, state.watches, state.seenAlertKeys, "en", Number.MAX_SAFE_INTEGER)
    .alerts.map(({ alertKey }) => alertKey)
    .reverse();
}

/** Unread high priority alerts that no desktop notification has covered yet. */
export function pendingNotifications(
  events: readonly IncomingSignalEvent[],
  state: WatchState,
  locale: SupportedLocale,
): TriggeredSignalAlert[] {
  const known = [...state.seenAlertKeys, ...state.notifiedAlertKeys];
  return evaluate(events, state.watches, known, locale, Number.MAX_SAFE_INTEGER).alerts.filter(
    ({ priority }) => priority === "high",
  );
}

const SUMMARY_TITLE: Record<SupportedLocale, string> = {
  "zh-TW": "訊號守望：{count} 則新的高優先警報",
  "zh-CN": "信号守望：{count} 条新的高优先警报",
  en: "Signal watchlist: {count} new high priority alerts",
  ja: "シグナルウォッチ：優先度の高い新着アラート {count} 件",
  ko: "시그널 워치리스트: 새 높은 우선순위 알림 {count}건",
};
const SUMMARY_REPOS = 3;

/** One notification for a whole scan. Its texts come sanitized from the engine. */
export function notificationFor(
  alerts: readonly TriggeredSignalAlert[],
  locale: SupportedLocale,
): { title: string; body: string } | null {
  if (alerts.length === 0) return null;
  if (alerts.length === 1) return { title: alerts[0].headline, body: alerts[0].body };
  const repos = [...new Set(alerts.map(({ repoFullName }) => repoFullName))];
  return {
    title: SUMMARY_TITLE[locale].replace("{count}", String(alerts.length)),
    body: repos.slice(0, SUMMARY_REPOS).join(", ") + (repos.length > SUMMARY_REPOS ? "…" : ""),
  };
}
