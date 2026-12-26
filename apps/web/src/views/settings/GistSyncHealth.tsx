/** One line about the health of the sync: what waits, when it last worked, the log and a retry. */
import { useSyncExternalStore } from "react";
import type { SupportedLocale } from "@asterism/core";
import { GIST_AUTO_RETRY } from "../../store/gistAutoStatus";
import { readGistSyncJournal, subscribeGistSyncJournal } from "../../store/gistSyncJournal";

interface HealthCopy {
  pending: (count: number) => string;
  upToDate: string;
  lastSuccess: (time: string) => string;
  noSuccess: string;
  attempts: (count: number) => string;
  history: string;
  retry: string;
}

export const GIST_HEALTH_COPY: Record<SupportedLocale, HealthCopy> = {
  "zh-TW": {
    pending: (count) => `待補推 ${count} 筆`,
    upToDate: "沒有待補推的變更",
    lastSuccess: (time) => `上次成功 ${time}`,
    noSuccess: "尚未成功同步",
    attempts: (count) => `已重試 ${count} 次`,
    history: "查看同步紀錄",
    retry: "立即重試",
  },
  "zh-CN": {
    pending: (count) => `待补推 ${count} 条`,
    upToDate: "没有待补推的更改",
    lastSuccess: (time) => `上次成功 ${time}`,
    noSuccess: "尚未成功同步",
    attempts: (count) => `已重试 ${count} 次`,
    history: "查看同步记录",
    retry: "立即重试",
  },
  en: {
    pending: (count) => `Changes waiting: ${count}`,
    upToDate: "Nothing waiting to upload",
    lastSuccess: (time) => `Last success ${time}`,
    noSuccess: "No successful sync yet",
    attempts: (count) => `Retries: ${count}`,
    history: "View sync history",
    retry: "Retry now",
  },
  ja: {
    pending: (count) => `未送信の変更 ${count} 件`,
    upToDate: "未送信の変更はありません",
    lastSuccess: (time) => `最後の成功 ${time}`,
    noSuccess: "まだ同期に成功していません",
    attempts: (count) => `再試行 ${count} 回`,
    history: "同期の履歴を見る",
    retry: "今すぐ再試行",
  },
  ko: {
    pending: (count) => `업로드 대기 ${count}건`,
    upToDate: "대기 중인 변경이 없습니다",
    lastSuccess: (time) => `마지막 성공 ${time}`,
    noSuccess: "아직 성공한 동기화가 없습니다",
    attempts: (count) => `재시도 ${count}회`,
    history: "동기화 기록 보기",
    retry: "지금 다시 시도",
  },
};

export function GistSyncHealth({
  locale,
  gistId,
  lastSyncedAt,
  autoEnabled,
  onShowHistory,
}: {
  locale: SupportedLocale;
  gistId: string;
  lastSyncedAt?: string;
  autoEnabled: boolean;
  onShowHistory: () => void;
}) {
  const copy = GIST_HEALTH_COPY[locale];
  const { queue, history } = useSyncExternalStore(subscribeGistSyncJournal, readGistSyncJournal);
  const waiting = queue?.gistId === gistId ? queue : null;
  const succeeded = history.find((event) => event.outcome !== "failed" && event.outcome !== "attention");
  const last = succeeded?.at ?? lastSyncedAt;
  return (
    <div
      data-testid="gist-health"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-3 text-[12px] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
    >
      <span data-testid="gist-health-pending">
        {waiting ? copy.pending(waiting.keys.length) : copy.upToDate}
      </span>
      {waiting && waiting.attempts > 0 && <span>{copy.attempts(waiting.attempts)}</span>}
      <span data-testid="gist-health-success">
        {last ? copy.lastSuccess(new Date(last).toLocaleString(locale)) : copy.noSuccess}
      </span>
      <div className="flex min-w-0 flex-wrap gap-2">
        <button type="button" data-testid="gist-health-history" aria-haspopup="dialog" onClick={onShowHistory} className="btn-secondary [@media(hover:none)]:h-11">
          {copy.history}
        </button>
        {autoEnabled && waiting && (
          <button
            type="button"
            data-testid="gist-health-retry"
            onClick={() => window.dispatchEvent(new Event(GIST_AUTO_RETRY))}
            className="btn-secondary [@media(hover:none)]:h-11"
          >
            {copy.retry}
          </button>
        )}
      </div>
    </div>
  );
}
