/**
 * Multi-format curation exporters: OPML, weekly Markdown digest, Obsidian notes
 * and shareable Starter Pack JSON.
 *
 * Everything here is pure and offline: no network, no storage, no DOM. Callers
 * decide how to download or copy the returned strings.
 */
import {
  computeConsensus,
  computeGems,
  normalizeLocale,
  type AsterismState,
  type ConsensusItem,
  type Decision,
  type GemItem,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";

export type Locale = SupportedLocale;

/** The slice of the store state the exporters read. */
export type DigestExportState = Pick<AsterismState, "config" | "repos" | "events" | "decisions"> & {
  userOrgs?: AsterismState["userOrgs"];
};

export interface OpmlExportOptions {
  /** Document title. Default: "Asterism Tastemakers". */
  title?: string;
  now?: number;
}

export interface WeeklyDigestOptions {
  /** Window length in days. Default: 7. */
  days?: number;
  /** Window end, epoch milliseconds. Default: Date.now(). */
  now?: number;
  /** Default: the UI language stored in the state, then "en". */
  locale?: Locale;
}

export interface ObsidianBundleOptions {
  /** Default: the UI language stored in the state, then "en". */
  locale?: Locale;
  /** Restrict the export to these repository full names. */
  savedRepos?: readonly string[];
}

export interface ObsidianFile {
  filename: string;
  content: string;
}

export interface ShareableStarterPackOptions {
  id: string;
  title: string;
  description: string;
}

export interface ShareableStarterPack {
  id: string;
  title: string;
  description: string;
  tastemakers: Array<{ login: string; weight: number; note: string }>;
}

const MS_PER_DAY = 86_400_000;
const TOP_LIMIT = 5;
const MAX_FILENAME_STEM = 120;
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

interface Labels {
  weekly: string;
  consensus: string;
  gems: string;
  saved: string;
  stats: string;
  people: string;
  sources: string;
  stars: string;
  note: string;
  tags: string;
  activeCurators: string;
  newStars: string;
  savedCount: string;
  empty: string;
  repository: string;
}

const LABELS: Record<Locale, Labels> = {
  "zh-TW": {
    weekly: "Asterism 每週訊號週報",
    consensus: "Top 共識訊號",
    gems: "Top 獨家寶藏",
    saved: "本週新收錄專案",
    stats: "統計摘要",
    people: "人數",
    sources: "來源",
    stars: "星數",
    note: "筆記",
    tags: "標籤",
    activeCurators: "活躍追蹤者",
    newStars: "新增星標",
    savedCount: "收錄數",
    empty: "本期沒有資料。",
    repository: "專案連結",
  },
  "zh-CN": {
    weekly: "Asterism 每周信号周报",
    consensus: "Top 共识信号",
    gems: "Top 独家宝藏",
    saved: "本周新收录项目",
    stats: "统计摘要",
    people: "人数",
    sources: "来源",
    stars: "星数",
    note: "笔记",
    tags: "标签",
    activeCurators: "活跃追踪者",
    newStars: "新增星标",
    savedCount: "收录数",
    empty: "本期没有数据。",
    repository: "项目链接",
  },
  en: {
    weekly: "Asterism Weekly Signal Digest",
    consensus: "Top consensus signals",
    gems: "Top exclusive gems",
    saved: "Saved this period",
    stats: "Summary",
    people: "People",
    sources: "Sources",
    stars: "Stars",
    note: "Note",
    tags: "Tags",
    activeCurators: "Active curators",
    newStars: "New stars",
    savedCount: "Saved",
    empty: "Nothing in this period.",
    repository: "Repository",
  },
  ja: {
    weekly: "Asterism 週間シグナルダイジェスト",
    consensus: "注目のコンセンサス",
    gems: "注目の独自発掘",
    saved: "今週の保存プロジェクト",
    stats: "集計サマリー",
    people: "人数",
    sources: "情報源",
    stars: "スター数",
    note: "メモ",
    tags: "タグ",
    activeCurators: "活動中のキュレーター",
    newStars: "新規スター",
    savedCount: "保存数",
    empty: "この期間のデータはありません。",
    repository: "リポジトリ",
  },
  ko: {
    weekly: "Asterism 주간 시그널 다이제스트",
    consensus: "주요 합의 시그널",
    gems: "주요 단독 발견",
    saved: "이번 주 저장한 프로젝트",
    stats: "통계 요약",
    people: "인원",
    sources: "출처",
    stars: "스타 수",
    note: "메모",
    tags: "태그",
    activeCurators: "활동한 큐레이터",
    newStars: "새 스타",
    savedCount: "저장 수",
    empty: "이 기간에는 데이터가 없습니다.",
    repository: "저장소",
  },
};

function resolveLocale(state: DigestExportState, locale: Locale | undefined): Locale {
  return normalizeLocale(locale ?? state.config.uiLanguage, "en");
}

function oneLine(text: unknown): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

/** Escapes inline Markdown/HTML syntax. Input is collapsed to a single line first. */
function escapeMarkdown(text: string): string {
  return oneLine(text).replace(/[\\`*_{}[\]()<>#+!|~&]/g, "\\$&");
}

/** Keeps a stored URL only when it is http(s); otherwise rebuilds the GitHub URL. */
function repoUrl(state: DigestExportState, fullName: string): string {
  const stored = state.repos[fullName]?.htmlUrl;
  if (typeof stored === "string" && /^https?:\/\/\S+$/i.test(stored)) return stored;
  return `https://github.com/${fullName.split("/").map(encodeURIComponent).join("/")}`;
}

function markdownLink(state: DigestExportState, fullName: string): string {
  const url = repoUrl(state, fullName).replace(
    /[()<>]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `[${escapeMarkdown(fullName)}](${url})`;
}

/** Tags cannot contain whitespace or a leading "#" in either Markdown or Obsidian. */
function cleanTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const cleaned = tags
    .map((tag) => oneLine(tag).replace(/^#+/, "").trim().replace(/ /g, "-"))
    .filter(Boolean);
  return [...new Set(cleaned)];
}

function savedDecisions(state: DigestExportState): Decision[] {
  return Object.values(state.decisions ?? {}).filter((d) => d.decision === "keep");
}

// ---------------------------------------------------------------------------
// OPML
// ---------------------------------------------------------------------------

function escapeXml(text: string): string {
  return (
    text
      // Characters that XML 1.0 forbids outright, escaped or not.
      .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}

/**
 * OPML 2.0 subscription list with one public GitHub activity Atom feed per
 * tastemaker. Curator notes and weights are deliberately left out.
 */
export function exportTastemakersOpml(
  tastemakers: readonly Tastemaker[],
  opts: OpmlExportOptions = {},
): string {
  const title = escapeXml(opts.title ?? "Asterism Tastemakers");
  const created = new Date(opts.now ?? Date.now()).toUTCString();
  const seen = new Set<string>();
  const outlines: string[] = [];
  for (const tastemaker of tastemakers) {
    // Lone surrogates would make encodeURIComponent throw.
    const login = oneLine(tastemaker.login).replace(/^@/, "").replace(/\p{Surrogate}/gu, "");
    const key = login.toLowerCase();
    if (!login || seen.has(key)) continue;
    seen.add(key);
    const page = `https://github.com/${encodeURIComponent(login)}`;
    const name = escapeXml(login);
    outlines.push(
      `    <outline type="rss" text="${name}" title="${name}" xmlUrl="${escapeXml(`${page}.atom`)}" htmlUrl="${escapeXml(page)}"/>`,
    );
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${title}</title>`,
    `    <dateCreated>${created}</dateCreated>`,
    "  </head>",
    "  <body>",
    ...outlines,
    "  </body>",
    "</opml>",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Weekly digest
// ---------------------------------------------------------------------------

interface WeeklySignals {
  consensus: ConsensusItem[];
  gems: GemItem[];
  activeCurators: number;
  newStars: number;
}

function computeWeeklySignals(
  state: DigestExportState,
  since: number,
  now: number,
  days: number,
): WeeklySignals {
  const me = state.config.me.trim().toLowerCase();
  const tracked = new Set(state.config.tastemakers.map((tm) => tm.login.toLowerCase()));
  const mine = new Set<string>();
  const history: StarEvent[] = [];
  const recent: StarEvent[] = [];
  const stars = new Set<string>();
  const active = new Set<string>();

  for (const ev of state.events) {
    const login = ev.login.toLowerCase();
    if (me && login === me) {
      mine.add(ev.repo);
      continue;
    }
    const time = Date.parse(ev.starredAt);
    if (!tracked.has(login) || !Number.isFinite(time) || time > now) continue;
    // One timestamp format, so core's string comparisons stay chronological.
    const event = { ...ev, starredAt: new Date(time).toISOString() };
    history.push(event);
    if (time < since) continue;
    recent.push(event);
    active.add(login);
    stars.add(`${login}\n${ev.repo.toLowerCase()}`);
  }

  // Own stars and skipped repositories are not recommendations.
  const exclude = new Set(mine);
  for (const decision of Object.values(state.decisions ?? {})) {
    if (decision.decision === "skip") exclude.add(decision.repo);
  }
  const { gems: rules, tastemakers } = state.config;
  const shared = {
    weights: Object.fromEntries(tastemakers.map((tm) => [tm.login, tm.weight])),
    excludeRepos: exclude,
    repos: state.repos,
    excludeCuratedLists: rules.excludeCuratedLists ?? true,
    excludeImpractical: rules.excludeImpractical ?? true,
    now: new Date(now),
  };

  return {
    consensus: computeConsensus(recent, { ...shared, windowDays: days, minTastemakers: 2 }),
    // Gems get the full history: "exclusive" must not mean "only this week".
    gems: computeGems(history, {
      ...shared,
      sinceIso: new Date(since).toISOString(),
      minStars: rules.minStars,
      maxStars: rules.maxStars,
      excludePersonal: rules.excludePersonal,
      personalPatterns: rules.personalPatterns,
      excludeOwners: rules.excludeOwners,
      userOrgs: state.userOrgs,
      excludeOwnOrgs: rules.excludeOwnOrgs,
    }),
    activeCurators: active.size,
    newStars: stars.size,
  };
}

/** "1,200 (+80)": current stars plus growth since the tastemaker's star was first seen. */
function starGrowth(state: DigestExportState, gem: GemItem): string {
  const current = state.repos[gem.repo]?.stars ?? gem.starsWhenSeen;
  const delta = current - (gem.starsWhenSeen ?? current);
  const sign = delta > 0 ? "+" : "";
  const suffix = delta ? ` (${sign}${delta.toLocaleString("en-US")})` : "";
  return `${current.toLocaleString("en-US")}${suffix}`;
}

/** Markdown report of the last `days` days, ready to paste into a blog or Notion. */
export function formatWeeklySignalDigest(
  state: DigestExportState,
  opts: WeeklyDigestOptions = {},
): string {
  const labels = LABELS[resolveLocale(state, opts.locale)];
  const days = opts.days !== undefined && opts.days > 0 ? opts.days : 7;
  const now = opts.now ?? Date.now();
  const since = now - days * MS_PER_DAY;
  const signals = computeWeeklySignals(state, since, now, days);
  const saved = savedDecisions(state)
    .filter((d) => {
      const time = Date.parse(d.decidedAt);
      return time >= since && time <= now;
    })
    .sort((a, b) => Date.parse(b.decidedAt) - Date.parse(a.decidedAt));

  const mentions = (logins: string[]) =>
    logins.map((login) => `@${escapeMarkdown(login)}`).join(", ");
  const section = (title: string, rows: string[]) => [
    `## ${title}`,
    "",
    ...(rows.length ? rows : [`_${labels.empty}_`]),
    "",
  ];
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  const savedRows = saved.flatMap((decision) => {
    const rows = [`- ${markdownLink(state, decision.repo)}`];
    const note = escapeMarkdown(decision.note ?? "");
    if (note) rows.push(`  - ${labels.note}: ${note}`);
    const tags = cleanTags(decision.tags);
    if (tags.length) {
      rows.push(`  - ${labels.tags}: ${tags.map((tag) => `#${escapeMarkdown(tag)}`).join(" ")}`);
    }
    return rows;
  });

  const lines = [
    `# ${labels.weekly} (${day(since)} – ${day(now)})`,
    "",
    ...section(
      labels.consensus,
      signals.consensus
        .slice(0, TOP_LIMIT)
        .map(
          (item) =>
            `- ${markdownLink(state, item.repo)} — ${labels.people}: ${item.logins.length} · ${labels.sources}: ${mentions(item.logins)}`,
        ),
    ),
    ...section(
      labels.gems,
      signals.gems
        .slice(0, TOP_LIMIT)
        .map(
          (gem) =>
            `- ${markdownLink(state, gem.repo)} — ${labels.stars}: ${starGrowth(state, gem)} · ${labels.sources}: ${mentions([gem.login])}`,
        ),
    ),
    ...section(labels.saved, savedRows),
    ...section(labels.stats, [
      `- ${labels.activeCurators}: ${signals.activeCurators}`,
      `- ${labels.newStars}: ${signals.newStars}`,
      `- ${labels.savedCount}: ${saved.length}`,
    ]),
  ];
  return `${lines.join("\n").trimEnd()}\n`;
}

// ---------------------------------------------------------------------------
// Obsidian
// ---------------------------------------------------------------------------

/** A JSON string is a YAML double-quoted scalar, once YAML-unprintable characters are escaped. */
function yamlString(text: string): string {
  return JSON.stringify(text.replace(/\p{Surrogate}/gu, "\uFFFD")).replace(
    /[\u007F-\u009F\u2028\u2029\uFEFF\uFFFE\uFFFF]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function yamlList(items: string[]): string {
  return `[${items.map(yamlString).join(", ")}]`;
}

/** File name stem that is legal on Windows, macOS, Linux and inside Obsidian links. */
function safeFileStem(fullName: string): string {
  // GitHub owners cannot contain "_", so "owner__name" never collides.
  const cleaned = fullName
    .replace("/", "__")
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001F\u007F]/g, "-")
    .replace(/\p{Surrogate}/gu, "-");
  const stem = Array.from(cleaned)
    .slice(0, MAX_FILENAME_STEM)
    .join("")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!stem) return "repository";
  return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(stem) ? `_${stem}` : stem;
}

/** One Markdown note with YAML frontmatter per saved repository. */
export function formatObsidianMarkdownBundle(
  state: DigestExportState,
  opts: ObsidianBundleOptions = {},
): ObsidianFile[] {
  const labels = LABELS[resolveLocale(state, opts.locale)];
  const me = state.config.me.trim().toLowerCase();
  const allowed = opts.savedRepos ? new Set(opts.savedRepos) : null;

  const curators = new Map<string, Map<string, string>>();
  for (const ev of state.events) {
    const login = ev.login.toLowerCase();
    if (me && login === me) continue;
    const key = ev.repo.toLowerCase();
    const logins = curators.get(key) ?? new Map<string, string>();
    logins.set(login, ev.login);
    curators.set(key, logins);
  }

  const used = new Set<string>();
  return savedDecisions(state)
    .filter((d) => !allowed || allowed.has(d.repo))
    .sort((a, b) => a.repo.localeCompare(b.repo))
    .map((decision) => {
      const fullName = decision.repo;
      const repo = state.repos[fullName];
      const title = fullName.split("/")[1] || fullName;
      const url = repoUrl(state, fullName);
      const tags = cleanTags(decision.tags);
      const logins = [...(curators.get(fullName.toLowerCase())?.values() ?? [])].sort((a, b) =>
        a.localeCompare(b),
      );

      const base = safeFileStem(fullName);
      let stem = base;
      for (let n = 2; used.has(stem.toLowerCase()); n++) stem = `${base}-${n}`;
      used.add(stem.toLowerCase());

      const lines = [
        "---",
        `title: ${yamlString(title)}`,
        `repo: ${yamlString(fullName)}`,
        `url: ${yamlString(url)}`,
        `stars: ${Number.isFinite(repo?.stars) ? repo.stars : "null"}`,
        `language: ${yamlString(repo?.language ?? "")}`,
        `tags: ${yamlList(tags)}`,
        `saved_at: ${yamlString(decision.decidedAt ?? "")}`,
        `curators: ${yamlList(logins)}`,
        "---",
        "",
        `# ${escapeMarkdown(title)}`,
        "",
      ];
      const description = escapeMarkdown(repo?.description ?? "");
      if (description) lines.push(description, "");
      lines.push(`${labels.repository}: ${markdownLink(state, fullName)}`, "");
      // The note is the user's own Markdown going into their own vault: keep it verbatim.
      const note = decision.note?.trim();
      if (note) lines.push(`## ${labels.note}`, "", note, "");

      return { filename: `${stem}.md`, content: `${lines.join("\n").trimEnd()}\n` };
    });
}

// ---------------------------------------------------------------------------
// Shareable Starter Pack
// ---------------------------------------------------------------------------

/** GitHub, LLM-provider and cloud credential shapes that may have been pasted into free text. */
const SECRET_RE =
  /(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|xai-[A-Za-z0-9]{16,}|AKIA[A-Z0-9]{16}|Bearer\s+[A-Za-z0-9._~+/=-]{16,})/g;

function redact(text: unknown): string {
  return typeof text === "string" ? text.replace(SECRET_RE, "[redacted]").trim() : "";
}

/**
 * Shareable tastemaker list as pretty-printed JSON.
 *
 * Built from an allowlist: only `login`, `weight` and the curator `note` are
 * copied from the state, so decisions, repository notes, tokens and settings
 * cannot leak. Curator notes are shared as written, minus credential-shaped text.
 */
export function exportShareableStarterPack(
  state: Pick<AsterismState, "config">,
  opts: ShareableStarterPackOptions,
): string {
  const seen = new Set<string>();
  const tastemakers: ShareableStarterPack["tastemakers"] = [];
  for (const { login, weight, note } of state.config.tastemakers) {
    const clean = oneLine(login).replace(/^@/, "");
    const key = clean.toLowerCase();
    if (!GITHUB_LOGIN_RE.test(clean) || redact(clean) !== clean || seen.has(key)) continue;
    seen.add(key);
    tastemakers.push({
      login: clean,
      weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
      note: redact(note),
    });
  }
  const pack: ShareableStarterPack = {
    id: redact(opts.id),
    title: redact(opts.title),
    description: redact(opts.description),
    tastemakers,
  };
  return `${JSON.stringify(pack, null, 2)}\n`;
}
