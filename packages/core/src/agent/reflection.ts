import { getLocaleOption } from "../i18n.ts";
import { cleanLlmText, type LlmClient } from "../llm.ts";
import {
  extractRepoFeatures,
  isCuratedListRepo,
  timestampWeight,
} from "../signals.ts";
import type { Decision, Repo, TasteMemory, TastePreference } from "../types.ts";
import { editorialVoice } from "./editorial.ts";
import { parseLlmJson } from "./llmJson.ts";
import { REFLECTION_COPY, resolveAgentLocale } from "./messages.ts";

/** Minimum number of explicit skip decisions required before an avoid rule is derived. */
export const MIN_SKIP_DECISIONS = 2;
/** Minimum share of keep/skip decisions that must be skips before an avoid rule is derived. */
export const MIN_SKIP_RATE = 0.5;
/** Minimum number of skipped repos sharing a topic before that topic becomes an avoid rule. */
export const MIN_SKIP_TOPIC_COUNT = 2;

/**
 * Taste Reflection Agent.
 *
 * Distills the user's starred repos + explicit keep/skip decisions (and optional reasons)
 * into transparent, user-editable TasteMemory preferences that steer future recommendations.
 *
 * Topics and languages are ranked by dual-timescale recency: keeps use
 * `decidedAt`, stars use `signalTimestamps`, undated entries weigh 0.6.
 */
export function buildHeuristicTasteMemory(opts: {
  myRepoNames: string[];
  repos: Record<string, Repo>;
  decisions: Record<string, Decision>;
  existing?: TasteMemory;
  language?: string;
  excludeCuratedLists?: boolean;
  /** Repo -> ISO time it was starred. */
  signalTimestamps?: Record<string, string>;
  now?: Date;
}): TasteMemory {
  const locale = resolveAgentLocale(opts.language);
  const copy = REFLECTION_COPY[locale];
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;

  const kept = Object.values(opts.decisions)
    .filter((d) => d.decision === "keep")
    .map((d) => d.repo);
  const skipped = Object.values(opts.decisions).filter((d) => d.decision === "skip");

  const combined = Array.from(new Set([...opts.myRepoNames, ...kept]));
  const signalRepos = excludeCuratedLists
    ? combined.filter((name) => !isCuratedListRepo(name, opts.repos[name]))
    : combined;
  const now = opts.now ?? new Date();
  const keptSet = new Set(kept);
  const topicWeights = new Map<string, number>();
  const languageWeights = new Map<string, number>();
  for (const name of signalRepos) {
    const repo = opts.repos[name];
    if (!repo) continue;
    const starredAt = opts.signalTimestamps?.[name];
    let weight = timestampWeight(starredAt, now);
    if (keptSet.has(name)) {
      // Same 1.25 keep emphasis as the interest profile; an undated star never outweighs it.
      const keptWeight = 1.25 * timestampWeight(opts.decisions[name]?.decidedAt, now);
      weight = starredAt ? Math.max(weight, keptWeight) : keptWeight;
    }
    if (repo.language) {
      languageWeights.set(repo.language, (languageWeights.get(repo.language) ?? 0) + weight);
    }
    for (const topic of extractRepoFeatures(name, repo, excludeCuratedLists).topics) {
      topicWeights.set(topic, (topicWeights.get(topic) ?? 0) + weight);
    }
  }
  const byWeight = (weights: Map<string, number>): string[] =>
    Array.from(weights.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([label]) => label);

  const manualPrefs = (opts.existing?.preferences ?? []).filter((p) => p.origin === "manual");
  const autoPrefs: TastePreference[] = [];

  const NOISE_TOPICS = new Set([
    "awesome",
    "awesome-list",
    "awesome-lists",
    "hacktoberfest",
    "list",
    "lists",
    "resources",
    "curated-list",
    "collection",
  ]);
  const meaningfulTopics = byWeight(topicWeights).filter((t) => !NOISE_TOPICS.has(t));

  // Language-based ("auto-lang") preferences are intentionally not generated:
  // they over-constrain recommendations. Topics carry the same signal with less noise.
  for (const topic of meaningfulTopics.slice(0, 2)) {
    autoPrefs.push({
      id: `auto-topic-${topic}`,
      label: copy.topicLabel(topic),
      kind: "prefer",
      keywords: [topic],
      enabled: true,
      origin: "agent",
    });
  }

  const totalDecisions = kept.length + skipped.length;
  const skipRate = totalDecisions > 0 ? skipped.length / totalDecisions : 0;
  if (skipped.length >= MIN_SKIP_DECISIONS && skipRate >= MIN_SKIP_RATE) {
    const skipTopics = new Map<string, number>();
    for (const s of skipped) {
      const r = opts.repos[s.repo];
      if (excludeCuratedLists && isCuratedListRepo(s.repo, r)) continue;
      for (const t of r?.topics ?? []) {
        skipTopics.set(t.toLowerCase(), (skipTopics.get(t.toLowerCase()) ?? 0) + 1);
      }
    }
    const topSkipped = Array.from(skipTopics.entries()).sort((a, b) => b[1] - a[1])[0];
    if (topSkipped && topSkipped[1] >= MIN_SKIP_TOPIC_COUNT) {
      autoPrefs.push({
        id: `auto-avoid-${topSkipped[0]}`,
        label: copy.skipLabel(topSkipped[0]),
        kind: "avoid",
        keywords: [topSkipped[0]],
        enabled: true,
        origin: "agent",
      });
    }
  }

  const topLangText =
    byWeight(languageWeights).slice(0, 3).join(copy.listSep) || copy.fallbackLang;
  const topTopicText = meaningfulTopics.slice(0, 4).join(copy.listSep);
  const analyzedCount = signalRepos.length > 0 ? signalRepos.length : combined.length;
  const summary = topTopicText
    ? copy.summaryWithTopics(analyzedCount, topLangText, topTopicText)
    : copy.summaryLangsOnly(analyzedCount, topLangText);

  return {
    summary,
    preferences: [...manualPrefs, ...autoPrefs],
    updatedAt: new Date().toISOString(),
    source: "heuristic",
  };
}

export async function runTasteReflectionAgent(opts: {
  myRepoNames: string[];
  repos: Record<string, Repo>;
  decisions: Record<string, Decision>;
  existing?: TasteMemory;
  language: string;
  llm?: LlmClient;
  excludeCuratedLists?: boolean;
  signalTimestamps?: Record<string, string>;
  now?: Date;
}): Promise<TasteMemory> {
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const locale = resolveAgentLocale(opts.language);
  const baseline = buildHeuristicTasteMemory({ ...opts, excludeCuratedLists });
  if (!opts.llm || !opts.llm.enabled) {
    return baseline;
  }

  const keptList = Object.values(opts.decisions)
    .filter((d) => d.decision === "keep")
    .slice(0, 12)
    .map((d) => `${d.repo}${d.reason ? ` (${d.reason})` : ""}`);
  const skippedList = Object.values(opts.decisions)
    .filter((d) => d.decision === "skip")
    .slice(0, 12)
    .map((d) => `${d.repo}${d.reason ? ` (${d.reason})` : ""}`);
  const sampleCandidates = excludeCuratedLists
    ? opts.myRepoNames.filter((n) => !isCuratedListRepo(n, opts.repos[n]))
    : opts.myRepoNames;
  const sampleStars = sampleCandidates.slice(0, 18).map((n) => {
    const r = opts.repos[n];
    return r ? `${r.fullName} [${r.language || "-"}] (${r.topics.slice(0, 3).join(",")})` : n;
  });

  try {
    const res = await opts.llm.complete({
      temperature: 0.2,
      responseFormatJson: true,
      messages: [
        {
          role: "system",
          content:
            `You are Asterism's taste reflection analyst. Distill the user's open-source preferences in ${getLocaleOption(locale).nativeLabel} from their stars and keep/skip feedback. ` +
            `Name the concrete problem areas and trade-offs they favour; skip praise and generic remarks. ${editorialVoice(locale)} ` +
            `Output ONLY valid JSON: {"summary": "2 concise sentences", "preferences": [{"label": "short label", "kind": "prefer|avoid", "keywords": ["kw1","kw2"]}]}. Max 5 preferences.`,
        },
        {
          role: "user",
          content: [
            `Starred sample: ${sampleStars.join("; ")}`,
            keptList.length ? `Explicitly kept: ${keptList.join("; ")}` : "",
            skippedList.length ? `Explicitly skipped: ${skippedList.join("; ")}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    });

    const parsed = parseLlmJson(res.content, ["summary", "preferences"]);
    if (!parsed) return baseline;

    const manualPrefs = (opts.existing?.preferences ?? []).filter((p) => p.origin === "manual");
    const llmPrefs: TastePreference[] = Array.isArray(parsed.preferences)
      ? parsed.preferences
          .slice(0, 5)
          .map((p: { label?: string; kind?: string; keywords?: string[] }, idx: number): TastePreference => ({
            id: `agent-pref-${idx + 1}`,
            label: cleanLlmText(String(p.label ?? "")).slice(0, 48),
            kind: p.kind === "avoid" ? "avoid" : "prefer",
            keywords: Array.isArray(p.keywords)
              ? p.keywords.map((k) => String(k).toLowerCase().trim()).filter(Boolean).slice(0, 5)
              : [],
            enabled: true,
            origin: "agent" as const,
          }))
          .filter((p: TastePreference) => p.label.length > 0 && p.keywords.length > 0)
      : [];

    return {
      summary:
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? cleanLlmText(parsed.summary)
          : baseline.summary,
      preferences: [
        ...manualPrefs,
        ...(llmPrefs.length > 0 ? llmPrefs : baseline.preferences.filter((p) => p.origin === "agent")),
      ],
      updatedAt: new Date().toISOString(),
      source: "agent",
    };
  } catch {
    return baseline;
  }
}
