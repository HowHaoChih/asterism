import { useId, useState, type ReactNode, type RefObject } from "react";
import { ArrowClockwise, ArrowUpRight, CaretDown, CircleNotch, Trash } from "@phosphor-icons/react";
import type { Affinity, SupportedLocale, Tastemaker } from "@asterism/core";
import type { FollowSyncEntry, FollowSyncState } from "../../store/githubFollowSync";
import { UserAvatar } from "../../components/UserAvatar";
import type { MessageKey } from "../../i18n";
import { formatRelativeTime } from "../../lib/format";
import { EMPTY_INSIGHT, PEOPLE_SORT_KEYS, type PeopleSortKey, type TastemakerInsight } from "./insights";
import { Select } from "./Select";
import { WeightTicks } from "./WeightTicks";

interface InsightCopy {
  sortLabel: string;
  sort: Record<PeopleSortKey, string>;
  kept: (n: number) => string;
  skipped: (n: number) => string;
  consensus: (n: number) => string;
  keepRate: (pct: number) => string;
  /** Explains the layered bar. */
  signalHint: string;
  keepRateHint: string;
  /** Names the button that unfolds one person on a phone. */
  details: (login: string) => string;
}

const INSIGHT_COPY: Record<SupportedLocale, InsightCopy> = {
  "zh-TW": {
    sortLabel: "排序",
    sort: { weight: "權重", signals: "總訊號", kept: "收錄數", keepRate: "收錄率" },
    kept: (n) => `收錄 ${n}`,
    skipped: (n) => `略過 ${n}`,
    consensus: (n) => `共識 ${n}`,
    keepRate: (pct) => `收錄率 ${pct}%`,
    signalHint: "底軌是訊號（星標數），實心是共識：其他追蹤對象也星標了同一專案。",
    keepRateHint: "收錄率 = 收錄 ÷（收錄 + 略過）。",
    details: (login) => `@${login} 詳細資料`,
  },
  "zh-CN": {
    sortLabel: "排序",
    sort: { weight: "权重", signals: "总信号", kept: "收录数", keepRate: "收录率" },
    kept: (n) => `收录 ${n}`,
    skipped: (n) => `略过 ${n}`,
    consensus: (n) => `共识 ${n}`,
    keepRate: (pct) => `收录率 ${pct}%`,
    signalHint: "底轨是信号（星标数），实心是共识：其他关注对象也星标了同一项目。",
    keepRateHint: "收录率 = 收录 ÷（收录 + 略过）。",
    details: (login) => `@${login} 详细资料`,
  },
  en: {
    sortLabel: "Sort by",
    sort: { weight: "Weight", signals: "Total signals", kept: "Kept hits", keepRate: "Keep rate" },
    kept: (n) => `${n} kept`,
    skipped: (n) => `${n} skipped`,
    consensus: (n) => `${n} consensus`,
    keepRate: (pct) => `${pct}% keep rate`,
    signalHint: "Track: signals (stars). Solid: consensus, where another person you follow starred the same repo.",
    keepRateHint: "Keep rate = kept ÷ (kept + skipped).",
    details: (login) => `Details for @${login}`,
  },
  ja: {
    sortLabel: "並び替え",
    sort: { weight: "ウェイト", signals: "総シグナル", kept: "保存数", keepRate: "保存率" },
    kept: (n) => `保存 ${n}`,
    skipped: (n) => `スキップ ${n}`,
    consensus: (n) => `一致 ${n}`,
    keepRate: (pct) => `保存率 ${pct}%`,
    signalHint: "下地はシグナル（スター数）、塗りは一致：フォロー中の別の人も同じリポジトリにスター。",
    keepRateHint: "保存率 = 保存 ÷（保存 + スキップ）。",
    details: (login) => `@${login} の詳細`,
  },
  ko: {
    sortLabel: "정렬",
    sort: { weight: "가중치", signals: "전체 신호", kept: "보관 수", keepRate: "보관율" },
    kept: (n) => `보관 ${n}`,
    skipped: (n) => `건너뜀 ${n}`,
    consensus: (n) => `공통 ${n}`,
    keepRate: (pct) => `보관율 ${pct}%`,
    signalHint: "바탕은 신호(스타 수), 채움은 공통: 팔로우하는 다른 사람도 같은 저장소에 스타.",
    keepRateHint: "보관율 = 보관 ÷ (보관 + 건너뜀).",
    details: (login) => `@${login} 상세 정보`,
  },
};

/** Fewer decisions than this get no bar: 1 of 1 would otherwise look like the best curator. */
const MIN_SAMPLE = 3;


function formatInsight(insight: TastemakerInsight, copy: InsightCopy): string {
  const parts = [
    copy.kept(insight.kept),
    copy.consensus(insight.consensus),
    copy.skipped(insight.skipped),
  ];
  if (insight.keepRate !== null) parts.push(copy.keepRate(Math.round(insight.keepRate * 100)));
  return parts.join(" · ");
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function Missing({ label }: { label: string }) {
  return (
    <span style={{ color: "var(--ink-muted)" }}>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** One bar, two facts: the track is every signal, the solid part those others share. */
function SignalBar({ signals, consensus, max }: { signals: number; consensus: number; max: number }) {
  return (
    <span aria-hidden="true" className="rt-bar">
      <span
        className="block h-1.5 overflow-hidden rounded-full"
        style={{
          width: `${(signals / max) * 100}%`,
          minWidth: signals === 0 ? 0 : 4,
          background: "color-mix(in srgb, var(--ink) 18%, transparent)",
        }}
        data-testid="signal-bar"
      >
        <span
          className="block h-full rounded-full bg-[var(--ink-secondary)]"
          style={{ width: signals === 0 ? 0 : `${(consensus / signals) * 100}%` }}
        />
      </span>
    </span>
  );
}

function Count({ value }: { value: number }) {
  return <span style={{ color: value === 0 ? "var(--ink-muted)" : "var(--ink)" }}>{value}</span>;
}

export interface RosterTableProps {
  tr: Translate;
  locale: SupportedLocale;
  /** Already sorted. */
  tastemakers: readonly Tastemaker[];
  insights: ReadonlyMap<string, TastemakerInsight>;
  affinityByLogin: ReadonlyMap<string, Affinity>;
  latestByLogin: ReadonlyMap<string, { latest: string }>;
  sortKey: PeopleSortKey;
  onSortKeyChange: (key: PeopleSortKey) => void;
  onUpdateWeight: (login: string, weight: number) => void;
  onRemove: (login: string) => void;
  /** The last known GitHub follow sync of every tracked person. */
  followSyncStatus?: FollowSyncState;
  /** Repeats the sync of one person. */
  onRetryFollowSync?: (login: string) => void;
  /** How the last action on the whole list ended. */
  notice?: ReactNode;
  /** Actions on the whole list, shown next to the sort order. */
  actions?: ReactNode;
  /** The row that J / K moved to. */
  currentLogin?: string;
  /** The element around the rows, for the keyboard navigation. */
  rowsRef?: RefObject<HTMLTableSectionElement | null>;
  /** A click or focus inside a row makes it the current one. */
  onActivate?: (login: string) => void;
}

/** A quiet badge that shows how the GitHub follow sync of one person ended. */
function FollowSyncBadge({
  tr,
  entry,
  onRetry,
}: {
  tr: Translate;
  entry: FollowSyncEntry;
  onRetry?: () => void;
}) {
  if (entry.status === "syncing") {
    return (
      <span
        className="badge-subtle shrink-0"
        title={tr("people.followSync.syncing")}
        data-testid={`people-follow-sync-${entry.login}`}
      >
        <CircleNotch size={11} weight="regular" className="animate-spin motion-reduce:animate-none" />
      </span>
    );
  }
  if (entry.status === "failed") {
    return (
      <button
        type="button"
        onClick={onRetry}
        disabled={!onRetry}
        className="badge-subtle btn-press cursor-pointer border-0 disabled:cursor-not-allowed"
        style={{ background: "var(--status-danger-soft)", color: "var(--status-danger)" }}
        title={tr("people.followSync.failed")}
        data-testid={`people-follow-sync-${entry.login}`}
      >
        <ArrowClockwise size={11} weight="bold" />
        {tr("people.followSync.retry")}
      </button>
    );
  }
  return null;
}

/** The followed accounts and what each one contributed, one aligned column per measure. */
export function RosterTable({
  tr,
  locale,
  tastemakers,
  insights,
  affinityByLogin,
  latestByLogin,
  sortKey,
  onSortKeyChange,
  onUpdateWeight,
  onRemove,
  followSyncStatus,
  onRetryFollowSync,
  notice,
  actions,
  currentLogin,
  rowsRef,
  onActivate,
}: RosterTableProps) {
  const copy = INSIGHT_COPY[locale];
  const hintId = useId();
  const [openLogin, setOpenLogin] = useState<string | null>(null);
  const maxSignals = Math.max(1, ...tastemakers.map((t) => insights.get(t.login)?.signals ?? 0));
  const numeric = "whitespace-nowrap text-right tabular text-[12.5px]";

  return (
    <>
      <div className="rt-toolbar">
        {notice}
        {actions}
        <label
          className="inline-flex shrink-0 items-center gap-2 text-[12.5px]"
          style={{ color: "var(--ink-secondary)" }}
        >
          <span className="rt-sort-label">{copy.sortLabel}</span>
          <Select
            value={sortKey}
            onChange={(e) => onSortKeyChange(e.target.value as PeopleSortKey)}
            data-testid="people-sort"
          >
            {PEOPLE_SORT_KEYS.map((key) => (
              <option key={key} value={key}>
                {copy.sort[key]}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {/* `relative` keeps the absolutely positioned sr-only text inside the scroller. */}
      <div className="rt-root relative w-full min-w-0 max-w-full overflow-x-auto">
        <span hidden id={`${hintId}-signal`}>
          {copy.signalHint}
        </span>
        <span hidden id={`${hintId}-rate`}>
          {copy.keepRateHint}
        </span>
        <table className="rt-table w-full table-fixed border-collapse text-left">
          <colgroup>
            <col />
            <col className="rt-signal-col" />
            <col className="rt-rate" style={{ width: 104 }} />
            <col className="rt-overlap" style={{ width: 68 }} />
            <col className="rt-latest" style={{ width: 80 }} />
            <col style={{ width: 116 }} />
            <col className="rt-remove-col" />
          </colgroup>
          <thead>
            <tr
              className="h-8 whitespace-nowrap border-b text-[12px]"
              style={{ borderColor: "var(--border)", color: "var(--ink-muted)" }}
            >
              <th className="px-3 font-medium">{tr("people.col.developer")}</th>
              <th
                className="cursor-help px-2 text-right font-medium"
                title={copy.signalHint}
                aria-describedby={`${hintId}-signal`}
              >
                {tr("people.col.stars")} · {tr("people.col.consensus")}
              </th>
              <th
                className="rt-rate cursor-help px-2 text-right font-medium"
                title={copy.keepRateHint}
                aria-describedby={`${hintId}-rate`}
              >
                {tr("people.col.keepRate")}
              </th>
              <th className="rt-overlap px-2 text-right font-medium">{tr("people.col.shared")}</th>
              <th className="rt-latest px-1 text-right font-medium">{tr("people.col.latest")}</th>
              <th className="px-2 text-right font-medium">{tr("people.col.weight")}</th>
              <th className="relative font-medium">
                <span className="sr-only">{tr("people.col.removeSr")}</span>
              </th>
            </tr>
          </thead>
          <tbody ref={rowsRef} tabIndex={-1} className="rt-rows">
            {tastemakers.map((t) => {
              const insight = insights.get(t.login) ?? EMPTY_INSIGHT;
              const affinity = affinityByLogin.get(t.login);
              const latest = latestByLogin.get(t.login)?.latest;
              const decided = insight.kept + insight.skipped;
              const pct = insight.keepRate === null ? null : Math.round(insight.keepRate * 100);
              const lowSample = decided < MIN_SAMPLE;
              const detail = formatInsight(insight, copy);
              // A display name that only repeats the login adds nothing.
              const displayName =
                t.displayName?.trim().toLowerCase() === t.login.toLowerCase() ? "" : t.displayName?.trim();
              // The user's own note comes first; the GitHub bio fills the rest of the line.
              const about = [t.note, t.bio].map((s) => s?.trim()).filter(Boolean).join(" · ");
              const followEntry: FollowSyncEntry | undefined =
                followSyncStatus?.[t.login.trim().toLowerCase()];
              const current = t.login === currentLogin;
              return (
                <tr
                  key={t.login}
                  data-login={t.login}
                  data-current={current}
                  aria-current={current || undefined}
                  onFocus={() => onActivate?.(t.login)}
                  onClick={() => onActivate?.(t.login)}
                  data-open={openLogin === t.login ? "" : undefined}
                  className={`group ${current ? "row-selected" : "row-interactive"} h-[60px] border-b last:border-b-0`}
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <td className="rt-person px-3 align-middle">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <UserAvatar login={t.login} avatarUrl={t.avatarUrl} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <a
                            href={`https://github.com/${t.login}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="people-name flex min-w-0 items-center gap-1 text-[14px] font-semibold leading-5 hover:underline"
                            style={{ color: "var(--ink)" }}
                          >
                            <span className="truncate" title={displayName ? undefined : `@${t.login}`}>
                              {displayName || `@${t.login}`}
                            </span>
                            <ArrowUpRight
                              size={12}
                              className="shrink-0"
                              style={{ color: "var(--ink-faint)" }}
                            />
                          </a>
                          {followEntry && (
                            <FollowSyncBadge
                              tr={tr}
                              entry={followEntry}
                              onRetry={
                                onRetryFollowSync
                                  ? () => onRetryFollowSync(t.login)
                                  : undefined
                              }
                            />
                          )}
                        </div>
                        {(displayName || about) && (
                          <div
                            className="flex min-w-0 items-baseline gap-2 text-[12px] leading-[18px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {displayName && (
                              <span
                                className="max-w-full shrink-0 truncate font-mono-code"
                                title={`@${t.login}`}
                              >
                                @{t.login}
                              </span>
                            )}
                            {about && (
                              <span className="min-w-0 truncate" title={about}>
                                {about}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <span className="rt-weight-now tabular" aria-hidden="true">
                        {t.weight}×
                      </span>
                      <button
                        type="button"
                        className="rt-expand"
                        aria-expanded={openLogin === t.login}
                        aria-label={copy.details(t.login)}
                        onClick={() => setOpenLogin((open) => (open === t.login ? null : t.login))}
                        data-testid={`people-expand-${t.login}`}
                      >
                        <CaretDown size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </td>

                  <td
                    className={`rt-signal px-2 ${numeric}`}
                    data-label={`${tr("people.col.stars")} · ${tr("people.col.consensus")}`}
                  >
                    <div className="flex items-center justify-end gap-2">
                      <SignalBar
                        signals={insight.signals}
                        consensus={insight.consensus}
                        max={maxSignals}
                      />
                      <span className="min-w-[44px]">
                        <Count value={insight.signals} />
                        <span style={{ color: "var(--ink-muted)" }}> · {insight.consensus}</span>
                      </span>
                    </div>
                  </td>

                  <td className="rt-rate whitespace-nowrap px-2" data-label={tr("people.col.keepRate")}>
                    <div
                      data-testid="tastemaker-insight"
                      className="flex items-center justify-end gap-2.5"
                      title={
                        pct !== null && lowSample
                          ? `${detail} · ${tr("people.keepRate.lowSample", { count: decided })}`
                          : detail
                      }
                    >
                      {pct === null ? (
                        <span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
                          {tr("people.keepRate.undecided")}
                        </span>
                      ) : lowSample ? (
                        <span
                          className="tabular text-[12.5px]"
                          style={{ color: "var(--ink-muted)" }}
                          data-testid="keep-sample"
                        >
                          {insight.kept}/{decided}
                        </span>
                      ) : (
                        <>
                          <span
                            aria-hidden="true"
                            className="h-1 w-10 overflow-hidden rounded-full bg-[var(--surface-active)]"
                          >
                            <span
                              className="block h-full rounded-full bg-[var(--ink-secondary)]"
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                          <span className="w-9 text-right tabular text-[12.5px]">{pct}%</span>
                        </>
                      )}
                      <span className="sr-only">{detail}</span>
                    </div>
                  </td>

                  <td className={`rt-overlap px-2 ${numeric}`} data-label={tr("people.col.shared")}>
                    {affinity ? <Count value={affinity.shared} /> : <Missing label={tr("people.noData")} />}
                  </td>

                  <td
                    className={`rt-latest px-1 ${numeric}`}
                    data-label={tr("people.col.latest")}
                    style={{ color: "var(--ink-muted)" }}
                    title={latest?.slice(0, 10)}
                  >
                    {latest ? formatRelativeTime(latest, locale) : <Missing label={tr("people.noData")} />}
                  </td>

                  <td
                    className="rt-weight-cell whitespace-nowrap px-2 text-right"
                    data-label={tr("people.col.weight")}
                  >
                    <WeightTicks
                      label={tr("people.weightAria", { login: t.login })}
                      weight={t.weight}
                      onChange={(weight) => onUpdateWeight(t.login, weight)}
                    />
                  </td>

                  <td className="rt-remove-cell px-1 text-right">
                    <button
                      type="button"
                      onClick={() => onRemove(t.login)}
                      className="rt-remove btn-ghost h-7 w-7 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:h-9 [@media(hover:none)]:w-9 [@media(hover:none)]:opacity-100"
                      style={{ padding: 0, color: "var(--ink-muted)" }}
                      title={tr("people.unfollowTitle", { login: t.login })}
                      aria-label={tr("people.unfollowTitle", { login: t.login })}
                    >
                      <Trash size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
