/**
 * Rows both sides changed, listed one by one, and the copy of a decided row from one payload into
 * another. Loads with the sync dialog. Pure.
 */
import type { GistSyncPayload } from "./gistSync.ts";
import {
  GIST_SYNC_SECTIONS,
  gistSyncRowVersions,
  type GistSyncSection,
  type IsUnchangedSinceSync,
} from "./gistSyncPreview.ts";

/** `both` is what a merge does on its own. */
export type GistConflictChoice = "both" | "local" | "remote";

export interface GistConflictRef {
  section: GistSyncSection;
  key: string;
}

export interface GistConflict extends GistConflictRef {
  label: string;
  local: string;
  remote: string;
}

export const gistConflictId = ({ section, key }: GistConflictRef) => `${section}\n${key}`;

const lower = (text: string) => text.toLowerCase();
const join = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(" · ");

/** A row for the reader. Empty when the side does not have it. */
export function describeGistRow(payload: GistSyncPayload, { section, key }: GistConflictRef): string {
  const repoRows = [...payload.decisions, ...payload.decisionAnnotations];
  const ofRepo = (row: { repo: string }) => lower(row.repo) === key;
  switch (section) {
    case "notes":
      return repoRows.find((row) => ofRepo(row) && row.note)?.note ?? "";
    case "tags":
      return [...new Set(repoRows.filter(ofRepo).flatMap((row) => row.tags))].sort().join(", ");
    case "decisions": {
      const row = payload.decisions.find(ofRepo);
      return row ? join(row.status, row.reasonCode) : "";
    }
    case "collections": {
      const row = payload.collections.find((c) => c.id === key);
      return row ? join(row.name, row.repos.join(", ")) : "";
    }
    case "smartCollections": {
      const row = payload.smartCollections?.find((c) => c.id === key);
      return row ? join(row.name, JSON.stringify(row.rules)) : "";
    }
    case "curationRules": {
      const row = payload.curationRules?.find((rule) => rule.id === key);
      if (!row) return "";
      const { id: _id, name, ...rest } = row;
      return join(name, JSON.stringify(rest));
    }
    case "savedViews": {
      const row = payload.savedViews?.find((view) => view.id === key);
      return row ? join(row.name, row.query) : "";
    }
    case "readingQueue": {
      const row = payload.readingQueue?.find(ofRepo);
      return row ? join(row.status, row.goalNote) : "";
    }
    case "usageStatus":
      return payload.usageStatus.find(ofRepo)?.status ?? "";
    case "people": {
      const row = payload.tastemakers.find((t) => lower(t.login) === key);
      return row ? join(`×${row.weight}`, row.note) : "";
    }
    case "exemptions":
      return payload.excludedTastemakers.find((login) => lower(login) === key) ?? "";
    case "taste": {
      if (key === "summary") return payload.tasteMemory.summary;
      const row = payload.tasteMemory.preferences.find((p) => tasteKey(p) === key);
      return row ? join(`${row.enabled ? "+" : "−"} ${row.label}`, row.kind, row.keywords.join(", ")) : "";
    }
    case "preferences":
      return String(payload.preferences?.[key as keyof NonNullable<GistSyncPayload["preferences"]>] ?? "");
  }
}

const tasteKey = ({ id, label }: { id: string; label: string }) => (id ? `id:${id}` : `label:${lower(label)}`);

/**
 * Every row that both sides have in different versions and that neither side left alone since the
 * last sync. Unlike the comparison, this includes lists and tags that a merge would unite, because
 * the reader may want one side only.
 */
export function listGistConflicts(
  local: GistSyncPayload,
  remote: GistSyncPayload,
  isUnchanged: IsUnchangedSinceSync,
): GistConflict[] {
  return GIST_SYNC_SECTIONS.flatMap((section) => {
    const theirs = gistSyncRowVersions(remote, section);
    return [...gistSyncRowVersions(local, section)]
      .filter(([key, row]) => {
        const other = theirs.get(key);
        return other !== undefined && other.version !== row.version &&
          !isUnchanged("local", section, key) && !isUnchanged("remote", section, key);
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, row]) => ({
        section,
        key,
        label: row.label,
        local: describeGistRow(local, { section, key }),
        remote: describeGistRow(remote, { section, key }),
      }));
  });
}

/** `target` with the given rows as `source` has them. Rows missing from `source` stay. */
export function adoptGistRows(
  target: GistSyncPayload,
  source: GistSyncPayload,
  refs: readonly GistConflictRef[],
): GistSyncPayload {
  let next = target;
  const swap = <T>(rows: T[] | undefined, from: T[] | undefined, matches: (row: T) => boolean): T[] | undefined => {
    const wanted = from?.find(matches);
    return wanted && rows ? rows.map((row) => (matches(row) ? wanted : row)) : rows;
  };
  for (const ref of refs) {
    const { section, key } = ref;
    const ofRepo = (row: { repo: string }) => lower(row.repo) === key;
    const byId = (row: { id: string }) => row.id === key;
    const onRepoRows = <T extends { repo: string }>(edit: (row: T) => T, rows: T[]) =>
      rows.map((row) => (ofRepo(row) ? edit(row) : row));
    switch (section) {
      case "notes":
      case "tags": {
        const all = [...source.decisions, ...source.decisionAnnotations].filter(ofRepo);
        const patch = section === "notes"
          ? { note: all.find((row) => row.note)?.note ?? "" }
          : { tags: [...new Set(all.flatMap((row) => row.tags))].sort() };
        next = {
          ...next,
          decisions: onRepoRows((row) => ({ ...row, ...patch }), next.decisions),
          decisionAnnotations: onRepoRows((row) => ({ ...row, ...patch }), next.decisionAnnotations),
        };
        break;
      }
      case "decisions": {
        const from = source.decisions.find(ofRepo);
        if (!from) break;
        const { status, reasonCode, decidedAt } = from;
        next = { ...next, decisions: onRepoRows((row) => ({ ...row, status, reasonCode, decidedAt }), next.decisions) };
        break;
      }
      case "collections":
        next = { ...next, collections: swap(next.collections, source.collections, byId)! };
        break;
      case "smartCollections":
        next = { ...next, smartCollections: swap(next.smartCollections, source.smartCollections, byId) };
        break;
      case "curationRules":
        next = { ...next, curationRules: swap(next.curationRules, source.curationRules, byId) };
        break;
      case "savedViews":
        next = { ...next, savedViews: swap(next.savedViews, source.savedViews, byId) };
        break;
      case "readingQueue":
        next = { ...next, readingQueue: swap(next.readingQueue, source.readingQueue, ofRepo) };
        break;
      case "usageStatus":
        next = { ...next, usageStatus: swap(next.usageStatus, source.usageStatus, ofRepo)! };
        break;
      case "people":
        next = {
          ...next,
          tastemakers: swap(next.tastemakers, source.tastemakers, (row) => lower(row.login) === key)!,
        };
        break;
      case "taste":
        next = {
          ...next,
          tasteMemory: key === "summary"
            ? { ...next.tasteMemory, summary: source.tasteMemory.summary }
            : {
                ...next.tasteMemory,
                preferences: swap(
                  next.tasteMemory.preferences, source.tasteMemory.preferences, (row) => tasteKey(row) === key,
                )!,
              },
        };
        break;
      case "preferences": {
        const value = source.preferences?.[key as keyof NonNullable<GistSyncPayload["preferences"]>];
        if (value !== undefined) next = { ...next, preferences: { ...next.preferences, [key]: value } };
        break;
      }
    }
  }
  return next;
}
