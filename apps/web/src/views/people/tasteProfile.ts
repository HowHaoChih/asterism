/** What the Taste tab shows about the user's own activity: heatmap events and passport data. */
import {
  isCuratedListRepo,
  type Affinity,
  type Decision,
  type DistributionEntry,
  type Repo,
  type StarEvent,
} from "@asterism/core";
import type { CurationActivityEvent } from "../../components/CurationMomentumCard";
import { languageColor } from "../../lib/format";
import type { TastePassportData } from "../../lib/tastePassportSvg";

interface OwnActivity {
  me: string;
  events: readonly StarEvent[];
  decisions: Record<string, Decision>;
}

const dayOf = (iso: string) => iso.slice(0, 10);
export const nameKey = (name: string) => name.trim().toLowerCase();

export function ownStars({ me, events }: Pick<OwnActivity, "me" | "events">): StarEvent[] {
  const login = nameKey(me);
  return login ? events.filter((event) => nameKey(event.login) === login) : [];
}

/** Own stars and decisions. A repo saved and starred on the same day was one action, not two. */
export function buildCurationActivity(activity: OwnActivity): CurationActivityEvent[] {
  const saved = new Set<string>();
  const out: CurationActivityEvent[] = [];
  for (const { repo, decision, decidedAt } of Object.values(activity.decisions)) {
    out.push({ timestamp: decidedAt, kind: decision });
    if (decision === "keep") saved.add(`${nameKey(repo)} ${dayOf(decidedAt)}`);
  }
  for (const { repo, starredAt } of ownStars(activity)) {
    if (!saved.has(`${nameKey(repo)} ${dayOf(starredAt)}`)) {
      out.push({ timestamp: starredAt, kind: "star" });
    }
  }
  return out;
}

/** The demo snapshot does not age, so its heatmap ends at its newest entry instead of today. */
export function latestActivityDate({
  events,
  decisions,
}: Pick<OwnActivity, "events" | "decisions">): Date | undefined {
  let latest = Number.NEGATIVE_INFINITY;
  for (const { starredAt } of events) latest = Math.max(latest, Date.parse(starredAt) || latest);
  for (const { decidedAt } of Object.values(decisions)) {
    latest = Math.max(latest, Date.parse(decidedAt) || latest);
  }
  return Number.isFinite(latest) ? new Date(latest) : undefined;
}

const PASSPORT_LIMITS = { languages: 5, topics: 6, curators: 3, gems: 3 } as const;

export interface PassportSource extends OwnActivity {
  repos: Record<string, Repo>;
  fingerprint: { languages: readonly DistributionEntry[]; topics: readonly DistributionEntry[] };
  tastemakers: ReadonlyArray<{ login: string }>;
  /** Best match first. */
  affinities: readonly Affinity[];
  /** The real GitHub login; "" in demo mode, where the card stays anonymous. */
  githubLogin: string;
}

export function buildPassportData(source: PassportSource): TastePassportData {
  /** First time each repo was starred or saved. */
  const firstSeen = new Map<string, { name: string; at: string }>();
  const record = (name: string, at: string) => {
    const known = firstSeen.get(nameKey(name));
    if (!known || (at && (!known.at || at < known.at))) firstSeen.set(nameKey(name), { name, at });
  };
  for (const { repo, starredAt } of ownStars(source)) record(repo, starredAt);
  for (const { repo, decision, decidedAt } of Object.values(source.decisions)) {
    if (decision === "keep") record(repo, decidedAt);
  }

  const followed = new Set(source.tastemakers.map(({ login }) => nameKey(login)));
  const earliest = [...firstSeen.values()]
    .filter(({ name, at }) => at && source.repos[name] && !isCuratedListRepo(name, source.repos[name]))
    .sort((a, b) => a.at.localeCompare(b.at) || a.name.localeCompare(b.name))
    .slice(0, PASSPORT_LIMITS.gems);

  return {
    handle: source.githubLogin || undefined,
    totalStars: firstSeen.size,
    totalCurators: followed.size,
    topLanguages: source.fingerprint.languages
      .slice(0, PASSPORT_LIMITS.languages)
      .map(({ label, count, ratio }) => ({
        name: label,
        count,
        percentage: ratio * 100,
        color: languageColor(label),
      })),
    topTopics: source.fingerprint.topics.slice(0, PASSPORT_LIMITS.topics).map(({ label }) => label),
    // The affinity score has no upper bound, so it ranks but is not printed as a percentage.
    topCurators: source.affinities
      .filter(({ login }) => followed.has(nameKey(login)))
      .slice(0, PASSPORT_LIMITS.curators)
      .map(({ login, shared }) => ({ login, sharedStars: shared })),
    earliestGems: earliest.map(({ name }) => ({
      fullName: name,
      ...(source.repos[name].language ? { language: source.repos[name].language } : {}),
      stars: source.repos[name].stars,
    })),
  };
}
