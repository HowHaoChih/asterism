import { useState, type ReactNode } from "react";
import { ArrowsClockwise, CheckCircle, Copy, DownloadSimple, Warning, XCircle } from "@phosphor-icons/react";
import {
  describeSyncBudgetPlan,
  describeSyncBudgetReset,
  formatSyncBudgetSummary,
  normalizeLocale,
  syncBudgetCopy,
  syncBudgetFilename,
  type SupportedLocale,
  type SyncBudgetReport,
  type SyncBudgetResourceReport,
  type SyncBudgetStatus,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";

/**
 * SyncBudgetPanel: the GitHub quota, when it resets and whether the next sync fits into it.
 *
 * A pure view. It gets a finished report and says why there is none; it never sees a token and
 * never shows the text of an error, which might quote a request.
 */

/** Why the figures could not be read. */
export type SyncBudgetErrorKind = "auth" | "throttled" | "network" | "other";

/** `unavailable`: this session has no connection to GitHub at all. */
export type SyncBudgetPhase = "loading" | "ready" | "error" | "offline" | "unavailable";

export interface SyncBudgetPanelProps {
  phase: SyncBudgetPhase;
  /** The current or the last known figures; they stay visible next to an error. */
  report: SyncBudgetReport | null;
  /** Used while `phase` is `error`. */
  error?: SyncBudgetErrorKind;
  /** Unknown locales fall back to English. */
  locale?: string;
  onRefresh?: () => void;
}

interface PanelCopy {
  panel: string;
  refresh: string;
  loading: string;
  updated: string;
  offline: string;
  unavailable: string;
  error: Record<SyncBudgetErrorKind, string>;
  lastKnown: string;
  quota: string;
  left: (remaining: string, limit: string) => string;
  leftOnly: (remaining: string) => string;
  used: (percent: string) => string;
  nextSync: string;
  noPlan: string;
  actions: string;
  copy: string;
  download: string;
  copied: string;
  copyFailed: string;
  readAt: (time: string) => string;
  skewed: string;
  note: string;
}

export const SYNC_BUDGET_PANEL_COPY: Record<SupportedLocale, PanelCopy> = {
  "zh-TW": {
    panel: "GitHub 額度報告",
    refresh: "重新讀取",
    loading: "正在讀取額度…",
    updated: "額度已更新。",
    offline: "目前離線，恢復連線後會重新讀取。",
    unavailable: "這個環境無法向 GitHub 讀取即時額度。",
    error: {
      auth: "GitHub 不接受這組權杖。請在上方更新或清除權杖後再試。",
      throttled: "GitHub 暫時限制了請求，請過幾分鐘再試。",
      network: "無法連上 GitHub，請檢查網路後再試。",
      other: "GitHub 的回應無法使用，請稍後再試。",
    },
    lastKnown: "以下是上次讀到的數字。",
    quota: "各項額度",
    left: (r, l) => `剩 ${r} / ${l}`,
    leftOnly: (r) => `剩 ${r}`,
    used: (p) => `已用 ${p}%`,
    nextSync: "下一次同步",
    noPlan: "連接 GitHub 帳號後，就能估算下一次同步需要多少額度。",
    actions: "建議動作",
    copy: "複製摘要",
    download: "下載摘要",
    copied: "已複製摘要。",
    copyFailed: "無法寫入剪貼簿，請改用下載。",
    readAt: (t) => `讀取時間 ${t}。`,
    skewed: "這台裝置的時鐘與 GitHub 不一致，重置時間僅供參考。",
    note: "查詢額度不會消耗額度，權杖只會送往 api.github.com。摘要不含權杖、帳號或專案名稱。",
  },
  "zh-CN": {
    panel: "GitHub 额度报告",
    refresh: "重新读取",
    loading: "正在读取额度…",
    updated: "额度已更新。",
    offline: "当前离线，恢复连接后会重新读取。",
    unavailable: "这个环境无法向 GitHub 读取实时额度。",
    error: {
      auth: "GitHub 不接受这个令牌。请在上方更新或清除令牌后重试。",
      throttled: "GitHub 暂时限制了请求，请过几分钟再试。",
      network: "无法连接 GitHub，请检查网络后重试。",
      other: "GitHub 的响应无法使用，请稍后再试。",
    },
    lastKnown: "以下是上次读到的数字。",
    quota: "各项额度",
    left: (r, l) => `剩 ${r} / ${l}`,
    leftOnly: (r) => `剩 ${r}`,
    used: (p) => `已用 ${p}%`,
    nextSync: "下一次同步",
    noPlan: "连接 GitHub 账号后，就能估算下一次同步需要多少额度。",
    actions: "建议操作",
    copy: "复制摘要",
    download: "下载摘要",
    copied: "已复制摘要。",
    copyFailed: "无法写入剪贴板，请改用下载。",
    readAt: (t) => `读取时间 ${t}。`,
    skewed: "这台设备的时钟与 GitHub 不一致，重置时间仅供参考。",
    note: "查询额度不会消耗额度，令牌只会发往 api.github.com。摘要不含令牌、账号或项目名称。",
  },
  en: {
    panel: "GitHub quota report",
    refresh: "Read again",
    loading: "Reading the quota…",
    updated: "Quota updated.",
    offline: "You are offline. The quota is read again once you are back online.",
    unavailable: "Live figures from GitHub are not available in this environment.",
    error: {
      auth: "GitHub does not accept this token. Update or clear it above, then try again.",
      throttled: "GitHub is limiting requests at the moment. Try again in a few minutes.",
      network: "Could not reach GitHub. Check your connection and try again.",
      other: "The answer from GitHub could not be used. Try again later.",
    },
    lastKnown: "These are the figures from the last reading.",
    quota: "Quotas",
    left: (r, l) => `${r} of ${l} left`,
    leftOnly: (r) => `${r} left`,
    used: (p) => `${p}% used`,
    nextSync: "Next sync",
    noPlan: "Connect a GitHub account to see how much of the quota the next sync needs.",
    actions: "Recommended actions",
    copy: "Copy summary",
    download: "Download summary",
    copied: "Summary copied.",
    copyFailed: "Could not write to the clipboard. Download the summary instead.",
    readAt: (t) => `Read at ${t}.`,
    skewed: "The clock of this device does not match GitHub's, so the reset time is approximate.",
    note: "Checking the quota does not use any of it. The token is sent to api.github.com only. The summary contains no token, account name or project name.",
  },
  ja: {
    panel: "GitHub 利用枠レポート",
    refresh: "再読み取り",
    loading: "利用枠を読み取っています…",
    updated: "利用枠を更新しました。",
    offline: "オフラインです。接続が戻るともう一度読み取ります。",
    unavailable: "この環境では GitHub の最新の利用枠を読み取れません。",
    error: {
      auth: "GitHub がこのトークンを受け付けません。上の欄で更新または消去してから、もう一度お試しください。",
      throttled: "GitHub がリクエストを一時的に制限しています。数分後にもう一度お試しください。",
      network: "GitHub に接続できません。ネットワークを確認して、もう一度お試しください。",
      other: "GitHub の応答を利用できませんでした。しばらくしてからお試しください。",
    },
    lastKnown: "前回読み取った数値を表示しています。",
    quota: "利用枠の内訳",
    left: (r, l) => `残り ${r} / ${l}`,
    leftOnly: (r) => `残り ${r}`,
    used: (p) => `${p}% 使用`,
    nextSync: "次の同期",
    noPlan: "GitHub アカウントを接続すると、次の同期に必要な利用枠を見積もれます。",
    actions: "おすすめの対応",
    copy: "要約をコピー",
    download: "要約をダウンロード",
    copied: "要約をコピーしました。",
    copyFailed: "クリップボードに書き込めませんでした。ダウンロードをお使いください。",
    readAt: (t) => `${t} に読み取り。`,
    skewed: "この端末の時計が GitHub と合っていないため、リセット時刻は目安です。",
    note: "利用枠の確認で枠は消費されません。トークンの送信先は api.github.com だけです。要約にトークン、アカウント名、プロジェクト名は含まれません。",
  },
  ko: {
    panel: "GitHub 한도 보고서",
    refresh: "다시 읽기",
    loading: "한도를 읽는 중…",
    updated: "한도를 업데이트했습니다.",
    offline: "오프라인입니다. 다시 연결되면 한도를 새로 읽습니다.",
    unavailable: "이 환경에서는 GitHub의 실시간 한도를 읽을 수 없습니다.",
    error: {
      auth: "GitHub가 이 토큰을 받아들이지 않습니다. 위에서 토큰을 바꾸거나 지운 뒤 다시 시도하세요.",
      throttled: "GitHub가 요청을 잠시 제한하고 있습니다. 몇 분 뒤에 다시 시도하세요.",
      network: "GitHub에 연결할 수 없습니다. 네트워크를 확인한 뒤 다시 시도하세요.",
      other: "GitHub의 응답을 사용할 수 없습니다. 나중에 다시 시도하세요.",
    },
    lastKnown: "마지막으로 읽은 수치입니다.",
    quota: "한도별 현황",
    left: (r, l) => `${r} / ${l} 남음`,
    leftOnly: (r) => `${r} 남음`,
    used: (p) => `${p}% 사용`,
    nextSync: "다음 동기화",
    noPlan: "GitHub 계정을 연결하면 다음 동기화에 필요한 한도를 예상할 수 있습니다.",
    actions: "권장 조치",
    copy: "요약 복사",
    download: "요약 다운로드",
    copied: "요약을 복사했습니다.",
    copyFailed: "클립보드에 쓸 수 없습니다. 다운로드를 이용하세요.",
    readAt: (t) => `${t}에 읽음.`,
    skewed: "이 기기의 시계가 GitHub와 맞지 않아 초기화 시각은 참고용입니다.",
    note: "한도 확인은 한도를 쓰지 않으며, 토큰은 api.github.com에만 전송됩니다. 요약에는 토큰, 계정 이름, 프로젝트 이름이 포함되지 않습니다.",
  },
};

const STATUS_COLOR: Record<SyncBudgetStatus, string> = {
  healthy: "var(--status-ok)",
  warning: "var(--status-warn)",
  critical: "var(--status-danger)",
};

const STATUS_ICON = { healthy: CheckCircle, warning: Warning, critical: XCircle } as const;

const MUTED = { color: "var(--ink-muted)" } as const;

function clock(iso: string | null, locale: SupportedLocale): string | null {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
}

function StatusLabel({ status, text }: { status: SyncBudgetStatus; text: string }) {
  const Icon = STATUS_ICON[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 font-medium"
      style={{ color: STATUS_COLOR[status] }}
      data-status={status}
    >
      <Icon size={14} weight="fill" aria-hidden />
      {text}
    </span>
  );
}

function ResourceRow({
  resource,
  locale,
}: {
  resource: SyncBudgetResourceReport;
  locale: SupportedLocale;
}) {
  const copy = SYNC_BUDGET_PANEL_COPY[locale];
  const core = syncBudgetCopy(locale);
  const number = (n: number) => n.toLocaleString(locale);
  const { availability, limit, remaining, usedPercent, status } = resource;
  const measured = availability === "measured" && remaining !== null;
  const left =
    measured &&
    (limit === null ? copy.leftOnly(number(remaining)) : copy.left(number(remaining), number(limit)));
  const used = usedPercent === null ? null : copy.used(String(usedPercent));
  const resetAt = resource.windowState === "counting" ? clock(resource.resetAt, locale) : null;

  return (
    <li className="min-w-0 py-3" data-testid={`sync-budget-resource-${resource.name}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px]">
        <span className="font-medium">{core.resource[resource.name]}</span>
        {left && <span className="tabular">{left}</span>}
      </div>
      {measured && usedPercent !== null && (
        <div
          role="progressbar"
          aria-label={core.resource[resource.name]}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={usedPercent}
          aria-valuetext={[used, left].filter(Boolean).join(", ")}
          className="mt-1.5 h-1.5 overflow-hidden rounded-full"
          style={{ background: "var(--surface-active)", boxShadow: "inset 0 0 0 1px var(--border)" }}
        >
          <div
            className="h-full rounded-full"
            style={{ width: `${usedPercent}%`, background: STATUS_COLOR[status] }}
          />
        </div>
      )}
      <div
        className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[12px]"
        style={MUTED}
      >
        {measured && (
          <span className="tabular inline-flex flex-wrap items-center gap-x-2">
            <StatusLabel status={status} text={core.status[status]} />
            {used}
          </span>
        )}
        <span className="tabular" data-testid="sync-budget-reset">
          {describeSyncBudgetReset(resource, locale)}
          {measured && resetAt && ` (${resetAt})`}
        </span>
      </div>
    </li>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <h3 className="m-0 text-[13px] font-semibold">{title}</h3>
      {children}
    </div>
  );
}

export function SyncBudgetPanel({ phase, report, error = "other", locale, onRefresh }: SyncBudgetPanelProps) {
  const lang = normalizeLocale(locale, "en");
  const copy = SYNC_BUDGET_PANEL_COPY[lang];
  const core = syncBudgetCopy(lang);
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | null>(null);
  const loading = phase === "loading";
  const canRefresh = Boolean(onRefresh) && (phase === "ready" || phase === "error");

  const problem =
    phase === "error"
      ? copy.error[error]
      : phase === "offline"
        ? copy.offline
        : phase === "unavailable"
          ? copy.unavailable
          : null;

  const handleCopy = async (current: SyncBudgetReport) => {
    try {
      await navigator.clipboard.writeText(formatSyncBudgetSummary(current, { locale: lang }));
      setFeedback("copied");
    } catch {
      setFeedback("copyFailed");
    }
  };

  const handleDownload = (current: SyncBudgetReport) => {
    setFeedback(null);
    downloadTextFile({
      filename: syncBudgetFilename(current),
      content: formatSyncBudgetSummary(current, { locale: lang }),
      mimeType: "text/markdown;charset=utf-8",
    });
  };

  const readAt = clock(report?.capturedAt ?? null, lang);

  return (
    <section
      lang={lang}
      aria-label={copy.panel}
      aria-busy={loading}
      data-testid="sync-budget-panel"
      data-phase={phase}
      className="min-w-0 divide-y divide-[var(--divider)] break-words"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3">
        <div className="min-w-0 grow basis-[220px] text-[13px] leading-[1.5]">
          {report && (
            <p className="m-0" data-testid="sync-budget-headline">
              <span className="mr-2 inline-flex align-[-2px]">
                <StatusLabel status={report.status} text={core.status[report.status]} />
              </span>
              {report.headline}
            </p>
          )}
          <div role="status" data-testid="sync-budget-phase" className="text-[12.5px]">
            {problem ? (
              <p
                className={`m-0 ${report ? "mt-1" : ""}`}
                style={{ color: phase === "error" ? "var(--status-danger)" : "var(--ink-secondary)" }}
              >
                {problem}
                {report && ` ${copy.lastKnown}`}
              </p>
            ) : (
              <p className={report ? "sr-only" : "m-0"} style={MUTED}>
                {loading ? copy.loading : copy.updated}
              </p>
            )}
          </div>
        </div>
        {onRefresh && (
          // Not `disabled`: that would drop the keyboard focus on every reading.
          <button
            type="button"
            aria-disabled={!canRefresh}
            onClick={() => canRefresh && onRefresh()}
            className={`btn-secondary shrink-0 ${canRefresh ? "" : "cursor-default opacity-60"}`}
            style={{ height: 32 }}
            data-testid="sync-budget-refresh"
          >
            <ArrowsClockwise
              size={14}
              aria-hidden
              className={loading ? "animate-spin motion-reduce:animate-none" : ""}
            />
            {copy.refresh}
          </button>
        )}
      </div>

      {!report && loading && (
        <div aria-hidden className="min-h-[340px] space-y-4 px-4 py-4" data-testid="sync-budget-skeleton">
          {[0, 1, 2].map((row) => (
            <div key={row} className="space-y-2">
              <div className="skeleton-line w-2/5" />
              <div className="skeleton-line w-full" />
            </div>
          ))}
        </div>
      )}

      {report && (
        <>
          <Block title={copy.quota}>
            <ul className="m-0 list-none divide-y divide-[var(--divider)] p-0">
              {report.resources.map((resource) => (
                <ResourceRow key={resource.name} resource={resource} locale={lang} />
              ))}
            </ul>
            {report.resources.some(({ clockSkewed }) => clockSkewed) && (
              <p className="m-0 text-[12px]" style={MUTED} data-testid="sync-budget-skew">
                {copy.skewed}
              </p>
            )}
          </Block>

          <Block title={copy.nextSync}>
            <p
              className="m-0 mt-1 text-[12.5px] leading-[1.55]"
              style={{ color: "var(--ink-secondary)" }}
              data-testid="sync-budget-plan"
            >
              {report.plan ? describeSyncBudgetPlan(report.plan, lang) : copy.noPlan}
            </p>
          </Block>

          {report.actions.length > 0 && (
            <Block title={copy.actions}>
              <ul
                className="m-0 mt-1 list-disc space-y-1 pl-4 text-[12.5px] leading-[1.55]"
                style={{ color: "var(--ink-secondary)" }}
                data-testid="sync-budget-actions"
              >
                {report.actions.map(({ code, text }) => (
                  <li key={code} data-action={code}>
                    {text}
                  </li>
                ))}
              </ul>
            </Block>
          )}

          <div className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn-secondary"
                style={{ height: 32 }}
                onClick={() => void handleCopy(report)}
                data-testid="sync-budget-copy"
              >
                <Copy size={14} aria-hidden />
                {copy.copy}
              </button>
              <button
                type="button"
                className="btn-ghost"
                style={{ height: 32 }}
                onClick={() => handleDownload(report)}
                data-testid="sync-budget-download"
              >
                <DownloadSimple size={14} aria-hidden />
                {copy.download}
              </button>
              <span
                role="status"
                className="min-w-0 text-[12px]"
                style={{ color: "var(--ink-secondary)" }}
                data-testid="sync-budget-feedback"
              >
                {feedback && copy[feedback]}
              </span>
            </div>
          </div>
        </>
      )}

      <p className="m-0 px-4 py-2.5 text-[12px] leading-[1.5]" style={MUTED} data-testid="sync-budget-note">
        {readAt && `${copy.readAt(readAt)} `}
        {copy.note}
      </p>
    </section>
  );
}
