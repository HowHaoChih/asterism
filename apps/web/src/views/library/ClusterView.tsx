import { useMemo, useState, type ReactNode } from "react";
import { Columns, Star } from "@phosphor-icons/react";
import {
  clusterSimilarRepos,
  type Repo,
  type RepoCluster,
  type StarEvent,
  type Tastemaker,
} from "@asterism/core";
import { StarChartEmpty } from "../../components/StarChartEmpty";
import { formatStars, languageColor } from "../../lib/format";
import { CompareDialog } from "./CompareDialog";
import { LibraryEmpty } from "./LibraryEmpty";
import { isStale, type LibraryEntry, type Translate } from "./model";

const COLLAPSED_SIZE = 5;

function clusterTitle(cluster: RepoCluster, byName: ReadonlyMap<string, LibraryEntry>): string {
  if (cluster.labelTerms.length > 0) return cluster.labelTerms.join(" · ");
  return byName.get(cluster.representative)?.star.language || cluster.representative;
}

function ClusterCard({
  tr,
  cluster,
  byName,
  onOpen,
  onCompare,
}: {
  tr: Translate;
  cluster: RepoCluster;
  byName: ReadonlyMap<string, LibraryEntry>;
  onOpen: (fullName: string) => void;
  onCompare: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const members = expanded ? cluster.repos : cluster.repos.slice(0, COLLAPSED_SIZE);
  const hidden = cluster.repos.length - members.length;
  const languages = Array.from(
    new Set(cluster.repos.map((name) => byName.get(name)?.star.language).filter(Boolean)),
  ).slice(0, 3);

  return (
    <article data-testid="library-cluster" className="card-surface flex min-w-0 flex-col">
      <header className="flex items-baseline justify-between gap-3 px-4 pb-2.5 pt-3.5">
        <div className="min-w-0">
          <h2 className="heading-section m-0 truncate">{clusterTitle(cluster, byName)}</h2>
          <p className="m-0 mt-0.5 truncate text-[12px] text-[var(--ink-muted)]">
            {languages.join(" · ")}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 text-[12px] tabular text-[var(--ink-muted)]">
          {tr("library.count", { count: cluster.repos.length })}
          <button
            type="button"
            onClick={onCompare}
            className="btn-secondary library-tool library-tool-sm"
            style={{ paddingInline: 8, fontSize: 12 }}
          >
            <Columns size={13} weight="regular" />
            {tr("library.compare.action")}
          </button>
        </span>
      </header>
      <ul className="m-0 list-none divide-x-0 divide-y divide-solid divide-[var(--divider)] border-0 border-t border-solid border-[var(--divider)] p-0">
        {members.map((fullName) => {
          const star = byName.get(fullName)?.star;
          if (!star) return null;
          const stale = isStale(star);
          const color = star.archived
            ? "var(--status-danger)"
            : stale
              ? "var(--status-warn)"
              : "var(--ink-muted)";
          return (
            <li key={fullName} className="px-4 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpen(fullName)}
                  title={fullName}
                  className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono-code text-[13px] font-medium text-[var(--ink)] hover:underline"
                >
                  {fullName}
                </button>
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] tabular text-[var(--ink-secondary)]">
                  <Star size={12} weight="fill" />
                  {star.stars === null ? "-" : formatStars(star.stars)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] tabular text-[var(--ink-muted)]">
                {star.language && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: languageColor(star.language) }}
                    />
                    {star.language}
                  </span>
                )}
                <span style={{ color }}>
                  {star.archived
                    ? tr("library.health.statusArchived")
                    : star.pushedAt && tr("library.pushedOn", { date: star.pushedAt.slice(0, 10) })}
                </span>
                <span>{tr(`library.stage.${star.usageStatus}`)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="btn-ghost library-tool library-tool-sm m-1.5"
          style={{ paddingInline: 10, fontSize: 12 }}
        >
          {tr("library.cluster.more", { count: hidden })}
        </button>
      )}
    </article>
  );
}

const NO_TASTEMAKERS: readonly Tastemaker[] = [];

interface ClusterViewProps {
  tr: Translate;
  entries: readonly LibraryEntry[];
  repos: Record<string, Repo>;
  events: readonly StarEvent[];
  /** Read when a comparison opens; the list itself does not depend on it. */
  getTastemakers?: () => readonly Tastemaker[];
  /** Repositories matching the search; groups without one are hidden. Null shows every group. */
  matching: ReadonlySet<string> | null;
  onOpen: (fullName: string) => void;
  /** Shown when the search leaves no group. */
  clearSearch?: ReactNode;
}

/** Groups of repositories that solve a similar problem, for comparing and pruning. */
export function ClusterView({
  tr,
  entries,
  repos,
  events,
  getTastemakers,
  matching,
  onOpen,
  clearSearch,
}: ClusterViewProps) {
  const [comparing, setComparing] = useState<{
    title: string;
    repos: Repo[];
    tastemakers: readonly Tastemaker[];
  } | null>(null);
  const byName = useMemo(() => new Map(entries.map((entry) => [entry.fullName, entry])), [entries]);
  const clusters = useMemo(() => {
    const known = entries.flatMap(({ fullName }) => {
      const repo = repos[fullName];
      return repo ? [[fullName, repo] as const] : [];
    });
    return clusterSimilarRepos(Object.fromEntries(known));
  }, [entries, repos]);
  const shown = matching
    ? clusters.filter((cluster) => cluster.repos.some((name) => matching.has(name)))
    : clusters;

  if (clusters.length === 0) {
    return (
      <StarChartEmpty
        variant="clusters"
        title={tr("library.cluster.emptyTitle")}
        description={tr("library.cluster.emptyBody")}
      />
    );
  }
  if (shown.length === 0) {
    return (
      <LibraryEmpty
        title={tr("library.saved.emptyQueryTitle")}
        body={tr("library.saved.emptyQueryBody")}
        action={clearSearch}
      />
    );
  }
  return (
    <div>
      <p className="m-0 mb-4 text-[13px] text-[var(--ink-muted)]">
        {tr("library.cluster.summary", {
          groups: shown.length,
          repos: shown.reduce((sum, cluster) => sum + cluster.repos.length, 0),
        })}
      </p>
      <div className="grid items-start gap-3 md:grid-cols-2">
        {shown.map((cluster) => (
          <ClusterCard
            key={cluster.representative}
            tr={tr}
            cluster={cluster}
            byName={byName}
            onOpen={onOpen}
            onCompare={() =>
              setComparing({
                title: clusterTitle(cluster, byName),
                repos: cluster.repos.flatMap((name) => repos[name] ?? []),
                tastemakers: getTastemakers?.() ?? NO_TASTEMAKERS,
              })
            }
          />
        ))}
      </div>
      {comparing && (
        <CompareDialog tr={tr} events={events} {...comparing} onClose={() => setComparing(null)} />
      )}
    </div>
  );
}
