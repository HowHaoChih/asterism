import type { Repo, SupportedLocale, TriageBrief } from "@asterism/core";
import { t } from "../../i18n";
import { formatStars } from "../../lib/format";

export interface ShareCardInput {
  repo: Repo;
  starredBy: Array<{ login: string }>;
  summary?: string | null;
  brief?: TriageBrief | null;
  locale: SupportedLocale;
}

function oneLine(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** Compact Markdown snippet for sharing a repository with its attribution. */
export function formatRepoShareMarkdown({
  repo,
  starredBy,
  summary,
  brief,
  locale,
}: ShareCardInput): string {
  const meta = [`★ ${formatStars(repo.stars)}`, repo.language].filter(Boolean).join(" · ");
  const lines = [`**[${repo.fullName}](${repo.htmlUrl})** · ${meta}`];

  const lead = oneLine(summary) || oneLine(brief?.oneLiner) || oneLine(repo.description);
  if (lead) lines.push("", lead);

  const highlight = oneLine(brief?.highlights[0]);
  if (highlight && highlight !== lead) lines.push("", `- ${highlight}`);

  const handles = [...new Set(starredBy.map((s) => s.login))].map((login) => `@${login}`);
  if (handles.length > 0) {
    lines.push("", t(locale, "share.via", { handles: handles.join(", ") }));
  }
  return lines.join("\n");
}
