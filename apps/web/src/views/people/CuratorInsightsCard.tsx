import { memo, useMemo, type ReactNode } from "react";
import {
  buildCuratorPortfolioSummary,
  type CuratorOverlapPair,
  type Decision,
  type Repo,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import { UserAvatar } from "../../components/UserAvatar";

const MAX_PAIRS = 5;
const MISSING = "—";

interface InsightsCopy {
  title: string;
  subtitle: string;
  curators: (n: number) => string;
  curator: string;
  scouts: string;
  scoutsHint: string;
  scoutsEmpty: string;
  lead: string;
  first: string;
  score: string;
  /** `value` is already signed. */
  days: (value: string) => string;
  keep: string;
  keepHint: string;
  keepEmpty: string;
  decided: string;
  keepRate: string;
  gems: string;
  gemsHint: string;
  gemsEmpty: string;
  exclusive: string;
  pairs: string;
  pairsHint: string;
  overlap: (percent: string, shared: string) => string;
  more: (n: number) => string;
  empty: string;
  /** Both names start with the visible `@login`, so voice control finds them. */
  focus: (login: string) => string;
  profile: (login: string) => string;
}

const COPY: Record<SupportedLocale, InsightsCopy> = {
  "zh-TW": {
    title: "策展人訊號洞察",
    subtitle: "誰最早發現、誰最合你的品味，以及誰與誰高度重複。",
    curators: (n) => `${n} 位策展人`,
    curator: "策展人",
    scouts: "先鋒伯樂",
    scoutsHint: "與其他策展人星標同一專案時，領先的中位天數。50 分代表不早不晚。",
    scoutsEmpty: "還沒有人明顯領先。需要兩位以上策展人星標同一專案才能比較。",
    lead: "領先",
    first: "首發/共識",
    score: "伯樂分",
    days: (value) => `${value} 天`,
    keep: "高訊噪比",
    keepHint: "收錄率經平滑處理，樣本少時會靠近 50%。",
    keepEmpty: "收錄他們星標的專案後，這裡會排出收錄率。",
    decided: "收錄/已決定",
    keepRate: "收錄率",
    gems: "獨家寶藏",
    gemsHint: "只有這位策展人星標的專案。",
    gemsEmpty: "目前沒有獨家專案。",
    exclusive: "獨家",
    pairs: "高度重疊",
    pairsHint: "比例以星標較少的一方計算，括號內是共同星標數。兩位都追蹤，新訊號有限。",
    overlap: (percent, shared) => `${percent} 重疊 (${shared})`,
    more: (n) => `另有 ${n} 組`,
    empty: "同步策展人的星標後，這裡會顯示他們的訊號品質。",
    focus: (login) => `@${login}，在本頁查看`,
    profile: (login) => `@${login}，在 GitHub 查看`,
  },
  "zh-CN": {
    title: "策展人信号洞察",
    subtitle: "谁最早发现、谁最合你的品味，以及谁与谁高度重复。",
    curators: (n) => `${n} 位策展人`,
    curator: "策展人",
    scouts: "先锋伯乐",
    scoutsHint: "与其他策展人星标同一项目时，领先的中位天数。50 分代表不早不晚。",
    scoutsEmpty: "还没有人明显领先。需要两位以上策展人星标同一项目才能比较。",
    lead: "领先",
    first: "首发/共识",
    score: "伯乐分",
    days: (value) => `${value} 天`,
    keep: "高信噪比",
    keepHint: "收录率经平滑处理，样本少时会靠近 50%。",
    keepEmpty: "收录他们星标的项目后，这里会排出收录率。",
    decided: "收录/已决定",
    keepRate: "收录率",
    gems: "独家宝藏",
    gemsHint: "只有这位策展人星标的项目。",
    gemsEmpty: "目前没有独家项目。",
    exclusive: "独家",
    pairs: "高度重叠",
    pairsHint: "比例以星标较少的一方计算，括号内是共同星标数。两位都关注，新信号有限。",
    overlap: (percent, shared) => `${percent} 重叠 (${shared})`,
    more: (n) => `另有 ${n} 组`,
    empty: "同步策展人的星标后，这里会显示他们的信号质量。",
    focus: (login) => `@${login}，在本页查看`,
    profile: (login) => `@${login}，在 GitHub 查看`,
  },
  en: {
    title: "Curator signal",
    subtitle: "Who spots projects first, whose stars you keep, and who repeats whom.",
    curators: (n) => `${n} ${n === 1 ? "curator" : "curators"}`,
    curator: "Curator",
    scouts: "Top scouts",
    scoutsHint: "Median days ahead of the other curators who starred the same repo. A score of 50 is neither early nor late.",
    scoutsEmpty: "Nobody is clearly ahead yet. It takes two or more curators starring the same repo to compare.",
    lead: "Lead",
    first: "First / shared",
    score: "Scout score",
    days: (value) => `${value}d`,
    keep: "Best signal",
    keepHint: "The keep rate is smoothed, so a small sample stays close to 50%.",
    keepEmpty: "Keep a repo they starred to rank their keep rates.",
    decided: "Kept / decided",
    keepRate: "Keep rate",
    gems: "Exclusive finds",
    gemsHint: "Repos that no other curator starred.",
    gemsEmpty: "No exclusive repos right now.",
    exclusive: "Exclusive",
    pairs: "High overlap",
    pairsHint: "Share of the curator with fewer stars; shared repos in brackets. Following both adds little that is new.",
    overlap: (percent, shared) => `${percent} overlap (${shared})`,
    more: (n) => `${n} more ${n === 1 ? "pair" : "pairs"}`,
    empty: "Sync your curators' stars to see the quality of their signal.",
    focus: (login) => `@${login}, show on this page`,
    profile: (login) => `@${login}, open on GitHub`,
  },
  ja: {
    title: "キュレーターのシグナル",
    subtitle: "誰が最初に見つけ、誰が好みに合い、誰と誰が重複しているか。",
    curators: (n) => `${n} 人`,
    curator: "ユーザー",
    scouts: "先駆者",
    scoutsHint: "同じリポジトリにスターした他の人より早かった日数の中央値。50 点は早くも遅くもない状態です。",
    scoutsEmpty: "目立って早い人はまだいません。比較には 2 人以上が同じリポジトリにスターする必要があります。",
    lead: "先行",
    first: "最初/共通",
    score: "先駆スコア",
    days: (value) => `${value}日`,
    keep: "高シグナル",
    keepHint: "保存率は平滑化しており、サンプルが少ないと 50% に近づきます。",
    keepEmpty: "この人たちがスターしたリポジトリを保存すると、保存率の順位が表示されます。",
    decided: "保存/判断済み",
    keepRate: "保存率",
    gems: "独自の発見",
    gemsHint: "他の誰もスターしていないリポジトリです。",
    gemsEmpty: "独自のリポジトリはまだありません。",
    exclusive: "独自",
    pairs: "重複が多い組",
    pairsHint: "割合はスターが少ない側が基準、括弧内は共通の件数です。両方をフォローしても新しい情報は多くありません。",
    overlap: (percent, shared) => `${percent} 重複 (${shared})`,
    more: (n) => `他 ${n} 組`,
    empty: "スターを同期すると、シグナルの質がここに表示されます。",
    focus: (login) => `@${login}、このページで表示`,
    profile: (login) => `@${login}、GitHub で開く`,
  },
  ko: {
    title: "큐레이터 신호 분석",
    subtitle: "누가 먼저 발견하고, 누가 취향에 맞고, 누가 서로 겹치는지 보여 줍니다.",
    curators: (n) => `큐레이터 ${n}명`,
    curator: "큐레이터",
    scouts: "선구자",
    scoutsHint: "같은 저장소에 스타한 다른 큐레이터보다 앞선 일수의 중앙값입니다. 50점은 빠르지도 늦지도 않은 상태입니다.",
    scoutsEmpty: "아직 뚜렷하게 앞선 사람이 없습니다. 두 명 이상이 같은 저장소에 스타해야 비교할 수 있습니다.",
    lead: "선행",
    first: "최초/공통",
    score: "선구 점수",
    days: (value) => `${value}일`,
    keep: "높은 신호",
    keepHint: "보관율은 보정된 값이며 표본이 적으면 50%에 가까워집니다.",
    keepEmpty: "이들이 스타한 저장소를 보관하면 보관율 순위가 표시됩니다.",
    decided: "보관/결정",
    keepRate: "보관율",
    gems: "단독 발견",
    gemsHint: "다른 큐레이터는 스타하지 않은 저장소입니다.",
    gemsEmpty: "아직 단독 저장소가 없습니다.",
    exclusive: "단독",
    pairs: "높은 중복",
    pairsHint: "비율은 스타가 적은 쪽 기준이며 괄호 안은 공통 저장소 수입니다. 둘 다 팔로우해도 새로운 신호는 많지 않습니다.",
    overlap: (percent, shared) => `${percent} 중복 (${shared})`,
    more: (n) => `${n}쌍 더 있음`,
    empty: "큐레이터의 스타를 동기화하면 신호 품질이 여기에 표시됩니다.",
    focus: (login) => `@${login}, 이 페이지에서 보기`,
    profile: (login) => `@${login}, GitHub에서 열기`,
  },
};

type Maybe = number | null | undefined;
const isNumber = (value: Maybe): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A whole number, or a dash for anything that is not a number. */
export function formatCount(value: Maybe): string {
  return isNumber(value) ? String(Math.round(value)) : MISSING;
}

/** 0-1 as a whole percentage. */
export function formatPercent(value: Maybe): string {
  return isNumber(value) ? `${Math.round(value * 100)}%` : MISSING;
}

/** Days ahead of the others with their sign: `+14`, `+2.5`, `0`, `-3`. From 10 days on, whole. */
export function formatLead(value: Maybe): string {
  if (!isNumber(value)) return MISSING;
  const days = Math.abs(value) < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return days > 0 ? `+${days}` : String(days === 0 ? 0 : days);
}

/** Shared part of the smaller curator: near 1 also when a short list sits inside a long one. */
const overlapShare = (pair: CuratorOverlapPair) =>
  Math.max(pair.containmentAInB, pair.containmentBInA);

export interface CuratorInsightsCardProps {
  locale: SupportedLocale;
  tastemakers: readonly Tastemaker[];
  events: readonly StarEvent[];
  repos: Record<string, Repo>;
  decisions: Record<string, Decision>;
  /** The user's own login, which never counts as a curator. */
  me?: string;
  /** Reference time. By default the moment these events were first shown. */
  now?: number;
  /** Shows a curator elsewhere on the page. Without it, names link to GitHub. */
  onSelectCurator?: (login: string) => void;
  className?: string;
}

interface Column {
  label: string;
  width: number;
}

/** One small ranking. The first column is the curator, the others are right-aligned figures. */
function Board<Row extends { login: string }>({
  id,
  title,
  hint,
  empty,
  curatorLabel,
  columns,
  rows,
  person,
  cells,
}: {
  id: string;
  title: string;
  hint: string;
  empty: string;
  curatorLabel: string;
  columns: readonly Column[];
  rows: readonly Row[];
  person: (login: string) => ReactNode;
  cells: (row: Row, index: number) => readonly ReactNode[];
}) {
  return (
    <div className="min-w-0" data-testid={`curator-${id}`}>
      <SectionHead title={title} hint={rows.length > 0 ? hint : empty} />
      {rows.length > 0 && (
        <table aria-label={title} className="mt-2 w-full table-fixed border-collapse text-left">
          <colgroup>
            <col />
            {columns.map((column) => (
              <col key={column.label} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
              <th scope="col" className="py-1 align-bottom font-medium">{curatorLabel}</th>
              {columns.map((column) => (
                <th key={column.label} scope="col" className="py-1 pl-2 text-right align-bottom font-medium">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.login} className="border-t" style={{ borderColor: "var(--divider)" }}>
                <th scope="row" className="py-1 font-normal">{person(row.login)}</th>
                {cells(row, index).map((cell, i) => (
                  <td
                    key={columns[i].label}
                    className="tabular whitespace-nowrap py-1 pl-2 text-right text-[12.5px]"
                    style={{ color: "var(--ink)" }}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function SectionHead({ title, hint }: { title: string; hint: string }) {
  return (
    <>
      <h3 className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>{title}</h3>
      <p className="mt-0.5 mb-0 text-[12px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
        {hint}
      </p>
    </>
  );
}

const Muted = ({ children }: { children: ReactNode }) => (
  <span style={{ color: "var(--ink-muted)" }}>{children}</span>
);

function ScoutScore({ score, leader }: { score: number; leader: boolean }) {
  const width = isNumber(score) ? Math.min(100, Math.max(0, score)) : 0;
  return (
    <span className="flex items-center justify-end gap-2">
      <span aria-hidden="true" className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--surface-active)]">
        <span
          data-testid="scout-bar"
          className="block h-full rounded-full"
          // Amber marks one thing per chart, here the best scout.
          style={{ width: `${width}%`, background: leader ? "var(--starlight)" : "var(--ink-secondary)" }}
        />
      </span>
      <span className="w-5 shrink-0">{formatCount(score)}</span>
    </span>
  );
}

function CuratorInsightsCardInner({
  locale,
  tastemakers,
  events,
  repos,
  decisions,
  me,
  now,
  onSelectCurator,
  className = "",
}: CuratorInsightsCardProps) {
  const copy = COPY[locale] ?? COPY.en;
  // A new clock only with new events, so a decision or a re-render never shifts the reference.
  const clock = useMemo(() => now ?? Date.now(), [now, events]);
  const summary = useMemo(
    () => buildCuratorPortfolioSummary({ tastemakers, events, decisions, repos, me, now: clock }),
    [tastemakers, events, decisions, repos, me, clock],
  );
  const pairs = useMemo(
    () => [...summary.redundantPairs].sort((a, b) => overlapShare(b) - overlapShare(a)),
    [summary],
  );
  const avatars = useMemo(
    () => new Map(tastemakers.map((t) => [t.login.trim().toLowerCase(), t.avatarUrl])),
    [tastemakers],
  );

  // Without curators the star chart above already says what to do.
  if (summary.curatorCount === 0) return null;

  const { topScouts, topKeepRate, mostUnique } = summary;
  const isEmpty = topScouts.length + topKeepRate.length + mostUnique.length + pairs.length === 0;

  const person = (login: string, withAvatar = true) => {
    const shared = {
      title: `@${login}`,
      "data-curator": login,
      className:
        "inline-flex min-h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-[var(--radius-xs)] border-0 bg-transparent p-0 text-left text-[12.5px] font-medium no-underline hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11",
      style: { color: "var(--ink)" },
      children: (
        <>
          {withAvatar && (
            // On a phone the name needs the room more than the picture does.
            <span className="flex shrink-0 @max-sm:hidden">
              <UserAvatar login={login} avatarUrl={avatars.get(login.toLowerCase())} size={20} />
            </span>
          )}
          <span className="truncate @max-sm:line-clamp-2 @max-sm:whitespace-normal @max-sm:leading-tight @max-sm:[overflow-wrap:anywhere]">
            @{login}
          </span>
        </>
      ),
    };
    return onSelectCurator ? (
      <button
        type="button"
        {...shared}
        aria-label={copy.focus(login)}
        onClick={() => onSelectCurator(login)}
      />
    ) : (
      <a
        {...shared}
        aria-label={copy.profile(login)}
        href={`https://github.com/${encodeURIComponent(login)}`}
        target="_blank"
        rel="noopener noreferrer"
      />
    );
  };

  return (
    <section className={`@container min-w-0 ${className}`} aria-label={copy.title} data-testid="curator-insights">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>{copy.subtitle}</p>
        </div>
        <span className="tabular text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
          {copy.curators(summary.curatorCount)}
        </span>
      </div>

      {isEmpty ? (
        <p
          className="card-surface m-0 px-6 py-8 text-center text-[13px]"
          style={{ color: "var(--ink-muted)" }}
          data-testid="curator-insights-empty"
        >
          {copy.empty}
        </p>
      ) : (
        <div className="card-surface px-4 py-4 sm:px-5">
          <Board
            id="scouts"
            title={copy.scouts}
            hint={copy.scoutsHint}
            empty={copy.scoutsEmpty}
            curatorLabel={copy.curator}
            columns={[
              { label: copy.lead, width: 58 },
              { label: copy.first, width: 64 },
              { label: copy.score, width: 84 },
            ]}
            rows={topScouts}
            person={person}
            cells={(card, index) => [
              isNumber(card.medianLeadDays) ? copy.days(formatLead(card.medianLeadDays)) : MISSING,
              <>
                {formatCount(card.firstMoverCount)}
                <Muted>/{formatCount(card.consensusCount)}</Muted>
              </>,
              <ScoutScore score={card.scoutScore} leader={index === 0} />,
            ]}
          />

          <div
            // Two boards side by side only where a 20 character login still fits next to the figures.
            className="mt-5 grid grid-cols-1 gap-x-8 gap-y-5 border-t pt-4 @3xl:grid-cols-2"
            style={{ borderColor: "var(--divider)" }}
          >
            <Board
              id="keep"
              title={copy.keep}
              hint={copy.keepHint}
              empty={copy.keepEmpty}
              curatorLabel={copy.curator}
              columns={[
                { label: copy.decided, width: 84 },
                { label: copy.keepRate, width: 64 },
              ]}
              rows={topKeepRate}
              person={person}
              cells={(card) => [
                <Muted>
                  {formatCount(card.keepCount)}/{formatCount(card.keepCount + card.dismissCount)}
                </Muted>,
                formatPercent(card.keepRate),
              ]}
            />
            <Board
              id="gems"
              title={copy.gems}
              hint={copy.gemsHint}
              empty={copy.gemsEmpty}
              curatorLabel={copy.curator}
              columns={[
                { label: copy.keepRate, width: 64 },
                { label: copy.exclusive, width: 64 },
              ]}
              rows={mostUnique}
              person={person}
              cells={(card) => [
                <Muted>{formatPercent(card.keepRate)}</Muted>,
                formatCount(card.uniqueGemCount),
              ]}
            />
          </div>

          {pairs.length > 0 && (
            <div
              className="mt-5 border-t pt-4"
              style={{ borderColor: "var(--divider)" }}
              data-testid="curator-pairs"
            >
              <SectionHead title={copy.pairs} hint={copy.pairsHint} />
              <ul aria-label={copy.pairs} className="mt-1.5 mb-0 list-none p-0 text-[12.5px]">
                {pairs.slice(0, MAX_PAIRS).map((pair) => (
                  <li
                    key={`${pair.loginA}:${pair.loginB}`}
                    className="flex flex-wrap items-center gap-x-1.5"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {person(pair.loginA, false)}
                    {" ↔ "}
                    {person(pair.loginB, false)}
                    <span className="tabular">
                      {" · "}
                      {copy.overlap(formatPercent(overlapShare(pair)), formatCount(pair.overlapCount))}
                    </span>
                  </li>
                ))}
              </ul>
              {pairs.length > MAX_PAIRS && (
                <p className="mt-1 mb-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                  {copy.more(pairs.length - MAX_PAIRS)}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Who among the followed curators is early, reliable or original, and who repeats whom. */
export const CuratorInsightsCard = memo(CuratorInsightsCardInner);
