/**
 * What a sync would change, before it changes anything: a deterministic comparison of two sync
 * payloads by section, and the notes that one of them would lose.
 *
 * The same comparison serves two questions. Local against gist shows where the two differ. A side
 * before against the same side after shows what a choice does to it, whatever the merge rules are.
 *
 * Kept apart from `gistSync.ts` so that it loads with the sync dialog and not at startup. Pure: no
 * I/O, no clock, and the order of rows in a payload never changes the result.
 */
import type { GistSyncPayload } from "./gistSync.ts";
import { DEFAULT_REPO_USAGE_STATUS } from "./smartLists.ts";

/** In the order in which they are shown. */
export const GIST_SYNC_SECTIONS = [
  "notes",
  "tags",
  "decisions",
  "collections",
  "smartCollections",
  "curationRules",
  "savedViews",
  "readingQueue",
  "usageStatus",
  "people",
  "exemptions",
  "taste",
  "preferences",
] as const;
export type GistSyncSection = (typeof GIST_SYNC_SECTIONS)[number];

export type GistSyncChange =
  | "local_only"
  | "remote_only"
  /** Both have it, and at most one of them changed it since the last sync. */
  | "changed"
  /** Both changed it since the last sync, or there is no record of one. */
  | "conflict";

export interface GistSyncDifference {
  section: GistSyncSection;
  /** Identifies the row within its section. */
  key: string;
  /** For the reader: a repository, a login or the name of a list. */
  label: string;
  change: GistSyncChange;
}

export interface GistSyncSectionSummary {
  section: GistSyncSection;
  localOnly: number;
  remoteOnly: number;
  changed: number;
  conflicts: number;
  same: number;
}

export interface GistSyncComparison {
  /** Sections with at least one row on either side. */
  sections: GistSyncSectionSummary[];
  /** Every row that is not the same, by section and key. */
  differences: GistSyncDifference[];
  totals: Omit<GistSyncSectionSummary, "section">;
  identical: boolean;
}

/** True when this side still has the version both sides shared after the last sync. */
export type IsUnchangedSinceSync = (
  side: "local" | "remote",
  section: GistSyncSection,
  key: string,
) => boolean;

interface Row {
  label: string;
  /** Equal texts mean equal content; dates do not count. */
  version: string;
  /** The part where one side has to give way. Rows that differ elsewhere are united. */
  contested?: string;
  members?: readonly string[];
}

type Rows = Map<string, Row>;

const lower = (text: string) => text.toLowerCase();
const folded = (names: readonly string[]) => JSON.stringify([...new Set(names.map(lower))].sort());

function tableOf<T>(
  rows: readonly T[] | undefined,
  read: (row: T) => {
    key: string; label: string; value: unknown; contested?: unknown; members?: readonly string[];
  } | null,
): Rows {
  const table: Rows = new Map();
  for (const source of rows ?? []) {
    const row = read(source);
    if (!row || table.has(row.key)) continue;
    const version = JSON.stringify(row.value);
    table.set(row.key, {
      label: row.label,
      version,
      contested: row.contested === undefined ? version : JSON.stringify(row.contested),
      members: row.members,
    });
  }
  return table;
}

/** The note of a repository, wherever it is kept: on its decision, or beside it. */
function notesOf(payload: GistSyncPayload): Map<string, { repo: string; note: string }> {
  const notes = new Map<string, { repo: string; note: string }>();
  for (const { repo, note } of [...payload.decisions, ...payload.decisionAnnotations]) {
    if (note && !notes.has(lower(repo))) notes.set(lower(repo), { repo, note });
  }
  return notes;
}

function tagsOf(payload: GistSyncPayload): Map<string, { repo: string; tags: string[] }> {
  const tagged = new Map<string, { repo: string; tags: string[] }>();
  for (const { repo, tags } of [...payload.decisions, ...payload.decisionAnnotations]) {
    if (tags.length === 0) continue;
    const known = tagged.get(lower(repo));
    tagged.set(lower(repo), { repo: known?.repo ?? repo, tags: [...(known?.tags ?? []), ...tags] });
  }
  return tagged;
}

const READERS: Record<GistSyncSection, (payload: GistSyncPayload) => Rows> = {
  notes: (payload) =>
    tableOf([...notesOf(payload)], ([key, { repo, note }]) => ({ key, label: repo, value: note })),
  tags: (payload) =>
    tableOf([...tagsOf(payload)], ([key, { repo, tags }]) => ({
      key,
      label: repo,
      value: folded(tags),
      contested: null,
      members: tags.map(lower),
    })),
  decisions: (payload) =>
    tableOf(payload.decisions, ({ repo, status, reasonCode }) => ({
      key: lower(repo), label: repo, value: [status, reasonCode ?? ""],
    })),
  collections: (payload) =>
    tableOf(payload.collections, ({ id, name, repos }) => ({
      key: id,
      label: name || id,
      value: [name, folded(repos)],
      contested: name,
      members: repos.map(lower),
    })),
  smartCollections: (payload) =>
    tableOf(payload.smartCollections, ({ id, name, rules }) => ({ key: id, label: name, value: [name, rules] })),
  curationRules: (payload) =>
    tableOf(payload.curationRules, (rule) => ({ key: rule.id, label: rule.name, value: rule })),
  savedViews: (payload) =>
    tableOf(payload.savedViews, ({ id, name, query, icon, pinned }) => ({
      key: id,
      label: name,
      value: [name, query, icon ?? "", pinned === true],
    })),
  readingQueue: (payload) =>
    tableOf(payload.readingQueue, ({ repo, status, goalNote }) => ({
      key: lower(repo),
      label: repo,
      value: [status, goalNote],
    })),
  usageStatus: (payload) =>
    tableOf(payload.usageStatus, ({ repo, status }) =>
      // A cleared stage travels as the default one, which is the same as having none.
      status === DEFAULT_REPO_USAGE_STATUS
        ? null
        : { key: lower(repo), label: repo, value: status, contested: null },
    ),
  people: (payload) =>
    tableOf(payload.tastemakers, ({ login, note, weight }) => ({
      key: lower(login),
      label: login,
      value: [note, weight],
    })),
  exemptions: (payload) =>
    tableOf(payload.excludedTastemakers, (login) => ({ key: lower(login), label: login, value: null })),
  taste: ({ tasteMemory }) =>
    tableOf(
      [
        ...(tasteMemory.summary ? [{ key: "summary", label: "", value: tasteMemory.summary as unknown }] : []),
        ...tasteMemory.preferences.map(({ id, label, kind, keywords, enabled }) => ({
          key: id ? `id:${id}` : `label:${lower(label)}`,
          label,
          value: [label, kind, folded(keywords), enabled] as unknown,
        })),
      ],
      (row) => row,
    ),
  preferences: (payload) =>
    tableOf(Object.entries(payload.preferences ?? {}), ([key, value]) => ({ key, label: key, value })),
};

/** Keys, labels and content versions of one section, as the comparison reads them. */
export function gistSyncRowVersions(
  payload: GistSyncPayload,
  section: GistSyncSection,
): ReadonlyMap<string, { label: string; version: string }> {
  return READERS[section](payload);
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Compares two payloads row by row. Without `isUnchanged`, every row that differs in a contested
 * part counts as a conflict: nothing tells which side is the newer one.
 */
export function compareGistSyncPayloads(
  local: GistSyncPayload,
  remote: GistSyncPayload,
  isUnchanged: IsUnchangedSinceSync = () => false,
): GistSyncComparison {
  const sections: GistSyncSectionSummary[] = [];
  const differences: GistSyncDifference[] = [];
  const totals = { localOnly: 0, remoteOnly: 0, changed: 0, conflicts: 0, same: 0 };
  for (const section of GIST_SYNC_SECTIONS) {
    const [mine, theirs] = [READERS[section](local), READERS[section](remote)];
    const summary = { section, localOnly: 0, remoteOnly: 0, changed: 0, conflicts: 0, same: 0 };
    const keys = [...new Set([...mine.keys(), ...theirs.keys()])].sort(compareText);
    if (keys.length === 0) continue;
    for (const key of keys) {
      const [here, there] = [mine.get(key), theirs.get(key)];
      let change: GistSyncChange;
      if (!there) change = "local_only";
      else if (!here) change = "remote_only";
      else if (here.version === there.version) {
        summary.same += 1;
        continue;
      } else {
        const contested =
          here.contested !== there.contested &&
          !isUnchanged("local", section, key) &&
          !isUnchanged("remote", section, key);
        change = contested ? "conflict" : "changed";
      }
      if (change === "local_only") summary.localOnly += 1;
      else if (change === "remote_only") summary.remoteOnly += 1;
      else if (change === "changed") summary.changed += 1;
      else summary.conflicts += 1;
      differences.push({ section, key, label: (here ?? there)!.label, change });
    }
    sections.push(summary);
    for (const count of Object.keys(totals) as Array<keyof typeof totals>) totals[count] += summary[count];
  }
  return { sections, differences, totals, identical: differences.length === 0 };
}

export interface GistSyncEffect {
  added: number;
  updated: number;
  removed: number;
}

/** What happens to one side: its content before and after. */
export function summarizeGistSyncEffect(before: GistSyncPayload, after: GistSyncPayload): GistSyncEffect {
  const { totals } = compareGistSyncPayloads(before, after);
  return {
    added: totals.remoteOnly,
    updated: totals.changed + totals.conflicts,
    removed: totals.localOnly,
  };
}

/**
 * Checks the proposed results of a three-way merge in both directions. An edited scalar must
 * survive on its side. Sets can grow, and notes can be joined, as long as their edits survive.
 */
export function isSafeGistAutoMerge(
  local: GistSyncPayload,
  remote: GistSyncPayload,
  device: GistSyncPayload,
  upload: GistSyncPayload,
  isUnchanged: IsUnchangedSinceSync,
  base?: GistSyncPayload,
): boolean {
  if (base) {
    for (const section of GIST_SYNC_SECTIONS) {
      const mine = READERS[section](local);
      const theirs = READERS[section](remote);
      for (const [key, original] of READERS[section](base)) {
        const here = mine.get(key);
        const there = theirs.get(key);
        if ((!here && there && there.version !== original.version) ||
            (!there && here && here.version !== original.version)) return false;
      }
    }
  }
  for (const [side, before, after] of [
    ["local", local, device],
    ["remote", remote, upload],
  ] as const) {
    if (findLostNotes(before, after, { exactNotes: true }).some(({ section, key }) => !isUnchanged(side, section, key))) {
      return false;
    }
    for (const section of GIST_SYNC_SECTIONS) {
      if (section === "notes") continue;
      const planned = READERS[section](after);
      const original = base && READERS[section](base);
      const counterpart = READERS[section](side === "local" ? remote : local);
      for (const [key, row] of READERS[section](before)) {
        const next = planned.get(key);
        if (row.version === next?.version || isUnchanged(side, section, key)) continue;
        if (!next) return false;
        if (section === "readingQueue") {
          // A goal can be joined, but a competing status still requires review.
          const [beforeStatus] = JSON.parse(row.version);
          const [afterStatus] = JSON.parse(next.version);
          if (beforeStatus !== afterStatus) return false;
          continue;
        }
        const previous = original?.get(key);
        const otherMembers = counterpart.get(key)?.members;
        if (row.members && (row.contested === next.contested || row.contested === previous?.contested) &&
            row.members.every((member) =>
              next.members?.includes(member) ||
              (previous?.members?.includes(member) && !otherMembers?.includes(member))
            )) continue;
        return false;
      }
    }
  }
  return true;
}

/** Content equality for background scheduling, including removals that need to travel. */
export function sameGistSyncContent(a: GistSyncPayload, b: GistSyncPayload): boolean {
  const removals = (payload: GistSyncPayload) => [
    payload.removedCollections, payload.removedSavedViews, payload.removedTastemakers,
    payload.decisionRemovedAt, payload.tagRemovedAt, payload.collectionMemberRemovedAt,
    payload.usageStatus, payload.starHistory,
  ].map((rows) => (rows ?? []).map((row) => JSON.stringify(row)).sort());
  return compareGistSyncPayloads(a, b).identical &&
    JSON.stringify(removals(a)) === JSON.stringify(removals(b));
}

/** A trusted copy allows three-way comparison even for fields without stored row history. */
export function compareGistSyncBase(
  local: GistSyncPayload,
  remote: GistSyncPayload,
  base: GistSyncPayload,
): IsUnchangedSinceSync {
  const tables = GIST_SYNC_SECTIONS.map((section) => [section, {
    local: READERS[section](local),
    remote: READERS[section](remote),
    base: READERS[section](base),
  }] as const);
  const bySection = new Map(tables);
  return (side, section, key) => {
    const rows = bySection.get(section)!;
    return rows[side].get(key)?.version === rows.base.get(key)?.version;
  };
}

export interface GistSyncLostNote {
  section: "notes" | "readingQueue";
  key: string;
  repo: string;
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The notes and research goals of `before` whose text `after` no longer contains. A text that was
 * extended or joined with another one is not lost.
 */
export function findLostNotes(
  before: GistSyncPayload,
  after: GistSyncPayload,
  { exactNotes = false } = {},
): GistSyncLostNote[] {
  const lost: GistSyncLostNote[] = [];
  const kept = notesOf(after);
  const normalize = exactNotes ? (text: string) => text.trim() : plain;
  for (const [key, { repo, note }] of notesOf(before)) {
    if (!normalize(kept.get(key)?.note ?? "").includes(normalize(note))) lost.push({ section: "notes", key, repo });
  }
  // A side that does not know the queue says nothing about its goals.
  if (after.readingQueue) {
    const goals = new Map(after.readingQueue.map((row) => [lower(row.repo), row.goalNote]));
    for (const { repo, goalNote } of before.readingQueue ?? []) {
      if (!goalNote || plain(goals.get(lower(repo)) ?? "").includes(plain(goalNote))) continue;
      lost.push({ section: "readingQueue", key: lower(repo), repo });
    }
  }
  return lost.sort((a, b) => compareText(a.section, b.section) || compareText(a.key, b.key));
}
