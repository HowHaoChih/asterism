/**
 * Cold-start bridge.
 *
 * The cold-start UI lives in the People view and in the Settings GitHub
 * section, while the mutable application state lives in the `useAsterism`
 * hook that `App.tsx` mounts. Since `App.tsx` is owned by another wave, the
 * store registers a handler here and the views call it directly instead of
 * prop-drilling through `App.tsx`.
 */

export interface ColdStartFollowingPreview {
  username: string;
  /** Tastemakers that will actually be added. */
  willAdd: number;
  /** Logins skipped because they are already tracked or explicitly excluded. */
  skipped: number;
  /** Total number of following entries GitHub returned. */
  total: number;
  truncated: boolean;
  /** The logins that will be added, for a compact preview list. */
  logins: string[];
}

export interface ColdStartFollowingOutcome {
  ok: boolean;
  /** Number of tastemakers added by this import. */
  added?: number;
  /** Number of logins skipped (already tracked or excluded). */
  skipped?: number;
  error?: string;
}

export interface ColdStartBridge {
  /** Applies a Starter Pack; returns false when the pack is unknown. */
  applyStarterPack(packId: string, opts?: { syncToGithub?: boolean }): boolean;
  /** Fetches the GitHub following list without mutating any state. */
  previewFollowing(username: string): Promise<ColdStartFollowingPreview>;
  /** Applies the previously previewed following list. */
  commitFollowing(): Promise<ColdStartFollowingOutcome>;
  /** Drops the pending preview so a stale list can never be imported. */
  cancelFollowing(): void;
}

let bridge: ColdStartBridge | null = null;

/** Registers the live bridge implementation (called by the store hook). */
export function setColdStartBridge(next: ColdStartBridge | null): void {
  bridge = next;
}

export function getColdStartBridge(): ColdStartBridge | null {
  return bridge;
}

