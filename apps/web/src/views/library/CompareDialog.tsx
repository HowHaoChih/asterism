import { Suspense, lazy, useMemo, useState, type ReactNode } from "react";
import {
  compareRepos,
  normalizeLocale,
  type Repo,
  type RepoComparisonRow,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import { TabList, tabPanelProps } from "../../components/TabList";
import { AvatarStack } from "../../components/UserAvatar";
import type { MessageKey } from "../../i18n";
import { formatStars } from "../../lib/format";
import { isBlankRepo } from "../../store/quickCapture";
import { CompareExportBar } from "./CompareExportBar";
import { LibraryDialog } from "./LibraryDialog";
import type { Translate } from "./model";
import { useMediaQuery } from "./useMediaQuery";

/** The scoring engine and its panel load when the tab is opened. */
const CompareScorecard = lazy(() =>
  import("./CompareScorecard").then((m) => ({ default: m.CompareScorecard })),
);

const MAX_COMPARED = 6;
/** Where mobile.css makes the dialog a page: one column there. */
const PAGE_QUERY = "(max-width: 47.99rem)";

type CompareTab = "matrix" | "scorecard";

const TAB_COPY: Record<SupportedLocale, Record<CompareTab, string>> = {
  "zh-TW": { matrix: "並排比較", scorecard: "加權評分與 ADR 決策" },
  "zh-CN": { matrix: "并排比较", scorecard: "加权评分与 ADR 决策" },
  en: { matrix: "Side by side", scorecard: "Weighted score and ADR" },
  ja: { matrix: "並べて比較", scorecard: "加重スコアと ADR" },
  ko: { matrix: "나란히 비교", scorecard: "가중 점수와 ADR" },
};

interface Dimension {
  key: "stars" | "freshness" | "license" | "topics" | "curators";
  /** Omit for dimensions nobody can win. */
  best?: { label: MessageKey; wins: (row: RepoComparisonRow) => boolean };
  render: (row: RepoComparisonRow) => ReactNode;
}

interface CompareDialogProps {
  tr: Translate;
  title: string;
  /** The repositories of one group. */
  repos: readonly Repo[];
  events: readonly StarEvent[];
  tastemakers: readonly Tastemaker[];
  onClose: () => void;
}

/** One column per repository, one row per dimension, with a badge on the best values. */
export function CompareDialog({
  tr,
  title,
  repos,
  events,
  tastemakers,
  onClose,
}: CompareDialogProps) {
  // The store keeps the document language in step with the UI language.
  const locale = normalizeLocale(document.documentElement.lang, "en");
  const [tab, setTab] = useState<CompareTab>("matrix");
  const phone = useMediaQuery(PAGE_QUERY);
  /** Once opened, the scorecard stays mounted, so its preset and title survive a tab change. */
  const [scored, setScored] = useState(false);
  const matrix = useMemo(
    () =>
      compareRepos(
        [...repos].sort((a, b) => b.stars - a.stars),
        { events, tastemakers, maxRepos: MAX_COMPARED },
      ),
    [events, repos, tastemakers],
  );
  // The matrix reports logins in lower case.
  const people = useMemo(
    () => new Map(tastemakers.map((person) => [person.login.toLowerCase(), person])),
    [tastemakers],
  );
  const { rows, commonTopics } = matrix;
  const exportRepos = useMemo(() => {
    const byName = new Map(repos.map((repo) => [repo.fullName, repo]));
    return matrix.rows.map((row) => {
      const repo = byName.get(row.fullName);
      return {
        fullName: row.fullName,
        url: repo?.htmlUrl,
        description: repo?.description,
        language: row.language,
        license: row.license,
        stars: repo && isBlankRepo(repo) ? undefined : row.stars,
        pushedAt: repo?.pushedAt,
        archived: repo?.archived,
        topics: row.topics,
        curators: row.endorsedBy.map((login) => people.get(login)?.login ?? login),
      };
    });
  }, [matrix, people, repos]);
  const candidates = useMemo(
    () =>
      exportRepos.map((repo) => ({
        fullName: repo.fullName,
        description: repo.description,
        stars: repo.stars,
        pushedAt: repo.pushedAt,
        archived: repo.archived,
        licenseSpdx: repo.license,
        topics: repo.topics,
        curatorCount: repo.curators.length,
      })),
    [exportRepos],
  );

  const dimensions: Dimension[] = [
    {
      key: "stars",
      best: {
        label: "library.compare.best.stars",
        wins: (row) => row.differentiators.includes("highest_stars"),
      },
      render: (row) => <span className="tabular">{formatStars(row.stars)}</span>,
    },
    {
      key: "freshness",
      best: {
        label: "library.compare.best.freshness",
        wins: (row) => row.differentiators.includes("most_recent_push"),
      },
      render: (row) => (
        <>
          {tr(
            row.daysSinceLastPush < 0 && row.freshnessTier !== "archived"
              ? "library.compare.unknown"
              : `library.compare.freshness.${row.freshnessTier}`,
          )}
          {row.daysSinceLastPush >= 0 && (
            <span className="block tabular text-[var(--ink-muted)]">
              {row.daysSinceLastPush === 0
                ? tr("drawer.track.end")
                : tr("library.health.daysAgo", { days: row.daysSinceLastPush })}
            </span>
          )}
        </>
      ),
    },
    {
      key: "license",
      best: {
        label: "library.compare.best.license",
        wins: (row) =>
          row.freshnessTier !== "archived" && row.differentiators.includes("permissive_license"),
      },
      render: (row) => (
        <>
          {tr(`library.compare.license.${row.licenseCategory}`)}
          {row.license && <span className="block text-[var(--ink-muted)]">{row.license}</span>}
        </>
      ),
    },
    {
      key: "topics",
      render: (row) => (row.uniqueTopics.length > 0 ? row.uniqueTopics.join(", ") : "-"),
    },
    {
      key: "curators",
      best: {
        label: "library.compare.best.curators",
        wins: (row) => row.differentiators.includes("top_tastemaker_pick"),
      },
      render: (row) =>
        row.endorsedBy.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 tabular">
            <AvatarStack
              size={18}
              items={row.endorsedBy.map((login) => {
                const person = people.get(login);
                return { login: person?.login ?? login, avatarUrl: person?.avatarUrl };
              })}
            />
            {row.endorsedBy.length}
          </span>
        ) : (
          "-"
        ),
    },
  ];

  const headCell =
    "sticky left-0 w-[104px] bg-[var(--surface-elevated)] py-2.5 pr-3 text-left align-top text-[12px] font-medium text-[var(--ink-muted)]";

  return (
    <LibraryDialog
      tr={tr}
      title={tr("library.compare.title", { name: title })}
      testId="library-compare-dialog"
      mobile="page"
      maxWidth={`min(${Math.max(560, 216 + rows.length * 232)}px, 90vw)`}
      onClose={onClose}
    >
      <TabList
        ariaLabel={tr("library.compare.title", { name: title })}
        activeId={tab}
        onSelect={(next) => {
          setTab(next);
          if (next === "scorecard") setScored(true);
        }}
        panelIdPrefix="compare"
        className="mb-4 flex flex-wrap gap-x-4 border-0 border-b border-solid border-[var(--divider)]"
        items={(["matrix", "scorecard"] as const).map((id) => ({ id, label: TAB_COPY[locale][id] }))}
      />
      <div {...tabPanelProps("compare", "matrix")} hidden={tab !== "matrix"}>
        <CompareExportBar
          tr={tr}
          title={tr("library.compare.title", { name: title })}
          repos={exportRepos}
        />
        {(commonTopics.length > 0 || repos.length > rows.length) && (
          <p className="m-0 mb-3 text-[12.5px] text-[var(--ink-muted)]">
            {[
              commonTopics.length > 0 &&
                tr("library.compare.common", { topics: commonTopics.join(", ") }),
              repos.length > rows.length && tr("library.compare.limited", { count: rows.length }),
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
        {phone ? (
          <ul className="m-0 list-none divide-x-0 divide-y divide-solid divide-[var(--border-strong)] p-0" data-testid="compare-cards">
            {rows.map((row) => (
              <li key={row.fullName} className="py-3 first:pt-0">
                <h3 className="m-0 mb-1 break-words font-mono-code text-[13px]">{row.fullName}</h3>
                <dl className="m-0">
                  {dimensions.map(({ key, best, render }) => {
                    const winners = best ? rows.filter(best.wins) : [];
                    return (
                      <div
                        key={key}
                        data-testid={`compare-${key}`}
                        className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 py-1.5"
                      >
                        <dt className="text-[12px] text-[var(--ink-muted)]">{tr(`library.compare.dim.${key}`)}</dt>
                        <dd className="m-0 break-words">
                          {render(row)}
                          {best && winners.includes(row) && winners.length < rows.length && (
                            <span className="badge-subtle mt-1 block w-fit">{tr(best.label)}</span>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label={tr("library.compare.title", { name: title })}
            className="max-h-[min(24dvh,240px)] overflow-auto overscroll-contain"
          >
            <table
              className="w-full table-fixed border-separate border-spacing-0 text-[12.5px]"
              style={{ minWidth: 160 + rows.length * 232 }}
            >
              <thead>
                <tr>
                  <td
                    aria-hidden="true"
                    className={`${headCell} sticky top-0 z-30`}
                  />
                  {rows.map((row) => (
                    <th
                      key={row.fullName}
                      scope="col"
                      className="sticky top-0 z-20 break-words bg-[var(--surface-elevated)] py-2.5 pr-4 text-left align-top font-mono-code font-medium"
                    >
                      <span className="block text-[11.5px] font-normal text-[var(--ink-muted)]">
                        {row.fullName.split("/")[0]}/
                      </span>
                      {row.fullName.split("/")[1]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dimensions.map(({ key, best, render }) => {
                  const winners = best ? rows.filter(best.wins) : [];
                  return (
                    <tr
                      key={key}
                      data-testid={`compare-${key}`}
                      className="border-0 border-t border-solid border-[var(--divider)]"
                    >
                      <th scope="row" className={`${headCell} z-20`}>
                        {tr(`library.compare.dim.${key}`)}
                      </th>
                      {rows.map((row) => (
                        <td key={row.fullName} className="break-words py-2.5 pr-4 align-top">
                          {render(row)}
                          {/* A dimension everybody wins separates nobody. */}
                          {best && winners.includes(row) && winners.length < rows.length && (
                            <span className="badge-subtle mt-1 block w-fit">
                              {tr(best.label)}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div {...tabPanelProps("compare", "scorecard")} hidden={tab !== "scorecard"}>
        {scored && (
          <Suspense fallback={null}>
            <CompareScorecard locale={locale} title={title} candidates={candidates} />
          </Suspense>
        )}
      </div>
    </LibraryDialog>
  );
}
