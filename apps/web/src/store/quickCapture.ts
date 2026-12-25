/** Quick Capture: pasted repositories go into the library or wait in Explore. Local only. */
import type { AsterismState, Repo } from "@asterism/core";
import { buildUnifiedStarLibrary, repoKey } from "./starCollections";
import { addTags } from "./starManager";
import { applyDecision, applyDecisionNote, applyUndoDecision } from "./stateTransitions";

/** Oldest entries leave the Explore queue first; decided ones are dropped before them. */
export const MAX_EXPLORE_CAPTURES = 200;

export interface QuickCaptureInput {
  /** `owner/name`, already validated by the parser. */
  fullNames: readonly string[];
  destination: "library" | "explore";
  tags: readonly string[];
  note: string;
  /** Own notes and tags of single repositories by `repoKey`, on top of the shared ones. */
  details?: ReadonlyMap<string, { note: string; tags: readonly string[] }>;
  /** Public facts that came with the names, shown until GitHub answers. */
  known?: ReadonlyArray<Pick<Repo, "fullName"> & Partial<Pick<Repo, "description" | "language" | "topics">>>;
}

export interface QuickCaptureResult {
  state: AsterismState;
  /** Added by this capture, spelled the way the state knows them. */
  added: string[];
  /** Already in the library, or already waiting in Explore; their notes and tags are kept. */
  existing: string[];
}

/** A repository nobody fetched yet. The next authorised request fills it in. */
export function blankRepo(fullName: string): Repo {
  return {
    fullName,
    description: "",
    language: "",
    stars: 0,
    topics: [],
    createdAt: "",
    pushedAt: "",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

/** True while a captured repository has no metadata, so its star count is unknown, not zero. */
export function isBlankRepo(repo: Repo): boolean {
  return repo.stars === 0 && !repo.createdAt && !repo.pushedAt;
}

function mergeNote(current: string | undefined, incoming: string): string {
  const before = current?.trim() ?? "";
  const added = incoming.trim();
  if (!added || before.includes(added)) return before;
  return before ? `${before}\n${added}` : added;
}

/**
 * Applies one capture. Library: saved as kept, the only local way in; nothing is starred on
 * GitHub. Explore: queued until it is decided. A repository skipped earlier was asked for
 * again, so its old decision is taken back; notes and tags are only ever added to.
 */
export function applyQuickCapture(
  state: AsterismState,
  input: QuickCaptureInput,
  now: string = new Date().toISOString(),
): QuickCaptureResult {
  const library = new Set(buildUnifiedStarLibrary(state).map((item) => repoKey(item.fullName)));
  const spelling = new Map(
    [...Object.keys(state.repos), ...Object.keys(state.decisions)].map((name) => [repoKey(name), name]),
  );
  const known = new Map(input.known?.map((repo) => [repoKey(repo.fullName), repo]));
  // One that was decided meanwhile is no longer waiting, so it can be asked for again.
  const queue = (state.exploreCaptures ?? []).filter((name) => !state.decisions[name]);
  const queued = new Set(queue.map(repoKey));
  const added: string[] = [];
  const existing: string[] = [];

  let next = state;
  for (const requested of input.fullNames) {
    const key = repoKey(requested);
    const name = spelling.get(key) ?? requested;
    if (library.has(key)) {
      existing.push(name);
      continue;
    }
    const facts = known.get(key);
    if (facts && !next.repos[name]) {
      const { description = "", language = "", topics = [] } = facts;
      const repo = { ...blankRepo(name), description, language, topics: [...topics] };
      next = { ...next, repos: { ...next.repos, [name]: repo } };
    }
    if (next.decisions[name]) next = applyUndoDecision(next, name, now);
    if (input.destination === "library") {
      next = applyDecision(next, name, "keep", undefined, now);
      library.add(key);
      added.push(name);
    } else {
      if (!next.repos[name]) next = { ...next, repos: { ...next.repos, [name]: blankRepo(name) } };
      if (queued.has(key)) existing.push(name);
      else {
        queued.add(key);
        queue.unshift(name);
        added.push(name);
      }
    }
    spelling.set(key, name);
    const own = next.decisions[name] ?? next.decisionAnnotations?.[name];
    const detail = input.details?.get(key);
    next = applyDecisionNote(
      next,
      name,
      mergeNote(mergeNote(own?.note, input.note), detail?.note ?? ""),
      addTags(own?.tags, [...input.tags, ...(detail?.tags ?? [])]) ?? own?.tags ?? [],
      now,
    );
  }

  if (input.destination === "explore" && added.length > 0) {
    const open = queue.filter((name) => !next.decisions[name]);
    next = { ...next, exploreCaptures: open.slice(0, MAX_EXPLORE_CAPTURES) };
  }
  return { state: next, added, existing };
}
