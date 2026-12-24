import { useMemo, useState } from "react";
import { discoverCrossCommunityGems, type AsterismState, type SupportedLocale } from "@asterism/core";
import { CrossCommunityGemsPanel } from "../../components/CrossCommunityGemsPanel";
import { useReadingQueue } from "../../hooks/useReadingQueue";
import { addReadingQueueItems, isValidReadingQueueFullName } from "../../lib/readingQueue";
import { collectCoStarEvents } from "./coStarEvents";

export interface CrossCommunityGemsHostProps {
  locale: SupportedLocale;
  state: AsterismState;
  /** In demo mode, the newest event of the snapshot. */
  now?: Date;
  onInspectRepo: (fullName: string) => void;
  onSelectCurator: (login: string) => void;
}

type QueueOutcome = "added" | "exists" | "full" | "invalid";

const QUEUE_COPY: Record<SupportedLocale, Record<QueueOutcome, (repo: string) => string>> = {
  "zh-TW": {
    added: (repo) => `已把 ${repo} 加入研讀清單。`,
    exists: (repo) => `${repo} 已在研讀清單中。`,
    full: () => "研讀清單已滿，請先完成或移除一個專案。",
    invalid: (repo) => `無法把 ${repo} 加入研讀清單。`,
  },
  "zh-CN": {
    added: (repo) => `已把 ${repo} 加入研读清单。`,
    exists: (repo) => `${repo} 已在研读清单中。`,
    full: () => "研读清单已满，请先完成或移除一个项目。",
    invalid: (repo) => `无法把 ${repo} 加入研读清单。`,
  },
  en: {
    added: (repo) => `Added ${repo} to the reading queue.`,
    exists: (repo) => `${repo} is already in the reading queue.`,
    full: () => "The reading queue is full. Finish or remove a project first.",
    invalid: (repo) => `Could not add ${repo} to the reading queue.`,
  },
  ja: {
    added: (repo) => `${repo} を読書キューに追加しました。`,
    exists: (repo) => `${repo} はすでに読書キューにあります。`,
    full: () => "読書キューがいっぱいです。先に 1 件を完了するか削除してください。",
    invalid: (repo) => `${repo} を読書キューに追加できませんでした。`,
  },
  ko: {
    added: (repo) => `${repo} 프로젝트를 독서 큐에 추가했습니다.`,
    exists: (repo) => `${repo} 프로젝트는 이미 독서 큐에 있습니다.`,
    full: () => "독서 큐가 가득 찼습니다. 먼저 프로젝트를 완료하거나 제거하세요.",
    invalid: (repo) => `${repo} 프로젝트를 독서 큐에 추가하지 못했습니다.`,
  },
};

/** Feeds the stars of the followed curators to the engine and connects the panel to the app. */
export function CrossCommunityGemsHost({
  locale,
  state,
  now,
  onInspectRepo,
  onSelectCurator,
}: CrossCommunityGemsHostProps) {
  const queue = useReadingQueue();
  const [queued, setQueued] = useState<{ outcome: QueueOutcome; repo: string } | null>(null);
  const { events, repos, decisions, config } = state;
  const report = useMemo(
    () =>
      discoverCrossCommunityGems(collectCoStarEvents({ events, repos, decisions, config }), {
        locale,
        now,
      }),
    [events, repos, decisions, config, locale, now],
  );

  const handleAddToQueue = (repo: string) => {
    const { added, existing } = addReadingQueueItems(queue.items, [repo]);
    if (added > 0) queue.update((items) => addReadingQueueItems(items, [repo]).items);
    const outcome: QueueOutcome = !isValidReadingQueueFullName(repo)
      ? "invalid"
      : added > 0
        ? "added"
        : existing > 0
          ? "exists"
          : "full";
    setQueued({ outcome, repo });
  };

  return (
    <>
      <CrossCommunityGemsPanel
        locale={locale}
        report={report}
        onInspectRepo={onInspectRepo}
        onSelectCurator={onSelectCurator}
        onAddToQueue={handleAddToQueue}
      />
      {/* Sticks to the bottom edge: the pressed button can be far down a long list. */}
      <div
        role="status"
        aria-live="polite"
        data-testid="cross-community-gems-status"
        className="pointer-events-none sticky bottom-3 z-10 mt-2 flex min-h-8 justify-center"
      >
        {queued && (
          <span className="card-surface max-w-full break-words px-3 py-1.5 text-[12.5px] text-[var(--ink)]">
            {QUEUE_COPY[locale][queued.outcome](queued.repo)}
          </span>
        )}
      </div>
    </>
  );
}
