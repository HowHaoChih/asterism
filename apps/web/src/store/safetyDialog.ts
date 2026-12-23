/**
 * a tiny global channel for destructive-action confirmations.
 *
 * The confirmation has to be reachable from places that must not import the
 * store (the cold-start card talks to the store through a bridge), so the
 * request lives in a module-level channel instead of React state.
 */

/** Copy and labels of a confirmation request. */
export interface SafetyConfirmSpec {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  /** Extra lines (e.g. the exact counts of data that will be removed). */
  details?: string[];
  /** "danger" renders the confirm button in the destructive style. */
  tone?: "default" | "danger";
}

interface PendingConfirm {
  spec: SafetyConfirmSpec;
  resolve: (confirmed: boolean) => void;
}

let pending: PendingConfirm | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** The confirmation currently waiting for an answer (null when none is open). */
export function getPendingSafetyConfirm(): PendingConfirm | null {
  return pending;
}

/** Subscribes to open/close events; returns an unsubscribe function. */
export function subscribeSafetyConfirm(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Asks the user to confirm a destructive action.
 *
 * Resolves true when the user confirmed and false when they cancelled.
 */
export function requestSafetyConfirm(spec: SafetyConfirmSpec): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    // A superseded prompt can no longer be confirmed: settle it as cancelled so
    // a waiting caller never hangs or applies a stale destructive action.
    const previous = pending;
    pending = { spec, resolve };
    notify();
    previous?.resolve(false);
  });
}

/** Answers the open confirmation (if any). */
export function resolveSafetyConfirm(confirmed: boolean): void {
  const current = pending;
  pending = null;
  notify();
  current?.resolve(confirmed);
}
