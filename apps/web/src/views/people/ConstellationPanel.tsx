import type { Ref } from "react";
import { ArrowLeft, ArrowUpRight, CrosshairSimple, PushPin } from "@phosphor-icons/react";
import type { Tastemaker } from "@asterism/core";
import { UserAvatar } from "../../components/UserAvatar";
import type { ConstellationCopy } from "./constellationCopy";
import { ME_NODE_ID, type ConstellationEdge, type ConstellationNode } from "./constellationLayout";

type OpenRepo = (repo: string) => void;

function repoUrl(repo: string): string {
  return `https://github.com/${repo.split("/").map(encodeURIComponent).join("/")}`;
}

function RepoLink({ repo, onOpenRepo }: { repo: string; onOpenRepo?: OpenRepo }) {
  const name = <span className="min-w-0 truncate">{repo}</span>;
  return onOpenRepo ? (
    <button type="button" title={repo} className="cg-repo cg-row" onClick={() => onOpenRepo(repo)}>
      {name}
    </button>
  ) : (
    <a
      href={repoUrl(repo)}
      title={repo}
      target="_blank"
      rel="noopener noreferrer"
      className="cg-repo cg-row"
    >
      {name}
      <ArrowUpRight size={12} className="shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
    </a>
  );
}

/** At rest: who is closest to the user, each with one repository to start from. */
export function ClosestStars({
  copy,
  nodes,
  overlaps,
  people,
  onHover,
  onPick,
  onOpenRepo,
}: {
  copy: ConstellationCopy;
  nodes: readonly ConstellationNode[];
  /** Per login: how many repositories they share with the user. */
  overlaps: ReadonlyMap<string, number>;
  people: ReadonlyMap<string, Tastemaker>;
  onHover: (login: string | null) => void;
  onPick: (login: string) => void;
  onOpenRepo?: OpenRepo;
}) {
  return (
    <>
      <h3 className="cg-heading cg-rest-title">{copy.closest}</h3>
      <ol className="cg-closest" data-testid="constellation-closest">
        {nodes.map((node) => {
          const person = people.get(node.login);
          return (
            <li
              key={node.login}
              onMouseEnter={() => onHover(node.login)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(node.login)}
              onBlur={() => onHover(null)}
            >
              <button type="button" className="cg-row cg-person" onClick={() => onPick(node.login)}>
                <UserAvatar login={node.login} avatarUrl={person?.avatarUrl} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold leading-[18px]">
                    {person?.displayName?.trim() || node.login}
                  </span>
                  <span className="tabular block text-[11.5px] leading-4 text-[var(--ink-muted)]">
                    {copy.overlapAndKept(overlaps.get(node.login) ?? 0, node.keptCount)}
                  </span>
                </span>
              </button>
              {node.topRepos[0] && <RepoLink repo={node.topRepos[0]} onOpenRepo={onOpenRepo} />}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** One person: their numbers, their repositories, and everybody they share stars with. */
export function PersonCard({
  copy,
  node,
  overlap,
  avatarUrl,
  edges,
  pinned,
  onFocus,
  onOpenRepo,
  onOpenEdge,
}: {
  copy: ConstellationCopy;
  node: ConstellationNode;
  /** How many repositories they share with the user. */
  overlap: number;
  avatarUrl?: string;
  /** Every line of this person, the one to the user first. */
  edges: readonly ConstellationEdge[];
  pinned: boolean;
  onFocus: () => void;
  onOpenRepo?: OpenRepo;
  onOpenEdge: (id: string) => void;
}) {
  const peers = edges.filter((edge) => edge.kind === "consensus").length;
  return (
    <>
      <div className="cg-section">
        <div className="flex items-center gap-2">
          <UserAvatar login={node.login} avatarUrl={avatarUrl} size={24} />
          <a
            href={`https://github.com/${encodeURIComponent(node.login)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono-code min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink)] no-underline hover:underline"
          >
            @{node.login}
          </a>
          {pinned && (
            <PushPin
              size={12}
              weight="fill"
              className="shrink-0 text-[var(--ink-muted)]"
              aria-label={copy.pinned}
              role="img"
            />
          )}
          <button
            type="button"
            className="btn-ghost h-6 w-6 shrink-0"
            style={{ padding: 0 }}
            aria-label={copy.focus}
            title={copy.focus}
            onClick={onFocus}
            data-testid="constellation-focus"
          >
            <CrosshairSimple size={14} />
          </button>
        </div>
        <dl className="cg-stats">
          {(
            [
              [copy.overlap, overlap],
              [copy.kept, node.keptCount],
              [copy.consensus, node.consensusCount],
              [copy.stars, node.totalStars],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col-reverse">
              <dt className="truncate text-[11.5px] leading-4 text-[var(--ink-muted)]">{label}</dt>
              <dd className="tabular m-0 text-[17px] font-semibold leading-5 text-[var(--ink)]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="cg-section">
        <h3 className="cg-heading">{copy.topRepos}</h3>
        {node.topRepos.length === 0 ? (
          <p className="m-0 text-[12.5px] text-[var(--ink-muted)]">{copy.noRepos}</p>
        ) : (
          <ul className="cg-list">
            {node.topRepos.map((repo) => (
              <li key={repo}>
                <RepoLink repo={repo} onOpenRepo={onOpenRepo} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {edges.length > 0 && (
        <div className="cg-section">
          <h3 className="cg-heading">{copy.linked(peers)}</h3>
          <ul className="cg-list" data-testid="constellation-peers">
            {edges.map((edge) => {
              const other = edge.source === node.login ? edge.target : edge.source;
              return (
                <li key={edge.id}>
                  <button
                    type="button"
                    className="cg-row font-mono-code"
                    data-peer={edge.id}
                    onClick={() => onOpenEdge(edge.id)}
                  >
                    <span className="min-w-0 truncate">
                      {other === ME_NODE_ID ? copy.you : `@${other}`}
                    </span>
                    <span className="tabular shrink-0 text-[var(--ink-muted)]">
                      {edge.sharedRepos.length}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

/** One line of the chart: the repositories that both ends have in common. */
export function EdgeCard({
  copy,
  edge,
  backRef,
  onBack,
  onOpenRepo,
}: {
  copy: ConstellationCopy;
  edge: ConstellationEdge;
  backRef: Ref<HTMLButtonElement>;
  onBack: () => void;
  onOpenRepo?: OpenRepo;
}) {
  const nameOf = (id: string) => (id === ME_NODE_ID ? copy.you : `@${id}`);
  const count = edge.sharedRepos.length;
  return (
    <>
      <div className="cg-section">
        <div className="flex items-start gap-1.5">
          <button
            ref={backRef}
            type="button"
            className="btn-ghost -ml-1.5 h-6 w-6 shrink-0"
            style={{ padding: 0 }}
            aria-label={copy.back}
            title={copy.back}
            onClick={onBack}
            data-testid="constellation-back"
          >
            <ArrowLeft size={14} />
          </button>
          <h3
            className="font-mono-code m-0 min-w-0 break-words pt-0.5 text-[13px] font-medium leading-5 text-[var(--ink)]"
            data-testid="constellation-pair"
          >
            {nameOf(edge.source)} × {nameOf(edge.target)}
          </h3>
        </div>
        <p className="tabular mt-1 mb-0 text-[12.5px] text-[var(--ink-secondary)]">
          {edge.kind === "affinity" ? copy.sharedWithYou(count) : copy.sharedBetween(count)}
        </p>
      </div>
      <div className="cg-section cg-shared">
        <ul className="cg-list" data-testid="constellation-shared">
          {edge.sharedRepos.map((repo) => (
            <li key={repo}>
              <RepoLink repo={repo} onOpenRepo={onOpenRepo} />
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
