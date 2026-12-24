import type { SupportedLocale } from "@asterism/core";

/** Why the lists could not be read from GitHub. */
export type StarListsFetchProblem =
  | "unauthorized"
  | "missing_scope"
  | "rate_limit"
  | "network_error"
  | "no_lists"
  | "failed";

/** Texts of the dialog. Labels and notes of the preview come from `getStarListsCopy` in core. */
export interface StarListsImportStrings {
  title: string;
  subtitle: string;
  privacy: string;
  close: string;
  fetchTitle: string;
  fetchHint: string;
  fetch: string;
  fetching: string;
  cancelFetch: string;
  notConnected: string;
  dropHint: string;
  chooseFile: string;
  fileLimit: string;
  pasteLabel: string;
  pastePlaceholder: string;
  preview: string;
  reading: string;
  exportHelp: string;
  exportHint: string;
  copyCommand: string;
  copied: string;
  copyFailed: string;
  fromGithub: string;
  pasted: string;
  changeSource: string;
  previewLabel: string;
  partial: string;
  applyTags: string;
  applyTagsHint: string;
  applyCollections: string;
  applyCollectionsHint: string;
  collection: string;
  collectionOf: (name: string) => string;
  /** Stands in for the name of a list that becomes no collection. */
  noCollection: string;
  collectionNew: (count: string) => string;
  collectionAdd: (count: string, present: string) => string;
  collectionDone: string;
  collectionEmpty: string;
  newCollections: (count: string) => string;
  filledCollections: (count: string) => string;
  selectAll: string;
  selectNew: string;
  selectNone: string;
  selected: (count: string) => string;
  unchanged: (count: string) => string;
  selectList: (name: string) => string;
  /** `count` of `total` repositories of a list are ticked. */
  listCount: (count: string, total: string) => string;
  tagOf: (name: string) => string;
  tag: string;
  noTag: string;
  reposOf: (name: string) => string;
  selectRepo: (repo: string, list: string) => string;
  openRepo: (repo: string) => string;
  stateNew: string;
  stateTag: string;
  stateCollection: string;
  stateDone: string;
  alsoIn: (lists: string) => string;
  showMore: (count: string) => string;
  cancel: string;
  confirm: (count: string) => string;
  nothingToImport: string;
  importing: string;
  wrongType: string;
  readFailed: string;
  importFailed: string;
  /** What to try after an input that could not be read. */
  retryHint: string;
  fetchProblems: Record<StarListsFetchProblem, string>;
}

export const STAR_LISTS_IMPORT_STRINGS: Record<SupportedLocale, StarListsImportStrings> = {
  "zh-TW": {
    title: "匯入 GitHub Star Lists",
    subtitle: "把 GitHub 上分好類的星標清單帶進星標庫，清單名稱會自動成為標籤。",
    privacy: "在這台裝置上解析，檔案與清單不會上傳",
    close: "關閉",
    fetchTitle: "直接從 GitHub 讀取",
    fetchHint: "使用你現有的 GitHub 連線向 api.github.com 讀取，包含私人清單。只讀取，不會修改。",
    fetch: "讀取我的清單",
    fetching: "正在向 GitHub 讀取清單…",
    cancelFetch: "停止讀取",
    notConnected: "目前沒有 GitHub 連線。在設定中連接 GitHub 並切換到即時模式後可直接讀取；現在可以改用檔案或貼上。",
    dropHint: "把匯出的檔案拖到這裡，或",
    chooseFile: "選擇檔案",
    fileLimit: "支援 JSON、CSV、TSV、Markdown 與純文字，上限 5 MiB",
    pasteLabel: "或貼上清單內容",
    pastePlaceholder: "## AI 工具\n- https://github.com/owner/repo",
    preview: "預覽",
    reading: "正在讀取檔案…",
    exportHelp: "怎麼匯出我的清單？",
    exportHint: "GitHub 沒有匯出按鈕。安裝 GitHub CLI 並登入後執行這行指令，再把輸出貼到上方。",
    copyCommand: "複製指令",
    copied: "已複製指令",
    copyFailed: "無法複製，請手動選取指令。",
    fromGithub: "GitHub 上的清單",
    pasted: "貼上的內容",
    changeSource: "更換來源",
    previewLabel: "匯入預覽",
    partial: "GitHub 沒有回傳全部內容，以下只是目前讀到的部分。",
    applyTags: "將清單名稱套用為標籤",
    applyTagsHint: "可以逐一修改標籤。關閉後只匯入專案。",
    applyCollections: "同時建立或更新自訂清單",
    applyCollectionsHint: "每份清單會成為一份自訂清單。名稱已存在時只補上缺少的專案，不會移除任何內容。名稱留空則不建立。",
    collection: "自訂清單",
    collectionOf: (name) => `清單「${name}」的自訂清單名稱`,
    noCollection: "不建立",
    collectionNew: (n) => `新的自訂清單，放入 ${n} 個專案`,
    collectionAdd: (n, present) => `既有的自訂清單，補上 ${n} 個，已有 ${present} 個`,
    collectionDone: "既有的自訂清單，沒有要補上的專案",
    collectionEmpty: "沒有選取專案，不會建立",
    newCollections: (n) => `新增 ${n} 份自訂清單`,
    filledCollections: (n) => `更新 ${n} 份自訂清單`,
    selectAll: "全選",
    selectNew: "僅選新專案",
    selectNone: "取消全選",
    selected: (n) => `將匯入或更新 ${n} 個專案`,
    unchanged: (n) => `${n} 個不需變更`,
    selectList: (name) => `選取清單「${name}」的所有專案`,
    listCount: (n, total) => `已選 ${n} / ${total}`,
    tagOf: (name) => `清單「${name}」的標籤`,
    tag: "標籤",
    noTag: "不加標籤",
    reposOf: (name) => `清單「${name}」的專案`,
    selectRepo: (repo, list) => `選取「${list}」中的 ${repo}`,
    openRepo: (repo) => `在 GitHub 開啟 ${repo}`,
    stateNew: "新專案",
    stateTag: "補上標籤",
    stateCollection: "加入清單",
    stateDone: "已收錄",
    alsoIn: (lists) => `也在：${lists}`,
    showMore: (n) => `顯示其餘 ${n} 個`,
    cancel: "取消",
    confirm: (n) => `匯入 ${n} 個`,
    nothingToImport: "沒有需要匯入的項目",
    importing: "匯入中…",
    wrongType: "只支援 .json、.csv、.tsv、.md 與 .txt 檔案。",
    readFailed: "無法讀取這個檔案，請再試一次。",
    importFailed: "匯入失敗。你的選取仍保留，請再試一次。",
    retryHint: "請確認內容有 owner/repo 或 github.com 的專案連結。",
    fetchProblems: {
      unauthorized: "GitHub 拒絕了這個連線。請在設定中檢查權杖。",
      missing_scope: "這個權杖沒有讀取清單的權限。請改用檔案或貼上。",
      rate_limit: "已達 GitHub 的請求上限。請稍後再試，或改用檔案。",
      network_error: "無法連上 GitHub。請檢查網路後再試一次。",
      no_lists: "你的 GitHub 帳號還沒有任何星標清單。",
      failed: "GitHub 沒有回傳可用的清單。請稍後再試，或改用檔案。",
    },
  },
  "zh-CN": {
    title: "导入 GitHub Star Lists",
    subtitle: "把 GitHub 上分好类的星标列表带进星标库，列表名称会自动成为标签。",
    privacy: "在这台设备上解析，文件与列表不会上传",
    close: "关闭",
    fetchTitle: "直接从 GitHub 读取",
    fetchHint: "使用你现有的 GitHub 连接向 api.github.com 读取，包含私有列表。只读取，不会修改。",
    fetch: "读取我的列表",
    fetching: "正在向 GitHub 读取列表…",
    cancelFetch: "停止读取",
    notConnected: "目前没有 GitHub 连接。在设置中连接 GitHub 并切换到实时模式后可直接读取；现在可以改用文件或粘贴。",
    dropHint: "把导出的文件拖到这里，或",
    chooseFile: "选择文件",
    fileLimit: "支持 JSON、CSV、TSV、Markdown 与纯文本，上限 5 MiB",
    pasteLabel: "或粘贴列表内容",
    pastePlaceholder: "## AI 工具\n- https://github.com/owner/repo",
    preview: "预览",
    reading: "正在读取文件…",
    exportHelp: "怎么导出我的列表？",
    exportHint: "GitHub 没有导出按钮。安装 GitHub CLI 并登录后运行这行命令，再把输出粘贴到上方。",
    copyCommand: "复制命令",
    copied: "已复制命令",
    copyFailed: "无法复制，请手动选中命令。",
    fromGithub: "GitHub 上的列表",
    pasted: "粘贴的内容",
    changeSource: "更换来源",
    previewLabel: "导入预览",
    partial: "GitHub 没有返回全部内容，以下只是目前读到的部分。",
    applyTags: "将列表名称应用为标签",
    applyTagsHint: "可以逐一修改标签。关闭后只导入项目。",
    applyCollections: "同时创建或更新自定义清单",
    applyCollectionsHint: "每个列表会成为一份自定义清单。名称已存在时只补上缺少的项目，不会移除任何内容。名称留空则不创建。",
    collection: "自定义清单",
    collectionOf: (name) => `列表“${name}”的自定义清单名称`,
    noCollection: "不创建",
    collectionNew: (n) => `新的自定义清单，放入 ${n} 个项目`,
    collectionAdd: (n, present) => `已有的自定义清单，补上 ${n} 个，已有 ${present} 个`,
    collectionDone: "已有的自定义清单，没有要补上的项目",
    collectionEmpty: "没有选中项目，不会创建",
    newCollections: (n) => `新建 ${n} 份自定义清单`,
    filledCollections: (n) => `更新 ${n} 份自定义清单`,
    selectAll: "全选",
    selectNew: "仅选新项目",
    selectNone: "取消全选",
    selected: (n) => `将导入或更新 ${n} 个项目`,
    unchanged: (n) => `${n} 个无需更改`,
    selectList: (name) => `选择列表“${name}”的所有项目`,
    listCount: (n, total) => `已选 ${n} / ${total}`,
    tagOf: (name) => `列表“${name}”的标签`,
    tag: "标签",
    noTag: "不加标签",
    reposOf: (name) => `列表“${name}”的项目`,
    selectRepo: (repo, list) => `选择“${list}”中的 ${repo}`,
    openRepo: (repo) => `在 GitHub 打开 ${repo}`,
    stateNew: "新项目",
    stateTag: "补上标签",
    stateCollection: "加入清单",
    stateDone: "已收录",
    alsoIn: (lists) => `也在：${lists}`,
    showMore: (n) => `显示其余 ${n} 个`,
    cancel: "取消",
    confirm: (n) => `导入 ${n} 个`,
    nothingToImport: "没有需要导入的项目",
    importing: "导入中…",
    wrongType: "只支持 .json、.csv、.tsv、.md 和 .txt 文件。",
    readFailed: "无法读取这个文件，请再试一次。",
    importFailed: "导入失败。你的选择仍然保留，请再试一次。",
    retryHint: "请确认内容有 owner/repo 或 github.com 的项目链接。",
    fetchProblems: {
      unauthorized: "GitHub 拒绝了这个连接。请在设置中检查令牌。",
      missing_scope: "这个令牌没有读取列表的权限。请改用文件或粘贴。",
      rate_limit: "已达到 GitHub 的请求上限。请稍后再试，或改用文件。",
      network_error: "无法连接 GitHub。请检查网络后再试一次。",
      no_lists: "你的 GitHub 账号还没有任何星标列表。",
      failed: "GitHub 没有返回可用的列表。请稍后再试，或改用文件。",
    },
  },
  en: {
    title: "Import GitHub Star Lists",
    subtitle: "Bring the star lists you keep on GitHub into your library. List names become tags.",
    privacy: "Read on this device. Files and lists are never uploaded.",
    close: "Close",
    fetchTitle: "Read them from GitHub",
    fetchHint: "Asks api.github.com over your existing GitHub connection, private lists included. It only reads and changes nothing.",
    fetch: "Read my lists",
    fetching: "Reading your lists from GitHub…",
    cancelFetch: "Stop reading",
    notConnected: "There is no GitHub connection. Connect GitHub in Settings and switch to live mode to read your lists directly, or use a file or paste them here.",
    dropHint: "Drop an exported file here, or",
    chooseFile: "Choose a file",
    fileLimit: "JSON, CSV, TSV, Markdown or plain text, up to 5 MiB",
    pasteLabel: "Or paste your lists",
    pastePlaceholder: "## AI tools\n- https://github.com/owner/repo",
    preview: "Preview",
    reading: "Reading the file…",
    exportHelp: "How do I export my lists?",
    exportHint: "GitHub has no export button. Sign in with the GitHub CLI, run this command and paste its output above.",
    copyCommand: "Copy command",
    copied: "Command copied",
    copyFailed: "Copying failed. Select the command by hand.",
    fromGithub: "Lists on GitHub",
    pasted: "Pasted content",
    changeSource: "Change source",
    previewLabel: "Import preview",
    partial: "GitHub did not return everything. This is what was read so far.",
    applyTags: "Apply list names as tags",
    applyTagsHint: "Every tag can be edited. When off, only the repositories are imported.",
    applyCollections: "Also create or update custom lists",
    applyCollectionsHint: "Each star list becomes one of My lists. If the name exists, that list gets the repositories it lacks and nothing is removed. Clear a name to leave it out.",
    collection: "Custom list",
    collectionOf: (name) => `Custom list for ${name}`,
    noCollection: "No custom list",
    collectionNew: (n) => `New list. Repositories: ${n}`,
    collectionAdd: (n, present) => `Existing list. To add: ${n}. Already there: ${present}`,
    collectionDone: "Existing list. Nothing to add",
    collectionEmpty: "Nothing selected, so no list is created",
    newCollections: (n) => `New lists: ${n}`,
    filledCollections: (n) => `Lists to update: ${n}`,
    selectAll: "Select all",
    selectNew: "Select new only",
    selectNone: "Select none",
    selected: (n) => `Repositories to add or update: ${n}`,
    unchanged: (n) => `Nothing to change: ${n}`,
    selectList: (name) => `Select every repository in ${name}`,
    listCount: (n, total) => `${n} of ${total} selected`,
    tagOf: (name) => `Tag for ${name}`,
    tag: "Tag",
    noTag: "No tag",
    reposOf: (name) => `Repositories in ${name}`,
    selectRepo: (repo, list) => `Select ${repo} in ${list}`,
    openRepo: (repo) => `Open ${repo} on GitHub`,
    stateNew: "New",
    stateTag: "Adds tag",
    stateCollection: "Adds to list",
    stateDone: "In library",
    alsoIn: (lists) => `Also in: ${lists}`,
    showMore: (n) => `Show ${n} more`,
    cancel: "Cancel",
    confirm: (n) => `Import ${n}`,
    nothingToImport: "Nothing to import",
    importing: "Importing…",
    wrongType: "Only .json, .csv, .tsv, .md and .txt files are supported.",
    readFailed: "This file could not be read. Try again.",
    importFailed: "The import failed. Your selection is still here, so you can try again.",
    retryHint: "Check that it holds owner/repo names or github.com links.",
    fetchProblems: {
      unauthorized: "GitHub refused this connection. Check your token in Settings.",
      missing_scope: "This token may not read your lists. Use a file or paste them instead.",
      rate_limit: "GitHub's request limit is reached. Try again later, or use a file.",
      network_error: "GitHub could not be reached. Check your connection and try again.",
      no_lists: "Your GitHub account has no star lists yet.",
      failed: "GitHub returned no usable lists. Try again later, or use a file.",
    },
  },
  ja: {
    title: "GitHub Star Lists をインポート",
    subtitle: "GitHub で分類したスターリストをライブラリに取り込みます。リスト名は自動でタグになります。",
    privacy: "この端末で解析し、ファイルやリストはアップロードしません",
    close: "閉じる",
    fetchTitle: "GitHub から直接読み込む",
    fetchHint: "既存の GitHub 接続で api.github.com から、非公開リストも含めて読み込みます。読み取りだけで、変更はしません。",
    fetch: "自分のリストを読み込む",
    fetching: "GitHub からリストを読み込んでいます…",
    cancelFetch: "読み込みを中止",
    notConnected: "GitHub に接続していません。設定で GitHub に接続し、ライブモードにすると直接読み込めます。今はファイルか貼り付けをご利用ください。",
    dropHint: "書き出したファイルをここにドロップ、または",
    chooseFile: "ファイルを選択",
    fileLimit: "JSON、CSV、TSV、Markdown、テキストに対応、最大 5 MiB",
    pasteLabel: "またはリストの内容を貼り付け",
    pastePlaceholder: "## AI ツール\n- https://github.com/owner/repo",
    preview: "プレビュー",
    reading: "ファイルを読み込んでいます…",
    exportHelp: "リストを書き出すには？",
    exportHint: "GitHub に書き出しボタンはありません。GitHub CLI でログインしてこのコマンドを実行し、出力を上の欄に貼り付けてください。",
    copyCommand: "コマンドをコピー",
    copied: "コマンドをコピーしました",
    copyFailed: "コピーできませんでした。コマンドを手動で選択してください。",
    fromGithub: "GitHub のリスト",
    pasted: "貼り付けた内容",
    changeSource: "読み込み元を変更",
    previewLabel: "インポートのプレビュー",
    partial: "GitHub からすべてを取得できませんでした。読み込めた分だけを表示しています。",
    applyTags: "リスト名をタグとして付ける",
    applyTagsHint: "タグは個別に編集できます。オフにするとリポジトリだけを取り込みます。",
    applyCollections: "コレクションも作成または更新する",
    applyCollectionsHint: "リストごとにコレクションを作ります。同じ名前があれば足りないリポジトリだけを追加し、何も削除しません。名前を空にすると作成しません。",
    collection: "コレクション",
    collectionOf: (name) => `「${name}」のコレクション名`,
    noCollection: "作成しない",
    collectionNew: (n) => `新しいコレクションに ${n} 件`,
    collectionAdd: (n, present) => `既存のコレクションに ${n} 件追加、${present} 件は登録済み`,
    collectionDone: "既存のコレクション、追加する項目なし",
    collectionEmpty: "選択がないため作成しません",
    newCollections: (n) => `新しいコレクション：${n} 個`,
    filledCollections: (n) => `更新するコレクション：${n} 個`,
    selectAll: "すべて選択",
    selectNew: "新規のみ選択",
    selectNone: "選択を解除",
    selected: (n) => `追加または更新するリポジトリ：${n} 件`,
    unchanged: (n) => `変更不要：${n} 件`,
    selectList: (name) => `「${name}」のリポジトリをすべて選択`,
    listCount: (n, total) => `${n} / ${total} 件を選択`,
    tagOf: (name) => `「${name}」のタグ`,
    tag: "タグ",
    noTag: "タグなし",
    reposOf: (name) => `「${name}」のリポジトリ`,
    selectRepo: (repo, list) => `「${list}」の ${repo} を選択`,
    openRepo: (repo) => `${repo} を GitHub で開く`,
    stateNew: "新規",
    stateTag: "タグを追加",
    stateCollection: "コレクションに追加",
    stateDone: "登録済み",
    alsoIn: (lists) => `ほかのリスト：${lists}`,
    showMore: (n) => `残り ${n} 件を表示`,
    cancel: "キャンセル",
    confirm: (n) => `${n} 件をインポート`,
    nothingToImport: "インポートする項目はありません",
    importing: "インポート中…",
    wrongType: "対応しているのは .json、.csv、.tsv、.md、.txt のファイルだけです。",
    readFailed: "ファイルを読み込めませんでした。もう一度お試しください。",
    importFailed: "インポートできませんでした。選択内容は残っているので、もう一度お試しください。",
    retryHint: "owner/repo 形式の名前か github.com のリンクが含まれているか確認してください。",
    fetchProblems: {
      unauthorized: "GitHub に接続を拒否されました。設定でトークンを確認してください。",
      missing_scope: "このトークンではリストを読み込めません。ファイルか貼り付けをご利用ください。",
      rate_limit: "GitHub のリクエスト上限に達しました。時間をおくか、ファイルをご利用ください。",
      network_error: "GitHub に接続できませんでした。ネットワークを確認してもう一度お試しください。",
      no_lists: "GitHub アカウントにスターリストがまだありません。",
      failed: "GitHub から使えるリストが返りませんでした。時間をおくか、ファイルをご利用ください。",
    },
  },
  ko: {
    title: "GitHub Star Lists 가져오기",
    subtitle: "GitHub에서 분류한 스타 목록을 라이브러리로 가져옵니다. 목록 이름은 자동으로 태그가 됩니다.",
    privacy: "이 기기에서 분석하며 파일과 목록을 업로드하지 않습니다",
    close: "닫기",
    fetchTitle: "GitHub에서 바로 읽기",
    fetchHint: "기존 GitHub 연결로 api.github.com에서 비공개 목록까지 읽습니다. 읽기만 하고 아무것도 바꾸지 않습니다.",
    fetch: "내 목록 읽기",
    fetching: "GitHub에서 목록을 읽는 중…",
    cancelFetch: "읽기 중지",
    notConnected: "GitHub에 연결되어 있지 않습니다. 설정에서 GitHub를 연결하고 라이브 모드로 전환하면 바로 읽을 수 있습니다. 지금은 파일이나 붙여넣기를 사용하세요.",
    dropHint: "내보낸 파일을 여기에 놓거나",
    chooseFile: "파일 선택",
    fileLimit: "JSON, CSV, TSV, Markdown, 텍스트 지원, 최대 5 MiB",
    pasteLabel: "또는 목록 내용 붙여넣기",
    pastePlaceholder: "## AI 도구\n- https://github.com/owner/repo",
    preview: "미리 보기",
    reading: "파일을 읽는 중…",
    exportHelp: "목록은 어떻게 내보내나요?",
    exportHint: "GitHub에는 내보내기 버튼이 없습니다. GitHub CLI로 로그인해 이 명령을 실행한 뒤 출력을 위에 붙여넣으세요.",
    copyCommand: "명령 복사",
    copied: "명령을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 명령을 직접 선택하세요.",
    fromGithub: "GitHub의 목록",
    pasted: "붙여넣은 내용",
    changeSource: "다른 소스 사용",
    previewLabel: "가져오기 미리 보기",
    partial: "GitHub가 전체 내용을 보내지 않았습니다. 지금까지 읽은 부분만 표시합니다.",
    applyTags: "목록 이름을 태그로 적용",
    applyTagsHint: "태그는 하나씩 수정할 수 있습니다. 끄면 저장소만 가져옵니다.",
    applyCollections: "컬렉션도 만들거나 업데이트",
    applyCollectionsHint: "목록마다 컬렉션을 하나씩 만듭니다. 같은 이름이 있으면 없는 저장소만 추가하고 아무것도 제거하지 않습니다. 이름을 비우면 만들지 않습니다.",
    collection: "컬렉션",
    collectionOf: (name) => `"${name}"의 컬렉션 이름`,
    noCollection: "만들지 않음",
    collectionNew: (n) => `새 컬렉션, 저장소 ${n}개`,
    collectionAdd: (n, present) => `기존 컬렉션에 ${n}개 추가, ${present}개는 이미 있음`,
    collectionDone: "기존 컬렉션, 추가할 저장소 없음",
    collectionEmpty: "선택한 저장소가 없어 만들지 않습니다",
    newCollections: (n) => `새 컬렉션: ${n}개`,
    filledCollections: (n) => `업데이트할 컬렉션: ${n}개`,
    selectAll: "모두 선택",
    selectNew: "신규만 선택",
    selectNone: "선택 해제",
    selected: (n) => `추가하거나 업데이트할 저장소: ${n}개`,
    unchanged: (n) => `변경할 것 없음: ${n}개`,
    selectList: (name) => `"${name}"의 저장소 모두 선택`,
    listCount: (n, total) => `${total}개 중 ${n}개 선택`,
    tagOf: (name) => `"${name}"의 태그`,
    tag: "태그",
    noTag: "태그 없음",
    reposOf: (name) => `"${name}"의 저장소`,
    selectRepo: (repo, list) => `"${list}"의 ${repo} 선택`,
    openRepo: (repo) => `GitHub에서 ${repo} 열기`,
    stateNew: "신규",
    stateTag: "태그 추가",
    stateCollection: "컬렉션에 추가",
    stateDone: "보관됨",
    alsoIn: (lists) => `다른 목록: ${lists}`,
    showMore: (n) => `나머지 ${n}개 표시`,
    cancel: "취소",
    confirm: (n) => `${n}개 가져오기`,
    nothingToImport: "가져올 항목이 없습니다",
    importing: "가져오는 중…",
    wrongType: ".json, .csv, .tsv, .md, .txt 파일만 지원합니다.",
    readFailed: "파일을 읽지 못했습니다. 다시 시도하세요.",
    importFailed: "가져오지 못했습니다. 선택은 그대로 있으니 다시 시도하세요.",
    retryHint: "owner/repo 이름이나 github.com 링크가 있는지 확인하세요.",
    fetchProblems: {
      unauthorized: "GitHub가 연결을 거부했습니다. 설정에서 토큰을 확인하세요.",
      missing_scope: "이 토큰으로는 목록을 읽을 수 없습니다. 파일이나 붙여넣기를 사용하세요.",
      rate_limit: "GitHub 요청 한도에 도달했습니다. 나중에 다시 시도하거나 파일을 사용하세요.",
      network_error: "GitHub에 연결하지 못했습니다. 네트워크를 확인하고 다시 시도하세요.",
      no_lists: "GitHub 계정에 아직 스타 목록이 없습니다.",
      failed: "GitHub가 사용할 수 있는 목록을 보내지 않았습니다. 나중에 다시 시도하거나 파일을 사용하세요.",
    },
  },
};
