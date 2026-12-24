import { useMemo } from "react";
import {
  RELEASE_HISTORY_LIMIT,
  formatWeeklyUpgradeBriefMarkdown,
  type ReleaseRadarState,
  type SupportedLocale,
} from "@asterism/core";
import { ReleaseCadenceBriefPanel } from "../../components/ReleaseCadenceBriefPanel";
import { radarCadenceReport } from "./releaseCadence";

/** What the numbers rest on. Without it a missing interval looks like a fault. */
const BASIS: Record<SupportedLocale, string> = {
  en: `Based on up to ${RELEASE_HISTORY_LIMIT} recent releases of each repository the radar checked. Releases within 12 hours of each other count as one, and an interval needs at least two. Reading the history needs a GitHub token, so empty intervals fill in with the next scan that has one. Repositories are listed for audit after a year of silence, or after 90 days when that is also four times their usual interval. Those that never published a release are left out.`,
  "zh-TW":
    `依版本雷達掃描到的各專案近期版本整理，每個專案最多 ${RELEASE_HISTORY_LIMIT} 個。12 小時內接連發布的版本視為一次，至少要有兩次才能算出發布間隔。讀取歷史版本需要 GitHub Token，設定後重新掃描就會補上間隔。沉寂滿一年，或滿 90 天且達平常間隔四倍的專案會列入停更稽核；從未發布版本的專案不列入。`,
  "zh-CN":
    `依版本雷达扫描到的各项目近期版本整理，每个项目最多 ${RELEASE_HISTORY_LIMIT} 个。12 小时内接连发布的版本视为一次，至少要有两次才能算出发布间隔。读取历史版本需要 GitHub Token，设置后重新扫描就会补上间隔。沉寂满一年，或满 90 天且达平常间隔四倍的项目会列入停更审计；从未发布版本的项目不列入。`,
  ja: `リリースレーダーが確認した各リポジトリの直近のリリース（最大 ${RELEASE_HISTORY_LIMIT} 件）に基づきます。12 時間以内に続いたリリースは 1 回と数え、間隔の計算には 2 回以上が必要です。履歴の取得には GitHub トークンが必要で、設定後の次のスキャンで間隔が表示されます。1 年以上、または 90 日以上かつ通常の間隔の 4 倍以上リリースがないものは確認対象とし、一度もリリースのないものは含みません。`,
  ko: `릴리스 레이더가 확인한 각 저장소의 최근 릴리스(최대 ${RELEASE_HISTORY_LIMIT}개)를 기준으로 합니다. 12시간 이내에 이어진 릴리스는 한 번으로 세며, 간격을 계산하려면 두 번 이상 필요합니다. 릴리스 기록을 읽으려면 GitHub 토큰이 필요하고, 설정한 뒤 다시 스캔하면 간격이 채워집니다. 1년 이상, 또는 90일 이상이면서 평소 간격의 4배 이상 릴리스가 없는 저장소는 점검 대상으로 표시하고, 릴리스를 게시한 적이 없는 저장소는 제외합니다.`,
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
