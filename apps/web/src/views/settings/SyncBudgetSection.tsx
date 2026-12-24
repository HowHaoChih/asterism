import { Suspense, useId, useState } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { lazyView } from "../../lib/lazyView";
import { SettingsGroup } from "./controls";

/** The engine and the panel load with the first opening at the latest. */
const SyncBudgetHost = lazyView(() => import("./SyncBudgetHost").then((m) => m.SyncBudgetHost));

const COPY: Record<
  SupportedLocale,
  { title: string; label: string; desc: string; open: string; close: string }
> = {
  "zh-TW": {
    title: "GitHub 同步額度",
    label: "API 額度與重置時間",
    desc: "查看剩餘的 GitHub API 額度，以及夠不夠完成下一次同步。",
    open: "檢查額度",
    close: "收合",
  },
  "zh-CN": {
    title: "GitHub 同步额度",
    label: "API 额度与重置时间",
    desc: "查看剩余的 GitHub API 额度，以及够不够完成下一次同步。",
    open: "检查额度",
    close: "收起",
  },
  en: {
    title: "GitHub sync budget",
    label: "API quota and reset time",
    desc: "See how much of the GitHub API quota is left and whether the next sync fits into it.",
    open: "Check quota",
    close: "Collapse",
  },
  ja: {
    title: "GitHub 同期の利用枠",
    label: "API の利用枠とリセット時刻",
    desc: "GitHub API の残りの利用枠と、次の同期に足りるかどうかを確認できます。",
    open: "利用枠を確認",
    close: "閉じる",
  },
  ko: {
    title: "GitHub 동기화 한도",
    label: "API 한도와 초기화 시각",
    desc: "남은 GitHub API 한도와 다음 동기화에 충분한지 확인합니다.",
    open: "한도 확인",
    close: "접기",
  },
};

export interface SyncBudgetSectionProps {
  state: AsterismState;
  locale: SupportedLocale;
  pendingSyncCount?: { pending: number; deadLetter: number };
}

/** Folded until it is asked for, so that opening Settings sends nothing to GitHub. */
export function SyncBudgetSection({ state, locale, pendingSyncCount }: SyncBudgetSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const copy = COPY[locale] ?? COPY.en;
  const action = expanded ? copy.close : copy.open;

  return (
    <div data-testid="sync-budget-section">
      <SettingsGroup title={copy.title}>
        <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2.5">
          <div className="min-w-0 grow basis-[200px]">
            <p className="m-0 text-[13px] font-medium">{copy.label}</p>
            <p className="m-0 mt-0.5 text-[12px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
              {copy.desc}
            </p>
          </div>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${action} · ${copy.title}`}
            onClick={() => setExpanded(!expanded)}
            className="btn-secondary shrink-0"
            style={{ height: 32 }}
            data-testid="sync-budget-toggle"
          >
            {action}
            <CaretDown
              size={12}
              aria-hidden
              className={`transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        </div>
        <div id={panelId} hidden={!expanded}>
          {expanded && (
            <AppErrorBoundary locale={locale} onClose={() => setExpanded(false)}>
              <Suspense fallback={<div aria-hidden className="min-h-[420px]" />}>
                <SyncBudgetHost state={state} locale={locale} pendingSyncCount={pendingSyncCount} />
              </Suspense>
            </AppErrorBoundary>
          )}
        </div>
      </SettingsGroup>
    </div>
  );
}
