import type { GistConflictChoice, GistSyncOutcome, GistSyncTrigger, SupportedLocale } from "@asterism/core";

/** Copy of the conflict list and the sync log. It loads with the sync dialog. */
export interface GistJournalStrings {
  conflictTitle: (count: number) => string;
  conflictIntro: string;
  applyAll: string;
  choices: Record<GistConflictChoice, string>;
  thisDevice: string;
  inGist: string;
  merged: (value: string) => string;
  empty: string;
  chosen: (count: number) => string;
  words: Record<"keep" | "skip" | "queued" | "reading" | "done", string>;
  historyTitle: string;
  historyEmpty: string;
  triggers: Record<GistSyncTrigger, string>;
  outcomes: Record<GistSyncOutcome, string>;
  counts: (device: number, gist: number) => string;
  reasons: Record<"review" | "storage" | "remote_changed" | "concurrent_write" | "unknown", string>;
}

export const GIST_JOURNAL_STRINGS: Record<SupportedLocale, GistJournalStrings> = {
  "zh-TW": {
    conflictTitle: (count) => `逐項解決衝突（${count}）`,
    conflictIntro: "這些項目兩邊都改過。預設保留兩者並合併，也可以逐項指定只留一邊。",
    applyAll: "全部套用",
    choices: { both: "保留兩者並合併", local: "只留本機", remote: "只留 Gist" },
    thisDevice: "本機版本",
    inGist: "Gist 版本",
    merged: (value) => `合併後：${value}`,
    empty: "（空白）",
    chosen: (count) => `有 ${count} 個項目指定只留一邊，確認後依你的選擇套用。`,
    words: { keep: "收錄", skip: "略過", queued: "待讀", reading: "研讀中", done: "已完成" },
    historyTitle: "同步紀錄",
    historyEmpty: "這台裝置還沒有同步紀錄。",
    triggers: { startup: "啟動", foreground: "回到前景", edit: "編輯後自動", manual: "手動", offline: "離線補推" },
    outcomes: {
      unchanged: "沒有變更",
      merged: "已合併到本機",
      pushed: "已推送",
      attention: "暫停，需要處理",
      failed: "失敗",
    },
    counts: (device, gist) => `本機 ${device} 筆、Gist ${gist} 筆`,
    reasons: {
      review: "需要比對後再決定",
      storage: "本機儲存失敗",
      remote_changed: "Gist 剛被變更",
      concurrent_write: "另一台裝置同時寫入",
      unknown: "未知錯誤",
    },
  },
  "zh-CN": {
    conflictTitle: (count) => `逐项解决冲突（${count}）`,
    conflictIntro: "这些项目两边都改过。默认保留两者并合并，也可以逐项指定只留一边。",
    applyAll: "全部应用",
    choices: { both: "保留两者并合并", local: "只留本机", remote: "只留 Gist" },
    thisDevice: "本机版本",
    inGist: "Gist 版本",
    merged: (value) => `合并后：${value}`,
    empty: "（空白）",
    chosen: (count) => `有 ${count} 个项目指定只留一边，确认后按你的选择应用。`,
    words: { keep: "收录", skip: "略过", queued: "待读", reading: "研读中", done: "已完成" },
    historyTitle: "同步记录",
    historyEmpty: "这台设备还没有同步记录。",
    triggers: { startup: "启动", foreground: "回到前台", edit: "编辑后自动", manual: "手动", offline: "离线补推" },
    outcomes: {
      unchanged: "没有更改",
      merged: "已合并到本机",
      pushed: "已推送",
      attention: "暂停，需要处理",
      failed: "失败",
    },
    counts: (device, gist) => `本机 ${device} 条、Gist ${gist} 条`,
    reasons: {
      review: "需要比对后再决定",
      storage: "本机存储失败",
      remote_changed: "Gist 刚被更改",
      concurrent_write: "另一台设备同时写入",
      unknown: "未知错误",
    },
  },
  en: {
    conflictTitle: (count) => `Resolve conflicts one by one (${count})`,
    conflictIntro: "Both sides changed these. They are kept and merged unless you pick one side for an item.",
    applyAll: "Apply to all",
    choices: { both: "Keep both and merge", local: "Keep this device", remote: "Keep the Gist" },
    thisDevice: "This device",
    inGist: "In the Gist",
    merged: (value) => `After merging: ${value}`,
    empty: "(empty)",
    chosen: (count) => `Items kept from one side only: ${count}. They are applied as you chose.`,
    words: { keep: "Kept", skip: "Skipped", queued: "Queued", reading: "Reading", done: "Done" },
    historyTitle: "Sync history",
    historyEmpty: "This device has no sync history yet.",
    triggers: { startup: "Start", foreground: "Return to app", edit: "After editing", manual: "Manual", offline: "Offline catch-up" },
    outcomes: {
      unchanged: "No changes",
      merged: "Merged into this device",
      pushed: "Pushed",
      attention: "Paused, needs you",
      failed: "Failed",
    },
    counts: (device, gist) => `${device} on this device, ${gist} in the Gist`,
    reasons: {
      review: "Compare before deciding",
      storage: "Could not save on this device",
      remote_changed: "The Gist just changed",
      concurrent_write: "Another device wrote at the same time",
      unknown: "Unknown error",
    },
  },
  ja: {
    conflictTitle: (count) => `競合を 1 件ずつ解決（${count}）`,
    conflictIntro: "両方で変更された項目です。既定では両方を残して統合します。項目ごとに片方だけを選ぶこともできます。",
    applyAll: "すべてに適用",
    choices: { both: "両方残して統合", local: "この端末だけ残す", remote: "Gist だけ残す" },
    thisDevice: "この端末",
    inGist: "Gist 側",
    merged: (value) => `統合後：${value}`,
    empty: "（空）",
    chosen: (count) => `片方だけを残す項目が ${count} 件あります。選択どおりに適用します。`,
    words: { keep: "保存", skip: "スキップ", queued: "未読", reading: "読書中", done: "完了" },
    historyTitle: "同期の履歴",
    historyEmpty: "この端末にはまだ同期の履歴がありません。",
    triggers: { startup: "起動", foreground: "アプリに復帰", edit: "編集後の自動", manual: "手動", offline: "オフライン分の再送" },
    outcomes: {
      unchanged: "変更なし",
      merged: "この端末に統合",
      pushed: "送信済み",
      attention: "一時停止・要対応",
      failed: "失敗",
    },
    counts: (device, gist) => `端末 ${device} 件、Gist ${gist} 件`,
    reasons: {
      review: "比較してから判断してください",
      storage: "この端末に保存できませんでした",
      remote_changed: "Gist が直前に変更されました",
      concurrent_write: "別の端末が同時に書き込みました",
      unknown: "不明なエラー",
    },
  },
  ko: {
    conflictTitle: (count) => `충돌 하나씩 해결 (${count})`,
    conflictIntro: "양쪽에서 모두 변경한 항목입니다. 기본값은 둘 다 유지해 병합하며, 항목마다 한쪽만 고를 수도 있습니다.",
    applyAll: "모두에 적용",
    choices: { both: "둘 다 유지하고 병합", local: "이 기기만 유지", remote: "Gist만 유지" },
    thisDevice: "이 기기 버전",
    inGist: "Gist 버전",
    merged: (value) => `병합 후: ${value}`,
    empty: "(비어 있음)",
    chosen: (count) => `한쪽만 유지하는 항목이 ${count}개입니다. 선택한 대로 적용합니다.`,
    words: { keep: "보관", skip: "건너뜀", queued: "대기", reading: "읽는 중", done: "완료" },
    historyTitle: "동기화 기록",
    historyEmpty: "이 기기에는 아직 동기화 기록이 없습니다.",
    triggers: { startup: "시작", foreground: "앱으로 복귀", edit: "편집 후 자동", manual: "수동", offline: "오프라인 재전송" },
    outcomes: {
      unchanged: "변경 없음",
      merged: "이 기기에 병합",
      pushed: "업로드함",
      attention: "일시 중지, 확인 필요",
      failed: "실패",
    },
    counts: (device, gist) => `기기 ${device}개, Gist ${gist}개`,
    reasons: {
      review: "비교한 뒤 결정하세요",
      storage: "이 기기에 저장하지 못했습니다",
      remote_changed: "Gist가 방금 변경되었습니다",
      concurrent_write: "다른 기기가 동시에 기록했습니다",
      unknown: "알 수 없는 오류",
    },
  },
};
