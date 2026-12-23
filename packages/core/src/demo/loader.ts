import type { AsterismState, Repo } from "../types.ts";

export interface DemoTrendingSeed {
  repos: Record<string, Repo>;
  summariesZhTw: Record<string, string>;
  summariesEn: Record<string, string>;
  trending: { repoNames: string[]; updatedAt: string };
}

/**
 * Lazily loads the built-in demo snapshot module. The snapshot JSON and curated
 * demo copy stay in their own async chunk and are only fetched when demo mode
 * is actually entered (or a persisted demo state needs its trending seed).
 */
export async function loadDemoState(): Promise<AsterismState> {
  const mod = await import("./snapshot.ts");
  return mod.createDemoState();
}

/** Lazily loads the demo trending seed used to self-heal old demo states. */
export async function loadDemoTrendingSeed(): Promise<DemoTrendingSeed> {
  const mod = await import("./snapshot.ts");
  return mod.getDemoTrendingSeed();
}
