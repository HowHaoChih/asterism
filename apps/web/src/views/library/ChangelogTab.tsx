import { useState } from "react";
import { buildStarLibraryChangelog, type Repo, type SupportedLocale } from "@asterism/core";
import {
  StarLibraryChangelogPanel,
  type StarLibraryChangelogReportView,
} from "../../components/StarLibraryChangelogPanel";
import {
  comparableSnapshots,
  readBaseline,
  snapshotLibrary,
  writeBaseline,
  type BaselineRepo,
  type ChangelogBaseline,
} from "./changelogBaseline";
import type { LibraryEntry } from "./model";

interface Copy {
  baseline: (date: string, count: string) => string;
  none: string;
  privacy: string;
  compare: string;
  create: string;
  update: string;
  saved: string;
  failed: string;
  noLicense: string;
}

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    baseline: (date, count) => `Baseline: ${date}, repositories: ${count}`,
    none: "No baseline yet. Save one now, and come back later to see which licenses changed, which projects were archived and which ones took off.",
    privacy: "Stays on this device: names, stars, archived flags, licenses and tag counts. Never your notes.",
    compare: "Compare with baseline",
    create: "Save baseline",
    update: "Update baseline",
    saved: "Baseline saved. The next comparison starts from here.",
    failed: "The browser could not store the baseline.",
    noLicense: "no recognized license",
  },
  "zh-TW": {
    baseline: (date, count) => `上次基準：${date}，共 ${count} 個專案`,
    none: "還沒有基準快照。先建立一份，之後回來就能看到哪些專案改了授權、被封存或星數爆發。",
    privacy: "只存在這台裝置：專案名稱、星數、封存狀態、授權與標籤數量，絕不包含你的筆記。",
    compare: "與上次基準比對",
    create: "建立基準快照",
    update: "更新基準快照",
    saved: "已儲存基準快照，下次會從這裡開始比對。",
    failed: "瀏覽器無法儲存基準快照。",
    noLicense: "無可辨識授權",
  },
  "zh-CN": {
    baseline: (date, count) => `上次基准：${date}，共 ${count} 个项目`,
    none: "还没有基准快照。先创建一份，之后回来就能看到哪些项目改了许可证、被归档或星数暴涨。",
    privacy: "只保存在这台设备：项目名称、星数、归档状态、许可证与标签数量，绝不包含你的笔记。",
    compare: "与上次基准比对",
    create: "创建基准快照",
    update: "更新基准快照",
    saved: "已保存基准快照，下次会从这里开始比对。",
    failed: "浏览器无法保存基准快照。",
    noLicense: "无可识别许可证",
  },
  ja: {
    baseline: (date, count) => `前回の基準: ${date}、${count} 件`,
    none: "基準スナップショットはまだありません。今保存しておくと、次回ライセンスの変更、アーカイブ、スターの急増を確認できます。",
    privacy: "この端末だけに保存: 名前、スター数、アーカイブ状態、ライセンス、タグの数。メモは含みません。",
    compare: "前回の基準と比較",
    create: "基準を保存",
    update: "基準を更新",
    saved: "基準を保存しました。次回はここから比較します。",
    failed: "ブラウザーに基準を保存できませんでした。",
    noLicense: "認識できるライセンスなし",
  },
  ko: {
    baseline: (date, count) => `이전 기준: ${date}, 저장소 ${count}개`,
    none: "아직 기준 스냅샷이 없습니다. 지금 저장해 두면 다음에 라이선스 변경, 보관 처리, 스타 급증을 확인할 수 있습니다.",
    privacy: "이 기기에만 저장: 이름, 스타 수, 보관 상태, 라이선스, 태그 수. 메모는 포함하지 않습니다.",
    compare: "이전 기준과 비교",
    create: "기준 저장",
    update: "기준 업데이트",
    saved: "기준을 저장했습니다. 다음 비교는 여기서 시작합니다.",
    failed: "브라우저에 기준을 저장할 수 없습니다.",
    noLicense: "인식된 라이선스 없음",
  },
};

const ACTION = { height: 30, padding: "0 11px", fontSize: 12.5 } as const;

function compare(
  baseline: ChangelogBaseline,
  current: readonly BaselineRepo[],
  locale: SupportedLocale,
): StarLibraryChangelogReportView {
  const snapshots = comparableSnapshots(baseline.repos, current);
  const report = buildStarLibraryChangelog(snapshots.previous, snapshots.current, { locale });
  return {
    ...report,
    licenseShifts: report.licenseShifts.map((shift) => ({
      ...shift,
      previousLicense: shift.previousLicense || COPY[locale].noLicense,
      currentLicense: shift.currentLicense || COPY[locale].noLicense,
    })),
  };
}

interface ChangelogTabProps {
  entries: readonly LibraryEntry[];
  repos: Record<string, Repo>;
  locale: SupportedLocale;
  onOpen: (fullName: string) => void;
}

/** What happened to the library since the stored baseline, licenses and archived projects first. */
export function ChangelogTab({ entries, repos, locale, onOpen }: ChangelogTabProps) {
  const copy = COPY[locale];
  const [baseline, setBaseline] = useState(readBaseline);
  // Compared right away, so the changes are on screen before the baseline can be replaced.
  const [report, setReport] = useState(
    () => baseline && compare(baseline, snapshotLibrary(entries, repos), locale),
  );
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const save = () => {
    const next = { savedAt: new Date().toISOString(), repos: snapshotLibrary(entries, repos) };
    if (!writeBaseline(next)) {
      setMessage({ text: copy.failed, error: true });
      return;
    }
    setBaseline(next);
    setReport(null);
    setMessage({ text: copy.saved });
  };

  return (
    <div data-testid="library-changelog" className="min-w-0">
      <p data-testid="changelog-baseline" className="m-0 leading-[1.6] text-[var(--ink-secondary)]">
        {baseline
          ? copy.baseline(
              new Date(baseline.savedAt).toLocaleString(locale, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
              baseline.repos.length.toLocaleString(locale),
            )
          : copy.none}
      </p>
      <p className="m-0 mt-1 text-[12px] leading-[1.5] text-[var(--ink-muted)]">{copy.privacy}</p>
      <div className="mb-4 mt-3 flex flex-wrap items-center gap-2">
        {baseline && (
          <button
            type="button"
            data-testid="changelog-compare"
            onClick={() => {
              setReport(compare(baseline, snapshotLibrary(entries, repos), locale));
              setMessage(null);
            }}
            className="btn-primary [@media(hover:none)]:min-h-11"
            style={ACTION}
          >
            {copy.compare}
          </button>
        )}
        <button
          type="button"
          data-testid="changelog-save-baseline"
          onClick={save}
          className={`${baseline ? "btn-secondary" : "btn-primary"} [@media(hover:none)]:min-h-11`}
          style={ACTION}
        >
          {baseline ? copy.update : copy.create}
        </button>
        <span
          role="status"
          className="min-w-0 text-[12.5px]"
          style={{ color: message?.error ? "var(--status-danger)" : "var(--ink-secondary)" }}
        >
          {message?.text}
        </span>
      </div>
      {report && (
        <StarLibraryChangelogPanel report={report} locale={locale} onSelectRepo={onOpen} />
      )}
    </div>
  );
}
