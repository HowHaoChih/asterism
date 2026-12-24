import type { WeeklyReviewLocale, WeeklyReviewSectionId } from "@asterism/core";

/** The wording around the plan; titles and reasons of the actions come from the planner. */
export interface WeeklyReviewStrings {
  title: string;
  close: string;
  week: (start: string, end: string) => string;
  steps: string;
  stepOf: (step: number, total: number, title: string) => string;
  /** Follows the visible name of a step, so it starts with a separator. */
  stepDone: (done: number, total: number) => string;
  focusTitle: string;
  focusShort: string;
  focusBody: string;
  sectionShort: Record<WeeklyReviewSectionId, string>;
  wrapTitle: string;
  wrapShort: string;
  wrapBody: string;
  focusGoal: string;
  planGoal: string;
  progress: (done: number, total: number, percent: number) => string;
  minutes: (count: number) => string;
  minutesLeft: (count: number) => string;
  leftOut: (count: number) => string;
  open: (name: string) => string;
  sectionClear: string;
  back: string;
  next: string;
  finish: string;
  emptyTitle: string;
  emptyBody: string;
  clearTitle: string;
  clearBody: string;
  finishedTitle: string;
  finishedBody: string;
  notSaved: string;
  privacy: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
  downloadFailed: string;
}

export const WEEKLY_REVIEW_STRINGS: Record<WeeklyReviewLocale, WeeklyReviewStrings> = {
  "zh-TW": {
    title: "每週回顧精靈",
    close: "關閉每週回顧精靈",
    week: (start, end) => `${start} 至 ${end}`,
    steps: "回顧步驟",
    stepOf: (step, total, title) => `第 ${step} 步，共 ${total} 步：${title}`,
    stepDone: (done, total) => `，已完成 ${done} / ${total}`,
    focusTitle: "本週重點",
    focusShort: "重點",
    focusBody: "時間不多的話，先完成這幾項就好。勾選會保留到這週結束。",
    sectionShort: { review: "複習", queue: "研讀", notes: "筆記", stale: "停滯", risk: "風險" },
    wrapTitle: "收尾與分享",
    wrapShort: "收尾",
    wrapBody: "看看這週走到哪裡，再把摘要帶走。",
    focusGoal: "重點目標",
    planGoal: "整份計畫",
    progress: (done, total, percent) => `${done} / ${total}（${percent}%）`,
    minutes: (count) => `${count} 分鐘`,
    minutesLeft: (count) => `還剩約 ${count} 分鐘`,
    leftOut: (count) => `另有 ${count} 項符合條件，這週先不排入。`,
    open: (name) => `開啟 ${name}`,
    sectionClear: "這部分目前沒有需要處理的項目。",
    back: "上一步",
    next: "下一步",
    finish: "完成回顧",
    emptyTitle: "還沒有可以回顧的收藏",
    emptyBody: "收藏幾個專案，或把想讀的加入研讀清單，下次打開就會有一份為你排好的計畫。",
    clearTitle: "這週很清爽",
    clearBody: "沒有到期的研讀、缺漏的筆記或維護警訊。下週再來看看就好。",
    finishedTitle: "這週的計畫都完成了",
    finishedBody: "辛苦了。新的計畫會在下週一（UTC）開始。",
    notSaved: "瀏覽器無法儲存，關閉後勾選不會保留。",
    privacy: "勾選只存在這台裝置。摘要不含專案名稱、筆記內容與帳號。",
    copy: "複製摘要",
    copied: "已複製摘要",
    copyFailed: "複製失敗，請再試一次",
    download: "下載 Markdown",
    downloaded: "已下載摘要",
    downloadFailed: "下載失敗，請再試一次",
  },
  "zh-CN": {
    title: "每周回顾向导",
    close: "关闭每周回顾向导",
    week: (start, end) => `${start} 至 ${end}`,
    steps: "回顾步骤",
    stepOf: (step, total, title) => `第 ${step} 步，共 ${total} 步：${title}`,
    stepDone: (done, total) => `，已完成 ${done} / ${total}`,
    focusTitle: "本周重点",
    focusShort: "重点",
    focusBody: "时间不多的话，先完成这几项就好。勾选会保留到这周结束。",
    sectionShort: { review: "复习", queue: "研读", notes: "笔记", stale: "停滞", risk: "风险" },
    wrapTitle: "收尾与分享",
    wrapShort: "收尾",
    wrapBody: "看看这周走到哪里，再把摘要带走。",
    focusGoal: "重点目标",
    planGoal: "整份计划",
    progress: (done, total, percent) => `${done} / ${total}（${percent}%）`,
    minutes: (count) => `${count} 分钟`,
    minutesLeft: (count) => `还剩约 ${count} 分钟`,
    leftOut: (count) => `另有 ${count} 项符合条件，这周先不排入。`,
    open: (name) => `打开 ${name}`,
    sectionClear: "这部分目前没有需要处理的项目。",
    back: "上一步",
    next: "下一步",
    finish: "完成回顾",
    emptyTitle: "还没有可以回顾的收藏",
    emptyBody: "收藏几个项目，或把想读的加入研读清单，下次打开就会有一份为你排好的计划。",
    clearTitle: "这周很清爽",
    clearBody: "没有到期的研读、缺漏的笔记或维护警讯。下周再来看看就好。",
    finishedTitle: "这周的计划都完成了",
    finishedBody: "辛苦了。新的计划会在下周一（UTC）开始。",
    notSaved: "浏览器无法保存，关闭后勾选不会保留。",
    privacy: "勾选只保存在这台设备。摘要不含项目名称、笔记内容与账号。",
    copy: "复制摘要",
    copied: "已复制摘要",
    copyFailed: "复制失败，请再试一次",
    download: "下载 Markdown",
    downloaded: "已下载摘要",
    downloadFailed: "下载失败，请再试一次",
  },
  en: {
    title: "Weekly review wizard",
    close: "Close the weekly review wizard",
    week: (start, end) => `${start} to ${end}`,
    steps: "Review steps",
    stepOf: (step, total, title) => `Step ${step} of ${total}: ${title}`,
    stepDone: (done, total) => `, ${done} of ${total} done`,
    focusTitle: "Focus this week",
    focusShort: "Focus",
    focusBody: "Short on time? These alone are enough. Check marks stay until the week ends.",
    sectionShort: { review: "Reviews", queue: "Reading", notes: "Notes", stale: "Stale", risk: "Risks" },
    wrapTitle: "Wrap up and share",
    wrapShort: "Wrap up",
    wrapBody: "See how far the week has come, then take the summary with you.",
    focusGoal: "Focus goal",
    planGoal: "Whole plan",
    progress: (done, total, percent) => `${done} / ${total} (${percent}%)`,
    minutes: (count) => `${count} min`,
    minutesLeft: (count) => `About ${count} min left`,
    leftOut: (count) => `${count} more would qualify and can wait for another week.`,
    open: (name) => `Open ${name}`,
    sectionClear: "Nothing needs attention here right now.",
    back: "Back",
    next: "Next",
    finish: "Finish review",
    emptyTitle: "Nothing to review yet",
    emptyBody:
      "Star a few projects, or add something to your reading queue. The next time you open this, a plan will be waiting.",
    clearTitle: "A clear week",
    clearBody: "No reading is due, no note is missing and nothing looks at risk. Come back next week.",
    finishedTitle: "This week’s plan is complete",
    finishedBody: "Well done. A new plan starts next Monday (UTC).",
    notSaved: "This browser cannot save, so check marks are lost when you close this.",
    privacy:
      "Check marks stay on this device. The summary leaves out project names, note text and account names.",
    copy: "Copy summary",
    copied: "Summary copied",
    copyFailed: "Copy failed, try again",
    download: "Download Markdown",
    downloaded: "Summary downloaded",
    downloadFailed: "Download failed, try again",
  },
  ja: {
    title: "週次レビューウィザード",
    close: "週次レビューウィザードを閉じる",
    week: (start, end) => `${start} 〜 ${end}`,
    steps: "レビューの手順",
    stepOf: (step, total, title) => `ステップ ${step} / ${total}：${title}`,
    stepDone: (done, total) => `、${total} 件中 ${done} 件完了`,
    focusTitle: "今週の重点",
    focusShort: "重点",
    focusBody: "時間がなければ、まずこれだけで十分です。チェックは今週いっぱい残ります。",
    sectionShort: { review: "復習", queue: "読書", notes: "メモ", stale: "停滞", risk: "リスク" },
    wrapTitle: "まとめと共有",
    wrapShort: "まとめ",
    wrapBody: "今週の進み具合を確かめて、要約を持ち帰りましょう。",
    focusGoal: "重点の目標",
    planGoal: "計画全体",
    progress: (done, total, percent) => `${done} / ${total}（${percent}%）`,
    minutes: (count) => `${count} 分`,
    minutesLeft: (count) => `残り約 ${count} 分`,
    leftOut: (count) => `ほかに ${count} 件が該当しますが、今週は見送ります。`,
    open: (name) => `${name} を開く`,
    sectionClear: "ここで対応が必要なものは今のところありません。",
    back: "戻る",
    next: "次へ",
    finish: "レビューを終える",
    emptyTitle: "見直すものはまだありません",
    emptyBody:
      "プロジェクトにスターを付けるか、読書キューに追加してみましょう。次に開いたとき、計画が用意されています。",
    clearTitle: "すっきりした一週間です",
    clearBody: "期限の来た読書も、足りないメモも、保守の警告もありません。また来週どうぞ。",
    finishedTitle: "今週の計画はすべて完了です",
    finishedBody: "お疲れさまでした。次の計画は来週月曜日（UTC）に始まります。",
    notSaved: "ブラウザーに保存できないため、閉じるとチェックは失われます。",
    privacy:
      "チェックはこの端末にのみ保存されます。要約にプロジェクト名、メモの内容、アカウント名は含まれません。",
    copy: "要約をコピー",
    copied: "要約をコピーしました",
    copyFailed: "コピーに失敗しました。もう一度お試しください",
    download: "Markdown をダウンロード",
    downloaded: "要約をダウンロードしました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください",
  },
  ko: {
    title: "주간 리뷰 마법사",
    close: "주간 리뷰 마법사 닫기",
    week: (start, end) => `${start} ~ ${end}`,
    steps: "리뷰 단계",
    stepOf: (step, total, title) => `${total}단계 중 ${step}단계: ${title}`,
    stepDone: (done, total) => `, ${total}개 중 ${done}개 완료`,
    focusTitle: "이번 주 핵심",
    focusShort: "핵심",
    focusBody: "시간이 부족하면 이것만 끝내도 충분합니다. 체크 표시는 이번 주가 끝날 때까지 남습니다.",
    sectionShort: { review: "복습", queue: "읽기", notes: "메모", stale: "정체", risk: "위험" },
    wrapTitle: "마무리와 공유",
    wrapShort: "마무리",
    wrapBody: "이번 주에 얼마나 왔는지 확인하고 요약을 가져가세요.",
    focusGoal: "핵심 목표",
    planGoal: "전체 계획",
    progress: (done, total, percent) => `${done} / ${total} (${percent}%)`,
    minutes: (count) => `${count}분`,
    minutesLeft: (count) => `약 ${count}분 남음`,
    leftOut: (count) => `해당하는 항목이 ${count}개 더 있지만 이번 주에는 넣지 않았습니다.`,
    open: (name) => `${name} 열기`,
    sectionClear: "지금 여기서 처리할 항목은 없습니다.",
    back: "이전",
    next: "다음",
    finish: "리뷰 마치기",
    emptyTitle: "아직 리뷰할 항목이 없습니다",
    emptyBody:
      "프로젝트에 스타를 붙이거나 독서 큐에 추가해 보세요. 다음에 열면 계획이 준비되어 있을 것입니다.",
    clearTitle: "여유로운 한 주입니다",
    clearBody: "기한이 된 읽기도, 빠진 메모도, 유지보수 경고도 없습니다. 다음 주에 다시 확인하세요.",
    finishedTitle: "이번 주 계획을 모두 마쳤습니다",
    finishedBody: "수고하셨습니다. 새 계획은 다음 주 월요일(UTC)에 시작됩니다.",
    notSaved: "브라우저에 저장할 수 없어 닫으면 체크 표시가 사라집니다.",
    privacy:
      "체크 표시는 이 기기에만 저장됩니다. 요약에는 프로젝트 이름, 메모 내용, 계정 이름이 포함되지 않습니다.",
    copy: "요약 복사",
    copied: "요약을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 다시 시도해 주세요",
    download: "Markdown 다운로드",
    downloaded: "요약을 다운로드했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도해 주세요",
  },
};
