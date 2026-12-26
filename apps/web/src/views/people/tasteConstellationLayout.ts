import type { DistributionEntry, StarEvent, Repo, Tastemaker } from "@asterism/core";

export const TASTE_MAP_WIDTH = 720;
export const TASTE_MAP_HEIGHT = 420;
export const TASTE_MAP_LIMIT = 28;

export interface TasteMapNode {
  id: string;
  kind: "language" | "topic" | "curator";
  label: string;
  count: number;
  ratio: number;
  heat: number;
  x: number;
  y: number;
  radius: number;
  related: string[];
}

export interface TasteMapEdge {
  id: string;
  source: string;
  target: string;
  strength: number;
}

export interface TasteMapData {
  nodes: TasteMapNode[];
  edges: TasteMapEdge[];
  total: number;
}

export interface TasteMapInput {
  languages: readonly DistributionEntry[];
  topics: readonly DistributionEntry[];
  tastemakers: readonly Tastemaker[];
  events: readonly StarEvent[];
  repos: Record<string, Repo>;
  now?: number;
}

const key = (value: string) => value.trim().toLowerCase();
const hash = (value: string) => {
  let result = 2166136261;
  for (let i = 0; i < value.length; i++) result = Math.imul(result ^ value.charCodeAt(i), 16777619);
  return result >>> 0;
};

/** A stable, bounded graph derived only from the current taste profile and signal snapshot. */
export function buildTasteConstellation(input: TasteMapInput): TasteMapData {
  const now = input.now ?? Date.now();
  const cutoff = now - 30 * 24 * 60 * 60 * 1000;
  const recentByTopic = new Map<string, number>();
  const reposByTopic = new Map<string, Set<string>>();
  for (const event of input.events) {
    const at = Date.parse(event.starredAt);
    if (!Number.isFinite(at) || at < cutoff || at > now) continue;
    const repo = input.repos[event.repo] ?? Object.entries(input.repos).find(([name]) => key(name) === key(event.repo))?.[1];
    if (!repo) continue;
    for (const topic of repo.topics) {
      const id = key(topic);
      recentByTopic.set(id, (recentByTopic.get(id) ?? 0) + 1);
      const related = reposByTopic.get(id) ?? new Set<string>();
      related.add(repo.fullName || event.repo);
      reposByTopic.set(id, related);
    }
  }

  const topicMax = Math.max(1, ...input.topics.map((item) => item.count));
  const languageMax = Math.max(1, ...input.languages.map((item) => item.count));
  const curatorCounts = new Map<string, number>();
  for (const event of input.events) {
    const id = key(event.login);
    curatorCounts.set(id, (curatorCounts.get(id) ?? 0) + 1);
  }
  const curatorMax = Math.max(1, ...input.tastemakers.map((person) => curatorCounts.get(key(person.login)) ?? 0));
  const curatorWeightMax = Math.max(1, ...input.tastemakers.map((person) => Number.isFinite(person.weight) ? Math.max(0, person.weight) : 0));
  const candidates: Omit<TasteMapNode, "x" | "y" | "radius">[] = [
    ...input.languages.map((item) => ({
      id: `language:${key(item.label)}`, kind: "language" as const, label: item.label,
      count: item.count, ratio: item.ratio, heat: 0, related: [],
    })),
    ...input.topics.map((item) => {
      const recent = recentByTopic.get(key(item.label)) ?? 0;
      const related = [...(reposByTopic.get(key(item.label)) ?? [])].sort().slice(0, 3);
      return {
        id: `topic:${key(item.label)}`, kind: "topic" as const, label: item.label,
        count: item.count, ratio: item.ratio,
        heat: Math.min(1, recent / Math.max(1, item.count)), related,
      };
    }),
    ...input.tastemakers.map((person) => {
      const count = curatorCounts.get(key(person.login)) ?? 0;
      const ratio = Math.max(0, Number.isFinite(person.weight) ? person.weight : 0) / curatorWeightMax;
      return {
        id: `curator:${key(person.login)}`, kind: "curator" as const, label: `@${person.login}`,
        count, ratio, heat: Math.min(1, count / curatorMax), related: [],
      };
    }),
  ].sort((a, b) => b.ratio - a.ratio || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label))
    .slice(0, TASTE_MAP_LIMIT);

  const nodes: TasteMapNode[] = candidates.map((item, index) => {
    const seed = hash(item.id);
    const angle = (seed / 0x100000000) * Math.PI * 2 - Math.PI / 2;
    const unit = candidates.length <= 1 ? 0.45 : index / (candidates.length - 1);
    const radius = 86 + unit * 112;
    const strength = item.kind === "language" ? item.count / languageMax
      : item.kind === "topic" ? item.count / topicMax
        : item.count / curatorMax;
    return {
      ...item,
      x: Math.round((TASTE_MAP_WIDTH / 2 + Math.cos(angle) * radius) * 100) / 100,
      y: Math.round((TASTE_MAP_HEIGHT / 2 + Math.sin(angle) * radius * 0.72) * 100) / 100,
      radius: Math.round((5 + Math.sqrt(Math.max(0, strength)) * 8 + item.heat * 2) * 100) / 100,
    };
  });

  const edges: TasteMapEdge[] = [];
  const orderedKinds = ["language", "topic", "curator"] as const;
  for (const kind of orderedKinds) {
    const group = nodes.filter((node) => node.kind === kind);
    for (let i = 1; i < group.length; i++) {
      const source = group[i - 1];
      const target = group[i];
      edges.push({ id: `${source.id}~${target.id}`, source: source.id, target: target.id, strength: Math.max(0.2, Math.min(1, (source.ratio + target.ratio) / 2)) });
    }
  }
  return { nodes, edges, total: nodes.length };
}
