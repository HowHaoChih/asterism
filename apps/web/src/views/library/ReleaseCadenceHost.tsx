import { useMemo } from "react";
import {
  formatWeeklyUpgradeBriefMarkdown,
  type ReleaseRadarState,
  type SupportedLocale,
} from "@asterism/core";
import { ReleaseCadenceBriefPanel } from "../../components/ReleaseCadenceBriefPanel";
import { radarCadenceReport } from "./releaseCadence";

/** What the numbers rest on. Without it a missing interval looks like a fault. */
const BASIS: Record<SupportedLocale, string> = {
  en: "Based on the latest release of each repository the radar checked. Repositories with no release in the last 90 days are listed for audit, and those that never published one are left out. An interval needs at least two known releases.",
  "zh-TW":
    "依版本雷達掃描到的各專案最新版本整理。90 天內沒有新版本的專案列入停更稽核，從未發布版本的專案不列入；至少要有兩個已知版本才能算出發布間隔。",
  "zh-CN":
    "依版本雷达扫描到的各项目最新版本整理。90 天内没有新版本的项目列入停更审计，从未发布版本的项目不列入；至少要有两个已知版本才能算出发布间隔。",
  ja: "リリースレーダーが確認した各リポジトリの最新リリースに基づきます。90 日以内にリリースがないものは確認対象とし、一度もリリースのないものは含みません。間隔の計算には 2 件以上のリリースが必要です。",
  ko: "릴리스 레이더가 확인한 각 저장소의 최신 릴리스를 기준으로 합니다. 90일 동안 릴리스가 없는 저장소는 점검 대상으로 표시하고, 릴리스를 게시한 적이 없는 저장소는 제외합니다. 간격을 계산하려면 릴리스가 2개 이상 필요합니다.",
};

/** Connects the weekly brief with the radar. */
export function ReleaseCadenceHost({
  radar,
  locale,
  onSelectRepo,
}: {
  radar: ReleaseRadarState | undefined;
  locale: SupportedLocale;
  onSelectRepo: (fullName: string) => void;
}) {
  const report = useMemo(() => radarCadenceReport(radar, locale), [radar, locale]);
  return (
    <div className="card-surface mb-4 p-4 sm:p-5">
      <ReleaseCadenceBriefPanel
        report={report}
        locale={locale}
        onFormatMarkdown={() => formatWeeklyUpgradeBriefMarkdown(report)}
        onSelectRepo={onSelectRepo}
      />
      <p className="m-0 mt-3 text-[12px] leading-[1.55] text-[var(--ink-muted)]">{BASIS[locale]}</p>
    </div>
  );
}
