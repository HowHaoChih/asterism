import type { SinceLastVisitLocale } from "@asterism/core";

/** The wording around the recap; what happened to a project is worded by the engine. */
export interface SinceLastVisitStrings {
  title: string;
  close: string;
  /** The date of the last visit and the whole days since then. */
  since: (date: string, days: number) => string;
  sinceUnknown: string;
  changed: (count: number) => string;
  library: (before: number, after: number) => string;
  pushed: (count: number) => string;
  highlights: string;
  next: string;
  all: string;
  /** Follows the visible name of a section, so it starts with a separator. */
  count: (count: number) => string;
  leftOut: (count: number) => string;
  open: (name: string) => string;
  startWith: (name: string) => string;
  firstTitle: string;
  firstBody: (count: number) => string;
  emptyTitle: string;
  emptyBody: string;
  calmTitle: string;
  calmBody: string;
  notSeen: string;
  markSeen: string;
  seen: string;
  done: string;
  notSaved: string;
  privacy: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
  downloadFailed: string;
}

export const SINCE_LAST_VISIT_STRINGS: Record<SinceLastVisitLocale, SinceLastVisitStrings> = {
  "zh-TW": {
    title: "上次造訪後的變化",
    close: "關閉上次造訪後的變化",
    since: (date, days) => `${date}，${days === 0 ? "不到一天前" : `${days} 天前`}`,
    sinceUnknown: "上次造訪日期不明",
    changed: (count) => `${count} 個專案有變化`,
    library: (before, after) => `收藏 ${before} → ${after}`,
    pushed: (count) => `${count} 個有新推送`,
    highlights: "先看這些",
    next: "建議的下一步",
    all: "所有變化",
    count: (count) => `，${count} 個專案`,
    leftOut: (count) => `另有 ${count} 個未列出。`,
    open: (name) => `開啟 ${name}`,
    startWith: (name) => `從 ${name} 開始`,
    firstTitle: "從今天開始記錄",
    firstBody: (count) =>
      `已記下目前收藏的 ${count} 個專案。下次打開時，這裡會列出新版本、封存、授權變更與星數變化。`,
    emptyTitle: "收藏目前是空的",
    emptyBody: "先收藏或保留幾個專案，之後就能在這裡看到它們的變化。",
    calmTitle: "一切如常",
    calmBody: "上次造訪後沒有值得注意的變化，可以放心繼續。",
    notSeen: "標記前，下次打開仍會看到同一份回顧。",
    markSeen: "標記為已看過",
    seen: "已標記，下次會從現在開始比較。",
    done: "完成",
    notSaved: "瀏覽器無法儲存這次造訪，下次無法從現在開始比較。",
    privacy: "比較只在這台裝置上進行。摘要僅含數量與日期，不含專案名稱、筆記與帳號。",
    copy: "複製摘要",
    copied: "已複製摘要",
    copyFailed: "複製失敗，請再試一次",
    download: "下載 Markdown",
    downloaded: "已下載摘要",
    downloadFailed: "下載失敗，請再試一次",
  },
  "zh-CN": {
    title: "上次访问后的变化",
    close: "关闭上次访问后的变化",
    since: (date, days) => `${date}，${days === 0 ? "不到一天前" : `${days} 天前`}`,
    sinceUnknown: "上次访问日期不明",
    changed: (count) => `${count} 个项目有变化`,
    library: (before, after) => `收藏库 ${before} → ${after}`,
    pushed: (count) => `${count} 个有新推送`,
    highlights: "先看这些",
    next: "建议的下一步",
    all: "所有变化",
    count: (count) => `，${count} 个项目`,
    leftOut: (count) => `另有 ${count} 个未列出。`,
    open: (name) => `打开 ${name}`,
    startWith: (name) => `从 ${name} 开始`,
    firstTitle: "从今天开始记录",
    firstBody: (count) =>
      `已记下目前收藏的 ${count} 个项目。下次打开时，这里会列出新版本、归档、许可证变更与星标数变化。`,
    emptyTitle: "收藏目前是空的",
    emptyBody: "先收藏或保留几个项目，之后就能在这里看到它们的变化。",
    calmTitle: "一切如常",
    calmBody: "上次访问后没有值得注意的变化，可以放心继续。",
    notSeen: "标记前，下次打开仍会看到同一份回顾。",
    markSeen: "标记为已看过",
    seen: "已标记，下次会从现在开始比较。",
    done: "完成",
    notSaved: "浏览器无法保存这次访问，下次无法从现在开始比较。",
    privacy: "比较只在这台设备上进行。摘要仅含数量与日期，不含项目名称、笔记与账号。",
    copy: "复制摘要",
    copied: "已复制摘要",
    copyFailed: "复制失败，请重试",
    download: "下载 Markdown",
    downloaded: "已下载摘要",
    downloadFailed: "下载失败，请重试",
  },
  en: {
    title: "Since your last visit",
    close: "Close the recap",
    since: (date, days) =>
      `${date}, ${days === 0 ? "less than a day ago" : days === 1 ? "1 day ago" : `${days} days ago`}`,
    sinceUnknown: "Date of the last visit unknown",
    changed: (count) => (count === 1 ? "1 project changed" : `${count} projects changed`),
    library: (before, after) => `Library ${before} → ${after}`,
    pushed: (count) => `${count} with new commits`,
    highlights: "Look at these first",
    next: "Suggested next steps",
    all: "All changes",
    count: (count) => (count === 1 ? ", 1 project" : `, ${count} projects`),
    leftOut: (count) => `${count} more not listed.`,
    open: (name) => `Open ${name}`,
    startWith: (name) => `Start with ${name}`,
    firstTitle: "Your record starts today",
    firstBody: (count) =>
      `Asterism has noted ${count === 1 ? "the 1 project" : `the ${count} projects`} in your library. Next time, this is where you will see new releases, archived projects, license changes and star growth.`,
    emptyTitle: "Your library is empty right now",
    emptyBody: "Star or save a few projects, and their changes will show up here.",
    calmTitle: "All quiet",
    calmBody: "Nothing notable has changed since your last visit.",
    notSeen: "Until you mark it, this recap comes back next time.",
    markSeen: "Mark as seen",
    seen: "Marked. The next recap starts from now.",
    done: "Done",
    notSaved: "This browser cannot save the visit, so the next recap cannot start from now.",
    privacy:
      "The comparison stays on this device. The summary has counts and dates only: no project names, notes or account names.",
    copy: "Copy summary",
    copied: "Summary copied",
    copyFailed: "Copy failed, try again",
    download: "Download Markdown",
    downloaded: "Summary downloaded",
    downloadFailed: "Download failed, try again",
  },
  ja: {
    title: "前回の訪問からの変化",
    close: "前回の訪問からの変化を閉じる",
    since: (date, days) => `${date}、${days === 0 ? "1 日以内" : `${days} 日前`}`,
    sinceUnknown: "前回の訪問日は不明",
    changed: (count) => `${count} 件に変化`,
    library: (before, after) => `ライブラリ ${before} → ${after}`,
    pushed: (count) => `${count} 件に新しいプッシュ`,
    highlights: "まず確認したいもの",
    next: "次のおすすめ",
    all: "すべての変化",
    count: (count) => `、${count} 件`,
    leftOut: (count) => `ほか ${count} 件は表示していません。`,
    open: (name) => `${name} を開く`,
    startWith: (name) => `${name} から始める`,
    firstTitle: "今日から記録を始めます",
    firstBody: (count) =>
      `ライブラリの ${count} 件を記録しました。次に開くと、新しいリリース、アーカイブ、ライセンスの変更、スターの伸びがここに並びます。`,
    emptyTitle: "ライブラリは今は空です",
    emptyBody: "いくつかスターを付けるか保存すると、その変化がここに表示されます。",
    calmTitle: "変わりありません",
    calmBody: "前回の訪問から目立った変化はありません。",
    notSeen: "確認済みにするまで、次回も同じ内容が表示されます。",
    markSeen: "確認済みにする",
    seen: "確認済みにしました。次回は今の状態と比べます。",
    done: "完了",
    notSaved: "ブラウザーに保存できないため、次回は今の状態と比べられません。",
    privacy:
      "比較はこの端末の中だけで行います。サマリーは件数と日付だけで、プロジェクト名、ノート、アカウント名は含みません。",
    copy: "サマリーをコピー",
    copied: "サマリーをコピーしました",
    copyFailed: "コピーできませんでした。もう一度お試しください",
    download: "Markdown を保存",
    downloaded: "サマリーを保存しました",
    downloadFailed: "保存できませんでした。もう一度お試しください",
  },
  ko: {
    title: "지난 방문 이후 변화",
    close: "지난 방문 이후 변화 닫기",
    since: (date, days) => `${date}, ${days === 0 ? "하루 이내" : `${days}일 전`}`,
    sinceUnknown: "지난 방문 날짜를 알 수 없음",
    changed: (count) => `프로젝트 ${count}개에 변화`,
    library: (before, after) => `라이브러리 ${before} → ${after}`,
    pushed: (count) => `${count}개에 새 푸시`,
    highlights: "먼저 볼 것",
    next: "추천 다음 단계",
    all: "모든 변화",
    count: (count) => `, 프로젝트 ${count}개`,
    leftOut: (count) => `${count}개는 목록에 표시하지 않았습니다.`,
    open: (name) => `${name} 열기`,
    startWith: (name) => `${name}부터 시작`,
    firstTitle: "오늘부터 기록합니다",
    firstBody: (count) =>
      `라이브러리의 프로젝트 ${count}개를 기록했습니다. 다음에 열면 새 릴리스, 보관 처리, 라이선스 변경, 스타 증가가 여기에 표시됩니다.`,
    emptyTitle: "라이브러리가 지금 비어 있습니다",
    emptyBody: "프로젝트 몇 개에 스타를 달거나 저장하면 변화가 여기에 표시됩니다.",
    calmTitle: "별일 없습니다",
    calmBody: "지난 방문 이후 눈에 띄는 변화가 없습니다.",
    notSeen: "확인함으로 표시하기 전에는 다음에도 같은 내용이 보입니다.",
    markSeen: "확인함으로 표시",
    seen: "표시했습니다. 다음에는 지금 상태와 비교합니다.",
    done: "완료",
    notSaved: "브라우저에 저장할 수 없어 다음에 지금 상태와 비교할 수 없습니다.",
    privacy:
      "비교는 이 기기에서만 이루어집니다. 요약에는 개수와 날짜만 있고 프로젝트 이름, 노트, 계정 이름은 없습니다.",
    copy: "요약 복사",
    copied: "요약을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 다시 시도하세요",
    download: "Markdown 다운로드",
    downloaded: "요약을 다운로드했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요",
  },
};
