import type { ContributionImportError, ContributionLabelFilter, SupportedLocale } from "@asterism/core";

export type ContributionProblem = ContributionImportError | "file" | "failed" | "offline" | "rateLimited";
/** Why there is no search: the demo never asks GitHub, or no account is connected. */
export type ContributionBlock = "demo" | "disconnected";
export type ContributionPeriod = "any" | "week" | "month" | "quarter";

/** Texts of the dialog. The labels of the report itself come from `getContributionRadarCopy`. */
export interface ContributionRadarStrings {
  subtitle: string;
  close: string;
  starredOnly: string;
  language: string;
  anyLanguage: string;
  topic: string;
  topicHint: string;
  scan: string;
  cancel: string;
  scanning: string;
  ready: string;
  readyHint: string;
  scopeChanged: string;
  blocked: Record<ContributionBlock, string>;
  settings: string;
  problems: Record<ContributionProblem, string>;
  usePaste: string;
  paste: string;
  pasteLabel: string;
  pasteHint: string;
  pasteCommand: string;
  read: string;
  chooseFile: string;
  example: string;
  labelGroup: string;
  labels: Record<ContributionLabelFilter, string>;
  periodGroup: string;
  periods: Record<ContributionPeriod, string>;
  available: string;
  found: (issues: string, repos: string) => string;
  searchedStars: (searched: string, available: string) => string;
  searchedPublic: (searched: string) => string;
  newestOnly: string;
  incomplete: string;
  cut: (count: string) => string;
  leftOut: (count: string) => string;
  noProjects: string;
  noIssues: string;
  noMatch: (count: string) => string;
  clearFilters: string;
  openedBy: (login: string) => string;
  opensGithub: string;
  showMore: (count: string) => string;
  format: string;
  formats: { markdown: string; text: string };
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
  downloadFailed: string;
}

export const CONTRIBUTION_RADAR_STRINGS: Record<SupportedLocale, ContributionRadarStrings> = {
  "zh-TW": {
    subtitle: "從你的星標專案或熱門公開專案中，找出歡迎新貢獻者的開放議題。排序只依據公開標籤與活動，實際難度請以議題內容為準。",
    close: "關閉",
    starredOnly: "只看星標專案",
    language: "語言",
    anyLanguage: "所有語言",
    topic: "主題",
    topicHint: "例如 cli",
    scan: "搜尋 GitHub",
    cancel: "取消",
    scanning: "正在搜尋 GitHub…",
    ready: "選好範圍，就可以開始搜尋。",
    readyHint: "搜尋時只會把專案名稱、語言與主題送到 GitHub。",
    scopeChanged: "範圍已變更，請重新搜尋以取得新的議題。",
    blocked: {
      demo: "展示模式不會連線到 GitHub。你可以貼上議題資料，或先載入範例。",
      disconnected: "連接 GitHub 後就能直接搜尋。你也可以貼上議題資料。",
    },
    settings: "前往設定",
    problems: {
      empty: "還沒有貼上任何內容。",
      tooLarge: "內容太大，最多 20 MB。",
      invalidJson: "這不是有效的 JSON。",
      noIssues: "找不到可用的 GitHub 議題。",
      file: "無法讀取這個檔案。",
      failed: "無法搜尋 GitHub，請稍後再試。",
      offline: "目前無法連線到 GitHub。請檢查網路，或改為貼上議題資料。",
      rateLimited: "已達到 GitHub 的搜尋次數上限。請過幾分鐘再試，或改為貼上議題資料。",
    },
    usePaste: "改為貼上資料",
    paste: "貼上議題資料",
    pasteLabel: "議題 JSON",
    pasteHint: "支援 GitHub API 的回應與 GitHub CLI 的輸出。內容只在本機處理。可以用這個指令取得：",
    pasteCommand: "取得議題的指令",
    read: "讀取議題",
    chooseFile: "選擇檔案",
    example: "載入範例",
    labelGroup: "標籤",
    labels: { all: "全部", goodFirst: "適合首次貢獻", helpWanted: "徵求協助", docs: "文件" },
    periodGroup: "更新時間",
    periods: { any: "不限時間", week: "7 天內", month: "30 天內", quarter: "90 天內" },
    available: "尚無人處理",
    found: (issues, repos) => `${repos} 個專案中有 ${issues} 個議題`,
    searchedStars: (searched, available) => `已搜尋 ${available} 個符合範圍的星標專案中，最近活躍的 ${searched} 個。`,
    searchedPublic: (searched) => `已搜尋 ${searched} 個最近更新、至少有 50 顆星的公開專案。`,
    newestOnly: "議題較多，只讀取最近更新的部分。",
    incomplete: "有些專案無法搜尋，可能已改名或 GitHub 暫時沒有回應，因此清單可能不完整。",
    cut: (count) => `只讀取前 ${count} 筆。`,
    leftOut: (count) => `略過 ${count} 筆：已關閉、重複、無法讀取，或沒有邀請貢獻的標籤。`,
    noProjects: "沒有符合這個範圍的專案。試試其他語言或主題。",
    noIssues: "目前沒有找到歡迎新貢獻者的議題。試試其他範圍，或過幾天再看看。",
    noMatch: (count) => `目前的篩選條件隱藏了 ${count} 個議題。`,
    clearFilters: "清除篩選條件",
    openedBy: (login) => `由 @${login} 提出`,
    opensGithub: "在 GitHub 開啟",
    showMore: (count) => `再顯示 ${count} 個`,
    format: "格式",
    formats: { markdown: "Markdown", text: "純文字" },
    copy: "複製清單",
    copied: "已複製",
    copyFailed: "無法複製，請改用下載。",
    download: "下載",
    downloaded: "已開始下載",
    downloadFailed: "無法下載，請改用複製。",
  },
  "zh-CN": {
    subtitle: "从你的星标项目或热门公开项目中，找出欢迎新贡献者的开放议题。排序只依据公开标签与活动，实际难度请以议题内容为准。",
    close: "关闭",
    starredOnly: "只看星标项目",
    language: "语言",
    anyLanguage: "所有语言",
    topic: "主题",
    topicHint: "例如 cli",
    scan: "搜索 GitHub",
    cancel: "取消",
    scanning: "正在搜索 GitHub…",
    ready: "选好范围，就可以开始搜索。",
    readyHint: "搜索时只会把项目名称、语言与主题发送到 GitHub。",
    scopeChanged: "范围已更改，请重新搜索以获取新的议题。",
    blocked: {
      demo: "演示模式不会连接 GitHub。你可以粘贴议题数据，或先载入示例。",
      disconnected: "连接 GitHub 后就能直接搜索。你也可以粘贴议题数据。",
    },
    settings: "前往设置",
    problems: {
      empty: "还没有粘贴任何内容。",
      tooLarge: "内容太大，最多 20 MB。",
      invalidJson: "这不是有效的 JSON。",
      noIssues: "找不到可用的 GitHub 议题。",
      file: "无法读取这个文件。",
      failed: "无法搜索 GitHub，请稍后再试。",
      offline: "目前无法连接 GitHub。请检查网络，或改为粘贴议题数据。",
      rateLimited: "已达到 GitHub 的搜索次数上限。请过几分钟再试，或改为粘贴议题数据。",
    },
    usePaste: "改为粘贴数据",
    paste: "粘贴议题数据",
    pasteLabel: "议题 JSON",
    pasteHint: "支持 GitHub API 的响应与 GitHub CLI 的输出。内容只在本机处理。可以用这个命令获取：",
    pasteCommand: "获取议题的命令",
    read: "读取议题",
    chooseFile: "选择文件",
    example: "载入示例",
    labelGroup: "标签",
    labels: { all: "全部", goodFirst: "适合首次贡献", helpWanted: "征求协助", docs: "文档" },
    periodGroup: "更新时间",
    periods: { any: "不限时间", week: "7 天内", month: "30 天内", quarter: "90 天内" },
    available: "尚无人处理",
    found: (issues, repos) => `${repos} 个项目中有 ${issues} 个议题`,
    searchedStars: (searched, available) => `已搜索 ${available} 个符合范围的星标项目中，最近活跃的 ${searched} 个。`,
    searchedPublic: (searched) => `已搜索 ${searched} 个最近更新、至少有 50 颗星的公开项目。`,
    newestOnly: "议题较多，只读取最近更新的部分。",
    incomplete: "有些项目无法搜索，可能已改名或 GitHub 暂时没有响应，因此列表可能不完整。",
    cut: (count) => `只读取前 ${count} 条。`,
    leftOut: (count) => `略过 ${count} 条：已关闭、重复、无法读取，或没有邀请贡献的标签。`,
    noProjects: "没有符合这个范围的项目。试试其他语言或主题。",
    noIssues: "目前没有找到欢迎新贡献者的议题。试试其他范围，或过几天再看看。",
    noMatch: (count) => `当前的筛选条件隐藏了 ${count} 个议题。`,
    clearFilters: "清除筛选条件",
    openedBy: (login) => `由 @${login} 提出`,
    opensGithub: "在 GitHub 打开",
    showMore: (count) => `再显示 ${count} 个`,
    format: "格式",
    formats: { markdown: "Markdown", text: "纯文本" },
    copy: "复制列表",
    copied: "已复制",
    copyFailed: "无法复制，请改用下载。",
    download: "下载",
    downloaded: "已开始下载",
    downloadFailed: "无法下载，请改用复制。",
  },
  en: {
    subtitle:
      "Finds open issues that welcome new contributors, in your starred projects or in popular public ones. The order comes from public labels and activity only, so read the issue to judge the real effort.",
    close: "Close",
    starredOnly: "Starred only",
    language: "Language",
    anyLanguage: "Any language",
    topic: "Topic",
    topicHint: "For example cli",
    scan: "Search GitHub",
    cancel: "Cancel",
    scanning: "Searching GitHub…",
    ready: "Choose where to look, then start the search.",
    readyHint: "Only project names, the language and the topic are sent to GitHub.",
    scopeChanged: "You changed where to look. Search again to get new issues.",
    blocked: {
      demo: "Demo mode never contacts GitHub. Paste issue data, or start with the example.",
      disconnected: "Connect GitHub to search from here. You can also paste issue data.",
    },
    settings: "Open settings",
    problems: {
      empty: "There is nothing to read yet.",
      tooLarge: "This is too large. The limit is 20 MB.",
      invalidJson: "This is not valid JSON.",
      noIssues: "No usable GitHub issue was found.",
      file: "This file could not be read.",
      failed: "GitHub could not be searched. Try again later.",
      offline: "GitHub is out of reach. Check your connection, or paste issue data instead.",
      rateLimited: "GitHub's search limit is reached. Try again in a few minutes, or paste issue data instead.",
    },
    usePaste: "Paste data instead",
    paste: "Paste issue data",
    pasteLabel: "Issues as JSON",
    pasteHint: "Reads responses of the GitHub API and output of the GitHub CLI, on this device only. This command gets some:",
    pasteCommand: "Command that gets issues",
    read: "Read issues",
    chooseFile: "Choose a file",
    example: "Load the example",
    labelGroup: "Label",
    labels: { all: "All", goodFirst: "Good first issue", helpWanted: "Help wanted", docs: "Docs" },
    periodGroup: "Updated",
    periods: { any: "Any time", week: "7 days", month: "30 days", quarter: "90 days" },
    available: "Not taken yet",
    found: (issues, repos) => `Issues: ${issues} · Projects: ${repos}`,
    searchedStars: (searched, available) =>
      `Searched starred projects: ${searched} of ${available} in this scope, most recently active first.`,
    searchedPublic: (searched) => `Searched recently updated public projects with 50 stars or more: ${searched}.`,
    newestOnly: "There are many issues, so only the most recently updated ones were read.",
    incomplete:
      "Some projects could not be searched, because they were renamed or GitHub did not answer. The list may be incomplete.",
    cut: (count) => `Only the first ${count} entries were read.`,
    leftOut: (count) => `Left out: ${count} (closed, repeated, unreadable or without a label that invites contributions).`,
    noProjects: "No project matches. Try another language or topic.",
    noIssues: "No issue welcomes new contributors right now. Look somewhere else, or come back in a few days.",
    noMatch: (count) => `Issues hidden by your filters: ${count}`,
    clearFilters: "Clear filters",
    openedBy: (login) => `Opened by @${login}`,
    opensGithub: "opens GitHub",
    showMore: (count) => `Show ${count} more`,
    format: "Format",
    formats: { markdown: "Markdown", text: "Plain text" },
    copy: "Copy list",
    copied: "Copied",
    copyFailed: "Could not copy. Download the list instead.",
    download: "Download",
    downloaded: "Download started",
    downloadFailed: "Could not download. Copy the list instead.",
  },
  ja: {
    subtitle:
      "スター済みのプロジェクトや人気の公開プロジェクトから、新しいコントリビューターを歓迎する Issue を探します。並び順は公開ラベルとアクティビティだけに基づくため、実際の難しさは Issue の内容で確認してください。",
    close: "閉じる",
    starredOnly: "スター済みのみ",
    language: "言語",
    anyLanguage: "すべての言語",
    topic: "トピック",
    topicHint: "例: cli",
    scan: "GitHub を検索",
    cancel: "キャンセル",
    scanning: "GitHub を検索しています…",
    ready: "範囲を選んで検索を始めてください。",
    readyHint: "GitHub に送るのは、プロジェクト名、言語、トピックだけです。",
    scopeChanged: "範囲が変わりました。もう一度検索すると新しい Issue を取得できます。",
    blocked: {
      demo: "デモモードでは GitHub に接続しません。Issue のデータを貼り付けるか、サンプルを読み込んでください。",
      disconnected: "GitHub に接続すると、ここから検索できます。Issue のデータを貼り付けることもできます。",
    },
    settings: "設定を開く",
    problems: {
      empty: "まだ何も貼り付けられていません。",
      tooLarge: "サイズが大きすぎます。上限は 20 MB です。",
      invalidJson: "有効な JSON ではありません。",
      noIssues: "使用できる GitHub の Issue が見つかりません。",
      file: "このファイルを読み込めませんでした。",
      failed: "GitHub を検索できませんでした。しばらくしてからもう一度お試しください。",
      offline: "GitHub に接続できません。ネットワークを確認するか、Issue のデータを貼り付けてください。",
      rateLimited:
        "GitHub の検索回数の上限に達しました。数分後にもう一度試すか、Issue のデータを貼り付けてください。",
    },
    usePaste: "データを貼り付ける",
    paste: "Issue のデータを貼り付け",
    pasteLabel: "Issue の JSON",
    pasteHint: "GitHub API のレスポンスと GitHub CLI の出力に対応し、この端末内だけで処理します。次のコマンドで取得できます。",
    pasteCommand: "Issue を取得するコマンド",
    read: "Issue を読み込む",
    chooseFile: "ファイルを選択",
    example: "サンプルを読み込む",
    labelGroup: "ラベル",
    labels: { all: "すべて", goodFirst: "初めての貢献向け", helpWanted: "協力者募集", docs: "ドキュメント" },
    periodGroup: "更新日",
    periods: { any: "期間指定なし", week: "7 日以内", month: "30 日以内", quarter: "90 日以内" },
    available: "担当者なし",
    found: (issues, repos) => `${repos} 件のプロジェクトに ${issues} 件の Issue`,
    searchedStars: (searched, available) =>
      `範囲に合うスター済みプロジェクト ${available} 件のうち、最近活発な ${searched} 件を検索しました。`,
    searchedPublic: (searched) => `最近更新された、スター 50 以上の公開プロジェクト ${searched} 件を検索しました。`,
    newestOnly: "Issue が多いため、最近更新されたものだけを読み込みました。",
    incomplete:
      "名前の変更や GitHub の応答なしにより検索できないプロジェクトがあったため、一覧は完全ではない可能性があります。",
    cut: (count) => `先頭の ${count} 件だけを読み込みました。`,
    leftOut: (count) => `${count} 件を除外しました（クローズ済み、重複、読み取り不可、または貢献を募るラベルなし）。`,
    noProjects: "この範囲に合うプロジェクトがありません。別の言語やトピックをお試しください。",
    noIssues: "新しいコントリビューターを歓迎する Issue は見つかりませんでした。範囲を変えるか、数日後にもう一度お試しください。",
    noMatch: (count) => `現在のフィルターで ${count} 件の Issue が非表示です。`,
    clearFilters: "フィルターを解除",
    openedBy: (login) => `@${login} が作成`,
    opensGithub: "GitHub で開く",
    showMore: (count) => `さらに ${count} 件を表示`,
    format: "形式",
    formats: { markdown: "Markdown", text: "テキスト" },
    copy: "一覧をコピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした。ダウンロードをお試しください。",
    download: "ダウンロード",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードできませんでした。コピーをお試しください。",
  },
  ko: {
    subtitle:
      "내가 스타한 프로젝트나 인기 있는 공개 프로젝트에서 새로운 기여자를 환영하는 이슈를 찾습니다. 순서는 공개 라벨과 활동만으로 정하므로, 실제 난이도는 이슈 내용에서 확인하세요.",
    close: "닫기",
    starredOnly: "스타한 프로젝트만",
    language: "언어",
    anyLanguage: "모든 언어",
    topic: "토픽",
    topicHint: "예: cli",
    scan: "GitHub 검색",
    cancel: "취소",
    scanning: "GitHub를 검색하는 중…",
    ready: "범위를 고르고 검색을 시작하세요.",
    readyHint: "GitHub에는 프로젝트 이름, 언어, 토픽만 보냅니다.",
    scopeChanged: "범위가 바뀌었습니다. 다시 검색하면 새 이슈를 가져옵니다.",
    blocked: {
      demo: "데모 모드에서는 GitHub에 연결하지 않습니다. 이슈 데이터를 붙여넣거나 예시를 불러오세요.",
      disconnected: "GitHub를 연결하면 여기서 바로 검색할 수 있습니다. 이슈 데이터를 붙여넣을 수도 있습니다.",
    },
    settings: "설정 열기",
    problems: {
      empty: "아직 붙여넣은 내용이 없습니다.",
      tooLarge: "내용이 너무 큽니다. 최대 20MB까지 가능합니다.",
      invalidJson: "올바른 JSON이 아닙니다.",
      noIssues: "사용할 수 있는 GitHub 이슈가 없습니다.",
      file: "이 파일을 읽을 수 없습니다.",
      failed: "GitHub를 검색하지 못했습니다. 잠시 후 다시 시도하세요.",
      offline: "GitHub에 연결할 수 없습니다. 네트워크를 확인하거나 이슈 데이터를 붙여넣으세요.",
      rateLimited: "GitHub 검색 한도에 도달했습니다. 몇 분 뒤에 다시 시도하거나 이슈 데이터를 붙여넣으세요.",
    },
    usePaste: "데이터 붙여넣기",
    paste: "이슈 데이터 붙여넣기",
    pasteLabel: "이슈 JSON",
    pasteHint: "GitHub API 응답과 GitHub CLI 출력을 지원하며 이 기기에서만 처리합니다. 다음 명령으로 가져올 수 있습니다.",
    pasteCommand: "이슈를 가져오는 명령",
    read: "이슈 읽기",
    chooseFile: "파일 선택",
    example: "예시 불러오기",
    labelGroup: "라벨",
    labels: { all: "전체", goodFirst: "첫 기여용", helpWanted: "도움 요청", docs: "문서" },
    periodGroup: "업데이트",
    periods: { any: "전체 기간", week: "7일 이내", month: "30일 이내", quarter: "90일 이내" },
    available: "담당자 없음",
    found: (issues, repos) => `프로젝트 ${repos}개에서 이슈 ${issues}개`,
    searchedStars: (searched, available) =>
      `범위에 맞는 스타한 프로젝트 ${available}개 중 최근 활발한 ${searched}개를 검색했습니다.`,
    searchedPublic: (searched) => `최근 업데이트된 스타 50개 이상의 공개 프로젝트 ${searched}개를 검색했습니다.`,
    newestOnly: "이슈가 많아 최근에 업데이트된 것만 읽었습니다.",
    incomplete:
      "이름이 바뀌었거나 GitHub가 응답하지 않아 검색하지 못한 프로젝트가 있습니다. 목록이 완전하지 않을 수 있습니다.",
    cut: (count) => `처음 ${count}개만 읽었습니다.`,
    leftOut: (count) => `${count}개를 제외했습니다(닫힘, 중복, 읽을 수 없음 또는 기여를 요청하는 라벨 없음).`,
    noProjects: "이 범위에 맞는 프로젝트가 없습니다. 다른 언어나 토픽을 골라 보세요.",
    noIssues: "지금은 새로운 기여자를 환영하는 이슈가 없습니다. 범위를 바꾸거나 며칠 뒤에 다시 확인하세요.",
    noMatch: (count) => `현재 필터로 이슈 ${count}개가 숨겨져 있습니다.`,
    clearFilters: "필터 지우기",
    openedBy: (login) => `@${login} 님이 등록`,
    opensGithub: "GitHub에서 열기",
    showMore: (count) => `${count}개 더 보기`,
    format: "형식",
    formats: { markdown: "Markdown", text: "일반 텍스트" },
    copy: "목록 복사",
    copied: "복사했습니다",
    copyFailed: "복사하지 못했습니다. 다운로드를 이용하세요.",
    download: "다운로드",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 복사를 이용하세요.",
  },
};
