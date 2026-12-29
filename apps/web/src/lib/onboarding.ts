/**
 * Progress of the five-step checklist, saved in this browser. Kept apart from the card, so the app
 * can record a step without loading the card and its copy.
 */
import { notePreferenceWrite } from "./preferenceWrites";

export type OnboardingStepId =
  | "connect_github"
  | "follow_curators"
  | "try_zen_triage"
  | "try_command_search"
  | "create_passport_or_backup";

/** The five steps, in the order a new user should walk them. */
export const ONBOARDING_STEP_IDS: readonly OnboardingStepId[] = [
  "connect_github",
  "follow_curators",
  "try_zen_triage",
  "try_command_search",
  "create_passport_or_backup",
];

export const ONBOARDING_TOTAL_STEPS = ONBOARDING_STEP_IDS.length;

export const ONBOARDING_STORAGE_KEY = "asterism:onboarding-checklist";

export interface OnboardingProgressState {
  dismissed: boolean;
  collapsed: boolean;
  completedSteps: Record<OnboardingStepId, boolean>;
}

function defaultStorage(): Storage | null {
  try {
    const candidate = (globalThis as { localStorage?: Storage }).localStorage;
    return candidate ?? null;
  } catch {
    // Touching localStorage can throw SecurityError in hardened contexts.
    return null;
  }
}

export function createDefaultOnboardingState(): OnboardingProgressState {
  return {
    dismissed: false,
    collapsed: false,
    completedSteps: {
      connect_github: false,
      follow_curators: false,
      try_zen_triage: false,
      try_command_search: false,
      create_passport_or_backup: false,
    },
  };
}

/**
 * Keeps only the five known step ids with boolean values. Unknown keys
 * (including `__proto__`) are dropped, so a hostile or corrupted payload can
 * never reach the object prototype.
 */
function sanitizeCompletedSteps(input: unknown): Record<OnboardingStepId, boolean> {
  const safe = createDefaultOnboardingState().completedSteps;
  if (!input || typeof input !== "object" || Array.isArray(input)) return safe;
  const source = input as Record<string, unknown>;
  for (const id of ONBOARDING_STEP_IDS) {
    const value = source[id];
    if (typeof value === "boolean") safe[id] = value;
  }
  return safe;
}

function sanitizeState(state: OnboardingProgressState): OnboardingProgressState {
  return {
    dismissed: state?.dismissed === true,
    collapsed: state?.collapsed === true,
    completedSteps: sanitizeCompletedSteps(state?.completedSteps),
  };
}

/**
 * Reads the persisted checklist. Any failure — no storage, a throwing
 * storage, broken JSON, a payload of the wrong shape — safely falls back to a
 * fresh, empty checklist.
 */
export function readOnboardingState(
  storage?: Pick<Storage, "getItem"> | null,
): OnboardingProgressState {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return createDefaultOnboardingState();

  let raw: string | null = null;
  try {
    raw = target.getItem(ONBOARDING_STORAGE_KEY);
  } catch {
    return createDefaultOnboardingState();
  }
  if (typeof raw !== "string" || raw.length === 0) {
    return createDefaultOnboardingState();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createDefaultOnboardingState();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return createDefaultOnboardingState();
  }

  const record = parsed as Record<string, unknown>;
  return {
    dismissed: record.dismissed === true,
    collapsed: record.collapsed === true,
    completedSteps: sanitizeCompletedSteps(record.completedSteps),
  };
}

const forSync = ({ collapsed, dismissed }: OnboardingProgressState) => ({
  "checklist.collapsed": collapsed, "checklist.dismissed": dismissed,
});
const readForSync = (storage?: Pick<Storage, "getItem">) => forSync(readOnboardingState(storage));

/**
 * Persists the checklist. Storage failures (quota, private mode, a throwing
 * stub) are swallowed so the interface never breaks.
 */
export function writeOnboardingState(
  state: OnboardingProgressState,
  storage?: Pick<Storage, "setItem"> | null,
  /** What the page had before this change. */
  previous?: OnboardingProgressState,
): void {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return;
  const note = (kept: boolean) => notePreferenceWrite(kept, forSync(state), readForSync, previous && forSync(previous));
  try {
    target.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(sanitizeState(state)));
    note(true);
  } catch {
    note(false);
    // Persistence is best-effort; the UI keeps working without it.
  }
}

/* -------------------------------------------------------------------------- */
/* Live store                                                                 */
/* -------------------------------------------------------------------------- */

/** Null until something was saved: only then do the defaults of the host apply. */
let current: OnboardingProgressState | null = null;
let currentRaw: string | null | undefined;
const listeners = new Set<() => void>();

function readRaw(): string | null {
  try {
    return defaultStorage()?.getItem(ONBOARDING_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** The saved checklist, or null for somebody who has not used it yet. Stable between changes. */
export function getOnboardingSnapshot(): OnboardingProgressState | null {
  const raw = readRaw();
  if (raw !== currentRaw) {
    currentRaw = raw;
    current = raw === null ? null : readOnboardingState();
  }
  return current;
}

/** Applies a change on top of a folded, empty checklist and saves it. */
export function updateOnboarding(
  change: (state: OnboardingProgressState) => OnboardingProgressState,
): void {
  const previous = getOnboardingSnapshot() ?? { ...createDefaultOnboardingState(), collapsed: true };
  const next = change(previous);
  writeOnboardingState(next, undefined, previous);
  // Read back, so that a blocked or full storage still keeps the change for this session.
  currentRaw = readRaw();
  current = next;
  for (const listener of listeners) listener();
}

/** Records a step the reader has just done. */
export function completeOnboardingStep(step: OnboardingStepId): void {
  if (getOnboardingSnapshot()?.completedSteps[step]) return;
  updateOnboarding((state) => ({
    ...state,
    completedSteps: { ...state.completedSteps, [step]: true },
  }));
}

export function subscribeOnboarding(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    // A null key means that the whole storage was cleared.
    if (event.key === null || event.key === ONBOARDING_STORAGE_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
