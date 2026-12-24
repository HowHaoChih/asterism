import { Suspense, lazy, useId, useMemo, useState } from "react";
import {
  compareRepos,
  type Repo,
  type ScorecardCandidateInput,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import { MIN_SIMILARITY, findSimilarInLibrary } from "../lib/similarInLibrary";
import { isBlankRepo } from "../store/quickCapture";

/** The scoring engine and its panel load when the section is opened. */
const CompareScorecard = lazy(() =>
  import("../views/library/CompareScorecard").then((m) => ({ default: m.CompareScorecard })),
);

const COPY: Record<
  SupportedLocale,
  { title: string; intro: string; show: string; hide: string; alone: string; unsynced: string }
> = {
  "zh-TW": {
    title: "選型評分與決策紀錄",
    intro: "和我的清單中最相似的專案比較五個面向，並匯出 ADR 決策紀錄。",
    show: "展開評分",
    hide: "收合評分",
    alone: "我的清單裡沒有夠相似的專案，因此只列出這個專案自己的分數。",
    unsynced: "部分專案的授權尚未取得，暫以未知授權計分；連接 GitHub 並同步後會更新。",
  },
  "zh-CN": {
    title: "选型评分与决策记录",
    intro: "和我的清单中最相似的项目比较五个方面，并导出 ADR 决策记录。",
    show: "展开评分",
    hide: "收起评分",
    alone: "我的清单里没有足够相似的项目，因此只列出这个项目自己的分数。",
    unsynced: "部分项目的授权尚未取得，暂按未知授权计分；连接 GitHub 并同步后会更新。",
  },
  en: {
    title: "Scorecard and decision record",
    intro:
      "Compare five aspects with the most similar projects in your library, and export the decision as an ADR.",
    show: "Show the scores",
    hide: "Hide the scores",
    alone: "No project in your library is similar enough, so only this project is scored.",
    unsynced:
      "The license of some projects is not known yet and is scored as unknown. Connect GitHub and sync to update it.",
  },
  ja: {
    title: "選定スコアと決定記録",
    intro: "マイリストの中で最も近いプロジェクトと 5 つの観点で比較し、ADR として書き出せます。",
    show: "スコアを表示",
    hide: "スコアを閉じる",
    alone: "マイリストに十分近いプロジェクトがないため、このプロジェクトのスコアだけを表示しています。",
    unsynced:
      "一部のプロジェクトはライセンスが未取得のため、不明として採点しています。GitHub に接続して同期すると更新されます。",
  },
  ko: {
    title: "선정 점수와 결정 기록",
    intro: "내 목록에서 가장 비슷한 프로젝트와 다섯 가지 측면을 비교하고 ADR로 내보냅니다.",
    show: "점수 보기",
    hide: "점수 접기",
    alone: "내 목록에 충분히 비슷한 프로젝트가 없어 이 프로젝트의 점수만 표시합니다.",
    unsynced:
      "일부 프로젝트는 라이선스를 아직 가져오지 못해 알 수 없음으로 채점했습니다. GitHub에 연결해 동기화하면 갱신됩니다.",
  },
};

interface DecisionScorecardSectionProps {
  repo: Repo;
  /** Every known repo. Without it the project is scored on its own. */
  repos?: Record<string, Repo>;
  /** `repoKey` of each starred or kept repo; only these are alternatives. */
  libraryRepos?: ReadonlySet<string>;
  events: readonly StarEvent[];
  tastemakers: readonly Tastemaker[];
  locale: SupportedLocale;
}

/** The project and its closest alternatives, best match first. */
function withAlternatives(
  repo: Repo,
  repos: Record<string, Repo> | undefined,
  library: ReadonlySet<string> | undefined,
): Repo[] {
  const similar = repos ? findSimilarInLibrary(repo.fullName, repos, library) : [];
  return [
    repo,
    ...similar
      .filter(({ item, similarity }) => similarity >= MIN_SIMILARITY && !isBlankRepo(item))
      .map(({ item }) => item),
  ];
}

/** The scorecard of one repository against its library, folded until the reader asks for it. */
export function DecisionScorecardSection({
  repo,
  repos,
  libraryRepos,
  events,
  tastemakers,
  locale,
}: DecisionScorecardSectionProps) {
  const [expanded, setExpanded] = useState(false);
  /** Once opened, the scorecard stays mounted, so its preset and title survive folding. */
  const [opened, setOpened] = useState(false);
  const titleId = useId();
  const panelId = `${titleId}-panel`;
  // Ranking reads every known repo, so nothing is compared before the first opening.
  const compared = useMemo(
    () => (opened ? withAlternatives(repo, repos, libraryRepos) : []),
    [opened, repo, repos, libraryRepos],
  );
  // The same public facts as in the comparison dialog, so both give a project the same score.
  // Notes and tags are never handed over.
  const candidates = useMemo<ScorecardCandidateInput[]>(() => {
    const byName = new Map(compared.map((item) => [item.fullName, item]));
    return compareRepos(compared, { events, tastemakers }).rows.map((row) => {
      const item = byName.get(row.fullName);
      return {
        fullName: row.fullName,
        description: item?.description,
        stars: row.stars,
        pushedAt: item?.pushedAt,
        archived: item?.archived,
        licenseSpdx: row.license,
        topics: row.topics,
        curatorCount: row.endorsedBy.length,
      };
    });
  }, [compared, events, tastemakers]);
  const copy = COPY[locale] ?? COPY.en;
  // GitHub reports the license together with the homepage; without both nobody asked yet.
  const unsynced = compared.some((item) => !item.license && item.homepage === undefined);

  const toggle = () => {
    setOpened(true);
    setExpanded(!expanded);
  };

  return (
    <div data-testid="decision-scorecard-section" lang={COPY[locale] ? locale : "en"}>
      <div className="card-surface flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 py-4 sm:px-5">
        <div className="min-w-0 grow basis-[220px]">
          <h3 id={titleId} className="m-0 text-[13px] font-semibold text-[var(--ink)]">
            {copy.title}
          </h3>
          <p className="m-0 mt-0.5 text-[12px] text-[var(--ink-muted)]">{copy.intro}</p>
        </div>
        <button
          type="button"
          data-testid="scorecard-toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={`${expanded ? copy.hide : copy.show} — ${copy.title}`}
          onClick={toggle}
          className="btn-ghost shrink-0"
          style={{ padding: "6px 12px", minHeight: 24 }}
        >
          {expanded ? copy.hide : copy.show}
        </button>
      </div>
      <div id={panelId} hidden={!expanded}>
        {opened && (
          <div className="mt-3">
            {(compared.length === 1 || unsynced) && (
              <div
                data-testid="scorecard-data-note"
                className="mb-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
              >
                {compared.length === 1 && (
                  <p data-testid="scorecard-alone" className="m-0">
                    {copy.alone}
                  </p>
                )}
                {unsynced && (
                  <p data-testid="scorecard-unsynced" className="m-0">
                    {copy.unsynced}
                  </p>
                )}
              </div>
            )}
            <Suspense fallback={<div aria-hidden="true" className="min-h-[480px]" />}>
              <CompareScorecard
                embedded
                locale={locale}
                title={compared.map((item) => item.fullName.split("/")[1]).join(" / ")}
                candidates={candidates}
              />
            </Suspense>
          </div>
        )}
      </div>
    </div>
  );
}
