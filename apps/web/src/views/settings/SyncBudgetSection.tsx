import type { AsterismState, SupportedLocale } from "@asterism/core";
import { lazyView } from "../../lib/lazyView";
import { SettingsDisclosure, type DisclosureCopy } from "./SettingsDisclosure";

/** The engine and the panel load with the first opening at the latest. */
const SyncBudgetHost = lazyView(() => import("./SyncBudgetHost").then((m) => m.SyncBudgetHost));

const COPY: Record<SupportedLocale, DisclosureCopy> = {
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
  return (
    <SettingsDisclosure id="sync-budget" locale={locale} copy={COPY[locale] ?? COPY.en}>
      <SyncBudgetHost state={state} locale={locale} pendingSyncCount={pendingSyncCount} />
    </SettingsDisclosure>
  );
}
