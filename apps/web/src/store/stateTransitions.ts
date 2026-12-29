import {
  computeConsensus,
  computeGems,
  daysAgoIso,
  demoTastemakerKey,
  getDemoFingerprint,
  isBotAccount,
  DEFAULT_LLM_MAX_TOKENS,
  LLM_PROVIDER_PRESETS,
  normalizeLocale,
  resolveLlmProtocol,
  type AppConfig,
  type AsterismState,
  type Decision,
  type DecisionAnnotation,
  type DecisionKind,
  type LlmConfig,
  type SkipReasonCode,
  type Repo,
  type StarEvent,
  type TastePreference,
} from "@asterism/core";
import type { LocalFollowConfig, LocalLlmProfile } from "../adapters/bridge";
import { profileToLlmConfig } from "./localLlm";
import {
  isHttpUrl,
  isPlainRecord,
  MAX_IMPORT_BYTES,
  validateAndNormalizeImportedState,
} from "./stateMigrations";
import { planFollowingImport, planStarterPack } from "./coldStart";
import {
  clearDemoDataForLive,
  filterDemoEventsForSync,
  isDemoSeedState,
  isDemoSession,
  resolveLiveLogin,
} from "./demoCleanup";
import { type StarterPack } from "./starterPacks";
import {
  recordAnnotationTags,
  recordNoteEdit,
  recordRemovedTastemaker,
  recordUndoneDecision,
  settleReturned,
} from "./gistSyncMeta";
import {
  getStarSyncStatus,
  isSyncKeepToGithubEnabled,
  type StarSyncConfig,
  type StarSyncState,
  type StarSyncStatus,
} from "./githubStarSync";

export {
  clearDemoDataForLive,
  filterDemoEventsForSync,
  isDemoAccountLogin,
  isDemoSeedState,
  isDemoSession,
  resolveLiveLogin,
} from "./demoCleanup";

export type SyncDiffSummary = NonNullable<AsterismState["syncDiffSummary"]>;

export interface DemoToLiveOptions {
  keepDemoTastemakers?: boolean;
}

/**
 * Deep-clones state so a single in-memory pre-import snapshot cannot be mutated
 * by subsequent store updates before the user restores it.
 */
export function cloneAsterismState(state: AsterismState): AsterismState {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(state);
    } catch {
      // fall through to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(state)) as AsterismState;
}

export function createPreImportSnapshot(state: AsterismState): AsterismState {
  return cloneAsterismState(state);
}

export function restorePreImportSnapshotState(snapshot: AsterismState): AsterismState {
  return cloneAsterismState(snapshot);
}

export function appendUndoEntry(
  stack: DecisionUndoEntry[],
  entry: DecisionUndoEntry,
  max = 20,
): DecisionUndoEntry[] {
  const limit = Math.max(1, max);
  return [...stack.slice(-(limit - 1)), entry];
}

export interface DecisionUndoEntry {
  repo: string;
  previous: Decision | null;
  at: string;
  /** The decision produced by this action; used to detect stale stack entries. */
  applied?: Decision;
}

/**
 * Identity of "the same decision action".
 *
 * A unique actionId is attached to every decision action so two identical
 * decisions made in the same millisecond are still distinct. Legacy records
 * without an actionId fall back to repo + keep/skip kind + decidedAt.
 *
 * Annotations (reason / note / tags) are deliberately excluded: editing a note
 * or a tag after deciding must not invalidate the undo entry, otherwise the
 * user could never undo a decision they annotated.
 */
export function decisionsShareDecisionIdentity(
  a: Decision | null | undefined,
  b: Decision | null | undefined,
): boolean {
  if (!a || !b) return a === b;
  const aId = a.actionId?.trim();
  const bId = b.actionId?.trim();
  if (aId || bId) return Boolean(aId && bId && aId === bId);
  return (
    a.repo.trim().toLowerCase() === b.repo.trim().toLowerCase() &&
    a.decision === b.decision &&
    a.decidedAt === b.decidedAt
  );
}

/** Removes every undo entry for a repo (undoDecision keeps the stack in sync). */
export function removeRepoFromUndoStack(
  stack: DecisionUndoEntry[],
  repo: string,
): DecisionUndoEntry[] {
  const needle = repo.trim().toLowerCase();
  return stack.filter((entry) => entry.repo.trim().toLowerCase() !== needle);
}

function isUndoEntryStale(entry: DecisionUndoEntry, current: Decision | undefined): boolean {
  // Only the decision action itself decides staleness; annotations written after
  // the decision (note / tags) must not invalidate the undo entry.
  if (entry.applied) return !decisionsShareDecisionIdentity(current, entry.applied);
  // Legacy entries without `applied`: the repo must still have a decision that
  // differs from the recorded previous snapshot.
  if (!current) return true;
  if (entry.previous && decisionsShareDecisionIdentity(current, entry.previous)) return true;
  return false;
}

/**
 * Pops the newest entry whose recorded post-decision state still matches the
 * current decision, discarding stale entries along the way.
 */
export function takeUndoEntry(
  stack: DecisionUndoEntry[],
  decisions: Record<string, Decision>,
): { stack: DecisionUndoEntry[]; entry: DecisionUndoEntry | null } {
  const next = [...stack];
  while (next.length > 0) {
    const entry = next.pop()!;
    if (!isUndoEntryStale(entry, decisions[entry.repo])) {
      return { stack: next, entry };
    }
  }
  return { stack: next, entry: null };
}

export function applyConfigUpdate(
  state: AsterismState,
  updater: (cfg: AppConfig) => AppConfig,
): AsterismState {
  const nextCfg = updater(state.config);
  // One language: the summary language always follows the UI language.
  const nextLang = normalizeLocale(nextCfg.uiLanguage, "zh-TW");
  const prevLang = normalizeLocale(state.config.language, "zh-TW");
  const updated: AsterismState =
    nextLang !== prevLang
      ? {
          ...state,
          config: { ...nextCfg, language: nextLang, uiLanguage: nextLang },
          summaries: state.summariesByLang?.[nextLang] ?? {},
          briefs: state.briefsByLang?.[nextLang] ?? {},
        }
      : {
          ...state,
          config: { ...nextCfg, language: nextLang, uiLanguage: nextLang },
        };
  // Switching config.mode to live must not leave the demo seed behind, no
  // matter which caller flipped the flag.
  if (nextCfg.mode === "live" && isDemoSeedState(state)) {
    const seeded = (state as AsterismState & { demoSeed?: boolean }).demoSeed;
    const withSeedFlag: AsterismState =
      typeof seeded === "boolean" ? updated : { ...updated, demoSeed: true };
    const cleaned = clearDemoDataForLive(withSeedFlag);
    // Leaving the demo session also drops the demo account placeholder login.
    // A live user's own login is kept even when it equals the demo account
    // name, so only the demo session may clear it.
    return {
      ...cleaned,
      config: { ...cleaned.config, me: resolveLiveLogin(state, cleaned.config.me) },
    };
  }
  return updated;
}

export function applySyncKeepToGithub(state: AsterismState, enabled: boolean): AsterismState {
  if (isSyncKeepToGithubEnabled(state.config) === enabled) return state;
  const config: StarSyncConfig = { ...state.config, syncKeepToGithub: enabled };
  return { ...state, config };
}

/** Records the GitHub star sync outcome of one repo; `null` clears it. */
export function applyStarSyncStatus(
  state: AsterismState,
  repo: string,
  status: StarSyncStatus | null,
): AsterismState {
  const current = getStarSyncStatus(state);
  if ((current[repo] ?? null) === status) return state;
  const nextStatus = { ...current };
  if (status) nextStatus[repo] = status;
  else delete nextStatus[repo];
  const next: StarSyncState = { ...state };
  if (Object.keys(nextStatus).length > 0) next.starSyncStatus = nextStatus;
  else delete next.starSyncStatus;
  return next;
}

/** Switches the single app language: UI, LLM output and the active caches. */
export function applyUiLanguage(state: AsterismState, rawLang: string): AsterismState {
  const nextLang = normalizeLocale(rawLang, "zh-TW");
  return {
    ...state,
    config: {
      ...state.config,
      language: nextLang,
      uiLanguage: nextLang,
    },
    summaries: state.summariesByLang?.[nextLang] ?? {},
    briefs: state.briefsByLang?.[nextLang] ?? {},
  };
}

let decisionActionSequence = 0;

/** Generates a unique id for one decision action (also unique within 1ms). */
export function createDecisionActionId(): string {
  decisionActionSequence = (decisionActionSequence + 1) % 1_000_000_000;
  return `dec-${Date.now().toString(36)}-${decisionActionSequence.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function hasAnnotationContent(note: string | undefined, tags: string[] | undefined): boolean {
  return Boolean((note ?? "").trim()) || Boolean(tags && tags.some((tag) => tag.trim()));
}

function preserveDecisionAnnotation(
  annotations: Record<string, DecisionAnnotation>,
  repo: string,
  decision: Decision | undefined,
): void {
  if (!decision) return;
  if (!hasAnnotationContent(decision.note, decision.tags)) {
    delete annotations[repo];
    return;
  }
  annotations[repo] = {
    ...(decision.note !== undefined ? { note: decision.note } : {}),
    ...(decision.tags !== undefined ? { tags: [...decision.tags] } : {}),
  };
}

function withDecisionAnnotations(
  state: AsterismState,
  annotations: Record<string, DecisionAnnotation>,
): AsterismState {
  const next: AsterismState = { ...state };
  if (Object.keys(annotations).length > 0) {
    next.decisionAnnotations = annotations;
  } else {
    delete next.decisionAnnotations;
  }
  return next;
}

export function applyDecision(
  state: AsterismState,
  repo: string,
  decision: DecisionKind,
  reason?: string,
  decidedAt: string = new Date().toISOString(),
  actionId: string = createDecisionActionId(),
  reasonCode?: SkipReasonCode,
): AsterismState {
  const previous = state.decisions[repo];
  // A decision undone earlier left its note/tags in decisionAnnotations; the
  // next decision on the same repo must bring them back instead of losing them.
  const priorAnnotation = state.decisionAnnotations?.[repo];
  const nextNote = previous?.note ?? priorAnnotation?.note;
  const nextTags = previous?.tags ?? priorAnnotation?.tags;
  // A preset skip reason replaces any free-text reason: the code is the data,
  // and the localized label is derived at display time.
  const nextReason = reasonCode ? undefined : reason?.trim() || previous?.reason;
  const nextReasonCode = reasonCode ?? previous?.reasonCode;
  const base: AsterismState = {
    ...state,
    decisions: {
      ...state.decisions,
      [repo]: {
        repo,
        decision,
        decidedAt,
        ...(nextReasonCode ? { reasonCode: nextReasonCode } : {}),
        ...(nextReason ? { reason: nextReason } : {}),
        note: nextNote,
        tags: nextTags,
        actionId,
      },
    },
  };
  if (!priorAnnotation) return settleReturned(base, decidedAt);
  const remaining = { ...(state.decisionAnnotations ?? {}) };
  delete remaining[repo];
  return settleReturned(withDecisionAnnotations(base, remaining), decidedAt);
}

export function applyUndoDecision(
  state: AsterismState,
  repo: string,
  now: string = new Date().toISOString(),
): AsterismState {
  const next = { ...state.decisions };
  const current = next[repo];
  delete next[repo];
  const annotations = { ...(state.decisionAnnotations ?? {}) };
  // Removing a decision must not delete the note/tags the user wrote on it.
  preserveDecisionAnnotation(annotations, repo, current);
  const undone = withDecisionAnnotations({ ...state, decisions: next }, annotations);
  return current ? recordUndoneDecision(undone, current, now) : undone;
}

export function applyRestoreDecision(
  state: AsterismState,
  repo: string,
  previous: Decision | null | undefined,
  now: string = new Date().toISOString(),
): AsterismState {
  const next = { ...state.decisions };
  const current = next[repo];
  const annotations = { ...(state.decisionAnnotations ?? {}) };
  if (previous) {
    // Restoring the earlier decision must not throw away annotations the user
    // wrote afterwards (note / tags), so the newer annotation wins.
    next[repo] = {
      ...previous,
      note: current?.note ?? previous.note,
      tags: current?.tags ?? previous.tags,
    };
    delete annotations[repo];
  } else {
    delete next[repo];
    // Undoing the first decision only rolls back the keep/skip state: the
    // note/tags stay as an undecided annotation and come back on the next decision.
    preserveDecisionAnnotation(annotations, repo, current);
  }
  const restored = withDecisionAnnotations({ ...state, decisions: next }, annotations);
  if (!current) return settleReturned(restored, now);
  // The earlier decision is older than the one it replaces, which the gist may hold already.
  return previous
    ? recordNoteEdit(restored, current, now)
    : recordUndoneDecision(restored, current, now);
}

/**
 * Saves the note and tags of a repository. A repository without a decision that is in the
 * synced data (for example only starred on GitHub) gets an annotation, never a decision, and
 * the next decision takes it over. Unknown repositories are ignored.
 *
 * On a decision, a real change is also dated for gist sync, so that the older note of another
 * device cannot win. Saving the same text again changes nothing.
 */
export function applyDecisionNote(
  state: AsterismState,
  repo: string,
  note: string,
  tags: string[],
  now: string = new Date().toISOString(),
): AsterismState {
  const existing = state.decisions[repo];
  if (!existing) {
    if (!state.repos[repo] && !state.events.some((event) => event.repo === repo)) return state;
    const annotations = { ...state.decisionAnnotations };
    let before: string[] | undefined;
    // A gist from another device can spell the name differently; one repo has one annotation.
    for (const key of Object.keys(annotations)) {
      if (key.toLowerCase() !== repo.toLowerCase()) continue;
      before = annotations[key].tags;
      delete annotations[key];
    }
    if (hasAnnotationContent(note, tags)) annotations[repo] = { note, tags: [...tags] };
    const edited = withDecisionAnnotations(state, annotations);
    return recordAnnotationTags(edited, repo, before, tags, now);
  }
  const knownTags = existing.tags ?? [];
  if (
    note === (existing.note ?? "") &&
    tags.length === knownTags.length &&
    tags.every((tag, i) => tag === knownTags[i])
  ) {
    return state;
  }
  const decisions = { ...state.decisions, [repo]: { ...existing, note, tags } };
  return recordNoteEdit({ ...state, decisions }, existing, now);
}

/** A change of single note fields: what each showed when it was changed, and what it should be. */
export interface DecisionNoteEdit {
  note?: { from: string; to: string };
  tags?: { from: readonly string[]; to: readonly string[] };
}

/** As the Library shows them, so that stray spaces are no difference. */
const noteText = (note: string) => note.trim();
const tagsText = (tags: readonly string[]) =>
  [...new Set(tags.map((tag) => tag.trim()))].filter(Boolean).join("\n");

/** The changed fields whose saved value is neither the one they started from nor the new one. */
export function decisionNoteConflicts(
  edit: DecisionNoteEdit,
  saved: { note: string; tags: readonly string[] },
): { note: boolean; tags: boolean } {
  const conflict = (from: string, to: string, now: string) => now !== from && now !== to;
  return {
    note:
      edit.note !== undefined &&
      conflict(noteText(edit.note.from), noteText(edit.note.to), noteText(saved.note)),
    tags:
      edit.tags !== undefined &&
      conflict(tagsText(edit.tags.from), tagsText(edit.tags.to), tagsText(saved.tags)),
  };
}

/**
 * Saves only the changed fields onto the latest note and tags. Returns null, and saves nothing,
 * when one of them was changed elsewhere in the meantime; the caller has to ask.
 */
export function applyDecisionNoteEdit(
  state: AsterismState,
  repo: string,
  edit: DecisionNoteEdit,
  now?: string,
): AsterismState | null {
  const annotations = state.decisionAnnotations ?? {};
  const key = Object.keys(annotations).find((name) => name.toLowerCase() === repo.toLowerCase());
  const saved = state.decisions[repo] ?? (key === undefined ? undefined : annotations[key]);
  const note = saved?.note ?? "";
  const tags = saved?.tags ?? [];
  const conflicts = decisionNoteConflicts(edit, { note, tags });
  if (conflicts.note || conflicts.tags) return null;
  const newNote = edit.note && noteText(edit.note.to) !== noteText(note);
  const newTags = edit.tags && tagsText(edit.tags.to) !== tagsText(tags);
  if (!newNote && !newTags) return state;
  return applyDecisionNote(
    state,
    repo,
    newNote ? noteText(edit.note!.to) : note,
    newTags ? [...edit.tags!.to] : tags,
    now,
  );
}

/**
 * Returns a state with the demo snapshot removed row by row if the demo seed is
 * still present. Real rows the user created are always kept.
 */
export function clearDemoDataIfSeeded(
  state: AsterismState,
  opts: DemoToLiveOptions = {},
): AsterismState {
  return isDemoSeedState(state) ? clearDemoDataForLive(state, opts) : state;
}

function transitionToLive(state: AsterismState, opts: DemoToLiveOptions = {}): AsterismState {
  return clearDemoDataIfSeeded(state, opts);
}

/**
 * the single switch for how applying a Starter Pack or a
 * following import treats an active demo session.
 *
 * Current product decision: clear the demo rows and switch to live mode, after
 * an explicit confirmation in the store. To later keep the demo rows instead,
 * flip this constant to "keep-demo"; both transition helpers and the store's
 * confirmation gate key off `activationClearsDemo`, so no other code changes.
 */
export const DEMO_ACTIVATION_POLICY: "clear-demo" | "keep-demo" = "clear-demo";

/** True when activating live mode from this state would clear demo rows. */
export function activationClearsDemo(state: AsterismState): boolean {
  if (DEMO_ACTIVATION_POLICY !== "clear-demo") return false;
  return isDemoSeedState(state) || state.config.mode === "demo";
}

function activationBase(state: AsterismState, opts: DemoToLiveOptions = {}): AsterismState {
  if (activationClearsDemo(state)) return clearDemoDataForLive(state, opts);
  // "keep-demo" future policy: keep the rows but drop the demo marker so a later
  // sync transition does not treat them as disposable demo residue.
  if (state.demoSeed === true) {
    return { ...state, demoSeed: false };
  }
  return state;
}

function clearNewSignalMarkers(state: AsterismState): AsterismState {
  return { ...state, newRepoKeys: [], newSignalRepos: [], syncDiffSummary: null };
}

export function eventDedupeKey(login: string, repo: string): string {
  return `${login.trim().toLowerCase()}|${repo.trim().toLowerCase()}`;
}

/**
 * GitHub logins are case-insensitive, so the same person can appear as "Alice" and "alice".
 * Repo full names behave the same way for the owner segment, so repo map keys are merged
 * case-insensitively too: an updated repo lands on the key already present in state instead
 * of creating a second entry for the same repository.
 */
function buildCanonicalRepoKeys(
  baseRepos: Record<string, Repo>,
  updatedRepos: Record<string, Repo>,
): Map<string, string> {
  const canonical = new Map<string, string>();
  for (const key of Object.keys(baseRepos)) {
    const lower = key.trim().toLowerCase();
    if (lower && !canonical.has(lower)) canonical.set(lower, key);
  }
  for (const key of Object.keys(updatedRepos)) {
    const lower = key.trim().toLowerCase();
    if (lower && !canonical.has(lower)) canonical.set(lower, key);
  }
  return canonical;
}

function isDemoSnapshotEvent(ev: StarEvent): boolean {
  return filterDemoEventsForSync([ev]).length === 0;
}

export function dedupeStarEvents(events: StarEvent[]): StarEvent[] {
  const out: StarEvent[] = [];
  const indexByKey = new Map<string, number>();
  for (const ev of events) {
    if (!ev || typeof ev.login !== "string" || typeof ev.repo !== "string") continue;
    if (!ev.login.trim() || !ev.repo.trim()) continue;
    const key = eventDedupeKey(ev.login, ev.repo);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, out.length);
      out.push(ev);
    } else {
      const cur = out[existingIndex];
      const curDemo = isDemoSnapshotEvent(cur);
      const evDemo = isDemoSnapshotEvent(ev);
      // A real row always wins over a demo-identical leftover, even when the
      // demo row has the later starredAt.
      if (curDemo !== evDemo) {
        if (curDemo) out[existingIndex] = ev;
      } else if ((ev.starredAt ?? "") > (cur.starredAt ?? "")) {
        out[existingIndex] = ev;
      }
    }
  }
  return out;
}

function collectSignalRepoKeys(
  state: AsterismState,
  anchor: Date,
): { consensus: Set<string>; gems: Set<string> } {
  const meLower = state.config.me.trim().toLowerCase();
  const mine = new Set<string>();
  const tmLogins = new Set(state.config.tastemakers.map((tm) => tm.login.toLowerCase()));
  const tmEvents: StarEvent[] = [];
  for (const ev of state.events) {
    if (meLower && ev.login.toLowerCase() === meLower) {
      mine.add(ev.repo);
    } else if (tmLogins.has(ev.login.toLowerCase())) {
      tmEvents.push(ev);
    }
  }
  const exclude = new Set<string>([...mine, ...Object.keys(state.decisions)]);
  const weights = Object.fromEntries(
    state.config.tastemakers.map((tm) => [tm.login, tm.weight]),
  );
  const sinceIso = daysAgoIso(90, anchor);
  const excludeCuratedLists = state.config.gems.excludeCuratedLists ?? true;
  const excludeImpractical = state.config.gems.excludeImpractical ?? true;

  const consensus = computeConsensus(tmEvents, {
    windowDays: 14,
    minTastemakers: 2,
    weights,
    excludeRepos: exclude,
    sinceIso,
    repos: state.repos,
    excludeCuratedLists,
  });
  const gems = computeGems(tmEvents, {
    minStars: state.config.gems.minStars,
    maxStars: state.config.gems.maxStars,
    weights,
    excludeRepos: exclude,
    sinceIso,
    excludePersonal: state.config.gems.excludePersonal,
    excludeCuratedLists,
    excludeImpractical,
    personalPatterns: state.config.gems.personalPatterns,
    excludeOwners: state.config.gems.excludeOwners,
    userOrgs: state.userOrgs,
    excludeOwnOrgs: state.config.gems.excludeOwnOrgs,
    repos: state.repos,
    now: anchor,
  });

  return {
    consensus: new Set(consensus.map((item) => item.repo)),
    gems: new Set(gems.map((item) => item.repo)),
  };
}

export function applySyncResult(
  state: AsterismState,
  result: {
    newEvents: StarEvent[];
    updatedRepos: Record<string, Repo>;
    userOrgs: Record<string, string[]>;
  },
  syncedAt: string = new Date().toISOString(),
  opts: DemoToLiveOptions = {},
): AsterismState {
  const base = transitionToLive(state, opts);
  const previousRepoKeysLower = new Set(
    Object.keys(base.repos).map((key) => key.toLowerCase()),
  );
  const updatedRepos = result.updatedRepos ?? {};
  const newRepoKeys = Object.keys(updatedRepos).filter(
    (key) => !previousRepoKeysLower.has(key.toLowerCase()),
  );

  const priorEventKeys = new Set(
    base.events.map((ev) => eventDedupeKey(ev.login, ev.repo)),
  );
  const acceptedNewKeys = new Set<string>();
  const acceptedNewEvents: StarEvent[] = [];
  for (const ev of result.newEvents ?? []) {
    if (!ev || typeof ev.login !== "string" || typeof ev.repo !== "string") continue;
    const key = eventDedupeKey(ev.login, ev.repo);
    if (priorEventKeys.has(key) || acceptedNewKeys.has(key)) continue;
    acceptedNewKeys.add(key);
    acceptedNewEvents.push(ev);
  }
  const newStars = acceptedNewKeys.size;

  const mergedEvents = dedupeStarEvents([...(base.events ?? []), ...(result.newEvents ?? [])]);
  const canonicalRepoKeys = buildCanonicalRepoKeys(base.repos, updatedRepos);
  const mergedRepos: Record<string, Repo> = { ...base.repos };
  for (const [key, repo] of Object.entries(updatedRepos)) {
    const canonicalKey = canonicalRepoKeys.get(key.trim().toLowerCase()) ?? key;
    const next = { ...repo, fullName: canonicalKey };
    // The list of stars tells that a repository is a fork, but never of which one.
    const stored = base.repos[canonicalKey];
    const parent = stored?.parentFullName;
    if (next.isFork && !next.parentFullName && parent) next.parentFullName = parent;
    // Nor does it tell about the security policy, so the last known answer stays.
    if (next.hasSecurityPolicy === undefined && stored?.hasSecurityPolicy !== undefined) {
      next.hasSecurityPolicy = stored.hasSecurityPolicy;
    }
    mergedRepos[canonicalKey] = next;
  }
  // Events must keep pointing at the same repo key the catalog uses, otherwise lookups
  // by repo name silently miss the metadata.
  const normalizedEvents = mergedEvents.map((ev) => {
    const canonicalKey = canonicalRepoKeys.get(ev.repo.trim().toLowerCase());
    return canonicalKey && canonicalKey !== ev.repo ? { ...ev, repo: canonicalKey } : ev;
  });
  // "New signals" are repos touched by a new star event in this sync, even if
  // their metadata was already in the catalog.
  const newSignalRepoSet = new Set<string>();
  for (const ev of acceptedNewEvents) {
    const repoName = ev.repo.trim();
    if (!repoName) continue;
    const canonicalKey = canonicalRepoKeys.get(repoName.toLowerCase()) ?? repoName;
    newSignalRepoSet.add(canonicalKey);
  }
  const newSignalRepos = Array.from(newSignalRepoSet);
  const nextCore: AsterismState = {
    ...base,
    config: {
      ...base.config,
      mode: "live",
      lastSyncedAt: syncedAt,
    },
    repos: mergedRepos,
    events: normalizedEvents,
    userOrgs: { ...base.userOrgs, ...(result.userOrgs ?? {}) },
  };

  const parsedAnchor = new Date(syncedAt);
  const anchor = Number.isNaN(parsedAnchor.getTime()) ? new Date() : parsedAnchor;
  const beforeSignals = collectSignalRepoKeys(base, anchor);
  const afterSignals = collectSignalRepoKeys(nextCore, anchor);
  let newConsensus = 0;
  for (const repo of afterSignals.consensus) {
    if (!beforeSignals.consensus.has(repo)) newConsensus++;
  }
  let newGems = 0;
  for (const repo of afterSignals.gems) {
    if (!beforeSignals.gems.has(repo)) newGems++;
  }

  const syncDiffSummary: SyncDiffSummary = {
    newStars,
    newSignals: newSignalRepos.length,
    newRepos: newRepoKeys.length,
    newConsensus,
    newGems,
  };

  return {
    ...nextCore,
    newRepoKeys,
    newSignalRepos,
    syncDiffSummary,
  };
}

export function applyFollowConfig(
  state: AsterismState,
  fc: LocalFollowConfig,
  opts: DemoToLiveOptions = {},
): AsterismState {
  const wasDemo = isDemoSeedState(state);
  const base = transitionToLive(state, opts);
  const defaultProf =
    (fc.defaultLlmProfile && fc.llmProfiles[fc.defaultLlmProfile]) ||
    Object.values(fc.llmProfiles)[0] ||
    null;
  // fc.language is ignored: the in-app language switcher is the only source.
  const lang = normalizeLocale(base.config.uiLanguage, "zh-TW");
  // base.config.tastemakers is already cleaned: pure demo entries are gone while
  // anything the user added during the demo phase is kept.
  const nextTastemakers =
    fc.tastemakers.length > 0
      ? wasDemo
        ? mergeTastemakers(fc.tastemakers, base.config.tastemakers)
        : fc.tastemakers
      : base.config.tastemakers;
  return clearNewSignalMarkers({
    ...base,
    config: {
      ...base.config,
      mode: "live",
      // The demo placeholder is only dropped when this state really is the
      // demo session; a live user whose own login equals the demo account
      // name keeps it.
      me: fc.me || resolveLiveLogin(state, state.config.me),
      language: lang,
      tastemakers: nextTastemakers,
      excludedTastemakers: pruneExcludedTastemakers(
        base.config.excludedTastemakers,
        nextTastemakers,
      ),
      excludedPeople: Object.keys(fc.excluded).length > 0 ? fc.excluded : base.config.excludedPeople,
      gems: fc.gems
        ? {
            ...base.config.gems,
            minStars: fc.gems.minStars ?? base.config.gems.minStars,
            maxStars: fc.gems.maxStars ?? base.config.gems.maxStars,
            excludeOwnOrgs: fc.gems.excludeOwnOrgs ?? base.config.gems.excludeOwnOrgs,
            excludePersonal: fc.gems.excludePersonal ?? base.config.gems.excludePersonal,
            excludeCuratedLists:
              fc.gems.excludeCuratedLists ?? base.config.gems.excludeCuratedLists ?? true,
            excludeImpractical:
              fc.gems.excludeImpractical ?? base.config.gems.excludeImpractical ?? true,
            excludeOwners: fc.gems.excludeOwners ?? base.config.gems.excludeOwners,
          }
        : base.config.gems,
      llm: defaultProf ? profileToLlmConfig(defaultProf) : base.config.llm,
    },
    summaries: base.summariesByLang?.[lang] ?? {},
    briefs: base.briefsByLang?.[lang] ?? {},
  });
}

function mergeTastemakers(
  existing: AsterismState["config"]["tastemakers"],
  additions: AsterismState["config"]["tastemakers"],
): AsterismState["config"]["tastemakers"] {
  const seen = new Set(existing.map((tm) => tm.login.trim().toLowerCase()));
  const out = [...existing];
  for (const tm of additions) {
    const key = tm.login.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(tm);
  }
  return out;
}

export function applyStarterPackState(
  state: AsterismState,
  pack: StarterPack,
  locale?: string,
): AsterismState {
  const wasDemo = isDemoSeedState(state);
  const base = activationBase(state);
  // Demo snapshot tastemakers/exclusions are throwaway data and must not block the pack.
  const plan = planStarterPack(
    wasDemo ? { ...state, config: { ...state.config, mode: "demo" } } : state,
    pack,
    normalizeLocale(locale ?? state.config.uiLanguage, "zh-TW"),
  );
  const existingTastemakers = base.config.tastemakers;
  // mergeTastemakers keeps the existing entry, so a manually tuned weight is
  // never overwritten by the pack default.
  const nextTastemakers = mergeTastemakers(existingTastemakers, plan.added);
  const addedLower = new Set(plan.added.map((tm) => tm.login.toLowerCase()));
  return clearNewSignalMarkers({
    ...base,
    config: {
      ...base.config,
      mode: "live",
      // Same rule as applyFollowConfig: the demo placeholder is dropped only
      // when the state is the demo session, never for a live user's own login.
      me: resolveLiveLogin(state, base.config.me),
      tastemakers: nextTastemakers,
      excludedTastemakers: pruneExcludedTastemakers(
        base.config.excludedTastemakers,
        nextTastemakers,
      ),
      // Excluded people stay excluded: a pack never re-imports them.
      excludedPeople: { ...base.config.excludedPeople },
    },
    suggestions: base.suggestions.filter((s) => !addedLower.has(s.login.toLowerCase())),
  });
}

export function applyFollowingImportState(
  state: AsterismState,
  username: string,
  logins: string[],
  opts: DemoToLiveOptions & { limit?: number } = {},
): AsterismState {
  const wasDemo = isDemoSeedState(state);
  const base = activationBase(state, opts);
  const limit = Math.max(1, Math.min(50, opts.limit ?? 50));
  const seen = new Set<string>();
  const cleanedLogins: string[] = [];
  for (const rawLogin of logins ?? []) {
    const login = normalizeTastemakerLogin(String(rawLogin ?? ""));
    if (!isValidGithubLogin(login)) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanedLogins.push(login);
    if (cleanedLogins.length >= limit) break;
  }
  // Plan so demo snapshot data never blocks the import, and so
  // already-tracked/excluded people are skipped.
  const plan = planFollowingImport(
    wasDemo ? { ...state, config: { ...state.config, mode: "demo" } } : state,
    cleanedLogins,
  );
  const existingTastemakers = base.config.tastemakers;
  // mergeTastemakers keeps existing entries, so manual weights survive.
  const nextTastemakers = mergeTastemakers(existingTastemakers, plan.added);
  const addedLower = new Set(plan.added.map((tm) => tm.login.toLowerCase()));
  const cleanUsername = normalizeTastemakerLogin(username);
  return clearNewSignalMarkers({
    ...base,
    config: {
      ...base.config,
      mode: "live",
      me: cleanUsername || base.config.me,
      tastemakers: nextTastemakers,
      excludedTastemakers: pruneExcludedTastemakers(
        base.config.excludedTastemakers,
        nextTastemakers,
      ),
      // People the user excluded stay excluded and are not re-imported.
      excludedPeople: { ...base.config.excludedPeople },
    },
    suggestions: base.suggestions.filter((s) => !addedLower.has(s.login.toLowerCase())),
  });
}

export function applyLocalLlmProfile(state: AsterismState, profile: LocalLlmProfile): AsterismState {
  return {
    ...state,
    config: {
      ...state.config,
      llm: profileToLlmConfig(profile),
    },
  };
}

export function togglePreference(state: AsterismState, id: string): AsterismState {
  return {
    ...state,
    tasteMemory: {
      ...state.tasteMemory,
      preferences: state.tasteMemory.preferences.map((p) =>
        p.id === id ? { ...p, enabled: !p.enabled } : p,
      ),
    },
  };
}

export function addPreference(
  state: AsterismState,
  pref: Omit<TastePreference, "id" | "origin" | "enabled">,
  id: string,
  updatedAt: string = new Date().toISOString(),
): AsterismState {
  return {
    ...state,
    tasteMemory: {
      ...state.tasteMemory,
      source: "manual",
      updatedAt,
      preferences: [
        { ...pref, id, origin: "manual", enabled: true },
        ...state.tasteMemory.preferences,
      ],
    },
  };
}

export function removePreference(state: AsterismState, id: string): AsterismState {
  return {
    ...state,
    tasteMemory: {
      ...state.tasteMemory,
      preferences: state.tasteMemory.preferences.filter((p) => p.id !== id),
    },
  };
}

export function normalizeTastemakerLogin(rawLogin: string): string {
  return rawLogin
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/^@/, "")
    .replace(/\/.*$/, "");
}

export function isValidGithubLogin(login: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login);
}

export type AddTastemakerResult =
  | { status: "invalid" }
  | { status: "exists"; state: AsterismState; login: string }
  | { status: "added"; state: AsterismState; login: string };

export function addTastemakerState(
  state: AsterismState,
  rawLogin: string,
  note = "",
  weight = 1.0,
): AddTastemakerResult {
  const login = normalizeTastemakerLogin(rawLogin);
  if (!isValidGithubLogin(login)) {
    return { status: "invalid" };
  }
  if (state.config.tastemakers.some((tm) => tm.login.toLowerCase() === login.toLowerCase())) {
    return { status: "exists", state, login };
  }
  const nextExcluded = { ...state.config.excludedPeople };
  for (const k of Object.keys(nextExcluded)) {
    if (k.toLowerCase() === login.toLowerCase()) delete nextExcluded[k];
  }
  return {
    status: "added",
    login,
    state: {
      ...state,
      config: {
        ...state.config,
        tastemakers: [...state.config.tastemakers, { login, note: note.trim(), weight }],
        excludedPeople: nextExcluded,
        excludedTastemakers: (state.config.excludedTastemakers ?? []).filter(
          (k) => k.toLowerCase() !== login.toLowerCase(),
        ),
      },
      suggestions: state.suggestions.filter((s) => s.login.toLowerCase() !== login.toLowerCase()),
    },
  };
}

/** Drops removal exemptions for accounts that are (again) being tracked. */
function pruneExcludedTastemakers(
  excluded: string[] | undefined,
  tastemakers: AsterismState["config"]["tastemakers"],
): string[] {
  const tracked = new Set(tastemakers.map((tm) => tm.login.trim().toLowerCase()));
  return (excluded ?? []).filter((login) => !tracked.has(login.toLowerCase()));
}

export function removeTastemakerState(
  state: AsterismState,
  login: string,
  now: string = new Date().toISOString(),
): AsterismState {
  const key = login.trim().toLowerCase();
  const removed = state.config.tastemakers.filter((tm) => tm.login.toLowerCase() === key);
  // Removing a shipped sample account in the demo session says nothing about the
  // user's real GitHub following, so it must not leave an exemption behind.
  const demoSample =
    isDemoSession(state) &&
    removed.every((tm) =>
      getDemoFingerprint().tastemakerKeys.has(demoTastemakerKey(tm.login, tm.note, tm.weight)),
    );
  const excluded = state.config.excludedTastemakers ?? [];
  const base =
    removed.length > 0 && !demoSample ? recordRemovedTastemaker(state, key, now) : state;
  return {
    ...base,
    config: {
      ...state.config,
      tastemakers: state.config.tastemakers.filter((tm) => tm.login.toLowerCase() !== key),
      excludedTastemakers:
        !key || demoSample || excluded.includes(key) ? excluded : [...excluded, key],
    },
  };
}

/** Cap for the automatic GitHub following import (one API page). */
export const MAX_AUTO_FOLLOWING_IMPORT = 100;

/**
 * Merges the user's GitHub following into the tracked list. Skips the user, bots,
 * tracked accounts, removed accounts and dismissed people. Call it on a state
 * that no longer carries demo rows.
 */
export function applyAutoFollowingImport(
  state: AsterismState,
  me: string,
  logins: string[],
): AsterismState {
  const skip = new Set(
    [
      me,
      state.config.me,
      ...state.config.tastemakers.map((tm) => tm.login),
      ...(state.config.excludedTastemakers ?? []),
      ...Object.keys(state.config.excludedPeople),
    ].map((login) => login.trim().toLowerCase()),
  );
  const added: AsterismState["config"]["tastemakers"] = [];
  for (const raw of logins.slice(0, MAX_AUTO_FOLLOWING_IMPORT)) {
    const login = normalizeTastemakerLogin(raw);
    const key = login.toLowerCase();
    if (!isValidGithubLogin(login) || isBotAccount(login) || skip.has(key)) continue;
    skip.add(key);
    added.push({ login, note: "GitHub following", weight: 1.0 });
  }
  if (added.length === 0) return state;
  const addedKeys = new Set(added.map((tm) => tm.login.toLowerCase()));
  return {
    ...state,
    config: { ...state.config, tastemakers: [...state.config.tastemakers, ...added] },
    suggestions: state.suggestions.filter((s) => !addedKeys.has(s.login.toLowerCase())),
  };
}

export function updateTastemakerWeightState(
  state: AsterismState,
  login: string,
  weight: number,
): AsterismState {
  return {
    ...state,
    config: {
      ...state.config,
      tastemakers: state.config.tastemakers.map((tm) =>
        tm.login === login ? { ...tm, weight } : tm,
      ),
    },
  };
}

export function dismissSuggestionState(
  state: AsterismState,
  login: string,
  reason = "Dismissed",
): AsterismState {
  return {
    ...state,
    config: {
      ...state.config,
      excludedPeople: { ...state.config.excludedPeople, [login]: reason },
    },
    suggestions: state.suggestions.filter((s) => s.login.toLowerCase() !== login.toLowerCase()),
  };
}

export function restoreExcludedPersonState(state: AsterismState, login: string): AsterismState {
  const next = { ...state.config.excludedPeople };
  delete next[login];
  return { ...state, config: { ...state.config, excludedPeople: next } };
}

export interface LegacyFollowConfigJson {
  me?: unknown;
  language?: unknown;
  tastemakers: Array<{ login?: unknown; note?: unknown; weight?: unknown }>;
  excluded?: Record<string, string>;
  llm?: {
    profiles?: Record<string, Record<string, unknown>>;
    default?: string;
    base_url?: unknown;
    protocol?: unknown;
    model?: unknown;
    api_key_env?: unknown;
    max_tokens?: unknown;
    token_param?: unknown;
    extra?: unknown;
  };
}

export function applyLegacyFollowImport(
  prev: AsterismState,
  parsed: LegacyFollowConfigJson,
): AsterismState {
  let nextLlm: LlmConfig = prev.config.llm;
  if (parsed.llm && typeof parsed.llm === "object") {
    const rawProf: Record<string, unknown> | undefined =
      parsed.llm.profiles && typeof parsed.llm.profiles === "object"
        ? parsed.llm.profiles[parsed.llm.default ?? ""] ?? Object.values(parsed.llm.profiles)[0]
        : (parsed.llm as Record<string, unknown>);
    if (
      rawProf &&
      typeof rawProf === "object" &&
      typeof rawProf.base_url === "string" &&
      isHttpUrl(rawProf.base_url.trim())
    ) {
      const baseUrl = rawProf.base_url.trim();
      const protocol = resolveLlmProtocol({
        providerPreset: "custom",
        protocol: rawProf.protocol as LlmConfig["protocol"],
        baseUrl,
      });
      const matchedPreset = LLM_PROVIDER_PRESETS.find(
        (p) => p.baseUrl && baseUrl.toLowerCase().includes(new URL(p.baseUrl).hostname),
      );
      nextLlm = {
        providerPreset: matchedPreset?.id ?? "custom",
        protocol,
        baseUrl,
        model: String(rawProf.model ?? prev.config.llm.model),
        apiKeyEnv:
          typeof rawProf.api_key_env === "string"
            ? rawProf.api_key_env
            : prev.config.llm.apiKeyEnv,
        maxTokens: Number(rawProf.max_tokens) || DEFAULT_LLM_MAX_TOKENS,
        tokenParam:
          rawProf.token_param === "max_completion_tokens" ? "max_completion_tokens" : "max_tokens",
        extraJson: rawProf.extra ? JSON.stringify(rawProf.extra) : "",
      };
    }
  }

  const rawTastemakers = Array.isArray(parsed.tastemakers) ? parsed.tastemakers : [];
  const tastemakers = rawTastemakers
    .map((tm) => {
      if (!tm || typeof tm.login !== "string") return null;
      const login = normalizeTastemakerLogin(tm.login);
      if (!isValidGithubLogin(login)) return null;
      const weightNum = Number(tm.weight ?? 1.0);
      return {
        login,
        note: String(tm.note ?? ""),
        weight: Number.isFinite(weightNum) && weightNum > 0 ? weightNum : 1.0,
      };
    })
    .filter((tm): tm is NonNullable<typeof tm> => Boolean(tm));

  const excludedPeople: Record<string, string> = {};
  if (parsed.excluded && typeof parsed.excluded === "object" && !Array.isArray(parsed.excluded)) {
    for (const [login, reason] of Object.entries(parsed.excluded)) {
      if (typeof reason === "string") excludedPeople[login] = reason;
    }
  }

  const base = transitionToLive(prev);
  // parsed.language is ignored: the in-app language switcher is the only source.
  const lang = normalizeLocale(base.config.uiLanguage, "zh-TW");
  return clearNewSignalMarkers({
    ...base,
    config: {
      ...base.config,
      mode: "live",
      // A legacy follow.json without "me" must not leave the demo login
      // behind: the demo placeholder is dropped, a live user's own login
      // is kept. An explicitly imported "me" is user data and kept as is.
      me:
        typeof parsed.me === "string"
          ? parsed.me
          : resolveLiveLogin(prev, prev.config.me),
      language: lang,
      tastemakers,
      excludedTastemakers: pruneExcludedTastemakers(
        base.config.excludedTastemakers,
        tastemakers,
      ),
      excludedPeople:
        parsed.excluded && typeof parsed.excluded === "object" && !Array.isArray(parsed.excluded)
          ? excludedPeople
          : prev.config.excludedPeople,
      llm: nextLlm,
    },
    summaries: prev.summariesByLang?.[lang] ?? {},
    briefs: prev.briefsByLang?.[lang] ?? {},
  });
}

export type ImportedJsonClassification =
  | { kind: "backup"; state: AsterismState }
  | { kind: "legacy"; parsed: LegacyFollowConfigJson }
  | { kind: "invalid"; error: string };

function jsonByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

export function classifyImportedJson(rawText: string): ImportedJsonClassification {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { kind: "invalid", error: "匯入內容為空" };
  }
  if (jsonByteLength(rawText) > MAX_IMPORT_BYTES) {
    return { kind: "invalid", error: "匯入檔案超過 64 MB 上限" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { kind: "invalid", error: `JSON 語法錯誤：${message}` };
  }
  if (!isPlainRecord(parsed)) {
    return { kind: "invalid", error: "匯入資料最外層必須是 JSON 物件" };
  }
  if (parsed.version === 2) {
    const validated = validateAndNormalizeImportedState(parsed);
    if (!validated.ok) {
      return { kind: "invalid", error: validated.error };
    }
    return { kind: "backup", state: validated.state };
  }
  if (Array.isArray(parsed.tastemakers)) {
    return { kind: "legacy", parsed: parsed as unknown as LegacyFollowConfigJson };
  }
  return { kind: "invalid", error: "無法辨識的 JSON 格式，請提供 Asterism 備份或 follow.json。" };
}
