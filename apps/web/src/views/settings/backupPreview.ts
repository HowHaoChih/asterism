import {
  computeStateSnapshotDiff,
  type AsterismState,
  type StateSnapshotComparable,
  type SupportedLocale,
} from "@asterism/core";
import type { BackupDiffPreviewView } from "../../components/BackupRestoreModal";
import { validateAndNormalizeImportedState } from "../../store/stateMigrations";

/** Data the diff does not count, or counts without looking at every field. */
const OTHER_SECTIONS = [
  "config",
  "events",
  "decisions",
  "curationRules",
  "starCollections",
  "savedViews",
  "repoUsageStatus",
  "exploreCaptures",
  "tasteMemory",
] as const satisfies readonly (keyof AsterismState)[];

const OTHER_CHANGES: Record<SupportedLocale, string> = {
  "zh-TW": "比對完成：規則內容、檢視或偏好設定等其他資料會換成快照中的版本。",
  "zh-CN": "比对完成：规则内容、视图或偏好设置等其他数据会换成快照中的版本。",
  en: "Comparison complete: other data, such as rule details, views or preferences, is replaced by the version in the snapshot.",
  ja: "比較完了：ルールの内容、ビュー、環境設定など、その他のデータがスナップショットの内容に置き換わります。",
  ko: "비교 완료: 규칙 내용, 보기, 환경설정 등 다른 데이터가 스냅샷의 내용으로 바뀝니다.",
};

/** JSON that does not depend on the order of the keys. */
function canonical(value: unknown): string {
  return (
    JSON.stringify(value, (_key, item: unknown) =>
      item !== null && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : item,
    ) ?? ""
  );
}

function toComparable(state: AsterismState): StateSnapshotComparable {
  return {
    repos: state.repos,
    // Notes and tags kept after an undone decision are the reader's work too.
    decisions: { ...state.decisionAnnotations, ...state.decisions },
    tastemakers: state.config.tastemakers,
    curationRules: state.curationRules,
    collections: state.starCollections,
  };
}

/** Whether a rule on both sides differs in any field, such as its conditions. */
function replacesRules(current: AsterismState, incoming: AsterismState): boolean {
  const before = new Map((current.curationRules ?? []).map((rule) => [rule.id, canonical(rule)]));
  return (incoming.curationRules ?? []).some((rule) => {
    const previous = before.get(rule.id);
    return previous !== undefined && previous !== canonical(rule);
  });
}

/**
 * What restoring `stored`, a snapshot as it was saved, would change. Throws when the app could not
 * load the snapshot.
 */
export function previewRestore(
  current: AsterismState,
  stored: AsterismState,
  locale: SupportedLocale,
): BackupDiffPreviewView {
  // Loading fills in a missing version as well.
  const result = validateAndNormalizeImportedState({
    ...stored,
    version: stored.version === undefined ? 2 : stored.version,
  });
  if (!result.ok) throw new Error(result.error);
  const incoming = result.state;

  const report = computeStateSnapshotDiff(toComparable(current), toComparable(incoming), locale);
  // The diff must not promise "no change" or "nothing lost" about data it did not look at.
  const understated =
    report.risk === "no_change"
      ? OTHER_SECTIONS.some((key) => canonical(current[key]) !== canonical(incoming[key]))
      : report.risk === "safe" && replacesRules(current, incoming);

  return {
    risk: understated ? "moderate" : report.risk,
    starsAdded: report.stars.added.length,
    starsRemoved: report.stars.removed.length,
    starsUnchanged: report.stars.unchangedCount,
    notesAdded: report.notes.addedCount,
    notesRemoved: report.notes.removedCount,
    notesModified: report.notes.modifiedCount,
    tastemakersAdded: report.tastemakers.added.length,
    tastemakersRemoved: report.tastemakers.removed.length,
    rulesAdded: report.curationRules.addedIds.length,
    rulesRemoved: report.curationRules.removedIds.length,
    summaryLine: understated ? OTHER_CHANGES[locale] : report.summaryLine,
  };
}
