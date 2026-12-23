import {
  normalizeLocale,
  type Decision,
  type Repo,
  type StarEvent,
  type SupportedLocale,
  type TriageBrief,
} from "@asterism/core";
import { t, type MessageKey } from "../i18n";
import { SKIP_REASON_MESSAGE_KEYS } from "../lib/skipReasons";

/**
 * The subset of the store state the export helpers read.
 *
 * Narrowing the input lets the Library view pass a stable slice instead of the whole
 * state, so an unrelated store write does not invalidate the memoized view.
 */
export interface LibraryExportState {
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
  events: StarEvent[];
  summaries?: Record<string, string>;
  briefs?: Record<string, TriageBrief>;
}

export interface LibraryExportOptions {
  /**
   * UI locale used for the export headings and field labels.
   * Defaults to "en" so existing exports keep their historical wording.
   */
  locale?: SupportedLocale | string;
  /** Override the digest header date (YYYY-MM-DD). */
  date?: string;
  now?: Date | string;
  /** Include a `## Skipped` section listing skipped repositories. Default: false. */
  includeSkippedDetails?: boolean;
  /**
   * Restrict the saved section to these repository full names.
   * Use it to make exports honour the currently applied tag/search filter.
   * Omit to export every saved repository.
   */
  savedRepos?: readonly string[];
  /**
   * Restrict the skipped section to these repository full names.
   * Omit to export every skipped repository.
   */
  skippedRepos?: readonly string[];
  /**
   * Optional per-repository summary overrides (e.g. the localized summaries shown in the UI).
   * When a repository has an entry here, it wins over the repository description and over
   * `state.summaries` / `state.briefs`. Omit to keep the state-only behaviour.
   */
  summaries?: Record<string, string | undefined>;
}

interface LibraryExportEntry {
  decision: Decision;
  repo: Repo | undefined;
  repoFullName: string;
  url: string;
  stars: number | null;
  language: string;
  description: string;
  sources: string[];
  savedDate: string;
  note: string;
  tags: string[];
}

function cleanWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function resolveHeaderDate(opts: LibraryExportOptions): string {
  if (opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date)) return opts.date;
  const raw = opts.now ?? new Date();
  const date = raw instanceof Date ? raw : new Date(raw);
  if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function collectSourcesForRepo(state: LibraryExportState, repoFullName: string): string[] {
  const repoLower = repoFullName.toLowerCase();
  const latestByLogin = new Map<string, { login: string; starredAt: string }>();
  for (const ev of state.events) {
    if (!ev || typeof ev.login !== "string" || typeof ev.repo !== "string") continue;
    if (ev.repo.toLowerCase() !== repoLower) continue;
    const key = ev.login.toLowerCase();
    const existing = latestByLogin.get(key);
    if (!existing || (ev.starredAt ?? "") > existing.starredAt) {
      latestByLogin.set(key, { login: ev.login, starredAt: ev.starredAt ?? "" });
    }
  }
  return Array.from(latestByLogin.values())
    .sort((a, b) => b.starredAt.localeCompare(a.starredAt) || a.login.localeCompare(b.login))
    .map((item) => item.login);
}

function applyRepoFilter(
  entries: LibraryExportEntry[],
  repos: readonly string[] | undefined,
): LibraryExportEntry[] {
  if (!repos) return entries;
  const allowed = new Set(repos);
  return entries.filter((entry) => allowed.has(entry.repoFullName));
}

interface ExportTranslator {
  (key: MessageKey, params?: Record<string, string | number>): string;
}

function createExportTranslator(locale: SupportedLocale | string | undefined): ExportTranslator {
  const norm = normalizeLocale(locale, "en");
  return (key, params) => t(norm, key, params);
}

function buildEntries(
  state: LibraryExportState,
  opts: LibraryExportOptions = {},
): {
  saved: LibraryExportEntry[];
  skipped: LibraryExportEntry[];
} {
  const allDecisions = Object.values(state.decisions ?? {}).sort((a, b) =>
    (b.decidedAt ?? "").localeCompare(a.decidedAt ?? ""),
  );
  const toEntry = (decision: Decision): LibraryExportEntry => {
    const repo = state.repos?.[decision.repo];
    const savedAt = typeof decision.decidedAt === "string" ? decision.decidedAt : "";
    const overriddenSummary = opts.summaries?.[decision.repo];
    const description = cleanWhitespace(
      overriddenSummary ||
        repo?.description ||
        state.summaries?.[decision.repo] ||
        state.briefs?.[decision.repo]?.oneLiner ||
        "",
    );
    return {
      decision,
      repo,
      repoFullName: decision.repo,
      url: repo?.htmlUrl || `https://github.com/${decision.repo}`,
      stars: typeof repo?.stars === "number" ? repo.stars : null,
      language: repo?.language ?? "",
      description,
      sources: collectSourcesForRepo(state, decision.repo),
      savedDate: savedAt ? savedAt.slice(0, 10) : "",
      note: typeof decision.note === "string" ? decision.note.trim() : "",
      tags: Array.isArray(decision.tags)
        ? decision.tags.map((tag) => tag.trim()).filter(Boolean)
        : [],
    };
  };
  return {
    saved: applyRepoFilter(
      allDecisions.filter((d) => d.decision === "keep").map(toEntry),
      opts.savedRepos,
    ),
    skipped: applyRepoFilter(
      allDecisions.filter((d) => d.decision === "skip").map(toEntry),
      opts.skippedRepos,
    ),
  };
}

/**
 * Localized reason text for a decision.
 *
 * Preset reasons are stored as a code and translated for the export locale;
 * free-text reasons are exported verbatim.
 */
function formatSkipReason(decision: Decision, tr: ExportTranslator): string {
  if (decision.reasonCode) {
    const key = SKIP_REASON_MESSAGE_KEYS[decision.reasonCode];
    if (key) return ` — ${cleanWhitespace(tr(key))}`;
  }
  return decision.reason ? ` — ${cleanWhitespace(decision.reason)}` : "";
}


/** Placeholder shown when a field has no value. */
const EMPTY_FIELD = "—";

function formatEntryMarkdown(
  entry: LibraryExportEntry,
  tr: ExportTranslator,
): string[] {
  const lines: string[] = [];
  lines.push(`### [${entry.repoFullName}](${entry.url})`);
  lines.push("");
  lines.push(
    `- ${tr("library.export.field.stars", {
      value: typeof entry.stars === "number" ? entry.stars.toLocaleString("en-US") : EMPTY_FIELD,
    })}`,
  );
  lines.push(
    `- ${tr("library.export.field.language", {
      value: entry.language.trim() || EMPTY_FIELD,
    })}`,
  );
  if (entry.description) {
    lines.push(`- ${tr("library.export.field.description", { value: entry.description })}`);
  }
  lines.push(
    `- ${tr("library.export.field.starredBy", {
      value: entry.sources.length
        ? entry.sources.map((login) => `@${login}`).join(", ")
        : EMPTY_FIELD,
    })}`,
  );
  lines.push(
    `- ${tr("library.export.field.saved", {
      value: entry.savedDate || tr("library.export.undated"),
    })}`,
  );
  if (entry.note) {
    lines.push(`- ${tr("library.export.field.note", { value: entry.note.replace(/\s+/g, " ") })}`);
  }
  if (entry.tags.length > 0) {
    lines.push(
      `- ${tr("library.export.field.tags", {
        value: entry.tags.map((tag) => `#${tag}`).join(" "),
      })}`,
    );
  }
  lines.push("");
  return lines;
}

/**
 * Portable Markdown digest for the saved library, grouped by decision date.
 * Includes stars, language, description, tastemaker sources, notes, tags, and skipped stats.
 * Headings and field labels follow the requested UI locale.
 */
export function formatLibraryMarkdownDigest(
  state: LibraryExportState,
  opts: LibraryExportOptions = {},
): string {
  const tr = createExportTranslator(opts.locale);
  const date = resolveHeaderDate(opts);
  const { saved, skipped } = buildEntries(state, opts);
  const languages = new Set(
    saved.map((entry) => entry.language.trim()).filter(Boolean),
  );
  const tags = new Set(saved.flatMap((entry) => entry.tags));
  const sources = new Set(saved.flatMap((entry) => entry.sources.map((s) => s.toLowerCase())));

  const lines: string[] = [
    `# ${tr("library.export.digestTitle")} — ${date}`,
    "",
    `## ${tr("library.export.summary")}`,
    "",
    `- ${tr("library.export.savedRepositories", { count: saved.length })}`,
    `- ${tr("library.export.skippedRepositories", { count: skipped.length })}`,
    `- ${tr("library.export.languages", { count: languages.size })}`,
    `- ${tr("library.export.tags", { count: tags.size })}`,
    `- ${tr("library.export.starSources", { count: sources.size })}`,
    "",
  ];

  if (saved.length === 0) {
    lines.push(tr("library.export.noSaved"), "");
  } else {
    const groups = new Map<string, LibraryExportEntry[]>();
    for (const entry of saved) {
      const group = groups.get(entry.savedDate) ?? [];
      group.push(entry);
      groups.set(entry.savedDate, group);
    }
    const dates = Array.from(groups.keys()).sort((a, b) => {
      if (a === b) return 0;
      // Undated entries (empty key) always come last.
      if (!a) return 1;
      if (!b) return -1;
      return b.localeCompare(a);
    });
    for (const groupDate of dates) {
      lines.push(`## ${groupDate || tr("library.export.undated")}`, "");
      for (const entry of groups.get(groupDate) ?? []) {
        lines.push(...formatEntryMarkdown(entry, tr));
      }
    }
  }

  if (opts.includeSkippedDetails && skipped.length > 0) {
    lines.push(`## ${tr("library.export.skippedHeading")}`, "");
    for (const entry of skipped) {
      const reason = formatSkipReason(entry.decision, tr);
      lines.push(`- [${entry.repoFullName}](${entry.url})${reason}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Awesome-list style snippet for saved repositories:
 * `- [owner/repo](url) - description`
 */
export function formatAwesomeListSnippet(
  state: LibraryExportState,
  opts: LibraryExportOptions = {},
): string {
  const { saved } = buildEntries(state, opts);
  return saved
    .map((entry) => {
      const description = cleanWhitespace(entry.description);
      return description
        ? `- [${entry.repoFullName}](${entry.url}) - ${description}`
        : `- [${entry.repoFullName}](${entry.url})`;
    })
    .join("\n");
}
