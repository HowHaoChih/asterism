import type { GitHubClient } from "../github.ts";
import { cleanLlmText, LlmClientError, type LlmClient } from "../llm.ts";
import type { HttpPort } from "../ports.ts";
import type { SupportedLocale } from "../i18n.ts";
import { isCuratedListRepo } from "../signals.ts";
import type {
  AgentBudget,
  EvidenceCitation,
  Repo,
  TasteMemory,
  TriageBrief,
  TriageFallbackReason,
} from "../types.ts";
import {
  buildTriageSystemPrompt,
  dedupeBullets,
  isFillerText,
  parseRepoKind,
  polishEditorial,
} from "./editorial.ts";
import { parseLlmJson } from "./llmJson.ts";
import { resolveAgentLocale, TRIAGE_COPY, type LicenseConcern } from "./messages.ts";
import { runBoundedAgent, type AgentRunResult } from "./runtime.ts";
import {
  clipExcerpt,
  computeStarVelocity,
  createTriageTools,
  hasPackageManifest,
  inferEditorialKind,
  inferRepoKind,
  isContentOnlyRoot,
  matchesKeyword,
  NON_SOFTWARE_KINDS,
  stripInvisible,
  tokenizeForMatch,
  type CommunityBuzz,
  type TriageFindings,
} from "./tools.ts";

const FALLBACK_TEXT: Record<SupportedLocale, Record<TriageFallbackReason, string>> = {
  "zh-TW": {
    output_truncated: "模型輸出達到長度上限而被截斷，未能產生 AI 摘要。",
    budget_exhausted: "分析的時間或步數預算已用盡，未能產生 AI 摘要。",
    model_unavailable: "目前的模型無法使用，請到設定檢查模型名稱、API Key 與額度。",
    llm_output_unparsable: "模型回覆的格式無法解析，未能產生 AI 摘要。",
    network_error: "無法連線至模型服務，或服務忙碌中，請稍後再試。",
    agent_error: "模型服務回報錯誤，未能產生 AI 摘要。",
  },
  "zh-CN": {
    output_truncated: "模型输出达到长度上限而被截断，未能生成 AI 摘要。",
    budget_exhausted: "分析的时间或步数预算已用尽，未能生成 AI 摘要。",
    model_unavailable: "当前模型无法使用，请到设置检查模型名称、API Key 与额度。",
    llm_output_unparsable: "模型回复的格式无法解析，未能生成 AI 摘要。",
    network_error: "无法连接模型服务，或服务繁忙，请稍后再试。",
    agent_error: "模型服务返回错误，未能生成 AI 摘要。",
  },
  en: {
    output_truncated: "The model hit its output limit and was cut off, so there is no AI brief.",
    budget_exhausted: "The analysis ran out of time or steps, so there is no AI brief.",
    model_unavailable: "This model cannot be used. Check the model ID, API key and quota in Settings.",
    llm_output_unparsable: "The model's reply could not be read, so there is no AI brief.",
    network_error: "The model service is unreachable or busy. Try again later.",
    agent_error: "The model service reported an error, so there is no AI brief.",
  },
  ja: {
    output_truncated: "モデルの出力が上限に達して途切れたため、AI 要約を生成できませんでした。",
    budget_exhausted: "分析の時間またはステップの上限に達したため、AI 要約を生成できませんでした。",
    model_unavailable: "現在のモデルを利用できません。設定でモデル ID、API キー、利用枠を確認してください。",
    llm_output_unparsable: "モデルの応答を解析できず、AI 要約を生成できませんでした。",
    network_error: "モデルサービスに接続できないか、混雑しています。後でもう一度お試しください。",
    agent_error: "モデルサービスがエラーを返したため、AI 要約を生成できませんでした。",
  },
  ko: {
    output_truncated: "모델 출력이 길이 한도에 도달해 잘려 AI 요약을 만들지 못했습니다.",
    budget_exhausted: "분석 시간 또는 단계 예산이 소진되어 AI 요약을 만들지 못했습니다.",
    model_unavailable: "현재 모델을 사용할 수 없습니다. 설정에서 모델 ID, API 키, 사용 한도를 확인하세요.",
    llm_output_unparsable: "모델 응답을 해석할 수 없어 AI 요약을 만들지 못했습니다.",
    network_error: "모델 서비스에 연결할 수 없거나 서비스가 혼잡합니다. 나중에 다시 시도하세요.",
    agent_error: "모델 서비스가 오류를 반환해 AI 요약을 만들지 못했습니다.",
  },
};

/** One localized sentence on why a brief has no AI analysis; empty when nothing went wrong. */
export function describeTriageFallback(
  brief: Pick<TriageBrief, "fallbackReason" | "fallbackDetail">,
  locale: string,
): string {
  if (!brief.fallbackReason) return "";
  const text = FALLBACK_TEXT[resolveAgentLocale(locale)][brief.fallbackReason];
  return brief.fallbackDetail ? `${text} (${brief.fallbackDetail})` : text;
}

function unusableAnswerReason(run: AgentRunResult): TriageFallbackReason {
  if (run.outputTruncated) return "output_truncated";
  return !run.finalText.trim() && run.truncatedByBudget ? "budget_exhausted" : "llm_output_unparsable";
}

function failureOf(err: unknown): Pick<TriageBrief, "fallbackReason" | "fallbackDetail"> {
  if (!(err instanceof LlmClientError)) return { fallbackReason: "agent_error" };
  const fallbackReason = ((): TriageFallbackReason => {
    switch (err.kind) {
      case "aborted":
        return "budget_exhausted";
      case "model_unavailable":
      case "auth":
      case "quota":
      case "config":
        return "model_unavailable";
      case "network":
      case "rate":
        return "network_error";
      default:
        return (err.status ?? 0) >= 500 ? "network_error" : "agent_error";
    }
  })();
  const detail = [err.status && err.status >= 400 ? `HTTP ${err.status}` : "", err.detail ?? ""].filter(Boolean).join(": ");
  return { fallbackReason, ...(detail ? { fallbackDetail: detail } : {}) };
}

/** Any of these fields makes a model answer usable as a brief. */
const BRIEF_KEYS = ["oneLiner", "whyTrending", "highlights"] as const;

const MAX_BUZZ = 3;
/** Far above what the prompt asks for; keeps a runaway field out of the UI and the slow text rules. */
const MAX_PROSE_CHARS = 1200;
const MAX_MODEL_BULLETS = 20;
const MAX_HEURISTIC_HIGHLIGHTS = 5;
const DAY_MS = 86_400_000;
const STALE_DAYS = 240;
/** Tastemaker stars this close together count as one burst of interest. */
const CONSENSUS_BURST_DAYS = 14;

/** Search returns stories of any age; only one this recent explains attention today. */
const RECENT_STORY_DAYS = 45;

/** Name fragments that match unrelated repositories. */
const WEAK_KEYWORDS = new Set(["the", "and", "for", "app", "dev", "org", "com", "labs", "project", "awesome", "open", "source"]);

const ARCHIVE_MENTION = /archiv|read-only|封存|唯讀|只读|归档|アーカイブ|보관|아카이브/i;

/** Hacker News search is fuzzy: keep stories that link to the repository or name it. */
function relevantStories(repo: Repo, community?: CommunityBuzz): CommunityBuzz["hackerNews"] {
  const name = (repo.fullName.split("/")[1] ?? "").toLowerCase();
  return (community?.hackerNews ?? []).filter(
    (h) => h.linksToRepo || (name.length >= 4 && tokenizeForMatch(h.title.replace(/-/g, " ")).join(" ").includes(name.replace(/[-_]/g, " "))),
  );
}

/** HN headlines first: they usually name the event that drove the traffic. */
function buzzFromCommunity(repo: Repo, community?: CommunityBuzz): string[] {
  if (!community) return [];
  return [
    ...relevantStories(repo, community).map((h) => `HN (${h.points} points, ${h.comments} comments): ${h.title}`),
    ...community.issues
      .filter((i) => i.comments > 0 || i.reactions > 0)
      .map((i) => `GitHub (${i.comments} comments): ${i.title}`),
  ].slice(0, MAX_BUZZ);
}

const daysSince = (iso: string, now: Date): number | null => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? Math.max(0, Math.floor((now.getTime() - ms) / DAY_MS)) : null;
};

/** Product named by "alternative to X", "X alternative" and similar wording in the description. */
export function extractAlternativeTarget(description: string): string | null {
  const after = description.match(
    /\b(?:alternative to|replacement for|successor to|rewrite of)\s+(?:the\s+)?([^,.;:()，。；]{2,60})/i,
  );
  const before = description.match(/([A-Z][\w+#-]*(?:\s[A-Z][\w+#-]*)?)\s+(?:[Aa]lternative|[Rr]eplacement)\b/);
  const cjk = description.match(/([A-Za-z][\w.+#-]*)\s*的?(?:替代品|替代方案|代替ツール|대안)/);
  const target = (after?.[1].split(/\s+(?:written|built|in|with|for|that|using|on|focused|designed)\b/i)[0] ?? cjk?.[1] ?? before?.[1] ?? "")
    .replace(/^(?:(?:a|an|the|open|source|open-source|modern|fast|free|simple|lightweight|self-hosted|drop-in|better|new)(?:\s+|$))+/i, "")
    .trim();
  return target.length >= 2 && target.length <= 40 ? target : null;
}

/** Performance figure as written by the author, e.g. "10x faster than X". */
export function extractPerformanceClaim(description: string): string | null {
  const match = description.match(
    /\b\d+(?:[.,]\d+)?(?:\s?-\s?\d+)?\s?(?:x|×|times|%)\s+(?:faster|smaller|lighter|cheaper|quicker|less \w+)(?:\s+than\s+[\w.+#-]+(?:\s+(?!(?:and|or|with|in|on|for|by|at|using|while|when|written)\b)[\w.+#-]+)?)?/i,
  );
  return match?.[0] ?? null;
}

function licenseConcern(license: string | undefined): LicenseConcern | null {
  if (!license) return null;
  if (/^AGPL/i.test(license)) return "network-copyleft";
  if (/^GPL/i.test(license)) return "copyleft";
  if (/^(?:BUSL|SSPL|Elastic|PolyForm)|(?:^|-)NC(?:-|$)/i.test(license)) return "restricted";
  return null;
}

export function buildHeuristicBrief(opts: {
  repo: Repo;
  existingSummary?: string;
  starredBy: Array<{ login: string; starredAt: string }>;
  userLibraryRepos: Repo[];
  language?: string;
  now?: Date;
  /** Community data already gathered by the agent tools, if any. */
  community?: CommunityBuzz;
  rootFiles?: Array<{ name: string; type: string }>;
  /** Opening of the README's motivation section, if it was read. */
  motivation?: string;
}): TriageBrief {
  const { repo, existingSummary, starredBy, userLibraryRepos } = opts;
  const locale = resolveAgentLocale(opts.language);
  const copy = TRIAGE_COPY[locale];
  const now = opts.now ?? new Date();

  const keywords = Array.from(
    new Set(
      [...repo.topics, repo.language, ...repo.fullName.split(/[/_-]/)]
        .map((s) => s.toLowerCase())
        .filter((s) => s.length >= 3 && !WEAK_KEYWORDS.has(s)),
    ),
  );
  const similar = userLibraryRepos
    .filter((r) => r.fullName !== repo.fullName && !isCuratedListRepo(r.fullName, r))
    .map((r) => {
      const tokens = tokenizeForMatch(`${r.fullName} ${r.description} ${r.topics.join(" ")}`);
      const hits = keywords.filter((k) => matchesKeyword(tokens, k));
      return { r, hits, score: hits.length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  // A repository nobody fetched yet has blank dates and no star count; that is not "0 stars".
  const unfetched = repo.stars === 0 && !repo.createdAt && !repo.pushedAt;
  const daysSincePush = daysSince(repo.pushedAt, now);
  const editorialKind = inferEditorialKind(repo, opts.rootFiles);
  const repoKind = inferRepoKind(repo, opts.rootFiles);
  const contentRepo =
    (repoKind !== undefined && NON_SOFTWARE_KINDS.has(repoKind)) ||
    (opts.rootFiles !== undefined && isContentOnlyRoot(opts.rootFiles));

  let healthSignal = copy.healthDefault;
  let verdict: TriageBrief["verdict"] = starredBy.length >= 2 ? "strong_fit" : "worth_checking";
  if (repo.archived) {
    healthSignal = copy.healthArchived(repo.pushedAt.slice(0, 10) || copy.unknownDate);
    verdict = "caution";
  } else if (contentRepo) {
    healthSignal = copy.healthContent;
  } else if (daysSincePush !== null && daysSincePush > STALE_DAYS) {
    healthSignal = copy.healthStale(daysSincePush);
    verdict = "caution";
  } else if (daysSincePush !== null) {
    healthSignal = copy.healthActive(repo.pushedAt.slice(0, 10), daysSincePush);
  }

  const evidence: EvidenceCitation[] = [
    {
      source: "stars",
      label: copy.starsLabel(starredBy.length),
      excerpt:
        starredBy.length > 0
          ? starredBy.map((s) => copy.starredEntry(s.login, s.starredAt.slice(0, 10) || copy.unknownDate)).join(copy.listSep)
          : copy.starsFallback(repo.stars.toLocaleString()),
    },
    {
      source: "activity",
      label: copy.activityLabel,
      excerpt: healthSignal,
    },
  ];
  if (unfetched && starredBy.length === 0) evidence.shift();

  let libraryComparison: string | null = null;
  if (similar.length > 0) {
    const names = similar.map((s) => s.r.fullName).join(copy.listSep);
    const shared = Array.from(new Set(similar.flatMap((s) => s.hits))).slice(0, 3).join(copy.listSep);
    libraryComparison = copy.libraryComparison(names, shared);
    evidence.push({
      source: "library",
      label: copy.libraryLabel,
      excerpt: copy.libraryExcerpt(names),
    });
  }

  const existing = existingSummary && !isFillerText(existingSummary) ? existingSummary : "";
  const oneLiner = existing || repo.description || copy.noDescription;

  // Most decision-relevant facts first; generic positioning last.
  const highlights: string[] = [];
  const target = extractAlternativeTarget(repo.description);
  if (target) highlights.push(copy.highlightAlternative(target));
  const claim = extractPerformanceClaim(repo.description);
  if (claim) highlights.push(copy.highlightClaim(claim));

  if (starredBy.length >= 2) {
    const times = starredBy.map((s) => Date.parse(s.starredAt));
    const spanDays = Math.max(1, Math.ceil((Math.max(...times) - Math.min(...times)) / DAY_MS));
    // An unparsable date makes the span NaN, which must not read as a burst.
    highlights.push(
      spanDays <= CONSENSUS_BURST_DAYS
        ? copy.highlightConsensus(starredBy.length, spanDays)
        : copy.highlightConsensusSpread(starredBy.length),
    );
  } else if (repo.stars < 1000 && !unfetched) {
    const age = daysSince(repo.createdAt, now);
    const stars = repo.stars.toLocaleString("en-US");
    highlights.push(age !== null && age < 365 ? copy.highlightGem(stars) : copy.highlightSmall(stars));
  }

  const concern = repoKind === "manifesto-or-license" ? null : licenseConcern(repo.license);
  if (concern) highlights.push(copy.highlightLicense[concern](repo.license!));

  const stack = dedupeBullets([repo.language, ...repo.topics.slice(0, 4)]).slice(0, 4).join(" / ");
  if (stack) {
    highlights.push(
      editorialKind ? copy.highlightPositioning(copy.kindLabels[editorialKind], stack) : copy.highlightStack(stack),
    );
  }

  // Without a model the cause cannot be established, so report only observed signals.
  const velocity = computeStarVelocity(repo, now);
  const surging = velocity.level === "viral" || velocity.level === "rising";
  const story = relevantStories(repo, opts.community)[0];
  const issue = opts.community?.issues.find((i) => i.comments > 0);
  const storyText = story ? copy.whyHackerNews(story.title) : "";
  const motiveText = opts.motivation ? copy.whyMotivation(opts.motivation) : "";
  // For statements and licenses the author's motive is the story; for software the event comes first.
  const context = (repoKind === "manifesto-or-license" ? [motiveText, storyText] : [storyText, motiveText]).filter(Boolean);
  let whyTrending: string | undefined;
  if (surging) {
    if (context.length === 0) {
      context.push(
        issue
          ? copy.whyIssue(issue.title)
          : repo.description && !isFillerText(repo.description)
            ? copy.whyDescription(repo.description)
            : copy.whyUnconfirmed,
      );
    }
    whyTrending = [
      copy.whyVelocity(repo.stars.toLocaleString("en-US"), velocity.ageDays!, velocity.starsPerDay!.toLocaleString("en-US")),
      ...context,
    ]
      .join(" ")
      // Full-width punctuation already carries its own spacing.
      .replace(/。 /g, "。");
  } else {
    // Established projects have no star surge on record, but a recent front-page story is still a reason.
    const recent = relevantStories(repo, opts.community).find((h) => {
      const age = daysSince(h.createdAt ?? "", now);
      return age !== null && age <= RECENT_STORY_DAYS;
    });
    if (recent) whyTrending = copy.whyHackerNews(recent.title);
  }
  if (whyTrending) highlights.unshift(whyTrending);
  const communityBuzz = buzzFromCommunity(repo, opts.community);

  return {
    ...(repoKind ? { repoKind } : {}),
    ...(whyTrending ? { whyTrending } : {}),
    ...(communityBuzz.length > 0 ? { communityBuzz } : {}),
    repo: repo.fullName,
    oneLiner,
    verdict,
    highlights: dedupeBullets(highlights).slice(0, MAX_HEURISTIC_HIGHLIGHTS),
    libraryComparison,
    healthSignal,
    evidence,
    mode: "heuristic",
    generatedAt: now.toISOString(),
  };
}

/**
 * Tier-2 Deep Repo Triage Agent.
 *
 * Uses a bounded tool-use loop to verify real repository evidence (README, manifest, commits,
 * and comparison against the user's own starred library) and produces a grounded, reader-first brief.
 * Automatically degrades to deterministic heuristic brief if LLM is disabled or fails.
 */
export async function runDeepTriageAgent(opts: {
  repo: Repo;
  starredBy: Array<{ login: string; starredAt: string }>;
  userLibraryRepos: Repo[];
  tasteMemory?: TasteMemory;
  language: string;
  llm?: LlmClient;
  github?: GitHubClient;
  budget?: Partial<AgentBudget>;
  existingSummary?: string;
  /** Transport for non-GitHub sources; defaults to the GitHub client's port. */
  http?: HttpPort;
}): Promise<TriageBrief> {
  const locale = resolveAgentLocale(opts.language);
  const copy = TRIAGE_COPY[locale];

  const fallback = buildHeuristicBrief({
    repo: opts.repo,
    existingSummary: opts.existingSummary,
    starredBy: opts.starredBy,
    userLibraryRepos: opts.userLibraryRepos,
    language: locale,
  });

  if (!opts.llm || !opts.llm.enabled) {
    return fallback;
  }

  const collectedEvidence: EvidenceCitation[] = [
    {
      source: "stars",
      label: copy.starsLabel(opts.starredBy.length),
      excerpt:
        opts.starredBy
          .map((s) => copy.starredEntry(s.login, s.starredAt.slice(0, 10) || copy.unknownDate))
          .join(copy.listSep) || copy.starsFallback(opts.repo.stars.toLocaleString()),
    },
  ];

  const findings: TriageFindings = {};
  const degraded = (): TriageBrief => {
    const brief = buildHeuristicBrief({
      repo: opts.repo,
      existingSummary: opts.existingSummary,
      starredBy: opts.starredBy,
      userLibraryRepos: opts.userLibraryRepos,
      language: locale,
      community: findings.community,
      rootFiles: findings.rootFiles,
      motivation: findings.motivation,
    });
    return {
      ...brief,
      evidence: collectedEvidence.length > 0 ? collectedEvidence : brief.evidence,
    };
  };

  const tools = createTriageTools({
    http: opts.http,
    starredByCount: opts.starredBy.length,
    findings,
    repo: opts.repo,
    github: opts.github,
    userLibraryRepos: opts.userLibraryRepos,
    collectedEvidence,
    locale,
  });

  const activePrefs = (opts.tasteMemory?.preferences ?? [])
    .filter((p) => p.enabled)
    .map((p) => `${p.kind === "prefer" ? "Prefer" : "Avoid"}: ${p.label}`)
    .join("; ");

  const systemPrompt = buildTriageSystemPrompt(locale);

  const kindHint = inferEditorialKind(opts.repo);
  // The owner writes these: a line break must not start a prompt line of its own.
  const oneLine = (text: string): string => stripInvisible(text).replace(/\s+/g, " ").trim();
  const velocity = computeStarVelocity(opts.repo);
  const userPrompt = [
    `Analyze repository: ${opts.repo.fullName}`,
    `Description: ${oneLine(opts.repo.description) || "(none)"}`,
    `Language: ${opts.repo.language || "unknown"}, Stars: ${opts.repo.stars}, Archived: ${opts.repo.archived}`,
    `License: ${opts.repo.license ?? "not recognized by GitHub"}, Last push: ${opts.repo.pushedAt.slice(0, 10) || "unknown"}, Today: ${new Date().toISOString().slice(0, 10)}`,
    kindHint ? `Metadata suggests repoKind "${kindHint}"; correct it if the evidence disagrees.` : "",
    velocity.ageDays !== null
      ? `Created ${velocity.ageDays} day(s) ago, ~${velocity.starsPerDay} stars/day (${velocity.level}).`
      : "",
    `Topics: ${oneLine(opts.repo.topics.join(", ")) || "(none)"}`,
    `Starred by tastemakers: ${opts.starredBy.map((s) => `${s.login} (${s.starredAt.slice(0, 10) || "unknown date"})`).join(", ") || "none"}`,
    activePrefs ? `User taste profile: ${activePrefs}` : "",
    "Inspect the repo with tools (up to 5 calls) and return the grounded JSON brief.",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const run = await runBoundedAgent({
      llm: opts.llm,
      systemPrompt,
      userPrompt,
      tools,
      budget: opts.budget,
      responseFormatJson: true,
      isUsable: (text) => parseLlmJson(text, BRIEF_KEYS) !== null,
      locale,
    });

    const parsed = parseLlmJson(run.finalText, BRIEF_KEYS);
    if (!parsed) {
      // The model output could not be parsed, but the evidence gathered by the tools
      // is still valid: keep it instead of discarding the whole run.
      return {
        ...degraded(),
        mode: "heuristic",
        fallbackReason: unusableAnswerReason(run),
        stats: {
          steps: run.steps,
          toolCalls: run.toolCalls,
          durationMs: run.durationMs,
          truncatedByBudget: run.truncatedByBudget,
        },
        trace: run.trace,
      };
    }

    const base = degraded();
    const prose = (value: unknown): string =>
      typeof value === "string" ? polishEditorial(clipExcerpt(cleanLlmText(value), MAX_PROSE_CHARS)) : "";

    let repoKind = parseRepoKind(parsed.repoKind) ?? base.repoKind;
    const isPackage = findings.rootFiles !== undefined && hasPackageManifest(findings.rootFiles);
    if (base.repoKind === "curated-resource" && repoKind === "software" && !isPackage) {
      repoKind = "curated-resource";
    } else if (base.repoKind === "software" && repoKind === "manifesto-or-license" && isPackage) {
      // A buildable package keeps its maintenance checks whatever stance its README takes.
      repoKind = "software";
    }

    const rawVerdict = parsed.verdict;
    let verdict: TriageBrief["verdict"] =
      rawVerdict === "strong_fit" || rawVerdict === "worth_checking" || rawVerdict === "caution"
        ? rawVerdict
        : base.verdict;
    // "caution" reads as a maintenance warning, which does not apply to content repositories.
    const contentRepo =
      (repoKind !== undefined && NON_SOFTWARE_KINDS.has(repoKind)) ||
      (findings.rootFiles !== undefined && isContentOnlyRoot(findings.rootFiles));
    const idleDays = daysSince(opts.repo.pushedAt, new Date());
    if (opts.repo.archived) {
      verdict = "caution";
    } else if (verdict === "caution" && contentRepo) {
      verdict = "worth_checking";
    } else if (verdict === "strong_fit" && !contentRepo && idleDays !== null && idleDays > STALE_DAYS) {
      verdict = "worth_checking";
    }

    const whyTrending = prose(parsed.whyTrending) || base.whyTrending;

    const parsedBuzz = Array.isArray(parsed.communityBuzz)
      ? dedupeBullets(parsed.communityBuzz.slice(0, MAX_MODEL_BULLETS).map(prose)).slice(0, MAX_BUZZ)
      : [];
    const communityBuzz = parsedBuzz.length > 0 ? parsedBuzz : (base.communityBuzz ?? []);

    const highlights = Array.isArray(parsed.highlights)
      ? dedupeBullets(parsed.highlights.slice(0, MAX_MODEL_BULLETS).map(prose)).slice(0, 3)
      : [];

    const modelHealth = prose(parsed.healthSignal);
    const healthSignal =
      modelHealth && (!opts.repo.archived || ARCHIVE_MENTION.test(modelHealth)) ? modelHealth : base.healthSignal;

    return {
      ...(repoKind ? { repoKind } : {}),
      ...(whyTrending ? { whyTrending } : {}),
      ...(communityBuzz.length > 0 ? { communityBuzz } : {}),
      repo: opts.repo.fullName,
      oneLiner: prose(parsed.oneLiner) || base.oneLiner,
      verdict,
      highlights: highlights.length > 0 ? highlights : base.highlights,
      libraryComparison: prose(parsed.libraryComparison) || null,
      healthSignal,
      evidence: collectedEvidence,
      mode: "agent",
      generatedAt: new Date().toISOString(),
      model: opts.llm.model,
      stats: {
        steps: run.steps,
        toolCalls: run.toolCalls,
        durationMs: run.durationMs,
        truncatedByBudget: run.truncatedByBudget,
      },
      trace: run.trace,
    };
  } catch (err) {
    return { ...degraded(), mode: "heuristic", ...failureOf(err) };
  }
}
