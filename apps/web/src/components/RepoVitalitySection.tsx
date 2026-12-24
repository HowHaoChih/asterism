import { useMemo, useState } from "react";
import { scoreRepoVitality, type Repo, type SupportedLocale } from "@asterism/core";
import { RepoVitalityCard } from "./RepoVitalityCard";

const PARTIAL_DATA: Record<SupportedLocale, string> = {
  "zh-TW": "尚未取得 Fork 數或議題數，社群均衡度暫以中間值估算；連接 GitHub 並同步後會更新。",
  "zh-CN": "尚未取得 Fork 数或议题数，社群均衡度暂以中间值估算；连接 GitHub 并同步后会更新。",
  en: "The fork or issue count is not known yet, so community balance is a middle estimate. Connect GitHub and sync to update it.",
  ja: "フォーク数または Issue 数が未取得のため、コミュニティの均衡は中間値で推定しています。GitHub に接続して同期すると更新されます。",
  ko: "포크 수 또는 이슈 수를 아직 가져오지 못해 커뮤니티 균형은 중간값으로 추정했습니다. GitHub에 연결해 동기화하면 갱신됩니다.",
};

/** The vitality grade of one repository, folded until the reader asks for the details. */
export function RepoVitalitySection({ repo, locale }: { repo: Repo; locale: SupportedLocale }) {
  const [expanded, setExpanded] = useState(false);
  const vitality = useMemo(
    () => scoreRepoVitality({ ...repo, licenseSpdx: repo.license }, { locale }),
    [locale, repo],
  );
  const partial = repo.forks === undefined || repo.openIssues === undefined;
  return (
    <div>
      <RepoVitalityCard
        embedded
        vitality={vitality}
        locale={locale}
        defaultExpanded={false}
        onToggleExpanded={setExpanded}
      />
      {expanded && partial && (
        <p
          data-testid="vitality-partial-data"
          className="m-0 px-4 pb-4 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
        >
          {PARTIAL_DATA[locale]}
        </p>
      )}
    </div>
  );
}
