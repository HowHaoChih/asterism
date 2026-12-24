import type { SupportedLocale, TasteTwinImportError } from "@asterism/core";

export type TasteTwinSourceKind = "known" | "github" | "paste";
export type TasteTwinTab = "explore" | "shared" | "theirs" | "mine" | "topics" | "summary";
export type TasteTwinProblem = TasteTwinImportError | "login" | "self" | "noStars" | "file" | "failed";

/** Texts of the dialog. The labels of the report itself come from `getTasteTwinCopy` in core. */
export interface TasteTwinStrings {
  subtitle: string;
  close: string;
  sourceLabel: string;
  sources: Record<TasteTwinSourceKind, string>;
  person: string;
  personStars: (login: string, count: string) => string;
  personHint: string;
  noPeople: string;
  login: string;
  loginHint: string;
  offline: string;
  usePaste: string;
  settings: string;
  paste: string;
  pasteHint: string;
  pasteLogin: string;
  chooseFile: string;
  compare: string;
  cancel: string;
  reading: (login: string) => string;
  emptyLibrary: string;
  emptyLibraryHint: string;
  problems: Record<TasteTwinProblem, string>;
  again: string;
  starsCut: (count: string) => string;
  listCut: string;
  skipped: (count: string) => string;
  listsLeftOut: (count: string) => string;
  resultTabs: string;
  tabs: Record<TasteTwinTab, string>;
  emptyShared: string;
  emptyExplore: string;
  emptySide: string;
  emptyTopics: string;
  showing: (shown: string, total: string) => string;
  opensGithub: string;
  archived: string;
  localOnly: string;
  because: { familiar: (topics: string) => string; newGround: (topics: string) => string; gem: string };
  readLater: string;
  queued: string;
  queueFull: string;
  people: string;
  makers: string;
  curatorMatch: (count: string) => string;
  makerMatch: (count: string) => string;
  twinMatch: (count: string) => string;
  follow: string;
  followed: string;
  format: string;
  formats: { markdown: string; text: string };
  includeLogins: string;
  includeLoginsHint: string;
  includeLocal: string;
  includeLocalHint: string;
  preview: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
  downloadFailed: string;
}

export const TASTE_TWIN_STRINGS: Record<SupportedLocale, TasteTwinStrings> = {
  "zh-TW": {
    subtitle: "把你的星標館藏與另一位策展人的公開星標放在一起比較。比較在本機進行，不會送出你的筆記。",
    close: "關閉品味雙生",
    sourceLabel: "比較對象",
    sources: { known: "已同步的伯樂", github: "GitHub 帳號", paste: "貼上清單" },
    person: "選擇伯樂",
    personStars: (login, count) => `@${login}（${count} 個星標）`,
    personHint: "使用已同步到這裡的星標，不會發出請求。",
    noPeople: "還沒有已同步的伯樂。請輸入 GitHub 帳號，或貼上星標清單。",
    login: "GitHub 帳號",
    loginHint: "使用你現有的 GitHub 連線讀取對方最新的 1,000 個公開星標。",
    offline: "讀取 GitHub 需要即時模式與 GitHub 連線。沒有連線時，可以貼上對方的星標清單。",
    usePaste: "改為貼上清單",
    settings: "前往設定",
    paste: "對方的星標清單",
    pasteHint: "支援 GitHub API 的 JSON、CSV、Markdown，或每行一個 owner/repo，上限 10 MB。內容只在本機解析。",
    pasteLogin: "對方的 GitHub 帳號（選填）",
    chooseFile: "選擇檔案",
    compare: "比較",
    cancel: "取消",
    reading: (login) => `正在讀取 @${login} 的公開星標…`,
    emptyLibrary: "你的館藏還是空的",
    emptyLibraryHint: "先同步 GitHub 星標，或在探索中保留幾個專案，再回來比較。",
    problems: {
      login: "這不是有效的 GitHub 帳號。",
      self: "這是你自己的帳號，請選擇另一個人。",
      noStars: "這個帳號沒有公開的星標。",
      empty: "清單是空的。",
      tooLarge: "清單太大，請縮小後再試。",
      invalidJson: "這份 JSON 不完整或格式有誤。",
      unknownFormat: "無法辨識這份清單的格式。",
      noRepos: "清單裡找不到 GitHub 專案。",
      file: "無法讀取這個檔案。",
      failed: "無法讀取星標，請稍後再試，或貼上清單。",
    },
    again: "換個對象",
    starsCut: (count) => `只讀取了最新的 ${count} 個星標。`,
    listCut: "清單很長，只讀取了前面的部分。",
    skipped: (count) => `已略過 ${count} 個無法辨識的項目。`,
    listsLeftOut: (count) => `已排除 ${count} 個清單類專案。`,
    resultTabs: "比較結果",
    tabs: { explore: "建議", shared: "共同", theirs: "只有對方", mine: "只有我", topics: "主題", summary: "摘要" },
    emptyShared: "目前沒有共同的專案。「建議」會列出最適合認識對方的起點。",
    emptyExplore: "對方的清單裡沒有新的建議。",
    emptySide: "這一側沒有獨有的專案。",
    emptyTopics: "主題資料不足，無法比較。",
    showing: (shown, total) => `顯示 ${shown} / ${total}，較少人知道的排在前面`,
    opensGithub: "在 GitHub 開啟",
    archived: "已封存",
    localOnly: "只存在本機",
    because: {
      familiar: (topics) => `與你喜歡的主題相符：${topics}`,
      newGround: (topics) => `對方的強項，你還不熟：${topics}`,
      gem: "較少人知道的專案",
    },
    readLater: "稍後閱讀",
    queued: "已加入",
    queueFull: "研讀清單已滿，請先完成或移除幾個專案。",
    people: "值得追蹤的人",
    makers: "對方欣賞的作者",
    curatorMatch: (count) => `也收藏了對方的 ${count} 個專案`,
    makerMatch: (count) => `對方收藏了其 ${count} 個專案`,
    twinMatch: (count) => `與你有 ${count} 個共同專案`,
    follow: "追蹤",
    followed: "已追蹤",
    format: "格式",
    formats: { markdown: "Markdown", text: "純文字" },
    includeLogins: "寫出雙方的帳號",
    includeLoginsHint: "未勾選時，摘要不會出現任何人的帳號。",
    includeLocal: "包含只存在本機的專案",
    includeLocalHint: "這些專案沒有公開的星標，預設只顯示數量。",
    preview: "摘要預覽",
    copy: "複製摘要",
    copied: "已複製",
    copyFailed: "無法複製，請改用下載。",
    download: "下載",
    downloaded: "已開始下載",
    downloadFailed: "下載失敗，請再試一次。",
  },
  "zh-CN": {
    subtitle: "把你的星标库与另一位策展人的公开星标放在一起比较。比较在本机进行，不会发送你的笔记。",
    close: "关闭品味双生",
    sourceLabel: "比较对象",
    sources: { known: "已同步的伯乐", github: "GitHub 账号", paste: "粘贴列表" },
    person: "选择伯乐",
    personStars: (login, count) => `@${login}（${count} 个星标）`,
    personHint: "使用已同步到这里的星标，不会发出请求。",
    noPeople: "还没有已同步的伯乐。请输入 GitHub 账号，或粘贴星标列表。",
    login: "GitHub 账号",
    loginHint: "使用你现有的 GitHub 连接读取对方最新的 1,000 个公开星标。",
    offline: "读取 GitHub 需要实时模式与 GitHub 连接。没有连接时，可以粘贴对方的星标列表。",
    usePaste: "改为粘贴列表",
    settings: "前往设置",
    paste: "对方的星标列表",
    pasteHint: "支持 GitHub API 的 JSON、CSV、Markdown，或每行一个 owner/repo，上限 10 MB。内容只在本机解析。",
    pasteLogin: "对方的 GitHub 账号（选填）",
    chooseFile: "选择文件",
    compare: "比较",
    cancel: "取消",
    reading: (login) => `正在读取 @${login} 的公开星标…`,
    emptyLibrary: "你的收藏还是空的",
    emptyLibraryHint: "先同步 GitHub 星标，或在探索中保留几个项目，再回来比较。",
    problems: {
      login: "这不是有效的 GitHub 账号。",
      self: "这是你自己的账号，请选择另一个人。",
      noStars: "这个账号没有公开的星标。",
      empty: "列表是空的。",
      tooLarge: "列表太大，请缩小后再试。",
      invalidJson: "这份 JSON 不完整或格式有误。",
      unknownFormat: "无法识别这份列表的格式。",
      noRepos: "列表里找不到 GitHub 项目。",
      file: "无法读取这个文件。",
      failed: "无法读取星标，请稍后再试，或粘贴列表。",
    },
    again: "换个对象",
    starsCut: (count) => `只读取了最新的 ${count} 个星标。`,
    listCut: "列表很长，只读取了前面的部分。",
    skipped: (count) => `已跳过 ${count} 个无法识别的条目。`,
    listsLeftOut: (count) => `已排除 ${count} 个列表类项目。`,
    resultTabs: "比较结果",
    tabs: { explore: "建议", shared: "共同", theirs: "只有对方", mine: "只有我", topics: "主题", summary: "摘要" },
    emptyShared: "目前没有共同的项目。「建议」会列出最适合认识对方的起点。",
    emptyExplore: "对方的列表里没有新的建议。",
    emptySide: "这一侧没有独有的项目。",
    emptyTopics: "主题数据不足，无法比较。",
    showing: (shown, total) => `显示 ${shown} / ${total}，较少人知道的排在前面`,
    opensGithub: "在 GitHub 打开",
    archived: "已归档",
    localOnly: "只存在本机",
    because: {
      familiar: (topics) => `与你喜欢的主题相符：${topics}`,
      newGround: (topics) => `对方的强项，你还不熟：${topics}`,
      gem: "较少人知道的项目",
    },
    readLater: "稍后阅读",
    queued: "已加入",
    queueFull: "研读清单已满，请先完成或移除几个项目。",
    people: "值得关注的人",
    makers: "对方欣赏的作者",
    curatorMatch: (count) => `也收藏了对方的 ${count} 个项目`,
    makerMatch: (count) => `对方收藏了其 ${count} 个项目`,
    twinMatch: (count) => `与你有 ${count} 个共同项目`,
    follow: "关注",
    followed: "已关注",
    format: "格式",
    formats: { markdown: "Markdown", text: "纯文本" },
    includeLogins: "写出双方的账号",
    includeLoginsHint: "未勾选时，摘要不会出现任何人的账号。",
    includeLocal: "包含只存在本机的项目",
    includeLocalHint: "这些项目没有公开的星标，默认只显示数量。",
    preview: "摘要预览",
    copy: "复制摘要",
    copied: "已复制",
    copyFailed: "无法复制，请改用下载。",
    download: "下载",
    downloaded: "已开始下载",
    downloadFailed: "下载失败，请重试。",
  },
  en: {
    subtitle:
      "Compare your starred library with the public stars of another curator. Everything is compared on this device, and your notes are never sent.",
    close: "Close Taste Twin",
    sourceLabel: "Compare with",
    sources: { known: "Synced curators", github: "GitHub account", paste: "Paste a list" },
    person: "Curator",
    personStars: (login, count) => `@${login} (${count} stars)`,
    personHint: "Uses the stars that are already synced here. No request is sent.",
    noPeople: "No curators are synced yet. Enter a GitHub account or paste a list of stars.",
    login: "GitHub account",
    loginHint: "Reads their newest 1,000 public stars over your existing GitHub connection.",
    offline:
      "Reading from GitHub needs live mode and a GitHub connection. Without one, paste their list of stars instead.",
    usePaste: "Paste a list instead",
    settings: "Open settings",
    paste: "Their list of stars",
    pasteHint:
      "JSON from the GitHub API, CSV, Markdown or one owner/repo per line, up to 10 MB. It is only read on this device.",
    pasteLogin: "Their GitHub account (optional)",
    chooseFile: "Choose a file",
    compare: "Compare",
    cancel: "Cancel",
    reading: (login) => `Reading the public stars of @${login}…`,
    emptyLibrary: "Your library is still empty",
    emptyLibraryHint: "Sync your GitHub stars or keep a few repositories in Explore, then come back.",
    problems: {
      login: "This is not a valid GitHub account name.",
      self: "This is your own account. Choose somebody else.",
      noStars: "This account has no public stars.",
      empty: "The list is empty.",
      tooLarge: "The list is too large. Shorten it and try again.",
      invalidJson: "This JSON is incomplete or damaged.",
      unknownFormat: "The format of this list is not supported.",
      noRepos: "There are no GitHub repositories in this list.",
      file: "This file could not be read.",
      failed: "The stars could not be read. Try again later, or paste a list.",
    },
    again: "Compare with someone else",
    starsCut: (count) => `Only the newest ${count} stars were read.`,
    listCut: "The list is very long, so only its start was read.",
    skipped: (count) => `Entries that could not be read: ${count}.`,
    listsLeftOut: (count) => `Curated lists left out: ${count}.`,
    resultTabs: "Comparison",
    tabs: {
      explore: "Suggestions",
      shared: "Shared",
      theirs: "Only theirs",
      mine: "Only yours",
      topics: "Topics",
      summary: "Summary",
    },
    emptyShared: "Nothing in common yet. Suggestions lists the best places to start.",
    emptyExplore: "Their list has nothing new to suggest.",
    emptySide: "Nothing is unique to this side.",
    emptyTopics: "There are too few topics to compare.",
    showing: (shown, total) => `Showing ${shown} of ${total}, lesser-known ones first`,
    opensGithub: "opens GitHub",
    archived: "Archived",
    localOnly: "Kept locally",
    because: {
      familiar: (topics) => `Matches topics you like: ${topics}`,
      newGround: (topics) => `Their strength, new to you: ${topics}`,
      gem: "A lesser-known project",
    },
    readLater: "Read later",
    queued: "Added",
    queueFull: "The reading queue is full. Finish or remove a few projects first.",
    people: "People to follow",
    makers: "Makers they like",
    curatorMatch: (count) => `Also starred ${count} of their repositories`,
    makerMatch: (count) => `They starred ${count} repositories from this account`,
    twinMatch: (count) => `Repositories in common with you: ${count}`,
    follow: "Follow",
    followed: "Following",
    format: "Format",
    formats: { markdown: "Markdown", text: "Plain text" },
    includeLogins: "Name both accounts",
    includeLoginsHint: "While this is off, the summary names nobody.",
    includeLocal: "Include repositories only kept locally",
    includeLocalHint: "They have no public star, so only their number is given by default.",
    preview: "Summary preview",
    copy: "Copy summary",
    copied: "Copied",
    copyFailed: "Could not copy. Download the file instead.",
    download: "Download",
    downloaded: "Download started",
    downloadFailed: "The download failed. Try again.",
  },
  ja: {
    subtitle:
      "自分のスターライブラリと、ほかのキュレーターの公開スターを比べます。比較は端末内で行い、メモは送信しません。",
    close: "テイストツインを閉じる",
    sourceLabel: "比較する相手",
    sources: { known: "同期済みの人", github: "GitHub アカウント", paste: "リストを貼り付け" },
    person: "キュレーター",
    personStars: (login, count) => `@${login}（スター ${count} 件）`,
    personHint: "すでに同期したスターを使います。通信は発生しません。",
    noPeople: "同期済みのキュレーターがいません。GitHub アカウントを入力するか、スターのリストを貼り付けてください。",
    login: "GitHub アカウント",
    loginHint: "現在の GitHub 接続を使い、相手の新しい公開スターを 1,000 件まで読み込みます。",
    offline:
      "GitHub からの読み込みには、ライブモードと GitHub 接続が必要です。接続がない場合は、相手のスターのリストを貼り付けてください。",
    usePaste: "リストを貼り付ける",
    settings: "設定を開く",
    paste: "相手のスターのリスト",
    pasteHint:
      "GitHub API の JSON、CSV、Markdown、または 1 行に 1 つの owner/repo に対応、最大 10 MB。端末内でのみ解析します。",
    pasteLogin: "相手の GitHub アカウント（任意）",
    chooseFile: "ファイルを選択",
    compare: "比較する",
    cancel: "キャンセル",
    reading: (login) => `@${login} の公開スターを読み込んでいます…`,
    emptyLibrary: "ライブラリはまだ空です",
    emptyLibraryHint: "GitHub のスターを同期するか、探索でプロジェクトを保存してから比較してください。",
    problems: {
      login: "有効な GitHub アカウント名ではありません。",
      self: "自分のアカウントです。別の人を選んでください。",
      noStars: "このアカウントには公開スターがありません。",
      empty: "リストが空です。",
      tooLarge: "リストが大きすぎます。短くしてお試しください。",
      invalidJson: "この JSON は途中で切れているか壊れています。",
      unknownFormat: "このリストの形式には対応していません。",
      noRepos: "リストに GitHub プロジェクトがありません。",
      file: "ファイルを読み込めませんでした。",
      failed: "スターを読み込めませんでした。後でもう一度試すか、リストを貼り付けてください。",
    },
    again: "別の人と比べる",
    starsCut: (count) => `新しいスター ${count} 件だけを読み込みました。`,
    listCut: "リストが長いため、先頭の部分だけを読み込みました。",
    skipped: (count) => `読み取れなかった項目：${count} 件`,
    listsLeftOut: (count) => `除外したリスト系プロジェクト：${count} 件`,
    resultTabs: "比較結果",
    tabs: {
      explore: "おすすめ",
      shared: "共通",
      theirs: "相手だけ",
      mine: "自分だけ",
      topics: "トピック",
      summary: "まとめ",
    },
    emptyShared: "共通のプロジェクトはまだありません。「おすすめ」から見てみてください。",
    emptyExplore: "相手のリストに新しいおすすめはありません。",
    emptySide: "こちら側だけのプロジェクトはありません。",
    emptyTopics: "比較に必要なトピック情報が足りません。",
    showing: (shown, total) => `${total} 件中 ${shown} 件を表示（知名度の低い順）`,
    opensGithub: "GitHub で開く",
    archived: "アーカイブ済み",
    localOnly: "端末内のみ",
    because: {
      familiar: (topics) => `好みのトピックに一致：${topics}`,
      newGround: (topics) => `相手の得意分野で、あなたには新しい：${topics}`,
      gem: "あまり知られていないプロジェクト",
    },
    readLater: "後で読む",
    queued: "追加済み",
    queueFull: "読書キューがいっぱいです。先にいくつか完了するか削除してください。",
    people: "フォロー候補",
    makers: "相手が注目する作者",
    curatorMatch: (count) => `相手のスターのうち ${count} 件にもスター`,
    makerMatch: (count) => `相手がこの作者の ${count} 件にスター`,
    twinMatch: (count) => `あなたと共通のプロジェクト ${count} 件`,
    follow: "フォロー",
    followed: "フォロー中",
    format: "形式",
    formats: { markdown: "Markdown", text: "プレーンテキスト" },
    includeLogins: "両方のアカウント名を載せる",
    includeLoginsHint: "オフのときは、誰の名前も載りません。",
    includeLocal: "端末内だけのプロジェクトを含める",
    includeLocalHint: "公開スターがないため、初期設定では件数だけを載せます。",
    preview: "まとめのプレビュー",
    copy: "まとめをコピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした。ダウンロードしてください。",
    download: "ダウンロード",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
  },
  ko: {
    subtitle:
      "내 스타 라이브러리를 다른 큐레이터의 공개 스타와 비교합니다. 비교는 이 기기에서만 이뤄지며 메모는 전송하지 않습니다.",
    close: "취향 쌍둥이 닫기",
    sourceLabel: "비교 대상",
    sources: { known: "동기화된 큐레이터", github: "GitHub 계정", paste: "목록 붙여넣기" },
    person: "큐레이터",
    personStars: (login, count) => `@${login} (스타 ${count}개)`,
    personHint: "이미 동기화한 스타를 사용하며 요청을 보내지 않습니다.",
    noPeople: "아직 동기화된 큐레이터가 없습니다. GitHub 계정을 입력하거나 스타 목록을 붙여넣으세요.",
    login: "GitHub 계정",
    loginHint: "현재 GitHub 연결로 상대의 최신 공개 스타를 1,000개까지 읽습니다.",
    offline:
      "GitHub에서 읽으려면 라이브 모드와 GitHub 연결이 필요합니다. 연결이 없으면 상대의 스타 목록을 붙여넣으세요.",
    usePaste: "목록 붙여넣기",
    settings: "설정 열기",
    paste: "상대의 스타 목록",
    pasteHint:
      "GitHub API의 JSON, CSV, Markdown 또는 한 줄에 하나씩 적은 owner/repo를 지원하며 최대 10 MB입니다. 이 기기에서만 분석합니다.",
    pasteLogin: "상대의 GitHub 계정(선택)",
    chooseFile: "파일 선택",
    compare: "비교",
    cancel: "취소",
    reading: (login) => `@${login}의 공개 스타를 읽는 중…`,
    emptyLibrary: "라이브러리가 아직 비어 있습니다",
    emptyLibraryHint: "GitHub 스타를 동기화하거나 탐색에서 프로젝트를 보관한 뒤 비교하세요.",
    problems: {
      login: "올바른 GitHub 계정 이름이 아닙니다.",
      self: "본인 계정입니다. 다른 사람을 선택하세요.",
      noStars: "이 계정에는 공개 스타가 없습니다.",
      empty: "목록이 비어 있습니다.",
      tooLarge: "목록이 너무 큽니다. 줄인 뒤 다시 시도하세요.",
      invalidJson: "JSON이 잘렸거나 손상되었습니다.",
      unknownFormat: "지원하지 않는 목록 형식입니다.",
      noRepos: "목록에 GitHub 프로젝트가 없습니다.",
      file: "파일을 읽지 못했습니다.",
      failed: "스타를 읽지 못했습니다. 나중에 다시 시도하거나 목록을 붙여넣으세요.",
    },
    again: "다른 사람과 비교",
    starsCut: (count) => `최신 스타 ${count}개만 읽었습니다.`,
    listCut: "목록이 길어 앞부분만 읽었습니다.",
    skipped: (count) => `읽지 못한 항목: ${count}개`,
    listsLeftOut: (count) => `제외한 목록형 프로젝트: ${count}개`,
    resultTabs: "비교 결과",
    tabs: {
      explore: "추천",
      shared: "공통",
      theirs: "상대만",
      mine: "나만",
      topics: "토픽",
      summary: "요약",
    },
    emptyShared: "아직 공통 프로젝트가 없습니다. 추천에서 시작해 보세요.",
    emptyExplore: "상대의 목록에 새로 추천할 프로젝트가 없습니다.",
    emptySide: "이쪽에만 있는 프로젝트가 없습니다.",
    emptyTopics: "토픽 정보가 부족해 비교할 수 없습니다.",
    showing: (shown, total) => `${total}개 중 ${shown}개 표시, 덜 알려진 순`,
    opensGithub: "GitHub에서 열기",
    archived: "보관 처리됨",
    localOnly: "기기에만 보관",
    because: {
      familiar: (topics) => `좋아하는 토픽과 일치: ${topics}`,
      newGround: (topics) => `상대의 강점이자 나에게 새로운 분야: ${topics}`,
      gem: "덜 알려진 프로젝트",
    },
    readLater: "나중에 읽기",
    queued: "추가됨",
    queueFull: "독서 큐가 가득 찼습니다. 먼저 몇 개를 완료하거나 제거하세요.",
    people: "팔로우할 만한 사람",
    makers: "상대가 좋아하는 제작자",
    curatorMatch: (count) => `상대의 프로젝트 ${count}개를 함께 스타함`,
    makerMatch: (count) => `상대가 이 계정의 프로젝트 ${count}개를 스타함`,
    twinMatch: (count) => `나와 공통인 프로젝트 ${count}개`,
    follow: "팔로우",
    followed: "팔로우 중",
    format: "형식",
    formats: { markdown: "Markdown", text: "일반 텍스트" },
    includeLogins: "두 계정 이름 표시",
    includeLoginsHint: "꺼져 있으면 요약에 누구의 이름도 넣지 않습니다.",
    includeLocal: "기기에만 보관한 프로젝트 포함",
    includeLocalHint: "공개 스타가 없으므로 기본적으로 개수만 표시합니다.",
    preview: "요약 미리보기",
    copy: "요약 복사",
    copied: "복사했습니다",
    copyFailed: "복사할 수 없습니다. 파일로 다운로드하세요.",
    download: "다운로드",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요.",
  },
};
