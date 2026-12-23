import type { Decision, StarEvent } from "@asterism/core";

/**
 * Repo -> ISO time of my latest signal on it (my own star, or a keep), used by the
 * core dual-timescale taste decay. Returns undefined when nothing is dated, so
 * callers keep flat weights instead of treating every repo as undated.
 */
export function collectSignalTimestamps(
  events: readonly StarEvent[],
  me: string,
  decisions: Record<string, Decision>,
): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  const record = (repo: string, at: string | undefined) => {
    if (at && (!out[repo] || at > out[repo])) out[repo] = at;
  };
  const meLower = me.toLowerCase();
  if (meLower) {
    for (const event of events) {
      if (event.login.toLowerCase() === meLower) record(event.repo, event.starredAt);
    }
  }
  for (const [repo, decision] of Object.entries(decisions)) {
    if (decision.decision === "keep") record(repo, decision.decidedAt);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
