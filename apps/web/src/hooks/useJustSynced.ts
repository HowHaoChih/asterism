import { useState } from "react";
import type { StarSyncStatus } from "../store/githubStarSync";

/**
 * True once a pending GitHub star is confirmed while this component shows the repository.
 * "synced" is stored, so an icon that is merely mounted with it must stay still.
 */
export function useJustSynced(repo: string, status: StarSyncStatus | undefined): boolean {
  const [seen, setSeen] = useState({ repo, status, justSynced: false });
  if (seen.repo === repo && seen.status === status) return seen.justSynced;
  const justSynced = seen.repo === repo && seen.status === "pending" && status === "synced";
  setSeen({ repo, status, justSynced });
  return justSynced;
}
